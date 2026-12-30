import OpenAI from 'openai';
import { db } from '../../config/pg';
import { decryptSecret, encryptSecret } from './secrets';

/**
 * The second, cheaper voice line (Telnyx). The call agent uses it when the first line
 * (Retell) says its balance has run out, or always, when the admin picks "Telnyx only".
 *
 * - The same agent is made here: same words, same name, a natural voice, a low-cost model.
 * - A call is started with Telnyx's "AI call" (a TeXML application + the assistant).
 * - When the call is over, its transcript is read back from Telnyx and our own AI fills in
 *   the same fields the first line gives (outcome, email, score...), so every page works the same.
 *
 * Telnyx can change field names; every request below drops its extras one by one when refused.
 */

export const TELNYX_BASE = (process.env.TELNYX_API_BASE || 'https://api.telnyx.com/v2').replace(/\/+$/, '');
const KEY_SOURCE = 'telnyx';
export const DEFAULT_TELNYX_MODEL = 'moonshotai/Kimi-K2.6';
export const FALLBACK_VOICE = 'Telnyx.Ultra.Clara';
export const ENDED_AFTER_SILENCE_MS = 60 * 1000; // no new words for this long: the call is over
export const NOBODY_AFTER_MS = 4 * 60 * 1000; // no conversation at all by then: nobody picked up

export class TelnyxError extends Error {}

export async function telnyxKey(): Promise<string> {
  const { rows } = await db().query('SELECT secret FROM finder_keys WHERE source = $1', [KEY_SOURCE]);
  if (!rows[0]) return '';
  try {
    return decryptSecret(rows[0].secret);
  } catch {
    return '';
  }
}

export async function saveTelnyxKey(key: string): Promise<void> {
  await db().query(
    'INSERT INTO finder_keys (source, secret) VALUES ($1, $2) ON CONFLICT (source) DO UPDATE SET secret = EXCLUDED.secret, updated_at = now()',
    [KEY_SOURCE, encryptSecret(key)]
  );
}

