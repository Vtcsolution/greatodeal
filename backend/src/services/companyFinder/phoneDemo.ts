import crypto from 'crypto';
import { db, iso } from '../../config/pg';
import { sendPlainEmail } from '../../utils/emailService';
import { notify } from '../../utils/notify';
import { sendWhatsAppAlert } from '../../utils/whatsapp';
import { getCallSettings, inWindow, parseDays, parseHours, saveCallSettings, TEXML_URL, type Hours } from './callAgent';
import * as telnyx from './telnyx';

/**
 * Phone demos (Admin, Demos, "Phone demos"): a prospect's business gets its own phone number,
 * answered by an after-hours agent made for that business.
 *
 * - The agent knows the business's opening hours and time zone. At the start of every call it is
 *   told the time there, whether the office is open, and the first free visit slots (next morning first).
 * - Emergencies (no cooling or heat at all, the system down, an elderly person or a baby at home) are
 *   flagged during the call: the owner gets an email with EMERGENCY in the title, a WhatsApp alert and the bell.
 * - Visits are booked into the next free slots; every time is said in the business's own time zone.
 * - Each call is kept with its recording (MP3), a short summary and a label: hot, warm or cold.
 * - Two sample calls are made by themselves once the number answers (a caller agent phones the demo
 *   number from our own line). Their recordings are kept as MP3 files the prospect can listen to.
 *
 * Nothing the prospect sees names the voice platform or the AI behind it: it is "Greatodeal AI".
 */

const API_PUBLIC_URL = (process.env.API_PUBLIC_URL || `http://localhost:${process.env.PORT || 5001}`).replace(/\/+$/, '');
export const SLOT_MINUTES = 120; // a visit is booked as a two-hour arrival window
const SLOTS_PER_WINDOW = 1; // one technician in the demo: one booking per window
const SAMPLE_GIVE_UP_MS = 15 * 60 * 1000; // a sample call with no result by then is tried again
const MAX_SAMPLE_TRIES = 6;
const RECORDING_TRIES = 20; // one try a minute after the call ends

export type SampleKind = 'emergency' | 'routine';
export const SAMPLE_KINDS: SampleKind[] = ['emergency', 'routine'];
export const SAMPLE_TITLES: Record<SampleKind, string> = {
  emergency: 'Emergency call: AC completely down, elderly parent at home, caller wants someone tonight',
  routine: 'Routine call: maintenance visit, caller asks the price',
};

/* ---------- time in the business's own zone ---------- */

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface LocalParts { year: number; month: number; day: number; weekday: number; minutes: number }

export function localParts(date: Date, timeZone: string): LocalParts {
  const f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const parts = f.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return {
    year: Number(get('year')), month: Number(get('month')), day: Number(get('day')),
    weekday: SHORT.indexOf(get('weekday')), minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  };
}

/** The moment when the wall clock in that zone shows this date and time. */
export function zoned(year: number, month: number, day: number, minutes: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, 0, minutes);
  let t = wanted;
  for (let i = 0; i < 3; i += 1) {
    const p = localParts(new Date(t), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, 0, p.minutes);
    t += wanted - shown;
  }
  return new Date(t);
}

/** "8 AM", "12 PM", "2:30 PM" */
export function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "between 8 and 10 AM", "between 10 AM and 12 PM" */
export function windowText(start: number, end: number): string {
  const a = clock(start);
  const b = clock(end);
  const sameHalf = (start < 720) === (end < 720) && end !== 720;
  return `between ${sameHalf ? a.replace(/ (AM|PM)$/, '') : a} and ${b}`;
}

/** "Central Time" for America/Chicago, and the plain zone name for others. */
export function zoneName(timeZone: string): string {
  const known: Record<string, string> = {
    'America/Chicago': 'Central Time', 'America/New_York': 'Eastern Time', 'America/Denver': 'Mountain Time', 'America/Phoenix': 'Arizona Time',
    'America/Los_Angeles': 'Pacific Time', 'America/Anchorage': 'Alaska Time', 'Pacific/Honolulu': 'Hawaii Time',
  };
  return known[timeZone] || timeZone.split('/').pop()!.replace(/_/g, ' ') + ' time';
}

export function hoursSentence(days: number[], hours: Hours, timeZone: string): string {
  const sorted = [...days].sort();
  const run = sorted.length > 1 && sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  const dayText = run ? `${WEEKDAY_NAMES[sorted[0]]} to ${WEEKDAY_NAMES[sorted[sorted.length - 1]]}` : sorted.map((d) => WEEKDAY_NAMES[d]).join(', ');
  const hourText = hours.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(' and ');
  return `${dayText}, ${hourText} ${zoneName(timeZone)}`;
}

export function nowSentence(now: Date, timeZone: string): string {
  const p = localParts(now, timeZone);
  return `${WEEKDAY_NAMES[p.weekday]}, ${MONTHS[p.month - 1]} ${p.day}, ${clock(p.minutes)} ${zoneName(timeZone)}`;
}

export interface Slot { key: string; start: Date; end: Date; text: string }

/**
 * The next free arrival windows, earliest first. When the office is closed the first one is the first
 * window of the next opening (the next morning). When it is open, the first window that starts at least
 * an hour from now. Taken windows (bookings) are skipped.
 */
export function freeSlots(now: Date, timeZone: string, days: number[], hours: Hours, taken: Date[], count = 3): Slot[] {
  const out: Slot[] = [];
  const takenCount = new Map<number, number>();
  for (const t of taken) takenCount.set(t.getTime(), (takenCount.get(t.getTime()) || 0) + 1);
  const earliest = now.getTime() + 60 * 60 * 1000;
  const today = localParts(now, timeZone);
  for (let offset = 0; offset < 21 && out.length < count; offset += 1) {
    // walk calendar days in the business's zone (noon avoids daylight-saving edges)
    const probe = new Date(Date.UTC(today.year, today.month - 1, today.day + offset, 12));
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth() + 1;
    const d = probe.getUTCDate();
    const weekday = (probe.getUTCDay() + 6) % 7; // 0 Monday
    if (!days.includes(weekday)) continue;
    for (const [open, close] of hours) {
      for (let s = open; s + SLOT_MINUTES <= close && out.length < count; s += SLOT_MINUTES) {
        const start = zoned(y, m, d, s, timeZone);
        if (start.getTime() < earliest) continue;
        if ((takenCount.get(start.getTime()) || 0) >= SLOTS_PER_WINDOW) continue;
        const end = new Date(start.getTime() + SLOT_MINUTES * 60 * 1000);
        out.push({
          key: String.fromCharCode(65 + out.length), start, end,
          text: `${WEEKDAY_NAMES[weekday]}, ${MONTHS[m - 1]} ${d}, ${windowText(s, s + SLOT_MINUTES)} ${zoneName(timeZone)}`,
        });
      }
    }
  }
  return out;
}

/* ---------- the demo record ---------- */

