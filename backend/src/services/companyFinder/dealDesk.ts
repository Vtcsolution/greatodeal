import OpenAI from 'openai';
import { db } from '../../config/pg';
import { closeHooks } from '../closing/hooks';
import { notify } from '../../utils/notify';
import { sendWhatsAppAlert } from '../../utils/whatsapp';
import { companyThread, sendReply, withoutQuote } from './mailThread';
import { cleanEmail, isFreeMailDomain } from './emailPicker';
import { inBestWindow, nextBestTime, nextWorkTime } from './bestTime';
import { timeZoneFor } from './country';
import { e164 } from './callAgent';
import { cleanPlans, DEFAULT_PLANS, Plans, salesGuide } from './salesPlaybook';

const safeJson = (t: string) => {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
};
import { companyShared, findContacts } from './contactShare';
import { DEFAULT_OUR_WHATSAPP } from '../../utils/whatsappLine';

/**
 * Deal desk: the moment a company writes back, the AI reads the whole conversation and writes the
 * answer that moves it one step closer to a deal (a short call, the demo, a yes). The answer goes out
 * by itself a few minutes later (the admin can change or stop it first), or waits for the admin.
 * A deal that goes quiet after our answer gets a short nudge. "No thanks" and "stop emailing" are
 * respected at once.
 */

export type Intent = 'interested' | 'question' | 'price' | 'meeting' | 'start' | 'not_interested' | 'unsubscribe' | 'auto_reply' | 'other';
const INTENTS: Intent[] = ['interested', 'question', 'price', 'meeting', 'start', 'not_interested', 'unsubscribe', 'auto_reply', 'other'];
// answers that go out by themselves when the switch is on: every real email from a person gets its answer
const AUTO_INTENTS = new Set<Intent>(['interested', 'question', 'price', 'meeting', 'start', 'other']);
const MAX_DRAFT_TRIES = 3;

export interface DealSettings { autoSend: boolean; replyNow: boolean; delayMin: number; bookingLink: string; whatsapp: string; offer: string; signer: string; nudges: number; nudgeDays: number; plans: Plans }

const COLUMNS: Record<keyof DealSettings, string> = {
  autoSend: 'auto_send', replyNow: 'reply_now', delayMin: 'delay_min', bookingLink: 'booking_link', whatsapp: 'whatsapp', offer: 'offer', signer: 'signer', nudges: 'nudges', nudgeDays: 'nudge_days', plans: 'plans',
};

export async function getDealSettings(): Promise<DealSettings> {
  const r = (await db().query('SELECT * FROM deal_settings WHERE id = 1')).rows[0] || {};
  return {
    autoSend: r.auto_send !== false, replyNow: r.reply_now !== false, delayMin: Number(r.delay_min ?? 5), bookingLink: r.booking_link || '', whatsapp: r.whatsapp || '',
    offer: r.offer || '', signer: r.signer || 'Zia Shafique', nudges: Number(r.nudges ?? 2), nudgeDays: Number(r.nudge_days ?? 2),
    plans: cleanPlans(typeof r.plans === 'string' ? safeJson(r.plans) : r.plans),
  };
}

export async function saveDealSettings(patch: Partial<DealSettings>): Promise<DealSettings> {
  const clean: Partial<DealSettings> = {};
  if (patch.autoSend !== undefined) clean.autoSend = !!patch.autoSend;
  if (patch.replyNow !== undefined) clean.replyNow = !!patch.replyNow;
  if (patch.delayMin !== undefined) clean.delayMin = Math.max(0, Math.min(1440, Math.round(Number(patch.delayMin) || 0)));
  if (patch.bookingLink !== undefined) clean.bookingLink = /^https?:\/\/\S+$/i.test(String(patch.bookingLink).trim()) ? String(patch.bookingLink).trim().slice(0, 300) : '';
  if (patch.whatsapp !== undefined) clean.whatsapp = String(patch.whatsapp).replace(/\D/g, '').slice(0, 15);
  if (patch.offer !== undefined) clean.offer = String(patch.offer).trim().slice(0, 1500);
  if (patch.signer !== undefined) clean.signer = String(patch.signer).trim().slice(0, 80) || 'Zia Shafique';
  if (patch.nudges !== undefined) clean.nudges = Math.max(0, Math.min(10, Math.round(Number(patch.nudges) || 0)));
  if (patch.nudgeDays !== undefined) clean.nudgeDays = Math.max(1, Math.min(30, Math.round(Number(patch.nudgeDays) || 1)));
  if (patch.plans !== undefined) clean.plans = cleanPlans(patch.plans);
  const keys = Object.keys(clean) as Array<keyof DealSettings>;
  if (keys.length) {
    await db().query(`UPDATE deal_settings SET ${keys.map((k, i) => `${COLUMNS[k]} = $${i + 1}`).join(', ')} WHERE id = 1`, keys.map((k) => (k === 'plans' ? JSON.stringify(clean[k]) : clean[k])));
  }
  return getDealSettings();
}

/* ---------- which emails count ---------- */

