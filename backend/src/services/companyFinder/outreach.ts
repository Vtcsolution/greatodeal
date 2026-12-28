import { nextBestTime } from './bestTime';
import { isNoColdEmailCountry } from './country';
import { buildEmail, BuiltEmail, PitchSettings, pitchFor, TrackedLink } from './pitch';
import { Signals } from './siteExtract';

/**
 * The sending rules, kept apart from the database and the mail server so they
 * can be tested with fakes:
 *   - one first email per company, ever
 *   - at most one follow-up, only while there is no reply
 *   - never to Germany or Austria, never after an unsubscribe
 *   - a failed send is not "emailed" and can be retried
 */

export type EmailKind = 'first' | 'followup';
export type Result = 'waiting' | 'replied' | 'meeting' | 'won' | 'not_interested';

export interface OutCompany {
  id: string;
  name: string;
  nameProvisional: boolean;
  town: string;
  country: string;
  countryCode: string;
  businessType: string;
  domainKey: string;
  email: string;
  stage: 'to_send' | 'emailed';
  putAside: boolean;
  unsubscribed: boolean;
  /** The address bounced ("user unknown"): no more emails to it. */
  bounced?: boolean;
  unsubToken: string;
  signals: Signals | null;
  result: Result;
  followUpWanted: boolean;
  timeZone: string;
  /** Subject and message id of the first email, once sent. */
  firstSubject: string;
  firstMessageId: string;
}

export interface SentEmail {
  trackId: string;
  to: string;
  subject: string;
  text: string;
  links: TrackedLink[];
  messageId: string;
}

export interface StoredEmail {
  companyId: string;
  links: TrackedLink[];
}

export interface OutreachStore {
  getCompany(id: string): Promise<OutCompany | null>;
  /**
   * Takes the one and only right to send this kind of email to this company.
   * Must be atomic. Returns false when it is not queued or was already taken.
   */
  claim(id: string, kind: EmailKind, trackId: string): Promise<boolean>;
  saveSent(id: string, kind: EmailKind, email: SentEmail, now: Date, followUpAt: Date | null): Promise<void>;
  /** The send failed: keep the error text, do not count as emailed, allow a retry. */
  saveFailed(id: string, kind: EmailKind, error: string): Promise<void>;
  /** Not allowed to send: take it out of the queue and keep the reason on the row. */
  skip(id: string, kind: EmailKind, reason: string): Promise<void>;
  findEmail(trackId: string): Promise<StoredEmail | null>;
  addOpen(trackId: string, now: Date): Promise<void>;
  addClick(trackId: string, now: Date): Promise<void>;
  unsubscribe(token: string, now: Date): Promise<boolean>;
}

export interface Mailer {
  /** Sends one email and returns its message id (may be empty). Throws when it fails. */
  send(email: BuiltEmail & { inReplyTo?: string }): Promise<string>;
}

export interface SendDeps {
  mailer: Mailer;
  settings: PitchSettings & { followUpDays: number };
  baseUrl: string;
  now: () => Date;
  newId: () => string;
}

export type SendOutcome = 'sent' | 'failed' | 'skipped' | 'not_queued' | 'missing';

/** Why this company may not get this email, or '' when it may. */
export function whyNotEmail(c: OutCompany, kind: EmailKind): string {
  if (c.unsubscribed) return 'Unsubscribed. This company is never emailed again.';
  if (isNoColdEmailCountry(c)) return 'Companies in Germany and Austria are never cold-emailed.';
  if (!c.email) return 'No email address.';
  if (c.bounced) return 'This email address bounced: it does not take email. Find another address first.';
  if (kind === 'first') {
    if (c.stage !== 'to_send') return 'Already emailed. A company gets one first email, ever.';
    if (c.putAside) return 'Put aside.';
  } else {
    if (c.stage !== 'emailed') return 'The first email has not been sent.';
    if (c.result !== 'waiting') return 'The company has already answered.';
  }
  return '';
}

/** Sends one email to one company, if every rule allows it. Never throws. */
export async function sendOne(store: OutreachStore, deps: SendDeps, companyId: string, kind: EmailKind): Promise<SendOutcome> {
  const company = await store.getCompany(companyId);
  if (!company) return 'missing';

  const reason = whyNotEmail(company, kind) || (deps.settings.postalAddress.trim() ? '' : 'Add your postal address in the email settings first.');
  if (reason) {
    await store.skip(companyId, kind, reason);
    return 'skipped';
  }

  const trackId = deps.newId();
  if (!(await store.claim(companyId, kind, trackId))) return 'not_queued';

  let email: BuiltEmail;
  let messageId: string;
  try {
    email = buildEmail(company, pitchFor(company.businessType, deps.settings), { kind, trackId, baseUrl: deps.baseUrl, firstSubject: company.firstSubject });
    messageId = await deps.mailer.send({ ...email, inReplyTo: kind === 'followup' && company.firstMessageId ? company.firstMessageId : undefined });
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : 'The mail server refused the email.';
    await store.saveFailed(companyId, kind, message.slice(0, 300)).catch(() => undefined);
    return 'failed';
  }

  // The email is out. From here on nothing may mark it as failed: a retry
  // would send it twice. If saving breaks, the row stays "sending" and is
  // shown to the admin as interrupted.
  const now = deps.now();
  const followUpAt = kind === 'first' && company.followUpWanted
    ? nextBestTime(new Date(now.getTime() + deps.settings.followUpDays * 24 * 60 * 60 * 1000), company.timeZone)
    : null;
  await store.saveSent(companyId, kind, { trackId, to: email.to, subject: email.subject, text: email.text, links: email.links, messageId: messageId || '' }, now, followUpAt);
  return 'sent';
}

