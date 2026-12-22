import { db } from '../../config/pg';

/**
 * Growth plan: the week-by-week numbers of the sales funnel, from first message to paid client.
 *
 * Counted from the data by itself: emails sent (first + follow-up), LinkedIn messages and connection requests we sent,
 * replies (email and LinkedIn), demos sent, calls where somebody talked, meetings asked for, pilots started and deals
 * won. Typed by the admin each week, on top: videos posted, and anything done outside the system (a meeting at an
 * event, a client from a friend).
 *
 * Weeks run Monday to Sunday in Pakistan time (UTC+5, no summer time).
 */

const PKT_MS = 5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const WEEK_MS = 7 * DAY_MS;
export const WEEKS_SHOWN = 8;

export const STEPS = ['messages', 'replies', 'demos', 'meetings', 'pilots', 'clients'] as const;
export type Step = (typeof STEPS)[number];
export type TargetKey = Step | 'liRequests' | 'videos';
export type Targets = Record<TargetKey, number>;

export const DEFAULT_TARGETS: Targets = {
  messages: 300,
  replies: 25,
  demos: 15,
  meetings: 5,
  pilots: 2,
  clients: 1,
  liRequests: 125,
  videos: 3,
};

const MANUAL = ['liRequests', 'videos', 'meetings', 'pilots', 'clients'] as const;
type ManualKey = (typeof MANUAL)[number];
const COLUMN: Record<ManualKey, string> = { liRequests: 'li_requests', videos: 'videos', meetings: 'meetings', pilots: 'pilots', clients: 'clients' };

export interface Week {
  start: string; // YYYY-MM-DD, a Monday
  current: boolean;
  auto: { emails: number; liSent: number; replies: number; demos: number; calls: number; meetings: number; pilots: number; clients: number; liRequests: number };
  manual: Record<ManualKey, number> & { note: string };
  funnel: Record<Step, number>;
}

export interface Tip {
  step: Step | 'start' | 'ok';
  text: string;
}

export const TIPS: Record<Tip['step'], string> = {
  start: 'Nothing sent yet. Switch on Autopilot on Find Companies, connect LinkedIn DMs, and send your first 20 LinkedIn requests today.',
  messages: 'Too few messages. Add more places to Autopilot and do your LinkedIn requests every day: everything after this depends on volume.',
  replies: 'Messages go out but few people answer. Change the first email and the first LinkedIn DM (try the other version in the Marketing kit).',
  demos: 'People answer but few get a demo. Offer the ready demo in every answer and make it the same day.',
  meetings: 'Demos are sent but few calls follow. Follow up within 2 days: "did you try it?" on LinkedIn, then the AI call.',
  pilots: 'Calls happen but nobody starts a pilot. Offer the free 7-day pilot on the call itself, on their real number or website.',
  clients: 'Pilots start but nobody pays. Talk to them on day 5 of the pilot, show what the AI answered, and send the price that day.',
  ok: 'On track this week. Keep the daily routine going.',
};

/** Monday 00:00 Pakistan time of the week that holds `at`, as a UTC instant, and its date. */
export function weekStartOf(at: Date): { date: string; instant: Date } {
  const shifted = new Date(at.getTime() + PKT_MS);
  const back = (shifted.getUTCDay() + 6) % 7; // days since Monday
  const day = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - back * DAY_MS;
  return { date: new Date(day).toISOString().slice(0, 10), instant: new Date(day - PKT_MS) };
}

const isMonday = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 1;

const count = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1_000_000) : null;
};

async function settingsRow(): Promise<{ targets: Targets; checks: string[]; startedOn: string | null }> {
  const r = (await db().query(`SELECT targets, checks, to_char(started_on, 'YYYY-MM-DD') AS started_on FROM growth_settings WHERE id = 1`)).rows[0] || {};
  const saved = (r.targets && typeof r.targets === 'object' ? r.targets : {}) as Partial<Targets>;
  const targets = { ...DEFAULT_TARGETS };
  for (const k of Object.keys(DEFAULT_TARGETS) as TargetKey[]) {
    const n = count(saved[k]);
    if (n !== null) targets[k] = n;
  }
  return { targets, checks: Array.isArray(r.checks) ? (r.checks as unknown[]).filter((c): c is string => typeof c === 'string') : [], startedOn: r.started_on || null };
}

/** One count per week bucket (0 = the oldest week shown). */
async function perWeek(sql: string, from: Date, to: Date): Promise<number[]> {
  const out = new Array(WEEKS_SHOWN).fill(0);
  const rows = (await db().query(sql, [from.toISOString(), to.toISOString()])).rows;
  for (const r of rows) {
    const b = Number(r.b);
    if (b >= 0 && b < WEEKS_SHOWN) out[b] += Number(r.n) || 0;
  }
  return out;
}

const bucket = (col: string) => `floor(extract(epoch from (${col} - $1::timestamptz)) / ${WEEK_MS / 1000})::int`;

