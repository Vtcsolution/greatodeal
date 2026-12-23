import { db } from '../../config/pg';
import { closeHooks } from '../closing/hooks';
import { notify } from '../../utils/notify';
import { sendWhatsAppAlert } from '../../utils/whatsapp';
import { decryptSecret, encryptSecret } from '../companyFinder/secrets';
import { dealOutside, getDealSettings } from '../companyFinder/dealDesk';
import { crmReady, getCallSettings, outside as callOutside } from '../companyFinder/callAgent';
import { Access, LiChat, LiMessage, LiProfile, unipile } from './unipile';
import { chatShared, findContacts } from '../companyFinder/contactShare';
import { DEFAULT_PLANS, Plans, salesGuide } from '../companyFinder/salesPlaybook';
import { DEFAULT_OUR_WHATSAPP } from '../../utils/whatsappLine';

/**
 * LinkedIn DMs: the admin sends DMs to new connections by hand; when someone answers, the AI reads the whole
 * chat and the person's profile and writes the reply as the admin. It goes out by itself after a random wait
 * (10 to 55 minutes by default), like a person who answers within the hour, never in a burst. A demo is made
 * when they ask (their website read first) and its link goes in the chat. Replies the AI should not send by
 * itself (they ask if this is automated, they are upset, a demo login while demos need the admin's OK) wait
 * for the admin, who is told on the bell and on WhatsApp.
 */

export interface LiSettings {
  dsn: string; hasKey: boolean; accountId: string; accountName: string; isOn: boolean; delayMin: number; delayMax: number;
  hoursFrom: number; hoursTo: number; timeZone: string; dailyCap: number; onlyOurs: boolean;
  lastPollAt: string | null; lastOkAt: string | null; lastError: string;
}

const RECENT_DAYS = 7; // an answer older than this, when the desk is switched on, is left for the admin
const MAX_TRIES = 3;

export const liOutside = {
  api: unipile,
  write: (system: string, user: string) => dealOutside.write(system, user),
  tell: (title: string, message: string, meta: Record<string, unknown>) => notify('new_lead', title, message, undefined, meta),
  whatsapp: (text: string) => sendWhatsAppAlert(text),
  demo: (body: Record<string, unknown>) => callOutside.crm('POST', '/demo', body),
  demoReady: () => crmReady(),
  random: () => Math.random(),
};

/* ---------- settings ---------- */

export async function liSettings(): Promise<LiSettings & { key: string }> {
  const r = (await db().query('SELECT * FROM li_settings WHERE id = 1')).rows[0] || {};
  let key = '';
  try { key = r.api_key ? decryptSecret(r.api_key) : ''; } catch { key = ''; }
  return {
    dsn: r.dsn || '', hasKey: !!key, key, accountId: r.account_id || '', accountName: r.account_name || '', isOn: !!r.is_on,
    delayMin: Number(r.delay_min ?? 10), delayMax: Number(r.delay_max ?? 55), hoursFrom: Number(r.hours_from ?? 0), hoursTo: Number(r.hours_to ?? 24),
    timeZone: r.time_zone || 'Asia/Karachi', dailyCap: Number(r.daily_cap ?? 60), onlyOurs: r.only_ours !== false,
    lastPollAt: r.last_poll_at || null, lastOkAt: r.last_ok_at || null, lastError: r.last_error || '',
  };
}

const access = (s: { dsn: string; key: string }): Access => ({ dsn: s.dsn, key: s.key });