const AUTO_SUBJECT = /^(auto(matic)?[ -]?(reply|response|antwort)|out of (the )?office|autoreply|auto:|abwesenheit|absence|r[ée]ponse automatique|respuesta autom[áa]tica|risposta automatica|thank you for (contacting|your (e-?mail|message|enquiry|inquiry))|thanks for (contacting|your (e-?mail|message))|we('ve| have) received your|your (message|request|enquiry|inquiry) (has been|was) received|delivery status notification|undeliverable|mail delivery (failed|subsystem)|returned mail)/i;
const AUTO_SENDER = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)@/i;

/** An out-of-office, a "we got your message" or a bounce: not a real answer from a person. */
export function isAutomaticMail(subject: string, from: string, headers?: { get(name: string): unknown } | null): boolean {
  if (AUTO_SENDER.test(from || '')) return true;
  if (AUTO_SUBJECT.test(String(subject || '').replace(/^(re|aw|fw|fwd):\s*/i, '').trim())) return true;
  if (!headers) return false;
  const h = (name: string) => String(headers.get(name) ?? '').toLowerCase();
  const auto = h('auto-submitted');
  if (auto && auto !== 'no') return true;
  if (h('x-autoreply') || h('x-autorespond') || h('x-autoreply-from')) return true;
  return /^(auto_reply|bulk|junk|list)$/.test(h('precedence'));
}

// what "we got your email, we will answer later" messages say; a person who writes back does not say this
const AUTO_WORDS = [
  /\bauto(matic)?[ -]?(reply|response)\b/i, /\bout of (the )?office\b/i, /\bthis is an automat(ed|ic) (message|reply|response|email)/i,
  /\bwe('ve| have) received your (email|e-mail|message|request|enquiry|inquiry)/i, /\byour (email|e-mail|message|request|enquiry|inquiry) has been (safely )?received/i,
  /\b(get back to you|respond to you|reply to you|be in touch)\b.{0,60}\bwithin\b/i, /\bwithin \d+(\s*-\s*\d+)? (business |working )?(hours|days)\b/i,
  // "this mailbox is unmonitored, please call the surgery", "do not reply to this email", "the practice is closed until ... and reopens"
  /\b(mail ?box|inbox|e-?mail( address)?|account) (is|are) (not |un)monitored\b/i, /\bunmonitored (mail ?box|inbox|e-?mail|account)\b/i,
  /\b(please )?do not reply to this (e-?mail|message)\b/i,
  /\b(office|practice|clinic|surgery|salon|shop|business|we) (is |are |will be )?(now )?closed\b.{0,120}\b(re-?open|return|back on|back from)\b/i,
];

/** An automatic answer recognised by its words (subject and text), for mail whose headers do not say so. */
export function looksAutomatic(subject: string, text: string): boolean {
  const s = String(subject || '');
  if (/\bauto(matic)?[ -]?(reply|response)\b|\bout of (the )?office\b/i.test(s)) return true;
  const t = String(text || '').slice(0, 1500);
  return AUTO_WORDS.filter((rx) => rx.test(t)).length >= 1 && t.replace(/\s+/g, ' ').length > 60;
}

/** The companies an email is from: their own address, a colleague on their own domain, or the email they gave on a call. */
export async function companiesForSender(fromAddress: string): Promise<Array<{ id: number; name: string; unsubscribed: boolean }>> {
  const email = (fromAddress || '').trim().toLowerCase();
  const domain = (email.split('@')[1] || '').replace(/^www\./, '');
  if (!domain) return [];
  const ownDomain = isFreeMailDomain(domain) ? '' : domain;
  const { rows } = await db().query(
    `SELECT id, name, unsubscribed FROM companies c
     WHERE (c.stage = 'emailed' OR EXISTS (SELECT 1 FROM company_calls k WHERE k.company_id = c.id))
       AND (lower(c.email) = $1 OR ($2 <> '' AND c.domain_key = $2)
            OR EXISTS (SELECT 1 FROM company_calls k WHERE k.company_id = c.id AND lower(k.contact_email) = $1))
     ORDER BY id LIMIT 5`,
    [email, ownDomain]
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name || 'A company'), unsubscribed: !!r.unsubscribed }));
}

/**
 * A company wrote back (called by the inbox reader, after the email is saved). The answer is written
 * right away. Returns the companies, so the reader knows the email belonged to a deal.
 */
