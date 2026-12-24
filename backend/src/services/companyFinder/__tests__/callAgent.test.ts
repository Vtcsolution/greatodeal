import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import {
  askAboutStuck, callByHand, e164, getCallSettings, hook, inWindow, leadScore, leadTemp, nextTime, outside, parseHours, placeDue, prompt, queueReady, retime, saveCallSettings,
  saveVoiceKey, setup, signatureOk, takeBack, testCall, websiteGaps,
} from '../callAgent';
import { deleteCompanyRow } from '../pgStore';
import { companyThread, sendReply, threadOutside } from '../mailThread';

// The AI call agent against a real PostgreSQL engine inside the test. The voice
// platform, the mail sender and the team alert are fakes: no real call, no real email.

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-call-agent';

let lite: PGlite;
let db: Db;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

const sent: Array<{ method: string; path: string; body: any }> = [];
const mails: Array<{ to: string; subject: string; text: string }> = [];
const told: string[] = [];
let getCall: any = null;

// Tuesday 10:15 in London, 11:15 in Paris (winter time); the Sunday before.
const TUESDAY = new Date('2026-12-15T10:15:00Z');
const SUNDAY = new Date('2026-12-13T12:00:00Z');
const DAYS = [1, 2, 3];
const HOURS = parseHours('10:00-11:30, 14:00-16:00');

async function addCompany(name: string, over: Record<string, unknown> = {}): Promise<number> {
  const c = { country_code: 'gb', phone: '020 7946 0000', opens: 1, stage: 'emailed', email: `hello@${name.toLowerCase()}.example`, ...over } as Record<string, unknown>;
  const row = await one(
    `INSERT INTO companies (name, town, country, country_code, phone, email, website, domain_key, business_type, stage, opens, emailed_at, unsub_token, unsubscribed)
     VALUES ($1, 'London', 'United Kingdom', $2, $3, $4, $5, $6, 'dental', $7, $8, now() - interval '2 days', $9, $10) RETURNING id`,
    [name, c.country_code, c.phone, c.email, `https://${name.toLowerCase()}.example`, `${name.toLowerCase()}.example`, c.stage, c.opens, `tok-${name}`, c.unsubscribed === true]
  );
  return row.id as number;
}

