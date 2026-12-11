import { SearchArea, SourceBusyError, SourceDeps } from './types';
import { USER_AGENT, fetchWithTimeout } from './http';

/** Finds a town with Nominatim (OpenStreetMap's place search). Free, no key. */
export async function geocodeTown(town: string, country: string, radiusKm: number, deps: SourceDeps): Promise<SearchArea> {
  const params = new URLSearchParams({ q: `${town}, ${country}`, format: 'jsonv2', limit: '1', addressdetails: '1', 'accept-language': 'en' });
  await deps.osmWait();
  const res = await fetchWithTimeout(deps.fetchImpl, `https://nominatim.openstreetmap.org/search?${params}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } }, 20_000);
  if (!res || !res.ok) throw new SourceBusyError('The town lookup is busy, try again in a minute.');

  let rows: any;
  try {
    rows = JSON.parse(await res.text());
  } catch {
    throw new SourceBusyError('The town lookup is busy, try again in a minute.');
  }
  if (!Array.isArray(rows)) throw new SourceBusyError('The town lookup is busy, try again in a minute.');
  const hit = rows[0];
  if (!hit) throw new Error(`Could not find "${town}, ${country}" on the map. Check the spelling.`);

  const a = hit.address || {};
  return {
    lat: Number(hit.lat),
    lon: Number(hit.lon),
    radiusKm,
    town: a.city || a.town || a.village || a.municipality || town,
    country: a.country || country,
    countryCode: String(a.country_code || '').toLowerCase(),
  };
}