export async function replyIn(mail: { from: string; subject: string; text: string; at: Date; messageId?: string; live?: boolean }): Promise<Array<{ id: number; name: string }>> {
  const companies = await companiesForSender(mail.from);
  const out: Array<{ id: number; name: string }> = [];
  for (const c of companies) {
    if (c.unsubscribed) continue;
    const ins = await db().query(
      `INSERT INTO deal_answers (company_id, kind, their_message_id, their_from, their_subject, their_text, their_at, to_address, state, hold)
       VALUES ($1, 'answer', $2, $3, $4, $5, $6, $3, 'drafting', $7)
       ON CONFLICT (company_id, their_message_id) WHERE their_message_id <> '' DO NOTHING RETURNING id`,
      [c.id, (mail.messageId || '').slice(0, 300), mail.from.toLowerCase(), (mail.subject || '').slice(0, 300), (mail.text || '').slice(0, 20000), mail.at.toISOString(), mail.live === false]
    );
    if (!ins.rows[0]) continue; // this email was handled before
    // a newer email from them replaces an answer not sent yet: the new answer reads both
    await db().query(`UPDATE deal_answers SET state = 'skipped', send_at = NULL, error = 'A newer email from them came in.' WHERE company_id = $1 AND id <> $2 AND state IN ('drafting', 'ready')`, [c.id, ins.rows[0].id]);
    // they are talking again: a "no" from before is open again, and nudges start from zero
    await db().query(
      `UPDATE companies SET deal_nudges = 0, result = CASE WHEN result IN ('waiting', 'not_interested') THEN 'replied' ELSE result END,
         replied_at = COALESCE(replied_at, $2::timestamptz),
         follow_up_state = CASE WHEN follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END,
         follow_up_at = CASE WHEN follow_up_state IN ('queued', 'failed') THEN NULL ELSE follow_up_at END, updated_at = now()
       WHERE id = $1`,
      [c.id, mail.at.toISOString()]
    );
    out.push({ id: c.id, name: c.name });
    // a phone, another email or a profile in their words: a hot lead, kept apart and told loudly
    if (mail.live !== false) {
      // our numbers, and the phone we already had for them, are not something they shared
      const listed = String((await db().query('SELECT phone FROM companies WHERE id = $1', [c.id])).rows[0]?.phone || '');
      const ours = [(await getDealSettings()).whatsapp, DEFAULT_OUR_WHATSAPP, listed].filter(Boolean);
      await companyShared(c.id, findContacts(mail.text, { ourNumbers: ours, fromAddress: mail.from }), 'email reply', withoutQuote(mail.text).slice(0, 200)).catch(() => false);
    }
  }
  return out; // the caller starts draftDue(), so the answer is written within seconds
}

/* ---------- the AI ---------- */

export interface Draft { intent: Intent; summary: string; subject: string; body: string; whatsapp: string }

export interface DraftInput {
  kind: 'answer' | 'nudge';
  nudgeNumber: number;
  settings: DealSettings;
  company: { name: string; businessType: string; town: string; country: string; website: string };
  demoUrl: string;
  callNotes: string;
  conversation: Array<{ side: 'us' | 'them'; at: string | null; subject: string; text: string }>;
  replySubject: string;
  /** The free pilot the AI may offer (empty: none). */
  pilotLine?: string;
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);

export function dealPrompt(input: DraftInput): { system: string; user: string } {
  const s = input.settings;
  const step = [
    s.bookingLink ? `book a 10-minute call here: ${s.bookingLink}` : 'reply with a good time for a 10-minute call',
    s.whatsapp ? `or call or message us on WhatsApp: https://wa.me/${s.whatsapp}` : '',
  ].filter(Boolean).join(', ');
  const phone = s.whatsapp ? `+${s.whatsapp}` : '';
  const system = [
    'You write emails for Greatodeal, a small software company that builds AI assistants for local businesses: they answer calls, website chat and WhatsApp in seconds, day and night, take bookings, send reminders and follow up every enquiry. Setup takes a few days and the business keeps its own website.',
    input.company.businessType === 'call_center'
      ? 'This business is a call center. What we offer them: AI calling agents that phone their leads at each lead\'s best time and talk like a person; every call recorded, written out and summed up; each lead scored hot, warm or cold with the reason, so nobody listens to recordings by hand; follow-ups by call, email and WhatsApp sent by themselves; one dashboard and a notice when a lead turns hot or a deal closes. Talk about this, not about bookings or website chat.'
      : '',
    `You write as ${s.signer} from Greatodeal to a business we contacted. Your goal is to win the deal: move them one clear step closer (a short call, trying their demo, or saying yes to start).`,
    'Rules:',
    '- Answer exactly what they asked first, in plain friendly words, like a real person. No buzzwords, no exclamation marks, no emoji.',
    '- Keep it short: 40 to 120 words (up to 180 when they ask about plans and prices). Use a short list only if they asked for details or prices.',
    phone ? `- Our phone and WhatsApp number: ${phone} (https://wa.me/${s.whatsapp}). Always put it in the email, on its own line, so they can reach us at once.` : '',
    '- Give them what they asked for, now, in this email: the details, our phone number, our WhatsApp, a call. Read the notes from our phone call too: if they asked there for our number or for details, this email gives it. Never answer "we will send it later" when you can give it now.',
    '- Greet a person by name only when that person wrote the email or is the one we spoke to and the email goes to them. If the call notes name someone else to contact (a manager, another branch), do not greet the email with that name; say we will reach that person, and ask for their direct number or email.',
    `- End with ONE clear next step and an easy way to take it: ${step}.`,
    input.demoUrl ? `- They have their own demo: ${input.demoUrl} . Invite them to try it if it fits.` : '- They have no demo link yet. Do not invent one.',
    s.offer ? `- Extra facts about our offer, from the admin: "${s.offer}".` : '',
    '- When they ask about price, plans, what is included, how it works, what we need from them or maintenance, answer from PLANS AND PRICES below, now, in this email. When it fits, ask one question about where their customers come from, to suggest the right plan.',
    input.pilotLine || '',
    '- Never invent facts, features, clients, discounts or deadlines. Never promise anything not written here.',
    `- If they suggest a time for a call or a meeting, accept it warmly, say ${s.signer} will call them then, ask for the best number if we do not have it, and give our WhatsApp in case the time changes.`,
    '- Write in the language of their last email.',
    `- No subject line inside the body. End the body with:\n${s.signer}\nGreatodeal`,
    input.kind === 'nudge'
      ? `This is nudge number ${input.nudgeNumber}: they went quiet after our last email. Write a short friendly nudge (30 to 80 words) that adds one new reason or one simple question and makes replying easy. If they have a demo, ask whether they had a chance to try it. Never guilt them. Use intent "other".`
      : 'Read their last email and decide the intent.',
    '',
    salesGuide(s.plans || DEFAULT_PLANS, 'email'),
    '',
    'Return only JSON: {"intent": "interested" | "question" | "price" | "meeting" | "start" | "not_interested" | "unsubscribe" | "auto_reply" | "other", "summary": "what they said, at most 15 words", "subject": "the email subject", "body": "the email", "whatsapp": "one or two sentences to send them on WhatsApp for the same next step"}.',
    'Intent: interested = they want to know more or want to start; question = they ask something; price = they ask what it costs; meeting = they propose or ask for a call or meeting time; start = they say yes to going live, to the free pilot, or to starting or buying; not_interested = they say no or not now; unsubscribe = they ask us to stop emailing; auto_reply = an automatic message (out of office, ticket received, "this mailbox is not monitored, please call us", "we are closed until"); other = anything else.',
  ].filter(Boolean).join('\n');
  const user = JSON.stringify({
    company: input.company,
    notes_from_our_phone_call: input.callNotes || undefined,
    suggested_subject: input.replySubject,
    conversation_oldest_first: input.conversation.slice(-8).map((m) => ({ from: m.side === 'us' ? 'Greatodeal' : input.company.name, at: m.at, subject: m.subject, text: short(m.text || '', 1500) })),
  });
  return { system, user };
}

