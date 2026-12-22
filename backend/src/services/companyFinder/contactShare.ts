/**
 * Someone gave us a way to reach them: a phone number, another email, a profile or booking link, in
 * an email reply, a LinkedIn DM or on a call. Those leads are kept apart ("Shared contact") and the
 * admin is told loudly: the bell, and a WhatsApp alert, until the admin marks them as contacted.
 */
import { db } from '../../config/pg';
import { notify } from '../../utils/notify';
import { sendWhatsAppAlert } from '../../utils/whatsapp';
import { withoutQuote } from './mailThread';

export interface Contacts { phones: string[]; emails: string[]; links: string[] }

const OWN_DOMAINS = /@(?:[\w-]+\.)*greatodeal\.(?:com|tech)$/i;
const NO_REPLY = /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)@/i;
const EMAIL_RX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RX = /(?:\+|00)?\d[\d\s().-]{6,20}\d/g;
const LINK_RX = /https?:\/\/(?:www\.)?(?:linkedin\.com\/in\/|wa\.me\/|api\.whatsapp\.com\/send|calendly\.com\/|cal\.com\/|t\.me\/|m\.me\/|facebook\.com\/|instagram\.com\/)[^\s<>")\]]+/gi;
// numbers that are not phone numbers: dates, times, money, tracking ids in links
const NOT_PHONE = /^(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})$/;

export function empty(c: Contacts): boolean {
  return !c.phones.length && !c.emails.length && !c.links.length;
}

/**
 * The ways to reach them in their own words (the quoted email below is left out, and so are our own
 * number, our addresses, and the address they wrote from, which we have already).
 */
export function findContacts(text: string, opts: { ourNumbers?: string[]; fromAddress?: string } = {}): Contacts {
  const words = withoutQuote(String(text || ''))
    .split('\n')
    .filter((l) => !/unsubscribe|jail rd|greatodeal\.(?:com|tech)/i.test(l)) // our own footer, if it was not quoted with ">"
    .join('\n');
  const ours = (opts.ourNumbers || []).map((n) => n.replace(/\D/g, '')).filter(Boolean);
  const from = (opts.fromAddress || '').toLowerCase().match(/[^\s<]+@[^\s>]+/)?.[0] || '';

  const links = [...new Set((words.match(LINK_RX) || []).map((l) => l.replace(/[.,;:!?]+$/, '')))]
    .filter((l) => !ours.some((n) => l.includes(n)))
    .slice(0, 5);
  const noLinks = words.replace(/https?:\/\/\S+/g, ' ');

  const emails = [...new Set((noLinks.match(EMAIL_RX) || []).map((e) => e.toLowerCase()))]
    .filter((e) => e !== from && !OWN_DOMAINS.test(e) && !NO_REPLY.test(e))
    .slice(0, 5);

  const phones: string[] = [];
  for (const raw of noLinks.replace(EMAIL_RX, ' ').match(PHONE_RX) || []) {
    const shown = raw.trim();
    const digits = shown.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15 || NOT_PHONE.test(shown)) continue;
    if (/^(?:19|20)\d{2}$/.test(digits.slice(0, 4)) && digits.length === 8) continue; // 20261222
    if (ours.some((n) => n.endsWith(digits.slice(-9)) || digits.endsWith(n.slice(-9)))) continue;
    if (!phones.some((p) => p.replace(/\D/g, '') === digits)) phones.push(shown.replace(/\s+/g, ' '));
    if (phones.length >= 5) break;
  }
  return { phones, emails, links };
}

export function contactLines(c: Contacts): string[] {
  return [
    ...c.phones.map((p) => `Phone: ${p}`),
    ...c.emails.map((e) => `Email: ${e}`),
    ...c.links.map((l) => `Link: ${l}`),
  ];
}

function merge(old: Partial<Contacts> | null | undefined, add: Contacts): Contacts {
  const join = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])].slice(0, 8);
  return { phones: join(old?.phones, add.phones), emails: join(old?.emails, add.emails), links: join(old?.links, add.links) };
}

export const contactOutside = {
  tell: (title: string, message: string, meta: Record<string, unknown>) => notify('contact_shared', title, message, undefined, meta),
  whatsapp: (text: string) => sendWhatsAppAlert(text),
};

