import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { saveCallSettings } from '../../companyFinder/callAgent';
import { LiChat, LiMessage } from '../unipile';
import {
  editReply, holdReply, liOutside, liOverview, liPrompt, liSettings, liTick, pollChats, replyTime, saveLiSettings, sendDue, sendReply, setChat,
} from '../dmDesk';

// The LinkedIn DM desk against a real PostgreSQL engine inside the test. LinkedIn, the AI and the demo maker are
// fakes; every person is invented.

mongoose.set('bufferCommands', false);

let lite: PGlite;
let db: Db;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

// a small fake LinkedIn: chats and their messages
let chats: LiChat[] = [];
const messages: Record<string, LiMessage[]> = {};
const sent: Array<{ chat: string; text: string }> = [];
const asked: string[] = [];
let aiAnswers: Array<Record<string, unknown> | string> = [];
const aiCalls: Array<{ system: string; user: string }> = [];
const told: string[] = [];
const whatsapps: string[] = [];
const demos: any[] = [];

const at = (iso: string) => new Date(iso);
const NOW = at('2026-12-22T10:00:00Z');
let n = 0;
const msg = (from_us: boolean, text: string, iso: string): LiMessage => ({ id: `m${++n}`, text, timestamp: iso, is_sender: from_us ? 1 : 0 });
const chat = (id: string, name: string, person: string): LiChat => ({ id, account_id: 'acc1', attendee_provider_id: person, name, type: 0, timestamp: null, unread_count: 1 });