/** Reads the model's answer. Anything not usable is null. */
export function parseDraft(raw: string, fallbackSubject: string): Draft | null {
  let j: any;
  try {
    j = JSON.parse(String(raw || '').replace(/^```(json)?|```$/g, '').trim());
  } catch {
    return null;
  }
  const intent: Intent = INTENTS.includes(j?.intent) ? j.intent : 'other';
  const body = String(j?.body || '').trim();
  if (!body && intent !== 'not_interested' && intent !== 'unsubscribe' && intent !== 'auto_reply') return null;
  return {
    intent,
    summary: String(j?.summary || '').trim().slice(0, 200),
    subject: (String(j?.subject || '').trim() || fallbackSubject).slice(0, 300),
    body: body.slice(0, 6000),
    whatsapp: String(j?.whatsapp || '').trim().slice(0, 1000),
  };
}

let client: OpenAI | null = null;
async function realWriter(system: string, user: string): Promise<string> {
  if (!process.env.OPENAI_API_KEY) throw new Error('No AI key on the server (OPENAI_API_KEY).');
  client = client || new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const r = await client.chat.completions.create({
    model: process.env.DEAL_MODEL || 'gpt-4o-mini',
    temperature: 0.4,
    max_tokens: 900,
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  });
  return r.choices[0]?.message?.content || '';
}

/** Swapped for fakes in tests. */
export const dealOutside = {
  write: realWriter,
  send: (companyId: number, to: string, subject: string, body: string) => sendReply(companyId, to, subject, body),
};

/** Used when the AI cannot be reached: a plain, safe answer the admin looks at before it goes. */
export function plainAnswer(s: DealSettings, name: string, demoUrl: string, subject: string): Draft {
  const step = s.bookingLink ? `You can book a 10-minute call here: ${s.bookingLink}` : 'Could you reply with a good time for a 10-minute call?';
  const body = [
    'Hi,',
    '',
    `Thank you for getting back to us. I would be glad to show you how the assistant would work for ${name} and answer any questions.`,
    demoUrl ? `\nYour own demo is here, if you would like to try it: ${demoUrl}` : '',
    '',
    step + (s.whatsapp ? ` Or message us on WhatsApp: https://wa.me/${s.whatsapp}` : ''),
    '',
    s.signer,
    'Greatodeal',
  ].join('\n').replace(/\n{3,}/g, '\n\n');
  return { intent: 'other', summary: '', subject, body, whatsapp: `Hi, this is ${s.signer} from Greatodeal. Thanks for your reply. When is a good time for a quick 10-minute call?` };
}

async function demoAndNotes(companyId: number): Promise<{ demoUrl: string; callNotes: string }> {
  const { rows } = await db().query(
    `SELECT demo_url, outcome, summary, next_step, contact_name, transcript FROM company_calls WHERE company_id = $1 AND status = 'done' ORDER BY id DESC LIMIT 3`,
    [companyId]
  );
  const demoUrl = rows.find((r) => r.demo_url)?.demo_url || '';
  // their own words on the call: a summary can miss what they asked for (our phone number, a person to call)
  const said = (t: string) => String(t || '').split('\n').filter((l) => /^User:/.test(l.trim())).map((l) => l.replace(/^\s*User:\s*/, '')).join(' / ');
  const callNotes = rows.filter((r) => r.summary).map((r) => `${r.outcome}${r.contact_name ? ` (spoke to ${r.contact_name})` : ''}: ${r.summary}${r.next_step ? ` Next: ${r.next_step}` : ''}`
    + (r.transcript ? ` What they said on the call: "${short(said(r.transcript), 700)}"` : '')).join(' | ');
  return { demoUrl, callNotes: short(callNotes, 2200) };
}

