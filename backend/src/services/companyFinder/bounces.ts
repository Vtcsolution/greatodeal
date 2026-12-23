import { db, iso } from '../../config/pg';

/**
 * "Mail Delivery System: Undelivered Mail Returned to Sender".
 * Such a notice is not shown in the Inbox, and an address that does not exist
 * is marked on its company, so it gets no more emails or follow-ups.
 */

const BOUNCE_SENDER = /^(mailer-?daemon|postmaster|mail-?delivery|bounces?)([+@.]|$)/i;
const BOUNCE_NAME = /^(mail delivery (system|subsystem)|mail delivery|mailer-?daemon|postmaster)/i;
const BOUNCE_SUBJECT = /(undeliver(ed|able)|delivery status notification|mail delivery (failed|failure|subsystem)|returned (mail|to sender)|delivery (has )?failed|failure notice|could not be delivered|wasn'?t delivered|not delivered|message blocked|delivery failure)/i;

/** True for a notice that an email we sent could not be delivered (or is delayed). */
export function isBounce(subject: string, from: string, fromName = ''): boolean {
  const addr = String(from || '').trim().toLowerCase();
  if (BOUNCE_SENDER.test(addr) || BOUNCE_NAME.test(String(fromName || '').trim())) return true;
  return BOUNCE_SUBJECT.test(String(subject || ''));
}

// Only a "this address does not work" answer marks an address; a delay or a full mailbox does not.
const DELAY = /(delay(ed)?|will (be )?retr(y|ied)|still trying|temporar(y|ily)|not yet been delivered|warning:)/i;
const HARD = /(\b5\.\d{1,3}\.\d{1,3}\b|\b55[0-4]\b|user unknown|unknown user|no such (user|mailbox|recipient)|does not exist|doesn'?t exist|address rejected|recipient rejected|invalid (recipient|address|mailbox)|mailbox (unavailable|not found|disabled)|account (is )?(disabled|inactive|suspended)|address couldn'?t be found|couldn'?t be found|address not found|host or domain name not found|domain (not found|does not exist)|unrouteable|unroutable|no mx|name or service not known|permanent(ly)? (error|failure))/i;

const FINAL_SUBJECT = /(returned to sender|undeliverable|delivery status notification \(failure\)|mail delivery failed|delivery (has )?failed|failure notice)/i;

/** True when the notice says the address is wrong for good (not only delayed). */
export function isHardBounce(subject: string, text: string): boolean {
  const all = `${subject}\n${text}`;
  if (HARD.test(all)) return true;
  // a notice that says it gave up ("returned to sender", "failure") is final, whatever the reason
  return FINAL_SUBJECT.test(subject) && !isDelayOnly(subject, text);
}

/** True when it is only a "still trying" notice. */
export function isDelayOnly(subject: string, text: string): boolean {
  return DELAY.test(subject) && !/\b5\.\d{1,3}\.\d{1,3}\b|\b55[0-4]\b/.test(text);
}

const EMAIL = /[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/**
 * The addresses the notice says failed. Structured lines first (Final-Recipient,
 * "<x@y>: host ... said", "wasn't delivered to x@y"); otherwise every address in it.
 * Our own addresses (or whole domains, given as "@domain") and mail-system addresses are left out.
 */
export function failedAddresses(text: string, own: string[] = []): string[] {
  const t = String(text || '');
  const skip = new Set(own.map((o) => o.trim().toLowerCase()).filter(Boolean));
  const keep = (a: string) => {
    const x = a.trim().toLowerCase().replace(/^['.]+|['.]+$/g, '');
    if (!x || skip.has(x) || skip.has(`@${x.split('@')[1]}`) || BOUNCE_SENDER.test(x)) return '';
    return x;
  };
  const found = new Set<string>();
  const add = (a: string) => { const x = keep(a); if (x) found.add(x); };
  for (const m of t.matchAll(/(?:final|original)-recipient:\s*rfc822;\s*<?([^\s>;]+@[^\s>;]+)/gi)) add(m[1]);
  for (const m of t.matchAll(/<([^\s<>]+@[^\s<>]+)>\s*:\s*(?:host|said|\(|recipient|user|mailbox|delivery|unrouteable|[0-9])/gi)) add(m[1]);
  for (const m of t.matchAll(/(?:delivered to|deliver(?:y)? to (?:the following )?recipients?:?|recipient address rejected:?|failed recipients?:?|could not be delivered to:?)\s*<?([a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,})/gi)) add(m[1]);
  if (found.size) return [...found];
  for (const m of t.match(EMAIL) || []) add(m);
  return [...found];
}

/**
 * Marks the companies we emailed at these addresses: the address does not work.
 * Queued first emails and follow-ups to them are taken off the line.
 * Only addresses of companies already in the list are touched.
 */
export async function markBounced(addresses: string[], when: Date, reason: string): Promise<Array<{ id: number; name: string; email: string }>> {
  const list = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  if (!list.length) return [];
  const { rows } = await db().query(
    `UPDATE companies SET bounced_at = COALESCE(bounced_at, $2::timestamptz), bounce_reason = $3,
       send_state = CASE WHEN send_state IN ('queued', 'failed') THEN 'none' ELSE send_state END,
       send_at = CASE WHEN send_state IN ('queued', 'failed') THEN NULL ELSE send_at END,
       follow_up_state = CASE WHEN follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END,
       follow_up_at = CASE WHEN follow_up_state IN ('queued', 'failed') THEN NULL ELSE follow_up_at END,
       updated_at = now()
     WHERE email <> '' AND lower(email) = ANY($1::text[])
     RETURNING id, name, email`,
    [list, iso(when), String(reason || '').slice(0, 300)]
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name || 'A company'), email: String(r.email || '') }));
}

/** The short reason from the notice, such as "Recipient address rejected: User unknown". */
export function bounceReason(text: string): string {
  const t = String(text || '');
  const m = t.match(/(?:said|diagnostic-code:[^;]*;)\s*:?\s*([^\n]{5,200})/i)
    || t.match(/((?:recipient address rejected|user unknown|no such user|does not exist|address couldn'?t be found|mailbox unavailable|host or domain name not found)[^\n]{0,150})/i);
  return (m ? m[1] : 'The address does not accept email').replace(/\s+/g, ' ').trim().slice(0, 200);
}