export async function saveLiSettings(p: Partial<{ dsn: string; key: string; accountId: string; isOn: boolean; delayMin: number; delayMax: number; hoursFrom: number; hoursTo: number; timeZone: string; dailyCap: number; onlyOurs: boolean }>): Promise<void> {
  const set: string[] = [];
  const vals: unknown[] = [];
  const put = (col: string, v: unknown) => { vals.push(v); set.push(`${col} = $${vals.length}`); };
  const int = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  if (p.dsn !== undefined) put('dsn', String(p.dsn).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').slice(0, 200));
  if (p.key) put('api_key', encryptSecret(String(p.key).trim()));
  if (p.accountId !== undefined) put('account_id', String(p.accountId).trim().slice(0, 120));
  if (p.isOn !== undefined) put('is_on', !!p.isOn);
  if (p.delayMin !== undefined) put('delay_min', int(p.delayMin, 1, 600));
  if (p.delayMax !== undefined) put('delay_max', int(p.delayMax, 1, 720));
  if (p.hoursFrom !== undefined) put('hours_from', int(p.hoursFrom, 0, 23));
  if (p.hoursTo !== undefined) put('hours_to', int(p.hoursTo, 1, 24));
  if (p.timeZone !== undefined) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: String(p.timeZone) }); put('time_zone', String(p.timeZone)); } catch { /* unknown zone: kept */ }
  }
  if (p.dailyCap !== undefined) put('daily_cap', int(p.dailyCap, 1, 1000));
  if (p.onlyOurs !== undefined) put('only_ours', !!p.onlyOurs);
  if (set.length) await db().query(`UPDATE li_settings SET ${set.join(', ')} WHERE id = 1`, vals);
  const s = await liSettings();
  if (s.delayMax < s.delayMin) await db().query('UPDATE li_settings SET delay_max = delay_min WHERE id = 1');
}

/** The admin signs in to LinkedIn on the service's page; afterwards "Find my account" picks it up. */
export async function connectLink(): Promise<string> {
  const s = await liSettings();
  return liOutside.api.connectLink(access(s), 'greatodeal-admin');
}

export async function findAccount(): Promise<{ id: string; name: string } | null> {
  const s = await liSettings();
  const all = await liOutside.api.accounts(access(s));
  const li = all.find((a) => a.type.toUpperCase().includes('LINKEDIN'));
  if (!li) return null;
  await db().query('UPDATE li_settings SET account_id = $1, account_name = $2 WHERE id = 1', [li.id, li.name.slice(0, 160)]);
  return { id: li.id, name: li.name };
}

/* ---------- time ---------- */

function localHour(date: Date, timeZone: string): number {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(date)) % 24;
  } catch {
    return date.getUTCHours();
  }
}

const inHours = (date: Date, s: Pick<LiSettings, 'hoursFrom' | 'hoursTo' | 'timeZone'>) => {
  if (s.hoursFrom <= 0 && s.hoursTo >= 24) return true;
  const h = localHour(date, s.timeZone);
  return s.hoursFrom < s.hoursTo ? h >= s.hoursFrom && h < s.hoursTo : h >= s.hoursFrom || h < s.hoursTo;
};

/** When a reply goes: a random wait inside the admin's range, moved into the allowed hours when needed. */
export function replyTime(from: Date, s: Pick<LiSettings, 'delayMin' | 'delayMax' | 'hoursFrom' | 'hoursTo' | 'timeZone'>, random = liOutside.random): Date {
  const wait = s.delayMin + random() * Math.max(0, s.delayMax - s.delayMin);
  let at = new Date(from.getTime() + wait * 60_000);
  if (inHours(at, s)) return at;
  for (let i = 0; i < 48 * 12 && !inHours(at, s); i++) at = new Date(at.getTime() + 5 * 60_000);
  return new Date(at.getTime() + random() * 25 * 60_000); // not on the dot when the hours open
}

/* ---------- the chat and the person ---------- */

const truthy = (v: unknown) => v === true || v === 1 || v === '1';
const msgText = (m: LiMessage) => (m.text || '').trim() || '[sent an attachment]';
const realMessage = (m: LiMessage) => !truthy(m.is_event) && !truthy(m.deleted) && !truthy(m.hidden);

