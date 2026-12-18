import { isFreeMailDomain } from './emailPicker';
import { db } from '../../config/pg';
import { sendPlainEmail } from '../../utils/emailService';
import MailMessage from '../../models/MailMessage';
import { cleanEmail } from './emailPicker';

/**
 * The email conversation with one company, like a chat: every email we sent it (first email, follow-up,
 * details after the call, demo, replies typed by the admin) and every email it sent us, in time order.
 */

export interface ThreadItem { side: 'us' | 'them'; kind: string; from: string; to: string; subject: string; text: string; at: string | null; opens?: number }

const KINDS: Record<string, string> = { first: 'First email', followup: 'Follow-up', info: 'Details after the call', demo: 'Demo email', reply: 'Your reply', them: 'Their email' };

/** Their emails, read from the mailbox. Swapped for a fake in tests. */
async function realInbox(addresses: string[], domain = ''): Promise<Array<{ from: string; subject: string; text: string; at: Date | null }>> {
  const found: Array<{ from: string; subject: string; text: string; at: Date | null }> = [];
  const seen = new Set<string>();
  // a colleague writing from the company's own domain belongs to the conversation too; Junk is read as well
  const senders: any[] = [...addresses, ...(domain ? [new RegExp(`@${domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')] : [])];
  for (const who of senders) {
    const rows = await MailMessage.find({ folder: { $in: ['inbox', 'spam'] }, from: who }).sort({ date: -1 }).limit(50).lean();
    for (const m of rows as any[]) {
      if (seen.has(String(m._id))) continue;
      seen.add(String(m._id));
      const from = String(m.from || '');
      found.push({ from, subject: m.subject || '', text: m.textBody || String(m.htmlBody || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ''), at: m.date ? new Date(m.date) : null });
    }
  }
  return found;
}

export const threadOutside = {
  inbox: realInbox,
  mail: (email: { to: string; subject: string; html: string; text: string }) => sendPlainEmail(email),
};

/** The words they wrote, without the copy of our email under it. */
export function withoutQuote(text: string): string {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const cut = lines.findIndex((l) => /^On .{5,200}wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message\s*-{2,}/i.test(l.trim()) || /^From: .+@/.test(l.trim()));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).filter((l) => !l.trim().startsWith('>'));
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
}

/** Kept so the conversation can show it. A password in the text is never kept. */
export async function logMail(companyId: number, kind: 'info' | 'demo' | 'reply', to: string, subject: string, body: string): Promise<void> {
  const safe = String(body || '').replace(/^(Password:).*$/gim, '$1 (hidden)').slice(0, 20000);
  await db().query('INSERT INTO company_mail (company_id, kind, to_address, subject, body) VALUES ($1, $2, $3, $4, $5)', [companyId, kind, to, subject.slice(0, 300), safe]);
}

export async function companyThread(companyId: number): Promise<{ company: { id: number; name: string; email: string; place: string; unsubscribed: boolean }; items: ThreadItem[]; replyTo: string; replySubject: string } | null> {
  const c = (await db().query('SELECT id, name, email, town, country, unsubscribed FROM companies WHERE id = $1', [companyId])).rows[0];
  if (!c) return null;
  const items: ThreadItem[] = [];
  const pitch = await db().query(`SELECT kind, to_address, subject, body, sent_at, open_count FROM company_emails WHERE company_id = $1 AND status = 'sent'`, [companyId]);
  for (const e of pitch.rows) items.push({ side: 'us', kind: KINDS[e.kind] || e.kind, from: '', to: e.to_address, subject: e.subject, text: e.body, at: e.sent_at ? new Date(e.sent_at).toISOString() : null, opens: e.open_count });
  const logged = await db().query('SELECT kind, to_address, subject, body, sent_at FROM company_mail WHERE company_id = $1', [companyId]);
  for (const e of logged.rows) items.push({ side: 'us', kind: KINDS[e.kind] || e.kind, from: '', to: e.to_address, subject: e.subject, text: e.body, at: new Date(e.sent_at).toISOString() });
  // emails sent before the conversation was kept: only that they went out is known
  const calls = await db().query('SELECT contact_email, info_sent_at, info_note, demo_sent_at, demo_note FROM company_calls WHERE company_id = $1', [companyId]);
  const has = (kind: string) => logged.rows.some((e) => e.kind === kind);
  for (const k of calls.rows) {
    if (k.info_sent_at && !has('info')) items.push({ side: 'us', kind: KINDS.info, from: '', to: String(k.info_note || '').replace(/^Sent to /, ''), subject: '', text: 'This email went out before the conversation was kept here, so its words are not shown.', at: new Date(k.info_sent_at).toISOString() });
    if (k.demo_sent_at && !has('demo')) items.push({ side: 'us', kind: KINDS.demo, from: '', to: String(k.demo_note || '').replace(/^Sent to /, ''), subject: '', text: 'This email went out before the conversation was kept here, so its words are not shown.', at: new Date(k.demo_sent_at).toISOString() });
  }
  const addresses = [...new Set([c.email, ...calls.rows.map((k) => k.contact_email), ...items.map((i) => i.to)].map((a) => cleanEmail(String(a || '')) || '').filter(Boolean).map((a) => a.toLowerCase()))];
  let theirs: Awaited<ReturnType<typeof realInbox>> = [];
  try {
    theirs = await threadOutside.inbox(addresses, c.domain_key && !isFreeMailDomain(String(c.domain_key)) ? String(c.domain_key) : '');
  } catch {
    theirs = []; // the mailbox could not be read: our side is still shown
  }
  for (const m of theirs) items.push({ side: 'them', kind: KINDS.them, from: m.from, to: '', subject: m.subject, text: withoutQuote(m.text), at: m.at ? m.at.toISOString() : null });
  items.sort((a, b) => new Date(a.at || 0).getTime() - new Date(b.at || 0).getTime());
  const lastThem = [...items].reverse().find((i) => i.side === 'them');
  const last = [...items].reverse().find((i) => i.subject);
  const subject = last ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : `Greatodeal and ${c.name}`;
  return {
    company: { id: c.id, name: c.name, email: c.email || '', place: [c.town, c.country].filter(Boolean).join(', '), unsubscribed: !!c.unsubscribed },
    items, replyTo: lastThem?.from || addresses[addresses.length - 1] || '', replySubject: subject,
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The admin answers from the conversation page: a plain email in his own words. Returns why not, or ''. */
export async function sendReply(companyId: number, to: string, subject: string, body: string): Promise<string> {
  const c = (await db().query('SELECT id, unsubscribed FROM companies WHERE id = $1', [companyId])).rows[0];
  if (!c) return 'Company not found.';
  if (c.unsubscribed) return 'They asked for no more emails, so this was not sent.';
  const address = cleanEmail(to || '');
  if (!address) return 'That email address does not look right.';
  if (!subject.trim() || !body.trim()) return 'Write a subject and a message first.';
  try {
    await threadOutside.mail({ to: address, subject: subject.trim().slice(0, 300), text: body.trim(), html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">${esc(body.trim()).replace(/\n/g, '<br>')}</div>` });
  } catch (err) {
    return `Not sent: the mail server said ${(err instanceof Error ? err.message : 'no').slice(0, 180)}`;
  }
  await logMail(companyId, 'reply', address, subject.trim(), body.trim());
  // they are answered: an answer the AI wrote and that has not gone yet is not sent as well
  await db().query(`UPDATE deal_answers SET state = 'skipped', send_at = NULL, error = 'You answered yourself.' WHERE company_id = $1 AND state IN ('drafting', 'ready')`, [companyId]);
  return '';
}
