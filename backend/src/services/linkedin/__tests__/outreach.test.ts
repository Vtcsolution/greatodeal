import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { encryptSecret } from '../../companyFinder/secrets';
import { liOutside } from '../dmDesk';
import { LiError, LiPerson } from '../unipile';
import { acceptTick, gapMinutes, getInviteSettings, inviteTick, outreachOverview, saveInviteSettings } from '../outreach';

// LinkedIn requests and first DMs by themselves, against a real PostgreSQL engine. LinkedIn and the AI are fakes;
// every person is invented.

let lite: PGlite;
let db: Db;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

// 3 pm in Pakistan (working hours); 11 pm in Pakistan (night)
const DAY = new Date('2026-12-22T10:00:00Z');
const NIGHT = new Date('2026-12-22T18:00:00Z');
const later = (min: number) => new Date(DAY.getTime() + min * 60000);

const person = (id: string, name: string, distance = 'DISTANCE_2'): LiPerson => ({ id, name, headline: `Broker at ${name} Realty`, location: 'Dubai', profile_url: `https://linkedin.example/in/${id}`, network_distance: distance });
const searches: Array<{ keywords: string; places: string[]; cursor: string }> = [];
const invites: Array<{ id: string; note: string }> = [];
const chatsStarted: Array<{ id: string; text: string }> = [];
let inviteError: LiError | null = null;
let relations: string[] = [];

