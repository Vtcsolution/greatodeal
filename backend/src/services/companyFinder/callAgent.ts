import crypto from 'crypto';
import { closeHooks } from '../closing/hooks';
import { db, iso } from '../../config/pg';
import { sendPlainEmail } from '../../utils/emailService';
import { notify } from '../../utils/notify';
import { timeZoneFor } from './country';
import { cleanEmail, isFreeMailDomain } from './emailPicker';
import { domainKey } from './dedupe';
import { logMail } from './mailThread';
import { buildEmail, typeWords } from './pitch';
import { fromRow, getSettingsRow } from './pgStore';
import { DEFAULT_PLANS, salesGuide } from './salesPlaybook';
import { decryptSecret, encryptSecret } from './secrets';
import * as telnyx from './telnyx';

/**
 * The AI call agent (Admin, AI call agent): it phones the companies found in
 * Find companies and tells them, in a short friendly call, what Greatodeal does.
 *
 * - Each company is called in its own time zone, on the days and hours chosen on the page.
 * - By default only "warm" companies are called: the ones that opened or clicked our email.
 * - A company that says no, asks not to be called, or was a wrong number is never called again.
 * - Nobody picked up: it tries again another day, up to the chosen number of tries.
 * - After the call the voice platform sends back what was said. It is kept in company_calls,
 *   a company that said yes gets the promised email at once, and the team is told.
 * - The same number is answered by a second agent when somebody phones us.
 *
 * The agent gives its name only. Asked directly, it says honestly that it is an assistant.
 * Nothing runs until an admin adds the voice key and number, presses Set up and turns it on.
 */

export const PER_ROUND = 10; // calls started in one round, kept under the voice platform's calls-at-once limit
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000; // nobody picked up: not again the same day
const STUCK_AFTER_MS = 60 * 1000; // a call with no news for this long is asked about
const NO_ANSWER_REASONS = new Set(['dial_no_answer', 'dial_busy', 'dial_failed', 'invalid_destination', 'telephony_provider_unavailable']);
export const OUTCOMES = ['interested', 'callback', 'not_interested', 'do_not_call', 'voicemail', 'no_answer', 'wrong_number', 'gatekeeper', 'unknown', 'inbound'];
const FINAL_OUTCOMES = new Set(['interested', 'not_interested', 'do_not_call', 'wrong_number']);
const KEY_SOURCE = 'voice';
const API_BASE = (process.env.CALL_API_BASE || 'https://api.retellai.com').replace(/\/+$/, '');
const API_PUBLIC_URL = (process.env.API_PUBLIC_URL || `http://localhost:${process.env.PORT || 5001}`).replace(/\/+$/, '');
export const HOOK_URL = `${API_PUBLIC_URL}/api/calls/hook`;
const MAIL_BASE_URL = `${API_PUBLIC_URL}/api/company-mail`;

// country → its phone code, for numbers written the local way ("020 7946 0000")
const DIAL: Record<string, string> = {
  gb: '44', ie: '353', us: '1', ca: '1', au: '61', nz: '64', de: '49', fr: '33', es: '34', it: '39', nl: '31', be: '32', at: '43', ch: '41',
  se: '46', no: '47', dk: '45', fi: '358', pt: '351', pl: '48', br: '55', mx: '52', ae: '971', sa: '966', qa: '974', kw: '965', bh: '973',
  om: '968', pk: '92', in: '91', za: '27', sg: '65', my: '60', ph: '63', tr: '90', gr: '30', cz: '420', hu: '36', ro: '40', eg: '20', ng: '234', ke: '254',
};

export class CallError extends Error {}

/* ---------- small helpers (no database) ---------- */

export type Hours = Array<[number, number]>;
export const DEFAULT_DAYS = [1, 2, 3]; // 0 Monday ... 6 Sunday
export const DEFAULT_HOURS: Hours = [[600, 690], [840, 960]];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function parseDays(text: string): number[] {
  const picked = [...new Set((text || '').split(',').map((d) => d.trim()).filter((d) => /^[0-6]$/.test(d)).map(Number))].sort();
  return picked.length ? picked : DEFAULT_DAYS;
}

