import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { bounceReason, failedAddresses, isBounce, isDelayOnly, isHardBounce, markBounced } from '../bounces';
import { queueCompanies } from '../pgOutreach';

const OWN = ['sales@greatodeal.com', '@greatodeal.com'];

// the notice from the admin's Mailbox (relay.mailchannels.net), with an invented address
const MAILCHANNELS = [
  'This is the mail system at host relay.mailchannels.net.',
  "I'm sorry to have to inform you that your message could not be delivered to one or more recipients.",
  '                   The mail system',
  '<contact@transfer.example>: host mx1.titan.email[100.58.63.136] said: 550',
  '    5.1.1 <contact@transfer.example>: Recipient address rejected: User unknown',
  '    (in reply to RCPT TO command)',
  'Reporting-MTA: dns; relay.mailchannels.net',
  'X-Postfix-Sender: rfc822; sales@greatodeal.com',
  'Final-Recipient: rfc822; contact@transfer.example',
  'From: Zia <sales@greatodeal.com>',
  'To: contact@transfer.example',
].join('\n');

const GMAIL = [
  "Address not found",
  "Your message wasn't delivered to info@clinic.example because the address couldn't be found, or is unable to receive mail.",
  'The response was: 550 5.1.1 The email account that you tried to reach does not exist.',
].join('\n');

const DELAY = 'Delivery incomplete. There was a temporary problem delivering your message to hello@slow.example. Gmail will retry for 47 more hours.';

test('delivery notices are told apart from real mail', () => {
  assert.equal(isBounce('Undelivered Mail Returned to Sender', 'mailer-daemon@mailchannels.net', 'Mail Delivery System'), true);
  assert.equal(isBounce('Delivery Status Notification (Failure)', 'postmaster@outlook.com', 'Mail Delivery Subsystem'), true);
  assert.equal(isBounce('Mail delivery failed: returning message to sender', 'mailer-daemon@host.example'), true);
  assert.equal(isBounce('RE: Birchfields Family Dental Care: enquiries', 'reception@birchfields.example', ''), false);
  assert.equal(isBounce('Partnership inquiry', 'jinyu@cairun.example', 'JinYu'), false);
});

test('the address that failed is found, never ours', () => {
  assert.deepEqual(failedAddresses(MAILCHANNELS, OWN), ['contact@transfer.example']);
  assert.deepEqual(failedAddresses(GMAIL, OWN), ['info@clinic.example']);
  assert.equal(isHardBounce('Undelivered Mail Returned to Sender', MAILCHANNELS), true);
  assert.equal(isHardBounce('Delivery Status Notification (Failure)', GMAIL), true);
  assert.match(bounceReason(MAILCHANNELS), /550|User unknown/);
});

test('a notice that gave up for another reason (mail server down) still counts', () => {
  assert.equal(isHardBounce('Undelivered Mail Returned to Sender', '<info@down.example>: connect to mx.down.example[1.2.3.4]:25: Connection timed out'), true);
});

test('a "still trying" notice marks nothing', () => {
  assert.equal(isDelayOnly('Delivery Status Notification (Delay)', DELAY), true);
  assert.equal(isDelayOnly('Delivery Status Notification (Failure)', GMAIL), false);
});

test('a bounced address gets no more emails or follow-ups', async (t) => {
  const lite = new PGlite();
  const db: Db = {
    query: async (text, params) => { const r = await lite.query(text, params as any[]); return { rows: r.rows as any[], rowCount: r.affectedRows ?? 0 }; },
    exec: async (sql) => { await lite.exec(sql); },
  };
  useDbForTests(db);
  forgetSchemaForTests();
  t.after(async () => { useDbForTests(null); await lite.close(); });
  await ensureFinderSchema(db);

  await db.query(`INSERT INTO companies (name, email, unsub_token, stage, follow_up_state, follow_up_at, site_status) VALUES
    ('Transfer', 'Contact@Transfer.example', 't1', 'emailed', 'queued', now(), 'read'),
    ('Clinic', 'info@clinic.example', 't2', 'to_send', 'none', NULL, 'read'),
    ('Fine', 'hi@fine.example', 't3', 'to_send', 'none', NULL, 'read')`);
  await db.query(`UPDATE companies SET send_state = 'queued', send_at = now() WHERE name = 'Clinic'`);

  const marked = await markBounced(['contact@transfer.example', 'info@clinic.example', 'nobody@else.example'], new Date(), 'User unknown');
  assert.deepEqual(marked.map((m) => m.name).sort(), ['Clinic', 'Transfer']);

  const rows = (await db.query(`SELECT name, follow_up_state, send_state, bounced_at IS NOT NULL AS b FROM companies ORDER BY name`)).rows;
  assert.deepEqual(rows.map((r) => [r.name, r.follow_up_state, r.send_state, r.b]), [
    ['Clinic', 'none', 'none', true],
    ['Fine', 'none', 'none', false],
    ['Transfer', 'none', 'none', true],
  ]);

  const ids = (await db.query(`SELECT id FROM companies WHERE stage = 'to_send' ORDER BY name`)).rows.map((r) => String(r.id));
  const out = await queueCompanies(ids, { mode: 'now', followUp: true, by: 'admin' });
  assert.equal(out.queued, 1, 'only the company with a working address is queued');
  assert.equal(Object.keys(out.skipped)[0].startsWith('This email address bounced'), true);
});