function profileText(p: LiProfile): { text: string; name: string; headline: string; company: string; location: string; url: string; website: string; email: string; phone: string } {
  const name = [p.first_name, p.last_name].filter(Boolean).join(' ').trim();
  const jobs = (p.work_experience || []).slice(0, 4);
  const company = jobs[0]?.company || '';
  const text = [
    name && `Name: ${name}`,
    p.headline && `Headline: ${p.headline}`,
    p.location && `Location: ${p.location}`,
    jobs.length ? `Work: ${jobs.map((j) => [j.position, j.company].filter(Boolean).join(' at ')).filter(Boolean).join('; ')}` : '',
    p.summary && `About: ${String(p.summary).slice(0, 600)}`,
    p.websites?.length ? `Websites: ${p.websites.slice(0, 3).join(', ')}` : '',
  ].filter(Boolean).join('\n');
  return {
    text, name, headline: p.headline || '', company, location: p.location || '',
    url: p.public_identifier ? `https://www.linkedin.com/in/${p.public_identifier}` : '',
    website: p.websites?.[0] || '', email: p.contact_info?.emails?.[0] || '', phone: p.contact_info?.phones?.[0] || '',
  };
}

async function loadProfile(s: LiSettings & { key: string }, chat: any): Promise<void> {
  if (!chat.person_id || (chat.profile_at && Date.now() - new Date(chat.profile_at).getTime() < 7 * 86_400_000)) return;
  try {
    const p = profileText(await liOutside.api.profile(access(s), s.accountId, chat.person_id));
    await db().query(
      `UPDATE li_chats SET profile = $2, profile_at = now(), name = COALESCE(NULLIF($3, ''), name), headline = $4, company = $5, location = $6,
         profile_url = COALESCE(NULLIF($7, ''), profile_url), website = COALESCE(NULLIF(website, ''), $8), email = COALESCE(NULLIF(email, ''), $9),
         phone = COALESCE(NULLIF(phone, ''), $10) WHERE chat_id = $1`,
      [chat.chat_id, p.text.slice(0, 3000), p.name.slice(0, 160), p.headline.slice(0, 300), p.company.slice(0, 200), p.location.slice(0, 160), p.url, cleanSite(p.website).slice(0, 300), p.email.slice(0, 200), p.phone.slice(0, 40)]
    );
  } catch {
    await db().query('UPDATE li_chats SET profile_at = now() WHERE chat_id = $1', [chat.chat_id]); // tried; again next week
  }
}

/* ---------- reading LinkedIn ---------- */

let polling: Promise<number> | null = null;

/** Reads the chats that changed since the last look. Gives back how many new answers were found. */
export function pollChats(now: Date = new Date()): Promise<number> {
  if (polling) return polling;
  polling = (async () => {
    const s = await liSettings();
    await db().query('UPDATE li_settings SET last_poll_at = $1 WHERE id = 1', [now.toISOString()]);
    if (!s.dsn || !s.key || !s.accountId) {
      await db().query(`UPDATE li_settings SET last_error = $1 WHERE id = 1`, ['LinkedIn is not connected yet: add the address and key, then press Connect LinkedIn.']);
      return 0;
    }
    try {
      const after = s.lastOkAt ? new Date(new Date(s.lastOkAt).getTime() - 15 * 60_000) : new Date(now.getTime() - 14 * 86_400_000);
      const chats = await liOutside.api.chats(access(s), s.accountId, after);
      let found = 0;
      for (const c of chats) if (c.type === 0 || c.type === undefined) found += await syncChat(s, c, now);
      await db().query(`UPDATE li_settings SET last_ok_at = $1, last_error = '' WHERE id = 1`, [now.toISOString()]);
      return found;
    } catch (err) {
      await db().query('UPDATE li_settings SET last_error = $1 WHERE id = 1', [(err instanceof Error ? err.message : 'LinkedIn could not be read.').slice(0, 300)]);
      return 0;
    }
  })().finally(() => { polling = null; });
  return polling;
}

