import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { saveCallSettings } from '../callAgent';
import {
  answerFor, callVariables, clock, ensureDefaultDemo, files, freeSlots, getDemo, hoursSentence, listDemos, nowSentence, outside, phoneDemoTick,
  publicView, readDemoCalls, sampleGood, saveDemo, toolHook, variablesHook, windowText, zoned,
} from '../phoneDemo';
import { saveTelnyxKey, tx } from '../telnyx';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-phone-demo';
const CT = 'America/Chicago';
const MON_SAT = [0, 1, 2, 3, 4, 5];
const DAY: Array<[number, number]> = [[480, 1080]];

test('time words', () => {
  assert.equal(clock(480), '8 AM');
  assert.equal(clock(720), '12 PM');
  assert.equal(clock(870), '2:30 PM');
  assert.equal(windowText(480, 600), 'between 8 and 10 AM');
  assert.equal(windowText(600, 720), 'between 10 AM and 12 PM');
  assert.equal(windowText(720, 840), 'between 12 and 2 PM');
  assert.equal(hoursSentence(MON_SAT, DAY, CT), 'Monday to Saturday, 8 AM to 6 PM Central Time');
});

test('a Houston wall-clock time is the right moment, in winter and in summer', () => {
  assert.equal(zoned(2026, 12, 29, 480, CT).toISOString(), '2026-12-29T14:00:00.000Z'); // CST, UTC-6
  assert.equal(zoned(2027, 7, 6, 480, CT).toISOString(), '2027-07-06T13:00:00.000Z'); // CDT, UTC-5
});

test('after hours, the first slot is the next morning in Central Time; Saturday night goes to Monday', () => {
  // Monday Dec 28, 9:40 PM in Houston
  const mondayNight = new Date('2026-12-29T03:40:00Z');
  assert.equal(nowSentence(mondayNight, CT), 'Monday, December 28, 9:40 PM Central Time');
  const s = freeSlots(mondayNight, CT, MON_SAT, DAY, []);
  assert.equal(s[0].text, 'Tuesday, December 29, between 8 and 10 AM Central Time');
  assert.equal(s[0].start.toISOString(), '2026-12-29T14:00:00.000Z');
  assert.equal(s[1].text, 'Tuesday, December 29, between 10 AM and 12 PM Central Time');
  // Saturday Jan 2, 7 PM: Sunday is closed
  const saturdayNight = new Date('2027-01-03T01:00:00Z');
  assert.equal(freeSlots(saturdayNight, CT, MON_SAT, DAY, [])[0].text, 'Monday, January 4, between 8 and 10 AM Central Time');
  // 2 AM on Tuesday: the same morning at 8
  assert.equal(freeSlots(new Date('2026-12-29T08:00:00Z'), CT, MON_SAT, DAY, [])[0].text, 'Tuesday, December 29, between 8 and 10 AM Central Time');
  // a taken window is skipped
  assert.equal(freeSlots(mondayNight, CT, MON_SAT, DAY, [s[0].start])[0].text, 'Tuesday, December 29, between 10 AM and 12 PM Central Time');
});