test('AI call agent', async (t) => {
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
  t.after(async () => {
    useDbForTests(null);
    await lite.close();
  });

  outside.platform = async (method: string, path: string, body?: unknown) => {
    sent.push({ method, path, body });
    if (path === '/v2/create-phone-call') return { call_id: `call_${sent.length}` };
    if (path === '/create-retell-llm') return { llm_id: 'llm_new' };
    if (path === '/create-agent') return { agent_id: 'agent_new' };
    if (path === '/list-voices') return [{ voice_id: 'voice_m', gender: 'male' }, { voice_id: 'voice_f', gender: 'female', accent: 'British', provider: 'elevenlabs' }];
    if (path.startsWith('/v2/get-call/')) return getCall;
    return {};
  };
  outside.mail = async (email) => {
    mails.push(email);
    return 'msg@greatodeal.example';
  };
  outside.tell = async (title: string) => {
    told.push(title);
  };

  await t.test('numbers, hours and the signature', () => {
    assert.equal(e164('020 7946 0000', 'gb'), '+442079460000');
    assert.equal(e164('+1 (938) 666-9504', ''), '+19386669504');
    assert.equal(e164('0044 20 7946 0000', 'fr'), '+442079460000');
    assert.equal(e164('7946 0000', 'zz'), '');
    assert.deepEqual(parseHours('9-17'), [[540, 1020]]);
    assert.deepEqual(parseHours('ten to four'), []);
    assert.ok(inWindow(TUESDAY, 'Europe/London', DAYS, HOURS));
    assert.ok(!inWindow(SUNDAY, 'Europe/London', DAYS, HOURS));
    assert.equal(nextTime(SUNDAY, 'Europe/London', DAYS, HOURS).toISOString(), '2026-12-15T10:00:00.000Z');
    assert.equal(nextTime(TUESDAY, 'Europe/London', [0, 4], parseHours('9:00-17:00')).toISOString(), '2026-12-18T09:00:00.000Z'); // Friday 9:00

    const body = Buffer.from('{"event":"call_ended"}');
    const stamp = String(Date.now());
    const digest = crypto.createHmac('sha256', 'key_1').update(Buffer.concat([body, Buffer.from(stamp)])).digest('hex');
    assert.ok(signatureOk(body, `v=${stamp},d=${digest}`, 'key_1'));
    assert.ok(!signatureOk(body, `v=${stamp},d=${digest}`, 'key_2'));
    assert.ok(!signatureOk(body, `v=${Number(stamp) - 10 * 60 * 1000},d=${digest}`, 'key_1'), 'an old message is refused');
    assert.ok(!signatureOk(body, undefined, 'key_1'));
  });

  await t.test('nothing is called before set up; set up makes both agents', async () => {
    await addCompany('Early');
    assert.equal(await placeDue(TUESDAY), 0);
    await assert.rejects(setup(), /key and the number/);
    await saveVoiceKey('key_test_123');
    await saveCallSettings({ fromNumber: '+19386669504' });
    await setup();
    const s = await getCallSettings();
    assert.equal(s.agentId, 'agent_new');
    assert.equal(s.inboundAgentId, 'agent_new');
    assert.equal(s.voiceId, 'voice_f');
    assert.ok(sent.some((x) => x.path === '/update-phone-number/+19386669504' && x.body.inbound_agent_id === 'agent_new'));
    const made = sent.find((x) => x.path === '/create-retell-llm')!.body;
    const agent0 = () => sent.find((x) => x.path === '/create-agent')!.body;
    assert.ok(!/\bAI\b/.test(made.begin_message), 'the first words do not mention AI');
    assert.ok(made.begin_message.includes('from Great O Deal'), 'the name is said as three clear words');
    assert.ok(!made.general_prompt.includes('Greatodeal') && made.general_prompt.includes('Never say what their website HAS'));
    assert.ok(made.general_prompt.includes('never say you are a human'));
    assert.ok(made.general_prompt.includes('NEVER end the call on the first'));
    // Sara knows the plans and their prices, and asks the quickest way to reach them
    assert.ok(made.general_prompt.includes('PLANS AND PRICES') && made.general_prompt.includes('$79 a month') && made.general_prompt.includes('Never give a discount'));
    assert.ok(made.general_prompt.includes('quickest way to reach them'));
    assert.ok(!/\{\{[^}]*\$/.test(made.general_prompt), 'no broken placeholders');
    assert.ok(agent0().voicemail_option?.action?.type === 'hangup', 'an answering machine is hung up on');
    assert.ok(prompt().includes('WHEN THEY PUSH BACK') && prompt().includes('WHAT TO RECOMMEND') && prompt().includes('WHAT AI AUTOMATION IS'));
    const agent = agent0();
    assert.ok(agent.webhook_url.endsWith('/api/calls/hook'));
    assert.equal(agent.voice_speed, 0.9);
    await db.query('DELETE FROM companies');
  });

  await t.test('only warm companies join the line, each at its own best time; every country by default', async () => {
    const warm = await addCompany('Warm');
    await db.query(`UPDATE companies SET signals = '{"liveChat": true, "booking": false, "whatsappButton": false, "contactForm": true, "platform": "WordPress"}'::jsonb WHERE id = $1`, [warm]);
    await addCompany('Cold', { opens: 0 });
    await addCompany('Nophone', { phone: '' });
    await addCompany('Stopped', { unsubscribed: true });
    await addCompany('NotEmailed', { stage: 'to_send' });
    const paris = await addCompany('Paris', { country_code: 'fr', phone: '01 42 68 53 00' });

    assert.equal(await queueReady(SUNDAY), 2);
    const line = (await db.query('SELECT * FROM company_calls ORDER BY company_id')).rows;
    assert.deepEqual(line.map((c) => c.company_id), [warm, paris]);
    assert.equal(line[0].to_number, '+442079460000');
    assert.equal(line[1].to_number, '+33142685300');
    assert.equal(new Date(line[0].call_after).toISOString(), '2026-12-15T10:00:00.000Z');
    assert.equal(new Date(line[1].call_after).toISOString(), '2026-12-15T09:00:00.000Z', '10:00 in Paris');
    assert.equal(await queueReady(SUNDAY), 0, 'never twice in the line');

    assert.equal(await placeDue(SUNDAY), 0, 'not its time yet');
    assert.equal(await placeDue(TUESDAY), 2);
    const call = sent.filter((x) => x.path === '/v2/create-phone-call').find((x) => x.body.to_number === '+442079460000')!.body;
    assert.equal(call.from_number, '+19386669504');
    assert.equal(call.override_agent_id, 'agent_new');
    assert.equal(call.retell_llm_dynamic_variables.company_name, 'Warm');
    const vars = call.retell_llm_dynamic_variables;
    assert.equal(vars.business_kind, 'dental practices');
    // what its own website lacks, most important for a dental practice first, and what we would add
    assert.equal(vars.website_missing, 'no online booking, no WhatsApp button');
    assert.ok(vars.first_fix.startsWith('online booking'));
    assert.ok(vars.other_fixes.startsWith('a WhatsApp button'));
    assert.ok(vars.niche_help.includes('books check-ups'));
    const parisVars = sent.filter((x) => x.path === '/v2/create-phone-call').find((x) => x.body.to_number === '+33142685300')!.body.retell_llm_dynamic_variables;
    assert.ok(parisVars.website_missing.includes('do not mention'), 'a website that was not read is never talked about');
    assert.deepEqual(websiteGaps({ liveChat: false, booking: false, whatsappButton: true, contactForm: true }, 'law').map((g) => g.missing), ['no live chat', 'no online booking']);
    assert.equal((await one('SELECT status FROM company_calls WHERE company_id = $1', [warm])).status, 'calling');

    // only chosen countries; cold companies too when "warm only" is off
    await db.query('DELETE FROM company_calls');
    await saveCallSettings({ countries: 'FR', warmOnly: false });
    assert.equal(await queueReady(SUNDAY), 1);
    await saveCallSettings({ countries: '' });
    assert.equal(await queueReady(SUNDAY), 2, 'Warm and Cold');
    // new hours move the line; turning it off empties it
    await saveCallSettings({ days: '0,4', hours: '09:00-17:00' });
    assert.equal(await retime(TUESDAY), 3);
    assert.equal(new Date((await one('SELECT call_after FROM company_calls WHERE company_id = $1', [warm])).call_after).toISOString(), '2026-12-18T09:00:00.000Z');
    assert.equal(await takeBack(), 3);
    await saveCallSettings({ days: '1,2,3', hours: '10:00-11:30, 14:00-16:00', warmOnly: true });
    await db.query('DELETE FROM company_calls');
    await db.query('DELETE FROM companies');
  });

  await t.test('a yes: the report is kept, the promised email goes once, the team is told, never called again', async () => {
    const id = await addCompany('Bright', { opens: 0 }); // by hand: cold companies too
    await db.query(`UPDATE companies SET signals = '{"liveChat": false, "booking": true, "whatsappButton": true, "contactForm": true, "platform": ""}'::jsonb WHERE id = $1`, [id]);
    const made = await callByHand(id, 'now', TUESDAY);
    assert.equal(made.error, '');
    const call = await one('SELECT * FROM company_calls WHERE id = $1', [made.callId]);
    assert.equal(call.status, 'calling');

    const start = Date.now();
    const data = {
      call_id: call.provider_call_id, start_timestamp: start, end_timestamp: start + 95000, disconnection_reason: 'agent_hangup',
      transcript: 'Agent: Hi\nUser: Yes send it', recording_url: 'https://rec.example/1.wav',
      call_analysis: { call_summary: 'The owner wants the details.', custom_analysis_data: { outcome: 'interested', contact_name: 'Emma Stone', contact_email: 'emma@bright.example', next_step: 'Make the demo.', lead_score: 92, lead_reason: 'Said yes to the demo and gave her email.' } },
    };
    assert.equal(await hook({ event: 'call_analyzed', call: data }), true);
    assert.equal(await hook({ event: 'call_analyzed', call: data }), true); // the same message twice: one email, one alert
    const done = await one('SELECT * FROM company_calls WHERE id = $1', [made.callId]);
    assert.equal(done.status, 'done');
    assert.equal(done.outcome, 'interested');
    assert.equal(done.seconds, 95);
    assert.equal(done.recording_url, 'https://rec.example/1.wav');
    assert.ok(done.transcript.includes('Yes send it'));
    assert.equal(done.info_note, 'Sent to emma@bright.example');
    assert.equal(done.lead_score, 92);
    assert.equal(done.lead_reason, 'Said yes to the demo and gave her email.');
    assert.equal(leadTemp(done.lead_score), 'hot');
    // no score from the voice platform: a fair one from how the call ended; none when nobody talked
    assert.deepEqual([leadScore('callback', undefined), leadScore('not_interested', ''), leadScore('interested', '140'), leadScore('no_answer', 80)], [60, 10, 100, null]);
    assert.deepEqual([leadTemp(60), leadTemp(10), leadTemp(null)], ['warm', 'cold', '']);
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, 'emma@bright.example');
    assert.equal(mails[0].subject, 'Bright: the details, as promised on the phone');
    assert.ok(mails[0].text.includes('Hi Emma,') && mails[0].text.includes('Unsubscribe'));
    assert.ok(mails[0].text.includes('What I noticed on your website') && mails[0].text.includes('- a chat on the website'));
    assert.ok(!mails[0].text.includes('{noticed}'));
    assert.deepEqual(told, ['AI call: Bright wants the details']);
    assert.equal((await one('SELECT result FROM companies WHERE id = $1', [id])).result, 'replied');
    assert.equal((await callByHand(id, 'now', TUESDAY)).error, 'Already interested');
    assert.equal(await deleteCompanyRow(String(id)), false, 'a company that was phoned is never deleted');
    assert.equal(await hook({ event: 'call_ended', call: { call_id: 'someone-elses-call' } }), false);

    // the mail server refused it: the admin sends it again from the call's card, and it goes once
    const { sendInfoAgain } = require('../callAgent');
    await db.query(`UPDATE company_calls SET info_sent_at = NULL, info_note = 'Not sent: the mail server said no' WHERE id = $1`, [made.callId]);
    assert.equal(await sendInfoAgain(made.callId), 'Sent to emma@bright.example');
    assert.equal(await sendInfoAgain(made.callId), 'Sent to emma@bright.example');
    assert.equal(mails.length, 2);
    mails.pop();
    assert.equal(await sendInfoAgain(999999), null);
  });

  await t.test('nobody picks up: tried again another day; "do not call" ends it for good', async () => {
    const id = await addCompany('Quiet');
    assert.equal(await queueReady(TUESDAY), 1);
    assert.equal(await placeDue(TUESDAY), 1);
    const first = await one(`SELECT * FROM company_calls WHERE company_id = $1`, [id]);
    await hook({ event: 'call_ended', call: { call_id: first.provider_call_id, disconnection_reason: 'dial_no_answer' } });
    const unanswered = await one('SELECT outcome, lead_score FROM company_calls WHERE id = $1', [first.id]);
    assert.equal(unanswered.outcome, 'no_answer');
    assert.equal(unanswered.lead_score, null, 'nobody talked: no score');
    assert.equal(await queueReady(new Date()), 0, 'not again the same day');
    const later = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    assert.equal(await queueReady(later), 1);
    const second = await one(`SELECT * FROM company_calls WHERE company_id = $1 AND status = 'queued'`, [id]);
    await db.query('UPDATE company_calls SET call_after = $2::timestamptz WHERE id = $1', [second.id, TUESDAY.toISOString()]);
    assert.equal(await placeDue(TUESDAY), 1);
    const placed = await one('SELECT * FROM company_calls WHERE id = $1', [second.id]);
    await hook({ event: 'call_analyzed', call: { call_id: placed.provider_call_id, transcript: 'User: please do not call again', call_analysis: { custom_analysis_data: { outcome: 'do_not_call' } } } });
    assert.equal((await one('SELECT do_not_call FROM companies WHERE id = $1', [id])).do_not_call, true);
    assert.equal((await one('SELECT lead_score FROM company_calls WHERE id = $1', [second.id])).lead_score, 0, 'do not call: cold, 0%');
    assert.equal(await queueReady(new Date(later.getTime() + 9 * 24 * 60 * 60 * 1000)), 0);
    assert.equal(told.length, 1, 'no alert for a no');
  });

  await t.test('a test call is kept, and a call with no end message is asked about', async () => {
    await assert.rejects(testCall('12345'), /country code/);
    const real = await addCompany('Mirror', { opens: 0 });
    await testCall('+447700900123', real); // "call me as" a real company: its own details, my phone
    const asMirror = sent[sent.length - 1].body;
    assert.equal(asMirror.to_number, '+447700900123');
    assert.equal(asMirror.retell_llm_dynamic_variables.company_name, 'Mirror');
    await db.query(`DELETE FROM company_calls WHERE mode = 'test'`);
    await testCall('+447700900123');
    const call = await one(`SELECT * FROM company_calls WHERE mode = 'test'`);
    assert.equal(call.status, 'calling');
    assert.equal(call.company_id, null);
    getCall = { call_id: call.provider_call_id, call_status: 'ended', start_timestamp: 1000, end_timestamp: 61000, transcript: 'Agent: Hi, this is Sara\nUser: Hello',
      recording_url: 'https://rec.example/t.wav', call_analysis: { call_summary: 'A test.', custom_analysis_data: { outcome: 'interested' } } };
    assert.equal(await askAboutStuck(new Date(Date.now() + 5 * 60 * 1000)), 1);
    const done = await one('SELECT * FROM company_calls WHERE id = $1', [call.id]);
    assert.equal(done.status, 'done');
    assert.equal(done.seconds, 60);
    assert.equal(done.recording_url, 'https://rec.example/t.wav');
    assert.equal(mails.length, 1, 'no email for a test call');
  });

  await t.test('a call made to us is kept apart and the team is told once', async () => {
    const data: any = { call_id: 'call_in_1', direction: 'inbound', from_number: '+447700900555', to_number: '+19386669504' };
    assert.equal(await hook({ event: 'call_started', call: data }), true);
    Object.assign(data, { start_timestamp: 1000, end_timestamp: 121000, transcript: 'Agent: Hello\nUser: I run a clinic', recording_url: 'https://rec.example/in.wav',
      call_analysis: { call_summary: 'A clinic owner asks for a demo.', custom_analysis_data: { caller_type: 'business', contact_name: 'Mia', contact_email: 'mia@clinic.example', next_step: 'Email Mia a demo time.' } } });
    await hook({ event: 'call_analyzed', call: data });
    await hook({ event: 'call_analyzed', call: data });
    const row = await one(`SELECT * FROM company_calls WHERE mode = 'inbound'`);
    assert.equal(row.outcome, 'inbound');
    assert.equal(row.from_number, '+447700900555');
    assert.equal(row.seconds, 120);
    assert.equal(row.contact_email, 'mia@clinic.example');
    assert.deepEqual(told.slice(1), ['Phone call from a business']);
  });

  await t.test('a yes on the phone: the demo is made, waits for the OK, and its login goes out in their daytime', async () => {
    const { approveDemo, crmReady, demoPreview, demoTick, demoTraining, engineKeys, engineStatus, forgetEngine, holdDemo, makeDemo, openDemo, saveCallSettings, trainDemo } = require('../callAgent');
    const asked: any[] = [];
    const engine: any[] = [];
    let n = 0;
    // the demo maker is not running: nothing is made
    (outside as any).crm = async () => { throw new Error('The demo engine did not answer.'); };
    forgetEngine();
    assert.equal(await demoTick(TUESDAY), 0, 'not running: nothing is made');
    assert.equal((await engineStatus()).ok, false);
    // it runs beside the website: no address, no key
    (outside as any).crm = async (method: string, path: string, body?: any) => {
      if (path !== '/demo') {
        engine.push({ method, path, body });
        if (path === '/ping') return { ok: true, chat: true, voice: false, voice_key: true, voice_public_key: false, voice_agents: 0, voice_agents_of: 13, demos: 2 };
        if (path === '/demos/41') return { brief: 'They are a dental practice.', agent_name: 'Sara' };
        if (path === '/demos/41/open') return { link: 'https://crm.example/go/admin-look' };
        return { ok: true };
      }
      asked.push({ method, path, body });
      n += 1;
      return { ok: true, id: 41, link: `https://crm.example/go/token${n}`, login: 'https://crm.example/login', page: 'https://crm.example/c/bright', email: body.email, password: `pass-word-${n}`, days: 30, site: { items: 4, pages: 12 } };
    };
    forgetEngine();
    assert.equal(await crmReady(), true);
    assert.deepEqual([(await engineStatus()).chat, (await engineStatus()).voice, (await engineStatus()).demos], [true, false, 2]);
    // the voice key the website already has is handed over; a key typed on the Demos page too
    await engineKeys({ voicePublicKey: 'public_key_typed' });
    const given = engine.find((e) => e.path === '/connections/voice');
    assert.equal(given.body.values.RETELL_PUBLIC_KEY, 'public_key_typed');
    assert.ok(given.body.values.RETELL_API_KEY, 'the saved voice key goes with it');
    const state = async () => one(`SELECT * FROM company_calls WHERE outcome = 'interested' AND company_id IS NOT NULL`);

    // made by itself, but nothing is emailed before the admin says yes
    const before = mails.length;
    assert.equal(await demoTick(TUESDAY), 0);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].path, '/demo');
    assert.equal(asked[0].body.email, 'emma@bright.example');
    assert.equal(asked[0].body.name, 'Bright');
    assert.ok(asked[0].body.brief.includes('The owner wants the details.') && asked[0].body.brief.includes('no live chat'));
    assert.equal(asked[0].body.require_site, true, 'no demo unless every page of its website is read and learned');
    assert.equal(asked[0].body.website, 'https://bright.example');
    let call = await state();
    assert.equal(call.demo_state, 'ready');
    assert.equal(call.demo_note, 'Made after reading 12 pages of their website; the chat and phone assistant learned them. Waiting for your OK before it is emailed.');
    assert.equal(call.demo_url, 'https://crm.example/c/bright');
    assert.ok(!call.demo_data.includes('pass-word-1'), 'the login is kept encrypted');
    assert.ok(told.includes('Demo ready for your OK: Bright'));
    // the admin reads and changes what the assistant knows, and opens the dashboard, all from here
    assert.equal(call.demo_id, 41);
    assert.equal((await demoTraining(call.id)).brief, 'They are a dental practice.');
    assert.equal(await trainDemo(call.id, 'Closed on Sundays. Offer the Tuesday clinic.'), true);
    assert.equal(engine.find((e) => e.path === '/demos/41/train').body.brief, 'Closed on Sundays. Offer the Tuesday clinic.');
    assert.equal(await openDemo(call.id), 'https://crm.example/go/admin-look');
    await demoTick(TUESDAY);
    assert.equal(asked.length, 1, 'made once');
    assert.equal(mails.length, before);

    // the admin reads the email first
    const preview = await demoPreview(call.id);
    assert.equal(preview.to, 'emma@bright.example');
    assert.equal(preview.subject, 'Your Bright AI assistant is live. Talk to it');
    for (const piece of ['Hi Emma,', 'https://crm.example/go/token1', 'Email: emma@bright.example', 'Password: pass-word-1', 'it has read every page of your website', 'Unsubscribe']) {
      assert.ok(preview.text.includes(piece), piece);
    }
    assert.ok(!/\{[a-zA-Z]+\}/.test(preview.text), 'no empty slot left in the email');

    // approved on a Sunday: it waits for the company's own calling hours
    const ok = await approveDemo(call.id, SUNDAY);
    assert.ok(new Date(ok.sendAt).getTime() > SUNDAY.getTime());
    assert.equal(await demoTick(SUNDAY), 0);
    assert.equal(mails.length, before);
    // "do not send" stops it; approved again inside their hours, it goes at once
    assert.equal(await holdDemo(call.id), 'Not sent: you chose not to send it.');
    assert.equal(await demoTick(TUESDAY), 0);
    assert.equal(new Date((await approveDemo(call.id, TUESDAY)).sendAt).getTime(), TUESDAY.getTime());
    assert.equal(await demoTick(TUESDAY), 1);
    assert.equal(mails.length, before + 1);
    assert.equal(mails[mails.length - 1].to, 'emma@bright.example');
    assert.ok(mails[mails.length - 1].text.includes('Password: pass-word-1'));
    call = await state();
    assert.equal(call.demo_state, 'sent');
    assert.equal(call.demo_note, 'Sent to emma@bright.example');
    assert.equal(call.demo_data, '', 'the login is forgotten once it is sent');
    // the conversation page: our demo email is kept without the password, their answer is shown without our quoted text
    threadOutside.inbox = async (addresses: string[]) => (addresses.includes('emma@bright.example')
      ? [{ from: 'emma@bright.example', subject: 'Re: demo', text: 'Looks good, call me.\n\nOn Tue, 15 Dec 2026, Sara wrote:\n> Hi Emma', at: new Date('2027-01-01T10:00:00Z') }] : []);
    const replies: string[] = [];
    threadOutside.mail = async (m: any) => { replies.push(`${m.to}|${m.subject}|${m.text}`); return 'id'; };
    let thread = await companyThread(call.company_id);
    const demoMail = thread!.items.find((i) => i.kind === 'Demo email')!;
    assert.ok(demoMail.text.includes('Password: (hidden)') && !demoMail.text.includes('pass-word-1'));
    assert.equal(thread!.items[thread!.items.length - 1].text, 'Looks good, call me.');
    assert.equal(thread!.replyTo, 'emma@bright.example');
    assert.equal(await sendReply(call.company_id, thread!.replyTo, thread!.replySubject, 'Thanks Emma, I will call at 3.'), '');
    assert.equal(replies[0], 'emma@bright.example|Re: demo|Thanks Emma, I will call at 3.');
    thread = await companyThread(call.company_id);
    assert.ok(thread!.items.some((i) => i.kind === 'Your reply' && i.text === 'Thanks Emma, I will call at 3.'));
    assert.equal(await sendReply(call.company_id, 'not-an-address', 'x', 'y'), 'That email address does not look right.');
    assert.ok(told.includes('Demo sent: Bright'));
    assert.equal(await demoTick(TUESDAY), 0, 'once only');
    assert.equal(await demoPreview(call.id), null);
    assert.equal(await approveDemo(call.id, TUESDAY), null);

    // made again by hand: a new password, and it waits for the OK again
    await makeDemo(call.id, true);
    assert.equal((await state()).demo_state, 'ready');
    assert.ok((await demoPreview(call.id)).text.includes('Password: pass-word-2'));
    assert.equal(mails.length, before + 1);

    // "send by themselves": made and approved in one go, sent inside their hours without an OK
    await saveCallSettings({ demoAuto: true });
    await db.query(`UPDATE company_calls SET demo_state = '', demo_data = '', demo_note = '', demo_tries = 0 WHERE id = $1`, [call.id]);
    assert.equal(await demoTick(TUESDAY), 1);
    assert.equal((await state()).demo_state, 'sent');
    assert.ok(mails[mails.length - 1].text.includes('Password: pass-word-3'));
    await saveCallSettings({ demoAuto: false });

    // the demo maker fails on one demo: the reason is kept, and it is tried three times at most
    await db.query(`UPDATE company_calls SET demo_state = '', demo_data = '', demo_note = '', demo_tries = 0 WHERE id = $1`, [call.id]);
    const works = (outside as any).crm;
    (outside as any).crm = async (method: string, path: string, body?: any) => {
      if (path === '/demo') throw new Error('The demo engine said: no.');
      return works(method, path, body);
    };
    for (let i = 0; i < 5; i++) await demoTick(TUESDAY);
    const failed = await state();
    assert.equal(failed.demo_note, 'Not made: The demo engine said: no.');
    assert.equal(failed.demo_tries, 3);
    assert.ok(told.includes('Demo not made: Bright'), 'the admin is told after the third try');

    // no website: never made by itself; the admin can make it from the call alone
    await db.query(`UPDATE company_calls SET demo_state = '', demo_data = '', demo_note = '', demo_tries = 0 WHERE id = $1`, [call.id]);
    await db.query(`UPDATE companies SET website = '' WHERE id = $1`, [call.company_id]);
    (outside as any).crm = works;
    const askedBefore = asked.length;
    await demoTick(TUESDAY);
    await demoTick(TUESDAY);
    assert.equal(asked.length, askedBefore, 'nothing asked of the demo maker');
    assert.ok((await state()).demo_note.startsWith('Waiting: this company has no website'));
    assert.ok(told.includes('Demo not made: Bright has no website'));
    await makeDemo(call.id, true);
    assert.equal(asked[asked.length - 1].body.require_site, false);
    assert.equal((await state()).demo_state, 'ready');
    await db.query(`UPDATE companies SET website = 'https://bright.example' WHERE id = $1`, [call.company_id]);

    // what the company does in its demo: kept on its card once, and the admin is told once per round
    const { demoActivityOf, demoActivityTick } = require('../callAgent');
    const asks: string[] = [];
    (outside as any).crm = async (method: string, path: string) => {
      if (path === '/ping') return { ok: true, chat: true };
      asks.push(path);
      if (path === '/activity?after=0') return { ok: true, last: 7, events: [
        { id: 5, demo: 41, kind: 'signin', text: 'Opened the demo with the one-click link', at: '2026-12-16T19:20:00+00:00' },
        { id: 6, demo: 41, kind: 'chat', text: 'Wrote to the AI in the chat: "Does AXA cover laser?"', at: '2026-12-16T19:23:00+00:00' },
        { id: 7, demo: 999, kind: 'page', text: 'Opened the page: Inbox', at: '2026-12-16T19:24:00+00:00' }, // not a demo of ours
      ] };
      return { ok: true, last: 7, events: [] };
    };
    forgetEngine();
    const toldBefore = told.length;
    assert.equal(await demoActivityTick(), 2);
    assert.equal(await demoActivityTick(), 0);
    assert.deepEqual(asks, ['/activity?after=0', '/activity?after=7']);
    assert.ok(told[toldBefore].endsWith('is using their demo'));
    assert.equal(told.length, toldBefore + 1);
    const did = (await demoActivityOf([call.id])).get(call.id);
    assert.equal(did.total, 2);
    assert.equal(did.items[0].text, 'Wrote to the AI in the chat: "Does AXA cover laser?"'); // newest first
  });

  await t.test('a demo made by hand: company, email and one prompt; the website comes from the email; it waits for the OK', async () => {
    const { createHandDemo, demoPreview, demoTick, forgetEngine } = require('../callAgent');
    const made: any[] = [];
    (outside as any).crm = async (method: string, path: string, body?: any) => {
      if (path === '/ping') return { ok: true, chat: true };
      if (path === '/demo') {
        made.push(body);
        return { ok: true, id: 77, link: 'https://crm.example/go/hand', login: 'https://crm.example/login', page: 'https://crm.example/c/northwind', email: body.email, password: 'hand-pass-1', days: 30, site: { pages: 6 } };
      }
      return { ok: true, events: [] };
    };
    forgetEngine();
    await assert.rejects(createHandDemo({ company: '', email: 'x@y.example' }), /company name/);
    await assert.rejects(createHandDemo({ company: 'Northwind', email: 'not-an-email' }), /email/);
    const r = await createHandDemo({ company: 'Northwind Clinics', email: 'Owner@Northwind.example', contactName: 'Lena Park', country: 'United States', city: 'Austin',
      prompt: 'We are a physiotherapy clinic. Offer a free first assessment. Book Monday to Friday 8 to 6.' });
    assert.ok(r.note.includes('https://northwind.example'));
    await new Promise((done) => setTimeout(done, 50)); // made in the background
    await demoTick(TUESDAY);
    assert.equal(made.length, 1, 'made once, not twice');
    assert.equal(made[0].website, 'https://northwind.example');
    assert.equal(made[0].require_site, true);
    assert.ok(made[0].brief.includes('Offer a free first assessment') && made[0].brief.includes('every call, chat and WhatsApp'));
    const row = await one('SELECT k.mode, k.demo_state, c.do_not_call, c.stage, c.country_code FROM company_calls k JOIN companies c ON c.id = k.company_id WHERE k.id = $1', [r.id]);
    assert.deepEqual([row.mode, row.demo_state, row.do_not_call, row.stage, row.country_code], ['demo', 'ready', true, 'emailed', 'us']);
    const { countryCodeOf } = require('../callAgent');
    assert.deepEqual([countryCodeOf('South Africa', '', ''), countryCodeOf('', 'https://cravf.co.za', ''), countryCodeOf('UK', '', ''), countryCodeOf('', '', 'a@b.com')], ['za', 'za', 'gb', '']);
    const email = await demoPreview(r.id);
    assert.ok(email.text.includes('Hi Lena,') && email.text.includes('We built an AI assistant for Northwind Clinics') && !email.text.includes('As promised on our call'));
    // a free email address and no website: made from the prompt alone
    const g = await createHandDemo({ company: 'Solo Coach', email: 'solo.coach@gmail.com', prompt: 'Life coaching sessions online.' });
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(made.length, 2);
    assert.deepEqual([made[1].website, made[1].require_site], ['', false]);
    assert.ok(g.note.includes('from your prompt'));
  });

  await t.test('a message on our website contact form: a demo is made and emailed at once, any hour, once per email', async () => {
    const { demoFromContactForm, demoTick, forgetEngine } = require('../callAgent');
    const made: any[] = [];
    (outside as any).crm = async (method: string, path: string, body?: any) => {
      if (path === '/ping') return { ok: true, chat: true };
      if (path === '/demo') {
        made.push(body);
        return { ok: true, id: 78, link: 'https://crm.example/go/form', login: 'https://crm.example/login', page: 'https://crm.example/c/brightsmile', email: body.email, password: 'form-pass-1', days: 30, site: { pages: 3 } };
      }
      return { ok: true, events: [] };
    };
    forgetEngine();
    const before = mails.length;
    const r = await demoFromContactForm({ fullName: 'Sara Khan', email: 'sara@brightsmile.example', services: 'AI receptionist', message: 'We miss calls at lunch.' });
    assert.ok(r && r.id);
    await new Promise((done) => setTimeout(done, 80));
    assert.equal(made.length, 1);
    assert.equal(made[0].website, 'https://brightsmile.example');
    assert.equal(made[0].name, 'Brightsmile');
    assert.ok(made[0].brief.includes('We miss calls at lunch.'));
    const LATER = new Date(Date.now() + 7 * 86_400_000);
    await demoTick(LATER);
    const row = await one('SELECT demo_state, auto_send FROM company_calls WHERE id = $1', [r.id]);
    assert.deepEqual([row.demo_state, row.auto_send], ['sent', true]);
    assert.equal(mails.length, before + 1);
    assert.equal(mails[mails.length - 1].to, 'sara@brightsmile.example');
    assert.equal(await demoFromContactForm({ email: 'SARA@brightsmile.example', message: 'again' }), null, 'once per email in 30 days');
  });

  await t.test('switched off until a day: calling switches itself back on then, once', async () => {
    const { callTick } = await import('../callAgent');
    await saveCallSettings({ isOn: false, resumeAt: new Date(Date.now() + 86_400_000).toISOString() });
    await callTick();
    assert.equal((await getCallSettings()).isOn, false, 'not before the day');
    await saveCallSettings({ resumeAt: new Date(Date.now() - 60_000).toISOString() });
    await callTick();
    const s = await getCallSettings();
    assert.equal(s.isOn, true);
    assert.equal(s.resumeAt, '');
    await saveCallSettings({ isOn: false });
  });
});