async function syncChat(s: LiSettings & { key: string }, c: LiChat, now: Date): Promise<number> {
  const msgs = (await liOutside.api.messages(access(s), c.id, 30)).filter(realMessage).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  if (!msgs.length) return 0;
  const startedByUs = msgs.length >= 30 || truthy(msgs[0].is_sender);
  await db().query(
    `INSERT INTO li_chats (chat_id, person_id, name, we_started, last_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (chat_id) DO UPDATE SET person_id = COALESCE(NULLIF(EXCLUDED.person_id, ''), li_chats.person_id), we_started = li_chats.we_started OR EXCLUDED.we_started,
       last_at = EXCLUDED.last_at, name = COALESCE(NULLIF(li_chats.name, ''), EXCLUDED.name)`,
    [c.id, c.attendee_provider_id || '', (c.name || '').slice(0, 160), startedByUs, msgs[msgs.length - 1].timestamp]
  );
  for (const m of msgs) {
    await db().query('INSERT INTO li_messages (message_id, chat_id, from_us, text, at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (message_id) DO NOTHING',
      [m.id, c.id, truthy(m.is_sender), msgText(m).slice(0, 8000), m.timestamp]);
  }
  const last = msgs[msgs.length - 1];
  if (truthy(last.is_sender)) {
    // the last word is ours (sent by hand, or by us): nothing is waiting any more
    await db().query(`UPDATE li_replies SET state = 'skipped', why = 'You answered in LinkedIn yourself.' WHERE chat_id = $1 AND state IN ('waiting', 'held')`, [c.id]);
    return 0;
  }
  const chat = (await db().query('SELECT * FROM li_chats WHERE chat_id = $1', [c.id])).rows[0];
  if (chat.paused || chat.stage === 'won' || chat.stage === 'lost') return 0;
  if (s.onlyOurs && !chat.we_started) return 0;
  if (now.getTime() - Date.parse(last.timestamp) > RECENT_DAYS * 86_400_000) return 0;
  const have = await db().query('SELECT 1 FROM li_replies WHERE chat_id = $1 AND their_message_id = $2', [c.id, last.id]);
  if (have.rows.length) return 0;
  // a newer message from them: the reply that was waiting is written again with everything they said
  await db().query(`UPDATE li_replies SET state = 'skipped', why = 'They wrote again; a new reply covers it.' WHERE chat_id = $1 AND state IN ('waiting', 'held')`, [c.id]);
  await loadProfile(s, chat);
  await draftReply(c.id, last.id, Date.parse(last.timestamp) ? new Date(last.timestamp) : now, now);
  return 1;
}

/* ---------- writing the reply ---------- */

export function liPrompt(signer: string, whatsapp: string, offer: string, bookingLink: string, pilotLine = '', plans: Plans = DEFAULT_PLANS): string {
  return [
    `You are ${signer}, founder of Greatodeal (a software company in Lahore, Pakistan, working with clients in the US, UK, Europe and the Gulf), answering a LinkedIn DM yourself.`,
    'You sent this person the first message. They have now answered. Read the whole chat and their profile, and write your next message.',
    'What Greatodeal builds: AI agents that call leads, answer calls, chat and WhatsApp 24/7, record and summarise every call, score leads and follow up by themselves; AI recruiting assistants that screen CVs and rank applicants; CRMs, websites and apps with AI built in.',
    offer ? `Extra facts about our offer, in the admin's words: ${offer}` : '',
    'When they ask about price, plans, what is included, how it works, what we need from them or maintenance, answer from PLANS AND PRICES below in 2 to 4 short sentences (the plan that fits them, its set-up and monthly price), then one question. If we do not have their phone, WhatsApp or email yet, ask which is quickest to reach them.',
    'Your goal: a short call or a demo. Move one step at a time; never push.',
    'How to write: like a busy founder on LinkedIn. 2 to 5 short sentences. Plain words, no markdown, no bullet points, no emojis, no "I hope this message finds you well".',
    'Use one real detail from their profile or their words, naturally. Answer their question first. Ask at most one question.',
    'Write in the language they wrote in.',
    'If they want a demo: we build it for their own business, trained on their website. Ask for their website and the email the login should go to, if you do not have both yet.',
    pilotLine,
    `Give our WhatsApp/phone +${whatsapp} only when they want to talk, ask how to reach us, or agree to a call.${bookingLink ? ` To book a call: ${bookingLink}` : ''}`,
    'Never invent clients, numbers, results or promises. Never say you are a bot, an AI or an assistant, and never claim to be human either: if they ask whether this is automated or a bot, set needs_human to true.',
    'Also set needs_human to true when they are upset, complain, ask for something legal, or the chat needs a decision only the founder can make.',
    '',
    salesGuide(plans, 'chat'),
    '',
    'Answer with ONE JSON object only:',
    '{"reply": "your message", "intent": "interested|question|price|meeting|demo|start|not_interested|other" (start = they say yes to going live, the free pilot, or buying), "summary": "one line: where this chat stands",',
    ' "wants_demo": false, "website": "their company website if they gave it or it is on their profile, else empty", "email": "an email they gave in the chat, else empty",',
    ' "phone": "a phone they gave, else empty", "needs_human": false, "why_human": ""}',
  ].join('\n');
}