/** The last WEEKS_SHOWN weeks, newest first. */
export async function weeks(now = new Date()): Promise<Week[]> {
  const thisWeek = weekStartOf(now);
  const from = new Date(thisWeek.instant.getTime() - (WEEKS_SHOWN - 1) * WEEK_MS);
  const to = new Date(thisWeek.instant.getTime() + WEEK_MS);

  const [emails, liSent, mailReplies, liReplies, demos, calls] = await Promise.all([
    perWeek(`SELECT ${bucket('sent_at')} AS b, count(*)::int AS n FROM company_emails
             WHERE status = 'sent' AND sent_at >= $1 AND sent_at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('at')} AS b, count(*)::int AS n FROM li_messages
             WHERE from_us AND at >= $1 AND at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('replied_at')} AS b, count(*)::int AS n FROM companies
             WHERE replied_at >= $1 AND replied_at < $2 GROUP BY 1`, from, to),
    // a LinkedIn reply: a chat we started where they wrote back that week (one per chat per week)
    perWeek(`SELECT ${bucket('m.at')} AS b, count(DISTINCT m.chat_id)::int AS n
             FROM li_messages m JOIN li_chats c ON c.chat_id = m.chat_id
             WHERE NOT m.from_us AND c.we_started AND m.at >= $1 AND m.at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('demo_sent_at')} AS b, count(*)::int AS n FROM company_calls
             WHERE demo_sent_at >= $1 AND demo_sent_at < $2 GROUP BY 1`, from, to),
    // a call where somebody really talked: our own calls (auto or by hand), done, 30 seconds or more
    perWeek(`SELECT ${bucket('COALESCE(started_at, created_at)')} AS b, count(*)::int AS n FROM company_calls
             WHERE mode IN ('auto', 'hand') AND status = 'done' AND seconds >= 30
               AND COALESCE(started_at, created_at) >= $1 AND COALESCE(started_at, created_at) < $2 GROUP BY 1`, from, to),
  ]);
  const [meetMail, meetLi, pilots, clients, liRequests] = await Promise.all([
    perWeek(`SELECT ${bucket('created_at')} AS b, count(*)::int AS n FROM deal_answers
             WHERE intent = 'meeting' AND created_at >= $1 AND created_at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('created_at')} AS b, count(*)::int AS n FROM li_replies
             WHERE intent = 'meeting' AND created_at >= $1 AND created_at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('pilot_at')} AS b, count(*)::int AS n FROM deals WHERE pilot_at >= $1 AND pilot_at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('won_at')} AS b, count(*)::int AS n FROM deals WHERE won_at >= $1 AND won_at < $2 GROUP BY 1`, from, to),
    perWeek(`SELECT ${bucket('invited_at')} AS b, count(*)::int AS n FROM li_invites WHERE invited_at >= $1 AND invited_at < $2 GROUP BY 1`, from, to),
  ]);

  const typed = new Map<string, Record<string, unknown>>();
  const rows = (await db().query(
    `SELECT to_char(week_start, 'YYYY-MM-DD') AS start, li_requests, videos, meetings, pilots, clients, note
     FROM growth_weeks WHERE week_start >= $1::date AND week_start <= $2::date`,
    [new Date(from.getTime() + PKT_MS).toISOString().slice(0, 10), thisWeek.date],
  )).rows;
  for (const r of rows) typed.set(r.start as string, r);

  const out: Week[] = [];
  for (let b = WEEKS_SHOWN - 1; b >= 0; b--) {
    const start = new Date(from.getTime() + b * WEEK_MS + PKT_MS).toISOString().slice(0, 10);
    const t = typed.get(start) || {};
    const manual = {
      liRequests: Number(t.li_requests) || 0,
      videos: Number(t.videos) || 0,
      meetings: Number(t.meetings) || 0,
      pilots: Number(t.pilots) || 0,
      clients: Number(t.clients) || 0,
      note: typeof t.note === 'string' ? t.note : '',
    };
    const auto = {
      emails: emails[b], liSent: liSent[b], replies: mailReplies[b] + liReplies[b], demos: demos[b], calls: calls[b],
      meetings: meetMail[b] + meetLi[b], pilots: pilots[b], clients: clients[b], liRequests: liRequests[b],
    };
    out.push({
      start,
      current: b === WEEKS_SHOWN - 1,
      auto,
      manual,
      funnel: {
        messages: auto.emails + auto.liSent,
        replies: auto.replies,
        demos: auto.demos,
        meetings: auto.calls + auto.meetings + manual.meetings,
        pilots: auto.pilots + manual.pilots,
        clients: auto.clients + manual.clients,
      },
    });
  }
  return out;
}

/**
 * The one step to fix now, from the last two weeks together (this week counts for the days gone so far).
 * A step is weak when fewer people go through it than the targets expect; the weakest one is named.
 */