const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

/** Writes the answers waiting to be written. */
export async function draftDue(now: Date = new Date()): Promise<number> {
  const { rows } = await db().query(`SELECT * FROM deal_answers WHERE state = 'drafting' AND tries < $1 ORDER BY id LIMIT 5`, [MAX_DRAFT_TRIES]);
  let done = 0;
  for (const row of rows) {
    if (await draftOne(row, now)) done += 1;
  }
  if (done) await sendDue(now); // "answer at once": it goes now, not on the next minute
  return done;
}

async function draftOne(row: any, now: Date): Promise<boolean> {
  // taken, so two runs never write the same answer
  const taken = await db().query(`UPDATE deal_answers SET tries = tries + 1 WHERE id = $1 AND state = 'drafting' AND tries = $2 RETURNING id`, [row.id, row.tries]);
  if (!taken.rows[0]) return false;
  const c = (await db().query('SELECT id, name, business_type, town, country, country_code, website, time_zone, unsubscribed, email FROM companies WHERE id = $1', [row.company_id])).rows[0];
  if (!c || c.unsubscribed) {
    await db().query(`UPDATE deal_answers SET state = 'skipped', error = 'They asked for no more emails.' WHERE id = $1`, [row.id]);
    return false;
  }
  const settings = await getDealSettings();
  const thread = await companyThread(Number(c.id)).catch(() => null);
  const { demoUrl, callNotes } = await demoAndNotes(Number(c.id));
  const conversation = (thread?.items || []).map((m) => ({ side: m.side, at: m.at, subject: m.subject, text: m.text }));
  // their email may not be in the saved mailbox (read before it was kept): it is added from the answer row
  if (row.kind === 'answer' && row.their_text && !conversation.some((m) => m.side === 'them' && m.text && row.their_text.includes(m.text.slice(0, 40)))) {
    conversation.push({ side: 'them', at: row.their_at ? new Date(row.their_at).toISOString() : null, subject: row.their_subject, text: row.their_text });
  }
  const replySubject = row.their_subject ? (/^re:/i.test(row.their_subject) ? row.their_subject : `Re: ${row.their_subject}`) : thread?.replySubject || `Greatodeal and ${c.name}`;
  const to = cleanEmail(row.to_address || '') || cleanEmail(thread?.replyTo || '') || cleanEmail(c.email || '');
  const nudgeNumber = row.kind === 'nudge' ? Number((await db().query('SELECT deal_nudges FROM companies WHERE id = $1', [c.id])).rows[0]?.deal_nudges || 0) + 1 : 0;

  let draft: Draft | null = null;
  let note = '';
  try {
    const p = dealPrompt({
      kind: row.kind, nudgeNumber, settings, demoUrl, callNotes, conversation, replySubject, pilotLine: await closeHooks.pilotLine().catch(() => ''),
      company: { name: c.name, businessType: c.business_type || '', town: c.town || '', country: c.country || '', website: c.website || '' },
    });
    draft = parseDraft(await dealOutside.write(p.system, p.user), replySubject);
    if (!draft) note = 'The AI answer could not be read.';
  } catch (err) {
    note = `The AI could not write it: ${(err instanceof Error ? err.message : 'unknown').slice(0, 160)}`;
  }
  if (!draft) {
    if (row.tries + 1 < MAX_DRAFT_TRIES) {
      await db().query('UPDATE deal_answers SET error = $2 WHERE id = $1', [row.id, note]);
      return false; // tried again on the next turn
    }
    draft = plainAnswer(settings, c.name, demoUrl, replySubject); // a safe answer that waits for the admin
  }
  if (row.kind === 'nudge') draft.intent = 'other';

  // a yes to starting: the closing desk starts the free pilot and its email answers them (one email, not two)
  if (draft.intent === 'start' && row.kind === 'answer' && (await closeHooks.onStart({ companyId: c.id }).catch(() => false))) {
    await db().query(`UPDATE deal_answers SET state = 'skipped', intent = 'start', summary = $2, error = 'They said yes: the free pilot started, and its email answered them.' WHERE id = $1`, [row.id, draft.summary || 'Said yes']);
    await db().query(`UPDATE companies SET result = CASE WHEN result IN ('waiting', 'replied') THEN 'meeting' ELSE result END, updated_at = now() WHERE id = $1`, [c.id]);
    return true;
  }

  if (draft.intent === 'not_interested' || draft.intent === 'unsubscribe') {
    const stop = draft.intent === 'unsubscribe';
    await db().query(`UPDATE deal_answers SET state = 'skipped', intent = $2, summary = $3, error = '' WHERE id = $1`, [row.id, draft.intent, draft.summary]);
    await db().query(
      `UPDATE companies SET result = 'not_interested', unsubscribed = unsubscribed OR $2, unsubscribed_at = CASE WHEN $2 THEN COALESCE(unsubscribed_at, now()) ELSE unsubscribed_at END,
         follow_up_state = CASE WHEN follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END, follow_up_at = NULL, updated_at = now() WHERE id = $1`,
      [c.id, stop]
    );
    await notify('email_replied', `${c.name} ${stop ? 'asked for no more emails' : 'said no thanks'}`, `${draft.summary || 'They are not interested.'} No more emails go to them.`, undefined, { companyId: String(c.id), kind: 'deal' });
    return true;
  }
  if (draft.intent === 'auto_reply') {
    await db().query(`UPDATE deal_answers SET state = 'skipped', intent = 'auto_reply', summary = $2, error = 'An automatic message, not a person.' WHERE id = $1`, [row.id, draft.summary || 'Automatic reply']);
    return true;
  }

  // an older email found when the mailbox was read again waits for the admin only when we already wrote to them after it
  const theirAt = row.their_at ? new Date(row.their_at).getTime() : 0;
  const answeredByHand = row.kind === 'answer' && !!theirAt && conversation.some((m) => m.side === 'us' && m.at && new Date(m.at).getTime() > theirAt);
  const auto = settings.autoSend && !(row.hold && answeredByHand) && (row.kind === 'nudge' || AUTO_INTENTS.has(draft.intent)) && !!to && !note;
  let sendAt: Date | null = null;
  if (auto) {
    sendAt = new Date(now.getTime() + settings.delayMin * 60000);
    const zone = c.time_zone || timeZoneFor(c.country_code || '', null);
    // a nudge goes in their best hours (Tue to Thu morning); an answer goes in their working hours, never at night
    if (row.kind === 'nudge') { if (!inBestWindow(sendAt, zone)) sendAt = nextBestTime(sendAt, zone); }
    else if (settings.replyNow) sendAt = now; // they just wrote: the answer goes at once, any hour
    else sendAt = nextWorkTime(sendAt, zone);
  }
  await db().query(
    `UPDATE deal_answers SET state = 'ready', intent = $2, summary = $3, subject = $4, body = $5, whatsapp = $6, to_address = $7, send_at = $8, error = $9 WHERE id = $1`,
    [row.id, draft.intent, draft.summary, draft.subject, draft.body, draft.whatsapp, to, sendAt ? sendAt.toISOString() : null, note]
  );
  if (row.kind === 'answer') {
    const wait = sendAt ? Math.max(0, Math.round((sendAt.getTime() - now.getTime()) / 60000)) : 0;
    const when = sendAt ? (wait <= 0 ? 'It goes now.' : wait <= 60 ? `It goes by itself in ${minutes(wait)} unless you change it.` : `It goes by itself at the start of their working day (${sendAt.toISOString().slice(0, 16).replace('T', ' ')} UTC) unless you change it.`)
      : 'Open Replies to look at it and send it.';
    const said = draft.summary ? `They said: ${draft.summary}.` : `"${row.their_subject || 'their email'}"`;
    await notify('email_replied', `${c.name} replied: answer ready`, `${said} The answer is written. ${when}`, undefined, { companyId: String(c.id), kind: 'deal' });
    sendWhatsAppAlert(`${c.name} replied. ${said} Answer ready. ${when}`);
  }
  return true;
}