const cleanEmail = (e: string) => (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e.trim()) ? e.trim().toLowerCase() : '');
const cleanSite = (w: string) => {
  const t = w.trim();
  return /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(t) && !/linkedin\.com/i.test(t) ? (/^https?:\/\//i.test(t) ? t : `https://${t}`) : '';
};

function parseReply(raw: string): any | null {
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : raw);
    return typeof j.reply === 'string' && j.reply.trim() ? j : null;
  } catch {
    return null;
  }
}

async function chatText(chatId: string, name: string): Promise<string> {
  const rows = (await db().query('SELECT from_us, text, at FROM li_messages WHERE chat_id = $1 ORDER BY at, message_id', [chatId])).rows.slice(-30);
  return rows.map((r) => `${r.from_us ? 'YOU' : (name || 'THEM').toUpperCase()} (${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')}): ${r.text}`).join('\n');
}

/** The demo, made when they asked and we have their website and email: its page and login go into the reply. */
async function makeDemo(chat: any, s: { agentName: string }): Promise<{ note: string; info: string; data?: any }> {
  if (!(await liOutside.demoReady())) return { note: 'Demo not made: the demo maker is not running.', info: '' };
  try {
    const made = await liOutside.demo({
      name: chat.company || chat.name, email: chat.email, kind: chat.headline || '', city: chat.location || '', website: chat.website, contact_name: chat.name,
      agent_name: s.agentName, require_site: true,
      brief: `${chat.company || chat.name} asked for this demo in a LinkedIn chat with Greatodeal. ${chat.summary || ''}`.slice(0, 1500),
    });
    if (!made?.page && !made?.link) return { note: 'Demo not made: the demo maker gave no link.', info: '' };
    const data = { page: made.page || made.link, link: made.link || '', login: made.login || '', email: made.email || chat.email, password: made.password || '', id: Number(made.id) || null };
    return {
      note: `Demo made after reading their website${made.site?.pages ? ` (${made.site.pages} pages)` : ''}.`, data,
      info: `THE DEMO IS READY. Put this in your reply, in plain words: talk to it here ${data.page} ; their dashboard ${data.link} ; sign-in email ${data.email} ; password ${data.password}. Say it already knows their business from their website.`,
    };
  } catch (err) {
    return { note: `Demo not made: ${(err instanceof Error ? err.message : 'the demo maker did not answer').slice(0, 200)}`, info: '' };
  }
}

