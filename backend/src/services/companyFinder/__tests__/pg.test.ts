import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { setAutopilot } from '../autopilot';
import { recordOpen, resolveClick, unsubscribeByToken, Mailer } from '../outreach';
import { markCompanyReplied, pgOutreachStore, queueCompanies, sendQueueTick, takeAutopilotReady, unqueueByIds } from '../pgOutreach';
import {
  addPlaceRow, createSearch, deleteCompanyRow, getSettingsRow, getStoredKeys, listEmailedRows, listPlaces, listToSend, pgCompanyStore,
  removeStoredKey, saveSettingsRow, saveStoredKey, setResultRow,
} from '../pgStore';
import { Page } from '../safeFetch';
import { siteReadTick } from '../siteWorker';
import { saveFound } from '../store';
import { FoundCompany } from '../types';

// The whole storage layer against a real PostgreSQL engine that runs inside
// the test (no server, nothing on disk). The mail sender and the websites are
// fakes, and every company is invented on a ".example" domain.

let lite: PGlite;
let db: Db;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const company = (name: string) => one('SELECT * FROM companies WHERE name = $1', [name]);

function fakeMailer(failWith = '') {
  const sent: Array<{ to: string; subject: string; text: string; html: string; inReplyTo?: string }> = [];
  const mailer: Mailer = {
    send: async (email) => {
      if (failWith) throw new Error(failWith);
      sent.push(email);
      return `msg-${sent.length}@greatodeal.example`;
    },
  };
  return { mailer, sent };
}

const found = (over: Partial<FoundCompany> & { name: string; sourceId: string }): FoundCompany => ({
  address: '1 High St', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: '', source: 'osm', ...over,
});

const FOUND: FoundCompany[] = [
  found({ name: 'Bright Smile Dental', website: 'https://www.brightsmile.example', sourceId: 'node/1' }),
  found({ name: 'Oak Lane Dental', website: 'https://oaklane.example', sourceId: 'node/2' }),
  found({ name: 'Zahnarzt Muster', website: 'https://zahnarzt-muster.example', town: 'Berlin', country: 'Germany', countryCode: 'de', sourceId: 'node/3' }),
  found({ name: 'No Site Dental', phone: '+44 113 496 0001', sourceId: 'node/4' }),
];

const PAGES: Record<string, string> = {
  'https://www.brightsmile.example': '<title>Bright Smile</title><a href="mailto:info@brightsmile.example">mail</a><script src="/wp-content/x.js"></script>',
  'https://oaklane.example': '<a href="/contact">Contact</a>',
  'https://oaklane.example/contact': 'Write to hello@oaklane.example <a href="https://wa.me/441134960002">wa</a>',
  'https://zahnarzt-muster.example': 'praxis@zahnarzt-muster.example',
};
const fakeSite = {
  getPage: async (url: string): Promise<Page | null> =>
    PAGES[url] !== undefined ? { status: 200, url, contentType: 'text/html', body: PAGES[url] } : { status: 404, url, contentType: 'text/html', body: '<html>' },
};

// A Tuesday morning in London, inside the best-time window.
const TUESDAY = new Date('2026-03-03T10:00:00Z');

