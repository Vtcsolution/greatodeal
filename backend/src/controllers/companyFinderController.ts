import { Request, Response } from 'express';
import Company from '../models/Company';
import CompanySearch from '../models/CompanySearch';
import FinderSettings from '../models/FinderSettings';
import { BUSINESS_TYPES, getBusinessType } from '../services/companyFinder/businessTypes';
import { geocodeTown } from '../services/companyFinder/geocode';
import { createRateLimiter } from '../services/companyFinder/http';
import { searchGeoapify, searchGoogle, searchTomTom } from '../services/companyFinder/keyedSources';
import { mongoCompanyStore } from '../services/companyFinder/mongoStore';
import { searchOsm } from '../services/companyFinder/osm';
import { runSearch, SearchDeps } from '../services/companyFinder/search';
import { decryptSecret, encryptSecret } from '../services/companyFinder/secrets';
import { SourceDeps, SourceName } from '../services/companyFinder/types';

const SOURCES: Array<{ id: SourceName; label: string; needsKey: boolean; note: string }> = [
  { id: 'osm', label: 'OpenStreetMap', needsKey: false, note: 'Free, no key' },
  { id: 'tomtom', label: 'TomTom', needsKey: true, note: 'Free key' },
  { id: 'geoapify', label: 'Geoapify', needsKey: true, note: 'Free key' },
  { id: 'google', label: 'Google Places', needsKey: true, note: 'Paid key, optional' },
];

// One shared limiter: every Nominatim and Overpass request waits its turn, 1 a second.
const sourceDeps: SourceDeps = { fetchImpl: (url, init) => fetch(url, init), osmWait: createRateLimiter(1100) };

// A search that stopped reporting (server restart) is treated as failed after this long.
const STALE_SEARCH_MS = 10 * 60 * 1000;

async function loadKeys(): Promise<Partial<Record<SourceName, string>>> {
  const settings = await FinderSettings.findOne({ singleton: 'main' });
  const keys: Partial<Record<SourceName, string>> = {};
  if (!settings) return keys;
  for (const [source, stored] of settings.keys.entries()) {
    try {
      keys[source as SourceName] = decryptSecret(stored);
    } catch {
      // unreadable (for example JWT_SECRET changed): treated as "add a key"
    }
  }
  return keys;
}

async function closeStaleSearches(): Promise<void> {
  await CompanySearch.updateMany(
    { status: 'running', updatedAt: { $lt: new Date(Date.now() - STALE_SEARCH_MS) } },
    { $set: { status: 'failed', step: 'Stopped', error: 'The search was interrupted. Please run it again.' } }
  );
}

export const getOptions = async (_req: Request, res: Response): Promise<void> => {
  try {
    await closeStaleSearches();
    const keys = await loadKeys();
    const running = await CompanySearch.findOne({ status: 'running' }).sort({ createdAt: -1 });
    res.json({
      success: true,
      data: {
        businessTypes: BUSINESS_TYPES.map((t) => ({ id: t.id, label: t.label })),
        // Keys are never sent back, only whether one is saved.
        sources: SOURCES.map((s) => ({ ...s, ready: !s.needsKey || !!keys[s.id] })),
        runningSearchId: running ? String(running._id) : null,
      },
    });
  } catch (error) {
    console.error('companyFinder getOptions error:', error instanceof Error ? error.message : error);
    res.status(500).json({ success: false, message: 'Could not load the settings.' });
  }
};

export const saveKey = async (req: Request, res: Response): Promise<void> => {
  try {
    const source = String(req.params.source) as SourceName;
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!SOURCES.some((s) => s.id === source && s.needsKey)) {
      res.status(400).json({ success: false, message: 'This source does not use a key.' });
      return;
    }
    if (key.length < 8 || key.length > 300) {
      res.status(400).json({ success: false, message: 'That does not look like a key.' });
      return;
    }
    await FinderSettings.updateOne({ singleton: 'main' }, { $set: { [`keys.${source}`]: encryptSecret(key) } }, { upsert: true });
    res.json({ success: true });
  } catch (error) {
    console.error('companyFinder saveKey error:', error instanceof Error ? error.message : 'unknown');
    res.status(500).json({ success: false, message: 'Could not save the key.' });
  }
};

export const removeKey = async (req: Request, res: Response): Promise<void> => {
  try {
    await FinderSettings.updateOne({ singleton: 'main' }, { $unset: { [`keys.${String(req.params.source)}`]: '' } });
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: 'Could not remove the key.' });
  }
};

