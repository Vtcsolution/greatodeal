import test from 'node:test';
import { closeHooks } from '../../closing/hooks';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { threadOutside } from '../mailThread';
import { markCompanyReplied } from '../pgOutreach';
import {
  catchUpReplies, dealOutside, dealPrompt, draftDue, getDealSettings, isAutomaticMail, listDeals, looksAutomatic, nudgeTick, parseDraft, replyIn, saveDealSettings, sendAnswer, sendDue, skipAnswer,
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
  await saveDealSettings({ replyNow: false }); // most of these are about the wait; "answer at once" is tested at the end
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
    assert.match(aiCalls[aiCalls.length - 1].system, /PLANS AND PRICES/);
    assert.match(aiCalls[aiCalls.length - 1].system, /Starter: \$299 once to set up, then \$79 a month/);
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

  await t.test('a meeting time is answered by itself too, and the admin can still change the words first', async () => {
    const id = await addCompany('Oak Lane', 'hello@oaklane.example');
    aiReply = { intent: 'meeting', summary: 'Can do Thursday 3pm', subject: 'Re: hello', body: 'Thursday 3pm suits us, Zia will call you then.\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    await replyIn({ from: 'hello@oaklane.example', subject: 'hello', text: 'Thursday 3pm works', at: TUESDAY, messageId: 'm2@oaklane.example' });
    await draftDue(TUESDAY);
    const a = await one('SELECT * FROM deal_answers WHERE company_id = $1', [id]);
    assert.equal(a.state, 'ready');
    assert.equal(new Date(a.send_at).getTime(), TUESDAY.getTime() + 5 * 60000, 'goes by itself, nobody waits');
    assert.match(aiCalls[aiCalls.length - 1].system, /accept it warmly/);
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

  await t.test('older mail found on a re-read is answered by itself, unless we already wrote to them after it', async () => {
    const id = await addCompany('Birch Dental', 'info@birch.example');
    aiReply = { intent: 'interested', summary: 'Wants to know more', subject: 'Re: x', body: 'Hi,\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    await replyIn({ from: 'info@birch.example', subject: 'x', text: 'Tell me more', at: TUESDAY, messageId: 'm6@birch.example', live: false });
    await draftDue(TUESDAY);
    assert.notEqual((await one('SELECT send_at FROM deal_answers WHERE company_id = $1', [id])).send_at, null, 'nobody answered it: it goes');

    const done = await addCompany('Aspen Dental', 'info@aspen.example');
    await db.query(`INSERT INTO company_mail (company_id, kind, to_address, subject, body, sent_at) VALUES ($1, 'reply', 'info@aspen.example', 'Re: x', 'Answered by hand', $2)`,
      [done, new Date(TUESDAY.getTime() + 3600000).toISOString()]);
    await replyIn({ from: 'info@aspen.example', subject: 'x', text: 'Tell me more', at: TUESDAY, messageId: 'm6@willow.example', live: false });
    await draftDue(TUESDAY);
    assert.equal((await one('SELECT send_at FROM deal_answers WHERE company_id = $1', [done])).send_at, null, 'answered by hand already: waits');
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
    await sendDue(new Date(TUESDAY.getTime() + 3600000));
    assert.equal(sent.filter((m) => m.companyId === id).length, 0);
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
    // our number is always in the email, and what they asked for on the call is given now
    assert.match(p.system, /Our phone and WhatsApp number: \+923000000000/);
    assert.match(p.system, /Give them what they asked for, now/);
    assert.match(p.system, /do not greet the email with that name/);
  });

  await t.test('"we got your email" answers are recognised by their words; a short real answer is not', () => {
    assert.equal(looksAutomatic('RE: OSIM: enquiries', "Thank you for your email enquiry. We've received your request, and a dedicated team member will be assigned to assist you within 48 business hours."), true);
    assert.equal(looksAutomatic('Re: x', 'Thank you for your enquiry. Your message has been safely received and will be passed on to the appropriate member of our team.'), true);
    assert.equal(looksAutomatic('HHY Auto Reply Re: x', 'Thank you'), true);
    assert.equal(looksAutomatic('Re: x', 'We will respond to any other client emails within 5-7 business days. Thank you for your patience.'), true);
    assert.equal(looksAutomatic('Re: Marshall Auto Care: enquiries', 'Hi,\n\nPls send\n\nSent from Outlook for Android'), false);
    assert.equal(looksAutomatic('RE: x', 'Thank you for your email.\n\nPlease UNSUBSCRIBE\n\nJennie Thomson'), false, 'an unsubscribe is a real answer');
    assert.equal(looksAutomatic('Re: x', 'Yes please, send me the details and call me on Friday.'), false);
    assert.equal(looksAutomatic('RE: Birchfields: enquiries', 'This mail box is unmonitored. If your query is of an urgent nature please\ncontact the surgery on 0161 224 9813.'), true);
    assert.equal(looksAutomatic('Re: x', 'Our practice is closed over Christmas and will reopen on Monday the 4th of January. Please leave a message.'), true);
    assert.equal(looksAutomatic('Re: x', 'We are closed on Sundays but yes, please call me on Monday morning about the demo.'), false);
  });

  await t.test('an answer written at night goes at the start of their working day, never at night', async () => {
    const id = await addCompany('Night Owl Dental', 'info@nightowl.example', { time_zone: 'Australia/Sydney', country_code: 'au' });
    aiReply = { intent: 'interested', summary: 'Send details', subject: 'Re: x', body: 'Hi\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    const night = at('2026-03-03T12:00:00Z'); // 23:00 in Sydney
    await replyIn({ from: 'info@nightowl.example', subject: 'x', text: 'send details', at: night, messageId: 'm-night@nightowl.example' });
    await draftDue(night);
    const a = await one('SELECT send_at FROM deal_answers WHERE company_id = $1', [id]);
    assert.equal(new Date(a.send_at).toISOString(), '2026-03-03T21:00:00.000Z', '8 am in Sydney the next morning');
  });

  await t.test('a real email that was never answered is caught up; automatic answers stop counting as replies', async () => {
    const missed = await addCompany('Marsh Auto', 'info@marshauto.example', { result: 'replied' });
    const autoOnly = await addCompany('Robot Yoga', 'hello@robotyoga.example', { result: 'replied' });
    threadOutside.inbox = async (addresses: string[]) => {
      if (addresses.includes('info@marshauto.example')) return [{ from: 'info@marshauto.example', subject: 'Re: Marsh Auto: enquiries', text: 'Hi,\n\nPls send', at: TUESDAY }];
      if (addresses.includes('hello@robotyoga.example')) return [{ from: 'hello@robotyoga.example', subject: 'Re: x', text: "Thanks for reaching out! We've received your message and will get back to you within 48 hours.", at: TUESDAY }];
      return [];
    };
    aiReply = { intent: 'interested', summary: 'Asks us to send the details', subject: 'Re: Marsh Auto', body: 'Hi,\n\nHere are the details.\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    const got = await catchUpReplies(TUESDAY, true);
    threadOutside.inbox = async () => [];
    assert.equal(got.answered, 1);
    assert.equal(got.reset, 1);
    const a = await one('SELECT * FROM deal_answers WHERE company_id = $1', [missed]);
    assert.equal(a.state, 'ready');
    assert.notEqual(a.send_at, null, 'goes by itself');
    assert.match(a.their_text, /Pls send/);
    assert.equal((await one('SELECT result FROM companies WHERE id = $1', [autoOnly])).result, 'waiting');
    // run again: nothing new
    assert.deepEqual(await catchUpReplies(TUESDAY, true), { answered: 0, reset: 0 });
  });
  await t.test('a demo nobody answered gets the follow-up too, unless its pilot is running', async () => {
    const quiet = await addCompany('Quiet Clinic', 'info@quiet.example');
    await db.query(`INSERT INTO company_calls (company_id, status, demo_id, demo_sent_at) VALUES ($1, 'done', 77, '2026-02-20T10:00:00Z')`, [quiet]);
    const running = await addCompany('Busy Clinic', 'info@busy.example');
    await db.query(`INSERT INTO company_calls (company_id, status, demo_id, demo_sent_at) VALUES ($1, 'done', 78, '2026-02-20T10:00:00Z')`, [running]);
    await db.query(`INSERT INTO deals (demo_id, company_id, stage) VALUES (78, $1, 'pilot')`, [running]);
    aiReply = { intent: 'other', summary: '', subject: 'Re: your demo', body: 'Hi,\n\nDid you get a chance to try it?\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    await nudgeTick(TUESDAY);
    assert.equal((await one(`SELECT count(*)::int AS n FROM deal_answers WHERE company_id = $1 AND kind = 'nudge'`, [quiet])).n, 1);
    assert.equal((await one(`SELECT count(*)::int AS n FROM deal_answers WHERE company_id = $1`, [running])).n, 0);
  });

  await t.test('a yes to starting hands over to the free pilot: its email answers them, not a second one', async () => {
    const realStart = closeHooks.onStart;
    const realLine = closeHooks.pilotLine;
    const asked: unknown[] = [];
    closeHooks.pilotLine = async () => '- Offer the free 7-day pilot.';
    closeHooks.onStart = async (who) => { asked.push(who); return true; };
    const yes = await addCompany('Yes Dental', 'info@yes.example');
    aiReply = { intent: 'start', summary: 'Wants to go live', subject: 'Re: demo', body: 'Hi,\n\nGreat, details follow.\n\nZia Shafique\nGreatodeal', whatsapp: '' };
    aiCalls = [];
    await replyIn({ from: 'owner@yes.example', subject: 'Re: demo', text: 'Yes, let us start the trial', at: TUESDAY, messageId: 'y1@yes.example' });
    await draftDue(TUESDAY);
    assert.match(aiCalls[0].system, /free 7-day pilot/);
    assert.match(aiCalls[0].system, /start = they say yes/);
    assert.deepEqual(asked, [{ companyId: yes }]);
    const a = await one('SELECT * FROM deal_answers WHERE company_id = $1', [yes]);
    assert.deepEqual([a.state, a.intent], ['skipped', 'start']);
    assert.equal((await one('SELECT result FROM companies WHERE id = $1', [yes])).result, 'meeting');
    // when there is no demo to start from, the answer goes as usual
    closeHooks.onStart = async () => false;
    const early = await addCompany('Early Dental', 'info@early.example');
    await replyIn({ from: 'owner@early.example', subject: 'Re: hello', text: 'Yes, sign us up', at: TUESDAY, messageId: 'e1@early.example' });
    await draftDue(TUESDAY);
    assert.equal((await one('SELECT state FROM deal_answers WHERE company_id = $1', [early])).state, 'ready');
    closeHooks.onStart = realStart;
    closeHooks.pilotLine = realLine;
  });

  await t.test('answer at once: a reply at night is answered now, and a shared phone makes a hot lead', async () => {
    const { contactOutside, hotContacts, contactDone } = await import('../contactShare');
    const told: string[] = [];
    const realTell = contactOutside.tell;
    const realWa = contactOutside.whatsapp;
    contactOutside.tell = async (title) => { told.push(title); };
    contactOutside.whatsapp = async (text) => { told.push(text); };
    await saveDealSettings({ replyNow: true, autoSend: true, whatsapp: '923011060841' });
    const id = await addCompany('Night Owl Dental', 'hello@nightowl-dental.example');
    const night = at('2026-03-03T23:30:00Z'); // 11.30 pm in London
    aiReply = { intent: 'interested', summary: 'Wants a call', subject: 'Re: hello', body: 'Thanks! WhatsApp: +923011060841', whatsapp: 'Hi' };
    sent.length = 0;
    await replyIn({ from: 'hello@nightowl-dental.example', subject: 'Re: hello', at: night,
      text: 'Yes please call me on +44 7700 900123 or write to lee@nightowl.example\n\nOn Mon, Sara wrote:\n> WhatsApp +923011060841' });
    await draftDue(night);
    assert.equal(sent.filter((m) => m.companyId === id).length, 1); // gone at once, at night
    const c = await one('SELECT contact_details, contact_shared_at FROM companies WHERE id = $1', [id]);
    assert.deepEqual(c.contact_details, { phones: ['+44 7700 900123'], emails: ['lee@nightowl.example'], links: [] });
    assert.ok(told.some((x) => x.startsWith('Hot lead: Night Owl Dental')) && told.some((x) => x.startsWith('HOT LEAD')));
    assert.equal((await listDeals()).deals.find((d) => d.id === id)?.group, 'contact');
    assert.ok((await hotContacts()).some((h) => h.id === String(id)));
    assert.ok(await contactDone('company', String(id)));
    assert.notEqual((await listDeals()).deals.find((d) => d.id === id)?.group, 'contact');
    contactOutside.tell = realTell;
    contactOutside.whatsapp = realWa;
  });
});
