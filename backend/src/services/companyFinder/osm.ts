import { BusinessType } from './businessTypes';
import { FoundCompany, SearchArea, SourceBusyError, SourceDeps } from './types';
import { USER_AGENT, fetchWithTimeout } from './http';

// Public Overpass servers are often overloaded, so several are tried in turn.
export const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export const OSM_BUSY_MESSAGE = 'OpenStreetMap is busy, try again in a minute.';

export function buildOverpassQuery(type: BusinessType, area: SearchArea): string {
  const around = `(around:${Math.round(area.radiusKm * 1000)},${area.lat},${area.lon})`;
  const lines = type.osm.map(([k, v]) => `  nwr["${k}"="${v}"]["name"]${around};`);
  if (type.osmName) lines.push(`  nwr["office"]["name"~"${type.osmName}",i]${around};`);
  return `[out:json][timeout:60];\n(\n${lines.join('\n')}\n);\nout center tags 600;`;
}

/**
 * Runs a query against the mirrors in turn. A busy mirror can answer HTTP 200
 * with an HTML error page, or with JSON that only carries an error remark, so an
 * answer counts only when it is JSON with an "elements" list and no error.
 * If every mirror fails this throws SourceBusyError. It never returns "0 found"
 * for a failure.
 */
export async function queryOverpass(query: string, deps: SourceDeps, mirrors: string[] = OVERPASS_MIRRORS): Promise<any[]> {
  for (const mirror of mirrors) {
    await deps.osmWait();
    const res = await fetchWithTimeout(
      deps.fetchImpl,
      mirror,
      {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: `data=${encodeURIComponent(query)}`,
      },
      90_000
    );
    if (!res || !res.ok) continue;

    let data: any;
    try {
      data = JSON.parse(await res.text());
    } catch {
      continue; // HTML error page served with status 200
    }
    if (!data || typeof data !== 'object' || !Array.isArray(data.elements)) continue;
    if (data.elements.length === 0 && typeof data.remark === 'string' && /error|timed out|out of memory|too many/i.test(data.remark)) continue;
    return data.elements;
  }
  throw new SourceBusyError(OSM_BUSY_MESSAGE);
}

export function mapOsmElement(el: any, area: SearchArea): FoundCompany | null {
  const t = el?.tags || {};
  const name = String(t.name || '').trim();
  if (!name) return null;
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const town = t['addr:city'] || t['addr:town'] || t['addr:village'] || area.town;
  return {
    name,
    address: [street, t['addr:postcode'], town].filter(Boolean).join(', '),
    town,
    country: area.country,
    countryCode: String(t['addr:country'] || area.countryCode).toLowerCase(),
    phone: String(t.phone || t['contact:phone'] || t['contact:mobile'] || '').trim(),
    website: String(t.website || t['contact:website'] || t.url || '').trim(),
    source: 'osm',
    sourceId: `${el.type}/${el.id}`,
    brand: !!(t.brand || t['brand:wikidata']),
  };
}

export async function searchOsm(type: BusinessType, area: SearchArea, deps: SourceDeps): Promise<FoundCompany[]> {
  const elements = await queryOverpass(buildOverpassQuery(type, area), deps);
  return elements.map((el) => mapOsmElement(el, area)).filter((c): c is FoundCompany => !!c);
}