export function tipFor(recent: Week[], targets: Targets, now = new Date()): Tip {
  const [cur, prev] = recent;
  if (!cur) return { step: 'start', text: TIPS.start };
  const sum = (s: Step) => cur.funnel[s] + (prev ? prev.funnel[s] : 0);
  if (STEPS.every((s) => sum(s) === 0)) return { step: 'start', text: TIPS.start };

  const gone = Math.min(1, Math.max(1 / 7, (now.getTime() - weekStartOf(now).instant.getTime()) / WEEK_MS));
  const weeksCounted = (prev ? 1 : 0) + gone;
  if (sum('messages') < 0.5 * targets.messages * weeksCounted) return { step: 'messages', text: TIPS.messages };

  let worst: { step: Step; score: number } | null = null;
  for (let i = 1; i < STEPS.length; i++) {
    const before = sum(STEPS[i - 1]);
    const need = STEPS[i] === 'pilots' || STEPS[i] === 'clients' ? 1 : 3; // too few to judge a rate
    if (before < need || !targets[STEPS[i - 1]] || !targets[STEPS[i]]) continue;
    const score = sum(STEPS[i]) / before / (targets[STEPS[i]] / targets[STEPS[i - 1]]);
    // a big leak early in the funnel is fixed first: every step after it waits on it
    if (score < 0.6) return { step: STEPS[i], text: TIPS[STEPS[i]] };
    if (score < 1 && (!worst || score < worst.score)) worst = { step: STEPS[i], score };
  }
  return worst ? { step: worst.step, text: TIPS[worst.step] } : { step: 'ok', text: TIPS.ok };
}

export async function growthOverview(now = new Date()) {
  const [list, s, pipe] = await Promise.all([
    weeks(now),
    settingsRow(),
    db().query(
      `SELECT
         (SELECT count(*)::int FROM companies WHERE result = 'replied') AS talking,
         (SELECT count(*)::int FROM companies WHERE result = 'meeting') + (SELECT count(*)::int FROM li_chats WHERE stage = 'meeting') AS meeting,
         (SELECT count(*)::int FROM companies WHERE result = 'won') + (SELECT count(*)::int FROM li_chats WHERE stage = 'won') AS won,
         (SELECT count(*)::int FROM company_calls WHERE demo_state IN ('ready', 'approved')) AS demos_waiting`,
    ),
  ]);
  const p = pipe.rows[0] || {};
  return {
    weeks: list,
    targets: s.targets,
    checks: s.checks,
    startedOn: s.startedOn,
    tip: tipFor(list, s.targets, now),
    pipeline: { talking: Number(p.talking) || 0, meeting: Number(p.meeting) || 0, won: Number(p.won) || 0, demosWaiting: Number(p.demos_waiting) || 0 },
  };
}

/** The numbers the admin types for one week. Only this week and earlier ones. */
export async function saveWeek(start: string, input: Record<string, unknown>, now = new Date()): Promise<void> {
  if (!isMonday(start)) throw new Error('Pick a week (its Monday).');
  if (start > weekStartOf(now).date) throw new Error('That week has not started yet.');
  const sets: string[] = [];
  const params: unknown[] = [start];
  for (const k of MANUAL) {
    if (input[k] === undefined) continue;
    const n = count(input[k]);
    if (n === null) throw new Error('Numbers must be 0 or more.');
    params.push(n);
    sets.push(`${COLUMN[k]} = $${params.length}`);
  }
  if (typeof input.note === 'string') {
    params.push(input.note.slice(0, 2000));
    sets.push(`note = $${params.length}`);
  }
  if (!sets.length) return;
  await db().query(`INSERT INTO growth_weeks (week_start) VALUES ($1::date) ON CONFLICT (week_start) DO NOTHING`, [start]);
  await db().query(`UPDATE growth_weeks SET ${sets.join(', ')}, updated_at = now() WHERE week_start = $1::date`, params);
}

export async function saveTargets(input: Record<string, unknown>): Promise<Targets> {
  const { targets } = await settingsRow();
  for (const k of Object.keys(DEFAULT_TARGETS) as TargetKey[]) {
    if (input[k] === undefined) continue;
    const n = count(input[k]);
    if (n === null) throw new Error('Targets must be 0 or more.');
    targets[k] = n;
  }
  await db().query(`UPDATE growth_settings SET targets = $1::jsonb WHERE id = 1`, [JSON.stringify(targets)]);
  return targets;
}

/** The 30-day plan's ticked steps. The first tick starts the plan's clock. */
export async function saveChecks(checks: unknown, now = new Date()): Promise<string[]> {
  if (!Array.isArray(checks)) throw new Error('A list of steps is needed.');
  const clean = Array.from(new Set(checks.filter((c): c is string => typeof c === 'string' && /^[a-z0-9-]{1,40}$/.test(c)))).slice(0, 200);
  await db().query(
    `UPDATE growth_settings SET checks = $1::jsonb, started_on = COALESCE(started_on, CASE WHEN $2::int > 0 THEN $3::date END) WHERE id = 1`,
    [JSON.stringify(clean), clean.length, new Date(now.getTime() + PKT_MS).toISOString().slice(0, 10)],
  );
  return clean;
}

/** The plan's clock starts again (and the ticks are cleared). */
export async function restartPlan(): Promise<void> {
  await db().query(`UPDATE growth_settings SET checks = '[]'::jsonb, started_on = NULL WHERE id = 1`);
}