async function realCall(method: string, path: string, body?: unknown): Promise<any> {
  const key = await telnyxKey();
  if (!key) throw new TelnyxError('Add the Telnyx key first.');
  let res: Response;
  try {
    res = await fetch(TELNYX_BASE + path, {
      method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new TelnyxError('Telnyx did not answer.');
  }
  const text = await res.text();
  if (res.status >= 400) throw new TelnyxError(`Telnyx ${method} ${path.split('?')[0]} → ${res.status}: ${text.slice(0, 240)}`);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

let ai: OpenAI | null = null;
/** Reads a finished call and fills the fields. Returns the parsed JSON object. */
async function realAnalyse(system: string, user: string): Promise<any> {
  if (!process.env.OPENAI_API_KEY) throw new TelnyxError('No AI key on the server (OPENAI_API_KEY).');
  ai = ai || new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const r = await ai.chat.completions.create({
    model: process.env.CALL_ANALYSIS_MODEL || process.env.DEAL_MODEL || 'gpt-4o-mini',
    temperature: 0,
    max_tokens: 700,
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  });
  return JSON.parse(r.choices[0]?.message?.content || '{}');
}

/** Swapped for fakes in tests. */
export const tx = { call: realCall, analyse: realAnalyse };

/** The first line refused because its money ran out (or it has no key): the cheaper line takes the call. */
export const outOfMoney = (message: string) => /balance|credit|insufficient|payment|billing|funds|\b402\b|quota|add the voice platform key/i.test(message || '');

const idOf = (r: any): string => String(r?.id || r?.data?.id || '');

/**
 * Grown-up, calm business voices, best first. Young or playful voices (Pixie, Julia, Olivia, Sarah, Luna...)
 * sound like a child on a phone line, so they are never picked.
 */
export const MATURE_VOICES = ['Elizabeth', 'Deborah', 'Ashley', 'Wendy'];
const nameOf = (id: string) => String(id || '').split('.').pop() || '';
export const isMatureVoice = (id: string) => MATURE_VOICES.some((n) => n.toLowerCase() === nameOf(id).toLowerCase());

/** A calm, grown-up English voice: the first one of MATURE_VOICES that Telnyx offers, else Telnyx's own. */
export async function pickVoice(chosen: string): Promise<string> {
  if (chosen && isMatureVoice(chosen)) return chosen;
  try {
    const r = await tx.call('GET', '/text-to-speech/voices?provider=inworld');
    const list: any[] = Array.isArray(r?.data) ? r.data : Array.isArray(r?.voices) ? r.voices : Array.isArray(r) ? r : [];
    const idOfVoice = (v: any) => String(v.id || v.voice_id || '');
    const named = (v: any) => `${nameOf(idOfVoice(v))} ${v.name || ''}`.toLowerCase();
    for (const want of MATURE_VOICES) {
      const hit = list.find((v) => new RegExp(`\\b${want.toLowerCase()}\\b`).test(named(v)) && idOfVoice(v));
      if (hit) return idOfVoice(hit);
    }
  } catch {
    // the list could not be read: Telnyx's own natural voice
  }
  return FALLBACK_VOICE;
}

/** The TeXML application calls go out through (and that answers the number). Made once. */
export async function ensureApp(appId: string, voiceUrl: string): Promise<string> {
  if (appId) {
    try {
      await tx.call('GET', `/texml_applications/${appId}`);
      return appId;
    } catch {
      // gone: make a new one
    }
  }
  const made = await tx.call('POST', '/texml_applications', { friendly_name: 'Greatodeal AI calls', voice_url: voiceUrl, voice_method: 'post' });
  const id = idOf(made);
  if (!id) throw new TelnyxError('Telnyx did not return the application id.');
  return id;
}

/**
 * Calls can go out through the application only when it has an outbound voice profile (Telnyx error 10010).
 * Uses the account's first profile, or makes one, and puts it on the application. '' when done, else why not.
 */
/** Countries the line may call: where the companies are, plus Pakistan for the owner's own test calls. */
export const CALL_COUNTRIES = ['US', 'CA', 'GB', 'AU', 'AE', 'IE', 'NZ', 'DE', 'FR', 'NL', 'ES', 'IT', 'PK'];

/** The profile lets calls go to every country of CALL_COUNTRIES (else Telnyx stops them: error 10010, "not whitelisted"). */
export async function allowCountries(profileId: string): Promise<string> {
  try {
    const p = (await tx.call('GET', `/outbound_voice_profiles/${profileId}`))?.data || {};
    const have: string[] = Array.isArray(p.whitelisted_destinations) ? p.whitelisted_destinations : [];
    const want = [...new Set([...have, ...CALL_COUNTRIES])];
    if (want.length === have.length && p.service_plan === 'global') return '';
    try {
      await tx.call('PATCH', `/outbound_voice_profiles/${profileId}`, { whitelisted_destinations: want, service_plan: 'global' });
    } catch {
      await tx.call('PATCH', `/outbound_voice_profiles/${profileId}`, { whitelisted_destinations: want });
    }
    return '';
  } catch (err) {
    return err instanceof Error ? err.message : 'The countries could not be allowed.';
  }
}

export async function ensureOutbound(appId: string, voiceUrl: string): Promise<string> {
  try {
    const app = (await tx.call('GET', `/texml_applications/${appId}`))?.data || {};
    if (app?.outbound?.outbound_voice_profile_id) return allowCountries(String(app.outbound.outbound_voice_profile_id));
    const list = await tx.call('GET', '/outbound_voice_profiles?page[size]=20');
    let profile = String((Array.isArray(list?.data) ? list.data : []).find((p: any) => p.enabled !== false)?.id || '');
    if (!profile) {
      const made = await tx.call('POST', '/outbound_voice_profiles', {
        name: 'Greatodeal AI calls', traffic_type: 'conversational', service_plan: 'global', enabled: true,
        whitelisted_destinations: CALL_COUNTRIES,
      });
      profile = idOf(made);
    }
    if (!profile) return 'Telnyx did not give an outbound voice profile.';
    const body = { friendly_name: app.friendly_name || 'Greatodeal AI calls', voice_url: app.voice_url || voiceUrl, outbound: { outbound_voice_profile_id: profile } };
    await tx.call('PATCH', `/texml_applications/${appId}`, body);
    return allowCountries(profile);
  } catch (err) {
    return err instanceof Error ? err.message : 'The outbound profile could not be set.';
  }
}

/** The number answers through our application. Best effort: '' when done, else why not. */
export async function linkNumber(number: string, appId: string): Promise<string> {
  try {
    const found = await tx.call('GET', `/phone_numbers?filter[phone_number]=${encodeURIComponent(number)}`);
    const id = String(found?.data?.[0]?.id || '');
    if (!id) return `Telnyx does not list the number ${number} in this account.`;
    await tx.call('PATCH', `/phone_numbers/${id}`, { connection_id: appId });
    return '';
  } catch (err) {
    return err instanceof Error ? err.message : 'The number could not be linked.';
  }
}

export interface AssistantInput { name: string; model: string; instructions: string; greeting: string; voice: string; minutes: number }

const hangup = { type: 'hangup', hangup: { description: 'End the call when the talk is over, on voicemail, or when the person asks to stop.' } };

/** The bodies tried in turn: the full one first, then with the extras dropped one by one. */
export function assistantBodies(a: AssistantInput): any[] {
  const base = { name: a.name, model: a.model, instructions: a.instructions, greeting: a.greeting };
  const voice = { voice_settings: { voice: a.voice, voice_speed: 0.95 }, transcription: { model: 'deepgram/nova-3' } };
  const phone = {
    telephony_settings: {
      // long enough for a real talk with objections; a short quiet moment never ends it.
      // No voicemail_detection here: it took real people for machines and hung up. The agent ends voicemail calls itself.
      time_limit_secs: Math.max(60, a.minutes * 60), user_idle_timeout_secs: 45,
    },
  };
  // the person can cut in at any moment and the agent stops to listen (dropped if Telnyx refuses the field)
  const listen = { interruption_settings: { enable: true } };
  return [
    { ...base, ...voice, ...phone, ...listen, tools: [hangup] },
    { ...base, ...voice, ...phone, tools: [hangup] },
    { ...base, ...voice, telephony_settings: { time_limit_secs: Math.max(60, a.minutes * 60) }, tools: [hangup] },
    { ...base, ...voice },
    { ...base, voice_settings: { voice: a.voice } },
    { ...base, voice_settings: { voice: FALLBACK_VOICE } },
    base,
  ];
}

/** Makes or updates one assistant. Returns its id. */
export async function makeAssistant(id: string, a: AssistantInput): Promise<string> {
  const bodies = assistantBodies(a);
  let last: unknown = null;
  if (id) {
    // updated in place (Telnyx documents both verbs for it); only when every try fails is a new one made
    for (const body of bodies) {
      for (const method of ['POST', 'PATCH']) {
        try {
          await tx.call(method, `/ai/assistants/${id}`, body);
          return id;
        } catch (err) {
          last = err;
        }
      }
    }
  }
  for (const body of bodies) {
    try {
      const made = idOf(await tx.call('POST', '/ai/assistants', body));
      if (made) return made;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new TelnyxError('Telnyx did not make the assistant.');
}

/** Starts one call. Returns an id for it when Telnyx gives one ('' otherwise). */
export async function startCall(appId: string, assistantId: string, from: string, to: string, variables: Record<string, string>, test = false): Promise<string> {
  const body = { From: from, To: to, AIAssistantId: assistantId, AIAssistantDynamicVariables: variables };
  let made: any;
  // the same request for test calls: without the answering-machine fields Telnyx never dialled out (30 Dec 2026).
  // The machine check only reports now; nothing hangs up on it (no voicemail_detection on the assistant).
  void test;
  try {
    made = await tx.call('POST', `/texml/ai_calls/${appId}`, { ...body, MachineDetection: 'Enable', AsyncAmd: true });
  } catch (err) {
    if (!(err instanceof TelnyxError) || !/→ 4\d\d/.test(err.message) || /→ 40[13]/.test(err.message)) throw err;
    made = await tx.call('POST', `/texml/ai_calls/${appId}`, body); // the answering-machine extras refused: without them
  }
  const d = made?.data || made || {};
  return String(d.call_sid || d.CallSid || d.conversation_id || d.call_control_id || d.sid || '').slice(0, 80);
}

const digits = (s: unknown) => String(s || '').replace(/\D/g, '').slice(-9);

/** The conversation Telnyx kept for this call: the newest one of this assistant with this number, since it began. */
export async function findConversation(assistantId: string, to: string, since: Date): Promise<any | null> {
  const after = new Date(since.getTime() - 60_000).toISOString();
  const q = [
    `${encodeURIComponent('metadata->assistant_id')}=eq.${encodeURIComponent(assistantId)}`,
    `created_at=gte.${encodeURIComponent(after)}`, 'order=created_at.desc', 'limit=20',
  ].join('&');
  const r = await tx.call('GET', `/ai/conversations?${q}`);
  const list: any[] = Array.isArray(r?.data) ? r.data : [];
  const want = digits(to);
  return list.find((c) => digits(c?.metadata?.telnyx_end_user_target) === want || JSON.stringify(c?.metadata || {}).replace(/\D/g, '').includes(want)) || null;
}

export interface Line { role: 'agent' | 'user'; text: string; at: number }

export async function conversationLines(conversationId: string): Promise<Line[]> {
  const r = await tx.call('GET', `/ai/conversations/${conversationId}/messages?page[size]=100`);
  const list: any[] = Array.isArray(r?.data) ? r.data : [];
  return list
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && String(m.text || m.content || '').trim())
    .map((m) => ({ role: m.role === 'assistant' ? 'agent' as const : 'user' as const, text: String(m.text || m.content).trim(), at: Date.parse(m.created_at || m.sent_at || '') || 0 }))
    .sort((a, b) => a.at - b.at);
}

export const transcriptOf = (lines: Line[]) => lines.map((l) => `${l.role === 'agent' ? 'Agent' : 'User'}: ${l.text}`).join('\n');

/** Our own AI fills the same fields the first line fills after a call. */
export async function analyse(transcript: string, fields: Array<{ name: string; description: string; choices?: string[] }>): Promise<{ summary: string; custom: Record<string, any> }> {
  const list = fields.map((f) => `- ${f.name}: ${f.description}${f.choices ? ` One of: ${f.choices.join(', ')}.` : ''}`).join('\n');
  const system = 'You read the transcript of a business phone call and fill in fields about it. Answer only with a JSON object. '
    + 'Use only what was said in the call; leave a field as an empty string when it was not said.';
  const user = `Fields:\n- call_summary: Two or three short sentences: what was said and how it ended.\n${list}\n\nTranscript:\n${transcript.slice(0, 20000)}`;
  const j = await tx.analyse(system, user);
  const custom: Record<string, any> = {};
  for (const f of fields) if (j?.[f.name] !== undefined && j[f.name] !== null) custom[f.name] = j[f.name];
  return { summary: String(j?.call_summary || '').slice(0, 4000), custom };
}

type Balance = { balance: number; available: number; currency: string };
let balanceSeen: { at: number; value: Balance | null } = { at: 0, value: null };

/** The money left on the cheaper line (asked at most once a minute). null when it cannot be read. */
export async function balance(): Promise<Balance | null> {
  if (Date.now() - balanceSeen.at < 60_000) return balanceSeen.value;
  let value: Balance | null = null;
  try {
    const d = (await tx.call('GET', '/balance'))?.data || {};
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);
    value = { balance: n(d.balance), available: n(d.available_credit ?? d.balance), currency: String(d.currency || 'USD') };
  } catch {
    value = null;
  }
  balanceSeen = { at: Date.now(), value };
  return value;
}
