import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { threadOutside } from '../mailThread';
import { markCompanyReplied } from '../pgOutreach';
import {
  dealOutside, dealPrompt, draftDue, getDealSettings, isAutomaticMail, listDeals, nudgeTick, parseDraft, replyIn, saveDealSettings, sendAnswer, sendDue, skipAnswer,
} from '../dealDesk';

// The deal desk against a real PostgreSQL engine inside the test. The AI and the mail sender are fakes;
// every company is invented, on ".example" addresses. The bell (MongoDB) is not connected: it fails at once.

mongoose.set('bufferCommands', false);

let lite: PGlite;
let db: Db;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
let token = 0;
async function addCompany(name: string, email: string, over: Record<string, unknown> = {}): Promise<number> {
  const row = { name, email, domain_key: email.split('@')[1], stage: 'emailed', result: 'waiting', time_zone: 'Europe/London', country_code: 'gb', phone: '020 7946 0000', ...over };
  const keys = Object.keys(row);
  const r = await one(
    `INSERT INTO companies (${keys.join(', ')}, unsub_token) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
    [...Object.values(row), `t${++token}`]
  );
  return Number(r.id);
}

let aiReply: Record<string, unknown> | string = {};
let aiCalls: Array<{ system: string; user: string }> = [];
const sent: Array<{ companyId: number; to: string; subject: string; body: string }> = [];

const at = (iso: string) => new Date(iso);
// A Tuesday morning in London, inside working hours.
const TUESDAY = at('2026-03-03T10:00:00Z');

test('deal desk', async (t) => {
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
  await ensureFinderSchema(db);
  const realInbox = threadOutside.inbox;
  const realWrite = dealOutside.write;
  const realSend = dealOutside.send;
  threadOutside.inbox = async () => [];
  dealOutside.write = async (system, user) => {
    aiCalls.push({ system, user });
    return typeof aiReply === 'string' ? aiReply : JSON.stringify(aiReply);
  };
  dealOutside.send = async (companyId, to, subject, body) => {
    sent.push({ companyId, to, subject, body });
    return '';
  };
  t.after(async () => {
    threadOutside.inbox = realInbox;
    dealOutside.write = realWrite;
    dealOutside.send = realSend;
    useDbForTests(null);
    await lite.close();
  });

  await t.test('out-of-office, "we got your message" and bounces are not replies', () => {
    assert.equal(isAutomaticMail('Automatic reply: enquiries after closing time', 'info@a.example'), true);
    assert.equal(isAutomaticMail('Re: Out of Office', 'info@a.example'), true);
    assert.equal(isAutomaticMail('Thank you for contacting Bright Smile', 'info@a.example'), true);
    assert.equal(isAutomaticMail('Undeliverable: hello', 'postmaster@a.example'), true);
    assert.equal(isAutomaticMail('Re: enquiries', 'info@a.example', new Map([['auto-submitted', 'auto-replied']])), true);
    assert.equal(isAutomaticMail('Re: enquiries', 'info@a.example', new Map([['auto-submitted', 'no']])), false);
    assert.equal(isAutomaticMail('Re: enquiries after closing time', 'anna@a.example'), false);
  });

  await t.test('the reply of a company that said yes on the phone is found by the email it gave', async () => {
    const id = await addCompany('Harbour Dental', 'info@harbour.example');
    await db.query(`INSERT INTO company_calls (company_id, status, outcome, contact_email, summary, demo_url) VALUES ($1, 'done', 'interested', 'reception@harbour-team.example', 'Busy, send details', 'https://crm.example/c/harbour')`, [id]);
    const marked = await markCompanyReplied('Reception@harbour-team.example', TUESDAY);
    assert.deepEqual(marked.map((c) => c.id), [id]);
  });

  let brightId = 0;
  await t.test('a reply gets an answer written at once, which goes by itself after the wait', async () => {
    brightId = await addCompany('Bright Smile', 'info@brightsmile.example');
    aiReply = { intent: 'question', summary: 'Asks if it works with their booking system', subject: 'Re: Bright Smile: enquiries', body: 'Hi Anna,\n\nYes, it works with it.\n\nZia Shafique\nGreatodeal', whatsapp: 'Hi Anna, free for a quick call?' };
    const out = await replyIn({ from: 'Anna@brightsmile.example', subject: 'Re: Bright Smile: enquiries', text: 'Does it work with Dentally?', at: TUESDAY, messageId: 'm1@brightsmile.example' });
    assert.deepEqual(out.map((c) => c.id), [brightId]);
    await draftDue(TUESDAY);
    const a = await one('SELECT * FROM deal_answers WHERE company_id = $1', [brightId]);
    assert.equal(a.state, 'ready');
    assert.equal(a.intent, 'question');
    assert.equal(a.to_address, 'anna@brightsmile.example', 'answered to the person who wrote');
    assert.equal(new Date(a.send_at).getTime(), TUESDAY.getTime() + 5 * 60000, 'goes 5 minutes later');
    assert.equal((await one('SELECT result FROM companies WHERE id = $1', [brightId])).result, 'replied');
    // the AI sees their words and the rules about price
    assert.match(aiCalls[aiCalls.length - 1].user, /Dentally/);
    assert.match(aiCalls[aiCalls.length - 1].system, /Never name a price/);
    // the same email read again does not make a second answer
    await replyIn({ from: 'anna@brightsmile.example', subject: 'Re: Bright Smile: enquiries', text: 'Does it work with Dentally?', at: TUESDAY, messageId: 'm1@brightsmile.example' });
    assert.equal(Number((await one('SELECT count(*) AS n FROM deal_answers WHERE company_id = $1', [brightId])).n), 1);

    assert.equal(await sendDue(new Date(TUESDAY.getTime() + 60000)), 0, 'not before its time');
    assert.equal(await sendDue(new Date(TUESDAY.getTime() + 5 * 60000)), 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'anna@brightsmile.example');
    assert.equal((await one('SELECT state FROM deal_answers WHERE company_id = $1', [brightId])).state, 'sent');
    assert.match(await sendAnswer(Number((await one('SELECT id FROM deal_answers WHERE company_id = $1', [brightId])).id)), /sent already/, 'never twice');
  });

  await t.test('a meeting time waits for the admin, who can change the words before sending', async () => {
    const id = await addCompany('Oak Lane', 'hello@oaklane.example');
    aiReply = { intent: 'meeting', summary: 'Can do Thursday 3pm', subject: 'Re: hello', body: 'Thank you, I will confirm shortly.\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    await replyIn({ from: 'hello@oaklane.example', subject: 'hello', text: 'Thursday 3pm works', at: TUESDAY, messageId: 'm2@oaklane.example' });
    await draftDue(TUESDAY);
    const a = await one('SELECT * FROM deal_answers WHERE company_id = $1', [id]);
    assert.equal(a.state, 'ready');
    assert.equal(a.send_at, null, 'not by itself');
    assert.equal(await sendAnswer(Number(a.id), { body: 'Thursday 3pm is booked. Invite follows.' }), '');
    assert.equal(sent[sent.length - 1].body, 'Thursday 3pm is booked. Invite follows.');
  });

  await t.test('"no thanks" stops everything, "stop emailing" unsubscribes', async () => {
    const no = await addCompany('Pine Clinic', 'info@pine.example');
    aiReply = { intent: 'not_interested', summary: 'Not interested', subject: '', body: '', whatsapp: '' };
    await replyIn({ from: 'info@pine.example', subject: 'Re: x', text: 'No thanks', at: TUESDAY, messageId: 'm3@pine.example' });
    await draftDue(TUESDAY);
    assert.equal((await one('SELECT result, unsubscribed FROM companies WHERE id = $1', [no])).result, 'not_interested');
    assert.equal((await one('SELECT state FROM deal_answers WHERE company_id = $1', [no])).state, 'skipped');

    const stop = await addCompany('Elm Spa', 'info@elm.example');
    aiReply = { intent: 'unsubscribe', summary: 'Remove me', subject: '', body: '', whatsapp: '' };
    await replyIn({ from: 'info@elm.example', subject: 'Re: x', text: 'Remove me from your list', at: TUESDAY, messageId: 'm4@elm.example' });
    await draftDue(TUESDAY);
    assert.equal((await one('SELECT unsubscribed FROM companies WHERE id = $1', [stop])).unsubscribed, true);
    // and a later email of theirs gets no answer
    assert.deepEqual(await replyIn({ from: 'info@elm.example', subject: 'Re: x', text: 'hello', at: TUESDAY, messageId: 'm5@elm.example' }), []);
  });

  await t.test('older mail found on a re-read gets an answer, but it waits for the admin', async () => {
    const id = await addCompany('Birch Dental', 'info@birch.example');
    aiReply = { intent: 'interested', summary: 'Wants to know more', subject: 'Re: x', body: 'Hi,\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    await replyIn({ from: 'info@birch.example', subject: 'x', text: 'Tell me more', at: TUESDAY, messageId: 'm6@birch.example', live: false });
    await draftDue(TUESDAY);
    assert.equal((await one('SELECT send_at FROM deal_answers WHERE company_id = $1', [id])).send_at, null);
  });

  await t.test('when the AI cannot answer, a safe plain answer waits for the admin', async () => {
    const id = await addCompany('Cedar Salon', 'info@cedar.example');
    aiReply = 'not json';
    await replyIn({ from: 'info@cedar.example', subject: 'x', text: 'Interested', at: TUESDAY, messageId: 'm7@cedar.example' });
    for (let i = 0; i < 3; i++) await draftDue(TUESDAY);
    const a = await one('SELECT * FROM deal_answers WHERE company_id = $1', [id]);
    assert.equal(a.state, 'ready');
    assert.equal(a.send_at, null);
    assert.match(a.body, /Thank you for getting back to us/);
  });

  await t.test('the admin answering by hand stops the AI answer', async () => {
    const id = await addCompany('Maple Physio', 'info@maple.example');
    aiReply = { intent: 'question', summary: 'Asks the price', subject: 'Re: x', body: 'Hi', whatsapp: '' };
    await replyIn({ from: 'info@maple.example', subject: 'x', text: 'Price?', at: TUESDAY, messageId: 'm8@maple.example' });
    await draftDue(TUESDAY);
    await db.query(`UPDATE deal_answers SET state = 'skipped' WHERE company_id = $1 AND state IN ('drafting', 'ready')`, [id]); // what sendReply does
    assert.equal(await sendDue(new Date(TUESDAY.getTime() + 3600000)), 0);
    const a = await one('SELECT id FROM deal_answers WHERE company_id = $1', [id]);
    await skipAnswer(Number(a.id));
    assert.equal((await one('SELECT state FROM deal_answers WHERE id = $1', [a.id])).state, 'skipped');
  });

  await t.test('a deal that went quiet gets a nudge in working hours, up to the number set', async () => {
    const id = await addCompany('Willow Dental', 'info@willow.example', { result: 'replied' });
    await db.query(
      `INSERT INTO company_calls (company_id, status, outcome, contact_email, summary, demo_url, demo_sent_at) VALUES ($1, 'done', 'interested', 'boss@willow.example', 'Send the demo', 'https://crm.example/c/willow', $2)`,
      [id, at('2026-02-27T10:00:00Z').toISOString()]
    );
    aiReply = { intent: 'other', summary: 'Nudge', subject: 'Your Willow demo', body: 'Hi, did you get a chance to try it?\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    const s = await getDealSettings();
    assert.equal(s.nudges, 2);
    assert.equal(await nudgeTick(TUESDAY), 1);
    const n = await one(`SELECT * FROM deal_answers WHERE company_id = $1 AND kind = 'nudge'`, [id]);
    assert.equal(n.to_address, 'boss@willow.example', 'to the email they gave on the phone');
    assert.equal(n.state, 'ready');
    assert.ok(n.send_at);
    assert.match(aiCalls[aiCalls.length - 1].system, /nudge number 1/);
    assert.match(aiCalls[aiCalls.length - 1].system, /crm\.example\/c\/willow/);
    assert.equal(await nudgeTick(TUESDAY), 0, 'one at a time');
    await sendDue(new Date(n.send_at));
    assert.equal((await one('SELECT deal_nudges FROM companies WHERE id = $1', [id])).deal_nudges, 1);
    // right after our nudge: too soon for the next one
    assert.equal(await nudgeTick(new Date(new Date(n.send_at).getTime() + 3600000)), 0);
    await saveDealSettings({ nudges: 1 });
    assert.equal(await nudgeTick(at('2026-03-20T10:00:00Z')), 0, 'the number set is reached');
    await saveDealSettings({ nudges: 2 });
  });

  await t.test('the list puts answers to send first, with WhatsApp numbers ready', async () => {
    const { deals, counts } = await listDeals();
    assert.ok(counts.answer >= 1);
    assert.equal(deals[0].group, 'answer');
    const bright = deals.find((d) => d.id === brightId);
    assert.equal(bright.waNumber, '442079460000');
  });

  await t.test('the AI answer is read safely', () => {
    assert.equal(parseDraft('nonsense', 'Re: x'), null);
    assert.equal(parseDraft(JSON.stringify({ intent: 'weird', body: 'Hi' }), 'Re: x')!.intent, 'other');
    assert.equal(parseDraft('```json\n{"intent":"price","body":"Hi"}\n```', 'Re: x')!.subject, 'Re: x');
    const p = dealPrompt({
      kind: 'answer', nudgeNumber: 0, demoUrl: '', callNotes: '', conversation: [], replySubject: 'Re: x',
      settings: { autoSend: true, delayMin: 5, bookingLink: 'https://cal.example/zia', whatsapp: '923000000000', offer: 'Setup 500 USD, then 99 USD a month', signer: 'Zia Shafique', nudges: 2, nudgeDays: 2 },
      company: { name: 'X', businessType: 'dentist', town: '', country: '', website: '' },
    });
    assert.match(p.system, /cal\.example\/zia/);
    assert.match(p.system, /wa\.me\/923000000000/);
    assert.match(p.system, /Setup 500 USD/);
    assert.match(p.system, /Do not invent one/);
  });
});