test('LinkedIn outreach', async (t) => {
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
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-outreach';

  const real = { ...liOutside, api: { ...liOutside.api } };
  liOutside.api = {
    ...liOutside.api,
    placeIds: async (_a, _acc, place) => (place === 'Dubai' ? ['106204383'] : []),
    searchPeople: async (_a, _acc, keywords, places, cursor = '') => {
      searches.push({ keywords, places, cursor });
      if (cursor === 'end') return { items: [], cursor: '' };
      return cursor
        ? { items: [person('ACo3', 'Omar Haddad')], cursor: 'end' }
        : { items: [person('ACo1', 'Layla Noor'), person('ACo2', 'Dev Kumar'), person('ACo9', 'Already Friend', 'DISTANCE_1')], cursor: 'c2' };
    },
    invite: async (_a, _acc, id, note) => {
      if (inviteError) throw inviteError;
      invites.push({ id, note });
      return `inv-${id}`;
    },
    relations: async () => relations.map((id) => ({ member_id: id, first_name: 'X', last_name: 'Y', headline: '', public_profile_url: '', created_at: null })),
    startChat: async (_a, _acc, id, text) => {
      chatsStarted.push({ id, text });
      return { chatId: `chat-${id}`, messageId: `msg-${id}` };
    },
  };
  liOutside.write = async (_system, user) => `Thanks for connecting. ${user.includes('Layla') ? 'How does Layla Noor Realty' : 'How does your team'} handle calls after hours? Happy to make you a free demo trained on your website.`;
  liOutside.random = () => 0.5;

  await t.test('nothing goes while it is off or LinkedIn is not connected', async () => {
    assert.equal(await inviteTick(DAY), 'off');
    await saveInviteSettings({ inviteOn: true });
    assert.equal(await inviteTick(DAY), 'not connected');
    await db.query(`UPDATE li_settings SET dsn = 'api1.example:13111', api_key = $1, account_id = 'acc1' WHERE id = 1`, [encryptSecret('test-key')]);
    assert.equal(await inviteTick(NIGHT), 'night');
  });

  await t.test('a request goes to the first person of the search, without a note, and the next waits its turn', async () => {
    await saveInviteSettings({ searches: 'real estate broker\n\n  property manager ', searchPlace: 'Dubai', invitesPerDay: 20 });
    assert.equal((await getInviteSettings()).searches, 'real estate broker\nproperty manager');
    assert.equal(await inviteTick(DAY), 'sent');
    assert.deepEqual(searches[0], { keywords: 'real estate broker', places: ['106204383'], cursor: '' });
    assert.deepEqual(invites, [{ id: 'ACo1', note: '' }]);
    assert.equal((await one(`SELECT count(*)::int AS n FROM li_invites WHERE person_id = 'ACo9'`)).n, 0); // already a connection
    const next = new Date((await getInviteSettings()).nextInviteAt!);
    assert.equal(Math.round((next.getTime() - DAY.getTime()) / 60000), gapMinutes(20, 0.5)); // 33 minutes for 20 a day
    assert.equal(await inviteTick(later(5)), 'waiting');
    assert.equal(await inviteTick(later(40)), 'sent');
    assert.equal(invites[1].id, 'ACo2');
  });

  await t.test('the next search page is used when the found people run out, with the note when one is written', async () => {
    await saveInviteSettings({ inviteNote: 'Hi {first_name}, glad to connect.' });
    assert.equal(await inviteTick(later(80)), 'sent');
    // the searches take turns: "property manager" brought nobody new, then page 2 of "real estate broker" did
    assert.deepEqual(searches.slice(-2).map((x) => [x.keywords, x.cursor]), [['property manager', ''], ['real estate broker', 'c2']]);
    assert.deepEqual(invites[2], { id: 'ACo3', note: 'Hi Omar, glad to connect.' });
  });

  await t.test('LinkedIn\'s limit makes the requests wait 12 hours; enough for the day waits an hour', async () => {
    await db.query(`INSERT INTO li_invites (person_id, name) VALUES ('ACo7', 'Nina Park')`);
    inviteError = Object.assign(new Error('limit'), { status: 422, type: 'errors/cannot_resend_yet' });
    assert.equal(await inviteTick(later(200)), 'limit');
    const s = await getInviteSettings();
    assert.equal(Math.round((new Date(s.nextInviteAt!).getTime() - later(200).getTime()) / 3600000), 12);
    assert.match(s.inviteError, /limit is reached/);
    assert.equal((await one(`SELECT state FROM li_invites WHERE person_id = 'ACo7'`)).state, 'found'); // tried again later
    inviteError = Object.assign(new Error('connected'), { status: 422, type: 'errors/already_connected' });
    await db.query(`UPDATE li_settings SET next_invite_at = NULL WHERE id = 1`);
    assert.equal(await inviteTick(later(210)), 'sent');
    assert.equal((await one(`SELECT state FROM li_invites WHERE person_id = 'ACo7'`)).state, 'skipped');
    inviteError = null;
    await saveInviteSettings({ invitesPerDay: 3 });
    await db.query(`UPDATE li_settings SET next_invite_at = NULL WHERE id = 1`);
    assert.equal(await inviteTick(later(220)), 'enough today');
  });

  await t.test('an accepted request gets the first DM from its profile, and the chat is ours for the DM desk', async () => {
    relations = ['ACo1', 'ACo-somebody-else'];
    const r = await acceptTick(later(230), true);
    assert.deepEqual(r, { accepted: 1, messaged: 1 });
    assert.equal(chatsStarted[0].id, 'ACo1');
    assert.match(chatsStarted[0].text, /Layla Noor Realty/);
    const chat = await one(`SELECT * FROM li_chats WHERE chat_id = 'chat-ACo1'`);
    assert.equal(chat.we_started, true);
    assert.equal(chat.name, 'Layla Noor');
    assert.equal((await one(`SELECT from_us FROM li_messages WHERE message_id = 'msg-ACo1'`)).from_us, true);
    assert.equal((await one(`SELECT state FROM li_invites WHERE person_id = 'ACo1'`)).state, 'messaged');
    // read again within 30 minutes: nothing new is asked
    assert.deepEqual(await acceptTick(later(240)), { accepted: 0, messaged: 0 });
    // at night the first DM waits
    relations = ['ACo2'];
    assert.deepEqual(await acceptTick(NIGHT, true), { accepted: 1, messaged: 0 });
    assert.equal((await one(`SELECT state FROM li_invites WHERE person_id = 'ACo2'`)).state, 'accepted');
    const o = await outreachOverview();
    assert.equal(o.counts.messaged, 1);
    assert.equal(o.counts.accepted, 1);
  });

  Object.assign(liOutside, real);
  await lite.close();
});
