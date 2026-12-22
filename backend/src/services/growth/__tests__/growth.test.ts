import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { DEFAULT_TARGETS, TIPS, Week, growthOverview, restartPlan, saveChecks, saveTargets, saveWeek, tipFor, weekStartOf } from '../growth';

// The growth plan's weekly numbers against a real PostgreSQL engine inside the test. Every company is invented.

let lite: PGlite;
let db: Db;

// Tuesday 22 Dec 2026, 3 pm in Pakistan. Its week starts Monday 21 Dec 00:00 PKT = Sunday 20 Dec 19:00 UTC.
const NOW = new Date('2026-12-22T10:00:00Z');

const week = (funnel: Partial<Week['funnel']>): Week => ({
  start: '2026-12-21',
  current: true,
  auto: { emails: 0, liSent: 0, replies: 0, demos: 0, calls: 0, meetings: 0, pilots: 0, clients: 0, liRequests: 0 },
  manual: { liRequests: 0, videos: 0, meetings: 0, pilots: 0, clients: 0, note: '' },
  funnel: { messages: 0, replies: 0, demos: 0, meetings: 0, pilots: 0, clients: 0, ...funnel },
});

test('weeks start on Monday, Pakistan time', () => {
  assert.equal(weekStartOf(NOW).date, '2026-12-21');
  assert.equal(weekStartOf(NOW).instant.toISOString(), '2026-12-20T19:00:00.000Z');
  // Sunday 20 Dec 20:00 UTC is already Monday 01:00 in Pakistan
  assert.equal(weekStartOf(new Date('2026-12-20T20:00:00Z')).date, '2026-12-21');
  // Sunday 20 Dec 18:00 UTC is still Sunday 23:00 in Pakistan: the week before
  assert.equal(weekStartOf(new Date('2026-12-20T18:00:00Z')).date, '2026-12-14');
});

test('the tip names the weakest step', () => {
  const t = DEFAULT_TARGETS;
  assert.equal(tipFor([week({})], t, NOW).step, 'start');
  assert.equal(tipFor([week({ messages: 20, replies: 5 }), week({ messages: 40 })], t, NOW).step, 'messages');
  // plenty sent, almost nobody answers
  assert.equal(tipFor([week({ messages: 200, replies: 2 }), week({ messages: 300, replies: 3 })], t, NOW).step, 'replies');
  // answers come, demos do not
  assert.equal(tipFor([week({ messages: 300, replies: 30, demos: 1 }), week({ messages: 300, replies: 25 })], t, NOW).step, 'demos');
  // demos go out, no calls
  assert.equal(tipFor([week({ messages: 300, replies: 30, demos: 15 }), week({ messages: 300, replies: 25, demos: 15 })], t, NOW).step, 'meetings');
  // pilots but no paid client yet
  const full = { messages: 300, replies: 25, demos: 15, meetings: 6, pilots: 3, clients: 0 };
  assert.equal(tipFor([week(full), week(full)], t, NOW).step, 'clients');
  assert.equal(tipFor([week({ ...full, clients: 2 }), week({ ...full, clients: 1 })], t, NOW).step, 'ok');
  assert.equal(TIPS.ok.length > 0, true);
});

