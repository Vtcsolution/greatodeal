import { BusinessType } from './businessTypes';
import { FoundCompany, SearchArea, SourceBusyError, SourceDeps } from './types';
import { fetchWithTimeout, sleep } from './http';

// Error text must never contain the request URL: TomTom and Geoapify carry the key in it.
const fail = (source: string, res: Response | null) => {
  if (!res || res.status === 429 || res.status >= 500) return new SourceBusyError(`${source} is busy, try again in a minute.`);
  if (res.status === 401 || res.status === 403) return new Error(`${source} did not accept the key. Check it in the key settings.`);
  return new Error(`${source} answered with an error (${res.status}).`);
};

/** TomTom Search API (free key). */
export async function searchTomTom(type: BusinessType, area: SearchArea, key: string, deps: SourceDeps): Promise<FoundCompany[]> {
  const out: FoundCompany[] = [];
  const radius = Math.min(Math.round(area.radiusKm * 1000), 50_000);
  for (let ofs = 0; ofs < 300; ofs += 100) {
    const params = new URLSearchParams({ key, lat: String(area.lat), lon: String(area.lon), radius: String(radius), limit: '100', ofs: String(ofs), language: 'en-GB' });
    const res = await fetchWithTimeout(deps.fetchImpl, `https://api.tomtom.com/search/2/poiSearch/${encodeURIComponent(type.query)}.json?${params}`, {}, 20_000);
    if (!res || !res.ok) throw fail('TomTom', res);
    const data: any = await res.json().catch(() => null);
    if (!data || !Array.isArray(data.results)) throw new SourceBusyError('TomTom is busy, try again in a minute.');
    for (const r of data.results) {
      const name = String(r?.poi?.name || '').trim();
      if (!name || !r.id) continue;
      const a = r.address || {};
      out.push({
        name,
        address: a.freeformAddress || '',
        town: a.municipality || a.localName || area.town,
        country: a.country || area.country,
        countryCode: String(a.countryCode || area.countryCode).toLowerCase(),
        phone: String(r.poi.phone || '').trim(),
        website: String(r.poi.url || '').trim(),
        source: 'tomtom',
        sourceId: String(r.id),
        brand: Array.isArray(r.poi.brands) && r.poi.brands.length > 0,
      });
    }
    if (data.results.length < 100) break;
    await sleep(250);
  }
  return out;
}

/** Geoapify Places API (free key). */
export async function searchGeoapify(type: BusinessType, area: SearchArea, key: string, deps: SourceDeps): Promise<FoundCompany[]> {
  const out: FoundCompany[] = [];
  const radius = Math.round(area.radiusKm * 1000);
  for (let offset = 0; offset < 300; offset += 100) {
    const params = new URLSearchParams({
      categories: type.geoapify.join(','),
      filter: `circle:${area.lon},${area.lat},${radius}`,
      limit: '100',
      offset: String(offset),
      lang: 'en',
      apiKey: key,
    });
    const res = await fetchWithTimeout(deps.fetchImpl, `https://api.geoapify.com/v2/places?${params}`, {}, 20_000);
    if (!res || !res.ok) throw fail('Geoapify', res);
    const data: any = await res.json().catch(() => null);
    if (!data || !Array.isArray(data.features)) throw new SourceBusyError('Geoapify is busy, try again in a minute.');
    for (const f of data.features) {
      const p = f?.properties || {};
      const raw = p.datasource?.raw || {};
      const name = String(p.name || '').trim();
      if (!name || !p.place_id) continue;
      out.push({
        name,
        address: p.formatted || p.address_line2 || '',
        town: p.city || p.town || p.village || area.town,
        country: p.country || area.country,
        countryCode: String(p.country_code || area.countryCode).toLowerCase(),
        phone: String(p.contact?.phone || raw.phone || raw['contact:phone'] || '').trim(),
        website: String(p.website || raw.website || raw['contact:website'] || '').trim(),
        source: 'geoapify',
        sourceId: String(p.place_id),
        brand: !!(p.brand || raw.brand || raw['brand:wikidata']),
      });
    }
    if (data.features.length < 100) break;
    await sleep(250);
  }
  return out;
}

/**
 * Google Places Text Search (new API, paid key, optional).
 * Google's terms only allow keeping the place id, so this asks for nothing but
 * the id, the name and the website link. Rows without a website are dropped
 * (there would be nothing we may keep), and the name is marked provisional so
 * it is replaced by what the company's own website says once that is read.
 */
export async function searchGoogle(type: BusinessType, area: SearchArea, key: string, deps: SourceDeps): Promise<FoundCompany[]> {
  const out: FoundCompany[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 3; page++) {
    const body: Record<string, unknown> = {
      textQuery: `${type.query} in ${area.town}, ${area.country}`,
      pageSize: 20,
      locationBias: { circle: { center: { latitude: area.lat, longitude: area.lon }, radius: Math.min(area.radiusKm * 1000, 50_000) } },
    };
    if (pageToken) body.pageToken = pageToken;
    const res = await fetchWithTimeout(
      deps.fetchImpl,
      'https://places.googleapis.com/v1/places:searchText',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.websiteUri,nextPageToken' },
        body: JSON.stringify(body),
      },
      20_000
    );
    if (!res || !res.ok) throw fail('Google Places', res);
    const data: any = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') throw new SourceBusyError('Google Places is busy, try again in a minute.');
    for (const p of data.places || []) {
      const website = String(p.websiteUri || '').trim();
      if (!p.id || !website) continue;
      out.push({
        name: String(p.displayName?.text || '').trim() || website,
        address: '',
        town: area.town,
        country: area.country,
        countryCode: area.countryCode,
        phone: '',
        website,
        source: 'google',
        sourceId: String(p.id),
        nameProvisional: true,
      });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
    await sleep(2000); // a new page token needs a moment before Google accepts it
  }
  return out;
}
