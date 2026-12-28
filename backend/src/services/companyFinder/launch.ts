import { BusinessType } from './businessTypes';
import { geocodeTown } from './geocode';
import { createRateLimiter } from './http';
import { searchGeoapify, searchGoogle, searchTomTom } from './keyedSources';
import { searchOsm } from './osm';
import { closeStaleSearches, createSearch, getStoredKeys, pgCompanyStore, runningSearchId, saveSearchLon, saveSearchProgress } from './pgStore';
import { runSearch, SearchDeps, SearchProgress } from './search';
import { decryptSecret } from './secrets';
import { SourceDeps, SourceName } from './types';

/** Starts a search in the background. Used by the Search button and by autopilot. */

export const SOURCES: Array<{ id: SourceName; label: string; needsKey: boolean; note: string }> = [
  { id: 'osm', label: 'OpenStreetMap', needsKey: false, note: 'Free, no key' },
  { id: 'tomtom', label: 'TomTom', needsKey: true, note: 'Free key' },
  { id: 'geoapify', label: 'Geoapify', needsKey: true, note: 'Free key' },
  { id: 'google', label: 'Google Places', needsKey: true, note: 'Paid key, optional' },
];

// One shared limiter: every Nominatim and Overpass request waits its turn, 1 a second.
const sourceDeps: SourceDeps = { fetchImpl: (url, init) => fetch(url, init), osmWait: createRateLimiter(1100) };

export async function loadKeys(): Promise<Partial<Record<SourceName, string>>> {
  const keys: Partial<Record<SourceName, string>> = {};
  for (const row of await getStoredKeys()) {
    if (!SOURCES.some((s) => s.id === row.source)) continue; // other keys kept in the same table (the voice key)
    try {
      keys[row.source as SourceName] = decryptSecret(row.secret);
    } catch {
      // unreadable (for example JWT_SECRET changed): treated as "add a key"
    }
  }
  return keys;
}

export interface SearchRequest {
  type: BusinessType;
  town: string;
  country: string;
  radiusKm: number;
  /** One source name, or "all" for every source that is ready. */
  wanted: string;
  autopilot?: boolean;
}

export type Launched = { ok: true; searchId: string; done: Promise<SearchProgress | null> } | { ok: false; status: number; message: string };

export async function launchSearch(request: SearchRequest): Promise<Launched> {
  await closeStaleSearches();
  if (await runningSearchId()) return { ok: false, status: 409, message: 'A search is already running. Wait for it to finish.' };

  const keys = await loadKeys();
  const sources: SearchDeps['sources'] = {};
  const use = (id: SourceName) => request.wanted === 'all' || request.wanted === id;
  if (use('osm')) sources.osm = (t, a) => searchOsm(t, a, sourceDeps);
  if (use('tomtom') && keys.tomtom) sources.tomtom = (t, a) => searchTomTom(t, a, keys.tomtom!, sourceDeps);
  // Geoapify searches by category only; a kind it has no category for would bring back the wrong businesses
  if (use('geoapify') && keys.geoapify && request.type.geoapify.length > 0) sources.geoapify = (t, a) => searchGeoapify(t, a, keys.geoapify!, sourceDeps);
  if (use('google') && keys.google) sources.google = (t, a) => searchGoogle(t, a, keys.google!, sourceDeps);
  if (Object.keys(sources).length === 0) {
    const message = request.wanted === 'geoapify' && keys.geoapify ? `Geoapify cannot search for ${request.type.label.toLowerCase()}. Pick All or another source.`
      : 'This source needs a key. Add one first.';
    return { ok: false, status: 400, message };
  }

  const { type, town, country, radiusKm } = request;
  const searchId = await createSearch({ businessType: type.id, town, country, radiusKm, autopilot: !!request.autopilot });

  // Runs in the background: a search can take a minute or two, far longer than
  // a request should stay open. The page polls for progress. runSearch never
  // throws; the catch is a last guard because an unhandled rejection would
  // take the whole server down.
  const done = runSearch(type, searchId, {
    geocode: async () => {
      const area = await geocodeTown(town, country, radiusKm, sourceDeps);
      // Kept for "best time" sending: the longitude tells the time zone in wide countries.
      await saveSearchLon(searchId, area.lon).catch(() => undefined);
      return area;
    },
    sources,
    store: pgCompanyStore,
    report: (p) => saveSearchProgress(searchId, p),
  }).catch((err) => {
    console.error('companyFinder search error:', err instanceof Error ? err.message : 'unknown');
    return null;
  });

  return { ok: true, searchId, done };
}