/* ---------- sending ---------- */

/** Sends one answer (as written, or as the admin changed it). Returns why not, or ''. */
export async function sendAnswer(id: number, edits: { to?: string; subject?: string; body?: string } = {}): Promise<string> {
  const row = (await db().query('SELECT * FROM deal_answers WHERE id = $1', [id])).rows[0];
  if (!row) return 'Answer not found.';
  if (row.state === 'sent') return 'This answer was sent already.';
  if (row.state === 'drafting') return 'The answer is still being written. Try again in a moment.';
  if (row.state === 'skipped' && !edits.body) return 'This answer was put aside.';
  const to = edits.to ?? row.to_address;
  const subject = edits.subject ?? row.subject;
  const body = edits.body ?? row.body;
  // taken first, so the timer and the admin never send it twice
  const taken = await db().query(`UPDATE deal_answers SET state = 'failed', error = 'Sending' WHERE id = $1 AND state IN ('ready', 'skipped', 'failed') RETURNING id`, [id]);
  if (!taken.rows[0]) return 'This answer is being sent already.';
  const why = await dealOutside.send(Number(row.company_id), to, subject, body);
  if (why) {
    await db().query(`UPDATE deal_answers SET state = 'failed', send_at = NULL, error = $2 WHERE id = $1`, [id, why]);
    return why;
  }
  await db().query(`UPDATE deal_answers SET state = 'sent', sent_at = now(), to_address = $2, subject = $3, body = $4, error = '', send_at = NULL WHERE id = $1`, [id, to, subject, body]);
  if (row.kind === 'nudge') await db().query('UPDATE companies SET deal_nudges = deal_nudges + 1, updated_at = now() WHERE id = $1', [row.company_id]);
  return '';
}

/** Answers whose time has come go out. */
export async function sendDue(now: Date = new Date()): Promise<number> {
  const { rows } = await db().query(`SELECT d.id FROM deal_answers d JOIN companies c ON c.id = d.company_id
     WHERE d.state = 'ready' AND d.send_at IS NOT NULL AND d.send_at <= $1
       AND c.result NOT IN ('won', 'not_interested') AND NOT c.unsubscribed -- marked won or lost by hand: nothing goes by itself
     ORDER BY d.send_at LIMIT 5`, [now.toISOString()]);
  let sent = 0;
  for (const r of rows) if (!(await sendAnswer(Number(r.id)))) sent += 1;
  return sent;
}

