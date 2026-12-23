import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { outside as callOutside, forgetEngine } from '../../companyFinder/callAgent';
import { dealOutside } from '../../companyFinder/dealDesk';
import { closeHooks } from '../hooks';
import {
  closeOutside, closeTick, closeUnpaid, getCloseSettings, markPaid, pilotEmails, readPayment, recordPayment, saveCloseSettings, startPilot, syncDeals,
} from '../closeDesk';
import { autoParts, setAllAuto } from '../autoParts';

// Closing by itself, against a real PostgreSQL engine inside the test. The demo engine, the mail and the alerts are
// fakes; every company and person is invented.

let lite: PGlite;
let db: Db;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

const crmCalls: Array<{ method: string; path: string; body: any }> = [];
const mails: Array<{ to: string; subject: string; body: string; companyId?: number }> = [];
const told: string[] = [];
let paidUntil = '2026-12-29';

const PLANS = {
  ok: true, currency: 'AED',
  plans: [
    { key: 'starter', label: 'Starter', price: 499, features: ['Answers calls and chats'], pay_link: 'https://pay.example/starter' },
    { key: 'growth', label: 'Growth', price: 999, features: ['Auto call'], pay_link: 'https://pay.example/growth' },
    { key: 'pro', label: 'Pro', price: 1999, features: ['Finds customers'], pay_link: '' },
  ],
};