export async function draftReply(chatId: string, theirMessageId: string, theirAt: Date, now: Date = new Date()): Promise<number | null> {
  const chat = (await db().query('SELECT * FROM li_chats WHERE chat_id = $1', [chatId])).rows[0];
  if (!chat) return null;
  const [s, deal, call] = await Promise.all([liSettings(), getDealSettings(), getCallSettings()]);
  const system = liPrompt(deal.signer, deal.whatsapp, deal.offer, deal.bookingLink, (await closeHooks.pilotLine().catch(() => '')).replace(/^- /, ''), deal.plans);
  const known = [chat.website && `Their website: ${chat.website}`, chat.email && `Their email: ${chat.email}`, chat.demo_page && `A demo was already made for them: ${chat.demo_page}`].filter(Boolean).join('\n');
  const thread = await chatText(chatId, chat.name);
  const user = (extra: string) => [`THEIR PROFILE:\n${chat.profile || `Name: ${chat.name}`}`, known, `THE CHAT:\n${thread}`, extra].filter(Boolean).join('\n\n');
  const ask = async (extra: string) => {
    try {
      return parseReply(await liOutside.write(system, user(extra)));
    } catch {
      return null;
    }
  };
  let j = await ask('');
  let why = '';
  let demoNote = '';
  if (j) {
    const email = cleanEmail(String(j.email || '')) || chat.email;
    const website = cleanSite(String(j.website || '')) || chat.website;
    const phone = String(j.phone || '').replace(/[^\d+ ()-]/g, '').trim().slice(0, 40) || chat.phone;
    const stage = j.intent === 'not_interested' ? 'lost' : j.intent === 'meeting' ? 'meeting' : chat.stage;
    await db().query('UPDATE li_chats SET email = $2, website = $3, phone = $4, summary = $5, stage = $6 WHERE chat_id = $1',
      [chatId, email, website, phone, String(j.summary || '').slice(0, 300), stage]);
    if (j.wants_demo && !chat.demo_page && email && website) {
      const demo = await makeDemo({ ...chat, email, website, summary: j.summary }, call);
      demoNote = demo.note;
      if (demo.data) {
        await db().query(`UPDATE li_chats SET demo_page = $2, demo_id = $3, demo_data = $4, demo_note = $5, stage = 'demo' WHERE chat_id = $1`,
          [chatId, demo.data.page.slice(0, 300), demo.data.id, encryptSecret(JSON.stringify(demo.data)), demo.note]);
        j = (await ask(demo.info)) || j;
        if (!call.demoAuto) why = 'It has the demo login. Demos wait for your OK (Demos page setting). Read it and press Send now.';
      } else {
        await db().query('UPDATE li_chats SET demo_note = $2 WHERE chat_id = $1', [chatId, demo.note]);
        why = `They want a demo. ${demo.note}`;
      }
    }
    if (j.needs_human) why = String(j.why_human || 'The AI thinks you should answer this one yourself.').slice(0, 300);
    // a yes to starting: the free pilot starts by itself and its details go to their email
    if (!why && j.intent === 'start' && (await closeHooks.onStart({ liChatId: chatId }).catch(() => false))) {
      demoNote = 'They said yes: the free pilot started and its email went.';
      j = (await ask('THE FREE PILOT HAS STARTED and its details (website code, dashboard) just went to their email. Reply in one or two short sentences: thank them, say it is live now and the details are in their inbox.')) || j;
    }
  }
  const text = j ? String(j.reply).trim().slice(0, 3000) : '';
  if (!text) why = 'The AI could not write this reply. Write it yourself, or press Write again.';
  const sendAt = why ? null : replyTime(new Date(Math.max(now.getTime(), theirAt.getTime())), s);
  const r = await db().query(
    `INSERT INTO li_replies (chat_id, their_message_id, text, intent, state, why, send_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (chat_id, their_message_id) DO UPDATE SET text = EXCLUDED.text, intent = EXCLUDED.intent, state = EXCLUDED.state, why = EXCLUDED.why, send_at = EXCLUDED.send_at, tries = 0, error = ''
     RETURNING id`,
    [chatId, theirMessageId, text, String(j?.intent || '').slice(0, 30), why ? 'held' : 'waiting', why, sendAt ? sendAt.toISOString() : null]
  );
  const who = chat.name || 'Someone';
  const theirLast = (await db().query('SELECT text FROM li_messages WHERE message_id = $1', [theirMessageId])).rows[0]?.text || '';
  // a phone, an email or a link in their message (or one the AI read from it): a hot lead, told loudly
  const found = findContacts(theirLast, { ourNumbers: [deal.whatsapp, DEFAULT_OUR_WHATSAPP] });
  const aiEmail = cleanEmail(String(j?.email || ''));
  if (aiEmail && !found.emails.includes(aiEmail) && String(theirLast).toLowerCase().includes(aiEmail)) found.emails.push(aiEmail);
  await chatShared(chatId, found, String(theirLast)).catch(() => false);
  if (why) {
    await liOutside.tell(`${who} replied on LinkedIn: needs you`, `"${String(theirLast).slice(0, 160)}" ${why}${demoNote && !why.includes(demoNote) ? ` ${demoNote}` : ''}`, { kind: 'linkedin', chatId });
    liOutside.whatsapp(`Greatodeal LinkedIn: ${who} replied and needs you. ${why}`).catch(() => undefined);
  } else {
    await liOutside.tell(`${who} replied on LinkedIn`, `"${String(theirLast).slice(0, 160)}" The answer goes by itself at ${sendAt!.toISOString().slice(11, 16)} UTC.`, { kind: 'linkedin', chatId });
  }
  return r.rows[0].id;
}

