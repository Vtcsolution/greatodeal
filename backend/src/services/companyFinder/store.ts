import { DedupeKeys, keysFor, pickMatch } from './dedupe';
import { FoundCompany, SourceName } from './types';

export interface SourceRef {
  source: SourceName;
  sourceId: string;
}

/** The fields of a saved company that finding and merging care about. */
export interface StoredCompany extends DedupeKeys {
  id: string;
  name: string;
  nameProvisional: boolean;
  address: string;
  town: string;
  country: string;
  countryCode: string;
  phone: string;
  website: string;
  sources: SourceRef[];
}

export type NewCompany = Omit<StoredCompany, 'id'> & { businessType: string; searchId: string };

/**
 * Where companies are kept. The real one is MongoDB (mongoStore.ts); tests use
 * an in-memory one, so the duplicate rules are tested without a database.
 */
export interface CompanyStore {
  /** Every saved row that shares a domain, phone or name+town key with `keys`. */
  candidates(keys: DedupeKeys): Promise<StoredCompany[]>;
  insert(company: NewCompany): Promise<StoredCompany>;
  update(id: string, patch: Partial<Omit<StoredCompany, 'id'>>): Promise<void>;
}

export interface SaveResult {
  added: number;
  merged: number;
}

/**
 * Saves what a search found. One company is one row, forever: a company that is
 * already saved is updated in place (empty fields filled in, the new source id
 * added) and never inserted again. Nothing about emailing is touched here, so a
 * new search can never move a company back to "To send".
 */
export async function saveFound(store: CompanyStore, found: FoundCompany[], meta: { businessType: string; searchId: string }): Promise<SaveResult> {
  const result: SaveResult = { added: 0, merged: 0 };

  for (const c of found) {
    const keys = keysFor(c);
    if (!keys.domainKey && !keys.phoneKey && !keys.nameKey) continue; // nothing to tell it apart by
    const ref: SourceRef = { source: c.source, sourceId: c.sourceId };
    const existing = pickMatch(await store.candidates(keys), keys);

    if (!existing) {
      await store.insert({
        name: c.name, nameProvisional: !!c.nameProvisional, address: c.address, town: c.town, country: c.country,
        countryCode: c.countryCode, phone: c.phone, website: c.website, sources: [ref], ...keys, ...meta,
      });
      result.added += 1;
      continue;
    }

    const patch: Partial<Omit<StoredCompany, 'id'>> = {};
    // A real name from a map source replaces a provisional (Google) one.
    if (existing.nameProvisional && !c.nameProvisional && c.name) {
      patch.name = c.name;
      patch.nameProvisional = false;
    }
    for (const field of ['address', 'town', 'country', 'countryCode', 'phone', 'website'] as const) {
      if (!existing[field] && c[field]) patch[field] = c[field];
    }
    const merged = { ...existing, ...patch };
    const newKeys = keysFor(merged);
    for (const k of ['domainKey', 'phoneKey', 'nameKey'] as const) {
      if (!existing[k] && newKeys[k]) patch[k] = newKeys[k];
    }
    if (!existing.sources.some((s) => s.source === ref.source && s.sourceId === ref.sourceId)) {
      patch.sources = [...existing.sources, ref];
    }
    if (Object.keys(patch).length > 0) await store.update(existing.id, patch);
    result.merged += 1;
  }

  return result;
}

/** In-memory store, for tests. */
export class MemoryCompanyStore implements CompanyStore {
  rows: Array<StoredCompany & { businessType: string; searchId: string }> = [];
  private seq = 0;

  async candidates(keys: DedupeKeys): Promise<StoredCompany[]> {
    return this.rows.filter(
      (r) =>
        (!!keys.domainKey && r.domainKey === keys.domainKey) ||
        (!!keys.phoneKey && r.phoneKey === keys.phoneKey) ||
        (!!keys.nameKey && r.nameKey === keys.nameKey)
    );
  }

  async insert(company: NewCompany): Promise<StoredCompany> {
    const row = { ...company, id: String(++this.seq) };
    this.rows.push(row);
    return row;
  }

  async update(id: string, patch: Partial<Omit<StoredCompany, 'id'>>): Promise<void> {
    const row = this.rows.find((r) => r.id === id);
    if (row) Object.assign(row, patch);
  }
}