const NOW = new Date('2026-12-22T10:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * 24 * 3600 * 1000);

test('closing by itself', async (t) => {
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

  const realCrm = callOutside.crm;
  const realMail = callOutside.mail;
  const realSend = dealOutside.send;
  const realTell = closeOutside.tell;
  const realWa = closeOutside.whatsapp;
  callOutside.crm = (async (method: string, path: string, body?: any) => {
    crmCalls.push({ method, path, body });
    if (path === '/ping') return { ok: true, chat: true };
    if (path === '/plans') return PLANS;
    if (path.endsWith('/plan')) {
      if (body.extend) paidUntil = body.plan === 'growth' && paidUntil === '2026-12-29' ? '2027-01-28' : '2027-02-27';
      return { ok: true, plan: body.plan, paid_until: body.extend ? paidUntil : '2026-12-29', widget: '<script src="https://crm.test/widget.js" data-key="k1" async></script>', page: 'https://crm.test/c/bright-dental', link: 'https://crm.test/go/abc', login: 'https://crm.test/login', email: 'owner@bright.example' };
    }
    if (path.includes('/usage')) return { ok: true, calls: 12, call_minutes: 31, chats: 20, ai_replies: 88, leads: 9, bookings: 4 };
    return {};
  }) as any;
  callOutside.mail = async (m: any) => { mails.push({ to: m.to, subject: m.subject, body: m.text }); };
  dealOutside.send = async (companyId, to, subject, body) => { mails.push({ to, subject, body, companyId }); return ''; };
  closeOutside.tell = async (title: string) => { told.push(title); return undefined as any; };
  closeOutside.whatsapp = () => undefined as any;
  forgetEngine();

  // a company that got its demo by email, and a LinkedIn chat that got one
  const co = (await one(`INSERT INTO companies (name, unsub_token, email) VALUES ('Bright Dental', 't1', 'hello@bright.example') RETURNING id`)).id;
  await db.query(`INSERT INTO company_calls (company_id, mode, status, demo_id, demo_sent_at, contact_email) VALUES ($1, 'auto', 'done', 41, '2026-12-20T10:00:00Z', 'owner@bright.example')`, [co]);
  await db.query(`INSERT INTO li_chats (chat_id, name, company, email, we_started, demo_id) VALUES ('li-1', 'Test Person', 'Harbour Boats', 'sam@harbour.example', true, 42)`);

  await t.test('every demo sent becomes a deal, once', async () => {
    assert.equal(await syncDeals(), 2);
    assert.equal(await syncDeals(), 0);
    const d = await one(`SELECT * FROM deals WHERE demo_id = 41`);
    assert.equal(d.company_id, co);
    assert.equal(d.email, 'owner@bright.example'); // the person from the call comes first
    assert.equal(d.stage, 'demo');
    assert.equal((await one(`SELECT li_chat_id FROM deals WHERE demo_id = 42`)).li_chat_id, 'li-1');
  });

  await t.test('a yes starts nothing while closing is off', async () => {
    assert.equal(await closeHooks.onStart({ companyId: co }), false);
    assert.equal((await one(`SELECT stage FROM deals WHERE demo_id = 41`)).stage, 'demo');
    assert.equal(await closeHooks.pilotLine(), '');
  });

  await t.test('a yes starts the free pilot once, with the website code and the dashboard', async () => {
    await saveCloseSettings({ isOn: true, pilotDays: 7 });
    assert.match(await closeHooks.pilotLine(), /7 days, free/);
    assert.equal(await closeHooks.onStart({ companyId: co }), true);
    const d = await one(`SELECT *, to_char(pilot_until, 'YYYY-MM-DD') AS until FROM deals WHERE demo_id = 41`);
    assert.equal(d.stage, 'pilot');
    assert.equal(d.plan, 'starter');
    assert.equal(d.until, '2026-12-29');
    const live = crmCalls.find((c) => c.path === '/companies/41/plan');
    assert.deepEqual(live?.body, { plan: 'starter', days: 7 });
    const mail = mails.at(-1)!;
    assert.equal(mail.to, 'owner@bright.example');
    assert.equal(mail.companyId, co); // in the company's own email thread
    assert.match(mail.subject, /live for 7 days/);
    assert.match(mail.body, /widget\.js/);
    assert.match(mail.body, /https:\/\/crm\.test\/go\/abc/);
    assert.ok(told.some((x) => /started a free pilot/.test(x)));
    // a second yes does not start it again
    const before = crmCalls.length;
    assert.equal(await closeHooks.onStart({ companyId: co }), false);
    assert.equal(crmCalls.filter((c) => c.path.endsWith('/plan')).length, crmCalls.slice(0, before).filter((c) => c.path.endsWith('/plan')).length);
  });

  await t.test('a plan asked for inside a LinkedIn demo starts its pilot on that plan, by plain email', async () => {
    await closeHooks.onPlanAsked(42, 'Asked for the Growth plan on WhatsApp');
    const d = await one(`SELECT * FROM deals WHERE demo_id = 42`);
    assert.equal(d.stage, 'pilot');
    assert.equal(d.plan, 'growth');
    const mail = mails.at(-1)!;
    assert.equal(mail.to, 'sam@harbour.example');
    assert.equal(mail.companyId, undefined);
  });

  await t.test('day 5: the real numbers and the plans with pay links; last day: a reminder', async () => {
    await db.query(`UPDATE deals SET pilot_at = $1 WHERE demo_id IN (41, 42)`, [NOW.toISOString()]);
    assert.equal(await pilotEmails(at(4)), 0); // too early
    assert.equal(await pilotEmails(at(5.1)), 2);
    const usage = crmCalls.find((c) => c.path.startsWith('/companies/41/usage'));
    assert.match(usage!.path, /since=2026-12-22T10%3A00%3A00\.000Z/);
    const numbers = mails.find((m) => /what it did in 5 days/.test(m.subject) && m.to === 'owner@bright.example')!;
    assert.match(numbers.body, /12 calls \(31 minutes\)/);
    assert.match(numbers.body, /9 new leads/);
    assert.match(numbers.body, /Starter, \$299 once to set up, then \$79 a month/);
    assert.match(numbers.body, /https:\/\/pay\.example\/growth/);
    assert.equal(await pilotEmails(at(5.2)), 0); // sent once
    assert.equal(await pilotEmails(new Date('2026-12-29T08:00:00Z')), 2);
    assert.ok(mails.some((m) => m.subject === 'Your free pilot ends today'));
    assert.equal(await pilotEmails(new Date('2026-12-29T09:00:00Z')), 0);
  });

  await t.test('payment notices are read from Stripe, PayPal, Paddle or a plain one; others are ignored', () => {
    const stripe = readPayment({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 99900, currency: 'aed', customer_details: { email: 'Owner@Bright.example' } } } });
    assert.deepEqual(stripe, { ref: 'stripe:cs_1', provider: 'stripe', email: 'Owner@Bright.example', amount: 999, currency: 'AED', plan: '' });
    assert.equal(readPayment({ type: 'customer.created', data: { object: { id: 'cus_1' } } }), null);
    assert.equal(readPayment({ type: 'checkout.session.completed', data: { object: { id: 'cs_2', payment_status: 'unpaid' } } }), null);
    const pp = readPayment({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'cap_1', amount: { value: '499.00', currency_code: 'AED' }, payer: { email_address: 'sam@harbour.example' } } });
    assert.equal(pp?.amount, 499);
    assert.equal(pp?.email, 'sam@harbour.example');
    assert.equal(readPayment({ event_type: 'BILLING.PLAN.CREATED', resource: {} }), null);
    const paddle = readPayment({ event_type: 'transaction.completed', data: { id: 'txn_1', currency_code: 'AED', details: { totals: { total: '199900' } }, custom_data: { email: 'x@y.example' } } });
    assert.deepEqual([paddle?.amount, paddle?.email, paddle?.provider], [1999, 'x@y.example', 'paddle']);
    assert.equal(readPayment({ email: 'a@b.example', amount: 10, ref: 'r1' })?.ref, 'plain:r1');
    assert.equal(readPayment({ hello: 1 }), null);
  });

  await t.test('a payment wins the deal, switches on the plan its price matches, and renews a month at a time', async () => {
    const pay = readPayment({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 63800, currency: 'aed', customer_details: { email: 'Owner@Bright.example' } } } })!;
    const r = await recordPayment(pay, null, at(6));
    assert.equal(r.state, 'won');
    const d = await one(`SELECT *, to_char(paid_until, 'YYYY-MM-DD') AS until, paid_total::float AS total FROM deals WHERE demo_id = 41`);
    assert.deepEqual([d.stage, d.plan, d.until, d.total, d.currency], ['won', 'growth', '2027-01-28', 638, 'AED']);
    assert.deepEqual(crmCalls.filter((c) => c.path === '/companies/41/plan').at(-1)?.body, { plan: 'growth', days: 30, extend: true });
    assert.equal((await one(`SELECT result FROM companies WHERE id = $1`, [co])).result, 'won');
    assert.match(mails.at(-1)!.subject, /Welcome to Greatodeal/);
    assert.ok(told.includes('Deal won: Bright Dental'));
    assert.equal((await recordPayment(pay, null, at(6))).state, 'seen'); // the same notice twice
    const next = await recordPayment({ ...pay, ref: 'stripe:inv_2' }, null, at(36));
    assert.equal(next.state, 'renewed');
    assert.equal((await one(`SELECT paid_total::float AS t FROM deals WHERE demo_id = 41`)).t, 1276);
    assert.equal(mails.at(-1)!.subject, 'Payment received, thank you');
  });

  await t.test('a payment nobody matches waits for the admin; marked paid by hand it wins', async () => {
    const r = await recordPayment({ ref: 'plain:zz', provider: 'other', email: 'nobody@else.example', amount: 499, currency: 'AED', plan: '' }, null, at(7));
    assert.equal(r.state, 'unmatched');
    assert.ok(told.includes('Payment with no deal'));
    const li = await one(`SELECT id FROM deals WHERE demo_id = 42`);
    const m = await markPaid(li.id, { amount: 998, currency: 'aed' }, at(7));
    assert.equal(m.state, 'won');
    assert.equal((await one(`SELECT plan FROM deals WHERE id = $1`, [li.id])).plan, 'pro');
    assert.equal((await one(`SELECT stage FROM li_chats WHERE chat_id = 'li-1'`)).stage, 'won');
  });

  await t.test('a pilot not paid three days after its end is closed as lost', async () => {
    await db.query(`INSERT INTO deals (demo_id, name, email, stage, pilot_at, pilot_until) VALUES (43, 'Quiet Spa', 'q@spa.example', 'pilot', '2026-12-01T10:00:00Z', '2026-12-08')`);
    assert.equal(await closeUnpaid(new Date('2026-12-10T10:00:00Z')), 0);
    assert.equal(await closeUnpaid(new Date('2026-12-12T10:00:00Z')), 1);
    assert.equal((await one(`SELECT stage FROM deals WHERE demo_id = 43`)).stage, 'lost');
    // started again by hand works even from lost
    assert.equal(await startPilot((await one(`SELECT id FROM deals WHERE demo_id = 43`)).id, { byHand: true }, NOW), '');
    await closeTick(NOW);
  });

  await t.test('one switch turns every part on and off', async () => {
    await setAllAuto(true);
    let parts = await autoParts();
    assert.equal(parts.length, 8);
    assert.ok(parts.filter((p) => p.key !== 'pay').every((p) => p.on));
    assert.equal(parts.find((p) => p.key === 'find')!.ready, false); // no places yet
    assert.equal((await getCloseSettings()).isOn, true);
    await setAllAuto(false);
    parts = await autoParts();
    assert.ok(parts.filter((p) => p.key !== 'pay').every((p) => !p.on));
  });

  callOutside.crm = realCrm;
  callOutside.mail = realMail;
  dealOutside.send = realSend;
  closeOutside.tell = realTell;
  closeOutside.whatsapp = realWa;
  await lite.close();
});
