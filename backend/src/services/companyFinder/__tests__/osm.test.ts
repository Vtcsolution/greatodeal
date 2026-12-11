import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OSM_BUSY_MESSAGE, queryOverpass, searchOsm } from '../osm';
import { geocodeTown } from '../geocode';
import { createRateLimiter, USER_AGENT } from '../http';
import { getBusinessType } from '../businessTypes';
import { runSearch, SearchProgress } from '../search';
import { MemoryCompanyStore } from '../store';
import { FetchLike, SearchArea, SourceBusyError, SourceDeps } from '../types';

const area: SearchArea = { lat: 53.8, lon: -1.55, radiusKm: 5, town: 'Leeds', country: 'United Kingdom', countryCode: 'gb' };
const dental = getBusinessType('dental')!;
const html = () => new Response('<html><body>Dispatcher: too busy</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A fake network: answers each call with the next reply and records what was asked. */
function fakeNet(replies: Array<() => Response | Promise<Response>>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = replies[Math.min(calls.length - 1, replies.length - 1)];
    return next();
  };
  const deps: SourceDeps = { fetchImpl, osmWait: async () => undefined };
  return { deps, calls };
}

const element = { type: 'node', id: 7, tags: { name: 'Bright Smile Dental', website: 'https://brightsmile.example', phone: '+44 113 496 0000', 'addr:street': 'High Street', 'addr:housenumber': '1' } };

test('a busy mirror that answers 200 with an HTML page is skipped and the next mirror is used', async () => {
  const { deps, calls } = fakeNet([html, () => json({ elements: [element] })]);
  const elements = await queryOverpass('q', deps, ['https://one.example/api', 'https://two.example/api']);
  assert.equal(elements.length, 1);
  assert.deepEqual(calls.map((c) => c.url), ['https://one.example/api', 'https://two.example/api']);
});

test('JSON without an "elements" list, error remarks and HTTP errors are all treated as busy', async () => {
  const { deps } = fakeNet([
    () => json({ message: 'rate limited' }),
    () => json({ elements: [], remark: 'runtime error: Query timed out in "query" at line 3 after 61 seconds.' }),
    () => json({}, 504),
    () => { throw new Error('network down'); },
  ]);
  await assert.rejects(
    queryOverpass('q', deps, ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example']),
    (err: unknown) => err instanceof SourceBusyError && err.message === OSM_BUSY_MESSAGE
  );
});

test('a real empty answer is "0 found", not busy', async () => {
  const { deps } = fakeNet([() => json({ elements: [] })]);
  assert.deepEqual(await queryOverpass('q', deps, ['https://a.example']), []);
});

test('every OpenStreetMap request carries a proper User-Agent', async () => {
  const { deps, calls } = fakeNet([
    () => json([{ lat: '53.8', lon: '-1.55', address: { city: 'Leeds', country: 'United Kingdom', country_code: 'gb' } }]),
    () => json({ elements: [element] }),
  ]);
  const found = await geocodeTown('Leeds', 'United Kingdom', 5, deps).then((a) => searchOsm(dental, a, deps));
  assert.equal(found[0].name, 'Bright Smile Dental');
  assert.equal(found[0].address, '1 High Street, Leeds');
  for (const call of calls) assert.equal((call.init?.headers as Record<string, string>)['User-Agent'], USER_AGENT);
});

test('requests are kept one second apart', async () => {
  let clock = 0;
  const pauses: number[] = [];
  const wait = createRateLimiter(1000, () => clock, async (ms) => { pauses.push(ms); clock += ms; });
  await Promise.all([wait(), wait(), wait()]);
  assert.deepEqual(pauses, [1000, 1000], 'the first goes at once, each later one waits a full second');
});

test('a search where every mirror is busy fails with "try again", and saves nothing', async () => {
  const store = new MemoryCompanyStore();
  const reports: SearchProgress[] = [];
  const { deps } = fakeNet([html]);
  const result = await runSearch(dental, 's1', {
    geocode: async () => area,
    sources: { osm: (t, a) => searchOsm(t, a, deps) },
    store,
    report: async (p) => { reports.push(JSON.parse(JSON.stringify(p))); },
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.error, OSM_BUSY_MESSAGE);
  assert.equal(result.sources[0].status, 'busy');
  assert.equal(store.rows.length, 0);
  assert.ok(reports.length >= 3, 'progress is reported along the way');
});

test('"All sources": one busy source does not lose what the others found, and results are merged', async () => {
  const store = new MemoryCompanyStore();
  const { deps } = fakeNet([html]);
  const result = await runSearch(dental, 's1', {
    geocode: async () => area,
    sources: {
      osm: (t, a) => searchOsm(t, a, deps),
      tomtom: async () => [
        { name: 'Bright Smile Dental', address: '1 High Street', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: 'https://brightsmile.example', source: 'tomtom', sourceId: 't1' },
        { name: 'Chain Dental', address: '', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: 'https://chain.example', source: 'tomtom', sourceId: 't2', brand: true },
      ],
      geoapify: async () => [
        { name: 'Bright Smile', address: '', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: 'http://www.brightsmile.example/', source: 'geoapify', sourceId: 'g1' },
      ],
    },
    store,
    report: async () => undefined,
  });
  assert.equal(result.status, 'done');
  assert.deepEqual(result.sources.map((s) => s.status), ['busy', 'done', 'done']);
  assert.deepEqual([result.found, result.added, result.merged, result.skippedChains], [2, 1, 1, 1]);
  assert.equal(store.rows.length, 1);
});

test('a town that is not on the map stops the search with a clear message', async () => {
  const { deps } = fakeNet([() => json([])]);
  const result = await runSearch(dental, 's1', {
    geocode: () => geocodeTown('Nowhereville', 'Atlantis', 5, deps),
    sources: { osm: async () => [] },
    store: new MemoryCompanyStore(),
    report: async () => undefined,
  });
  assert.equal(result.status, 'failed');
  assert.match(result.error, /Could not find "Nowhereville, Atlantis"/);
});