/* ---------- sending ---------- */

export async function sendReply(id: number, now: Date = new Date(), byAdmin = false): Promise<string> {
  const r = (await db().query('SELECT r.*, c.paused FROM li_replies r JOIN li_chats c ON c.chat_id = r.chat_id WHERE r.id = $1', [id])).rows[0];
  if (!r) return 'That reply is not there.';
  if (r.state === 'sent') return 'Already sent.';
  if (!r.text.trim()) return 'The reply is empty.';
  const s = await liSettings();
  try {
    // one last look: if they wrote again or someone answered by hand, this reply is not the right one any more
    const latest = (await liOutside.api.messages(access(s), r.chat_id, 5)).filter(realMessage).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).pop();
    if (latest && latest.id !== r.their_message_id && !byAdmin) {
      const why = truthy(latest.is_sender) ? 'You answered in LinkedIn yourself.' : 'They wrote again; a new reply covers it.';
      await db().query(`UPDATE li_replies SET state = 'skipped', why = $2 WHERE id = $1`, [id, why]);
      return why;
    }
    const messageId = await liOutside.api.send(access(s), s.accountId, r.chat_id, r.text.trim());
    await db().query(`UPDATE li_replies SET state = 'sent', sent_at = $2, why = '', error = '' WHERE id = $1`, [id, now.toISOString()]);
    await db().query('INSERT INTO li_messages (message_id, chat_id, from_us, text, at) VALUES ($1, $2, true, $3, $4) ON CONFLICT (message_id) DO NOTHING',
      [messageId || `sent:${id}`, r.chat_id, r.text.trim(), now.toISOString()]);
    return '';
  } catch (err) {
    const error = (err instanceof Error ? err.message : 'not sent').slice(0, 300);
    await db().query(`UPDATE li_replies SET tries = tries + 1, error = $2, state = CASE WHEN tries + 1 >= $3 THEN 'failed' ELSE state END WHERE id = $1`, [id, error, MAX_TRIES]);
    return error;
  }
}

/** Replies whose time has come, inside the daily limit. */
export async function sendDue(now: Date = new Date()): Promise<number> {
  const s = await liSettings();
  if (!s.isOn || !s.accountId) return 0;
  const today = Number((await db().query(`SELECT count(*)::int AS n FROM li_replies WHERE state = 'sent' AND sent_at > $1::timestamptz - interval '24 hours'`, [now.toISOString()])).rows[0].n);
  let room = s.dailyCap - today;
  const due = (await db().query(
    `SELECT r.id FROM li_replies r JOIN li_chats c ON c.chat_id = r.chat_id WHERE r.state = 'waiting' AND r.send_at <= $1 AND NOT c.paused ORDER BY r.send_at LIMIT 10`, [now.toISOString()]
  )).rows;
  let sent = 0;
  for (const d of due) {
    if (room <= 0) {
      await db().query(`UPDATE li_replies SET send_at = send_at + interval '1 hour' WHERE id = $1`, [d.id]);
      continue;
    }
    if (!inHours(now, s)) {
      await db().query('UPDATE li_replies SET send_at = $2 WHERE id = $1', [d.id, replyTime(now, { ...s, delayMin: 0, delayMax: 0 }).toISOString()]);
      continue;
    }
    if ((await sendReply(d.id, now)) === '') { sent += 1; room -= 1; }
  }
  return sent;
}

