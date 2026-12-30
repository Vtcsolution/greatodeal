import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, assistantBodies, outOfMoney, startCall, transcriptOf, tx, TelnyxError, FALLBACK_VOICE } from '../telnyx';

test('the first line running out of money moves the call to the cheaper line; other errors do not', () => {
  assert.equal(outOfMoney('POST /v2/create-phone-call → 402: Insufficient balance'), true);
  assert.equal(outOfMoney('POST /v2/create-phone-call → 400: not enough credit'), true);
  assert.equal(outOfMoney('Add the voice platform key first.'), true);
  assert.equal(outOfMoney('POST /v2/create-phone-call → 400: invalid to_number'), false);
  assert.equal(outOfMoney('The voice platform did not answer.'), false);
});

test('the agent is tried with every extra first, then with them dropped, ending with the plainest one', () => {
  const bodies = assistantBodies({ name: 'A', model: 'm', instructions: 'i', greeting: 'g', voice: 'Inworld.Max.Hank', minutes: 6 });
  assert.equal(bodies[0].voice_settings.voice, 'Inworld.Max.Hank');
  assert.equal(bodies[0].telephony_settings.time_limit_secs, 360);
  assert.equal(bodies[0].tools[0].type, 'hangup');
  assert.ok(bodies.some((b) => b.voice_settings?.voice === FALLBACK_VOICE));
  assert.deepEqual(Object.keys(bodies[bodies.length - 1]).sort(), ['greeting', 'instructions', 'model', 'name']);
});

test('a call starts with answering-machine detection, and again without it when Telnyx refuses that', async () => {
  const sent: any[] = [];
  const real = tx.call;
  tx.call = async (_m: string, path: string, body?: any) => {
    sent.push({ path, body });
    if (body.MachineDetection) throw new TelnyxError(`Telnyx POST ${path} → 422: unknown field`);
    return { data: { call_sid: 'CA123' } };
  };
  try {
    const id = await startCall('app1', 'assistant-1', '+15550001111', '+447700900123', { company_name: 'Smile' });
    assert.equal(id, 'CA123');
    assert.equal(sent.length, 2);
    assert.equal(sent[1].path, '/texml/ai_calls/app1');
    assert.equal(sent[1].body.AIAssistantId, 'assistant-1');
    assert.equal(sent[1].body.AIAssistantDynamicVariables.company_name, 'Smile');
  } finally {
    tx.call = real;
  }
});

test('a refused key is not retried without the extras', async () => {
  const real = tx.call;
  let n = 0;
  tx.call = async (_m: string, path: string) => {
    n += 1;
    throw new TelnyxError(`Telnyx POST ${path} → 401: unauthorized`);
  };
  try {
    await assert.rejects(startCall('app1', 'a', '+1', '+2', {}), /401/);
    assert.equal(n, 1);
  } finally {
    tx.call = real;
  }
});

test('the finished call is written out and our AI fills the same fields as the first line', async () => {
  const text = transcriptOf([{ role: 'agent', text: 'Hi, this is Sara.', at: 1 }, { role: 'user', text: 'Send it to bob@smile.co.uk', at: 2 }]);
  assert.equal(text, 'Agent: Hi, this is Sara.\nUser: Send it to bob@smile.co.uk');
  const real = tx.analyse;
  tx.analyse = async () => ({ call_summary: 'They want the demo.', outcome: 'interested', contact_email: 'bob@smile.co.uk', lead_score: 90, extra: 'x' });
  try {
    const r = await analyse(text, [{ name: 'outcome', description: 'd', choices: ['interested'] }, { name: 'contact_email', description: 'd' }, { name: 'lead_score', description: 'd' }]);
    assert.equal(r.summary, 'They want the demo.');
    assert.deepEqual(r.custom, { outcome: 'interested', contact_email: 'bob@smile.co.uk', lead_score: 90 });
  } finally {
    tx.analyse = real;
  }
});

test('Sara gets a calm grown-up voice, never a young one', async () => {
  const { pickVoice, isMatureVoice } = await import('../telnyx');
  assert.equal(isMatureVoice('Inworld.Max.Pixie'), false);
  assert.equal(isMatureVoice('Inworld.Max.Elizabeth'), true);
  const real = tx.call;
  tx.call = async () => ({ data: [{ id: 'Inworld.Max.Pixie' }, { id: 'Inworld.Max.Olivia' }, { id: 'Inworld.Max.Deborah' }, { id: 'Inworld.Max.Elizabeth' }] });
  try {
    assert.equal(await pickVoice('Inworld.Max.Olivia'), 'Inworld.Max.Elizabeth');
    assert.equal(await pickVoice('Inworld.Max.Deborah'), 'Inworld.Max.Deborah');
  } finally {
    tx.call = real;
  }
});