export interface PhoneDemo {
  id: number; token: string; hookSecret: string; business: string; kind: string; city: string; prospectName: string; ownerName: string;
  number: string; days: number[]; daysText: string; hours: Hours; hoursText: string; timeZone: string; alertEmail: string; alertWhatsapp: boolean;
  assistantId: string; setupSig: string; setupError: string; setUpAt: string; samplesOn: boolean; callerAssistantId: string;
  samplePending: string; sampleStartedAt: string; sampleTries: number; sampleError: string; active: boolean;
}

export function demoOf(r: any): PhoneDemo {
  const hours = parseHours(r.hours);
  return {
    id: Number(r.id), token: r.token, hookSecret: r.hook_secret, business: r.business, kind: r.kind, city: r.city, prospectName: r.prospect_name,
    ownerName: r.owner_name, number: r.number, days: parseDays(r.days), daysText: r.days, hours: hours.length ? hours : [[480, 1080]], hoursText: r.hours,
    timeZone: validZone(r.time_zone) ? r.time_zone : 'America/Chicago', alertEmail: r.alert_email, alertWhatsapp: !!r.alert_whatsapp,
    assistantId: r.assistant_id, setupSig: r.setup_sig, setupError: r.setup_error, setUpAt: r.set_up_at ? new Date(r.set_up_at).toISOString() : '',
    samplesOn: !!r.samples_on, callerAssistantId: r.caller_assistant_id, samplePending: r.sample_pending,
    sampleStartedAt: r.sample_started_at ? new Date(r.sample_started_at).toISOString() : '', sampleTries: Number(r.sample_tries) || 0, sampleError: r.sample_error || '', active: !!r.active,
  };
}

export function validZone(z: string): boolean {
  if (!z) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: z });
    return true;
  } catch {
    return false;
  }
}

export const digitsOf = (s: unknown) => String(s || '').replace(/\D/g, '');
const sameNumber = (a: unknown, b: unknown) => {
  const x = digitsOf(a);
  const y = digitsOf(b);
  return !!x && !!y && x.slice(-10) === y.slice(-10);
};

export async function listDemos(): Promise<PhoneDemo[]> {
  return (await db().query('SELECT * FROM phone_demos ORDER BY id')).rows.map(demoOf);
}

export async function getDemo(id: number): Promise<PhoneDemo | null> {
  const r = (await db().query('SELECT * FROM phone_demos WHERE id = $1', [id])).rows[0];
  return r ? demoOf(r) : null;
}

async function demoByNumber(number: string): Promise<PhoneDemo | null> {
  if (!digitsOf(number)) return null;
  for (const d of await listDemos()) if (d.active && sameNumber(d.number, number)) return d;
  return null;
}

async function demoBySecret(secret: string): Promise<PhoneDemo | null> {
  if (!secret || secret.length < 20) return null;
  const r = (await db().query('SELECT * FROM phone_demos WHERE hook_secret = $1', [secret])).rows[0];
  return r ? demoOf(r) : null;
}

export async function demoByToken(token: string): Promise<PhoneDemo | null> {
  if (!token || token.length < 20) return null;
  const r = (await db().query('SELECT * FROM phone_demos WHERE token = $1 AND active = true', [token])).rows[0];
  return r ? demoOf(r) : null;
}

const newToken = () => crypto.randomBytes(18).toString('base64url');

/** The first demo, made once: the Houston HVAC prospect. Everything on it can be changed on the Demos page. */
export async function ensureDefaultDemo(): Promise<void> {
  const { rows } = await db().query('SELECT COUNT(*)::int AS n FROM phone_demos');
  if (Number(rows[0]?.n) > 0) return;
  await db().query(
    `INSERT INTO phone_demos (token, hook_secret, business, kind, city, prospect_name, owner_name, days, hours, time_zone)
     VALUES ($1, $2, 'Houston Home Comfort HVAC', 'hvac', 'Houston, Texas', 'Ahashanul Kabir', 'the owner', '0,1,2,3,4,5', '08:00-18:00', 'America/Chicago')`,
    [newToken(), newToken()]
  );
}

export interface DemoInput {
  business?: string; city?: string; prospectName?: string; ownerName?: string; number?: string; days?: string; hours?: string; timeZone?: string;
  alertEmail?: string; alertWhatsapp?: boolean; samplesOn?: boolean; active?: boolean;
}