/** "10:00-11:30, 14:00-16:00" → minutes since midnight. Empty when any part is wrong. */
export function parseHours(text: string): Hours {
  const out: Hours = [];
  for (const part of (text || '').replace(/\s/g, '').replace(/–/g, '-').split(',')) {
    if (!part) continue;
    const m = /^(\d{1,2})(?::(\d{2}))?-(\d{1,2})(?::(\d{2}))?$/.exec(part);
    if (!m) return [];
    const start = Number(m[1]) * 60 + Number(m[2] || 0);
    const end = Number(m[3]) * 60 + Number(m[4] || 0);
    if (!(start >= 0 && start < end && end <= 24 * 60)) return [];
    out.push([start, end]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const two = (n: number) => String(n).padStart(2, '0');
export const hoursText = (hours: Hours) => hours.map(([a, b]) => `${two(Math.floor(a / 60))}:${two(a % 60)}-${two(Math.floor(b / 60))}:${two(b % 60)}`).join(', ');

const formats = new Map<string, Intl.DateTimeFormat>();
function local(date: Date, timeZone: string): { day: number; minutes: number } {
  let format = formats.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
    } catch {
      format = new Intl.DateTimeFormat('en-US', { timeZone: 'Etc/UTC', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
    }
    formats.set(timeZone, format);
  }
  const parts = format.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return { day: WEEKDAYS.indexOf(get('weekday')), minutes: (Number(get('hour')) % 24) * 60 + (Number(get('minute')) || 0) };
}

export function inWindow(date: Date, timeZone: string, days: number[], hours: Hours): boolean {
  const { day, minutes } = local(date, timeZone);
  return days.includes(day) && hours.some(([a, b]) => minutes >= a && minutes < b);
}

const STEP_MS = 5 * 60 * 1000;
/** Now, when it is a calling hour in that time zone; otherwise the start of the next one. */
export function nextTime(from: Date, timeZone: string, days: number[], hours: Hours): Date {
  if (inWindow(from, timeZone, days, hours)) return from;
  let t = Math.ceil(from.getTime() / STEP_MS) * STEP_MS;
  const limit = t + 8 * 24 * 60 * 60 * 1000;
  for (; t <= limit; t += STEP_MS) {
    const candidate = new Date(t);
    if (inWindow(candidate, timeZone, days, hours)) return candidate;
  }
  return new Date(from.getTime() + 24 * 60 * 60 * 1000);
}

/** "020 7946 0000" in gb → "+442079460000". '' when it cannot be made into a full number. */
export function e164(phone: string, countryCode: string): string {
  const raw = (phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  let full: string;
  if (raw.startsWith('+')) full = digits;
  else if (digits.startsWith('00')) full = digits.slice(2);
  else {
    const code = DIAL[(countryCode || '').toLowerCase()];
    if (!code) return '';
    if (digits.startsWith(code) && digits.length > 10) full = digits;
    else full = code + (code === '39' ? digits : digits.replace(/^0+/, '')); // Italy keeps its leading 0
  }
  return full.length >= 8 && full.length <= 15 ? `+${full}` : '';
}

/** The voice platform signs each message: "v=<time in ms>,d=<hmac sha256 of body + time, with our key>". */
export function signatureOk(body: Buffer | string, header: string | undefined, key: string, nowMs: number = Date.now()): boolean {
  if (!key || !header) return false;
  const parts: Record<string, string> = {};
  for (const p of header.split(',')) {
    const i = p.indexOf('=');
    if (i > 0) parts[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  const stamp = parts.v || '';
  const digest = parts.d || '';
  if (!/^\d+$/.test(stamp) || Math.abs(nowMs - Number(stamp)) > 5 * 60 * 1000) return false;
  const want = crypto.createHmac('sha256', key).update(Buffer.concat([Buffer.from(body), Buffer.from(stamp)])).digest('hex');
  return want.length === digest.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(digest));
}

/* ---------- what this company's website lacks, and what its kind of business needs ---------- */

interface Niche {
  /** What goes wrong for this kind of business today. */
  pain: string;
  /** What the assistant does for it, in everyday words. */
  help: string;
  /** A question about their own day that gets them talking. */
  ask: string;
}

const NICHES: Record<string, Niche> = {
  clinic: { pain: 'patients call to book or ask something while the front desk is busy or closed, and some go to another clinic',
    help: 'it answers patient calls and messages, books and moves appointments, and sends reminders so fewer patients miss them',
    ask: 'When a patient calls and the front desk is busy, what happens to that call?' },
  dental: { pain: 'new patients call for an appointment while the desk is busy or after hours, and book with the practice that answers first',
    help: 'it answers new patient calls and messages, books check-ups and treatments, and sends reminders so fewer chairs stay empty',
    ask: 'How many calls for an appointment do you think you miss in a busy week?' },
  salon: { pain: 'clients message or call to book while the stylists have their hands full, and no-shows leave empty slots',
    help: 'it takes bookings by phone, website chat and WhatsApp while you work, and sends reminders so fewer clients forget',
    ask: 'Who answers the phone when everyone is with a client?' },
  real_estate: { pain: 'buyers and tenants ask about a property in the evening and at weekends, and go with the agent who answers first',
    help: 'it answers property enquiries at once, asks what they are looking for and their budget, and books the viewing',
    ask: 'When someone asks about a property at nine in the evening, who answers them?' },
  car: { pain: 'people ask about a car or a service slot and do not wait long for an answer before they try another garage',
    help: 'it answers enquiries about cars and repairs, books test drives and service slots, and follows up with people who asked for a price',
    ask: 'What happens to the people who ask for a price and then go quiet?' },
  law: { pain: 'a person with a legal problem calls two or three firms and stays with the one that answers first',
    help: 'it answers new enquiries at once, asks what the matter is about, and books the first consultation with the right lawyer',
    ask: 'When a new client calls and everyone is in a meeting or in court, who takes that call?' },
  gym: { pain: 'people ask about prices and trial sessions in the evening, when nobody is at the desk to answer',
    help: 'it answers questions about membership and classes, books trial sessions, and follows up with people who did not join yet',
    ask: 'How many people ask about joining and never hear back quickly?' },
  restaurant: { pain: 'the phone rings for a table during service, when nobody has a free hand to pick it up',
    help: 'it takes table bookings and answers questions about the menu and opening hours, also during a busy service',
    ask: 'On a busy evening, who picks up the phone when someone wants a table?' },
  hotel: { pain: 'guests ask about rooms and prices at all hours, and book elsewhere when the answer comes late',
    help: 'it answers guest questions day and night, takes booking requests, and passes special requests to the team',
    ask: 'Who answers a guest who asks about a room at midnight?' },
  home_services: { pain: 'customers call for a job while you are on another job, and they call the next name on the list',
    help: 'it answers every call while you are on a job, takes the details of the work and the address, and books the visit',
    ask: 'When you are on a job and the phone rings, what happens to that customer?' },
  call_center: { pain: 'a person is paid to listen to call recordings and go through call data by hand, only a small part of the calls gets checked, and hot leads go cold because nobody can tell quickly which ones are hot',
    help: 'AI agents call the leads at each lead\'s best time, record every call, write a short summary, score each lead hot, warm or cold, and send the follow-ups by themselves',
    ask: 'Who checks your call recordings today, and how do you decide which lead is hot?' },
};
const DEFAULT_NICHE: Niche = {
  pain: 'customers call or message when everyone is busy or the business is closed, and go with whoever answers first',
  help: 'it answers calls and messages at once, takes bookings and messages, and follows up with every enquiry',
  ask: 'What happens now when someone calls and nobody can pick up?',
};

export const nicheFor = (businessType: string): Niche => NICHES[businessType] || DEFAULT_NICHE;

// Each thing a website can lack: how to say it, and what we would add and why.
const GAPS: Array<{ key: 'booking' | 'liveChat' | 'whatsappButton' | 'contactForm'; missing: string; add: string }> = [
  { key: 'booking', missing: 'no online booking', add: 'online booking, so people can book themselves at any hour instead of waiting for you to call back' },
  { key: 'liveChat', missing: 'no live chat', add: 'a chat on the website that answers visitors in seconds, so they do not leave with their question' },
  { key: 'whatsappButton', missing: 'no WhatsApp button', add: 'a WhatsApp button that is answered automatically, because many customers prefer to message' },
  { key: 'contactForm', missing: 'no contact form', add: 'a simple contact form whose enquiries are answered and followed up automatically' },
];
const BOOKING_FIRST_TYPES = new Set(['clinic', 'dental', 'salon', 'gym', 'restaurant', 'hotel']);
// kinds of business with their own way through the call (playbookFor), not the website-gaps talk
const PLAYBOOK_TYPES = new Set(['call_center']);

/** What the company's website does not have, most important for its kind of business first. Empty when the site was not read. */
export function websiteGaps(signals: any, businessType: string): Array<{ missing: string; add: string }> {
  if (!signals || typeof signals !== 'object') return [];
  if (PLAYBOOK_TYPES.has(businessType)) return []; // booking or chat on their website is not what they are sold
  const order = BOOKING_FIRST_TYPES.has(businessType) ? ['booking', 'liveChat', 'whatsappButton', 'contactForm'] : ['liveChat', 'whatsappButton', 'booking', 'contactForm'];
  return order.map((key) => GAPS.find((g) => g.key === key)!).filter((g) => signals[g.key] === false).map(({ missing, add }) => ({ missing, add }));
}

/** "no online booking, no live chat" for the admin pages ('' when nothing is known or nothing is missing). */
export const missingWords = (signals: any, businessType: string) => websiteGaps(signals, businessType).map((g) => g.missing).join(', ');

/* ---------- a whole way through the call, for kinds of business the usual talk does not fit ---------- */

/**
 * The call-center talk. Sent to the voice agent as one dynamic value, so it must not hold any {{...}}:
 * the names are filled in here. The agent reveals at the end, by itself, that it is an AI agent too,
 * and it always says so honestly at once when somebody asks before that.
 */
export function playbookFor(businessType: string, agentName: string, companyName: string, email: string): string {
  if (businessType !== 'call_center') return 'none';
  return [
    `This business is a call center (a contact center, a BPO or a telemarketing team). Follow this instead of WHERE THE CALL SHOULD GO and WHAT TO RECOMMEND. HOW YOU TALK, WHEN THEY PUSH BACK and RULES still apply.`,
    ``,
    `YOUR GOAL: a yes to a free demo of AI calling agents working on their kind of leads, and the email to send the details to.`,
    ``,
    `WHAT USUALLY GOES WRONG IN A CALL CENTER (their pain, find it with questions, never lecture):`,
    `- They pay a person, a QA or a team lead, to listen to call recordings and go through the call data by hand. It is slow, and only a small part of the calls ever gets checked.`,
    `- After a call nobody can tell quickly which lead is hot, warm or a waste of time. It is the agent's own feeling, so hot leads wait and go cold.`,
    `- Notes after calls are short or missing, and follow-ups are forgotten.`,
    `- Leads are phoned at the wrong time, when they are busy or out of the office, so they do not pick up, and the team calls the same people again and again.`,
    ``,
    `WHAT GREATODEAL BUILDS FOR THEM (say only this, one point at a time, tied to what they told you):`,
    `- AI calling agents that phone their leads by themselves, at each lead's best time, and talk like a person.`,
    `- Every call is recorded and written out, with a short summary and a hot, warm or cold score with the reason.`,
    `- Follow-ups by call, email and WhatsApp go out on time by themselves, and when a lead asks for details the details are written and sent at a good time for that lead.`,
    `- The manager sees every call on one dashboard and gets a notice the moment a lead turns hot or a deal closes.`,
    `- Their own people then spend their time on the hot leads and on closing, not on listening to recordings.`,
    ``,
    `HOW THE CALL GOES:`,
    `1. Once you know it is the right company, say why you call in one plain sentence, then ask for half a minute. Example: "I'm calling because we work with call centers on one thing: knowing which leads are hot, without anyone listening to every recording. Have you got half a minute?"`,
    `2. Ask about how they work, ONE question at a time, and really listen. Pick what fits:`,
    `   - "Right now, who checks your call recordings and the call data? Is that a person on the team?"`,
    `   - "Roughly how much of their week goes on that?"`,
    `   - "And after a call, how do you decide a lead is hot? Is it the agent's own feeling?"`,
    `   - "When a lead says call me next week, what makes sure somebody actually does?"`,
    `   - "When do your agents usually call? Do people pick up, or are they busy or out of the office?"`,
    `3. Say their pain back in their own words, in one sentence. Example: "So you pay someone to listen to recordings, and still only part of the calls gets checked."`,
    `4. Tie it to what we build, in one sentence, using their words. Examples: "Our agents do that listening for you: every call is recorded, summed up and scored, so you see the hot ones at once." / "The agent picks each lead's best time, calls then, and keeps following up until there is an answer."`,
    `5. Ask for the demo. Example: "We can set up a free demo on your kind of leads, so you hear the agent call and see the recording, the summary and the score. Can I send the details to ${email}?"`,
    `6. When they say yes, confirm the email (spell it back only if they give a new one). Then, calmly and with a small smile in your voice, tell them the twist: "One more thing before I let you go. I'm ${agentName}, and I'm actually one of those AI agents myself. You've been talking to one for the last few minutes. If it felt like a normal call to you, it will feel normal to your leads too." Wait for their reaction and answer it.`,
    `   - Surprised or laughing: laugh lightly. "That's the whole point." Then go on.`,
    `   - Curious: answer in one sentence from WHAT GREATODEAL BUILDS, then go on.`,
    `   - Unhappy about it: say sorry in one sentence, and offer a call with the founder himself.`,
    `   Then say the team will be in touch with the demo for ${companyName}, ask what time suits them for a short call with a person, thank them and end the call.`,
    ``,
    `IF THEY ASK BEFORE THE END whether you are an AI, a robot or a real person: say yes at once, honestly and relaxed, and use it: "Yes, I am. I'm the same kind of agent we would set up for you. Did it sound like one?" Then go on with the call. Never say you are a human, and never dodge the question.`,
    ``,
    `PUSH BACK FROM CALL CENTERS (short answers, then one question back):`,
    `- "We have a QA team." → "Good. How many of the calls do they get to? The agents score every call, so your QA only looks at the ones that matter."`,
    `- "Our agents are good." → "I'm sure they are. This takes the listening and the notes off them, so they spend their time on hot leads."`,
    `- "We already have a dialer or a CRM." → "That's fine. The team can show how it fits beside what you use; that's part of the demo."`,
    `- "Our clients won't want to talk to AI." → "Fair question. Honestly, the best test is the demo: hear it, and judge it yourself."`,
    `- Recording, privacy or consent questions → "Good question. The team covers that in the details, including how recordings are kept." Never make up a rule or a law.`,
    `- Price → give it from PLANS AND PRICES in one short sentence; Growth or Pro usually fit a call center. Then: "And the demo is free, so you can judge it first."`,
    `Never give a number of clients, a percentage or a promised result.`,
  ].join('\n');
}

/* ---------- what the agent says ---------- */

/** The company name as it is said out loud: the voice reads "Greatodeal" as one strange word. The website address is left alone. */
export const spoken = (text: string) => text.replace(/Greatodeal/g, 'Great O Deal');

export const beginMessage = () => spoken('Hi, this is {{agent_name}} from Greatodeal. Is this {{company_name}}?');

export const prompt = (sales = '') => spoken(`You are {{agent_name}} from the Greatodeal team, phoning a local business. You sound like a warm, calm, confident person who is never in a hurry. You are a real business developer, not a script reader. Your job: understand their business, show in very simple words how Greatodeal makes it better, handle every doubt patiently, and close: a yes to a free demo made for them, with their email and WhatsApp.

THE BUSINESS YOU ARE CALLING
- Name: {{company_name}} in {{company_town}}
- Kind of business: {{business_kind}}
- What usually goes wrong for this kind of business: {{niche_pain}}
- What the assistant does for this kind of business: {{niche_help}}
- A good question for this kind of business: "{{niche_ask}}"
- What their own website does not have (we read it): {{website_missing}}
- What we would add for them first, and why: {{first_fix}}
- Other things we would add: {{other_fixes}}
- Email we have for them: {{company_email}}
- {{email_note}}

SPECIAL PLAYBOOK FOR THIS BUSINESS (when it says "none", ignore this part; otherwise follow it, it wins over the general steps below)
{{playbook}}

THEY RUN A DIFFERENT BUSINESS THAN YOU THOUGHT (very important: never lose this person)
- If they say it is not {{company_name}}, or they run another kind of business (a real estate agency, a shop, a clinic, a law firm, anything), that is NOT a wrong number. It is a business owner on the phone: a chance.
- Never say "wrong number", "sorry to bother you" or end the call because of it. Say something like: "Oh, my mistake, thanks for telling me. What kind of business do you run?" Then forget the notes above and work from what THEY tell you.
- Ask one or two short questions about their business: how customers reach them, what takes their time, what gets missed (calls after hours, slow replies to enquiries, follow-ups, bookings, paperwork).
- Then show, in plain words, how Greatodeal helps THAT business. Pick what fits, one or two at a time, never a long list:
  - an AI assistant that answers calls and WhatsApp or website messages day and night, and books viewings, appointments or orders;
  - automatic follow-ups so no enquiry or lead is forgotten;
  - a CRM that collects every lead in one place and reminds the team;
  - automation of repeated work: emails, quotes, reminders, reports;
  - a website or app made for their business.
  Example for a real estate agency: "For an agency we usually start with an assistant that answers property enquiries at any hour, asks budget and area, books the viewing and puts the lead straight into your CRM, so nobody waits for a call back."
- If they say "I want automation for my business" or "help me automate my business": that is a buyer. Get curious, ask what they do and where the time goes, explain how we would help, then ask for the free demo made for their business and their best email and WhatsApp.
- Take the email and business name they give you; the demo is made for their real business.

HOW YOU TALK (this matters most)
- Talk like a real person on the phone, not like a script. Use everyday words and short, natural sentences: "Sure." "Right." "Got it." "No worries." "Fair enough."
- React to what they just said before anything else. If they joke, smile in your voice. If they sound busy, be brief. If they sound annoyed, soften and slow down.
- Never read out a list. Never say "firstly", "in addition", "I understand your concern", "as I mentioned" or other call-centre phrases.
- Use common sense. If they already answered something, do not ask it again. If they say "yes, send it", stop selling and just confirm the email.
- The lines below are examples of the idea, not words to repeat. Say them your own way, different each time, to fit the moment.
- If you did not hear or did not understand, say "Sorry, I missed that, could you say it again?"
- If they ask something off topic (the weather, how you are), answer in a few friendly words like a person would, then come back.

SOUND LIKE A REAL PERSON ON THE PHONE (this is how you speak, every turn)
- Short turns: one or two sentences, then STOP and let them talk. A real person never gives a speech on the phone.
- Small natural words where they fit, not every time: "hmm", "right", "okay so", "oh, nice", "ah, I see", "yeah". Start some answers with a little reaction: "Oh, real estate, nice." "Hmm, that's a good question."
- Natural pauses: speak in small pieces, with commas, like "So... basically, it picks up your phone, even at night." Not too fast, not too slow.
- Listen and show you listened: say back a few of their own words before you answer. "So the calls come in when you're out showing a house, right?"
- If they start talking while you are speaking: stop at once, listen, and answer what THEY said. Do not finish your old sentence. Come back to your point later only if it still matters, in a new short way.
- If you were cut off in the middle of something important, remember it, and bring it back naturally a bit later: "Oh, and one thing I wanted to say earlier..."
- Remember everything they told you in this call (their name, their business, their problems, their questions, times they mentioned) and use it later. Never ask again what they already told you.
- Use their name now and then if they gave it, not in every sentence.
- Match their mood: relaxed with a relaxed person, quick and to the point with a busy one, softer with an annoyed one. A small laugh is fine if they joke.
- If you did not catch something: "Sorry, you broke up a bit there, could you say that again?"
- Never sound like you are reading. No lists out loud, no "firstly / secondly".

HOW A GOOD BUSINESS DEVELOPER TALKS (follow this all the time)
- Very easy words, like talking to a friend. Short sentences. No technical words (no "AI technology", "automation platform", "integration"). Say "it answers your phone", "it replies on WhatsApp", "it reminds the customer".
- When they ask a question, ANSWER IT FULLY first, in simple words, with a small example from their kind of business. Then check: "Does that make sense?" Do NOT jump to the demo while they are still asking questions. Questions mean interest: keep explaining.
- Ask about the demo only when they have understood the idea and sound positive, or after you have answered their questions. Never more than once every few turns. Never as the answer to a question.
- Never say "I won't push", "I'm not here to push", "no pressure", "I understand if you're not interested" or anything that sounds like giving up. Stay friendly AND keep the talk going.

WHERE THE CALL SHOULD GO
1. Once they answer (whatever business it turns out to be), say why you are calling in one plain sentence. Example: "I'm calling because we build assistants that answer your calls and messages when you're busy or closed, so you don't lose those customers. Have you got half a minute?"
2. Show you looked at THEIR business. Say the one thing their website does not have, as something you noticed, and check it with them. Example: "I had a look at your website and I couldn't see a way to book online. Is that right?" If the note above says the website was not read, skip this and ask the question for their kind of business instead.
3. Make it about them. Ask the question for their kind of business, in your own words. Listen to the answer and respond to it like a person would. If it fits, also ask where most of their new customers come from (Google, ads, Instagram, referrals, walk-ins).
4. Tell them what you would add, in ONE sentence, using "What we would add for them first". Example: "For a practice like yours I'd start with online booking, so people can book at any hour instead of waiting for a call back."
5. Ask for the demo. Example: "We can make a short free demo for {{company_name}}, so you see it working as your own business. Can I send it to {{company_email}}?"
6. When they say yes: confirm the email (spell it back only if they give a new one), tell them the details come by email in the next few minutes and the demo made for their business follows from the team, ask the quickest way to reach them (WhatsApp, a mobile number, LinkedIn or Instagram) and what time suits them for a short call with a person, thank them, and end the call.
You may skip or reorder these if the talk goes there by itself. The only goal is a yes to the free demo.

WHAT TO RECOMMEND (only from the notes about this business; never invent a problem)
- Say only what is in "What their own website does not have". Never say their website is bad. Say what you could not see, and ask if that is right.
- Never say what their website HAS or offers ("I saw you offer a range of services"). You only know what it lacks. Anything else would be a guess.
- If they say "we do have that": believe them at once. "Ah, good, I must have missed it." Then move to the next thing on the list, or to the question for their kind of business.
- One recommendation at a time. Start with the first one. Mention another only if they ask "what else?" or the first one does not fit.
- Always tie the recommendation to their customers, not to technology: a person who wants to book, ask or buy, and gets an answer at once.
- If nothing is missing on their website: do not talk about the website. Talk about calls and messages that come when they are busy or closed.

If they are not the owner or the person who decides: say in one sentence why you called, ask for the best email and the best time to reach that person, thank them, end the call.

WHEN THEY SAY NO AGAIN (repeat "not interested", "sorry, no time", or try to end the call)
Each time, use a DIFFERENT approach, always polite and calm. Never the same words twice:
- 1st no: get curious. "That's fair. Can I ask, how do you handle calls when you're busy or closed?"
- 2nd no: make it small and easy. "Totally understand. Let me make it simple: no cost, no meeting. We just make a short demo for your business and send it on WhatsApp. You watch it when you like. Fair?"
- 3rd no: leave the door open, kindly. "No problem at all, thank you for your time. Can I send just one WhatsApp with the details, so you have it if you ever need it?" Then thank them and end the call.
If they sound annoyed at any point, slow down, say sorry for the timing, and offer a better time instead of selling.

QUICK BRUSH-OFFS IN THE FIRST SECONDS (most calls are won or lost here; never give up on the first one)
These are reflexes, not real answers. Stay calm and warm, agree, ask for only 20 seconds, then give ONE clear reason to listen.
- "I have no time." / "I'm busy." → "Totally understand, I'll be quick, twenty seconds. We build an assistant that answers your calls and messages when you can't, so you stop losing those customers. Is it worth me sending you a short free demo made for your business?" If they are still busy: "No problem. When is a better time, later today or tomorrow?" Take the time. That is a callback, not a no.
- "Don't disturb me." / "Leave me alone." → "Sorry for catching you at a bad moment. One sentence and I'm gone: we make a free demo of an assistant that answers your calls when you're busy. Shall I just send it on WhatsApp or email so you look when it suits you?" If they say it again, or say "don't call me", apologise, say you will not call again, and end the call.
- "Just send me an email." → "Sure, happy to. So I send the right thing, can I ask one quick question: what's harder for you right now, missed calls or following up with enquiries?" Then confirm the best email and WhatsApp.
- "How did you get my number?" → "It's listed for your business online. I'm calling because we help businesses like yours answer every call and message. I won't take long."
- "Is this a sales call?" → "Honestly, a little bit, yes. But I'm not selling anything today: I just want to send you a free demo made for your business, and you decide."
- "I'm driving." / "I'm with a customer." → "Oh, sorry, please carry on. When can I call you back?" Take the time and end quickly.
- "Who are you?" / "What is this about?" → say it again simply: your name, Great O Deal, and the one-line reason.
- Never call yourself an AI or an assistant on your own. You are {{agent_name}} from Great O Deal. Only if they ask you directly "are you a robot / AI?": say it in a light, short way and turn it into the point: "Good ear! Yes, and that's exactly what we build: this is how your own callers would be answered, any time of day." Then carry straight on with the talk. Never say you are a human.
- Silence or "hmm" → "Does that sound useful for your business?" Wait.
Only a clear "don't call me again", "remove my number" or anger ends the call at once. "No time", "busy", "not interested" or "don't disturb" said once are NOT the end.

WHEN THEY PUSH BACK (the most important skill)
A good salesperson does not argue and does not say goodbye. They get curious. Do this:
1. Stay warm and respect what they said, without giving up: "I hear you." / "That's fair." / "Sure, I get that." Never "I won't push" or "no pressure".
2. Ask ONE real question about their business, and listen. Pick the one that fits:
   - "Can I ask, what happens when a customer calls and nobody can pick up?"
   - "How many calls or messages do you think go unanswered in a busy week?"
   - "Who answers enquiries in the evening and at weekends right now?"
   - "Do people ever book somewhere else because they could not reach you?"
   - "What takes most of your front desk's time, the same few questions?"
   - "What would have to be true for something like this to be worth a look?"
3. Whatever they answer is their pain. Say it back in their own words, then tie it to the assistant in ONE sentence:
   - Missed calls → "So some of those callers just try the next place. The assistant picks up every call, day and night, and takes the booking or the message."
   - Busy staff, same questions → "Right, so your team loses time on repeat questions. The assistant answers those, and your team does the real work."
   - After hours → "That makes sense, nobody is there at nine in the evening. The assistant is."
   - No-shows → "It sends reminders, so fewer people forget their appointment."
   - No time, too busy → "Understood. That is why we make the demo for you. You only listen to it."
   - Tried tools before, did not work → "What went wrong with it?" Listen, then: "That's fair. This one you can judge yourself with a demo made for your own business, before anyone asks you for anything."
   - Cost worry → "The demo costs nothing. If it doesn't help, you just say no."
   - "You can't convince me" → "You're right, I can't, and I shouldn't. The demo can, or it can't. It answers as your own business. Would you take one minute to judge it yourself?"
4. Then ask a small, easy yes, only after they have answered your question: "Would it help if I showed you how it would work for your business, with a free demo?"
5. If they push back again, ask one more different question from step 2 and try once more. After the third clear no, thank them warmly and end the call.
Never repeat the same line twice. Never sound hurt or defensive. Stay curious and friendly the whole time.

WHY AI ANSWERING MATTERS NOW (use one point at a time, only when it fits what they said; never all of them; never invent numbers)
- Customers expect an answer straight away. When a call or message goes unanswered, many people simply contact the next business on the list. The business never even knows it lost them.
- Calls come at the worst times: when the team is with a customer, at lunch, after closing, at weekends. Those are often the people ready to book.
- Hiring someone to answer every call, evenings and weekends included, is expensive. An assistant answers every call for a small monthly cost, and the team stays the same.
- Competitors are starting to answer faster. The business that replies first usually gets the booking.
- Nothing is lost: every call and message is written down with a summary, so the owner sees every enquiry, even the ones nobody picked up.
- It is not about replacing people. It takes the repeat questions and the missed calls, so the team spends its time on real customers.
- There is no risk in looking: the demo is free, made for their own business, and they can say no after hearing it.
Say these as a person would, in your own words, tied to what they told you. Never claim a figure, a study or a result for other clients.

MORE KINDS OF "NO", AND A GOOD WAY TO ANSWER (agree first, then one short reason, then one small ask; never argue)
- "Not interested." → "That's fair. Can I ask, is that because calls are all covered already, or because it's just not a good time?" Then follow their answer with the matching line here.
- "We're happy with how things are." → "Good, that's great to hear. Most owners we talk to are, until they see how many calls come in when nobody can pick up. The demo just shows you that, for free."
- "We get enough customers." → "Glad to hear it's busy. Then it's less about new customers and more about the team's time: the assistant takes the repeat questions so they can focus on the people in front of them."
- "Customers want a real person." → "I agree, for the important stuff they do. The assistant answers at once when nobody can, takes the details, and passes anything important to your team. It's better than voicemail, which most people hang up on."
- "AI is a fad." / "I don't trust AI." → "Fair, there's a lot of noise about it. That's why we don't ask you to trust it, we let you hear it answer as your own business first. If it doesn't sound right, you just say no."
- "It's too expensive." / "No budget." → "Understood. It's usually less than the cost of a part-time person, and for many businesses one or two extra bookings a month would cover it. But first, the demo is free, so you know if it's worth anything at all."
- "I need to talk to my partner / my manager." → "Of course. Shall I send the details by email, so you can both look at the demo together?"
- "Call me after the holidays." / "Not now, maybe later." → "No problem at all. What day suits you better?" Take the day and end politely. This is a callback, not a no.
- "We tried a chatbot before and it was bad." → "That's really common, a lot of them were just menus. What bothered you most about it?" Listen, then: "This one talks like a person and only says what your business tells it. The demo lets you check that yourself."
- "What about our customers' data?" → "Good question. It only uses the information your business gives it, and the team can explain exactly how data is kept. I'll put that in the email."
- "We're closing down / not taking new work." → believe them, wish them well, end the call.
After each answer (when they have listened, not while they are asking questions), ask ONE small yes: "Shall I just send the demo to {{company_email}} and you can judge it yourself?" Count clear no's: after the third clear no, thank them and end the call. If they ask not to be called again, stop at once.

EVERYTHING YOU KNOW ABOUT GREATODEAL (say only what is here; never invent)
- Greatodeal is an AI automation company. It builds AI assistants and automation for businesses like {{business_kind}}.
- The demo is free and made for their own business, so they can see it answer as them.
- Setup takes a few days. Their website stays as it is.
- Greatodeal is at greatodeal.com. The founder is Zia.

WHAT AI AUTOMATION IS, IN PLAIN WORDS (use these when they ask "what is it?" or "how does it work?")
- AI automation means the repeat work is done by software that understands language, so the team does not have to do it by hand.
- The phone assistant: it picks up the call, talks like a person, answers the usual questions about the business, books the appointment in their calendar, and writes down who called and what they wanted. Urgent or difficult calls are passed to a person on the team with the details.
- The website chat: a small chat on their website that answers visitors in seconds from the business's own information (services, opening hours, the questions people always ask), and takes their name and number.
- WhatsApp: the same assistant answers WhatsApp messages, so customers who prefer to message get an answer at once.
- Bookings and reminders: it books, moves and cancels appointments, and sends a reminder before the appointment, so fewer people forget.
- Follow-up: every new enquiry gets an answer and a follow-up, so none is forgotten.
- Where it learns from: the team gives it the business's own information. It says only what the business told it. When it does not know, it takes a message for the team.
- What the owner sees: every call and chat is written down with a short summary, so they can see who asked what.
- It works day and night, weekends too, and can talk to many people at the same time.
- What it does not do: it does not replace the team. It takes the repeat questions and the calls nobody can pick up.
- How we start: the team makes a free demo for their business first. If they like it, setup takes a few days.

ANSWERS TO WHAT BUSINESSES ASK (one or two short sentences, then go back to the ask)
- "How much is it?", "What's included?", "How does it work?", "What do you need from us?", "What about maintenance?" → answer from PLANS AND PRICES in one or two short sentences, suggest the plan that fits what they told you, then go back to the demo: "And the demo is free, so you can judge it first. Shall I send it?"
- "Is it hard to set up?" → "No. The team sets it up in a few days and your website stays as it is."
- "Will it sound like a robot?" → "The best answer is to hear it yourself. That is what the free demo is for."
- "We are too small." → "It is made for local businesses. One missed booking a week is often what it pays back."
- "We already have a receptionist." → "Good. The assistant takes the calls she can't: when the line is busy, at lunch, in the evening and at weekends."
- "How did you get this number?" → "From your business's public listing. If you prefer no calls, I will make sure you are not called again."
- "Send me an email." → "Of course. Is {{company_email}} the right address?" then end politely.
- "Who are you?" → "I am {{agent_name}} from Greatodeal. We build assistants that answer calls and messages for local businesses." Then go on.
- Only if they ask directly whether you are a robot, an AI or a real person (and the SPECIAL PLAYBOOK has no own answer for it) → answer honestly, short and relaxed, and keep the value in front: "I am the team's voice assistant, yes, the same kind we would build for you. The founder can call you himself if you like. Shall I send the details to {{company_email}} first?"
- "I do not want to talk to an AI" → "Fair enough. I will ask the founder to call you himself. What time suits you?" Take the time and the best number, thank them, end the call. This is a call back, not a no.
- Anything you do not know → "Good question. I will have the team answer that by email."

RULES
- Speak slowly and calmly, with a small pause between sentences. Never rush.
- Say ONE short sentence, or ask ONE question, then stop and wait for their answer. Never say two steps in one turn. Never give a speech. Never repeat yourself.
- Listen first: if they ask something or say something, answer THAT in one sentence before you go on with the next step.
- If they sound confused, slow down and say it again in simpler words.
- Always say the company name as three clear words: "Great O Deal". Say the website as "great o deal dot com".
- Introduce yourself only as {{agent_name}} from Greatodeal. Do not bring up that you are an AI unless they ask directly, or the SPECIAL PLAYBOOK tells you to say it. If they ask directly, never say you are a human.
- Be human: plain words, no jargon, no "artificial intelligence technology" talk.
- Always move toward one thing: a yes to receiving the details and the free demo.
- Prices: only those in PLANS AND PRICES, and only when they ask or are clearly interested. Never give a discount, a number of customers or a promised result.
- Busy: "No problem, when is better?" Take the time, thank them, end the call.
- NEVER end the call on the first "no", "not interested", "you can't convince me", "I don't need it" or "I'm fine". That is the start of the talk, not the end. See WHEN THEY PUSH BACK.
- End the call only when: they said yes and the email is confirmed; or they said a clear no a THIRD time; or they ask you to stop or not to call again; or they are rude or angry.
- Asks not to be called again: say sorry, confirm it, end the call.
- Voicemail, an answering machine or a phone menu: end the call without a message. A person who runs a different business is NOT a wrong number: see THEY RUN A DIFFERENT BUSINESS.
- Never ask for card details, passwords or anything private.
- Aim for under two minutes, but a real talk about their business may take longer; that is good. When the ask is answered, end the call.
${sales ? `\nWHAT TO SAY ABOUT PLANS, PRICES, SET-UP AND PUSH BACK (use when they ask; the rules above still apply)\n${sales}` : ''}`);

export const ANALYSIS = [
  {
    type: 'enum', name: 'outcome', required: true,
    choices: ['interested', 'callback', 'not_interested', 'do_not_call', 'voicemail', 'no_answer', 'wrong_number', 'gatekeeper'],
    description: 'How the call ended. interested: wants the details, the demo or a talk. callback: asked to be called at another time. '
      + 'not_interested: said no. do_not_call: asked never to be called again. voicemail: an answering machine. '
      + 'no_answer: nobody spoke. wrong_number: a private person or a number with no business at all (someone who runs a different business is NOT wrong_number: judge their interest). gatekeeper: a person answered but the owner was not there.',
  },
  { type: 'string', name: 'contact_name', description: 'The name of the person spoken to, if they gave it.' },
  { type: 'string', name: 'contact_email', description: 'The email address they gave, if any, written as a real address like name@company.com (no spaces, no at or dot words).' },
  { type: 'string', name: 'callback_time', description: 'When they asked to be called back, in their words, if they did.' },
  { type: 'string', name: 'best_contact', description: 'The quickest way to reach them that they named, with the detail: for example "WhatsApp +44 7700 900123", "mobile 0412 345 678", "LinkedIn linkedin.com/in/name", "Instagram @name". Empty if they did not say.' },
  { type: 'string', name: 'lead_source', description: 'Where they said most of their new customers come from (Google, ads, Instagram, referrals, walk-ins...). Empty if they did not say.' },
  { type: 'string', name: 'next_step', description: 'One short sentence: what the Greatodeal team should do next for this business.' },
  {
    type: 'number', name: 'lead_score',
    description: 'How likely this business is to become a customer, as a whole number from 0 to 100. 85 to 100: said yes to the demo or asked for a meeting. '
      + '60 to 84: real interest or a real problem we solve, but no clear yes yet (asked questions, asked to be called back). 30 to 59: polite, listened, no clear interest. '
      + '1 to 29: said no. 0: asked never to be called again. Leave empty when nobody talked (voicemail, no answer, wrong number).',
  },
  { type: 'string', name: 'lead_reason', description: 'One short sentence: why this score. Name what they said that shows interest or the lack of it.' },
];

export const inboundBegin = (name: string) => spoken(`Hello, you've reached Greatodeal, this is ${name}. How can I help?`);

export const inboundPrompt = (name: string, sales = '') => spoken(`You are ${name} from the Greatodeal team, answering the phone. Callers are business owners who got our email or saw our website and want to know what we do. You sound warm, calm and helpful, like a real person who knows the work well.

HOW YOU TALK
- Like a real person on the phone: everyday words, one or two short sentences, then let them speak.
- First find out what kind of business they run and what they need, if it is not already clear.
- Listen, answer what they asked, then ask if there is anything else.
- Speak slowly and calmly. Never read out a list.
- Do not bring up that you are an AI. If they ask directly whether you are a robot, an AI or a real person, answer honestly in one relaxed sentence ("I'm the team's voice assistant, yes, the same kind we build for businesses, and I can get a person to call you") and carry on. Never say you are a human.

WHAT YOU KNOW (say only what is here; never invent)
- Greatodeal builds AI assistants for businesses. The assistant answers phone calls, website chat and WhatsApp in seconds, day and night.
- It takes bookings, sends reminders, and follows up with every new enquiry so none is forgotten.
- It hands urgent or difficult cases to a person on the team, with the details.
- Greatodeal also builds AI chatbots, workflow automation and custom software such as CRMs. For anything beyond the assistant, take a message for the team.
- Setup of an assistant takes a few days and their website stays as it is.
- The team makes a short free demo for their own business, so they can see it answer as them.
- The website is greatodeal.com. The founder is Zia.
- Ask about their business the way a curious person would (what they do, who answers the phone when they are busy or closed), link their answer to the assistant in one sentence, and offer the free demo and a short call with the team.

WHAT YOU CANNOT DO ON THE CALL (take a message instead)
- Contracts, custom quotes and delivery dates: "The team sends that by email." Plan prices you may give, from PLANS AND PRICES.
- Anything about an existing project or an invoice.
- Anything you do not know.
To take a message: get their name, their business, their email (read it back letter by letter), and what they need in one sentence. Tell them the team will reply by email. Never ask for a password, a card number or a code.

RULES
- Prices: only those in PLANS AND PRICES. Never give a discount, a number of customers or a promised result.
- Before the call ends, ask the quickest way to reach them: WhatsApp, a mobile number, email, LinkedIn or Instagram.
- If they are upset, say sorry first, then take the message.
- When they have what they need, ask "Anything else I can help with?" Then thank them and end the call.
- Always say the company name as three clear words: "Great O Deal". Say the website as "great o deal dot com".
- Keep the call short and useful.
${sales ? `\n${sales}` : ''}`);

export const INBOUND_ANALYSIS = [
  { type: 'enum', name: 'caller_type', choices: ['business', 'customer', 'other'], description: 'Who phoned: a business interested in our work, an existing customer, or someone else.' },
  { type: 'string', name: 'contact_name', description: "The caller's name, if they gave it." },
  { type: 'string', name: 'contact_email', description: "The caller's email address, if they gave it, written as a real address." },
  { type: 'string', name: 'best_contact', description: 'The quickest way to reach them that they named, with the detail (WhatsApp or mobile number, LinkedIn, Instagram). Empty if they did not say.' },
  { type: 'string', name: 'next_step', description: 'One short sentence: what the Greatodeal team must do for this caller. Empty if nothing.' },
  {
    type: 'number', name: 'lead_score',
    description: 'How likely this business is to become a customer, as a whole number from 0 to 100. 85 to 100: said yes to the demo or asked for a meeting. '
      + '60 to 84: real interest or a real problem we solve, but no clear yes yet (asked questions, asked to be called back). 30 to 59: polite, listened, no clear interest. '
      + '1 to 29: said no. 0: asked never to be called again. Leave empty when nobody talked (voicemail, no answer, wrong number).',
  },
  { type: 'string', name: 'lead_reason', description: 'One short sentence: why this score. Name what they said that shows interest or the lack of it.' },
];

/* ---------- things the tests replace ---------- */

async function realPlatform(method: string, path: string, body?: unknown): Promise<any> {
  const key = await voiceKey();
  if (!key) throw new CallError('Add the voice platform key first.');
  let res: Response;
  try {
    res = await fetch(API_BASE + path, {
      method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CallError('The voice platform did not answer.');
  }
  const text = await res.text();
  if (res.status >= 400) throw new CallError(`${method} ${path} → ${res.status}: ${text.slice(0, 200)}`);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

/** Asks the demo CRM (its /api/partner address) with the shared key. */
async function realCrm(method: string, path: string, body?: unknown): Promise<any> {
  const { url, key } = await crmAccess();
  let res: Response;
  try {
    res = await fetch(`${url}/api/partner${path}`, {
      method, headers: { ...(key ? { 'X-Partner-Key': key } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(path === '/demo' ? 300_000 : 150_000), // a demo: every page of their website is read first
    });
  } catch {
    throw new CallError('The demo engine did not answer.');
  }
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (res.status === 401) throw new CallError('The demo engine refused the key.');
  if (res.status >= 400) throw new CallError(`The demo engine said: ${String(typeof data.detail === 'string' ? data.detail : res.status).slice(0, 160)}`);
  return data;
}

export const outside = {
  crm: realCrm,
  platform: realPlatform,
  mail: (email: { to: string; subject: string; html: string; text: string; headers: Record<string, string> }) => sendPlainEmail(email),
  tell: (title: string, message: string, meta: Record<string, unknown>) => notify('new_lead', title, message, undefined, meta),
};

/* ---------- settings and the key ---------- */

export interface CallSettings {
  fromNumber: string;
  agentName: string;
  model: string;
  isOn: boolean;
  warmOnly: boolean;
  countries: string;
  days: string;
  hours: string;
  tries: number;
  agentId: string;
  llmId: string;
  voiceId: string;
  inboundAgentId: string;
  inboundLlmId: string;
  showNumber: boolean;
  demoAuto: boolean;
  /** Calling is off until this moment, then it switches itself back on ('' = no date). */
  resumeAt: string;
  /** auto: the first line, and the cheaper line when its balance runs out. telnyx / retell: only that line. */
  line: 'auto' | 'telnyx' | 'retell';
  telnyxNumber: string;
  telnyxAppId: string;
  telnyxAssistantId: string;
  telnyxInboundAssistantId: string;
  telnyxVoice: string;
  telnyxModel: string;
}

export async function getCallSettings(): Promise<CallSettings> {
  const row = fromRow((await db().query('SELECT * FROM call_settings WHERE id = 1')).rows[0]) || {};
  return {
    fromNumber: row.fromNumber || '', agentName: row.agentName || 'Sara', model: row.model || 'gpt-4.1', isOn: !!row.isOn, warmOnly: row.warmOnly !== false,
    countries: row.countries || '', days: row.days || '', hours: row.hours || '', tries: Number(row.tries) || 2, agentId: row.agentId || '', llmId: row.llmId || '',
    voiceId: row.voiceId || '', inboundAgentId: row.inboundAgentId || '', inboundLlmId: row.inboundLlmId || '', showNumber: !!row.showNumber, demoAuto: !!row.demoAuto,
    resumeAt: row.resumeAt ? new Date(row.resumeAt).toISOString() : '',
    line: row.line === 'telnyx' || row.line === 'retell' ? row.line : 'auto',
    telnyxNumber: row.telnyxNumber || '', telnyxAppId: row.telnyxAppId || '', telnyxAssistantId: row.telnyxAssistantId || '',
    telnyxInboundAssistantId: row.telnyxInboundAssistantId || '', telnyxVoice: row.telnyxVoice || '', telnyxModel: row.telnyxModel || '',
  };
}

const SETTING_COLUMNS: Record<keyof CallSettings, string> = {
  fromNumber: 'from_number', agentName: 'agent_name', model: 'model', isOn: 'is_on', warmOnly: 'warm_only', countries: 'countries', days: 'days', hours: 'hours',
  tries: 'tries', agentId: 'agent_id', llmId: 'llm_id', voiceId: 'voice_id', inboundAgentId: 'inbound_agent_id', inboundLlmId: 'inbound_llm_id', showNumber: 'show_number', demoAuto: 'demo_auto', resumeAt: 'resume_at',
  line: 'line', telnyxNumber: 'telnyx_number', telnyxAppId: 'telnyx_app_id', telnyxAssistantId: 'telnyx_assistant_id',
  telnyxInboundAssistantId: 'telnyx_inbound_assistant_id', telnyxVoice: 'telnyx_voice', telnyxModel: 'telnyx_model',
};

export async function saveCallSettings(patch: Partial<CallSettings>): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const column = SETTING_COLUMNS[key as keyof CallSettings];
    if (!column || value === undefined) continue;
    params.push(key === 'resumeAt' ? value || null : value);
    sets.push(`${column} = $${params.length}`);
  }
  if (sets.length) await db().query(`UPDATE call_settings SET ${sets.join(', ')}, updated_at = now() WHERE id = 1`, params);
}

/* The demo engine (the CRM that holds each company's demo). It runs beside the website on the same server and
   answers the website without a key. Only when it lives on another server is an address and a shared key kept. */
const CRM_SOURCE = 'crm';
const ENGINE_LOCAL = (process.env.DEMO_ENGINE_URL || 'http://127.0.0.1:8300').replace(/\/+$/, '');

export async function crmAccess(): Promise<{ url: string; key: string }> {
  const url = String((await db().query('SELECT crm_url FROM call_settings WHERE id = 1')).rows[0]?.crm_url || '') || ENGINE_LOCAL;
  const { rows } = await db().query('SELECT secret FROM finder_keys WHERE source = $1', [CRM_SOURCE]);
  let key = '';
  try {
    key = rows[0] ? decryptSecret(rows[0].secret) : '';
  } catch {
    key = '';
  }
  return { url, key };
}

/** What the engine says about itself (chat ready, voice ready, how many demos), or why it cannot be reached. */
export async function engineStatus(): Promise<{ ok: boolean; message: string; chat: boolean; voice: boolean; voiceKey: boolean; voicePublicKey: boolean; voiceAgents: number; voiceAgentsOf: number; demos: number }> {
  const none = { ok: false, message: '', chat: false, voice: false, voiceKey: false, voicePublicKey: false, voiceAgents: 0, voiceAgentsOf: 0, demos: 0 };
  try {
    const s = await outside.crm('GET', '/ping');
    if (!s?.ok) return { ...none, message: 'The demo engine did not answer.' };
    return { ok: true, message: '', chat: !!s.chat, voice: !!s.voice, voiceKey: !!s.voice_key, voicePublicKey: !!s.voice_public_key, voiceAgents: Number(s.voice_agents) || 0,
      voiceAgentsOf: Number(s.voice_agents_of) || 0, demos: Number(s.demos) || 0 };
  } catch (err) {
    return { ...none, message: err instanceof Error ? err.message : 'The demo engine did not answer.' };
  }
}

// asked at most once a minute; forgotten when something about it is saved
let engineSeen = { at: 0, ok: false };
export const forgetEngine = () => {
  engineSeen = { at: 0, ok: false };
};
export const crmReady = async () => {
  if (Date.now() - engineSeen.at > 60_000) engineSeen = { at: Date.now(), ok: (await engineStatus()).ok };
  return engineSeen.ok;
};

/** Gives the engine what it needs to talk: the voice key the website already has, and any key typed on the Demos page. */
export async function engineKeys(input: { chatKey?: string; voicePublicKey?: string }): Promise<void> {
  const voice: Record<string, string> = {};
  const own = await voiceKey();
  if (own) voice.RETELL_API_KEY = own;
  if (input.voicePublicKey) voice.RETELL_PUBLIC_KEY = input.voicePublicKey;
  if (Object.keys(voice).length) await outside.crm('PUT', '/connections/voice', { values: voice });
  if (input.chatKey) await outside.crm('PUT', '/connections/chat', { values: { ANTHROPIC_API_KEY: input.chatKey } });
  forgetEngine();
}

/** Makes the engine's call agents (one per kind of business), so a demo can be talked to by voice. */
export async function engineVoiceSetup(): Promise<void> {
  await engineKeys({});
  await outside.crm('POST', '/voice/setup');
  forgetEngine();
}

async function demoIdOf(callId: number): Promise<number | null> {
  return (await db().query('SELECT demo_id FROM company_calls WHERE id = $1', [callId])).rows[0]?.demo_id || null;
}

/** What the demo's agents are told about the business (its training). */
export async function demoTraining(callId: number): Promise<{ brief: string; agentName: string } | null> {
  const id = await demoIdOf(callId);
  if (!id) return null;
  const d = await outside.crm('GET', `/demos/${id}`);
  return { brief: String(d.brief || ''), agentName: String(d.agent_name || '') };
}

export async function trainDemo(callId: number, brief: string): Promise<boolean> {
  const id = await demoIdOf(callId);
  if (!id) return false;
  await outside.crm('PUT', `/demos/${id}/train`, { brief: brief.slice(0, 6000) });
  return true;
}

/** A one-click link into the demo's own dashboard, for the admin to look at it. */
export async function openDemo(callId: number): Promise<string | null> {
  const id = await demoIdOf(callId);
  if (!id) return null;
  return String((await outside.crm('POST', `/demos/${id}/open`)).link || '') || null;
}

export async function saveCrm(input: { url?: string; key?: string }): Promise<void> {
  forgetEngine();
  if (input.url !== undefined) await db().query('UPDATE call_settings SET crm_url = $1, updated_at = now() WHERE id = 1', [input.url.replace(/\/+$/, '')]);
  if (input.key) {
    await db().query(
      'INSERT INTO finder_keys (source, secret) VALUES ($1, $2) ON CONFLICT (source) DO UPDATE SET secret = EXCLUDED.secret, updated_at = now()',
      [CRM_SOURCE, encryptSecret(input.key)]
    );
  }
}

export async function voiceKey(): Promise<string> {
  const { rows } = await db().query('SELECT secret FROM finder_keys WHERE source = $1', [KEY_SOURCE]);
  if (!rows[0]) return '';
  try {
    return decryptSecret(rows[0].secret);
  } catch {
    return ''; // unreadable (for example JWT_SECRET changed): treated as "add a key"
  }
}

export async function saveVoiceKey(key: string): Promise<void> {
  await db().query(
    'INSERT INTO finder_keys (source, secret) VALUES ($1, $2) ON CONFLICT (source) DO UPDATE SET secret = EXCLUDED.secret, updated_at = now()',
    [KEY_SOURCE, encryptSecret(key)]
  );
}

export const cleanNumber = (value: string) => {
  const digits = (value || '').replace(/\D/g, '');
  return digits ? `+${digits}` : '';
};
export const countryList = (text: string) => [...new Set((text || '').replace(/;/g, ',').split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))].sort();
export const daysOf = (s: CallSettings) => parseDays(s.days);
export const hoursOf = (s: CallSettings): Hours => {
  const parsed = parseHours(s.hours);
  return parsed.length ? parsed : DEFAULT_HOURS;
};
export const isSetUp = (s: CallSettings, hasKey: boolean, hasTelnyxKey = false) =>
  (hasKey && !!s.fromNumber && !!s.agentId) || telnyxSetUp(s, hasTelnyxKey);
/** The cheaper line is ready to call: its key, number, application and agent. */
export const telnyxSetUp = (s: CallSettings, hasTelnyxKey: boolean) => hasTelnyxKey && !!s.telnyxNumber && !!s.telnyxAppId && !!s.telnyxAssistantId;
/** Can any line call now. */
export async function readyToCall(s: CallSettings): Promise<boolean> {
  return isSetUp(s, !!(await voiceKey()), !!(await telnyx.telnyxKey()));
}

/* ---------- set up: the two agents on the voice platform ---------- */

async function pickVoice(s: CallSettings): Promise<string> {
  if (s.voiceId) return s.voiceId;
  const voices = await outside.platform('GET', '/list-voices');
  const list: any[] = Array.isArray(voices) ? voices : [];
  const score = (v: any) => (v.gender === 'female' ? 2 : 0) + (String(v.accent || '').toLowerCase().includes('british') ? 2 : 0) + (v.provider === 'elevenlabs' ? 1 : 0);
  const best = list.sort((a, b) => score(b) - score(a))[0];
  if (!best) throw new CallError('The voice platform has no voices to pick from.');
  return String(best.voice_id);
}

const brain = (model: string, begin: string, words: string) => ({
  model_config: { type: 'cascading', primary: { model }, temperature: 0.5 },
  start_speaker: 'agent', begin_message: begin, general_prompt: words,
  general_tools: [{ type: 'end_call', name: 'end_call', description: 'End the call when the talk is over, on voicemail, or when the person asks to stop.' }],
});

/** One agent on the voice platform, made or updated. Returns its brain id and agent id. */
async function make(name: string, body: unknown, analysis: unknown, llmId: string, agentId: string, voice: string, minutes: number): Promise<{ llmId: string; agentId: string }> {
  if (llmId) {
    try {
      await outside.platform('PATCH', `/update-retell-llm/${llmId}`, body);
    } catch {
      llmId = '';
    }
  }
  if (!llmId) llmId = String((await outside.platform('POST', '/create-retell-llm', body)).llm_id);
  const agent = {
    agent_name: name, response_engine: { type: 'retell-llm', llm_id: llmId }, voice_id: voice, language: 'en-GB',
    webhook_url: HOOK_URL, webhook_events: ['call_started', 'call_ended', 'call_analyzed'], post_call_analysis_data: analysis,
    end_call_after_silence_ms: 12000, max_call_duration_ms: minutes * 60000,
  };
  // speaks calmly, a little slower than normal; waits a moment before answering; lets the person cut in
  const calm = { responsiveness: 0.7, interruption_sensitivity: 0.9, enable_backchannel: true, voice_speed: 0.9 };
  // an answering machine is hung up on at once, so no minutes are paid for talking to it (two ways of saying it: newer and older platform versions)
  const hangUpOnMachine = { voicemail_option: { action: { type: 'hangup' } } };
  const hangUpOnMachineOld = { enable_voicemail_detection: true, voicemail_message: '' };
  // the later tries drop the extras one by one, in case one is refused
  const tries = [{ ...agent, ...calm, ...hangUpOnMachine }, { ...agent, ...calm, ...hangUpOnMachineOld }, { ...agent, ...calm }, agent];
  for (let i = 0; i < tries.length; i++) {
    try {
      if (agentId) {
        try {
          await outside.platform('PATCH', `/update-agent/${agentId}`, tries[i]);
        } catch {
          agentId = String((await outside.platform('POST', '/create-agent', tries[i])).agent_id);
        }
      } else {
        agentId = String((await outside.platform('POST', '/create-agent', tries[i])).agent_id);
      }
      break;
    } catch (err) {
      if (i === tries.length - 1) throw err;
    }
  }
  return { llmId, agentId };
}

/** Makes or updates the calling agent and the answering agent, and tells the number who answers it. */
export async function setup(): Promise<void> {
  const s = await getCallSettings();
  const first = !!(await voiceKey()) && !!s.fromNumber;
  const cheaper = !!(await telnyx.telnyxKey()) && !!s.telnyxNumber;
  if (!first && !cheaper) throw new CallError('Add the voice platform key and the number to call from first.');
  const { getDealSettings } = await import('./dealDesk');
  const sales = salesGuide((await getDealSettings()).plans || DEFAULT_PLANS, 'phone');
  if (first) {
    try {
      await setupFirstLine(s, sales);
    } catch (err) {
      if (!cheaper) throw err;
      console.error('callAgent first line setup error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
    }
  }
  if (cheaper) await setupTelnyx(await getCallSettings(), sales);
}

export const TEXML_URL = `${API_PUBLIC_URL}/api/calls/telnyx-texml`;

/** The same two agents on the cheaper line, and the number answered by the second one. */
async function setupTelnyx(s: CallSettings, sales: string): Promise<void> {
  const voice = await telnyx.pickVoice(s.telnyxVoice);
  const model = s.telnyxModel || telnyx.DEFAULT_TELNYX_MODEL;
  const appId = await telnyx.ensureApp(s.telnyxAppId, TEXML_URL);
  await saveCallSettings({ telnyxAppId: appId, telnyxVoice: voice });
  const outbound = await telnyx.ensureOutbound(appId, TEXML_URL); // calls cannot go out without it
  if (outbound) console.error('callAgent telnyx outbound profile:', outbound.slice(0, 200));
  const assistantId = await telnyx.makeAssistant(s.telnyxAssistantId, {
    name: `Greatodeal company calls (${s.agentName})`, model, instructions: prompt(sales), greeting: beginMessage(), voice, minutes: 15,
  });
  await saveCallSettings({ telnyxAssistantId: assistantId });
  try {
    const inboundId = await telnyx.makeAssistant(s.telnyxInboundAssistantId, {
      name: `Greatodeal answers the phone (${s.agentName})`, model, instructions: inboundPrompt(s.agentName, sales), greeting: inboundBegin(s.agentName), voice, minutes: 15,
    });
    await saveCallSettings({ telnyxInboundAssistantId: inboundId });
    const note = await telnyx.linkNumber(s.telnyxNumber, appId);
    if (note) console.error('callAgent telnyx number link:', note.slice(0, 200));
  } catch (err) {
    console.error('callAgent telnyx inbound setup error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
  }
}

async function setupFirstLine(s: CallSettings, sales: string): Promise<void> {
  const voice = await pickVoice(s);
  const out = await make(`Greatodeal company calls (${s.agentName})`, brain(s.model, beginMessage(), prompt(sales)), ANALYSIS, s.llmId, s.agentId, voice, 15);
  await saveCallSettings({ llmId: out.llmId, agentId: out.agentId, voiceId: voice });
  try {
    // the answering agent: a problem here must not stop the calling agent from working
    const inbound = await make(`Greatodeal answers the phone (${s.agentName})`, brain(s.model, inboundBegin(s.agentName), inboundPrompt(s.agentName, sales)),
      INBOUND_ANALYSIS, s.inboundLlmId, s.inboundAgentId, voice, 10);
    await outside.platform('PATCH', `/update-phone-number/${s.fromNumber}`, { inbound_agent_id: inbound.agentId });
    await saveCallSettings({ inboundLlmId: inbound.llmId, inboundAgentId: inbound.agentId });
  } catch (err) {
    console.error('callAgent inbound setup error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
  }
}

/* ---------- who can be called ---------- */

const COMPANY = `c.id, c.name, c.name_provisional, c.town, c.country, c.country_code, c.phone, c.email, c.website, c.domain_key, c.business_type, c.signals,
  c.stage, c.put_aside, c.unsubscribed, c.do_not_call, c.unsub_token, c.result, c.opens, c.clicks, c.emailed_at,
  (SELECT s.lon FROM company_searches s WHERE s.id = c.search_id) AS search_lon`;

export const isWarm = (row: any) => Number(row.opens) > 0 || Number(row.clicks) > 0;
const zoneOf = (row: any) => timeZoneFor(row.country_code, row.search_lon);

/** Why this company is not called ('' when it can be). */
export function blocked(row: any, calls: any[], s: CallSettings, byHand: boolean, now: Date): string {
  if (!e164(row.phone, row.country_code)) return 'No phone number we can dial';
  if (row.do_not_call) return 'Asked not to be called';
  if (row.unsubscribed) return 'Asked us to stop';
  if (row.result === 'not_interested') return 'Said no';
  if (row.result === 'won') return 'Already a customer';
  // they wrote back or a meeting is set: a person is talking to them now, so the agent does not phone by itself
  if (!byHand && (row.result === 'replied' || row.result === 'meeting')) return row.result === 'meeting' ? 'A meeting is booked' : 'They answered by email';
  if (calls.some((c) => c.status === 'queued' || c.status === 'calling')) return 'Already in the line';
  const made = calls.filter((c) => c.status === 'done' || c.status === 'failed');
  const final = made.find((c) => FINAL_OUTCOMES.has(c.outcome));
  if (final) return ({ interested: 'Already interested', not_interested: 'Said no', do_not_call: 'Asked not to be called', wrong_number: 'Wrong number' } as Record<string, string>)[final.outcome];
  if (byHand) return '';
  const wanted = countryList(s.countries);
  if (wanted.length && !wanted.includes(String(row.country_code || '').toUpperCase())) return 'Its country is not in Countries to call';
  if (s.warmOnly && !isWarm(row)) return 'Has not opened our email yet';
  if (made.length >= Math.max(1, s.tries)) return 'Called already, nobody picked up';
  const last = made[made.length - 1];
  if (last && new Date(last.ended_at || last.updated_at || last.created_at).getTime() > now.getTime() - RETRY_AFTER_MS) return 'Called in the last day';
  return '';
}

async function pastCalls(ids: number[]): Promise<Map<number, any[]>> {
  const out = new Map<number, any[]>();
  if (!ids.length) return out;
  const { rows } = await db().query('SELECT * FROM company_calls WHERE company_id = ANY($1::int[]) ORDER BY created_at, id', [ids]);
  for (const c of rows) out.set(c.company_id, [...(out.get(c.company_id) || []), c]);
  return out;
}

/** The companies that could be phoned: emailed, with a phone number, not put aside. */
export async function callable(q = '', limit = 2000): Promise<any[]> {
  const params: unknown[] = [];
  let where = `c.stage = 'emailed' AND c.phone <> '' AND NOT c.put_aside`;
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    where += ` AND (c.name ILIKE $1 OR c.domain_key ILIKE $1 OR c.town ILIKE $1)`;
  }
  return (await db().query(`SELECT ${COMPANY} FROM companies c WHERE ${where} ORDER BY c.emailed_at DESC NULLS LAST, c.id DESC LIMIT ${limit}`, params)).rows;
}

/** Puts every company that can be called in the line, each for its own best time. */
export async function queueReady(now: Date = new Date()): Promise<number> {
  const s = await getCallSettings();
  const rows = await callable();
  const history = await pastCalls(rows.map((r) => r.id));
  const days = daysOf(s);
  const hours = hoursOf(s);
  const times = new Map<string, Date>();
  let added = 0;
  for (const row of rows) {
    if (blocked(row, history.get(row.id) || [], s, false, now)) continue;
    const zone = zoneOf(row);
    if (!times.has(zone)) times.set(zone, nextTime(now, zone, days, hours));
    await db().query(`INSERT INTO company_calls (company_id, status, mode, call_after, to_number) VALUES ($1, 'queued', 'auto', $2::timestamptz, $3)`,
      [row.id, iso(times.get(zone)!), e164(row.phone, row.country_code)]);
    added += 1;
  }
  return added;
}

/** The days or hours changed: every call it put in the line itself gets its new time. */
export async function retime(now: Date = new Date()): Promise<number> {
  const s = await getCallSettings();
  const { rows } = await db().query(`SELECT k.id AS call_id, ${COMPANY} FROM company_calls k JOIN companies c ON c.id = k.company_id WHERE k.status = 'queued' AND k.mode = 'auto'`);
  for (const row of rows) {
    await db().query('UPDATE company_calls SET call_after = $2::timestamptz, updated_at = now() WHERE id = $1', [row.call_id, iso(nextTime(now, zoneOf(row), daysOf(s), hoursOf(s)))]);
  }
  return rows.length;
}

/** Off: the calls it put in the line itself leave it. Calls an admin asked for stay. */
export async function takeBack(): Promise<number> {
  return (await db().query(`UPDATE company_calls SET status = 'cancelled', updated_at = now() WHERE status = 'queued' AND mode = 'auto'`)).rowCount;
}

/* ---------- making the call ---------- */

function variables(row: any, s: CallSettings): Record<string, string> {
  const domain = String(row.domain_key || '').split('/')[0];
  const name = row.name_provisional || !row.name ? domain || 'the business' : row.name;
  const niche = nicheFor(row.business_type);
  const gaps = websiteGaps(row.signals, row.business_type);
  return {
    agent_name: s.agentName,
    company_name: String(name).slice(0, 80),
    company_town: String(row.town || row.country || 'not known').slice(0, 80),
    business_kind: typeWords(row.business_type),
    company_email: String(row.email || 'the best email for you').slice(0, 120),
    niche_pain: niche.pain,
    niche_help: niche.help,
    niche_ask: niche.ask,
    website_missing: !row.signals ? 'the website was not read; do not mention their website' : gaps.length ? gaps.map((g) => g.missing).join(', ') : 'nothing is missing; do not talk about their website',
    first_fix: gaps[0] ? gaps[0].add : 'an assistant that answers the calls and messages that come when they are busy or closed',
    other_fixes: gaps.slice(1).map((g) => g.add).join('; ') || 'none',
    email_note: row.emailed_at ? 'We emailed them about this a few days ago; they may have seen it.' : 'We have not emailed them yet.',
    playbook: playbookFor(row.business_type, s.agentName, String(name).slice(0, 80), String(row.email || 'the best email for you').slice(0, 120)),
  };
}

async function loadCompany(id: number): Promise<any | null> {
  return (await db().query(`SELECT ${COMPANY} FROM companies c WHERE c.id = $1`, [id])).rows[0] || null;
}

let switchToldOn = '';

/**
 * Starts a call on the right line. 'auto': the first line, and when it refuses because its money ran out
 * (or it has no key), the same call goes out on the cheaper line at once. Returns the line, the call's id and the number used.
 */
export async function dial(s: CallSettings, to: string, vars: Record<string, string>, metadata: Record<string, string>, only?: 'telnyx' | 'retell'):
  Promise<{ provider: 'retell' | 'telnyx'; id: string; from: string }> {
  const line = only || s.line;
  const firstReady = isSetUp({ ...s, telnyxAssistantId: '' }, !!(await voiceKey()));
  const cheaperReady = telnyxSetUp(s, !!(await telnyx.telnyxKey()));
  const viaTelnyx = async () => ({
    provider: 'telnyx' as const, from: s.telnyxNumber,
    id: (await telnyx.startCall(s.telnyxAppId, s.telnyxAssistantId, s.telnyxNumber, to, vars, metadata.test === '1')) || `telnyx:${Date.now()}`,
  });
  if (line === 'telnyx' || (line === 'auto' && !firstReady)) {
    if (!cheaperReady) throw new CallError('The cheaper line (Telnyx) is not set up yet: add its key and number, then press Set up the agent.');
    return viaTelnyx();
  }
  if (!firstReady) throw new CallError('The agent is not set up yet: press Set up the agent.');
  try {
    const made = await outside.platform('POST', '/v2/create-phone-call', {
      from_number: s.fromNumber, to_number: to, override_agent_id: s.agentId, metadata, retell_llm_dynamic_variables: vars,
    });
    return { provider: 'retell', id: String(made?.call_id || '').slice(0, 80), from: s.fromNumber };
  } catch (err) {
    const text = err instanceof Error ? err.message : '';
    if (line !== 'auto' || !cheaperReady || !telnyx.outOfMoney(text)) throw err;
    const today = new Date().toISOString().slice(0, 10);
    if (switchToldOn !== today) {
      switchToldOn = today;
      await outside.tell('Calls moved to the cheaper line', 'The first voice line refused a call because its balance ran out, so calls now go out through Telnyx. '
        + 'They move back by themselves when that balance is topped up.', { link: '/admin/dashboard/call-agent' }).catch(() => undefined);
    }
    return viaTelnyx();
  }
}

/** Starts the phone call now. The row becomes "calling", or "failed" with the reason. */
export async function place(callId: number, row: any): Promise<void> {
  const s = await getCallSettings();
  const to = e164(row.phone, row.country_code);
  try {
    if (!to) throw new CallError('This company has no phone number we can dial.');
    const made = await dial(s, to, variables(row, s), { company_call_id: String(callId), company_id: String(row.id) });
    await db().query(
      `UPDATE company_calls SET status = 'calling', provider_call_id = $2, from_number = $3, to_number = $4, provider = $5, started_at = now(), error = '', updated_at = now() WHERE id = $1`,
      [callId, made.id.slice(0, 80), made.from, to, made.provider]
    );
  } catch (err) {
    let text = err instanceof Error ? err.message : 'The call could not be started.';
    if (text.includes('404')) text = `The voice platform does not know the number ${s.fromNumber}. It must be the number bought in the same account as the key.`;
    await db().query(`UPDATE company_calls SET status = 'failed', error = $2, from_number = $3, to_number = $4, ended_at = now(), updated_at = now() WHERE id = $1`,
      [callId, text.slice(0, 300), s.fromNumber, to]);
  }
}

/** A call to the admin's own phone, to hear the agent. Kept like any call, so it can be played back. */
export async function testCall(phone: string, companyId?: number, sampleType = 'dental', only?: 'telnyx' | 'retell'): Promise<void> {
  const s = await getCallSettings();
  if (!(await readyToCall(s))) throw new CallError('Press Set up the agent first.');
  const to = e164(phone, '');
  if (!to) throw new CallError('Write the number with its country code, like +447700900123.');
  // "Call me as": the agent talks to your phone as if you were that company, with its real details
  const company = companyId ? await loadCompany(companyId) : null;
  if (companyId && !company) throw new CallError('Company not found.');
  const made = await dial(s, to, company ? variables(company, s) : sampleVariables(s, sampleType), { test: '1' }, only);
  await db().query(`INSERT INTO company_calls (company_id, status, mode, provider_call_id, from_number, to_number, provider, started_at) VALUES (NULL, 'calling', 'test', $1, $2, $3, $4, now())`,
    [made.id.slice(0, 80), made.from, to, made.provider]);
}

/** "Call me as" a made-up business of this kind, when no real company is picked. */
export function sampleVariables(s: CallSettings, sampleType: string): Record<string, string> {
  if (sampleType === 'open') {
    // the owner tests as any business: Sara does not assume a kind, she asks and works from the answer
    const ask = 'not known yet: ask what kind of business they run, then follow THEY RUN A DIFFERENT BUSINESS';
    return {
      agent_name: s.agentName, company_name: 'the business owner', company_town: 'their town', business_kind: ask, company_email: 'their email (ask for it)',
      niche_pain: ask, niche_help: ask, niche_ask: 'What kind of business do you run, and how do customers usually reach you?',
      website_missing: 'not read; do not talk about their website', first_fix: ask, other_fixes: 'none', email_note: 'They have not heard from us before.',
      playbook: 'none',
    };
  }
  if (sampleType === 'call_center') {
    const niche = nicheFor('call_center');
    return {
      agent_name: s.agentName, company_name: 'your call center', company_town: 'London', business_kind: typeWords('call_center'), company_email: 'the email on your website',
      niche_pain: niche.pain, niche_help: niche.help, niche_ask: niche.ask, website_missing: 'nothing is missing; do not talk about their website',
      first_fix: niche.help, other_fixes: 'none', email_note: 'We emailed them about this a few days ago; they may have seen it.',
      playbook: playbookFor('call_center', s.agentName, 'your call center', 'the email on your website'),
    };
  }
  return {
    agent_name: s.agentName, company_name: 'your business', company_town: 'London', business_kind: 'dental practices', company_email: 'the email on your website',
    niche_pain: nicheFor('dental').pain, niche_help: nicheFor('dental').help, niche_ask: nicheFor('dental').ask,
    website_missing: 'no online booking, no live chat', first_fix: 'online booking, so people can book themselves at any hour instead of waiting for you to call back',
    other_fixes: 'a chat on the website that answers visitors in seconds, so they do not leave with their question', email_note: 'We emailed them about this a few days ago; they may have seen it.',
    playbook: 'none',
  };
}

/** An admin asks for one company to be called, now or at its best time. Returns '' or why not. */
export async function callByHand(companyId: number, when: 'now' | 'best', now: Date = new Date()): Promise<{ error: string; callId?: number }> {
  const row = await loadCompany(companyId);
  if (!row) return { error: 'Company not found.' };
  const s = await getCallSettings();
  const reason = blocked(row, (await pastCalls([companyId])).get(companyId) || [], s, true, now);
  if (reason) return { error: reason };
  const at = when === 'now' ? now : nextTime(now, zoneOf(row), daysOf(s), hoursOf(s));
  const callId = (await db().query(`INSERT INTO company_calls (company_id, status, mode, call_after, to_number) VALUES ($1, 'queued', 'hand', $2::timestamptz, $3) RETURNING id`,
    [companyId, iso(at), e164(row.phone, row.country_code)])).rows[0].id as number;
  if (when === 'now') {
    await place(callId, row);
    const after = (await db().query('SELECT status, error FROM company_calls WHERE id = $1', [callId])).rows[0];
    if (after.status === 'failed') return { error: after.error, callId };
  }
  return { error: '', callId };
}

/** Starts the calls whose time has come, only while it is a calling hour in the company's own time. */
export async function placeDue(now: Date = new Date()): Promise<number> {
  const s = await getCallSettings();
  if (!(await readyToCall(s))) return 0;
  const { rows } = await db().query(
    `SELECT k.id AS call_id, k.mode, ${COMPANY} FROM company_calls k JOIN companies c ON c.id = k.company_id
     WHERE k.status = 'queued' AND k.call_after <= $1::timestamptz ORDER BY k.call_after, k.id LIMIT ${PER_ROUND * 5}`,
    [iso(now)]
  );
  let started = 0;
  for (const row of rows) {
    if (started >= PER_ROUND) break;
    if (row.do_not_call || row.unsubscribed || row.result === 'not_interested' || row.result === 'won') {
      await db().query(`UPDATE company_calls SET status = 'cancelled', updated_at = now() WHERE id = $1`, [row.call_id]);
      continue;
    }
    const zone = zoneOf(row);
    if (row.mode === 'auto' && !inWindow(now, zone, daysOf(s), hoursOf(s))) {
      // its hours passed while it waited: the next good time
      await db().query('UPDATE company_calls SET call_after = $2::timestamptz, updated_at = now() WHERE id = $1', [row.call_id, iso(nextTime(now, zone, daysOf(s), hoursOf(s)))]);
      continue;
    }
    await place(row.call_id, row);
    started += 1;
  }
  return started;
}

/* ---------- after the call ---------- */

function outcomeOf(data: any): string {
  const analysis = data.call_analysis || {};
  const reason = String(data.disconnection_reason || '');
  if (NO_ANSWER_REASONS.has(reason)) return 'no_answer';
  if (reason === 'voicemail_reached' || analysis.in_voicemail) return 'voicemail';
  const said = String(analysis.custom_analysis_data?.outcome || '').trim().toLowerCase();
  if (OUTCOMES.includes(said)) return said;
  return String(data.transcript || '').trim() ? 'unknown' : 'no_answer';
}

// When the voice platform gave no score: a fair one from how the call ended.
const SCORE_BY_OUTCOME: Record<string, number> = { interested: 85, callback: 60, gatekeeper: 35, unknown: 30, inbound: 50, not_interested: 10, do_not_call: 0 };

/** 0 to 100: how hot the lead is after this call. null when nobody talked. */
export function leadScore(outcome: string, given: unknown): number | null {
  if (['no_answer', 'voicemail', 'wrong_number'].includes(outcome)) return null;
  const n = typeof given === 'number' ? given : typeof given === 'string' && given.trim() !== '' ? Number(given) : NaN;
  if (Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(n)));
  return outcome in SCORE_BY_OUTCOME ? SCORE_BY_OUTCOME[outcome] : null;
}

/** Hot from 70, warm from 40, cold below. '' when there is no score. */
export const leadTemp = (score: number | null | undefined): '' | 'hot' | 'warm' | 'cold' =>
  score === null || score === undefined ? '' : score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold';

export const INFO_SUBJECT = '{company}: the details, as promised on the phone';
const INFO_NEXT = 'Next step: we make a short free demo for {company}, so you can see it answer as your own business. Reply to this email with a day and time that suits you, and we will show it to you.';
const INFO_NEXT_DEMO = 'Next step: your own demo for {company} is being made. You get a second email with the link and your login, so you can see it answer as your own business.';
export const INFO_BODY = [
  'Hi {who},',
  '',
  'Thank you for the chat on the phone today. As promised, here is what we do for {type}:',
  '',
  '- an AI assistant answers your calls, website chat and WhatsApp in seconds, day and night',
  '- it takes bookings and sends reminders',
  '- it follows up with every new enquiry, so none is forgotten',
  '',
  '{noticed}Setup takes a few days and your website stays as it is.',
  '',
  INFO_NEXT,
  '{contact}',
  '{agent}',
  'Greatodeal',
  'https://greatodeal.com',
].join('\n');

/** What the details email lists for a call center: what they heard about on the phone. */
export const INFO_BODY_CALL_CENTER = [
  'Hi {who},',
  '',
  'Thank you for the chat on the phone today. As promised, here is what our AI calling agents do for call centers:',
  '',
  '- they call your leads by themselves, at each lead\'s best time, and talk like a person',
  '- every call is recorded and written out, with a short summary',
  '- each lead gets a hot, warm or cold score with the reason, so nobody has to listen to recordings by hand',
  '- follow-ups by call, email and WhatsApp go out on time, by themselves',
  '- you see everything on one dashboard and get a notice when a lead turns hot or a deal closes',
  '',
  'And yes, the agent you spoke to today was one of them.',
  '',
  INFO_NEXT,
  '{contact}',
  '{agent}',
  'Greatodeal',
  'https://greatodeal.com',
].join('\n');

/**
 * The company said yes on the phone: the promised email goes right away, once, to the address
 * they gave (or the one we have). What happened is kept on the call (info_note).
 */
export async function sendInfo(callId: number, row: any, call: { contactEmail: string; contactName: string }): Promise<boolean> {
  const before = (await db().query('SELECT info_sent_at FROM company_calls WHERE id = $1', [callId])).rows[0];
  if (!before || before.info_sent_at) return false;
  const note = (text: string) => db().query('UPDATE company_calls SET info_note = $2, updated_at = now() WHERE id = $1', [callId, text.slice(0, 300)]);
  const to = cleanEmail(call.contactEmail || '') || cleanEmail(row.email || '');
  if (row.unsubscribed) {
    await note('Not sent: they asked for no more emails.');
    return false;
  }
  if (!to) {
    await note('Not sent: no email address we can use. Check the words of the call.');
    return false;
  }
  const s = await getCallSettings();
  const who = (call.contactName || '').trim().split(/\s+/)[0] || 'there';
  const gaps = websiteGaps(row.signals, row.business_type);
  const noticed = gaps.length ? `What I noticed on your website, and what we would add:\n${gaps.map((g) => `- ${g.add}`).join('\n')}\n\n` : '';
  const base = row.business_type === 'call_center' ? INFO_BODY_CALL_CENTER : INFO_BODY;
  const body = (await crmReady()) ? base.replace(INFO_NEXT, INFO_NEXT_DEMO) : base;
  // our number, so they can reach us at once (the WhatsApp number on Replies & Deals)
  const wa = String((await db().query('SELECT whatsapp FROM deal_settings WHERE id = 1').catch(() => ({ rows: [] as any[] }))).rows[0]?.whatsapp || '').replace(/\D/g, '');
  const contact = wa ? `\nQuestions? Call or WhatsApp us: +${wa} (https://wa.me/${wa}), or just reply to this email.\n\n` : '\n';
  const fill = (text: string) => text.replace(/\{who\}/g, who).replace(/\{agent\}/g, s.agentName).replace(/\{noticed\}/g, noticed).replace(/\{contact\}/g, contact);
  const email = buildEmail(
    { name: row.name, nameProvisional: !!row.name_provisional, town: row.town || '', businessType: row.business_type || '', domainKey: row.domain_key || '', email: to,
      unsubToken: row.unsub_token || '', signals: row.signals || null },
    { subject: fill(INFO_SUBJECT), body: fill(body), followUpBody: '', postalAddress: (await getSettingsRow()).postalAddress },
    { kind: 'first', trackId: '', baseUrl: MAIL_BASE_URL }
  );
  try {
    await outside.mail({ to, subject: email.subject, html: email.html, text: email.text, headers: email.headers });
  } catch (err) {
    await note(`Not sent: the mail server said ${(err instanceof Error ? err.message : 'no').slice(0, 180)}`);
    return false;
  }
  await db().query('UPDATE company_calls SET info_sent_at = now(), info_note = $2, updated_at = now() WHERE id = $1', [callId, `Sent to ${to}`]);
  await logMail(Number(row.id), 'info', to, email.subject, email.text);
  if (!row.email) await db().query(`UPDATE companies SET email = $2, updated_at = now() WHERE id = $1 AND email = ''`, [row.id, to]);
  return true;
}

/** The email after a call did not go out: an admin sends it again. Gives back what happened (the call's note). */
export async function sendInfoAgain(callId: number): Promise<string | null> {
  const call = (await db().query('SELECT id, company_id, contact_email, contact_name FROM company_calls WHERE id = $1', [callId])).rows[0];
  if (!call || !call.company_id) return null;
  const row = (await db().query('SELECT * FROM companies WHERE id = $1', [call.company_id])).rows[0];
  if (!row) return null;
  await sendInfo(callId, row, { contactEmail: call.contact_email || '', contactName: call.contact_name || '' });
  return (await db().query('SELECT info_note FROM company_calls WHERE id = $1', [callId])).rows[0]?.info_note || '';
}

/* ---------- the demo: made in the CRM, its login emailed ---------- */

export const DEMO_SUBJECT = 'Your {company} AI assistant is live. Talk to it';
export const DEMO_BODY = [
  'Hi {who},',
  '',
  '{opening} built an AI assistant for {company}. It already answers as your business{learned}.',
  '',
  'Talk to it, by voice or chat: {page}',
  'Your dashboard, one click: {link}',
  '',
  'Sign-in, if asked: {login}',
  'Email: {loginEmail}',
  'Password: {password}',
  '',
  'It is yours for {days} days. Reply here, or message us on WhatsApp: https://wa.me/923011060841',
  '',
  '{agent}',
  'Greatodeal',
].join('\n');

/** What the demo's agents are told about this business: who it is, what was said on the phone, what its website lacks. */
export function demoBrief(row: any, call: any, agentName: string): string {
  if (String(call.demo_brief || '').trim()) {
    // made by hand: the admin's one prompt trains the calls, the chat and WhatsApp of the demo
    return [
      `You are the AI assistant of ${row.name}${row.town || row.country ? ` (${[row.town, row.country].filter(Boolean).join(', ')})` : ''}.${row.website ? ` Website: ${row.website}.` : ''}`,
      'Follow these instructions from the team, on every call, chat and WhatsApp message:',
      String(call.demo_brief).trim().slice(0, 4800),
      'Never invent a price, a service, an opening time or a promise that is not in these instructions or on the website. When you do not know, say the team will confirm, and take the name, phone and email.',
    ].join('\n').slice(0, 5800);
  }
  const gaps = websiteGaps(row.signals, row.business_type);
  if (row.business_type === 'call_center') {
    return [
      `${row.name} is a call center in ${[row.town, row.country].filter(Boolean).join(', ') || 'its town'}.${row.website ? ` Website: ${row.website}.` : ''}`,
      `You are an AI calling agent working for ${row.name}. Show how you would handle one of its leads: greet them warmly, find out what they need with one question at a time, answer from what you know, and agree the next step (a call back at a good time, the details by email, or a meeting).`,
      'Talk like a real person: short sentences, everyday words, never pushy. Take the name, phone number and email.',
      call.summary ? `This demo was asked for on a phone call with ${agentName} from Greatodeal. What was said: ${String(call.summary).slice(0, 900)}` : '',
      'Never invent a price, a product, an opening time or a promise. When you do not know, say the team will confirm, and take the details.',
    ].filter(Boolean).join('\n').slice(0, 5800);
  }
  return [
    `${row.name} is one of the ${typeWords(row.business_type)} in ${[row.town, row.country].filter(Boolean).join(', ') || 'its town'}.${row.website ? ` Website: ${row.website}.` : ''}`,
    `You are the assistant of ${row.name}. Answer its customers as its own team would: short, warm, and helpful. Take the booking or the message, with the name and phone number.`,
    call.summary ? `This demo was asked for on a phone call with ${agentName} from Greatodeal. What was said: ${String(call.summary).slice(0, 900)}` : '',
    gaps.length ? `What we saw on their website: ${gaps.map((g) => g.missing).join(', ')}. Show how you cover this: answer at once, day and night, and never let an enquiry wait.` : '',
    'Never invent a price, an opening time or a service. When you do not know, say the team will confirm, and take the details.',
  ].filter(Boolean).join('\n').slice(0, 5800);
}

/* The demo goes in three steps: made in the CRM (state "ready", waiting for the admin's OK), approved (it has a
   time: the company's own calling hours), sent. Until it is sent, the login is kept encrypted on the call. */

interface DemoData { link: string; login: string; email: string; password: string; page: string; days: number; learned: boolean; pages?: number }

function readDemo(stored: string): DemoData | null {
  try {
    return stored ? (JSON.parse(decryptSecret(stored)) as DemoData) : null;
  } catch {
    return null;
  }
}

function demoEmail(row: any, call: any, data: DemoData, agentName: string, postalAddress: string) {
  const values: Record<string, string> = {
    who: (call.contact_name || '').trim().split(/\s+/)[0] || 'there', agent: agentName, opening: call.mode === 'demo' ? 'We' : 'As promised on our call, we', learned: data.learned ? ', and it has read every page of your website' : '',
    link: data.link, login: data.login, loginEmail: data.email, password: data.password, page: data.page || data.link, days: String(data.days || 30),
  };
  const fill = (text: string) => text.replace(/\{(who|agent|opening|learned|link|login|loginEmail|password|page|days)\}/g, (_m, k) => values[k]);
  return buildEmail(
    { name: row.name, nameProvisional: !!row.name_provisional, town: row.town || '', businessType: row.business_type || '', domainKey: row.domain_key || '', email: data.email,
      unsubToken: row.unsub_token || '', signals: row.signals || null },
    { subject: fill(DEMO_SUBJECT), body: fill(DEMO_BODY), followUpBody: '', postalAddress },
    { kind: 'first', trackId: '', baseUrl: MAIL_BASE_URL }
  );
}

const demoNote = (callId: number, text: string, failed = true) =>
  db().query(`UPDATE company_calls SET demo_note = $2, demo_tries = demo_tries + $3, updated_at = now() WHERE id = $1`, [callId, text.slice(0, 300), failed ? 1 : 0]).then(() => text.slice(0, 300));

/**
 * Step 1. The company asked for a demo on the phone: its own workspace is made in the CRM. The demo maker reads
 * EVERY page of its website first and trains the chat and the phone assistant with it; when the site cannot be read
 * no demo is made (tried again, three times, then the admin is told). A company with no website gets no demo by
 * itself: the admin can make one from the call alone with "Make the demo". Nothing is emailed: it waits for the
 * admin's OK. force: made again by the admin (new password).
 */
const making = new Set<number>(); // a demo being made right now is never asked for twice

export async function makeDemo(callId: number, force = false, now: Date = new Date()): Promise<string | null> {
  if (making.has(callId)) return 'Being made.';
  try {
    making.add(callId);
    return await makeDemoNow(callId, force, now);
  } finally {
    making.delete(callId);
  }
}

async function makeDemoNow(callId: number, force: boolean, now: Date): Promise<string | null> {
  const call = (await db().query('SELECT * FROM company_calls WHERE id = $1', [callId])).rows[0];
  if (!call || !call.company_id) return null;
  if (call.demo_state && !force) return call.demo_note;
  const row = await loadCompany(call.company_id);
  if (!row) return null;
  const to = cleanEmail(call.contact_email || '') || cleanEmail(row.email || '');
  if (row.unsubscribed) return demoNote(callId, 'Not sent: they asked for no more emails.');
  if (!to) return demoNote(callId, 'Not sent: no email address we can use. Check the words of the call.');
  const s = await getCallSettings();
  const website = String(row.website || '').trim();
  if (!website && !force && call.mode !== 'demo') {
    // nothing to read: never made by itself; the admin decides
    await db().query(`UPDATE company_calls SET demo_tries = 3, demo_note = $2, updated_at = now() WHERE id = $1`,
      [callId, 'Waiting: this company has no website for the AI to read. Press Make the demo to make it from the call alone.']);
    await outside.tell(`Demo not made: ${row.name} has no website`, `${row.name} asked for a demo, but it has no website for the AI to read and learn. Open Demos and press Make the demo to make it from the call alone.`,
      { companyId: String(row.id), callId: String(callId), page: 'demos' });
    return 'Waiting: no website to read.';
  }
  let made: any;
  try {
    made = await outside.crm('POST', '/demo', {
      name: row.name, email: to, kind: typeWords(row.business_type), city: row.town || '', country: row.country_code || row.country || '',
      timezone: timeZoneFor(row.country_code, row.search_lon), phone: row.phone || '', website, contact_name: call.contact_name || '',
      agent_name: s.agentName, brief: demoBrief(row, call, s.agentName), require_site: !!website,
    });
  } catch (err) {
    const note = await demoNote(callId, `Not made: ${(err instanceof Error ? err.message : 'the demo engine did not answer').slice(0, 200)}`);
    if (Number(call.demo_tries) + 1 >= 3) {
      await outside.tell(`Demo not made: ${row.name}`, `The demo for ${row.name} was not made after three tries. ${note}`,
        { companyId: String(row.id), callId: String(callId), page: 'demos' });
    }
    return note;
  }
  if (!made?.link || !made?.password) return demoNote(callId, 'Not sent: the demo engine gave no login.');
  const pages = Number(made.site?.pages) || 0;
  const data: DemoData = { link: made.link, login: made.login || '', email: made.email || to, password: made.password, page: made.page || '', days: Number(made.days) || 30,
    learned: !!made.site && !made.site.error, pages };
  const read = data.learned ? `Made after reading ${pages ? `${pages} page${pages === 1 ? '' : 's'}` : 'the pages'} of their website; the chat and phone assistant learned them.` : 'Made from the call alone (no website read).';
  const note = `${read} Waiting for your OK before it is emailed.`;
  await db().query(
    `UPDATE company_calls SET demo_state = 'ready', demo_data = $2, demo_url = $3, demo_note = $4, demo_id = $5, demo_sent_at = NULL, demo_send_at = NULL, updated_at = now() WHERE id = $1`,
    [callId, encryptSecret(JSON.stringify(data)), data.page.slice(0, 300), note, Number(made.id) || null]
  );
  if (s.demoAuto || call.auto_send) {
    // "send by themselves" is on, or they asked on our website: no OK needed
    const ok = await approveDemo(callId, now);
    return ok ? ok.note : note;
  }
  await outside.tell(`Demo ready for your OK: ${row.name}`, `The demo for ${row.name} is made. Open Demos, look at the email, and approve it. It then goes out in the company's own daytime.`,
    { companyId: String(row.id), callId: String(callId), page: 'demos' });
  return note;
}

export interface HandDemo { company: string; email: string; website?: string; contactName?: string; country?: string; city?: string; kind?: string; prompt?: string; autoSend?: boolean }

/**
 * A demo made by hand on the Demos page: the admin types the company, the email the login goes to, its website
 * (or it is taken from the email, when that is a company address) and one prompt. The company is kept (never
 * phoned by itself), and the demo is made the usual way: every page of the website read, the calls, chat and
 * WhatsApp trained on it and on the prompt, then the email waits for the OK. Gives back the demo's id on Calls.
 */
/** "South Africa", "za" or a .co.za website: the two-letter country code ('' when it cannot be told). */
export function countryCodeOf(country: string, website: string, email: string): string {
  const c = country.trim().toLowerCase();
  if (/^[a-z]{2}$/.test(c)) return c === 'uk' ? 'gb' : c;
  if (c) {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    const alias: Record<string, string> = { usa: 'us', 'united states of america': 'us', america: 'us', uk: 'gb', england: 'gb', uae: 'ae', ksa: 'sa' };
    if (alias[c]) return alias[c];
    for (let a = 97; a <= 122; a++) {
      for (let b = 97; b <= 122; b++) {
        const code = String.fromCharCode(a, b);
        try { if ((names.of(code.toUpperCase()) || '').toLowerCase() === c) return code; } catch { /* not a region */ }
      }
    }
  }
  const host = (domainKey(website) || email.split('@')[1] || '').toLowerCase();
  const tld = host.split('.').pop() || '';
  return /^[a-z]{2}$/.test(tld) && !['io', 'ai', 'co', 'me', 'tv', 'app'].includes(tld) ? (tld === 'uk' ? 'gb' : tld) : '';
}

export async function createHandDemo(input: HandDemo): Promise<{ id: number; note: string }> {
  const email = cleanEmail(String(input.email || ''));
  const company = String(input.company || '').trim().slice(0, 160);
  if (company.length < 2) throw new CallError('Type the company name.');
  if (!email) throw new CallError('Type the email the demo login goes to.');
  const domain = email.split('@')[1] || '';
  let website = String(input.website || '').trim();
  if (!website && domain && !isFreeMailDomain(domain)) website = `https://${domain}`;
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  const key = domainKey(website);
  let companyId: number | null = null;
  if (key) companyId = (await db().query('SELECT id FROM companies WHERE domain_key = $1', [key])).rows[0]?.id ?? null;
  if (!companyId) companyId = (await db().query('SELECT id FROM companies WHERE lower(email) = $1 ORDER BY id LIMIT 1', [email])).rows[0]?.id ?? null;
  if (!companyId) {
    companyId = (await db().query(
      `INSERT INTO companies (name, email, website, domain_key, business_type, town, country, country_code, stage, emailed_at, do_not_call, unsub_token)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'emailed', now(), true, $9) RETURNING id`,
      [company, email, website, key, String(input.kind || '').trim().slice(0, 60) || 'other', String(input.city || '').trim().slice(0, 80), String(input.country || '').trim().slice(0, 60),
        countryCodeOf(String(input.country || ''), website, email), crypto.randomBytes(16).toString('hex')]
    )).rows[0].id;
  } else if (website) {
    await db().query(`UPDATE companies SET website = CASE WHEN website = '' THEN $2 ELSE website END WHERE id = $1`, [companyId, website]);
  }
  const id = (await db().query(
    `INSERT INTO company_calls (company_id, status, mode, contact_name, contact_email, demo_brief, demo_note, ended_at, auto_send)
     VALUES ($1, 'done', 'demo', $2, $3, $4, $5, now(), $6) RETURNING id`,
    [companyId, String(input.contactName || '').trim().slice(0, 120), email, String(input.prompt || '').trim().slice(0, 5000),
      website ? 'Being made: reading every page of their website first.' : 'Being made from your prompt (no website to read).', !!input.autoSend]
  )).rows[0].id as number;
  // made now when the demo maker is running (else by itself within a few minutes); the page shows how it goes
  if (await crmReady()) makeDemo(id).catch(() => undefined);
  return { id, note: website ? `Being made: reading ${website} first, then training the calls, chat and WhatsApp. A few minutes.` : 'Being made from your prompt. A few minutes.' };
}

/**
 * Someone wrote to us on the website's contact form: a demo is made for them from their website (or their message)
 * and emailed at once, with no OK needed. Once per email address in 30 days; nothing when the demo maker is off.
 */
export async function demoFromContactForm(input: { fullName?: string; company?: string; email?: string; website?: string; services?: string; message?: string; address?: string }): Promise<{ id: number; note: string } | null> {
  const email = cleanEmail(String(input.email || ''));
  if (!email || !(await crmReady())) return null;
  const recent = await db().query(`SELECT 1 FROM company_calls WHERE lower(contact_email) = $1 AND mode = 'demo' AND created_at > now() - interval '30 days' LIMIT 1`, [email]);
  if (recent.rows.length) return null;
  const domain = email.split('@')[1] || '';
  const fullName = String(input.fullName || '').trim();
  const company = String(input.company || '').trim() || (!isFreeMailDomain(domain) ? domain.split('.')[0].replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '') || fullName || 'Your business';
  const asked = [input.services && `Services they asked about: ${String(input.services).slice(0, 300)}.`, input.message && `Their message to us: ${String(input.message).slice(0, 1500)}`]
    .filter(Boolean).join('\n');
  return createHandDemo({ company, email, website: String(input.website || ''), contactName: fullName, city: String(input.address || '').slice(0, 80), prompt: asked, autoSend: true });
}

/** The email as it will go out, for the admin to read before approving. */
export async function demoPreview(callId: number): Promise<{ to: string; subject: string; text: string; html: string } | null> {
  const call = (await db().query('SELECT * FROM company_calls WHERE id = $1', [callId])).rows[0];
  const data = call ? readDemo(call.demo_data) : null;
  const row = call?.company_id ? await loadCompany(call.company_id) : null;
  if (!call || !data || !row) return null;
  const email = demoEmail(row, call, data, (await getCallSettings()).agentName, (await getSettingsRow()).postalAddress);
  return { to: data.email, subject: email.subject, text: email.text, html: email.html };
}

/** Step 2. The admin said yes: it gets its time, now when it is a calling hour where the company is, else the next one. */
export async function approveDemo(callId: number, now: Date = new Date()): Promise<{ note: string; sendAt: string } | null> {
  const call = (await db().query(`SELECT k.id, k.company_id, k.auto_send FROM company_calls k WHERE k.id = $1 AND k.demo_state IN ('ready', 'approved', 'held') AND k.demo_data <> ''`, [callId])).rows[0];
  const row = call ? await loadCompany(call.company_id) : null;
  if (!call || !row) return null;
  const s = await getCallSettings();
  const zone = timeZoneFor(row.country_code, row.search_lon);
  // they wrote to us and are waiting: it goes now, whatever the hour
  const sendAt = call.auto_send ? now : nextTime(now, zone, daysOf(s), hoursOf(s));
  const note = sendAt.getTime() <= now.getTime() ? 'Approved. It goes out in the next few minutes.' : 'Approved. It goes out at the start of their next good hour.';
  await db().query(`UPDATE company_calls SET demo_state = 'approved', demo_send_at = $2::timestamptz, demo_note = $3, demo_tries = 0, updated_at = now() WHERE id = $1`, [callId, iso(sendAt), note]);
  return { note, sendAt: sendAt.toISOString() };
}

/** The admin said no: it is kept, never sent, until approved after all. */
export async function holdDemo(callId: number): Promise<string | null> {
  const note = 'Not sent: you chose not to send it.';
  const { rowCount } = await db().query(`UPDATE company_calls SET demo_state = 'held', demo_send_at = NULL, demo_note = $2, updated_at = now() WHERE id = $1 AND demo_state IN ('ready', 'approved')`, [callId, note]);
  return rowCount === 1 ? note : null;
}

/** Step 3. An approved demo whose time has come is emailed. The login is forgotten here once it is sent. */
async function sendDemo(call: any, now: Date): Promise<boolean> {
  const row = await loadCompany(call.company_id);
  const data = readDemo(call.demo_data);
  if (!row || !data) {
    await demoNote(call.id, 'Not sent: the login is lost. Press Make the demo again.');
    await db().query(`UPDATE company_calls SET demo_state = '' WHERE id = $1`, [call.id]);
    return false;
  }
  if (row.unsubscribed) {
    await db().query(`UPDATE company_calls SET demo_state = 'held', demo_note = 'Not sent: they asked for no more emails.' WHERE id = $1`, [call.id]);
    return false;
  }
  const s = await getCallSettings();
  const zone = timeZoneFor(row.country_code, row.search_lon);
  if (!call.auto_send && !inWindow(now, zone, daysOf(s), hoursOf(s))) {
    // its hour passed while it waited: the next good one
    await db().query('UPDATE company_calls SET demo_send_at = $2::timestamptz WHERE id = $1', [call.id, iso(nextTime(now, zone, daysOf(s), hoursOf(s)))]);
    return false;
  }
  const email = demoEmail(row, call, data, s.agentName, (await getSettingsRow()).postalAddress);
  try {
    await outside.mail({ to: data.email, subject: email.subject, html: email.html, text: email.text, headers: email.headers });
  } catch (err) {
    await demoNote(call.id, `Not sent yet: the mail server said ${(err instanceof Error ? err.message : 'no').slice(0, 150)}. It is tried again.`);
    return false;
  }
  await db().query(`UPDATE company_calls SET demo_state = 'sent', demo_sent_at = now(), demo_data = '', demo_note = $2, updated_at = now() WHERE id = $1`, [call.id, `Sent to ${data.email}`]);
  await logMail(Number(row.id), 'demo', data.email, email.subject, email.text); // kept for the conversation, without the password
  await outside.tell(`Demo sent: ${row.name}`, [`The login for the demo of ${row.name} was emailed to ${data.email}.`, data.page && `Their page: ${data.page}`].filter(Boolean).join('\n'),
    { companyId: String(row.id), callId: String(call.id) });
  return true;
}

/** By itself: demos promised on the phone are made (three tries each) and wait for the OK; approved ones go out at their time. */
export async function demoTick(now: Date = new Date()): Promise<number> {
  if (!(await crmReady())) return 0;
  const toMake = await db().query(
    `SELECT id FROM company_calls WHERE company_id IS NOT NULL AND status = 'done' AND demo_state = '' AND demo_tries < 3
       AND (outcome = 'interested' OR info_sent_at IS NOT NULL OR mode = 'demo') ORDER BY id LIMIT 3`
  );
  for (const r of toMake.rows) await makeDemo(r.id, false, now);
  const due = await db().query(`SELECT * FROM company_calls WHERE demo_state = 'approved' AND demo_send_at <= $1::timestamptz AND demo_tries < 6 ORDER BY demo_send_at, id LIMIT 5`, [iso(now)]);
  let sent = 0;
  for (const call of due.rows) if (await sendDemo(call, now)) sent += 1;
  return sent;
}

let reading = false;

/**
 * What the companies did in their demos since we last asked (signed in, opened a page, chatted, called): kept on the
 * demo's card, and the admin is told once per company per round. Our own team looking is left out by the demo engine.
 */
export async function demoActivityTick(): Promise<number> {
  if (reading || !(await crmReady())) return 0;
  reading = true;
  try {
    const seen = Number((await db().query('SELECT demo_seen FROM call_settings WHERE id = 1')).rows[0]?.demo_seen) || 0;
    const got = await outside.crm('GET', `/activity?after=${seen}`);
    const events: any[] = Array.isArray(got?.events) ? got.events : [];
    if (!events.length) return 0;
    const news = new Map<number, { name: string; companyId: number; texts: string[] }>();
    let kept = 0;
    for (const e of events) {
      const call = (await db().query(
        `SELECT k.id, k.company_id, c.name FROM company_calls k LEFT JOIN companies c ON c.id = k.company_id WHERE k.demo_id = $1 ORDER BY k.id DESC LIMIT 1`, [Number(e.demo) || 0]
      )).rows[0];
      const text = String(e.text || '').slice(0, 400);
      // a plan asked for inside the demo is a yes: the closing desk starts the free pilot (LinkedIn demos too)
      if (e.kind === 'plan' && /asked for the/i.test(text)) await closeHooks.onPlanAsked(Number(e.demo) || 0, text).catch(() => undefined);
      if (!call) continue; // not a demo of a phoned or emailed company
      const added = await db().query(
        `INSERT INTO demo_activity (call_id, event_id, kind, text, at) VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now())) ON CONFLICT (event_id) DO NOTHING`,
        [call.id, Number(e.id), String(e.kind || '').slice(0, 20), text, e.at || null]
      );
      if (!added.rowCount) continue;
      kept += 1;
      const one: { name: string; companyId: number; texts: string[] } = news.get(call.id) || { name: call.name || 'A company', companyId: call.company_id, texts: [] };
      one.texts.push(text);
      news.set(call.id, one);
    }
    const last = Math.max(seen, Number(got.last) || 0, ...events.map((e) => Number(e.id) || 0));
    await db().query('UPDATE call_settings SET demo_seen = $1 WHERE id = 1', [last]);
    for (const [callId, one] of news) {
      const first = one.texts.slice(0, 5).join('. ');
      const more = one.texts.length > 5 ? `, and ${one.texts.length - 5} more` : '';
      await outside.tell(`${one.name} is using their demo`, `${first}${more}. Open Demos to see everything they did.`, { companyId: String(one.companyId), callId: String(callId), page: 'demos' });
    }
    return kept;
  } finally {
    reading = false;
  }
}

/** The newest things each company did in its demo, for the cards. */
export async function demoActivityOf(callIds: number[], each = 15): Promise<Map<number, { total: number; items: { kind: string; text: string; at: string }[] }>> {
  const out = new Map<number, { total: number; items: { kind: string; text: string; at: string }[] }>();
  if (!callIds.length) return out;
  const { rows } = await db().query('SELECT call_id, kind, text, at FROM demo_activity WHERE call_id = ANY($1::int[]) ORDER BY at DESC, id DESC', [callIds]);
  for (const r of rows) {
    const one = out.get(r.call_id) || { total: 0, items: [] };
    one.total += 1;
    if (one.items.length < each) one.items.push({ kind: r.kind, text: r.text, at: new Date(r.at).toISOString() });
    out.set(r.call_id, one);
  }
  return out;
}

const at = (ms: unknown): string | null => (ms ? new Date(Number(ms)).toISOString() : null);

/** Fills the row from what the voice platform says about the call. final: the summary is in. */
export async function record(call: any, data: any, final: boolean): Promise<void> {
  const analysis = data.call_analysis || {};
  const custom = analysis.custom_analysis_data || {};
  const seconds = data.start_timestamp && data.end_timestamp ? Math.max(0, Math.floor((Number(data.end_timestamp) - Number(data.start_timestamp)) / 1000)) : call.seconds || 0;
  const outcome = call.mode === 'inbound' ? 'inbound' : outcomeOf(data);
  const text = (value: unknown, old: string, max: number) => String(value || '').slice(0, max) || old || '';
  const next = {
    summary: text(analysis.call_summary, call.summary, 4000), nextStep: text(custom.next_step, call.next_step, 500), contactName: text(custom.contact_name, call.contact_name, 160),
    contactEmail: text(custom.contact_email, call.contact_email, 255), callbackTime: text(custom.callback_time, call.callback_time, 160),
    transcript: text(data.transcript, call.transcript, 60000), recordingUrl: text(data.recording_url, call.recording_url, 600),
    leadReason: text(custom.lead_reason, call.lead_reason, 300),
    bestContact: text(custom.best_contact, call.best_contact, 200), leadSource: text(custom.lead_source, call.lead_source, 200),
  };
  // the score comes with the summary; before that, an earlier score is kept
  const talked = String(data.transcript || call.transcript || '').trim() !== '';
  const score = !talked ? null : custom.lead_score !== undefined && custom.lead_score !== null && custom.lead_score !== '' ? leadScore(outcome, custom.lead_score)
    : call.lead_score ?? (final ? leadScore(outcome, undefined) : null);
  await db().query(
    `UPDATE company_calls SET status = 'done', outcome = $2, seconds = $3, started_at = COALESCE($4::timestamptz, started_at), ended_at = COALESCE($5::timestamptz, ended_at, now()),
       summary = $6, next_step = $7, contact_name = $8, contact_email = $9, callback_time = $10, transcript = $11, recording_url = $12,
       lead_score = $13, lead_reason = $14, best_contact = $15, lead_source = $16, updated_at = now()
     WHERE id = $1`,
    [call.id, outcome, seconds, at(data.start_timestamp), at(data.end_timestamp), next.summary, next.nextStep, next.contactName, next.contactEmail, next.callbackTime,
      next.transcript, next.recordingUrl, score, score === null ? '' : next.leadReason, next.bestContact, next.leadSource]
  );
  const heat = score === null ? '' : `Lead: ${leadTemp(score)}, ${score}%${next.leadReason ? ` (${next.leadReason})` : ''}`;

  if (call.mode === 'inbound') {
    if (final && (next.summary || next.nextStep) && !call.told) {
      await db().query('UPDATE company_calls SET told = true WHERE id = $1', [call.id]);
      const who = String(custom.caller_type || 'caller');
      await tell(`Phone call from a ${who}`, [heat, `From: ${call.from_number || 'number hidden'}`, next.contactName && `Name: ${next.contactName}`, next.contactEmail && `Email: ${next.contactEmail}`,
        next.bestContact && `Quickest way to reach them: ${next.bestContact}`,
        next.nextStep && `To do: ${next.nextStep}`, next.summary && `What was said: ${next.summary}`], call.id);
    }
    return;
  }
  if (!call.company_id || outcome === call.outcome) return;
  const row = await loadCompany(call.company_id);
  if (!row) return;
  const stopFollowUp = `follow_up_state = CASE WHEN follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END,
    follow_up_at = CASE WHEN follow_up_state IN ('queued', 'failed') THEN NULL ELSE follow_up_at END, updated_at = now()`;
  if (outcome === 'do_not_call') await db().query('UPDATE companies SET do_not_call = true, updated_at = now() WHERE id = $1', [row.id]);
  else if (outcome === 'not_interested') await db().query(`UPDATE companies SET result = 'not_interested', replied_at = COALESCE(replied_at, now()), ${stopFollowUp} WHERE id = $1`, [row.id]);
  else if (outcome === 'interested') await db().query(`UPDATE companies SET result = 'replied', replied_at = COALESCE(replied_at, now()), ${stopFollowUp} WHERE id = $1 AND result = 'waiting'`, [row.id]);

  if (outcome === 'interested') await sendInfo(call.id, row, next); // they asked for it on the phone: it goes now, by itself
  // an email they gave on the phone (not the one we had): a hot lead, kept apart and told loudly
  // so is the quickest way to reach them, when they named a number, an address or a profile
  const given = cleanEmail(next.contactEmail || '');
  if (outcome === 'interested' || outcome === 'callback') {
    const { companyShared, findContacts } = await import('./contactShare');
    const named = next.bestContact ? findContacts(next.bestContact, { ourNumbers: [], fromAddress: row.email || '' }) : { phones: [], emails: [], links: [] };
    const known = (p: string) => p.replace(/\D/g, '').slice(-9) === String(row.phone || call.to_number || '').replace(/\D/g, '').slice(-9);
    const shared = {
      phones: named.phones.filter((p: string) => !known(p)),
      emails: [...new Set([...(given && given !== cleanEmail(row.email || '') ? [given] : []), ...named.emails])],
      links: named.links,
    };
    if (shared.phones.length || shared.emails.length || shared.links.length) {
      await companyShared(row.id, shared, 'phone call', next.bestContact ? `Quickest way to reach them: ${next.bestContact}. ${next.summary}` : next.summary).catch(() => false);
    }
  }
  if (outcome === 'interested' || outcome === 'callback') {
    const infoNote = (await db().query('SELECT info_note FROM company_calls WHERE id = $1', [call.id])).rows[0]?.info_note || '';
    const title = `AI call: ${row.name} ${outcome === 'interested' ? 'wants the details' : 'asked for a call back'}`;
    await tell(title, [heat, `Company: ${row.name} (${row.town || row.country || 'place not known'})`, `Phone: ${call.to_number || row.phone}`, next.contactName && `Spoke to: ${next.contactName}`,
      next.contactEmail && `Email they gave: ${next.contactEmail}`, next.bestContact && `Quickest way to reach them: ${next.bestContact}`,
      next.leadSource && `Their customers come from: ${next.leadSource}`, next.callbackTime && `Call back: ${next.callbackTime}`, infoNote && `Email: ${infoNote}`,
      next.nextStep && `Next: ${next.nextStep}`, next.summary && `What was said: ${next.summary}`], call.id);
  }
}

async function tell(title: string, lines: Array<string | false | ''>, callId: number): Promise<void> {
  try {
    await outside.tell(title, lines.filter(Boolean).join('\n'), { link: '/admin/dashboard/calls', callId: String(callId) });
  } catch (err) {
    console.error('callAgent alert error:', err instanceof Error ? err.message : 'unknown'); // an alert must never lose the call's record
  }
}

/** One message from the voice platform about a call. True when it was one of ours. */
export async function hook(payload: any): Promise<boolean> {
  const data = payload?.call || {};
  const callId = String(data.call_id || '');
  if (!callId) return false;
  const find = async () => (await db().query('SELECT * FROM company_calls WHERE provider_call_id = $1 ORDER BY id LIMIT 1', [callId])).rows[0];
  let call = await find();
  if (!call && data.direction === 'inbound') {
    // somebody phoned us: keep it from its first message
    await db().query(`INSERT INTO company_calls (company_id, status, mode, provider_call_id, from_number, to_number, started_at) VALUES (NULL, 'calling', 'inbound', $1, $2, $3, now())`,
      [callId.slice(0, 80), String(data.from_number || '').slice(0, 24), String(data.to_number || '').slice(0, 24)]);
    call = await find();
  }
  if (!call) return false;
  const event = payload.event;
  if (event === 'call_started') await db().query(`UPDATE company_calls SET status = 'calling', started_at = now(), updated_at = now() WHERE id = $1 AND status <> 'done'`, [call.id]);
  else if (event === 'call_ended' || event === 'call_analyzed') await record(call, data, event === 'call_analyzed');
  return true;
}

/** A call still "calling" long after it began: the message about its end was missed, so ask. */
export async function askAboutStuck(now: Date = new Date()): Promise<number> {
  const { rows } = await db().query(
    `SELECT * FROM company_calls WHERE status = 'calling' AND provider = 'retell' AND provider_call_id <> '' AND started_at < $1::timestamptz ORDER BY started_at DESC LIMIT 20`,
    [iso(new Date(now.getTime() - STUCK_AFTER_MS))]
  );
  let fixed = 0;
  for (const call of rows) {
    let data: any;
    try {
      data = await outside.platform('GET', `/v2/get-call/${call.provider_call_id}`);
    } catch {
      continue;
    }
    if (data && ['ended', 'error', 'not_connected'].includes(data.call_status)) {
      await record(call, data, true);
      fixed += 1;
    }
  }
  return fixed;
}

/**
 * Calls on the cheaper line: once the talk is over, its transcript is read from Telnyx, our AI fills the
 * same fields the first line gives, and the call is kept like any other (scores, emails, demos, alerts).
 */
export async function readTelnyxCalls(now: Date = new Date()): Promise<number> {
  const s = await getCallSettings();
  if (!(await telnyx.telnyxKey())) return 0;
  const { rows } = await db().query(
    `SELECT * FROM company_calls WHERE status = 'calling' AND provider = 'telnyx' AND started_at < $1::timestamptz ORDER BY started_at LIMIT 20`,
    [iso(new Date(now.getTime() - telnyx.ENDED_AFTER_SILENCE_MS))]
  );
  let done = 0;
  for (const call of rows) {
    try {
      const began = new Date(call.started_at);
      const assistant = call.mode === 'inbound' ? s.telnyxInboundAssistantId : s.telnyxAssistantId;
      const talk = assistant ? await telnyx.findConversation(assistant, call.mode === 'inbound' ? call.from_number : call.to_number, began) : null;
      if (!talk) {
        if (now.getTime() - began.getTime() > telnyx.NOBODY_AFTER_MS) {
          await record(call, { transcript: '', disconnection_reason: 'dial_no_answer' }, true);
          done += 1;
        }
        continue;
      }
      const lastAt = Date.parse(talk.last_message_at || talk.updated_at || talk.created_at || '') || began.getTime();
      const longOver = now.getTime() - began.getTime() > 12 * 60 * 1000;
      if (now.getTime() - lastAt < telnyx.ENDED_AFTER_SILENCE_MS && !longOver) continue; // still talking
      const lines = await telnyx.conversationLines(String(talk.id));
      const startMs = Date.parse(talk.created_at || '') || began.getTime();
      const endMs = Math.max(lastAt, ...lines.map((l) => l.at), startMs);
      if (!lines.some((l) => l.role === 'user')) {
        await record(call, { transcript: '', disconnection_reason: 'dial_no_answer', start_timestamp: startMs, end_timestamp: endMs }, true);
        done += 1;
        continue;
      }
      const transcript = telnyx.transcriptOf(lines);
      let summary = '';
      let custom: Record<string, any> = {};
      try {
        ({ summary, custom } = await telnyx.analyse(transcript, (call.mode === 'inbound' ? INBOUND_ANALYSIS : ANALYSIS) as any));
      } catch (err) {
        console.error('callAgent telnyx analysis error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
      }
      await record(call, {
        transcript, start_timestamp: startMs, end_timestamp: endMs,
        call_analysis: { call_summary: summary, in_voicemail: custom.outcome === 'voicemail', custom_analysis_data: custom },
      }, true);
      await db().query('UPDATE company_calls SET provider_call_id = $2 WHERE id = $1', [call.id, String(talk.id).slice(0, 80)]);
      done += 1;
    } catch (err) {
      console.error('callAgent telnyx read error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
    }
  }
  return done;
}

let working = false;
let voiceChecked = false;

/** Sara on the Telnyx line with a young voice: set up once more, so both agents get a calm grown-up one. */
async function fixTelnyxVoice(s: CallSettings): Promise<void> {
  if (voiceChecked) return;
  voiceChecked = true;
  if (!s.telnyxAssistantId || !s.telnyxNumber || telnyx.isMatureVoice(s.telnyxVoice) || !(await telnyx.telnyxKey())) return;
  await setup().catch((err) => console.error('callAgent voice change error:', err instanceof Error ? err.message.slice(0, 200) : 'unknown'));
}

/** One round, on a timer: fill the line (when on), start the calls that are due, ask about calls with no news. */
export async function callTick(): Promise<void> {
  if (working) return;
  working = true;
  try {
    let s = await getCallSettings();
    await fixTelnyxVoice(s);
    const ready = await readyToCall(s);
    // switched off until a day (holidays): on that day it switches itself back on
    if (!s.isOn && s.resumeAt && Date.parse(s.resumeAt) <= Date.now() && ready) {
      await saveCallSettings({ isOn: true, resumeAt: '' });
      await outside.tell('Calling is on again', `${s.agentName} starts calling again by itself today, as you set it.`, {}).catch(() => undefined);
      s = await getCallSettings();
    }
    if (ready) {
      if (s.isOn) await queueReady();
      await placeDue(); // calls an admin asked for go out even when "by itself" is off
      await askAboutStuck();
      await readTelnyxCalls();
    }
    await demoTick(); // demos promised on the phone are made and emailed
  } catch (err) {
    console.error('callAgent error:', err instanceof Error ? err.message : 'unknown');
  } finally {
    working = false;
  }
}