export const startSearch = async (req: Request, res: Response): Promise<void> => {
  try {
    const type = getBusinessType(String(req.body?.businessType || ''));
    const town = String(req.body?.town || '').trim();
    const country = String(req.body?.country || '').trim();
    const radiusKm = Number(req.body?.radiusKm);
    const wanted: string = String(req.body?.source || 'all');

    if (!type || !town || !country) {
      res.status(400).json({ success: false, message: 'Pick a business type, a country and a town.' });
      return;
    }
    if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 50) {
      res.status(400).json({ success: false, message: 'Distance must be between 1 and 50 km.' });
      return;
    }

    await closeStaleSearches();
    if (await CompanySearch.exists({ status: 'running' })) {
      res.status(409).json({ success: false, message: 'A search is already running. Wait for it to finish.' });
      return;
    }

    const keys = await loadKeys();
    const sources: SearchDeps['sources'] = {};
    const use = (id: SourceName) => wanted === 'all' || wanted === id;
    if (use('osm')) sources.osm = (t, a) => searchOsm(t, a, sourceDeps);
    if (use('tomtom') && keys.tomtom) sources.tomtom = (t, a) => searchTomTom(t, a, keys.tomtom!, sourceDeps);
    if (use('geoapify') && keys.geoapify) sources.geoapify = (t, a) => searchGeoapify(t, a, keys.geoapify!, sourceDeps);
    if (use('google') && keys.google) sources.google = (t, a) => searchGoogle(t, a, keys.google!, sourceDeps);

    if (Object.keys(sources).length === 0) {
      res.status(400).json({ success: false, message: 'This source needs a key. Add one first.' });
      return;
    }

    const search = await CompanySearch.create({ businessType: type.id, town, country, radiusKm, status: 'running', step: 'Starting' });
    const searchId = String(search._id);

    // Runs in the background: a search can take a minute or two, far longer than
    // a request should stay open. The page polls getSearch for progress.
    // runSearch never throws; the catch is a last guard because an unhandled
    // rejection would take the whole server down.
    runSearch(type, searchId, {
      geocode: () => geocodeTown(town, country, radiusKm, sourceDeps),
      sources,
      store: mongoCompanyStore,
      report: async (p) => {
        await CompanySearch.updateOne({ _id: searchId }, { $set: p });
      },
    }).catch((err) => console.error('companyFinder search error:', err instanceof Error ? err.message : 'unknown'));

    res.status(202).json({ success: true, data: { searchId } });
  } catch (error) {
    console.error('companyFinder startSearch error:', error instanceof Error ? error.message : 'unknown');
    res.status(500).json({ success: false, message: 'Could not start the search.' });
  }
};

export const getSearch = async (req: Request, res: Response): Promise<void> => {
  try {
    const search = await CompanySearch.findById(req.params.id);
    if (!search) {
      res.status(404).json({ success: false, message: 'Search not found.' });
      return;
    }
    res.json({ success: true, data: search });
  } catch {
    res.status(400).json({ success: false, message: 'Search not found.' });
  }
};

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const listCompanies = async (req: Request, res: Response): Promise<void> => {
  try {
    const pageSize = Number(req.query.pageSize) === 100 ? 100 : 50;
    const page = Math.max(1, Number(req.query.page) || 1);
    const filter = String(req.query.filter || 'all');
    const q = String(req.query.q || '').trim().slice(0, 100);

    const where: Record<string, unknown> = { stage: 'to_send' };
    if (filter === 'put_aside') where.putAside = true;
    else {
      where.putAside = false;
      if (filter === 'has_email') where.email = { $gt: '' };
      if (filter === 'ready') Object.assign(where, { email: { $gt: '' }, unsubscribed: false });
      if (filter === 'no_email') Object.assign(where, { email: '', siteStatus: { $ne: 'pending' } });
    }
    if (req.query.businessType) where.businessType = String(req.query.businessType);
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      where.$or = [{ name: rx }, { domainKey: rx }, { website: rx }, { email: rx }];
    }

    const [rows, total] = await Promise.all([
      Company.find(where).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Company.countDocuments(where),
    ]);
    res.json({ success: true, data: { rows, total, page, pageSize } });
  } catch (error) {
    console.error('companyFinder listCompanies error:', error instanceof Error ? error.message : 'unknown');
    res.status(500).json({ success: false, message: 'Could not load the companies.' });
  }
};

export const setPutAside = async (req: Request, res: Response): Promise<void> => {
  try {
    await Company.updateOne({ _id: req.params.id, stage: 'to_send' }, { $set: { putAside: !!req.body?.putAside } });
    res.json({ success: true });
  } catch {
    res.status(400).json({ success: false, message: 'Could not update the company.' });
  }
};