/** Stops an answer (it stays readable). */
export async function skipAnswer(id: number): Promise<void> {
  await db().query(`UPDATE deal_answers SET state = 'skipped', send_at = NULL, error = 'Put aside by you.' WHERE id = $1 AND state IN ('drafting', 'ready', 'failed')`, [id]);
}

/** Holds an answer that would go by itself, so the admin can read it first. */
export async function holdAnswer(id: number): Promise<void> {
  await db().query(`UPDATE deal_answers SET send_at = NULL WHERE id = $1 AND state = 'ready'`, [id]);
}

/** Writes the answer again (for example after the settings were changed). */
export async function redraftAnswer(id: number): Promise<void> {
  await db().query(`UPDATE deal_answers SET state = 'drafting', tries = 0, send_at = NULL, error = '' WHERE id = $1 AND state IN ('ready', 'failed', 'skipped')`, [id]);
  await draftDue();
}

/* ---------- nudges ---------- */

/**
 * A deal that went quiet after our last email gets a nudge, written like an answer. Only companies
 * that really talked to us (said yes on the phone, or wrote) and only up to the number set.
 */
export async function nudgeTick(now: Date = new Date()): Promise<number> {
  const s = await getDealSettings();
  if (s.nudges <= 0) return 0;
  const before = new Date(now.getTime() - s.nudgeDays * 24 * 3600 * 1000).toISOString();
  const { rows } = await db().query(
    `SELECT c.id FROM companies c
     CROSS JOIN LATERAL (SELECT
       GREATEST(
         (SELECT max(m.sent_at) FROM company_mail m WHERE m.company_id = c.id),
         (SELECT max(e.sent_at) FROM company_emails e WHERE e.company_id = c.id AND e.status = 'sent'),
         (SELECT max(GREATEST(k.info_sent_at, k.demo_sent_at)) FROM company_calls k WHERE k.company_id = c.id),
         (SELECT max(d.sent_at) FROM deal_answers d WHERE d.company_id = c.id)
       ) AS last_us,
       (SELECT max(d.their_at) FROM deal_answers d WHERE d.company_id = c.id AND d.kind = 'answer') AS last_them) t
     WHERE NOT c.unsubscribed AND c.deal_nudges < $1
       AND ((c.result = 'replied'
             AND (EXISTS (SELECT 1 FROM company_calls k WHERE k.company_id = c.id AND k.outcome IN ('interested', 'callback'))
                  OR EXISTS (SELECT 1 FROM deal_answers d WHERE d.company_id = c.id AND d.kind = 'answer' AND d.state = 'sent')))
            -- a demo went to them and nobody answered: it gets the same follow-ups ("did you get a chance to try it?")
            OR (c.result IN ('waiting', 'replied') AND EXISTS (SELECT 1 FROM company_calls k WHERE k.company_id = c.id AND k.demo_sent_at IS NOT NULL)))
       -- a pilot or a won deal has its own emails
       AND NOT EXISTS (SELECT 1 FROM deals x WHERE x.company_id = c.id AND x.stage IN ('pilot', 'won'))
       AND NOT EXISTS (SELECT 1 FROM deal_answers d WHERE d.company_id = c.id AND d.state IN ('drafting', 'ready', 'failed'))
       AND t.last_us < $2 AND (t.last_them IS NULL OR t.last_them < t.last_us)
     ORDER BY t.last_us LIMIT 5`,
    [s.nudges, before]
  );
  for (const r of rows) {
    const to = (await db().query(
      `SELECT COALESCE(NULLIF((SELECT d.their_from FROM deal_answers d WHERE d.company_id = $1 AND d.their_from <> '' ORDER BY d.id DESC LIMIT 1), ''),
                       NULLIF((SELECT k.contact_email FROM company_calls k WHERE k.company_id = $1 AND k.contact_email <> '' ORDER BY k.id DESC LIMIT 1), ''),
                       (SELECT email FROM companies WHERE id = $1)) AS to`,
      [r.id]
    )).rows[0]?.to || '';
    if (!cleanEmail(to)) continue;
    await db().query(`INSERT INTO deal_answers (company_id, kind, to_address, state) VALUES ($1, 'nudge', $2, 'drafting')`, [r.id, cleanEmail(to)]);
  }
  if (rows.length) await draftDue(now);
  return rows.length;
}

/* ---------- catching up ---------- */

let lastCatchUp = 0;

/**
 * Emails from companies that were never answered: mail saved before the deal desk existed (the inbox reader
 * does not read a saved email twice), or missed for any other reason. A company whose newest email is theirs,
 * from a person, gets its answer written now. Companies counted as "replied" only because of an automatic
 * answer ("we got your email") go back to waiting. Every ten minutes at most.
 */
