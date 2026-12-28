import { db } from '../../config/pg';
import { liOutside, liSettings } from './dmDesk';
import { LiError } from './unipile';

/**
 * LinkedIn outreach by itself: connection requests to the people of the admin's searches (e.g. "real estate broker"
 * in Dubai), spread over the working day up to a number a day; when someone accepts, the AI writes the first DM from
 * their profile. Their answers then go to the DM desk like any chat we started.
 *
 * A free LinkedIn account can add a note to a request only a few times a month, so requests go without a note
 * unless the admin writes one. When LinkedIn says the limit is reached, requests wait 12 hours.
 */

const WORK_FROM = 9;
const WORK_TO = 20; // requests and first DMs only between 9:00 and 20:00 in the admin's time zone
const RELATIONS_EVERY_MS = 30 * 60 * 1000;
const FIRST_DMS_PER_TURN = 5;

export interface InviteSettings { inviteOn: boolean; invitesPerDay: number; inviteNote: string; searches: string; searchPlace: string; firstDmOn: boolean; nextInviteAt: string | null; inviteError: string }

export async function getInviteSettings(): Promise<InviteSettings> {
  const r = (await db().query('SELECT * FROM li_settings WHERE id = 1')).rows[0] || {};
  return {
    inviteOn: !!r.invite_on, invitesPerDay: Number(r.invites_per_day ?? 20), inviteNote: r.invite_note || '', searches: r.searches || '',
    searchPlace: r.search_place || '', firstDmOn: r.first_dm_on !== false, nextInviteAt: r.next_invite_at ? new Date(r.next_invite_at).toISOString() : null, inviteError: r.invite_error || '',
  };
}

export async function saveInviteSettings(p: Partial<InviteSettings>): Promise<InviteSettings> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  const put = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (p.inviteOn !== undefined) put('invite_on', !!p.inviteOn);
  if (p.invitesPerDay !== undefined) put('invites_per_day', Math.max(1, Math.min(200, Math.round(Number(p.invitesPerDay) || 20))));
  if (p.inviteNote !== undefined) put('invite_note', String(p.inviteNote).slice(0, 300));
  if (p.searches !== undefined) put('searches', String(p.searches).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 30).join('\n'));
  if (p.searchPlace !== undefined) {
    put('search_place', String(p.searchPlace).trim().slice(0, 100));
    put('place_ids', ''); // looked up again
    put('search_cursors', '{}');
  }
  if (p.firstDmOn !== undefined) put('first_dm_on', !!p.firstDmOn);
  if (sets.length) await db().query(`UPDATE li_settings SET ${sets.join(', ')} WHERE id = 1`, vals);
  return getInviteSettings();
}

function hourIn(zone: string, at: Date): number {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(at));
  } catch {
    return at.getUTCHours();
  }
}
const inWork = (zone: string, at: Date) => { const h = hourIn(zone, at); return h >= WORK_FROM && h < WORK_TO; };

/** The minutes until the next request: the working day shared by the number a day, give or take 40%. */
export function gapMinutes(perDay: number, random: number): number {
  const avg = ((WORK_TO - WORK_FROM) * 60) / Math.max(1, perDay);
  return Math.max(3, Math.round(avg * (0.6 + 0.8 * random)));
}

const firstName = (name: string) => (name || '').trim().split(/\s+/)[0] || '';

/** More people from the next search (one page of 10), kept as "found". */
async function findMore(s: { key: string; dsn: string; accountId: string }, inv: InviteSettings): Promise<number> {
  const searches = inv.searches.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!searches.length) throw new Error('Add at least one search (for example "real estate broker") for the connection requests.');
  const row = (await db().query('SELECT place_ids, search_next, search_cursors FROM li_settings WHERE id = 1')).rows[0] || {};
  let placeIds: string[] = String(row.place_ids || '').split(',').filter((x) => /^\d+$/.test(x));
  if (inv.searchPlace && !row.place_ids) {
    placeIds = await liOutside.api.placeIds({ dsn: s.dsn, key: s.key }, s.accountId, inv.searchPlace);
    await db().query('UPDATE li_settings SET place_ids = $1 WHERE id = 1', [placeIds.join(',') || '-']);
  }
  let cursors: Record<string, string> = {};
  try { cursors = JSON.parse(row.search_cursors || '{}'); } catch { cursors = {}; }
  const index = (Number(row.search_next) || 0) % searches.length;
  const search = searches[index];
  const page = await liOutside.api.searchPeople({ dsn: s.dsn, key: s.key }, s.accountId, search, placeIds, cursors[search] || '');
  let added = 0;
  for (const p of page.items) {
    if (/DISTANCE_1|SELF/.test(p.network_distance)) continue;
    const r = await db().query(
      `INSERT INTO li_invites (person_id, name, headline, location, profile_url, search) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (person_id) DO NOTHING`,
      [p.id, p.name.slice(0, 200), p.headline.slice(0, 300), p.location.slice(0, 120), p.profile_url.slice(0, 300), search]
    );
    added += r.rowCount || 0;
  }
  cursors[search] = page.cursor; // the end of a search starts it over from the first page
  await db().query('UPDATE li_settings SET search_next = $1, search_cursors = $2 WHERE id = 1', [index + 1, JSON.stringify(cursors)]);
  return added;
}