test('growth plan numbers', async (t) => {
  lite = new PGlite();
  db = {
    query: async (text, params) => {
      const r = await lite.query(text, params as any[]);
      return { rows: r.rows as any[], rowCount: r.affectedRows ?? 0 };
    },
    exec: async (sql) => { await lite.exec(sql); },
  };
  useDbForTests(db);
  forgetSchemaForTests();
  await ensureFinderSchema(db);

  let n = 0;
  const company = async (extra: Record<string, unknown> = {}) => {
    n++;
    const cols = ['name', 'unsub_token', ...Object.keys(extra)];
    const vals = [`Test Co ${n}`, `tok${n}`, ...Object.values(extra)];
    return (await db.query(`INSERT INTO companies (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals)).rows[0].id as number;
  };
  const email = async (companyId: number, kind: string, sentAt: string, status = 'sent') => {
    await db.query(`INSERT INTO company_emails (company_id, kind, track_id, status, sent_at) VALUES ($1, $2, $3, $4, $5)`, [companyId, kind, `tr${++n}`, status, sentAt]);
  };

  await t.test('counts this week and the week before, by Pakistan time', async () => {
    const a = await company({ replied_at: '2026-12-21T08:00:00Z', result: 'meeting' });
    const b = await company({ result: 'won' });
    const c = await company();
    await email(a, 'first', '2026-12-21T05:00:00Z'); // this week
    await email(a, 'followup', '2026-12-22T06:00:00Z'); // this week
    await email(b, 'first', '2026-12-20T18:30:00Z'); // Sunday 23:30 PKT: last week
    await email(c, 'first', '2026-12-22T07:00:00Z', 'sending'); // not sent yet: not counted

    await db.query(`INSERT INTO li_chats (chat_id, name, we_started, stage) VALUES ('ch1', 'Test Person', true, 'won'), ('ch2', 'Other Person', false, 'talking')`);
    await db.query(`INSERT INTO li_messages (message_id, chat_id, from_us, text, at) VALUES
      ('m1', 'ch1', true, 'hi', '2026-12-21T04:00:00Z'),
      ('m2', 'ch1', false, 'hello', '2026-12-21T05:00:00Z'),
      ('m3', 'ch1', false, 'tell me more', '2026-12-21T06:00:00Z'),
      ('m4', 'ch2', false, 'they started this one', '2026-12-21T06:00:00Z')`);

    await db.query(`INSERT INTO company_calls (company_id, mode, status, seconds, started_at, demo_sent_at) VALUES
      ($1, 'auto', 'done', 95, '2026-12-21T07:00:00Z', '2026-12-21T09:00:00Z'),
      ($1, 'auto', 'done', 10, '2026-12-21T07:30:00Z', NULL),
      ($2, 'test', 'done', 120, '2026-12-21T07:30:00Z', NULL),
      ($2, 'hand', 'done', 60, '2026-12-15T07:30:00Z', NULL)`, [a, b]);

    const o = await growthOverview(NOW);
    assert.equal(o.weeks.length, 8);
    const [cur, prev] = o.weeks;
    assert.equal(cur.start, '2026-12-21');
    assert.equal(cur.current, true);
    assert.equal(prev.start, '2026-12-14');
    assert.equal(o.weeks[7].start, '2026-11-02');
    assert.deepEqual(cur.auto, { emails: 2, liSent: 1, replies: 2, demos: 1, calls: 1, meetings: 0, pilots: 0, clients: 0, liRequests: 0 }); // 1 email reply + 1 LinkedIn chat
    assert.equal(cur.funnel.messages, 3);
    assert.deepEqual(prev.auto, { emails: 1, liSent: 0, replies: 0, demos: 0, calls: 1, meetings: 0, pilots: 0, clients: 0, liRequests: 0 });
    assert.deepEqual(o.pipeline, { talking: 0, meeting: 1, won: 2, demosWaiting: 0 });
    assert.deepEqual(o.targets, DEFAULT_TARGETS);
  });

  await t.test('typed numbers are kept per week and join the funnel', async () => {
    await saveWeek('2026-12-21', { liRequests: 40, videos: 2, meetings: 1, pilots: 1, note: 'good start' }, NOW);
    await saveWeek('2026-12-21', { clients: 1 }, NOW); // a second save keeps the first numbers
    const [cur] = (await growthOverview(NOW)).weeks;
    assert.deepEqual(cur.manual, { liRequests: 40, videos: 2, meetings: 1, pilots: 1, clients: 1, note: 'good start' });
    assert.equal(cur.funnel.meetings, 2); // 1 call + 1 meeting
    assert.equal(cur.funnel.pilots, 1);
    // pilots, wins, meetings and LinkedIn requests the system saw are counted by themselves, the typed ones on top
    await db.query(`INSERT INTO deals (demo_id, name, stage, pilot_at, won_at) VALUES (901, 'Auto Co', 'won', '2026-12-21T06:00:00Z', '2026-12-22T06:00:00Z')`);
    await db.query(`INSERT INTO li_invites (person_id, name, state, invited_at) VALUES ('p1', 'A', 'sent', '2026-12-21T06:00:00Z'), ('p2', 'B', 'found', NULL)`);
    await db.query(`INSERT INTO li_replies (chat_id, their_message_id, intent, created_at) VALUES ('ch1', 'm3', 'meeting', '2026-12-21T07:00:00Z')`);
    const [again] = (await growthOverview(NOW)).weeks;
    assert.deepEqual([again.auto.pilots, again.auto.clients, again.auto.liRequests, again.auto.meetings], [1, 1, 1, 1]);
    assert.deepEqual([again.funnel.pilots, again.funnel.clients, again.funnel.meetings], [2, 2, 3]);
    await assert.rejects(saveWeek('2026-12-22', { videos: 1 }, NOW), /Monday/);
    await assert.rejects(saveWeek('2026-12-28', { videos: 1 }, NOW), /not started/);
    await assert.rejects(saveWeek('2026-12-21', { videos: -1 }, NOW), /0 or more/);
  });

  await t.test('targets and the 30-day plan', async () => {
    const targets = await saveTargets({ messages: 500, replies: '40' });
    assert.equal(targets.messages, 500);
    assert.equal(targets.replies, 40);
    assert.equal(targets.demos, DEFAULT_TARGETS.demos);
    await assert.rejects(saveTargets({ demos: 'lots' }), /0 or more/);

    assert.deepEqual(await saveChecks(['w1-deploy', 'w1-deploy', 'bad step!', 'w1-niches'], NOW), ['w1-deploy', 'w1-niches']);
    let o = await growthOverview(NOW);
    assert.deepEqual(o.checks, ['w1-deploy', 'w1-niches']);
    assert.equal(o.startedOn, '2026-12-22');
    await saveChecks(['w1-deploy'], new Date('2026-12-25T10:00:00Z')); // the clock does not move
    assert.equal((await growthOverview(NOW)).startedOn, '2026-12-22');
    await restartPlan();
    o = await growthOverview(NOW);
    assert.deepEqual(o.checks, []);
    assert.equal(o.startedOn, null);
  });

  await lite.close();
});