export async function catchUpReplies(now: Date = new Date(), force = false): Promise<{ answered: number; reset: number }> {
  if (!force && now.getTime() - lastCatchUp < 10 * 60 * 1000) return { answered: 0, reset: 0 };
  lastCatchUp = now.getTime();
  const { rows } = await db().query(
    `SELECT c.id FROM companies c WHERE c.result = 'replied' AND NOT c.unsubscribed
       AND NOT EXISTS (SELECT 1 FROM deal_answers d WHERE d.company_id = c.id AND d.kind = 'answer' AND d.state <> 'skipped')
     ORDER BY c.replied_at DESC NULLS LAST LIMIT 40`
  );
  let answered = 0;
  let reset = 0;
  for (const r of rows) {
    const thread = await companyThread(Number(r.id)).catch(() => null);
    if (!thread) continue;
    const theirs = thread.items.filter((m) => m.side === 'them' && m.from && !isAutomaticMail(m.subject, m.from) && !looksAutomatic(m.subject, m.text));
    const last = thread.items[thread.items.length - 1];
    const lastTheirs = theirs[theirs.length - 1];
    if (!lastTheirs) {
      // only automatic answers: not a reply from a person, unless they talked to us on the phone
      const talked = (await db().query(`SELECT 1 FROM company_calls WHERE company_id = $1 AND outcome IN ('interested', 'callback') LIMIT 1`, [r.id])).rows[0];
      const anyTheirs = thread.items.some((m) => m.side === 'them');
      if (!talked && anyTheirs) {
        await db().query(`UPDATE companies SET result = 'waiting', updated_at = now() WHERE id = $1 AND result = 'replied'`, [r.id]);
        reset += 1;
      }
      continue;
    }
    if (last !== lastTheirs && last.side === 'us') continue; // we wrote after their email: nothing left to answer
    const got = await replyIn({ from: lastTheirs.from, subject: lastTheirs.subject, text: withoutQuote(lastTheirs.text), at: lastTheirs.at ? new Date(lastTheirs.at) : now, live: true });
    if (got.length) answered += 1;
  }
  if (answered) await draftDue(now);
  return { answered, reset };
}

/** One turn of the deal desk: write, send what is due, nudge the quiet ones. */
export async function dealTick(now: Date = new Date()): Promise<void> {
  await catchUpReplies(now).catch((err) => console.error('deal desk catch-up error:', err instanceof Error ? err.message : 'unknown'));
  await draftDue(now);
  await sendDue(now);
  await nudgeTick(now);
}

/* ---------- the list ---------- */

export type DealGroup = 'contact' | 'answer' | 'waiting' | 'meeting' | 'won' | 'lost';

export async function listDeals(): Promise<{ deals: any[]; counts: Record<DealGroup, number> }> {
  const { rows } = await db().query(
    `SELECT c.id, c.name, c.town, c.country, c.country_code, c.email, c.phone, c.whatsapp, c.website, c.result, c.unsubscribed, c.deal_nudges, c.replied_at,
       c.contact_details, c.contact_shared_at, c.contact_done_at,
       (SELECT row_to_json(a) FROM (SELECT id, kind, intent, summary, to_address, subject, body, whatsapp, state, send_at, sent_at, their_from, their_subject, their_text, their_at, error
          FROM deal_answers d WHERE d.company_id = c.id ORDER BY (d.state IN ('drafting', 'ready', 'failed')) DESC, d.id DESC LIMIT 1) a) AS answer,
       (SELECT max(d.their_at) FROM deal_answers d WHERE d.company_id = c.id AND d.kind = 'answer') AS last_them,
       (SELECT k.demo_url FROM company_calls k WHERE k.company_id = c.id AND k.demo_url <> '' ORDER BY k.id DESC LIMIT 1) AS demo_url,
       (SELECT row_to_json(x) FROM (SELECT outcome, summary, contact_name, contact_email, callback_time, ended_at FROM company_calls k
          WHERE k.company_id = c.id AND k.outcome IN ('interested', 'callback') ORDER BY k.id DESC LIMIT 1) x) AS call
     FROM companies c
     WHERE c.result IN ('replied', 'meeting', 'won') OR c.contact_shared_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM deal_answers d WHERE d.company_id = c.id AND d.intent NOT IN ('auto_reply'))
     ORDER BY COALESCE((SELECT max(d.their_at) FROM deal_answers d WHERE d.company_id = c.id), c.replied_at, c.updated_at) DESC
     LIMIT 400`
  );
  const counts: Record<DealGroup, number> = { contact: 0, answer: 0, waiting: 0, meeting: 0, won: 0, lost: 0 };
  const deals = rows.map((r) => {
    const open = r.answer && ['drafting', 'ready', 'failed'].includes(r.answer.state);
    const hot = !!r.contact_shared_at && !r.contact_done_at && !r.unsubscribed;
    const group: DealGroup = r.result === 'won' ? 'won' : r.result === 'not_interested' ? 'lost' : hot ? 'contact' : r.result === 'meeting' ? 'meeting' : open ? 'answer' : 'waiting';
    counts[group] += 1;
    const phone = e164(r.whatsapp || r.phone || '', r.country_code || '');
    return { ...r, group, phoneE164: phone, waNumber: phone.replace(/\D/g, '') };
  });
  const order: DealGroup[] = ['contact', 'answer', 'meeting', 'waiting', 'won', 'lost'];
  deals.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  return { deals, counts };
}
