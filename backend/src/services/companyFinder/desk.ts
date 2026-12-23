import { db } from '../../config/pg';
import { inBestWindow, inCallWindow, nextBestTime, nextCallTime } from './bestTime';
import { timeZoneFor } from './country';
import { domainKey, keysFor } from './dedupe';
import { cleanEmail } from './emailPicker';
import { fillTemplate, placeholders } from './pitch';
import { fromRow, LIST_COLUMNS, newToken } from './pgStore';

/**
 * The working list on the Find companies page: every company with an email
 * address that was not emailed yet, with its own local time, the best time to email and to phone,
 * and a WhatsApp message ready to send by hand.
 */

export const DEFAULT_WHATSAPP = [
  'Hi {company} team, quick question: how many calls and messages go unanswered when you are busy or closed?',
  'We build AI assistants for {type} that answer, book and follow up day and night.',
  'Would a short demo made for {company} be useful? Zia, Greatodeal (greatodeal.com)',
].join(' ');

const READY = `AND NOT put_aside AND email <> '' AND NOT unsubscribed AND bounced_at IS NULL AND send_state = 'none' AND country_code NOT IN ('de', 'at')`;
// An email address is a must: a company without one is kept out of the list.
// Its row stays in the table, so the next search does not read its website again.
const LISTED = `stage = 'to_send' AND email <> ''`;

const FILTERS: Record<string, string> = {
  to_send: 'AND NOT put_aside',
  ready: READY,
  call_now: `AND NOT put_aside AND phone <> ''`,
  email_now: READY,
  queued: `AND NOT put_aside AND send_state IN ('queued', 'sending')`,
  failed: `AND NOT put_aside AND send_state = 'failed'`,
  put_aside: 'AND put_aside',
  whatsapp_sent: 'AND whatsapp_sent_at IS NOT NULL',
};
// These two depend on the clock in each company's own country, so they are worked out here, not in SQL.
const CLOCK_FILTERS = new Set(['call_now', 'email_now']);
const MOST_FOR_CLOCK = 5000;

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

export interface DeskQuery {
  filter: string;
  country: string;
  q: string;
  page: number;
  pageSize: number;
}

/** Adds the clock facts to a row. */
function withClock(row: any, whatsappText: string, now: Date) {
  const timeZone = timeZoneFor(row.countryCode, row.searchLon);
  const text = fillTemplate(whatsappText || DEFAULT_WHATSAPP, placeholders({
    name: row.name, nameProvisional: row.nameProvisional, domainKey: row.domainKey || '', town: row.town, businessType: row.businessType, signals: row.signals,
  } as any));
  const { searchLon: _lon, ...rest } = row;
  return {
    ...rest,
    timeZone,
    bestEmailAt: nextBestTime(now, timeZone).toISOString(),
    bestCallAt: nextCallTime(now, timeZone).toISOString(),
    emailNow: inBestWindow(now, timeZone),
    callNow: inCallWindow(now, timeZone),
    whatsappText: text,
  };
}

const SELECT = `SELECT c.*, (SELECT s.lon FROM company_searches s WHERE s.id = c.search_id) AS search_lon
  FROM (SELECT ${LIST_COLUMNS}, whatsapp_sent_at FROM companies WHERE `;

export async function listDesk(query: DeskQuery, whatsappText: string, now: Date = new Date()) {
  const params: unknown[] = [];
  let where = `${LISTED} ${FILTERS[query.filter] || FILTERS.to_send}`;
  if (query.country) {
    params.push(query.country);
    where += ` AND country = $${params.length}`;
  }
  if (query.q) {
    params.push(likePattern(query.q));
    const p = `$${params.length}`;
    where += ` AND (name ILIKE ${p} OR domain_key ILIKE ${p} OR website ILIKE ${p} OR email ILIKE ${p} OR town ILIKE ${p})`;
  }
  const order = 'ORDER BY created_at DESC, id DESC';
  const offset = (query.page - 1) * query.pageSize;

  if (CLOCK_FILTERS.has(query.filter)) {
    const all = (await db().query(`${SELECT}${where} ${order} LIMIT ${MOST_FOR_CLOCK}) c`, params)).rows.map((r) => withClock(fromRow(r), whatsappText, now));
    const kept = all.filter((r) => (query.filter === 'call_now' ? r.callNow : r.emailNow));
    return { rows: kept.slice(offset, offset + query.pageSize), total: kept.length };
  }

  const total = (await db().query(`SELECT count(*)::int AS n FROM companies WHERE ${where}`, params)).rows[0].n as number;
  const rows = (await db().query(`${SELECT}${where} ${order} LIMIT ${query.pageSize} OFFSET ${offset}) c`, params)).rows.map((r) => withClock(fromRow(r), whatsappText, now));
  return { rows, total };
}