/** One connection request when its time has come. */
export async function inviteTick(now = new Date()): Promise<string> {
  const [s, inv] = await Promise.all([liSettings(), getInviteSettings()]);
  if (!inv.inviteOn) return 'off';
  if (!s.key || !s.dsn || !s.accountId) return 'not connected';
  if (inv.nextInviteAt && new Date(inv.nextInviteAt) > now) return 'waiting';
  if (!inWork(s.timeZone, now)) return 'night';
  const sent = Number((await db().query(`SELECT count(*)::int AS n FROM li_invites WHERE invited_at > $1`, [new Date(now.getTime() - 24 * 3600 * 1000).toISOString()])).rows[0]?.n) || 0;
  const later = (min: number, error = '') => db().query('UPDATE li_settings SET next_invite_at = $1, invite_error = $2 WHERE id = 1', [new Date(now.getTime() + min * 60000).toISOString(), error]);
  if (sent >= inv.invitesPerDay) {
    await later(60);
    return 'enough today';
  }
  try {
    let next = (await db().query(`SELECT * FROM li_invites WHERE state = 'found' ORDER BY created_at, person_id LIMIT 1`)).rows[0];
    for (let tries = 0; !next && tries < 3; tries++) {
      await findMore(s, inv);
      next = (await db().query(`SELECT * FROM li_invites WHERE state = 'found' ORDER BY created_at, person_id LIMIT 1`)).rows[0];
    }
    if (!next) {
      await later(6 * 60, 'The searches found nobody new. Add or change a search.');
      return 'nobody';
    }
    const note = inv.inviteNote.replace(/\{first_name\}/g, firstName(next.name)).trim();
    try {
      await liOutside.api.invite({ dsn: s.dsn, key: s.key }, s.accountId, next.person_id, note);
      await db().query(`UPDATE li_invites SET state = 'sent', invited_at = $2, error = '' WHERE person_id = $1`, [next.person_id, now.toISOString()]);
    } catch (err) {
      const e = err as LiError;
      if (/cannot_resend_yet|limit/i.test(e.type || '') || e.status === 429) {
        await later(12 * 60, 'LinkedIn says the request limit is reached for now. Requests wait 12 hours.');
        return 'limit';
      }
      const skip = /already_connected|already_invited|cannot_invite/i.test(e.type || '');
      await db().query(`UPDATE li_invites SET state = $2, error = $3 WHERE person_id = $1`, [next.person_id, skip ? 'skipped' : 'failed', (e.message || '').slice(0, 300)]);
    }
    await later(gapMinutes(inv.invitesPerDay, liOutside.random()));
    return 'sent';
  } catch (err) {
    await later(60, (err instanceof Error ? err.message : 'The requests could not go.').slice(0, 300));
    return 'error';
  }
}

export function firstDmPrompt(signer: string): string {
  return [
    `You are ${signer}, founder of Greatodeal, a software company that builds AI receptionists: assistants that answer a business's calls, website chat and WhatsApp in seconds, day and night, take bookings and follow up every lead, trained on the business's own website.`,
    'This person just accepted your LinkedIn connection request. Write your first message.',
    'How: 2 to 4 short sentences, like a busy founder. Thank them for connecting. Use one real detail from their headline (their company or what they do). Ask one simple question about how their business answers calls or messages after hours or on busy days. Offer to make them a free demo trained on their own website, so they can call it and hear it.',
    'Plain words. No emojis, no markdown, no "I hope this message finds you well", no links. Never invent facts, clients or numbers. Never say you are an AI or a bot, and never claim to be human.',
    'Answer with the message only.',
  ].join('\n');
}

