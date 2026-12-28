import crypto from 'crypto';
import { db, iso } from '../../config/pg';
import { DedupeKeys } from './dedupe';
import { SearchProgress } from './search';
import { SiteResult } from './siteReader';
import { CompanyStore, NewCompany, StoredCompany } from './store';
import { SourceName } from './types';

/** PostgreSQL storage for "Find companies": companies, searches, settings, keys and places. */

export const newToken = () => crypto.randomBytes(16).toString('hex');

/** Ids are whole numbers in PostgreSQL; the API passes them around as text. */
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value);

const camelKey = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** A database row with camelCase names and text ids, as the rest of the code and the admin pages use it. */
export function fromRow(row: any): any {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(row)) out[camelKey(key)] = row[key];
  if (out.id !== undefined) out.id = String(out.id);
  if ('searchId' in out) out.searchId = out.searchId === null ? '' : String(out.searchId);
  if ('companyId' in out) out.companyId = String(out.companyId);
  return out;
}

// What the admin pages get for each company. The unsubscribe secret and the duplicate keys stay on the server.
export const LIST_COLUMNS = `id, name, name_provisional, address, town, country, country_code, phone, website, business_type, sources, search_id,
  domain_key, email, whatsapp, socials, signals, site_status, site_error, site_checked_at, stage, put_aside, unsubscribed, unsubscribed_at,
  send_state, send_at, send_mode, send_error, queued_by, follow_up_wanted, time_zone, emailed_at, first_subject,
  follow_up_state, follow_up_at, follow_up_sent_at, follow_up_error, opens, first_opened_at, clicks, first_clicked_at, result, replied_at, created_at`;

/* ---------- companies found by a search ---------- */

const toStored = (row: any): StoredCompany => ({
  id: String(row.id),
  name: row.name,
  nameProvisional: row.name_provisional,
  address: row.address,
  town: row.town,
  country: row.country,
  countryCode: row.country_code,
  phone: row.phone,
  website: row.website,
  sources: (row.sources || []).map((s: any) => ({ source: s.source as SourceName, sourceId: s.sourceId })),
  domainKey: row.domain_key,
  phoneKey: row.phone_key,
  nameKey: row.name_key,
});

const STORED_COLUMNS: Record<string, string> = {
  name: 'name', nameProvisional: 'name_provisional', address: 'address', town: 'town', country: 'country', countryCode: 'country_code',
  phone: 'phone', website: 'website', sources: 'sources', domainKey: 'domain_key', phoneKey: 'phone_key', nameKey: 'name_key',
};