/** The numbers shown above the list. */
export async function deskCounts(now: Date = new Date()) {
  const n = (
    await db().query(
      `SELECT count(*) FILTER (WHERE ${LISTED} AND NOT put_aside)::int AS to_send,
              count(*) FILTER (WHERE stage = 'to_send' ${READY})::int AS ready,
              count(*) FILTER (WHERE stage = 'to_send' AND send_state IN ('queued', 'sending'))::int AS queued,
              count(*) FILTER (WHERE stage = 'to_send' AND send_state = 'failed')::int AS failed,
              count(*) FILTER (WHERE ${LISTED} AND put_aside)::int AS put_aside,
              count(*) FILTER (WHERE stage = 'to_send' AND site_status = 'pending' AND website <> '')::int AS reading,
              count(*) FILTER (WHERE stage = 'to_send' AND email = '' AND NOT (site_status = 'pending' AND website <> ''))::int AS no_email,
              count(*) FILTER (WHERE stage = 'emailed')::int AS emailed,
              count(*) FILTER (WHERE emailed_at >= date_trunc('day', now()))::int AS sent_today,
              count(*) FILTER (WHERE stage = 'to_send' AND send_state = 'queued' AND queued_by = 'autopilot')::int AS autopilot_waiting,
              min(send_at) FILTER (WHERE stage = 'to_send' AND send_state = 'queued') AS next_send_at
       FROM companies`
    )
  ).rows[0];

  // "Good time now" depends on each company's own clock.
  const clock = (
    await db().query(
      `SELECT c.country_code, c.phone, c.ok_email, (SELECT s.lon FROM company_searches s WHERE s.id = c.search_id) AS lon
       FROM (SELECT country_code, phone, search_id, (TRUE ${READY}) AS ok_email FROM companies WHERE ${LISTED} AND NOT put_aside ORDER BY id DESC LIMIT ${MOST_FOR_CLOCK}) c`
    )
  ).rows;
  let callNow = 0;
  let emailNow = 0;
  for (const row of clock) {
    const zone = timeZoneFor(row.country_code, row.lon);
    if (row.phone && inCallWindow(now, zone)) callNow += 1;
    if (row.ok_email && inBestWindow(now, zone)) emailNow += 1;
  }

  const countries = (
    await db().query(`SELECT country, count(*)::int AS n FROM companies WHERE ${LISTED} AND country <> '' GROUP BY country ORDER BY country`)
  ).rows as Array<{ country: string; n: number }>;

  return { ...fromRow(n), callNow, emailNow, countries };
}

/* ---------- actions on one company ---------- */

export interface CompanyEdit {
  name: string;
  email: string;
  phone: string;
  whatsapp: string;
}

/** Changes the contact details of a company that was not emailed yet. Returns an error text, or '' when saved. */
export async function editCompanyRow(id: string, edit: CompanyEdit): Promise<string> {
  const email = edit.email ? cleanEmail(edit.email) : '';
  if (edit.email && !email) return 'That email address does not look right.';
  if (!edit.name) return 'The name cannot be empty.';
  const whatsapp = edit.whatsapp.replace(/[^\d]/g, '').slice(0, 20);
  const { rowCount } = await db().query(
    `UPDATE companies SET name = $2, name_provisional = false,
       bounced_at = CASE WHEN lower(email) <> lower($3) THEN NULL ELSE bounced_at END,
       bounce_reason = CASE WHEN lower(email) <> lower($3) THEN '' ELSE bounce_reason END,
       email = $3, phone = $4, whatsapp = $5, updated_at = now()
     WHERE id = $1 AND stage = 'to_send' AND send_state IN ('none', 'failed')`,
    [Number(id), edit.name.slice(0, 200), email, edit.phone.slice(0, 40), whatsapp]
  );
  return rowCount === 1 ? '' : 'This company cannot be changed now (it is waiting to send, or was already emailed).';
}

/** Puts the company's website back in the line to be read. */
export async function readSiteAgainRow(id: string): Promise<boolean> {
  const { rowCount } = await db().query(
    `UPDATE companies SET site_status = 'pending', site_error = '', site_tries = 0, site_next_try_at = NULL, updated_at = now() WHERE id = $1 AND website <> ''`,
    [Number(id)]
  );
  return rowCount === 1;
}