let ticking = false;
/** By itself, every minute: LinkedIn is read every 5 minutes; replies go when their time comes. */
export async function liTick(now: Date = new Date()): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const s = await liSettings();
    if (!s.isOn) return;
    if (!s.lastPollAt || now.getTime() - new Date(s.lastPollAt).getTime() >= 4.5 * 60_000) await pollChats(now);
    await sendDue(now);
  } finally {
    ticking = false;
  }
}

/* ---------- for the admin ---------- */

export async function liOverview() {
  const { key: _key, ...s } = await liSettings();
  const chats = (await db().query(
    `SELECT c.chat_id, c.name, c.headline, c.company, c.location, c.profile_url, c.website, c.email, c.phone, c.stage, c.paused, c.summary, c.demo_page, c.demo_note, c.last_at, c.we_started,
            r.id AS reply_id, r.text AS reply_text, r.state AS reply_state, r.why AS reply_why, r.send_at, r.sent_at, r.error AS reply_error, r.intent
       FROM li_chats c
       LEFT JOIN LATERAL (SELECT * FROM li_replies WHERE chat_id = c.chat_id ORDER BY id DESC LIMIT 1) r ON true
      WHERE EXISTS (SELECT 1 FROM li_messages m WHERE m.chat_id = c.chat_id AND NOT m.from_us)
      ORDER BY c.last_at DESC NULLS LAST LIMIT 200`
  )).rows;
  const ids = chats.map((c) => c.chat_id);
  const msgs = ids.length ? (await db().query(`SELECT chat_id, from_us, text, at FROM li_messages WHERE chat_id = ANY($1) ORDER BY at`, [ids])).rows : [];
  const sentToday = Number((await db().query(`SELECT count(*)::int AS n FROM li_replies WHERE state = 'sent' AND sent_at > now() - interval '24 hours'`)).rows[0].n);
  return {
    settings: s, sentToday,
    chats: chats.map((c) => ({ ...c, messages: msgs.filter((m) => m.chat_id === c.chat_id).slice(-12) })),
  };
}

export async function editReply(id: number, text: string): Promise<boolean> {
  const r = await db().query(`UPDATE li_replies SET text = $2 WHERE id = $1 AND state IN ('waiting', 'held', 'failed')`, [id, String(text).slice(0, 3000)]);
  return r.rowCount === 1;
}

export async function holdReply(id: number): Promise<boolean> {
  const r = await db().query(`UPDATE li_replies SET state = 'held', why = 'You stopped it.', send_at = NULL WHERE id = $1 AND state = 'waiting'`, [id]);
  return r.rowCount === 1;
}

export async function skipReply(id: number): Promise<boolean> {
  const r = await db().query(`UPDATE li_replies SET state = 'skipped', why = 'You chose not to send it.' WHERE id = $1 AND state IN ('waiting', 'held', 'failed')`, [id]);
  return r.rowCount === 1;
}

export async function redraft(id: number): Promise<number | null> {
  const r = (await db().query('SELECT chat_id, their_message_id FROM li_replies WHERE id = $1', [id])).rows[0];
  if (!r) return null;
  const at = (await db().query('SELECT at FROM li_messages WHERE message_id = $1', [r.their_message_id])).rows[0]?.at;
  return draftReply(r.chat_id, r.their_message_id, at ? new Date(at) : new Date());
}

export async function setChat(chatId: string, p: { paused?: boolean; stage?: string }): Promise<boolean> {
  const stage = ['talking', 'demo', 'meeting', 'won', 'lost'].includes(String(p.stage)) ? String(p.stage) : null;
  const r = await db().query('UPDATE li_chats SET paused = COALESCE($2, paused), stage = COALESCE($3, stage) WHERE chat_id = $1', [chatId, p.paused === undefined ? null : !!p.paused, stage]);
  if (p.paused || stage === 'won' || stage === 'lost') {
    await db().query(`UPDATE li_replies SET state = 'held', why = 'This chat is paused or closed.', send_at = NULL WHERE chat_id = $1 AND state = 'waiting'`, [chatId]);
  }
  return r.rowCount === 1;
}