export async function recordOpen(store: OutreachStore, trackId: string, now: Date): Promise<void> {
  if (!/^[a-z0-9-]{8,64}$/i.test(trackId)) return;
  await store.addOpen(trackId, now);
}

/**
 * Where a tracked link leads. The address comes only from what was stored when
 * the email was sent; nothing from the request is ever used as a destination,
 * so the endpoint cannot be used as an open redirect. Unknown ids return null.
 */
export async function resolveClick(store: OutreachStore, trackId: string, linkId: string, now: Date): Promise<string | null> {
  if (!/^[a-z0-9-]{8,64}$/i.test(trackId) || !/^l\d{1,3}$/.test(linkId)) return null;
  const email = await store.findEmail(trackId);
  const link = email?.links.find((l) => l.id === linkId);
  if (!link || !/^https?:\/\//i.test(link.url)) return null;
  await store.addClick(trackId, now);
  return link.url;
}

export async function unsubscribeByToken(store: OutreachStore, token: string, now: Date): Promise<boolean> {
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return false;
  return store.unsubscribe(token, now);
}

/** A company may be deleted only if it was never emailed and has not unsubscribed. */
export function canDelete(c: { stage: string; unsubscribed: boolean }): boolean {
  return c.stage === 'to_send' && !c.unsubscribed;
}

/** In-memory store, for tests. */
export class MemoryOutreachStore implements OutreachStore {
  companies = new Map<string, OutCompany & { queued: Record<EmailKind, boolean>; error: string; opens: number; clicks: number; firstOpenedAt: Date | null; followUpAt: Date | null }>();
  emails = new Map<string, StoredEmail & { kind: EmailKind; sent: boolean }>();

  add(c: Partial<OutCompany> & { id: string }, queued = true) {
    this.companies.set(c.id, {
      name: 'Bright Smile Dental', nameProvisional: false, town: 'Leeds', country: 'United Kingdom', countryCode: 'gb',
      businessType: 'dental', domainKey: `${c.id}.example`, email: `info@${c.id}.example`, stage: 'to_send', putAside: false,
      unsubscribed: false, unsubToken: `${c.id}`.padEnd(16, '0').replace(/[^a-f0-9]/g, 'a'), signals: null, result: 'waiting',
      followUpWanted: false, timeZone: 'Europe/London', firstSubject: '', firstMessageId: '',
      ...c,
      queued: { first: queued, followup: false }, error: '', opens: 0, clicks: 0, firstOpenedAt: null, followUpAt: null,
    });
    return this.companies.get(c.id)!;
  }

  async getCompany(id: string) {
    return this.companies.get(id) || null;
  }

  async claim(id: string, kind: EmailKind, trackId: string) {
    const c = this.companies.get(id);
    if (!c || !c.queued[kind]) return false;
    if ([...this.emails.values()].some((e) => e.companyId === id && e.kind === kind)) return false;
    c.queued[kind] = false;
    this.emails.set(trackId, { companyId: id, kind, links: [], sent: false });
    return true;
  }

  async saveSent(id: string, kind: EmailKind, email: SentEmail, _now: Date, followUpAt: Date | null) {
    const c = this.companies.get(id)!;
    const stored = this.emails.get(email.trackId)!;
    stored.links = email.links;
    stored.sent = true;
    if (kind === 'first') {
      c.stage = 'emailed';
      c.firstSubject = email.subject;
      c.firstMessageId = email.messageId;
      c.followUpAt = followUpAt;
      c.queued.followup = !!followUpAt;
    }
    c.error = '';
  }

  async saveFailed(id: string, kind: EmailKind, error: string) {
    const c = this.companies.get(id)!;
    c.error = error;
    for (const [trackId, e] of this.emails) if (e.companyId === id && e.kind === kind && !e.sent) this.emails.delete(trackId);
  }

  async skip(id: string, kind: EmailKind, reason: string) {
    const c = this.companies.get(id)!;
    c.queued[kind] = false;
    c.error = reason;
  }

  async findEmail(trackId: string) {
    return this.emails.get(trackId) || null;
  }

  async addOpen(trackId: string, now: Date) {
    const e = this.emails.get(trackId);
    const c = e && this.companies.get(e.companyId);
    if (!c) return;
    c.opens += 1;
    c.firstOpenedAt = c.firstOpenedAt || now;
  }

  async addClick(trackId: string) {
    const e = this.emails.get(trackId);
    const c = e && this.companies.get(e.companyId);
    if (c) c.clicks += 1;
  }

  async unsubscribe(token: string) {
    const c = [...this.companies.values()].find((x) => x.unsubToken === token);
    if (!c) return false;
    c.unsubscribed = true;
    c.queued = { first: false, followup: false };
    return true;
  }
}