export async function setWhatsappSentRow(id: string, sent: boolean): Promise<boolean> {
  const { rowCount } = await db().query(`UPDATE companies SET whatsapp_sent_at = CASE WHEN $2 THEN now() ELSE NULL END, updated_at = now() WHERE id = $1`, [Number(id), sent]);
  return rowCount === 1;
}

/** The next companies that are ready for their email, oldest first. */
export async function nextReadyIds(limit: number): Promise<string[]> {
  const { rows } = await db().query(`SELECT id FROM companies WHERE stage = 'to_send' ${READY} AND send_error = '' ORDER BY created_at, id LIMIT $1`, [limit]);
  return rows.map((r) => String(r.id));
}

/** Removes every company that was never emailed and is not waiting to send. Emailed and unsubscribed ones always stay. */
export async function clearNotEmailed(): Promise<number> {
  const { rowCount } = await db().query(
    `DELETE FROM companies c WHERE c.stage = 'to_send' AND NOT c.unsubscribed AND c.send_state IN ('none', 'failed')
       AND NOT EXISTS (SELECT 1 FROM company_emails e WHERE e.company_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM company_calls k WHERE k.company_id = c.id)`
  );
  return rowCount;
}

/** Adds one company by its website. Returns 'added', 'duplicate' or an error text. */
export async function addByHand(input: { website: string; name: string; email: string; country: string; countryCode: string; phone: string }): Promise<string> {
  const key = domainKey(input.website);
  if (!key) return 'That does not look like a website address.';
  const email = input.email ? cleanEmail(input.email) : '';
  if (input.email && !email) return 'That email address does not look right.';
  const name = input.name || key.split('/')[0];
  const keys = keysFor({ website: input.website, phone: input.phone, countryCode: input.countryCode, name, town: '' });
  const existing = await db().query(`SELECT 1 FROM companies WHERE domain_key = $1 LIMIT 1`, [keys.domainKey]);
  if (existing.rows.length > 0) return 'duplicate';
  await db().query(
    `INSERT INTO companies (name, name_provisional, country, country_code, phone, website, business_type, sources, domain_key, phone_key, name_key, email, site_status, unsub_token)
     VALUES ($1, $2, $3, $4, $5, $6, '', '[]'::jsonb, $7, $8, $9, $10, 'pending', $11)`,
    [name.slice(0, 200), !input.name, input.country, input.countryCode.toLowerCase(), input.phone.slice(0, 40), input.website.slice(0, 300), keys.domainKey, keys.phoneKey || '', keys.nameKey || '', email, newToken()]
  );
  return 'added';
}

/* ---------- autopilot ---------- */

/** Makes a place due right away, so autopilot searches it on its next turn. */
export async function searchPlaceAgainRow(id: string): Promise<boolean> {
  const { rowCount } = await db().query(`UPDATE autopilot_places SET due_at = now(), last_note = 'Asked to search again.' WHERE id = $1`, [Number(id)]);
  return rowCount === 1;
}

/** Most emails in any 24 hours (0: no limit). The mailbox plan has its own limit; this keeps us under it. */
export async function getDailyEmails(): Promise<number> {
  const { rows } = await db().query('SELECT daily_emails FROM finder_settings WHERE id = 1');
  return Number(rows[0]?.daily_emails) || 0;
}

export async function saveDailyEmails(n: number): Promise<void> {
  await db().query('UPDATE finder_settings SET daily_emails = $1, updated_at = now() WHERE id = 1', [n]);
}

/** First emails and follow-ups sent in the 24 hours before `now`. */
export async function sentLastDay(now: Date = new Date()): Promise<number> {
  const { rows } = await db().query(
    `SELECT (count(*) FILTER (WHERE emailed_at > $1::timestamptz - interval '24 hours')
           + count(*) FILTER (WHERE follow_up_sent_at > $1::timestamptz - interval '24 hours'))::int AS n FROM companies`,
    [now.toISOString()]
  );
  return Number(rows[0]?.n) || 0;
}

export async function getWhatsappText(): Promise<string> {
  const { rows } = await db().query('SELECT whatsapp_text FROM finder_settings WHERE id = 1');
  return rows[0]?.whatsapp_text || '';
}

export async function saveWhatsappText(text: string): Promise<void> {
  await db().query('UPDATE finder_settings SET whatsapp_text = $1, updated_at = now() WHERE id = 1', [text]);
}