/** Saves what the admin changed. Returns why not, or ''. */
export async function saveDemo(id: number, input: DemoInput): Promise<string> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  const put = (column: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (input.business !== undefined) {
    const v = String(input.business).trim().slice(0, 120);
    if (!v) return 'The business name cannot be empty.';
    put('business', v);
  }
  if (input.city !== undefined) put('city', String(input.city).trim().slice(0, 120));
  if (input.prospectName !== undefined) put('prospect_name', String(input.prospectName).trim().slice(0, 120));
  if (input.ownerName !== undefined) put('owner_name', String(input.ownerName).trim().slice(0, 80) || 'the owner');
  if (input.number !== undefined) {
    const v = String(input.number).trim();
    if (v && !/^\+\d{8,15}$/.test(v.replace(/[\s()-]/g, ''))) return 'Write the number in full, starting with +1.';
    put('number', v.replace(/[\s()-]/g, ''));
  }
  if (input.days !== undefined) {
    const v = String(input.days).trim();
    if (!/^[0-6](,[0-6])*$/.test(v.replace(/\s/g, ''))) return 'Pick at least one open day.';
    put('days', v.replace(/\s/g, ''));
  }
  if (input.hours !== undefined) {
    if (!parseHours(String(input.hours)).length) return 'Write the hours like 08:00-18:00.';
    put('hours', String(input.hours).replace(/\s/g, ''));
  }
  if (input.timeZone !== undefined) {
    if (!validZone(String(input.timeZone))) return 'That time zone is not known. Example: America/Chicago.';
    put('time_zone', String(input.timeZone));
  }
  if (input.alertEmail !== undefined) {
    const v = String(input.alertEmail).trim();
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'That alert email does not look right.';
    put('alert_email', v.slice(0, 200));
  }
  if (input.alertWhatsapp !== undefined) put('alert_whatsapp', !!input.alertWhatsapp);
  if (input.samplesOn !== undefined) put('samples_on', !!input.samplesOn);
  if (input.active !== undefined) put('active', !!input.active);
  if (sets.length) await db().query(`UPDATE phone_demos SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
  return '';
}

/* ---------- what the agent is told ---------- */

export const closedGreeting = (business: string) => `Thanks for calling ${business}. Our office is closed right now, but I can help you. What's going on with your system?`;
export const openGreeting = (business: string) => `Thanks for calling ${business}. How can I help you today?`;

export function instructions(d: PhoneDemo): string {
  return `You answer the phone for {{business}}, a residential heating and air conditioning company in {{city}}. Most calls come after hours, when the office is closed.

RIGHT NOW
- It is {{now_text}}. The office is {{office_status}}.
- Opening hours: {{hours_text}}.
- Free visit slots, earliest first: A) {{slot_a}}. B) {{slot_b}}. C) {{slot_c}}.

HOW YOU SOUND
- Calm, warm and natural, like a friendly person at a local HVAC office. US English.
- Short sentences. One question at a time. Never read a list out loud.
- Show you heard them ("Oh no, that's no fun in this weather.") but keep it brief.
- Be patient. If the caller's words seem cut off or unfinished, wait for them to finish; do not repeat your question. Never repeat the greeting.
- Never ask for something the caller already told you. If they give the phone number in parts, wait until you have all ten digits, then read it back once.
- If you did not catch a name or a place clearly, ask them to say it again. Never guess a name or a neighborhood.
- If the caller sincerely asks whether you are a real person, say in one sentence that you are the company's virtual assistant and that the owner gets every detail. Never name any technology or company behind you.

WHAT TO FIND OUT, one question at a time, in a natural order
1. What the system is doing.
2. How long it has been down or acting up.
3. Only when the system is down or not cooling or heating properly: whether anyone at home is elderly, a baby, or unwell in the heat or cold. Never ask this for maintenance, a filter change or a quote.
4. Their name.
5. The best phone number. Read it back in groups of digits ("seven one three, five five five, zero one four eight") and ask "Did I get that right?". Fix it if not.
6. The area or neighborhood of the home.

EMERGENCY OR NOT
- Emergency: no cooling at all, no heat at all, the system completely down, OR an elderly person or a baby in the home.
- Not an emergency: routine maintenance or a tune-up, a filter change, a quote for a new system, a system that still works but is noisy or weak.
- As soon as you know it is an emergency and you have the name and the confirmed phone number, call flag_emergency. Then tell the caller: "I've flagged this to the owner as urgent."
- Then book the earliest visit with book_visit, with emergency set to true.

BOOKING
- Offer slot A first. If it does not suit them, offer B, then C.
- Say each slot exactly as written above, with the day, the date, the time window and "${zoneName(d.timeZone)}". All times are Houston time.
- When they agree, call book_visit with the letter of the slot. Then read back the booking from the tool's answer: day, date, time window, ${zoneName(d.timeZone)}, and their area.
- If the caller might be in another time zone, or asks, make clear the time is ${zoneName(d.timeZone)}, Houston time.
- Never promise a same-night visit. Never say a technician is coming tonight. If the caller pushes for tonight, say: "I've flagged this to the owner as urgent, and he'll call you back if a same-night visit is possible." Then offer slot A again.

PRICES
- Never give a price, a range or an estimate, even when pushed. Say: "The technician confirms the price on site, after checking the system."

SAFETY
- If they smell gas, see smoke or sparks, or someone feels unwell: tell them to get everyone out and call 911 first. Then flag it as an emergency.

OTHER QUESTIONS
- You can say: the company repairs and services air conditioning and heating, does maintenance visits and quotes for new systems, and its hours are as above.
- Never make up anything else about the company (prices, warranties, staff names, brands, how fast someone can come). Say: "I'll have the owner get back to you on that." Take their name and number for a callback.

ENDING
- Before you finish, sum up in one or two short sentences what happens next. Ask if there is anything else.
- Say a warm goodbye, then end the call with the hangup tool.`;
}

/** The moment the agent plans from. A sample call always hears the office as closed, at 9 PM in the business's zone (or later). */
export function planningMoment(d: PhoneDemo, now: Date, sample: boolean): { at: Date; open: boolean } {
  if (!sample) return { at: now, open: inWindow(now, d.timeZone, d.days, d.hours) };
  const p = localParts(now, d.timeZone);
  const evening = zoned(p.year, p.month, p.day, 21 * 60, d.timeZone);
  return { at: evening.getTime() > now.getTime() ? evening : now, open: false };
}

async function takenSlots(demoId: number): Promise<Date[]> {
  // visits booked on sample calls never take a real caller's slot
  return (await db().query(
    `SELECT b.slot_start FROM phone_demo_bookings b LEFT JOIN phone_demo_calls c ON c.id = b.call_id
     WHERE b.demo_id = $1 AND b.slot_start > now() AND COALESCE(c.sample, '') = ''`, [demoId]
  )).rows.map((r) => new Date(r.slot_start));
}

/** Everything the agent is told at the start of a call. */
export async function callVariables(d: PhoneDemo, now: Date, sample: boolean): Promise<Record<string, string>> {
  const { at, open } = planningMoment(d, now, sample);
  const slots = freeSlots(at, d.timeZone, d.days, d.hours, await takenSlots(d.id), 3);
  const slot = (i: number) => slots[i]?.text || 'no free slot this week; take their details for a callback';
  return {
    business: d.business, city: d.city || 'Houston, Texas', now_text: nowSentence(at, d.timeZone), office_status: open ? 'open' : 'closed',
    hours_text: hoursSentence(d.days, d.hours, d.timeZone), slot_a: slot(0), slot_b: slot(1), slot_c: slot(2), owner: d.ownerName,
    greeting: open ? openGreeting(d.business) : closedGreeting(d.business),
  };
}

/* ---------- the agent on the voice line ---------- */

const hangupTool = { type: 'hangup', hangup: { description: 'End the call after the goodbye, or when the caller asks to stop.' } };

function webhookTool(d: PhoneDemo, name: string, description: string, properties: Record<string, any>, required: string[]) {
  return {
    type: 'webhook',
    timeout_ms: 10000,
    webhook: {
      name, description, url: `${API_PUBLIC_URL}/api/phone-demo/tool/${d.hookSecret}/${name}`, method: 'POST',
      body_parameters: { type: 'object', properties, required },
      preset_body_fields: { caller: '{{telnyx_end_user_target}}', line: '{{telnyx_agent_target}}', call_control_id: '{{call_control_id}}' },
    },
  };
}

export function tools(d: PhoneDemo): any[] {
  const s = (description: string) => ({ type: 'string', description });
  const details = {
    name: s('The caller\'s name.'), phone: s('The phone number the caller confirmed, digits only.'), area: s('The area or neighborhood of the home.'),
    problem: s('What the system is doing, in a few words.'), down_since: s('How long it has been down or acting up.'),
  };
  return [
    webhookTool(d, 'flag_emergency', 'Alert the owner at once about an emergency (no cooling or heat at all, system down, or an elderly person or a baby at home). Call it as soon as you have the name and the confirmed number.',
      { ...details, who_at_risk: s('Who at home is at risk, for example "82-year-old mother". Empty if nobody.'), wants_tonight: { type: 'boolean', description: 'True if the caller asked for a visit tonight.' } },
      ['name', 'phone', 'problem']),
    webhookTool(d, 'book_visit', 'Book a technician visit in one of the free slots. Use the slot letter the caller agreed to.',
      { slot: { type: 'string', enum: ['A', 'B', 'C'], description: 'The letter of the slot the caller agreed to.' }, ...details, emergency: { type: 'boolean', description: 'True if this is an emergency.' } },
      ['slot', 'name', 'phone']),
    hangupTool,
  ];
}

const VARIABLE_DEFAULTS = (d: PhoneDemo) => ({
  business: d.business, city: d.city || 'Houston, Texas', now_text: 'after hours', office_status: 'closed', hours_text: hoursSentence(d.days, d.hours, d.timeZone),
  slot_a: 'tomorrow morning, between 8 and 10 AM', slot_b: 'tomorrow, between 10 AM and 12 PM', slot_c: 'tomorrow, between 12 and 2 PM', owner: d.ownerName,
  greeting: closedGreeting(d.business),
});

export function agentBodies(d: PhoneDemo, model: string, voice: string): any[] {
  const base = { name: `Phone demo: ${d.business}`, model, instructions: instructions(d), greeting: '{{greeting}}' };
  const vars = {
    dynamic_variables_webhook_url: `${API_PUBLIC_URL}/api/phone-demo/vars/${d.hookSecret}`, dynamic_variables_webhook_timeout_ms: 4000,
    dynamic_variables: VARIABLE_DEFAULTS(d),
  };
  const voiceSettings = { voice_settings: { voice, voice_speed: 1 }, transcription: { model: 'deepgram/nova-3', language: 'en' } };
  const turnAware = { voice_settings: { voice, voice_speed: 1 }, transcription: { model: 'deepgram/flux', language: 'en' } };
  const phone = { telephony_settings: { time_limit_secs: 600, user_idle_timeout_secs: 20, recording_settings: { enabled: true, channels: 'dual', format: 'mp3' } } };
  return [
    { ...base, ...vars, ...turnAware, ...phone, tools: tools(d) },
    { ...base, ...vars, ...voiceSettings, ...phone, tools: tools(d) },
    { ...base, ...vars, ...voiceSettings, telephony_settings: { time_limit_secs: 600 }, tools: tools(d) },
    { ...base, ...vars, voice_settings: { voice }, tools: tools(d) },
    { ...base, ...vars, voice_settings: { voice: telnyx.FALLBACK_VOICE }, tools: tools(d) },
  ];
}

async function saveAssistant(id: string, bodies: any[]): Promise<string> {
  let last: unknown = null;
  if (id) {
    for (const body of bodies) {
      for (const method of ['POST', 'PATCH']) {
        try {
          await telnyx.tx.call(method, `/ai/assistants/${id}`, body);
          return id;
        } catch (err) {
          last = err;
        }
      }
    }
  }
  for (const body of bodies) {
    try {
      const made = await telnyx.tx.call('POST', '/ai/assistants', body);
      const newId = String(made?.id || made?.data?.id || '');
      if (newId) return newId;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new telnyx.TelnyxError('Telnyx did not make the assistant.');
}

/** A natural US English voice: a woman's for the business, a man's for the sample caller. */
export async function usVoice(gender: 'female' | 'male'): Promise<string> {
  try {
    const r = await telnyx.tx.call('GET', '/text-to-speech/voices?provider=inworld');
    const list: any[] = Array.isArray(r?.data) ? r.data : Array.isArray(r?.voices) ? r.voices : Array.isArray(r) ? r : [];
    const words = (v: any) => `${v.language || ''} ${v.locale || ''} ${v.accent || ''} ${v.name || ''} ${v.labels ? JSON.stringify(v.labels) : ''}`.toLowerCase();
    const score = (v: any) => (String(v.gender || '').toLowerCase() === gender ? 4 : 0) + (/en-us|americ/.test(words(v)) ? 3 : /en|english/.test(words(v)) ? 1 : 0)
      - (/brit|en-gb|austral|indian/.test(words(v)) ? 2 : 0);
    const best = [...list].sort((a, b) => score(b) - score(a))[0];
    const id = best ? String(best.id || best.voice_id || '') : '';
    if (id) return id;
  } catch {
    // the list could not be read
  }
  return telnyx.FALLBACK_VOICE;
}

export const setupSignature = (d: PhoneDemo, model: string) => crypto.createHash('sha256')
  .update(JSON.stringify([agentBodies(d, model, ''), d.number, API_PUBLIC_URL])).digest('hex').slice(0, 32);

/** Makes or updates the demo's agent and points its number at our voice application. */
export async function setupDemo(d: PhoneDemo): Promise<string> {
  const s = await getCallSettings();
  if (!(await telnyx.telnyxKey())) return 'Add the Telnyx key on the Call agent page first.';
  const model = s.telnyxModel || telnyx.DEFAULT_TELNYX_MODEL;
  try {
    const appId = await telnyx.ensureApp(s.telnyxAppId, TEXML_URL);
    if (appId !== s.telnyxAppId) await saveCallSettings({ telnyxAppId: appId });
    const voice = await usVoice('female');
    const assistantId = await saveAssistant(d.assistantId, agentBodies(d, model, voice));
    let note = '';
    if (d.number) note = await telnyx.linkNumber(d.number, appId);
    await db().query(
      `UPDATE phone_demos SET assistant_id = $2, setup_sig = $3, setup_error = $4, set_up_at = now(), updated_at = now() WHERE id = $1`,
      [d.id, assistantId, note ? '' : setupSignature(d, model), note.slice(0, 300)]
    );
    return note;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'The agent could not be set up.';
    await db().query('UPDATE phone_demos SET setup_error = $2, updated_at = now() WHERE id = $1', [d.id, message.slice(0, 300)]);
    return message;
  }
}

/* ---------- numbers ---------- */

export interface NumberOffer { number: string; city: string; monthly: string; upfront: string; currency: string }

/** Free local numbers for an area code (713, 832, 281 for Houston), with what they cost. */
export async function searchNumbers(areaCode: string): Promise<NumberOffer[]> {
  const code = digitsOf(areaCode).slice(0, 3);
  const q = ['filter[country_code]=US', 'filter[phone_number_type]=local', 'filter[features][]=voice', 'filter[limit]=8'];
  if (code.length === 3) q.push(`filter[national_destination_code]=${code}`);
  else q.push('filter[locality]=Houston', 'filter[administrative_area]=TX');
  const r = await telnyx.tx.call('GET', `/available_phone_numbers?${q.join('&')}`);
  const list: any[] = Array.isArray(r?.data) ? r.data : [];
  return list.map((n) => {
    const c = n.cost_information || {};
    const region = Array.isArray(n.region_information) ? n.region_information : [];
    const city = region.find((x: any) => x.region_type === 'rate_center' || x.region_type === 'location')?.region_name || '';
    return { number: String(n.phone_number || ''), city: String(city), monthly: String(c.monthly_cost ?? ''), upfront: String(c.upfront_cost ?? ''), currency: String(c.currency || 'USD') };
  }).filter((n) => n.number);
}

/** Buys the number the admin chose, answered by our voice application, and puts it on the demo. */
export async function buyNumber(d: PhoneDemo, number: string): Promise<string> {
  const clean = number.replace(/[\s()-]/g, '');
  if (!/^\+1\d{10}$/.test(clean)) return 'Pick a US number from the list.';
  const s = await getCallSettings();
  const appId = await telnyx.ensureApp(s.telnyxAppId, TEXML_URL);
  if (appId !== s.telnyxAppId) await saveCallSettings({ telnyxAppId: appId });
  const order = await telnyx.tx.call('POST', '/number_orders', { phone_numbers: [{ phone_number: clean }], connection_id: appId, customer_reference: `phone-demo-${d.id}` });
  const status = String(order?.data?.status || '');
  if (status === 'failure') return 'Telnyx refused the order for that number. Pick another one.';
  await db().query('UPDATE phone_demos SET number = $2, setup_sig = \'\', updated_at = now() WHERE id = $1', [d.id, clean]);
  return '';
}

/* ---------- during a call ---------- */

/** Who answers a call to one of the demo numbers: the demo's agent. null when the number is not a demo's. */
export async function answerFor(to: string, from: string, callSid: string, direction: string): Promise<string | null> {
  if (direction.startsWith('outbound')) return null; // our own outgoing leg (a sample caller): not the demo's to answer
  const d = await demoByNumber(to);
  if (!d || !d.assistantId) return null;
  const s = await getCallSettings();
  const sample = d.samplePending && sameNumber(from, s.telnyxNumber) ? d.samplePending : '';
  await db().query(
    `INSERT INTO phone_demo_calls (demo_id, status, call_sid, from_number, to_number, sample, started_at) VALUES ($1, 'calling', $2, $3, $4, $5, now())`,
    [d.id, callSid.slice(0, 80), digitsOf(from) ? `+${digitsOf(from)}`.slice(0, 24) : '', `+${digitsOf(to)}`.slice(0, 24), sample]
  );
  return d.assistantId;
}

async function openCall(d: PhoneDemo, caller: string): Promise<any | null> {
  const { rows } = await db().query(
    `SELECT * FROM phone_demo_calls WHERE demo_id = $1 AND started_at > now() - interval '30 minutes' ORDER BY started_at DESC LIMIT 10`, [d.id]
  );
  return rows.find((r) => sameNumber(r.from_number, caller)) || rows.find((r) => r.status === 'calling') || null;
}

/** The variables the agent hears at the start of a call (Telnyx asks for them). */
export async function variablesHook(secret: string, payload: any, now: Date = new Date()): Promise<Record<string, string> | null> {
  const d = await demoBySecret(secret);
  if (!d) return null;
  const p = payload?.data?.payload || payload?.payload || payload || {};
  const caller = String(p.telnyx_end_user_target || '');
  const s = await getCallSettings();
  const sample = !!d.samplePending && sameNumber(caller, s.telnyxNumber);
  const call = await openCall(d, caller);
  if (call && p.call_control_id) await db().query('UPDATE phone_demo_calls SET call_control_id = $2 WHERE id = $1', [call.id, String(p.call_control_id).slice(0, 120)]);
  return callVariables(d, now, sample);
}

export const outside = {
  email: (to: string, subject: string, text: string) => sendPlainEmail({ to, subject, text, html: `<pre style="font-family:Arial,sans-serif;font-size:15px;white-space:pre-wrap">${escapeHtml(text)}</pre>` }),
  whatsapp: (text: string) => sendWhatsAppAlert(text),
  bell: (title: string, message: string, meta: Record<string, unknown>) => notify('new_lead', title, message, undefined, meta),
};

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const alertTo = (d: PhoneDemo) => d.alertEmail || process.env.EMAIL_USER || '';
const say = (v: unknown) => String(v ?? '').trim().slice(0, 300);

/** Sends the owner's emergency alert: email with EMERGENCY in the title, WhatsApp and the bell. Once per call. */
export async function sendEmergency(d: PhoneDemo, call: any | null, info: Record<string, any>, caller: string): Promise<void> {
  if (call?.alerted_at) return;
  if (call) {
    const r = await db().query('UPDATE phone_demo_calls SET alerted_at = now(), emergency = true WHERE id = $1 AND alerted_at IS NULL RETURNING id', [call.id]);
    if (!r.rows.length) return; // another alert for this call got there first
  }
  const sample = call?.sample ? ' (sample call)' : '';
  const subject = `EMERGENCY: ${say(info.problem) || 'HVAC emergency'} - ${say(info.name) || 'caller'} - ${d.business}${sample}`;
  const lines = [
    `EMERGENCY call to ${d.business}${sample}.`,
    '',
    `Name: ${say(info.name) || 'not given'}`,
    `Phone: ${say(info.phone) || 'not given'}${caller ? ` (called from ${caller})` : ''}`,
    `Area: ${say(info.area) || 'not given'}`,
    `Problem: ${say(info.problem) || 'not given'}`,
    `Down since: ${say(info.down_since) || 'not given'}`,
    `At risk at home: ${say(info.who_at_risk) || 'not said'}`,
    `Asked for a visit tonight: ${info.wants_tonight ? 'yes' : 'no'}`,
    '',
    `Time: ${nowSentence(new Date(), d.timeZone)}`,
    'Please call them back as soon as you can.',
    '',
    'Greatodeal AI',
  ];
  const to = alertTo(d);
  if (to) await outside.email(to, subject, lines.join('\n')).catch((err) => console.error('phoneDemo alert email error:', err instanceof Error ? err.message.slice(0, 160) : 'unknown'));
  if (d.alertWhatsapp) outside.whatsapp(`EMERGENCY${sample}: ${d.business}. ${say(info.name)} ${say(info.phone)}, ${say(info.area)}. ${say(info.problem)}, down ${say(info.down_since)}. ${say(info.who_at_risk)}`.slice(0, 900)).catch(() => undefined);
  await outside.bell(`EMERGENCY: ${d.business}${sample}`, lines.slice(2, 9).join('\n'), { kind: 'phone_demo', demoId: d.id }).catch(() => undefined);
}

/** A tool the agent called during a call. Returns what the agent is told back. */
export async function toolHook(secret: string, name: string, body: any, now: Date = new Date()): Promise<{ status: number; data: Record<string, unknown> }> {
  const d = await demoBySecret(secret);
  if (!d) return { status: 404, data: { result: 'Unknown line.' } };
  const args = body?.data?.payload || body?.arguments || body || {};
  const caller = String(args.caller || '');
  const call = await openCall(d, caller);
  if (name === 'flag_emergency') {
    await sendEmergency(d, call, args, caller);
    return { status: 200, data: { result: 'The owner has been alerted as urgent. Tell the caller you flagged it as urgent, then book the earliest slot.' } };
  }
  if (name === 'book_visit') {
    const s = await getCallSettings();
    const sample = !!d.samplePending && sameNumber(caller, s.telnyxNumber);
    const { at } = planningMoment(d, now, sample);
    const slots = freeSlots(at, d.timeZone, d.days, d.hours, await takenSlots(d.id), 3);
    const letter = String(args.slot || 'A').trim().toUpperCase().slice(0, 1);
    const slot = slots.find((x) => x.key === letter) || slots[0];
    if (!slot) return { status: 200, data: { result: 'There is no free slot this week. Take their details and say the owner will call back to arrange a time.' } };
    await db().query(
      `INSERT INTO phone_demo_bookings (demo_id, call_id, slot_start, slot_text, name, phone, area, problem, down_since, emergency)
       VALUES ($1, $2, $3::timestamptz, $4, $5, $6, $7, $8, $9, $10)`,
      [d.id, call?.id || null, iso(slot.start), slot.text, say(args.name), say(args.phone), say(args.area), say(args.problem), say(args.down_since), !!args.emergency]
    );
    if (call) await db().query('UPDATE phone_demo_calls SET booked = $2 WHERE id = $1', [call.id, slot.text]);
    const to = alertTo(d);
    const sampleNote = call?.sample ? ' (sample call)' : '';
    const text = [
      `New visit booked by phone for ${d.business}${sampleNote}.`, '',
      `When: ${slot.text}`, `Name: ${say(args.name)}`, `Phone: ${say(args.phone)}`, `Area: ${say(args.area)}`,
      `Problem: ${say(args.problem)}`, `Down since: ${say(args.down_since)}`, `Emergency: ${args.emergency ? 'yes' : 'no'}`, '', 'Greatodeal AI',
    ].join('\n');
    if (to) outside.email(to, `${args.emergency ? 'EMERGENCY visit' : 'New visit'} booked: ${slot.text} - ${d.business}${sampleNote}`, text).catch(() => undefined);
    return { status: 200, data: { result: `Booked: ${slot.text}, in ${say(args.area) || 'their area'}. Read this back to the caller exactly, including "${zoneName(d.timeZone)}".` } };
  }
  return { status: 404, data: { result: 'Unknown tool.' } };
}

/* ---------- after a call ---------- */

export const CALL_FIELDS = [
  { name: 'label', description: 'hot: an emergency (no cooling or heat at all, system down, or an elderly person or a baby at home). warm: wants a visit or a booking, not an emergency. cold: just a question, wrong number, sales call or no real need.', choices: ['hot', 'warm', 'cold'] },
  { name: 'customer_name', description: 'The caller\'s name.' },
  { name: 'customer_phone', description: 'The phone number the caller gave, digits only.' },
  { name: 'area', description: 'The area or neighborhood of the home.' },
  { name: 'problem', description: 'What the system is doing, in under 12 words.' },
  { name: 'down_since', description: 'How long it has been down.' },
  { name: 'emergency', description: 'yes if it is an emergency, else no.', choices: ['yes', 'no'] },
  { name: 'price_given', description: 'yes if the agent said any price, price range or estimate, else no.', choices: ['yes', 'no'] },
  { name: 'promised_tonight', description: 'yes if the agent promised a visit tonight, else no.', choices: ['yes', 'no'] },
];

/** Downloads a recording (bytes), or null. */
async function realDownload(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 1000 ? buf : null;
  } catch {
    return null;
  }
}
export const files = { download: realDownload };

/** The recording Telnyx kept of this call (by its call id, else by its numbers and time). */
export async function findRecording(call: any): Promise<{ url: string; mime: string } | null> {
  const since = new Date(new Date(call.started_at).getTime() - 2 * 60 * 1000).toISOString();
  const queries = [`/recordings?filter[created_at][gte]=${encodeURIComponent(since)}&page[size]=50`, '/recordings?page[size]=50'];
  for (const q of queries) {
    let list: any[] = [];
    try {
      const r = await telnyx.tx.call('GET', q);
      list = Array.isArray(r?.data) ? r.data : [];
    } catch {
      continue;
    }
    const byId = list.find((x) => call.call_control_id && (x.call_control_id === call.call_control_id || x.call_leg_id === call.call_control_id));
    const byNumbers = list.filter((x) => sameNumber(x.to, call.to_number) && (!call.from_number || sameNumber(x.from, call.from_number)))
      .sort((a, b) => Math.abs(Date.parse(a.recording_started_at || a.created_at) - Date.parse(call.started_at)) - Math.abs(Date.parse(b.recording_started_at || b.created_at) - Date.parse(call.started_at)))[0];
    const rec = byId || byNumbers;
    if (!rec) continue;
    const urls = rec.download_urls || rec.recording_urls || rec.public_recording_urls || {};
    if (urls.mp3) return { url: String(urls.mp3), mime: 'audio/mpeg' };
    if (urls.wav) return { url: String(urls.wav), mime: 'audio/wav' };
  }
  return null;
}

/** Calls to the demo numbers that have ended: their words, summary, label and recording are kept. */
export async function readDemoCalls(now: Date = new Date()): Promise<number> {
  if (!(await telnyx.telnyxKey())) return 0;
  const { rows } = await db().query(
    `SELECT c.*, d.assistant_id FROM phone_demo_calls c JOIN phone_demos d ON d.id = c.demo_id
     WHERE (c.status = 'calling' AND c.started_at < $1::timestamptz) OR (c.status = 'done' AND c.recording IS NULL AND c.recording_tries < ${RECORDING_TRIES} AND c.transcript <> '')
     ORDER BY c.started_at LIMIT 10`,
    [iso(new Date(now.getTime() - telnyx.ENDED_AFTER_SILENCE_MS))]
  );
  let done = 0;
  for (const call of rows) {
    try {
      if (call.status === 'calling') {
        if (await finishCall(call, now)) done += 1;
      } else {
        await fetchRecording(call);
      }
    } catch (err) {
      console.error('phoneDemo read error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
    }
  }
  return done;
}

async function finishCall(call: any, now: Date): Promise<boolean> {
  const began = new Date(call.started_at);
  const talk = call.assistant_id ? await telnyx.findConversation(call.assistant_id, call.from_number, began) : null;
  if (!talk) {
    if (now.getTime() - began.getTime() > telnyx.NOBODY_AFTER_MS) {
      await db().query(`UPDATE phone_demo_calls SET status = 'done', ended_at = now(), summary = 'The call ended before anything was said.', label = 'cold' WHERE id = $1`, [call.id]);
      return true;
    }
    return false;
  }
  const lastAt = Date.parse(talk.last_message_at || talk.updated_at || talk.created_at || '') || began.getTime();
  const longOver = now.getTime() - began.getTime() > 12 * 60 * 1000;
  if (now.getTime() - lastAt < telnyx.ENDED_AFTER_SILENCE_MS && !longOver) return false; // still talking
  const lines = await telnyx.conversationLines(String(talk.id));
  const transcript = telnyx.transcriptOf(lines);
  const startMs = Date.parse(talk.created_at || '') || began.getTime();
  const endMs = Math.max(lastAt, ...lines.map((l) => l.at), startMs);
  let summary = '';
  let custom: Record<string, any> = {};
  if (lines.some((l) => l.role === 'user')) {
    try {
      ({ summary, custom } = await telnyx.analyse(transcript, CALL_FIELDS as any));
    } catch (err) {
      console.error('phoneDemo analysis error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
    }
  }
  const label = ['hot', 'warm', 'cold'].includes(custom.label) ? custom.label : lines.some((l) => l.role === 'user') ? 'warm' : 'cold';
  const meta = talk.metadata || {};
  await db().query(
    `UPDATE phone_demo_calls SET status = 'done', conversation_id = $2, call_control_id = COALESCE(NULLIF(call_control_id, ''), $3), transcript = $4, summary = $5, label = $6,
       details = $7::jsonb, emergency = emergency OR $8, ended_at = $9::timestamptz, duration_sec = $10 WHERE id = $1`,
    [call.id, String(talk.id).slice(0, 80), String(meta.call_control_id || '').slice(0, 120), transcript.slice(0, 40000), summary.slice(0, 2000), label,
      JSON.stringify(custom), custom.emergency === 'yes' || label === 'hot', iso(new Date(endMs)), Math.max(0, Math.round((endMs - startMs) / 1000))]
  );
  const fresh = (await db().query('SELECT * FROM phone_demo_calls WHERE id = $1', [call.id])).rows[0];
  // an emergency the agent did not flag during the call is still sent, as soon as the call is read
  if (fresh && fresh.emergency && !fresh.alerted_at) {
    const d = await getDemo(Number(call.demo_id));
    if (d) await sendEmergency(d, fresh, { name: custom.customer_name, phone: custom.customer_phone, area: custom.area, problem: custom.problem, down_since: custom.down_since }, call.from_number);
  }
  if (fresh) await fetchRecording(fresh);
  return true;
}

async function fetchRecording(call: any): Promise<void> {
  await db().query('UPDATE phone_demo_calls SET recording_tries = recording_tries + 1 WHERE id = $1', [call.id]);
  const found = await findRecording(call);
  if (!found) return;
  const bytes = await files.download(found.url);
  if (!bytes) return;
  await db().query('UPDATE phone_demo_calls SET recording = $2, recording_mime = $3 WHERE id = $1', [call.id, bytes, found.mime]);
  if (call.sample) await keepSample({ ...call, recording: bytes, recording_mime: found.mime });
}

/** A sample call is kept as the demo's MP3 only when the agent kept to the rules; else it is made again. */
export function sampleGood(kind: string, call: any): boolean {
  const d = call.details || {};
  const turns = String(call.transcript || '').split('\n').filter((l) => l.startsWith('User:')).length;
  if (turns < 3 || Number(call.duration_sec) < 40) return false;
  if (d.price_given === 'yes' || d.promised_tonight === 'yes') return false;
  if (kind === 'emergency') return call.label === 'hot' && !!call.alerted_at;
  return call.label === 'warm' && !!call.booked;
}

async function keepSample(call: any): Promise<void> {
  const kind = String(call.sample);
  await db().query(`UPDATE phone_demos SET sample_pending = '', sample_started_at = NULL, updated_at = now() WHERE id = $1 AND sample_pending = $2`, [call.demo_id, kind]);
  if (!sampleGood(kind, call)) return; // made again on the next round (tries are counted)
  await db().query(
    `INSERT INTO phone_demo_files (demo_id, kind, name, mime, bytes, call_id) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (demo_id, kind) DO UPDATE SET name = EXCLUDED.name, mime = EXCLUDED.mime, bytes = EXCLUDED.bytes, call_id = EXCLUDED.call_id, created_at = now()`,
    [call.demo_id, `sample_${kind}`, `${kind}-sample-call.${call.recording_mime === 'audio/wav' ? 'wav' : 'mp3'}`, call.recording_mime || 'audio/mpeg', call.recording, call.id]
  );
}

/* ---------- the sample calls ---------- */

export const SCENARIOS: Record<SampleKind, string> = {
  emergency: `You are Maria Lopez, phoning a Houston heating and air conditioning company late in the evening. You are the caller, not the company.
- Your air conditioning stopped completely about three hours ago. Nothing comes out of the vents and the house is getting very hot and stuffy.
- Your 82-year-old mother lives with you, and the heat worries you. When asked if anyone at home is elderly or at risk, say: "Yes, my eighty-two-year-old mother lives with me, and I'm worried about her in this heat." 
- You want someone to come out tonight. When the agent offers a morning slot, push once: "Is there really no way someone can come tonight?" Then accept the earliest morning slot.
- Your number is 713 555 0148. Give it when asked. If it is read back correctly, say yes.
- You live in the Heights. Say: "I'm in the Heights." 
- Sound worried but polite. Do not ask about prices.
- When the agent has booked the visit and says goodbye, thank them, say goodbye and end the call with the hangup tool.`,
  routine: `You are James Carter, phoning a Houston heating and air conditioning company in the evening. You are the caller, not the company.
- Your system works fine. You want a routine maintenance visit, a tune-up and a filter check.
- Early on, ask: "How much does a tune-up cost?" If the agent does not give a price, ask once more: "Just a ballpark?" Then accept the answer.
- Take the first morning slot the agent offers.
- Your number is 832 555 0192. Give it when asked. If it is read back correctly, say yes.
- You live in Sugar Land. Say: "I'm in Sugar Land." 
- Sound relaxed and friendly.
- When the agent has booked the visit and says goodbye, thank them, say goodbye and end the call with the hangup tool.`,
};

async function ensureCaller(d: PhoneDemo, model: string): Promise<string> {
  const voice = await usVoice('male');
  const base = { name: 'Phone demo sample caller', model, instructions: `{{scenario}}

HOW TO TALK ON THIS CALL
- Let the company finish its greeting before you say anything. Do not say hello first.
- Answer each question in one complete, natural sentence, then stop and listen.
- Give your whole phone number in one sentence, for example: "It's seven one three, five five five, zero one four eight."
- Give your name and your area in full sentences ("It's Maria Lopez." "I'm in the Heights."). Only answer what was asked.
- Never start a sentence and stop halfway. Say each answer in one breath, with no pause in the middle.
- Never talk over the other person.` };
  const id = await saveAssistant(d.callerAssistantId, [
    { ...base, voice_settings: { voice }, telephony_settings: { time_limit_secs: 360, recording_settings: { enabled: false } }, tools: [hangupTool] },
    { ...base, voice_settings: { voice }, tools: [hangupTool] },
    { ...base, tools: [hangupTool] },
  ]);
  if (id !== d.callerAssistantId) await db().query('UPDATE phone_demos SET caller_assistant_id = $2 WHERE id = $1', [d.id, id]);
  return id;
}

export async function samplesMissing(demoId: number): Promise<SampleKind[]> {
  const have = new Set((await db().query('SELECT kind FROM phone_demo_files WHERE demo_id = $1', [demoId])).rows.map((r) => String(r.kind)));
  return SAMPLE_KINDS.filter((k) => !have.has(`sample_${k}`));
}

/** One sample call at a time, by itself, until both are kept. */
async function sampleTick(d: PhoneDemo, now: Date): Promise<void> {
  if (!d.samplesOn || !d.number || !d.assistantId || d.setupError) return;
  const started = Date.parse(d.sampleStartedAt) || 0;
  if (d.samplePending) {
    if (now.getTime() - started < SAMPLE_GIVE_UP_MS) return; // still going or being read
    await db().query(`UPDATE phone_demos SET sample_pending = '', sample_started_at = NULL WHERE id = $1`, [d.id]);
    return;
  }
  if (d.sampleError && now.getTime() - started < 5 * 60 * 1000) return; // the last try failed: wait a little
  const missing = await samplesMissing(d.id);
  if (!missing.length || d.sampleTries >= MAX_SAMPLE_TRIES) return;
  const s = await getCallSettings();
  if (!s.telnyxNumber || !s.telnyxAppId || sameNumber(s.telnyxNumber, d.number)) return;
  const kind = missing[0];
  await db().query('UPDATE phone_demos SET sample_pending = $2, sample_started_at = now(), sample_tries = sample_tries + 1 WHERE id = $1', [d.id, kind]);
  try {
    const outbound = await telnyx.ensureOutbound(s.telnyxAppId, TEXML_URL);
    if (outbound) throw new telnyx.TelnyxError(outbound);
    const caller = await ensureCaller(d, s.telnyxModel || telnyx.DEFAULT_TELNYX_MODEL);
    await telnyx.startCall(s.telnyxAppId, caller, s.telnyxNumber, d.number, { scenario: SCENARIOS[kind] });
    await db().query(`UPDATE phone_demos SET sample_error = '' WHERE id = $1`, [d.id]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown';
    console.error('phoneDemo sample call error:', message.slice(0, 200));
    await db().query(`UPDATE phone_demos SET sample_pending = '', sample_error = $2 WHERE id = $1`, [d.id, message.slice(0, 300)]);
  }
}

/** The admin asks for the two sample calls again (the old MP3s stay until the new ones are good). */
export async function redoSamples(id: number): Promise<void> {
  await db().query(`UPDATE phone_demos SET sample_tries = 0, sample_pending = '', sample_started_at = NULL, sample_error = '' WHERE id = $1`, [id]);
  await db().query(`DELETE FROM phone_demo_files WHERE demo_id = $1 AND kind LIKE 'sample_%'`, [id]);
  await db().query(`DELETE FROM phone_demo_bookings WHERE demo_id = $1 AND call_id IN (SELECT id FROM phone_demo_calls WHERE demo_id = $1 AND sample <> '')`, [id]);
}

let working = false;

/** One round, every minute: agents set up when something changed, sample calls made, finished calls read. */
export async function phoneDemoTick(now: Date = new Date()): Promise<void> {
  if (working) return;
  working = true;
  try {
    await ensureDefaultDemo();
    if (!(await telnyx.telnyxKey())) return;
    const s = await getCallSettings();
    const model = s.telnyxModel || telnyx.DEFAULT_TELNYX_MODEL;
    await db().query(`UPDATE phone_demos SET setup_error = '' WHERE setup_error LIKE 'Sample call:%'`); // older builds put sample failures here
    for (const d of await listDemos()) {
      if (!d.active) continue;
      if (d.setupSig !== setupSignature(d, model) && !(d.setupError && d.setUpAt && now.getTime() - Date.parse(d.setUpAt) < 30 * 60 * 1000)) {
        await setupDemo(d);
        continue;
      }
      await sampleTick(d, now);
    }
    await readDemoCalls(now);
  } catch (err) {
    console.error('phoneDemo error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
  } finally {
    working = false;
  }
}

/* ---------- what the pages show ---------- */

export async function demoOverview(d: PhoneDemo): Promise<any> {
  const calls = (await db().query(
    `SELECT id, status, from_number, sample, started_at, duration_sec, summary, label, details, emergency, alerted_at, booked, recording IS NOT NULL AS has_recording, transcript
     FROM phone_demo_calls WHERE demo_id = $1 ORDER BY started_at DESC LIMIT 50`, [d.id]
  )).rows;
  const bookings = (await db().query('SELECT * FROM phone_demo_bookings WHERE demo_id = $1 ORDER BY slot_start DESC LIMIT 50', [d.id])).rows;
  const fileRows = (await db().query('SELECT kind, name, mime, length(bytes) AS size, created_at FROM phone_demo_files WHERE demo_id = $1 ORDER BY kind', [d.id])).rows;
  const { hookSecret: _secret, ...open } = d;
  return {
    ...open,
    hoursSentence: hoursSentence(d.days, d.hours, d.timeZone),
    openNow: inWindow(new Date(), d.timeZone, d.days, d.hours),
    nowText: nowSentence(new Date(), d.timeZone),
    publicPath: `/call-demo/${d.token}`,
    calls, bookings,
    files: fileRows.map((f) => ({ ...f, size: Number(f.size) })),
  };
}

export async function publicView(token: string): Promise<any | null> {
  const d = await demoByToken(token);
  if (!d) return null;
  const kinds = (await db().query('SELECT kind FROM phone_demo_files WHERE demo_id = $1', [d.id])).rows.map((r) => String(r.kind));
  return {
    business: d.business, city: d.city, number: d.number, hours: hoursSentence(d.days, d.hours, d.timeZone), timeZone: d.timeZone, zoneName: zoneName(d.timeZone),
    openNow: inWindow(new Date(), d.timeZone, d.days, d.hours),
    samples: SAMPLE_KINDS.filter((k) => kinds.includes(`sample_${k}`)).map((k) => ({ kind: k, title: SAMPLE_TITLES[k], url: `/api/phone-demo/public/${d.token}/${k}.mp3` })),
  };
}

export async function fileOf(demoId: number, kind: string): Promise<{ bytes: Buffer; mime: string; name: string } | null> {
  const r = (await db().query('SELECT bytes, mime, name FROM phone_demo_files WHERE demo_id = $1 AND kind = $2', [demoId, kind])).rows[0];
  return r ? { bytes: Buffer.from(r.bytes), mime: r.mime, name: r.name } : null;
}

export async function recordingOf(callId: number): Promise<{ bytes: Buffer; mime: string } | null> {
  const r = (await db().query('SELECT recording, recording_mime FROM phone_demo_calls WHERE id = $1 AND recording IS NOT NULL', [callId])).rows[0];
  return r ? { bytes: Buffer.from(r.recording), mime: r.recording_mime || 'audio/mpeg' } : null;
}