/** A company gave a way to reach them: kept on the company, and the admin is told at once. */
export async function companyShared(companyId: number, found: Contacts, source: string, said = ''): Promise<boolean> {
  if (empty(found)) return false;
  const c = (await db().query('SELECT id, name, contact_details FROM companies WHERE id = $1', [companyId])).rows[0];
  if (!c) return false;
  const before = merge(c.contact_details, { phones: [], emails: [], links: [] });
  const after = merge(c.contact_details, found);
  if (contactLines(after).length === contactLines(before).length) return false; // nothing new: told before
  await db().query('UPDATE companies SET contact_details = $2, contact_shared_at = now(), contact_done_at = NULL, updated_at = now() WHERE id = $1', [companyId, JSON.stringify(after)]);
  const lines = contactLines(found);
  await contactOutside.tell(`Hot lead: ${c.name} shared their contact`, [`By ${source}.`, ...lines, said && `They said: ${said.slice(0, 200)}`, 'Contact them now: Replies & Deals, Shared contact.'].filter(Boolean).join('\n'),
    { companyId: String(companyId), kind: 'contact' });
  contactOutside.whatsapp(`HOT LEAD: ${c.name} shared their contact (${source}). ${lines.join(', ')}. Contact them now.`).catch(() => undefined);
  return true;
}

/** Someone on LinkedIn gave a way to reach them. */
export async function chatShared(chatId: string, found: Contacts, said = ''): Promise<boolean> {
  if (empty(found)) return false;
  const c = (await db().query('SELECT chat_id, name, contact_details FROM li_chats WHERE chat_id = $1', [chatId])).rows[0];
  if (!c) return false;
  const before = merge(c.contact_details, { phones: [], emails: [], links: [] });
  const after = merge(c.contact_details, found);
  if (contactLines(after).length === contactLines(before).length) return false;
  await db().query('UPDATE li_chats SET contact_details = $2, contact_shared_at = now(), contact_done_at = NULL WHERE chat_id = $1', [chatId, JSON.stringify(after)]);
  const who = c.name || 'Someone';
  const lines = contactLines(found);
  await contactOutside.tell(`Hot lead: ${who} shared their contact on LinkedIn`, [...lines, said && `They said: ${said.slice(0, 200)}`, 'Contact them now: LinkedIn DMs.'].filter(Boolean).join('\n'),
    { chatId, kind: 'contact' });
  contactOutside.whatsapp(`HOT LEAD: ${who} shared their contact on LinkedIn. ${lines.join(', ')}. Contact them now.`).catch(() => undefined);
  return true;
}

/** Everyone who shared a way to reach them and was not contacted yet: companies and LinkedIn people. */
export async function hotContacts(): Promise<Array<{ source: 'company' | 'linkedin'; id: string; name: string; place: string; details: Contacts; sharedAt: string; link: string }>> {
  const companies = await db().query(
    `SELECT id, name, town, country, contact_details, contact_shared_at FROM companies
     WHERE contact_shared_at IS NOT NULL AND contact_done_at IS NULL AND result NOT IN ('won', 'not_interested') AND NOT unsubscribed
     ORDER BY contact_shared_at DESC LIMIT 50`
  );
  const chats = await db().query(
    `SELECT chat_id, name, headline, contact_details, contact_shared_at FROM li_chats
     WHERE contact_shared_at IS NOT NULL AND contact_done_at IS NULL AND stage NOT IN ('won', 'lost')
     ORDER BY contact_shared_at DESC LIMIT 50`
  ).catch(() => ({ rows: [] as any[] }));
  const out = [
    ...companies.rows.map((r) => ({ source: 'company' as const, id: String(r.id), name: r.name, place: [r.town, r.country].filter(Boolean).join(', '),
      details: merge(r.contact_details, { phones: [], emails: [], links: [] }), sharedAt: new Date(r.contact_shared_at).toISOString(), link: `/admin/dashboard/conversation/${r.id}` })),
    ...chats.rows.map((r) => ({ source: 'linkedin' as const, id: String(r.chat_id), name: r.name || 'LinkedIn contact', place: r.headline || '',
      details: merge(r.contact_details, { phones: [], emails: [], links: [] }), sharedAt: new Date(r.contact_shared_at).toISOString(), link: '/admin/dashboard/linkedin-dms' })),
  ];
  return out.sort((a, b) => b.sharedAt.localeCompare(a.sharedAt));
}

/** The admin reached them: they leave the Shared contact list (until they share something new). */
export async function contactDone(source: string, id: string): Promise<boolean> {
  const r = source === 'linkedin'
    ? await db().query('UPDATE li_chats SET contact_done_at = now() WHERE chat_id = $1 RETURNING chat_id', [id])
    : await db().query('UPDATE companies SET contact_done_at = now(), updated_at = now() WHERE id = $1 RETURNING id', [Number(id) || 0]);
  return !!r.rows[0];
}