test('LinkedIn DMs', async (t) => {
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
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-linkedin';
  const real = { ...liOutside, api: { ...liOutside.api } };
  liOutside.api = {
    ...liOutside.api,
    accounts: async () => [{ id: 'acc1', name: 'Zia', type: 'LINKEDIN' }],
    chats: async () => chats,
    messages: async (_a, chatId, limit = 30) => (messages[chatId] || []).slice(-limit),
    profile: async (_a, _acc, person) => {
      asked.push(person);
      return person === 'p-harv'
        ? { first_name: 'Harvinder', last_name: 'Singh', headline: 'CEO and President at Bestica', location: 'Ottawa', public_identifier: 'harvinder', websites: ['bestica.example'],
          work_experience: [{ company: 'Bestica', position: 'CEO' }] }
        : { first_name: 'Jarek', headline: 'Founder' };
    },
    send: async (_a, _acc, chatId, text) => {
      sent.push({ chat: chatId, text });
      // just after the chat's last message (the test's own clock, never today's real time)
      const lastAt = Math.max(0, ...(messages[chatId] || []).map((x) => Date.parse(x.timestamp)));
      const m = msg(true, text, new Date(lastAt + 60_000).toISOString());
      messages[chatId].push(m);
      return m.id;
    },
    connectLink: async () => 'https://link.example/connect',
  };
  liOutside.write = async (system, user) => {
    aiCalls.push({ system, user });
    const a = aiAnswers.shift() ?? { reply: 'Thanks!', intent: 'other' };
    return typeof a === 'string' ? a : JSON.stringify(a);
  };
  liOutside.tell = async (title) => { told.push(title); };
  liOutside.whatsapp = async (text) => { whatsapps.push(text); };
  liOutside.demo = async (body) => { demos.push(body); return { id: 7, page: 'https://crm.example/c/bestica', link: 'https://crm.example/go/x', login: 'https://crm.example/login', email: body.email, password: 'pw-123', site: { pages: 9 } }; };
  liOutside.demoReady = async () => true;
  liOutside.random = () => 0.5;
  t.after(async () => {
    Object.assign(liOutside, real);
    useDbForTests(null);
    await lite.close();
  });

  await t.test('not connected: it says what to do and reads nothing', async () => {
    assert.equal(await pollChats(NOW), 0);
    assert.ok((await liSettings()).lastError.includes('not connected'));
  });

  await t.test('the key is kept encrypted; the account is found after signing in', async () => {
    await saveLiSettings({ dsn: 'https://api8.unipile.example:13851/', key: 'key-typed-by-admin', isOn: true });
    const row = await one('SELECT dsn, api_key FROM li_settings');
    assert.equal(row.dsn, 'api8.unipile.example:13851');
    assert.ok(!row.api_key.includes('key-typed'));
    const { findAccount } = require('../dmDesk');
    assert.deepEqual(await findAccount(), { id: 'acc1', name: 'Zia' });
    const s = await liSettings();
    assert.deepEqual([s.accountId, s.hasKey, s.delayMin, s.delayMax], ['acc1', true, 10, 55]);
  });

  await t.test('a random wait inside the range, moved into the allowed hours', async () => {
    const s = { delayMin: 10, delayMax: 55, hoursFrom: 0, hoursTo: 24, timeZone: 'Asia/Karachi' };
    assert.equal(replyTime(NOW, s, () => 0).getTime(), NOW.getTime() + 10 * 60_000);
    assert.equal(replyTime(NOW, s, () => 1).getTime(), NOW.getTime() + 55 * 60_000);
    // 3 am in Karachi with hours 9 to 23: it waits for 9 am Karachi (04:00 UTC), plus a little
    const night = replyTime(at('2026-12-21T22:00:00Z'), { ...s, hoursFrom: 9, hoursTo: 23 }, () => 0);
    assert.ok(night.getTime() >= at('2026-12-22T04:00:00Z').getTime() && night.getTime() < at('2026-12-22T04:30:00Z').getTime(), night.toISOString());
  });

  await t.test('someone answers our DM: the AI reads the profile and the chat, and the reply goes within the hour', async () => {
    chats = [chat('c-harv', 'Harvinder Singh', 'p-harv'), chat('c-them', 'Recruiter Bob', 'p-bob')];
    messages['c-harv'] = [
      msg(true, 'Hi Harvinder, saw Bestica is hiring. Is most of the effort in finding candidates or screening?', '2026-12-18T11:08:00Z'),
      msg(false, 'Screening mostly. What do you have in mind?', '2026-12-22T09:55:00Z'),
    ];
    messages['c-them'] = [msg(false, 'Hi, I have a great offer for you', '2026-12-22T09:50:00Z')]; // they wrote first: not ours
    aiAnswers = [{ reply: 'Fair question, Harvinder. We build an AI that screens every CV and ranks applicants against the job. Worth a 15-minute look?', intent: 'interested', summary: 'Screening is the pain.' }];
    assert.equal(await pollChats(NOW), 1);
    const r = await one(`SELECT * FROM li_replies WHERE chat_id = 'c-harv'`);
    assert.equal(r.state, 'waiting');
    assert.equal(new Date(r.send_at).getTime(), NOW.getTime() + 32.5 * 60_000, 'half way between 10 and 55 minutes');
    assert.ok(aiCalls[0].user.includes('CEO and President at Bestica') && aiCalls[0].user.includes('Screening mostly'));
    assert.ok(aiCalls[0].system.includes('Never say you are a bot') && aiCalls[0].system.includes('+923011060841'));
    assert.equal((await one(`SELECT count(*)::int AS n FROM li_replies WHERE chat_id = 'c-them'`)).n, 0, 'a chat they started is left alone');
    assert.deepEqual(asked, ['p-harv']);
    assert.ok(told.includes('Harvinder Singh replied on LinkedIn'));
    const c = await one(`SELECT * FROM li_chats WHERE chat_id = 'c-harv'`);
    assert.deepEqual([c.company, c.website, c.profile_url], ['Bestica', 'https://bestica.example', 'https://www.linkedin.com/in/harvinder']);
  });

  await t.test('nothing goes before its time; then it is sent and kept in the chat', async () => {
    assert.equal(await sendDue(NOW), 0);
    assert.equal(await sendDue(new Date(NOW.getTime() + 40 * 60_000)), 1);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.startsWith('Fair question, Harvinder'));
    assert.equal((await one(`SELECT state FROM li_replies WHERE chat_id = 'c-harv'`)).state, 'sent');
    // read again: our message is there, nothing new to answer
    assert.equal(await pollChats(new Date(NOW.getTime() + 45 * 60_000)), 0);
  });

  await t.test('they write twice before our reply goes: one new reply covers both', async () => {
    messages['c-harv'].push(msg(false, 'Do you work with staffing firms?', '2026-12-22T11:00:00Z'));
    aiAnswers = [{ reply: 'First draft', intent: 'question' }];
    await pollChats(at('2026-12-22T11:01:00Z'));
    messages['c-harv'].push(msg(false, 'We are about 40 recruiters.', '2026-12-22T11:03:00Z'));
    aiAnswers = [{ reply: 'Yes, staffing firms are a great fit, especially at 40 recruiters.', intent: 'question' }];
    await pollChats(at('2026-12-22T11:10:00Z'));
    const rows = (await db.query(`SELECT text, state FROM li_replies WHERE chat_id = 'c-harv' ORDER BY id`)).rows;
    assert.deepEqual(rows.map((r) => r.state), ['sent', 'skipped', 'waiting']);
    assert.ok(rows[2].text.includes('40 recruiters'));
  });

  await t.test('you answer in LinkedIn yourself: the waiting reply never goes', async () => {
    messages['c-harv'].push(msg(true, 'Typed by Zia himself', '2026-12-22T11:20:00Z'));
    await pollChats(at('2026-12-22T11:21:00Z'));
    const last = await one(`SELECT state, why FROM li_replies WHERE chat_id = 'c-harv' ORDER BY id DESC LIMIT 1`);
    assert.deepEqual([last.state, last.why], ['skipped', 'You answered in LinkedIn yourself.']);
  });

  await t.test('"is this a bot?": held for you, bell and WhatsApp', async () => {
    messages['c-harv'].push(msg(false, 'Wait, is this automated?', '2026-12-22T12:00:00Z'));
    aiAnswers = [{ reply: 'Ha, no...', intent: 'other', needs_human: true, why_human: 'They ask if this is automated.' }];
    await pollChats(at('2026-12-22T12:01:00Z'));
    const r = await one(`SELECT * FROM li_replies WHERE chat_id = 'c-harv' ORDER BY id DESC LIMIT 1`);
    assert.deepEqual([r.state, r.why, r.send_at], ['held', 'They ask if this is automated.', null]);
    assert.ok(told.includes('Harvinder Singh replied on LinkedIn: needs you'));
    assert.ok(whatsapps[0].includes('needs you'));
    // the admin writes it and sends it now
    assert.equal(await editReply(r.id, 'It is me, Zia. I use tools to keep up with messages, but I read everything.'), true);
    assert.equal(await sendReply(r.id, at('2026-12-22T12:05:00Z'), true), '');
    assert.ok(sent[sent.length - 1].text.startsWith('It is me, Zia'));
  });

  await t.test('they want a demo: made from their website, the login goes in the chat after your OK', async () => {
    await saveCallSettings({ demoAuto: false });
    messages['c-harv'].push(msg(false, 'Sure, show me a demo. Send it to harv@bestica.example', '2026-12-22T13:00:00Z'));
    aiAnswers = [
      { reply: 'Great, building it now.', intent: 'demo', wants_demo: true, email: 'harv@bestica.example', website: '' },
      { reply: 'Here it is: https://crm.example/c/bestica (sign in harv@bestica.example / pw-123). It already knows Bestica.', intent: 'demo' },
    ];
    await pollChats(at('2026-12-22T13:01:00Z'));
    assert.equal(demos.length, 1);
    assert.deepEqual([demos[0].email, demos[0].website, demos[0].require_site], ['harv@bestica.example', 'https://bestica.example', true]);
    assert.ok(aiCalls[aiCalls.length - 1].user.includes('THE DEMO IS READY') && aiCalls[aiCalls.length - 1].user.includes('pw-123'));
    const r = await one(`SELECT * FROM li_replies WHERE chat_id = 'c-harv' ORDER BY id DESC LIMIT 1`);
    assert.equal(r.state, 'held');
    assert.ok(r.why.includes('Demos wait for your OK'));
    assert.ok(r.text.includes('crm.example/c/bestica'));
    const c = await one(`SELECT stage, demo_page, demo_data FROM li_chats WHERE chat_id = 'c-harv'`);
    assert.deepEqual([c.stage, c.demo_page], ['demo', 'https://crm.example/c/bestica']);
    assert.ok(!c.demo_data.includes('pw-123'), 'the login is kept encrypted');
  });

  await t.test('a paused chat sends nothing; the daily limit pushes the rest to later', async () => {
    chats = [chat('c-jarek', 'Jarek', 'p-jarek')];
    messages['c-jarek'] = [msg(true, 'Hi Jarek', '2026-12-20T07:02:00Z'), msg(false, 'Hi! Tell me more.', '2026-12-22T14:00:00Z')];
    aiAnswers = [{ reply: 'Sure, Jarek.', intent: 'interested' }];
    await pollChats(at('2026-12-22T14:01:00Z'));
    await setChat('c-jarek', { paused: true });
    assert.equal((await one(`SELECT state FROM li_replies WHERE chat_id = 'c-jarek'`)).state, 'held');
    await setChat('c-jarek', { paused: false });
    await db.query(`UPDATE li_replies SET state = 'waiting', send_at = $1 WHERE chat_id = 'c-jarek'`, ['2026-12-22T14:30:00Z']);
    await saveLiSettings({ dailyCap: 2 }); // two already went today
    assert.equal(await sendDue(at('2026-12-22T14:40:00Z')), 0);
    assert.equal(new Date((await one(`SELECT send_at FROM li_replies WHERE chat_id = 'c-jarek'`)).send_at).toISOString(), '2026-12-22T15:30:00.000Z');
    await saveLiSettings({ dailyCap: 60 });
    assert.equal(await sendDue(at('2026-12-22T15:31:00Z')), 1);
  });

  await t.test('switched off: nothing is read or sent; the admin page lists the chats', async () => {
    await saveLiSettings({ isOn: false });
    const before = sent.length;
    await liTick(at('2026-12-23T10:00:00Z'));
    assert.equal(sent.length, before);
    const o = await liOverview();
    assert.equal((o.settings as any).key, undefined, 'the key never goes to the page');
    assert.ok(o.chats.some((c: any) => c.chat_id === 'c-harv' && c.messages.length > 0));
    assert.equal(await holdReply(999), false);
    assert.ok(liPrompt('Zia', '923', '', '').includes('Zia, founder of Greatodeal'));
  });
});