/** New connections from our requests, and the first DM to each (in working hours). */
export async function acceptTick(now = new Date(), force = false): Promise<{ accepted: number; messaged: number }> {
  const [s, inv] = await Promise.all([liSettings(), getInviteSettings()]);
  const out = { accepted: 0, messaged: 0 };
  if (!inv.inviteOn || !s.key || !s.dsn || !s.accountId) return out;
  const row = (await db().query('SELECT relations_at FROM li_settings WHERE id = 1')).rows[0] || {};
  if (!force && row.relations_at && now.getTime() - new Date(row.relations_at).getTime() < RELATIONS_EVERY_MS) return out;
  await db().query('UPDATE li_settings SET relations_at = $1 WHERE id = 1', [now.toISOString()]);
  const a = { dsn: s.dsn, key: s.key };
  try {
    const rel = await liOutside.api.relations(a, s.accountId, 100);
    const ids = rel.map((r) => String(r.member_id || '')).filter(Boolean);
    if (ids.length) {
      const r = await db().query(`UPDATE li_invites SET state = 'accepted', accepted_at = $2 WHERE state = 'sent' AND person_id = ANY($1::text[])`, [ids, now.toISOString()]);
      out.accepted = r.rowCount || 0;
    }
  } catch (err) {
    await db().query('UPDATE li_settings SET invite_error = $1 WHERE id = 1', [(err instanceof Error ? err.message : 'Connections could not be read.').slice(0, 300)]);
    return out;
  }
  if (!inv.firstDmOn || !inWork(s.timeZone, now)) return out;
  const { rows } = await db().query(`SELECT * FROM li_invites WHERE state = 'accepted' ORDER BY accepted_at LIMIT ${FIRST_DMS_PER_TURN}`);
  const signer = (await db().query('SELECT signer FROM deal_settings WHERE id = 1')).rows[0]?.signer || 'Zia Shafique';
  for (const p of rows) {
    try {
      const text = String(await liOutside.write(firstDmPrompt(signer), `THEIR NAME: ${p.name}\nTHEIR HEADLINE: ${p.headline}\nTHEIR LOCATION: ${p.location}`)).trim().replace(/^"|"$/g, '').slice(0, 1500);
      if (!text) continue;
      const { chatId, messageId } = await liOutside.api.startChat(a, s.accountId, p.person_id, text);
      await db().query(
        `INSERT INTO li_chats (chat_id, person_id, name, headline, location, profile_url, we_started, last_at) VALUES ($1, $2, $3, $4, $5, $6, true, $7)
         ON CONFLICT (chat_id) DO UPDATE SET we_started = true`,
        [chatId, p.person_id, p.name, p.headline, p.location, p.profile_url, now.toISOString()]
      );
      if (messageId) {
        await db().query(`INSERT INTO li_messages (message_id, chat_id, from_us, text, at) VALUES ($1, $2, true, $3, $4) ON CONFLICT (message_id) DO NOTHING`, [messageId, chatId, text, now.toISOString()]);
      }
      await db().query(`UPDATE li_invites SET state = 'messaged', chat_id = $2, error = '' WHERE person_id = $1`, [p.person_id, chatId]);
      out.messaged += 1;
    } catch (err) {
      await db().query(`UPDATE li_invites SET error = $2 WHERE person_id = $1`, [p.person_id, (err instanceof Error ? err.message : 'The first message could not go.').slice(0, 300)]);
    }
  }
  return out;
}

export async function outreachOverview() {
  const inv = await getInviteSettings();
  const counts = (await db().query(`SELECT state, count(*)::int AS n FROM li_invites GROUP BY state`)).rows;
  const by: Record<string, number> = {};
  for (const c of counts) by[c.state] = c.n;
  const sent24 = Number((await db().query(`SELECT count(*)::int AS n FROM li_invites WHERE invited_at > now() - interval '24 hours'`)).rows[0]?.n) || 0;
  const recent = (await db().query(`SELECT person_id, name, headline, location, profile_url, state, invited_at, accepted_at, error FROM li_invites WHERE state <> 'found' ORDER BY COALESCE(accepted_at, invited_at) DESC NULLS LAST LIMIT 30`)).rows;
  return { settings: inv, counts: by, sentToday: sent24, recent };
}