export const pgCompanyStore: CompanyStore = {
  async candidates(keys: DedupeKeys): Promise<StoredCompany[]> {
    if (!keys.domainKey && !keys.phoneKey && !keys.nameKey) return [];
    const { rows } = await db().query(
      `SELECT * FROM companies
       WHERE ($1 <> '' AND domain_key = $1) OR ($2 <> '' AND phone_key = $2) OR ($3 <> '' AND name_key = $3)
       ORDER BY created_at, id LIMIT 50`,
      [keys.domainKey || '', keys.phoneKey || '', keys.nameKey || '']
    );
    return rows.map(toStored);
  },

  async insert(c: NewCompany): Promise<StoredCompany> {
    const { rows } = await db().query(
      `INSERT INTO companies (name, name_provisional, address, town, country, country_code, phone, website, business_type, sources,
         search_id, domain_key, phone_key, name_key, site_status, unsub_token)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        c.name, c.nameProvisional, c.address, c.town, c.country, c.countryCode, c.phone, c.website, c.businessType, JSON.stringify(c.sources),
        isId(c.searchId) ? Number(c.searchId) : null, c.domainKey, c.phoneKey, c.nameKey, c.website ? 'pending' : 'no_website', newToken(),
      ]
    );
    return toStored(rows[0]);
  },

  // Only the fields a search knows about can be changed here, so a new search
  // can never touch the outreach state (stage, send state, unsubscribe...).
  async update(id: string, patch): Promise<void> {
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [key, value] of Object.entries(patch)) {
      const column = STORED_COLUMNS[key];
      if (!column) continue;
      params.push(key === 'sources' ? JSON.stringify(value) : value);
      sets.push(`${column} = $${params.length}${key === 'sources' ? '::jsonb' : ''}`);
    }
    if (sets.length === 0) return;
    // A company that had no website and now has one is ready to be read.
    if (patch.website) sets.push(`site_status = 'pending'`);
    params.push(Number(id));
    await db().query(`UPDATE companies SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
  },
};

/* ---------- searches ---------- */

// A search that stopped reporting (server restart) is treated as failed after this long.
const STALE_SEARCH_MINUTES = 10;

export async function createSearch(s: { businessType: string; town: string; country: string; radiusKm: number; autopilot: boolean }): Promise<string> {
  const { rows } = await db().query(
    'INSERT INTO company_searches (business_type, town, country, radius_km, autopilot) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [s.businessType, s.town, s.country, s.radiusKm, s.autopilot]
  );
  return String(rows[0].id);
}

export async function saveSearchProgress(id: string, p: SearchProgress): Promise<void> {
  await db().query(
    `UPDATE company_searches SET status = $2, step = $3, sources = $4::jsonb, found = $5, added = $6, merged = $7, skipped_chains = $8, error = $9, updated_at = now()
     WHERE id = $1`,
    [Number(id), p.status, p.step, JSON.stringify(p.sources), p.found, p.added, p.merged, p.skippedChains, p.error]
  );
}

export async function saveSearchLon(id: string, lon: number): Promise<void> {
  await db().query('UPDATE company_searches SET lon = $2 WHERE id = $1', [Number(id), lon]);
}

export async function getSearch(id: string): Promise<any | null> {
  const { rows } = await db().query('SELECT * FROM company_searches WHERE id = $1', [Number(id)]);
  return fromRow(rows[0]);
}

export async function closeStaleSearches(): Promise<void> {
  await db().query(
    `UPDATE company_searches SET status = 'failed', step = 'Stopped', error = 'The search was interrupted. Please run it again.', updated_at = now()
     WHERE status = 'running' AND updated_at < now() - make_interval(mins => $1)`,
    [STALE_SEARCH_MINUTES]
  );
}

export async function runningSearchId(): Promise<string | null> {
  const { rows } = await db().query(`SELECT id FROM company_searches WHERE status = 'running' ORDER BY created_at DESC LIMIT 1`);
  return rows[0] ? String(rows[0].id) : null;
}

/* ---------- settings, keys, autopilot places ---------- */

export interface SettingsRow {
  subject: string;
  body: string;
  followUpBody: string;
  followUpDays: number;
  postalAddress: string;
  autopilotOn: boolean;
}

export async function getSettingsRow(): Promise<SettingsRow> {
  const { rows } = await db().query('SELECT * FROM finder_settings WHERE id = 1');
  const row = fromRow(rows[0]) || {};
  return {
    subject: row.subject || '', body: row.body || '', followUpBody: row.followUpBody || '',
    followUpDays: Number(row.followUpDays) || 4, postalAddress: row.postalAddress || '', autopilotOn: !!row.autopilotOn,
  };
}

export async function saveSettingsRow(s: Omit<SettingsRow, 'autopilotOn'>): Promise<void> {
  await db().query(
    'UPDATE finder_settings SET subject = $1, body = $2, follow_up_body = $3, follow_up_days = $4, postal_address = $5, updated_at = now() WHERE id = 1',
    [s.subject, s.body, s.followUpBody, s.followUpDays, s.postalAddress]
  );
}

export async function saveAutopilotOn(on: boolean): Promise<void> {
  await db().query('UPDATE finder_settings SET autopilot_on = $1, updated_at = now() WHERE id = 1', [on]);
}

export async function getStoredKeys(): Promise<Array<{ source: string; secret: string }>> {
  return (await db().query('SELECT source, secret FROM finder_keys')).rows;
}

export async function saveStoredKey(source: string, secret: string): Promise<void> {
  await db().query(
    'INSERT INTO finder_keys (source, secret) VALUES ($1, $2) ON CONFLICT (source) DO UPDATE SET secret = EXCLUDED.secret, updated_at = now()',
    [source, secret]
  );
}

export async function removeStoredKey(source: string): Promise<void> {
  await db().query('DELETE FROM finder_keys WHERE source = $1', [source]);
}

export interface Place {
  id: string;
  businessType: string;
  town: string;
  country: string;
  radiusKm: number;
  dueAt: Date | null;
  lastRunAt: Date | null;
  lastNote: string;
}

export async function listPlaces(): Promise<Place[]> {
  return (await db().query('SELECT * FROM autopilot_places ORDER BY created_at, id')).rows.map(fromRow);
}

/** Returns 'added', 'duplicate' or 'full'. */
export async function addPlaceRow(p: { businessType: string; town: string; country: string; radiusKm: number }): Promise<'added' | 'duplicate' | 'full'> {
  const count = (await db().query('SELECT count(*)::int AS n FROM autopilot_places')).rows[0].n;
  if (count >= 200) return 'full';
  const { rowCount } = await db().query(
    `INSERT INTO autopilot_places (business_type, town, country, radius_km) VALUES ($1, $2, $3, $4)
     ON CONFLICT (business_type, lower(town), lower(country)) DO NOTHING`,
    [p.businessType, p.town, p.country, p.radiusKm]
  );
  return rowCount === 1 ? 'added' : 'duplicate';
}

export async function removePlaceRow(id: string): Promise<void> {
  await db().query('DELETE FROM autopilot_places WHERE id = $1', [Number(id)]);
}

export async function notePlace(id: string, dueAt: Date, note: string, ran: boolean): Promise<void> {
  await db().query(
    `UPDATE autopilot_places SET due_at = $2::timestamptz, last_note = $3, last_run_at = CASE WHEN $4 THEN now() ELSE last_run_at END WHERE id = $1`,
    [Number(id), iso(dueAt), note, ran]
  );
}

/* ---------- website reading ---------- */

const MAX_SITE_TRIES = 4;
const SITE_RETRY_HOURS = 6;

export async function sitesToRead(limit: number): Promise<Array<{ id: string; website: string }>> {
  const { rows } = await db().query(
    `SELECT id, website FROM companies
     WHERE website <> '' AND (site_status = 'pending' OR (site_status = 'unreachable' AND site_tries < $1 AND site_next_try_at <= now()))
     ORDER BY site_checked_at NULLS FIRST, id LIMIT $2`,
    [MAX_SITE_TRIES, limit]
  );
  return rows.map((r) => ({ id: String(r.id), website: r.website }));
}

export async function saveSiteResult(id: string, r: SiteResult): Promise<void> {
  if (r.status !== 'read') {
    // Not deleted: marked, and (when it just did not answer) tried again later: 6 h, 12 h, 18 h after each miss.
    await db().query(
      `UPDATE companies SET site_status = $2, site_error = $3, site_checked_at = now(), site_tries = site_tries + 1,
         site_next_try_at = CASE WHEN $2 = 'unreachable' THEN now() + make_interval(hours => $4 * (site_tries + 1)) ELSE NULL END, updated_at = now()
       WHERE id = $1`,
      [Number(id), r.status, r.error, SITE_RETRY_HOURS]
    );
    return;
  }
  // An email or phone that is already there is kept. Google rows only carry a
  // placeholder name until the company's own site gives one.
  await db().query(
    `UPDATE companies SET site_status = 'read', site_error = '', site_checked_at = now(), site_tries = site_tries + 1, site_next_try_at = NULL,
       signals = $2::jsonb, socials = $3::jsonb,
       whatsapp = CASE WHEN $4 <> '' THEN $4 ELSE whatsapp END,
       email = CASE WHEN email = '' THEN $5 ELSE email END,
       phone = CASE WHEN phone = '' THEN $6 ELSE phone END,
       name = CASE WHEN name_provisional AND $7 <> '' THEN $7 ELSE name END,
       name_provisional = CASE WHEN name_provisional AND $7 <> '' THEN false ELSE name_provisional END,
       updated_at = now()
     WHERE id = $1`,
    [Number(id), JSON.stringify(r.signals), JSON.stringify(r.socials), r.whatsapp, r.email, r.phone, r.name]
  );
}

/* ---------- lists for the admin pages ---------- */

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

function textSearch(q: string, params: unknown[]): string {
  if (!q) return '';
  params.push(likePattern(q));
  const p = `$${params.length}`;
  return ` AND (name ILIKE ${p} OR domain_key ILIKE ${p} OR website ILIKE ${p} OR email ILIKE ${p})`;
}

const TO_SEND_FILTERS: Record<string, string> = {
  all: 'AND NOT put_aside',
  has_email: `AND NOT put_aside AND email <> ''`,
  ready: `AND NOT put_aside AND email <> '' AND NOT unsubscribed AND bounced_at IS NULL AND send_state = 'none' AND country_code NOT IN ('de', 'at')`,
  no_email: `AND NOT put_aside AND email = '' AND site_status <> 'pending'`,
  queued: `AND NOT put_aside AND send_state IN ('queued', 'sending')`,
  failed: `AND NOT put_aside AND send_state = 'failed'`,
  put_aside: 'AND put_aside',
};

export async function listToSend(filter: string, q: string, page: number, pageSize: number) {
  const params: unknown[] = [];
  const where = `stage = 'to_send' ${TO_SEND_FILTERS[filter] || TO_SEND_FILTERS.all}${textSearch(q, params)}`;
  const total = (await db().query(`SELECT count(*)::int AS n FROM companies WHERE ${where}`, params)).rows[0].n as number;
  const rows = (
    await db().query(`SELECT ${LIST_COLUMNS} FROM companies WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params)
  ).rows.map(fromRow);
  const counts = (
    await db().query(
      `SELECT count(*) FILTER (WHERE site_status = 'pending' AND website <> '')::int AS reading,
              count(*) FILTER (WHERE send_state IN ('queued', 'sending'))::int AS queued,
              count(*) FILTER (WHERE send_state = 'failed')::int AS failed
       FROM companies WHERE stage = 'to_send'`
    )
  ).rows[0];
  return { rows, total, counts };
}

const EMAILED_FILTERS: Record<string, string> = {
  all: '',
  opened: 'AND opens > 0',
  not_opened: 'AND opens = 0',
  clicked: 'AND clicks > 0',
  opened_no_reply: `AND opens > 0 AND result = 'waiting'`,
  replied: `AND result IN ('replied', 'meeting')`,
  won: `AND result = 'won'`,
};

export async function listEmailedRows(filter: string, q: string, page: number, pageSize: number) {
  const params: unknown[] = [];
  const where = `stage = 'emailed' ${EMAILED_FILTERS[filter] || ''}${textSearch(q, params)}`;
  const total = (await db().query(`SELECT count(*)::int AS n FROM companies WHERE ${where}`, params)).rows[0].n as number;
  const rows = (
    await db().query(`SELECT ${LIST_COLUMNS} FROM companies WHERE ${where} ORDER BY emailed_at DESC, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params)
  ).rows.map(fromRow);
  const stats = (
    await db().query(
      `SELECT count(*)::int AS sent,
              count(*) FILTER (WHERE opens > 0)::int AS opened,
              count(*) FILTER (WHERE clicks > 0)::int AS clicked,
              count(*) FILTER (WHERE result IN ('replied', 'meeting', 'won'))::int AS replied,
              count(*) FILTER (WHERE result = 'won')::int AS won
       FROM companies WHERE stage = 'emailed'`
    )
  ).rows[0];
  return { rows, total, stats };
}

/* ---------- single company actions ---------- */

export async function setPutAsideRow(id: string, putAside: boolean): Promise<void> {
  await db().query(`UPDATE companies SET put_aside = $2, updated_at = now() WHERE id = $1 AND stage = 'to_send'`, [Number(id), putAside]);
}

export async function getCompanyState(id: string): Promise<{ stage: string; unsubscribed: boolean; sendState: string } | null> {
  const { rows } = await db().query('SELECT stage, unsubscribed, send_state FROM companies WHERE id = $1', [Number(id)]);
  return fromRow(rows[0]);
}

/** Deletes a company only if it was never emailed, has not unsubscribed and is not waiting to be sent. */
export async function deleteCompanyRow(id: string): Promise<boolean> {
  const { rowCount } = await db().query(
    `DELETE FROM companies c WHERE c.id = $1 AND c.stage = 'to_send' AND NOT c.unsubscribed AND c.send_state IN ('none', 'failed')
       AND NOT EXISTS (SELECT 1 FROM company_emails e WHERE e.company_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM company_calls k WHERE k.company_id = c.id)`,
    [Number(id)]
  );
  return rowCount === 1;
}

export async function setResultRow(id: string, result: string): Promise<boolean> {
  const { rowCount } = await db().query(
    `UPDATE companies SET result = $2, replied_at = CASE WHEN $2 <> 'waiting' THEN now() ELSE replied_at END,
       follow_up_state = CASE WHEN $2 <> 'waiting' AND follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END,
       follow_up_at = CASE WHEN $2 <> 'waiting' AND follow_up_state IN ('queued', 'failed') THEN NULL ELSE follow_up_at END,
       updated_at = now()
     WHERE id = $1`,
    [Number(id), result]
  );
  return rowCount === 1;
}