test('PostgreSQL storage', async (t) => {
  lite = new PGlite();
  db = {
    query: async (text, params) => {
      const r = await lite.query(text, params as any[]);
      return { rows: r.rows as any[], rowCount: r.affectedRows ?? 0 };
    },
    exec: async (sql) => {
      await lite.exec(sql);
    },
  };
  useDbForTests(db);
  forgetSchemaForTests();
  t.after(async () => {
    useDbForTests(null);
    await lite.close();
  });

  let searchId = '';
  let ids: string[] = [];

  await t.test('tables are created once, and creating them again changes nothing', async () => {
    await ensureFinderSchema(db);
    forgetSchemaForTests();
    await ensureFinderSchema(db);
    assert.equal((await one('SELECT count(*)::int AS n FROM finder_migrations')).n, 11); // each step is recorded once
    const settings = await getSettingsRow();
    assert.equal(settings.autopilotOn, false, 'autopilot starts off');
    assert.equal(settings.followUpDays, 4);
  });

  await t.test('duplicates: searching again never adds a second row', async () => {
    searchId = await createSearch({ businessType: 'dental', town: 'Leeds', country: 'United Kingdom', radiusKm: 5, autopilot: false });
    await db.query('UPDATE company_searches SET lon = -1.55 WHERE id = $1', [Number(searchId)]);
    const meta = { businessType: 'dental', searchId };
    assert.deepEqual(await saveFound(pgCompanyStore, FOUND, meta), { added: 4, merged: 0 });
    assert.deepEqual(await saveFound(pgCompanyStore, FOUND, meta), { added: 0, merged: 4 });
    // Another source finds the same practice under its bare domain and adds a phone.
    const again = await saveFound(pgCompanyStore, [found({ name: 'Bright Smile', website: 'http://brightsmile.example/', phone: '+44 113 496 0000', source: 'tomtom', sourceId: 'tt-1' })], meta);
    assert.deepEqual(again, { added: 0, merged: 1 });
    assert.equal((await one('SELECT count(*)::int AS n FROM companies')).n, 4);
    const bright = await company('Bright Smile Dental');
    assert.equal(bright.phone, '+44 113 496 0000');
    assert.equal(bright.sources.length, 2);
    // The database itself refuses a second row for the same website.
    await assert.rejects(db.query(`INSERT INTO companies (name, domain_key, unsub_token) VALUES ('Copy', 'brightsmile.example', 'tok-copy')`));
  });

  await t.test('website reading fills in email, phone, WhatsApp and signals', async () => {
    await siteReadTick(fakeSite);
    const bright = await company('Bright Smile Dental');
    const oak = await company('Oak Lane Dental');
    assert.equal(bright.email, 'info@brightsmile.example');
    assert.equal(bright.site_status, 'read');
    assert.equal(bright.signals.platform, 'WordPress');
    assert.equal(bright.signals.liveChat, false);
    assert.equal(oak.email, 'hello@oaklane.example');
    assert.equal(oak.whatsapp, '441134960002');
    assert.equal((await company('No Site Dental')).site_status, 'no_website');
    ids = (await db.query('SELECT id FROM companies ORDER BY id')).rows.map((r) => String(r.id));
  });

  await t.test('a site that does not answer is marked and tried again later, not deleted', async () => {
    await db.query(`UPDATE companies SET site_status = 'pending' WHERE name = 'Oak Lane Dental'`);
    await siteReadTick({ getPage: async () => null });
    const oak = await company('Oak Lane Dental');
    assert.equal(oak.site_status, 'unreachable');
    assert.ok(oak.site_next_try_at > new Date());
    assert.equal(oak.email, 'hello@oaklane.example', 'what was found before is kept');
    // Not picked up again until the retry time has come.
    let asked = 0;
    await siteReadTick({ getPage: async () => { asked += 1; return null; } });
    assert.equal(asked, 0);
  });

  await t.test('lists and filters for the admin page', async () => {
    assert.equal((await listToSend('all', '', 1, 50)).total, 4);
    assert.equal((await listToSend('has_email', '', 1, 50)).total, 3);
    assert.equal((await listToSend('ready', '', 1, 50)).total, 2, 'the German company is not "ready"');
    assert.equal((await listToSend('no_email', '', 1, 50)).total, 1);
    assert.equal((await listToSend('all', 'oaklane', 1, 50)).total, 1);
    assert.equal((await listToSend('all', 'INFO@bright', 1, 50)).total, 1);
    assert.equal((await listToSend('all', '100%_', 1, 50)).total, 0, 'search text is not a pattern');
    const row = (await listToSend('all', 'oaklane', 1, 50)).rows[0];
    assert.equal(typeof row.id, 'string');
    assert.equal(row.unsubToken, undefined, 'the unsubscribe secret never leaves the server');
  });

  await t.test('keys are stored as given (encrypted by the caller) and can be replaced and removed', async () => {
    await saveStoredKey('tomtom', 'v1:aaa');
    await saveStoredKey('tomtom', 'v1:bbb');
    assert.deepEqual(await getStoredKeys(), [{ source: 'tomtom', secret: 'v1:bbb' }]);
    await removeStoredKey('tomtom');
    assert.deepEqual(await getStoredKeys(), []);
  });

  await t.test('queueing: Germany and companies without email are skipped', async () => {
    await saveSettingsRow({ subject: '', body: 'Hi {company}, see https://greatodeal.example/work\nZia', followUpBody: '', followUpDays: 4, postalAddress: '12 Sample Street, Lahore' });
    const queued = await queueCompanies(ids, { mode: 'now', followUp: true, by: 'admin' }, TUESDAY);
    assert.equal(queued.queued, 2);
    assert.equal(queued.skipped['Companies in Germany and Austria are never cold-emailed.'], 1);
    assert.equal(queued.skipped['No email address.'], 1);
    assert.equal((await listToSend('queued', '', 1, 50)).total, 2);
    assert.equal((await company('Bright Smile Dental')).time_zone, 'Europe/London');
  });

  await t.test('a failed send keeps its error, is not emailed, and can be retried', async () => {
    const failing = fakeMailer('Mailbox unavailable (550)');
    await sendQueueTick(failing.mailer, TUESDAY);
    const failedRow = await one(`SELECT * FROM companies WHERE send_state = 'failed'`);
    assert.ok(failedRow, 'one company is marked failed');
    assert.equal(failedRow.send_error, 'Mailbox unavailable (550)');
    assert.equal(failedRow.stage, 'to_send');
    assert.equal((await one('SELECT count(*)::int AS n FROM company_emails')).n, 0);
    assert.equal((await listEmailedRows('all', '', 1, 50)).stats.sent, 0);
    assert.equal((await listToSend('failed', '', 1, 50)).total, 1);

    const retried = await queueCompanies([String(failedRow.id)], { mode: 'now', followUp: true, by: 'admin' }, TUESDAY);
    assert.equal(retried.queued, 1);
  });

  const good = fakeMailer();

  await t.test('the queue sends one email per turn', async () => {
    await sendQueueTick(good.mailer, TUESDAY);
    assert.equal(good.sent.length, 1);
    assert.equal((await one(`SELECT count(*)::int AS n FROM companies WHERE stage = 'emailed'`)).n, 1);
    // The day's limit is reached: nothing more goes out until it is lifted.
    const { saveDailyEmails, sentLastDay } = require('../desk');
    await saveDailyEmails(1);
    assert.equal(await sentLastDay(TUESDAY), 1);
    await sendQueueTick(good.mailer, TUESDAY);
    assert.equal(good.sent.length, 1);
    await saveDailyEmails(0);
    await sendQueueTick(good.mailer, TUESDAY);
    await sendQueueTick(good.mailer, TUESDAY);
    assert.equal(good.sent.length, 2);
    assert.equal((await one(`SELECT count(*)::int AS n FROM company_emails WHERE status = 'sent' AND kind = 'first'`)).n, 2);
    assert.equal((await company('Zahnarzt Muster')).stage, 'to_send');
    for (const mail of good.sent) {
      assert.match(mail.text, /12 Sample Street, Lahore/);
      assert.match(mail.text, /Unsubscribe with one click: \S+\/u\/[a-f0-9]{32}/);
    }
  });

  await t.test('one first email per company, ever', async () => {
    const again = await queueCompanies(ids, { mode: 'now', followUp: true, by: 'admin' });
    assert.equal(again.queued, 0);
    const bright = await company('Bright Smile Dental');
    // The database refuses a second "first" email row.
    await assert.rejects(db.query(`INSERT INTO company_emails (company_id, kind, track_id) VALUES ($1, 'first', 'dup-try-0001')`, [bright.id]));
    // Even if the row were queued again by mistake, nothing goes out.
    await db.query(`UPDATE companies SET send_state = 'queued', send_at = '2026-03-01T00:00:00Z' WHERE id = $1`, [bright.id]);
    await sendQueueTick(good.mailer, TUESDAY);
    assert.equal(good.sent.length, 2);
    // A new search finds it again: still one row, still on Emailed.
    assert.deepEqual(await saveFound(pgCompanyStore, FOUND, { businessType: 'dental', searchId }), { added: 0, merged: 4 });
    assert.equal((await company('Bright Smile Dental')).stage, 'emailed');
    assert.equal((await listToSend('all', 'brightsmile', 1, 50)).total, 0);
    assert.equal((await listEmailedRows('all', 'brightsmile', 1, 50)).total, 1);
    // An emailed company cannot be deleted, by rule and by the database.
    assert.equal(await deleteCompanyRow(String(bright.id)), false);
    await assert.rejects(db.query('DELETE FROM companies WHERE id = $1', [bright.id]));
  });

  await t.test('open and click tracking', async () => {
    const bright = await company('Bright Smile Dental');
    const mail = await one('SELECT * FROM company_emails WHERE company_id = $1', [bright.id]);
    await recordOpen(pgOutreachStore, mail.track_id, new Date('2026-03-03T11:00:00Z'));
    await recordOpen(pgOutreachStore, mail.track_id, new Date('2026-03-04T09:00:00Z'));
    assert.equal(await resolveClick(pgOutreachStore, mail.track_id, 'l1', new Date()), 'https://greatodeal.example/work');
    assert.equal(await resolveClick(pgOutreachStore, mail.track_id, 'l9', new Date()), null);
    assert.equal(await resolveClick(pgOutreachStore, 'ffffffffffffffffffffffff', 'l1', new Date()), null);
    const after = await company('Bright Smile Dental');
    assert.equal(after.opens, 2);
    assert.equal(after.first_opened_at.toISOString(), '2026-03-03T11:00:00.000Z');
    assert.equal(after.clicks, 1);
    const emailed = await listEmailedRows('all', '', 1, 50);
    assert.deepEqual(emailed.stats, { sent: 2, opened: 1, clicked: 1, replied: 0, won: 0 });
    assert.equal((await listEmailedRows('opened_no_reply', '', 1, 50)).total, 1);
    assert.equal((await listEmailedRows('not_opened', '', 1, 50)).total, 1);
  });

  await t.test('follow-up: planned for a best-time slot, sent once, as a reply to the first email', async () => {
    const bright = await company('Bright Smile Dental');
    assert.equal(bright.follow_up_state, 'queued');
    assert.ok(bright.follow_up_at.getTime() >= TUESDAY.getTime() + 4 * 86400000);
    // Too early: nothing happens.
    await sendQueueTick(good.mailer, new Date('2026-03-05T10:00:00Z'));
    assert.equal(good.sent.length, 2);
    // Due, but outside Tuesday to Thursday mornings: it waits.
    await sendQueueTick(good.mailer, new Date('2026-03-14T10:00:00Z'));
    assert.equal(good.sent.length, 2);
    // The next Tuesday morning: the first of the two follow-ups goes out.
    await sendQueueTick(good.mailer, new Date('2026-03-17T10:00:00Z'));
    assert.equal(good.sent.length, 3);
    assert.match(good.sent[2].subject, /^Re: /);
    assert.match(good.sent[2].inReplyTo || '', /@greatodeal\.example$/);
  });

  await t.test('a reply seen by the inbox reader marks the company and cancels its follow-up', async () => {
    const waiting = await one(`SELECT * FROM companies WHERE stage = 'emailed' AND follow_up_state = 'queued'`);
    assert.ok(waiting);
    // A colleague answers from the company's own domain, in other letter case.
    const who = await markCompanyReplied(`Reception@${String(waiting.domain_key).toUpperCase()}`, new Date());
    assert.deepEqual(who.map((c: any) => c.id), [Number(waiting.id)], 'the company is named, so the bell can say who replied and open its conversation');
    assert.deepEqual(await markCompanyReplied(`Reception@${String(waiting.domain_key)}`, new Date()), [], 'a second email from them does not mark it again');
    const after = await one('SELECT * FROM companies WHERE id = $1', [waiting.id]);
    assert.equal(after.result, 'replied');
    assert.equal(after.follow_up_state, 'none');
    await sendQueueTick(good.mailer, new Date('2026-03-24T10:00:00Z'));
    assert.equal(good.sent.length, 3, 'no follow-up after a reply');
    assert.equal((await listEmailedRows('replied', '', 1, 50)).total, 1);
    // The admin can also set the result by hand.
    assert.equal(await setResultRow(String(waiting.id), 'meeting'), true);
    assert.equal((await one('SELECT result FROM companies WHERE id = $1', [waiting.id])).result, 'meeting');
    // a deal closed on the phone or on WhatsApp, before any email: it can be marked as won too, and undone
    assert.equal(await setResultRow(ids[3], 'won'), true);
    assert.equal((await one('SELECT result FROM companies WHERE id = $1', [ids[3]])).result, 'won');
    assert.equal(await setResultRow(ids[3], 'waiting'), true);
    assert.equal(await setResultRow('999999', 'won'), false, 'no such company');
  });

  await t.test('unsubscribe: one click, cancels what is queued, and the company can never be deleted or emailed', async () => {
    const german = await company('Zahnarzt Muster');
    await db.query(`UPDATE companies SET country = 'United Kingdom', country_code = 'gb', domain_key = 'muster-dental.example', email = 'info@muster-dental.example' WHERE id = $1`, [german.id]);
    assert.equal((await queueCompanies([String(german.id)], { mode: 'now', followUp: false, by: 'admin' })).queued, 1);

    assert.equal(await unsubscribeByToken(pgOutreachStore, german.unsub_token, new Date()), true);
    assert.equal(await unsubscribeByToken(pgOutreachStore, 'ffffffffffffffffffffffffffffffff', new Date()), false);
    const after = await one('SELECT * FROM companies WHERE id = $1', [german.id]);
    assert.equal(after.unsubscribed, true);
    assert.equal(after.send_state, 'none');

    await sendQueueTick(good.mailer, new Date());
    assert.equal(good.sent.length, 3);
    assert.equal((await queueCompanies([String(german.id)], { mode: 'now', followUp: false, by: 'admin' })).queued, 0);
    assert.equal(await deleteCompanyRow(String(german.id)), false);
    assert.equal(await deleteCompanyRow(ids[3]), true, 'a never-emailed company can be deleted');
  });

  await t.test('autopilot: takes ready companies from its own searches once, and switching off returns them', async () => {
    const autoSearch = await createSearch({ businessType: 'gym', town: 'Leeds', country: 'United Kingdom', radiusKm: 5, autopilot: true });
    await saveFound(pgCompanyStore, [
      found({ name: 'Iron Works Gym', website: 'https://ironworks.example', sourceId: 'node/20' }),
      found({ name: 'Fit Corner', website: 'https://fitcorner.example', sourceId: 'node/21' }),
    ], { businessType: 'gym', searchId: autoSearch });
    PAGES['https://ironworks.example'] = 'hello@ironworks.example';
    PAGES['https://fitcorner.example'] = 'no address here';
    await siteReadTick(fakeSite);

    const ready = await takeAutopilotReady(200);
    assert.equal(ready.length, 1, 'only the company with an email, and only from the autopilot search');
    assert.deepEqual(await takeAutopilotReady(200), [], 'not taken a second time');

    const queued = await queueCompanies(ready, { mode: 'best', followUp: true, by: 'autopilot' });
    assert.equal(queued.queued, 1);
    const iron = await company('Iron Works Gym');
    assert.equal(iron.send_mode, 'best');
    assert.equal(iron.follow_up_wanted, true);

    await setAutopilot(true);
    assert.equal((await getSettingsRow()).autopilotOn, true);
    assert.equal(await setAutopilot(false), 1);
    const back = await company('Iron Works Gym');
    assert.equal(back.send_state, 'none');
    assert.equal(back.stage, 'to_send');
    assert.equal(back.auto_queued_at, null, 'autopilot may pick it up again when switched back on');

    // A send the admin cancels by hand stays out of autopilot's reach.
    await db.query(`UPDATE companies SET auto_queued_at = now(), send_state = 'queued', send_at = now(), queued_by = 'autopilot' WHERE id = $1`, [iron.id]);
    assert.equal(await unqueueByIds([String(iron.id)]), 1);
    assert.deepEqual(await takeAutopilotReady(200), []);
  });

  await t.test('autopilot places: no duplicates, in the order they were added', async () => {
    assert.equal(await addPlaceRow({ businessType: 'dental', town: 'Leeds', country: 'United Kingdom', radiusKm: 10 }), 'added');
    assert.equal(await addPlaceRow({ businessType: 'dental', town: 'leeds', country: 'united kingdom', radiusKm: 20 }), 'duplicate');
    assert.equal(await addPlaceRow({ businessType: 'gym', town: 'Leeds', country: 'United Kingdom', radiusKm: 10 }), 'added');
    const places = await listPlaces();
    assert.equal(places.length, 2);
    assert.equal(places[0].businessType, 'dental');
    assert.equal(places[0].dueAt, null);
  });
});
