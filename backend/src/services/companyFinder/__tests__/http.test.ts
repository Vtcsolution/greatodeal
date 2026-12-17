import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { AddressInfo } from 'net';
import express from 'express';
import jwt from 'jsonwebtoken';
import { PGlite } from '@electric-sql/pglite';

// The real routes and controllers, called over HTTP, on an in-process
// PostgreSQL. No mail server is involved: the only send goes through a fake.
// The secret below exists only inside this test.
process.env.JWT_SECRET = 'only-for-this-test';
delete process.env.DATABASE_URL;

/* eslint-disable @typescript-eslint/no-var-requires */
const { useDbForTests } = require('../../../config/pg');
const { forgetSchemaForTests } = require('../../../db/finderSchema');
const companyFinderRoutes = require('../../../routes/companyFinderRoutes').default;
const companyMailRoutes = require('../../../routes/companyMailRoutes').default;
const { sendQueueTick } = require('../pgOutreach');
const { pgCompanyStore } = require('../pgStore');
const { saveFound } = require('../store');

const SECRET_KEY = 'tt-test-key-1234567890';

test('endpoints over HTTP', async (t) => {
  const lite = new PGlite();
  const liteDb = {
    query: async (text: string, params?: unknown[]) => {
      const r = await lite.query(text, params as any[]);
      return { rows: r.rows as any[], rowCount: r.affectedRows ?? 0 };
    },
    exec: async (sql: string) => {
      await lite.exec(sql);
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/api/companies', companyFinderRoutes);
  app.use('/api/company-mail', companyMailRoutes);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    useDbForTests(null);
    await new Promise((resolve) => server.close(resolve));
    await lite.close();
  });

  const admin = jwt.sign({ id: 'a1', accessLevel: 'admin' }, process.env.JWT_SECRET as string);
  const operator = jwt.sign({ id: 'o1', accessLevel: 'operator' }, process.env.JWT_SECRET as string);
  const call = async (method: string, path: string, body?: unknown, token: string | null = admin) => {
    const res = await fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON (a picture or an HTML page)
    }
    return { status: res.status, text, json, headers: res.headers };
  };

  await t.test('only a full admin gets in', async () => {
    for (const [method, path] of [['GET', '/api/companies'], ['GET', '/api/companies/options'], ['GET', '/api/companies/emailed'], ['GET', '/api/companies/settings'], ['POST', '/api/companies/send'], ['PUT', '/api/companies/autopilot'], ['PUT', '/api/companies/keys/tomtom'], ['DELETE', '/api/companies/1']]) {
      assert.equal((await call(method, path, undefined, null)).status, 401, `${method} ${path} without login`);
      assert.equal((await call(method, path, undefined, 'not-a-token')).status, 401, `${method} ${path} with a bad token`);
      assert.equal((await call(method, path, undefined, operator)).status, 403, `${method} ${path} as operator`);
    }
  });

  await t.test('without PostgreSQL set up, the admin is told so plainly', async () => {
    const res = await call('GET', '/api/companies/options');
    assert.equal(res.status, 503);
    assert.match(res.json.message, /DATABASE_URL/);
  });

  useDbForTests(liteDb);
  forgetSchemaForTests();

  await t.test('a saved key is encrypted and never sent back', async () => {
    let options = await call('GET', '/api/companies/options');
    assert.equal(options.status, 200);
    const ready = (o: any) => Object.fromEntries(o.json.data.sources.map((s: any) => [s.id, s.ready]));
    assert.deepEqual(ready(options), { osm: true, tomtom: false, geoapify: false, google: false });

    assert.equal((await call('PUT', '/api/companies/keys/osm', { key: SECRET_KEY })).status, 400);
    assert.equal((await call('PUT', '/api/companies/keys/tomtom', { key: 'short' })).status, 400);
    assert.equal((await call('PUT', '/api/companies/keys/tomtom', { key: SECRET_KEY })).status, 200);

    options = await call('GET', '/api/companies/options');
    assert.equal(ready(options).tomtom, true);
    assert.ok(!options.text.includes(SECRET_KEY), 'the key is not in the answer');
    const stored = (await liteDb.query('SELECT secret FROM finder_keys')).rows[0].secret as string;
    assert.match(stored, /^v1:/);
    assert.ok(!stored.includes(SECRET_KEY), 'the key is not stored as plain text');

    assert.equal((await call('DELETE', '/api/companies/keys/tomtom')).status, 200);
    assert.equal(ready(await call('GET', '/api/companies/options')).tomtom, false);
  });

  let id = '';

  await t.test('list, settings, preview and send', async () => {
    await saveFound(pgCompanyStore, [{ name: 'Bright Smile Dental', address: '1 High St', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: 'https://brightsmile.example', source: 'osm', sourceId: 'node/1' }], { businessType: 'dental', searchId: '' });
    await liteDb.query(`UPDATE companies SET email = 'info@brightsmile.example', site_status = 'read'`);

    const list = await call('GET', '/api/companies?filter=ready&pageSize=100');
    assert.equal(list.json.data.total, 1);
    assert.equal(list.json.data.pageSize, 100);
    id = list.json.data.rows[0].id;
    assert.ok(!list.text.includes('unsubToken') && !list.text.includes('unsub_token'));
    assert.equal((await call('GET', '/api/companies?pageSize=7')).json.data.pageSize, 50, 'only 50 or 100 rows per page');

    // No postal address yet: nothing can be queued.
    const early = await call('POST', '/api/companies/send', { ids: [id], mode: 'now', followUp: false });
    assert.equal(early.status, 400);
    assert.match(early.json.message, /postal address/);
    assert.match((await call('GET', `/api/companies/${id}/preview`)).json.data.cannotEmail, /postal address/);

    const settings = (await call('GET', '/api/companies/settings')).json.data;
    assert.equal(settings.autopilotOn, false);
    assert.match(settings.body, /\{company\}/);
    assert.equal((await call('PUT', '/api/companies/settings', { ...settings, followUpDays: 1 })).status, 400);
    const saved = await call('PUT', '/api/companies/settings', { subject: 'Idea for {company}', body: 'Hi {company} in {town}.\nSee https://greatodeal.example/work', followUpBody: 'Checking in.', followUpDays: 5, postalAddress: '12 Sample Street, Lahore' });
    assert.equal(saved.status, 200);

    const preview = (await call('GET', `/api/companies/${id}/preview`)).json.data;
    assert.equal(preview.to, 'info@brightsmile.example');
    assert.equal(preview.subject, 'Idea for Bright Smile Dental');
    assert.match(preview.text, /Hi Bright Smile Dental in Leeds\./);
    assert.match(preview.text, /12 Sample Street, Lahore/);
    assert.match(preview.text, /\/u\/\.\.\./, 'the preview does not hand out a live unsubscribe link');
    assert.equal(preview.cannotEmail, '');

    assert.equal((await call('POST', '/api/companies/send', { ids: [id], mode: 'at', at: 'yesterday' })).status, 400);
    assert.equal((await call('POST', '/api/companies/send', { ids: ['abc; DROP TABLE companies'], mode: 'now' })).status, 400);
    const sent = await call('POST', '/api/companies/send', { ids: [id], mode: 'now', followUp: true });
    assert.deepEqual(sent.json.data, { queued: 1, skipped: {} });
    assert.equal((await call('DELETE', `/api/companies/${id}`)).status, 400, 'a company waiting to be sent cannot be deleted');
  });

  let trackId = '';
  let unsubUrl = '';

  await t.test('tracking: open picture, and a click only ever goes to the stored address', async () => {
    const out: any[] = [];
    await sendQueueTick({ send: async (email: any) => { out.push(email); return 'm1@greatodeal.example'; } });
    assert.equal(out.length, 1);
    trackId = (await liteDb.query('SELECT track_id FROM company_emails')).rows[0].track_id;
    unsubUrl = /(\/api\/company-mail\/u\/[a-f0-9]+)/.exec(out[0].text)![1];

    const picture = await call('GET', `/api/company-mail/o/${trackId}.gif`, undefined, null);
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get('content-type'), 'image/gif');

    // Whatever is added to the URL, the redirect goes to the address stored with the email.
    for (const extra of ['', '?url=https://evil.example', '?next=//evil.example&redirect=https://evil.example']) {
      const click = await call('GET', `/api/company-mail/c/${trackId}/l1${extra}`, undefined, null);
      assert.equal(click.status, 302);
      assert.equal(click.headers.get('location'), 'https://greatodeal.example/work');
    }
    for (const path of [`/c/${trackId}/l2`, `/c/${trackId}/https:%2F%2Fevil.example`, '/c/unknown-track-id/l1', `/c/${trackId}/l1/https://evil.example`]) {
      const bad = await call('GET', `/api/company-mail${path}`, undefined, null);
      assert.equal(bad.status, 404, path);
      assert.equal(bad.headers.get('location'), null, path);
    }

    await new Promise((resolve) => setTimeout(resolve, 150)); // the open is counted after the picture is answered
    const emailed = await call('GET', '/api/companies/emailed?filter=clicked');
    assert.deepEqual(emailed.json.data.stats, { sent: 1, opened: 1, clicked: 1, replied: 0, won: 0 });
    assert.equal(emailed.json.data.rows[0].opens, 1);
    assert.equal(emailed.json.data.rows[0].clicks, 3);
    assert.equal(emailed.json.data.rows[0].followUpState, 'queued');
    assert.equal((await call('GET', '/api/companies')).json.data.total, 0, 'it left "To send" for good');
  });

  await t.test('result, unsubscribe page, and the rules that follow', async () => {
    assert.equal((await call('PUT', `/api/companies/${id}/result`, { result: 'maybe' })).status, 400);
    assert.equal((await call('PUT', `/api/companies/${id}/result`, { result: 'waiting' })).status, 200);

    // The test-email link changes nothing.
    const testLink = await call('GET', `/api/company-mail/u/${'0'.repeat(32)}`, undefined, null);
    assert.match(testLink.text, /test email/);
    assert.equal((await call('GET', '/api/company-mail/u/nope', undefined, null)).status, 404);

    // One click, no login.
    const page = await call('GET', unsubUrl, undefined, null);
    assert.equal(page.status, 200);
    assert.match(page.text, /You are unsubscribed/);
    const row = (await call('GET', '/api/companies/emailed')).json.data.rows[0];
    assert.equal(row.unsubscribed, true);
    assert.equal(row.followUpState, 'none', 'the planned follow-up is cancelled');
    // Mail apps send a POST for their own unsubscribe button: also fine, also harmless twice.
    assert.equal((await call('POST', unsubUrl, undefined, null)).status, 200);

    assert.deepEqual((await call('POST', '/api/companies/send', { ids: [id], mode: 'now' })).json.data.queued, 0);
    assert.equal((await call('DELETE', `/api/companies/${id}`)).status, 400, 'an unsubscribed company cannot be deleted');
    assert.equal((await liteDb.query('SELECT count(*)::int AS n FROM companies')).rows[0].n, 1);
  });

  await t.test('autopilot is off until switched on, and keeps a list of places', async () => {
    assert.equal((await call('POST', '/api/companies/autopilot/places', { businessType: 'nope', town: 'Leeds', country: 'United Kingdom', radiusKm: 10 })).status, 400);
    assert.equal((await call('POST', '/api/companies/autopilot/places', { businessType: 'dental', town: 'Leeds', country: 'United Kingdom', radiusKm: 10 })).status, 200);
    assert.equal((await call('POST', '/api/companies/autopilot/places', { businessType: 'dental', town: 'Leeds', country: 'United Kingdom', radiusKm: 10 })).status, 400);
    let settings = (await call('GET', '/api/companies/settings')).json.data;
    assert.equal(settings.autopilotOn, false);
    assert.equal(settings.places.length, 1);

    assert.deepEqual((await call('PUT', '/api/companies/autopilot', { on: true })).json.data, { on: true, returned: 0 });
    assert.equal((await call('GET', '/api/companies/settings')).json.data.autopilotOn, true);
    assert.equal((await call('PUT', '/api/companies/autopilot', { on: false })).json.data.on, false);

    assert.equal((await call('DELETE', `/api/companies/autopilot/places/${settings.places[0].id}`)).status, 200);
    settings = (await call('GET', '/api/companies/settings')).json.data;
    assert.equal(settings.places.length, 0);
    assert.equal(settings.autopilotOn, false);
  });
});