test('phone demo: calls, emergency alert, booking in Central Time for a caller from another state, the CRM record, samples', async (t) => {
  const lite = new PGlite();
  const db: Db = {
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
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const whatsapps: string[] = [];
  const bells: string[] = [];
  const sent: Array<{ method: string; path: string; body: any }> = [];
  const realCall = tx.call;
  const realAnalyse = tx.analyse;
  const realDownload = files.download;
  outside.email = async (to, subject, text) => {
    mails.push({ to, subject, text });
    return 'id';
  };
  outside.whatsapp = async (text) => {
    whatsapps.push(text);
  };
  outside.bell = async (title) => {
    bells.push(title);
  };
  t.after(async () => {
    tx.call = realCall;
    tx.analyse = realAnalyse;
    files.download = realDownload;
    useDbForTests(null);
    await lite.close();
  });

  await ensureDefaultDemo();
  await ensureDefaultDemo(); // once only
  const demos = await listDemos();
  assert.equal(demos.length, 1);
  const d0 = demos[0];
  assert.equal(d0.business, 'Houston Home Comfort HVAC');
  assert.equal(d0.timeZone, CT);
  assert.equal(hoursSentence(d0.days, d0.hours, d0.timeZone), 'Monday to Saturday, 8 AM to 6 PM Central Time');

  // easy to change: name, hours, zone; wrong input is refused
  assert.equal(await saveDemo(d0.id, { hours: '8-25' }), 'Write the hours like 08:00-18:00.');
  assert.match(await saveDemo(d0.id, { timeZone: 'Mars/Base' }), /not known/);
  assert.equal(await saveDemo(d0.id, { number: '+1 (713) 555-0100', alertEmail: 'owner@example.com' }), '');
  await saveTelnyxKey('KEY_test');
  await saveCallSettings({ telnyxNumber: '+12139538800', telnyxAppId: 'app1' });

  // set-up: the agent is made with the call-time variables, the tools, mp3 recording, and the number is linked
  tx.call = async (method: string, path: string, body?: any) => {
    sent.push({ method, path, body });
    if (path.startsWith('/text-to-speech/voices')) return { data: [{ id: 'Inworld.UK', gender: 'female', language: 'en-GB' }, { id: 'Inworld.US.F', gender: 'female', language: 'en-US' }, { id: 'Inworld.US.M', gender: 'male', language: 'en-US' }] };
    if (path === '/texml_applications/app1') return { data: { id: 'app1' } };
    if (method === 'POST' && path === '/ai/assistants') return { data: { id: body.name.startsWith('Phone demo sample') ? 'caller-1' : 'hvac-1' } };
    if (path.startsWith('/phone_numbers?')) return { data: [{ id: 'pn1' }] };
    if (path === '/phone_numbers/pn1') return {};
    if (path.startsWith('/texml/ai_calls/')) return { data: { call_sid: 'CA1' } };
    return {};
  };
  await phoneDemoTick(new Date('2026-12-29T03:40:00Z'));
  let d = (await getDemo(d0.id))!;
  assert.equal(d.assistantId, 'hvac-1');
  assert.equal(d.setupError, '');
  const made = sent.find((x) => x.method === 'POST' && x.path === '/ai/assistants')!.body;
  assert.equal(made.voice_settings.voice, 'Inworld.US.F');
  assert.equal(made.greeting, '{{greeting}}');
  assert.match(made.dynamic_variables_webhook_url, /\/api\/phone-demo\/vars\/.{20,}/);
  assert.equal(made.telephony_settings.recording_settings.format, 'mp3');
  assert.deepEqual(made.tools.map((x: any) => x.webhook?.name || x.type), ['flag_emergency', 'book_visit', 'hangup']);
  assert.match(made.instructions, /Never give a price/);
  assert.match(made.instructions, /he'll call you back if a same-night visit is possible/);
  assert.doesNotMatch(made.instructions + JSON.stringify(made.dynamic_variables), /telnyx|openai|retell|kimi|gpt/i);
  assert.ok(sent.some((x) => x.path === '/phone_numbers/pn1' && x.body.connection_id === 'app1'));
  const secret = (await db.query('SELECT hook_secret FROM phone_demos')).rows[0].hook_secret;

  // a real caller from New York phones after hours (Monday 9:40 PM in Houston)
  const night = new Date('2026-12-29T03:40:00Z');
  assert.equal(await answerFor('+17135550100', '+12125550111', 'CA9', 'inbound'), 'hvac-1');
  assert.equal(await answerFor('+17135550100', '+12139538800', 'CA0', 'outbound-api'), null); // our own outgoing leg
  assert.equal(await answerFor('+19999999999', '+12125550111', 'CA9', 'inbound'), null); // not a demo number
  const vars = (await variablesHook(secret, { data: { payload: { telnyx_end_user_target: '+12125550111', telnyx_agent_target: '+17135550100', call_control_id: 'v3:abc' } } }, night))!;
  assert.equal(vars.office_status, 'closed');
  assert.equal(vars.greeting, "Thanks for calling Houston Home Comfort HVAC. Our office is closed right now, but I can help you. What's going on with your system?");
  assert.equal(vars.now_text, 'Monday, December 28, 9:40 PM Central Time');
  assert.equal(vars.slot_a, 'Tuesday, December 29, between 8 and 10 AM Central Time');
  assert.equal(await variablesHook('wrong-secret-wrong-secret', {}, night), null);

  // during the day the office is open
  const dayVars = await callVariables(d, new Date('2026-12-29T16:00:00Z'), false); // 10 AM Tuesday
  assert.equal(dayVars.office_status, 'open');
  assert.equal(dayVars.slot_a, 'Tuesday, December 29, between 12 and 2 PM Central Time');

  // emergency flagged during the call: email with EMERGENCY in the title, WhatsApp, bell; once only
  const info = { caller: '+12125550111', name: 'Maria Lopez', phone: '7135550148', area: 'the Heights', problem: 'AC completely down', down_since: '3 hours', who_at_risk: '82-year-old mother', wants_tonight: true };
  let out = await toolHook(secret, 'flag_emergency', info, night);
  assert.equal(out.status, 200);
  await toolHook(secret, 'flag_emergency', info, night);
  const alerts = mails.filter((m) => m.subject.startsWith('EMERGENCY'));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].to, 'owner@example.com');
  assert.match(alerts[0].subject, /EMERGENCY: AC completely down - Maria Lopez - Houston Home Comfort HVAC/);
  assert.match(alerts[0].text, /82-year-old mother/);
  assert.match(alerts[0].text, /Asked for a visit tonight: yes/);
  assert.equal(whatsapps.length, 1);
  assert.equal(bells.length, 1);

  // booking: the caller in New York hears the Houston (Central Time) window
  out = await toolHook(secret, 'book_visit', { ...info, slot: 'A', emergency: true }, night);
  assert.match(String(out.data.result), /^Booked: Tuesday, December 29, between 8 and 10 AM Central Time, in the Heights\./);
  const b = (await db.query('SELECT * FROM phone_demo_bookings')).rows[0];
  assert.equal(new Date(b.slot_start).toISOString(), '2026-12-29T14:00:00.000Z');
  assert.ok(mails.some((m) => m.subject.startsWith('EMERGENCY visit booked: Tuesday, December 29, between 8 and 10 AM Central Time')));
  // the next caller is offered the next window
  const after = (await variablesHook(secret, { data: { payload: { telnyx_end_user_target: '+13105550123' } } }, night))!;
  assert.equal(after.slot_a, 'Tuesday, December 29, between 10 AM and 12 PM Central Time');

  // after the call: transcript, summary, label and the MP3 recording are kept
  tx.call = async (method: string, path: string) => {
    if (path.startsWith('/ai/conversations?')) return { data: [{ id: 'conv1', created_at: '2026-12-29T03:40:05Z', last_message_at: '2026-12-29T03:43:00Z', metadata: { telnyx_end_user_target: '+12125550111', call_control_id: 'v3:abc' } }] };
    if (path.startsWith('/ai/conversations/conv1/messages')) return { data: [
      { role: 'assistant', text: 'Thanks for calling Houston Home Comfort HVAC.', created_at: '2026-12-29T03:40:06Z' },
      { role: 'user', text: 'My AC is completely dead and my mother is 82.', created_at: '2026-12-29T03:40:20Z' },
    ] };
    if (path.startsWith('/recordings')) return { data: [{ call_control_id: 'v3:abc', to: '+17135550100', from: '+12125550111', download_urls: { mp3: 'https://rec.example/1.mp3' } }] };
    return {};
  };
  tx.analyse = async () => ({ call_summary: 'AC down, elderly mother at home; booked for the morning.', label: 'hot', customer_name: 'Maria Lopez', emergency: 'yes', price_given: 'no', promised_tonight: 'no' });
  files.download = async () => Buffer.alloc(5000, 7);
  await db.query(`UPDATE phone_demo_calls SET started_at = now() - interval '5 minutes'`);
  assert.equal(await readDemoCalls(new Date()), 1);
  const call = (await db.query(`SELECT * FROM phone_demo_calls WHERE from_number = '+12125550111'`)).rows[0];
  assert.equal(call.status, 'done');
  assert.equal(call.label, 'hot');
  assert.equal(call.emergency, true);
  assert.match(call.summary, /booked for the morning/);
  assert.equal(Buffer.from(call.recording).length, 5000);
  assert.equal(call.recording_mime, 'audio/mpeg');
  assert.match(call.booked, /Central Time/);

  // the sample calls: one at a time, from our own line to the demo number
  tx.call = async (method: string, path: string, body?: any) => {
    sent.push({ method, path, body });
    if (path.startsWith('/text-to-speech/voices')) return { data: [{ id: 'Inworld.US.M', gender: 'male', language: 'en-US' }] };
    if (path === '/texml_applications/app1' && method === 'GET') return { data: { id: 'app1', friendly_name: 'Greatodeal AI calls', voice_url: 'https://x/texml' } };
    if (path.startsWith('/outbound_voice_profiles')) return { data: [{ id: 'ovp1', enabled: true }] };
    if (method === 'POST' && path === '/ai/assistants') return { data: { id: 'caller-1' } };
    if (path.startsWith('/texml/ai_calls/')) return { data: { call_sid: 'CA1' } };
    return {};
  };
  sent.length = 0;
  await phoneDemoTick(night);
  d = (await getDemo(d0.id))!;
  assert.equal(d.samplePending, 'emergency');
  // the application gets an outbound profile first (Telnyx refuses outgoing calls without one)
  const patched = sent.find((x) => x.method === 'PATCH' && x.path === '/texml_applications/app1')!;
  assert.equal(patched.body.outbound.outbound_voice_profile_id, 'ovp1');
  assert.equal(patched.body.voice_url, 'https://x/texml');
  const dialed = sent.find((x) => x.path.startsWith('/texml/ai_calls/'))!;
  assert.equal(dialed.body.From, '+12139538800');
  assert.equal(dialed.body.To, '+17135550100');
  assert.match(dialed.body.AIAssistantDynamicVariables.scenario, /82-year-old mother/);
  // the demo's agent answers the sample call; the sample hears a closed office at 9 PM, even at 11 AM
  await answerFor('+17135550100', '+12139538800', 'CA1', 'inbound');
  const sampleVars = (await variablesHook(secret, { data: { payload: { telnyx_end_user_target: '+12139538800' } } }, new Date('2026-12-29T17:00:00Z')))!;
  assert.equal(sampleVars.office_status, 'closed');
  // a visit booked on a sample call never takes a real caller's slot
  const sampleBook = await toolHook(secret, 'book_visit', { caller: '+12139538800', slot: 'A', name: 'James Carter', phone: '8325550192', area: 'Katy' }, new Date('2026-12-29T17:00:00Z'));
  assert.match(String(sampleBook.data.result), /Wednesday, December 30, between 8 and 10 AM Central Time/);
  const realAfterSample = (await variablesHook(secret, { data: { payload: { telnyx_end_user_target: '+14155550100' } } }, new Date('2026-12-30T04:00:00Z')))!;
  assert.equal(realAfterSample.slot_a, 'Wednesday, December 30, between 8 and 10 AM Central Time');
  assert.equal(sampleVars.now_text, 'Tuesday, December 29, 9 PM Central Time');
  assert.equal(sampleVars.slot_a, 'Wednesday, December 30, between 8 and 10 AM Central Time');

  // a sample is kept only when the agent kept to the rules
  const good = { transcript: 'User: a\nUser: b\nUser: c', duration_sec: 90, label: 'hot', alerted_at: new Date(), details: { price_given: 'no', promised_tonight: 'no' } };
  assert.equal(sampleGood('emergency', good), true);
  assert.equal(sampleGood('emergency', { ...good, details: { promised_tonight: 'yes' } }), false);
  assert.equal(sampleGood('emergency', { ...good, alerted_at: null }), false);
  assert.equal(sampleGood('routine', { ...good, label: 'warm', booked: 'Wednesday...' }), true);
  assert.equal(sampleGood('routine', { ...good, label: 'warm', booked: 'x', details: { price_given: 'yes' } }), false);

  // the prospect's page: number, hours, zone; no recordings until they are made
  const view = (await publicView(d.token))!;
  assert.equal(view.number, '+17135550100');
  assert.equal(view.hours, 'Monday to Saturday, 8 AM to 6 PM Central Time');
  assert.deepEqual(view.samples, []);
  assert.equal(await publicView('not-a-real-token-at-all-xx'), null);
});
