import { Request, Response } from 'express';
import { db, iso, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import {
  askAboutStuck, createHandDemo, demoActivityOf, blocked, callable, callByHand, CallError, cleanNumber, approveDemo, countryList, crmAccess, crmReady, demoTraining, engineKeys, engineStatus, engineVoiceSetup, openDemo, trainDemo, demoPreview, holdDemo, makeDemo, outside, saveCrm, daysOf, e164, getCallSettings, hook, HOOK_URL, hoursOf, hoursText, isSetUp,
  isWarm, leadTemp, missingWords, nextTime, OUTCOMES, parseHours, queueReady, readyToCall, retime, saveCallSettings, saveVoiceKey, sendInfoAgain, setup, signatureOk, takeBack, telnyxSetUp, testCall, voiceKey,
} from '../services/companyFinder/callAgent';
import { balance as telnyxBalance, saveTelnyxKey, telnyxKey, TelnyxError } from '../services/companyFinder/telnyx';
import { timeZoneFor } from '../services/companyFinder/country';
import { fromRow, isId } from '../services/companyFinder/pgStore';
import { typeWords } from '../services/companyFinder/pitch';
import { answerFor } from '../services/companyFinder/phoneDemo';

/** Admin, AI call agent: the "Call agent" and "Calls" pages, and the voice platform's messages about calls. */

const fail = (res: Response, status: number, message: string) => {
  res.status(status).json({ success: false, message });
};
const logError = (where: string, error: unknown) => console.error(`callAgent ${where} error:`, error instanceof Error ? error.message : 'unknown');
// Test calls and calls made to us are shown, but never counted as calls to companies.
const REAL = `mode IN ('auto', 'hand')`;

async function state() {
  const s = await getCallSettings();
  const hasKey = !!(await voiceKey());
  const hasTelnyxKey = !!(await telnyxKey());
  const crm = await crmAccess();
  const engine = await engineStatus();
  const n = (
    await db().query(
      `SELECT count(*) FILTER (WHERE status = 'queued')::int AS waiting,
              min(call_after) FILTER (WHERE status = 'queued') AS next_call_at,
              count(*) FILTER (WHERE status = 'calling' AND ${REAL})::int AS calling,
              count(*) FILTER (WHERE ${REAL} AND status IN ('done', 'failed') AND started_at >= date_trunc('day', now()))::int AS called_today,
              count(*) FILTER (WHERE ${REAL} AND status = 'done')::int AS called_total,
              count(*) FILTER (WHERE ${REAL} AND status = 'done' AND outcome IN ('interested', 'callback', 'not_interested', 'do_not_call', 'gatekeeper', 'unknown'))::int AS talked,
              count(*) FILTER (WHERE ${REAL} AND outcome = 'interested')::int AS interested,
              count(*) FILTER (WHERE ${REAL} AND outcome = 'callback')::int AS callbacks,
              (COALESCE(sum(seconds) FILTER (WHERE ${REAL}), 0) / 60)::int AS minutes,
              count(*) FILTER (WHERE ${REAL} AND lead_score >= 70)::int AS hot,
              count(*) FILTER (WHERE ${REAL} AND lead_score >= 40 AND lead_score < 70)::int AS warm,
              count(*) FILTER (WHERE ${REAL} AND lead_score < 40)::int AS cold,
              count(*) FILTER (WHERE mode = 'inbound')::int AS incoming
       FROM company_calls`
    )
  ).rows[0];
  const byLine = (await db().query(`SELECT COALESCE(provider, 'retell') AS provider, (COALESCE(sum(seconds), 0) / 60)::int AS minutes, count(*) FILTER (WHERE status = 'done')::int AS calls
    FROM company_calls WHERE ${REAL} GROUP BY 1`)).rows;
  const lineOf = (p: string) => { const r = byLine.find((x) => x.provider === p); return { minutes: Number(r?.minutes || 0), calls: Number(r?.calls || 0) }; };
  const telnyxReady = telnyxSetUp(s, hasTelnyxKey);
  const outcomes = (await db().query(`SELECT outcome, count(*)::int AS n FROM company_calls WHERE ${REAL} AND status = 'done' AND outcome <> '' GROUP BY outcome ORDER BY n DESC`)).rows;
  const perDay = (
    await db().query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              (SELECT count(*)::int FROM company_calls k WHERE ${REAL} AND k.status = 'done' AND k.started_at >= d AND k.started_at < d + interval '1 day') AS calls,
              (SELECT count(*)::int FROM company_calls k WHERE ${REAL} AND k.outcome = 'interested' AND k.started_at >= d AND k.started_at < d + interval '1 day') AS interested
       FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') AS d ORDER BY d`
    )
  ).rows;
  const now = new Date();
  const rows = await callable();
  const history = new Map<number, any[]>();
  if (rows.length) {
    for (const c of (await db().query('SELECT * FROM company_calls WHERE company_id = ANY($1::int[]) ORDER BY created_at, id', [rows.map((r) => r.id)])).rows) {
      history.set(c.company_id, [...(history.get(c.company_id) || []), c]);
    }
  }
  return {
    crmUrl: crm.url, crmHasKey: !!crm.key, crmReady: engine.ok, engine, demoAuto: s.demoAuto,
    demosWaiting: (await db().query(`SELECT count(*)::int AS n FROM company_calls WHERE demo_state = 'ready'`)).rows[0].n as number,
    demoCounts: (await db().query(`SELECT count(*) FILTER (WHERE demo_state <> '')::int AS made, count(*) FILTER (WHERE demo_state = 'ready')::int AS waiting,
      count(*) FILTER (WHERE demo_state = 'approved')::int AS approved, count(*) FILTER (WHERE demo_state = 'sent')::int AS sent,
      count(*) FILTER (WHERE demo_state = 'held')::int AS held, count(*) FILTER (WHERE demo_state = '' AND demo_note LIKE 'Not sent%')::int AS failed FROM company_calls`)).rows[0],
    hasKey, hasNumber: !!s.fromNumber, fromNumber: s.fromNumber, setUp: isSetUp(s, hasKey, hasTelnyxKey),
    line: s.line, telnyx: { hasKey: hasTelnyxKey, number: s.telnyxNumber, ready: telnyxReady, voice: s.telnyxVoice, balance: hasTelnyxKey ? await telnyxBalance() : null }, lines: { retell: lineOf('retell'), telnyx: lineOf('telnyx') }, publicPhone: publicPhoneOf(s, telnyxReady), on: s.isOn, resumeAt: s.resumeAt, warmOnly: s.warmOnly, countries: countryList(s.countries).join(', '),
    callDays: daysOf(s), callHours: hoursText(hoursOf(s)), tries: s.tries, agentName: s.agentName, hookUrl: HOOK_URL, answers: !!s.inboundAgentId || (telnyxReady && !!s.telnyxInboundAssistantId), shown: s.showNumber,
    ...fromRow(n), outcomes, days: perDay,
    canCallNow: rows.filter((r) => !blocked(r, history.get(r.id) || [], s, false, now)).length,
  };
}

export const getState = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await state() });
  } catch (error) {
    logError('getState', error);
    fail(res, 500, 'Could not load the call agent.');
  }
};

export const saveKeys = async (req: Request, res: Response): Promise<void> => {
  try {
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const number = typeof req.body?.number === 'string' ? cleanNumber(req.body.number) : '';
    const tKey = typeof req.body?.telnyxKey === 'string' ? req.body.telnyxKey.trim() : '';
    const tNumber = typeof req.body?.telnyxNumber === 'string' ? cleanNumber(req.body.telnyxNumber) : '';
    const line = ['auto', 'telnyx', 'retell'].includes(req.body?.line) ? req.body.line as 'auto' | 'telnyx' | 'retell' : undefined;
    if ((key && (key.length < 8 || key.length > 300)) || (tKey && (tKey.length < 8 || tKey.length > 300))) return fail(res, 400, 'That does not look like a key.');
    if ((req.body?.number && (number.length < 9 || number.length > 16)) || (req.body?.telnyxNumber && (tNumber.length < 9 || tNumber.length > 16))) {
      return fail(res, 400, 'Write the number with its country code, like +19386669504.');
    }
    if (!key && !number && !tKey && !tNumber && !line) return fail(res, 400, 'Write the key or the number.');
    if (key) await saveVoiceKey(key);
    if (number) await saveCallSettings({ fromNumber: number });
    if (tKey) await saveTelnyxKey(tKey);
    if (tNumber) await saveCallSettings({ telnyxNumber: tNumber });
    if (line) await saveCallSettings({ line });
    res.json({ success: true, data: await state() });
  } catch (error) {
    logError('saveKeys', error);
    fail(res, 500, 'Could not save.');
  }
};

export const switchOn = async (req: Request, res: Response): Promise<void> => {
  try {
    const on = req.body?.on === true;
    const s = await getCallSettings();
    if (on && !(await readyToCall(s))) return fail(res, 400, 'Do the three set-up steps first.');
    // "off until a day": calling switches itself back on then
    const until = !on && typeof req.body?.until === 'string' && Date.parse(req.body.until) > Date.now() ? new Date(req.body.until).toISOString() : '';
    await saveCallSettings({ isOn: on, resumeAt: until });
    if (on) await queueReady();
    else await takeBack();
    res.json({ success: true, data: await state() });
  } catch (error) {
    logError('switchOn', error);
    fail(res, 500, 'Could not change the switch.');
  }
};

export const saveOptions = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body || {};
    const patch: Record<string, unknown> = {};
    if (typeof body.warmOnly === 'boolean') patch.warmOnly = body.warmOnly;
    if (typeof body.shown === 'boolean') patch.showNumber = body.shown;
    if (typeof body.countries === 'string') {
      const text = body.countries.trim();
      const list = countryList(text);
      if (text && !/^all$/i.test(text) && list.length !== text.split(/[,;]/).filter((x: string) => x.trim()).length) {
        return fail(res, 400, 'Write two-letter country codes with commas, like GB, US, AE. Leave it empty for every country.');
      }
      patch.countries = list.join(',');
    }
    if (typeof body.agentName === 'string') {
      const name = body.agentName.trim();
      if (name.length < 2 || name.length > 30) return fail(res, 400, 'The name must be 2 to 30 letters.');
      patch.agentName = name;
    }
    if (body.tries !== undefined) {
      const tries = Math.floor(Number(body.tries));
      if (!(tries >= 1 && tries <= 10)) return fail(res, 400, 'Tries must be between 1 and 10.');
      patch.tries = tries;
    }
    let timesChanged = false;
    if (Array.isArray(body.days)) {
      const days = [...new Set(body.days.map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
      if (!days.length) return fail(res, 400, 'Pick at least one day.');
      patch.days = days.join(',');
      timesChanged = true;
    }
    if (typeof body.hours === 'string') {
      const hours = parseHours(body.hours);
      if (!hours.length) return fail(res, 400, 'Write the hours like 10:00-11:30, 14:00-16:00.');
      patch.hours = hoursText(hours);
      timesChanged = true;
    }
    await saveCallSettings(patch);
    if (timesChanged) await retime(); // the line moves to the new hours
    const s = await getCallSettings();
    if (s.isOn) await queueReady();
    res.json({ success: true, data: await state() });
  } catch (error) {
    logError('saveOptions', error);
    fail(res, 500, 'Could not save.');
  }
};

export const setUpAgent = async (_req: Request, res: Response): Promise<void> => {
  try {
    await setup();
    res.json({ success: true, data: await state() });
  } catch (error) {
    if (error instanceof CallError || error instanceof TelnyxError) return fail(res, 400, error.message);
    logError('setUpAgent', error);
    fail(res, 500, 'Could not set up the agent.');
  }
};

export const callMe = async (req: Request, res: Response): Promise<void> => {
  try {
    const as = String(req.body?.companyId || '');
    // "sample:call_center" = a made-up business of that kind
    const only = req.body?.line === 'telnyx' || req.body?.line === 'retell' ? req.body.line as 'telnyx' | 'retell' : undefined;
    await testCall(String(req.body?.phone || ''), isId(as) ? Number(as) : undefined, as === 'sample:call_center' ? 'call_center' : as === 'sample:dental' ? 'dental' : 'open', only);
    res.status(202).json({ success: true });
  } catch (error) {
    if (error instanceof CallError || error instanceof TelnyxError) return fail(res, 400, error.message);
    logError('callMe', error);
    fail(res, 500, 'Could not start the call.');
  }
};

const localClock = (moment: Date | string | null, zone: string) => {
  if (!moment) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(moment));
  } catch {
    return '';
  }
};

/** The companies that can be phoned, each with why not (when it cannot) and its best time. */
export const listCallable = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const s = await getCallSettings();
    const now = new Date();
    const rows = await callable(q, 60);
    const history = new Map<number, any[]>();
    if (rows.length) {
      for (const c of (await db().query('SELECT * FROM company_calls WHERE company_id = ANY($1::int[]) ORDER BY created_at, id', [rows.map((r) => r.id)])).rows) {
        history.set(c.company_id, [...(history.get(c.company_id) || []), c]);
      }
    }
    res.json({
      success: true,
      data: rows.map((r) => {
        const zone = timeZoneFor(r.country_code, r.search_lon);
        const best = nextTime(now, zone, daysOf(s), hoursOf(s));
        const byHand = blocked(r, history.get(r.id) || [], s, true, now);
        return {
          companyId: String(r.id), name: r.name, town: r.town, country: r.country, phone: e164(r.phone, r.country_code) || r.phone, warm: isWarm(r),
          kind: typeWords(r.business_type), missing: r.signals ? missingWords(r.signals, r.business_type) || 'Nothing missing' : 'Website not read',
          blocked: byHand || (s.warmOnly && !isWarm(r) ? 'Has not opened our email yet' : ''), cannotCall: !!byHand, bestTime: iso(best), localTime: localClock(best, zone),
        };
      }),
    });
  } catch (error) {
    logError('listCallable', error);
    fail(res, 500, 'Could not load the companies.');
  }
};

export const callCompany = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.body?.companyId || '');
    const when = req.body?.when === 'now' ? 'now' : 'best';
    if (!isId(id)) return fail(res, 400, 'Company not found.');
    const out = await callByHand(Number(id), when);
    if (out.error) return fail(res, 400, out.error);
    res.status(201).json({ success: true });
  } catch (error) {
    logError('callCompany', error);
    fail(res, 500, 'Could not start the call.');
  }
};

export const sendInfoEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const note = await sendInfoAgain(Number(req.params.id));
    if (note === null) return fail(res, 404, 'Call not found.');
    res.json({ success: true, data: { infoNote: note } });
  } catch (error) {
    logError('sendInfoEmail', error);
    fail(res, 500, 'Could not send the email.');
  }
};

/** Connect the demo CRM: its address and the shared key. It is asked at once, so a wrong key shows here. */
export const saveCrmLink = async (req: Request, res: Response): Promise<void> => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim().replace(/\/+$/, '') : '';
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (url && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url)) return fail(res, 400, 'Write the CRM address like https://crm.greatodeal.tech');
    if (key && (key.length < 20 || key.length > 200)) return fail(res, 400, 'The shared key must be 20 letters and numbers or more.');
    if (!url && !key) return fail(res, 400, 'Write the address or the key.');
    await saveCrm({ url: url || undefined, key: key || undefined });
    let message = 'Saved.';
    const now = await crmAccess();
    if (now.url && now.key) {
      try {
        await outside.crm('GET', '/ping');
        message = 'Connected. Demos are now made and emailed by themselves.';
      } catch (err) {
        return res.status(400).json({ success: false, message: `Saved, but not connected: ${err instanceof Error ? err.message : 'the CRM did not answer'}`, data: await state() }) as unknown as void;
      }
    }
    res.json({ success: true, message, data: await state() });
  } catch (error) {
    logError('saveCrmLink', error);
    fail(res, 500, 'Could not save.');
  }
};

/** The demo engine, run from here: the keys it needs to talk, and whether demo emails go out without an OK. */
export const saveEngine = async (req: Request, res: Response): Promise<void> => {
  try {
    const chatKey = typeof req.body?.chatKey === 'string' ? req.body.chatKey.trim() : '';
    const voicePublicKey = typeof req.body?.voicePublicKey === 'string' ? req.body.voicePublicKey.trim() : '';
    if ((chatKey && chatKey.length < 20) || (voicePublicKey && voicePublicKey.length < 8)) return fail(res, 400, 'That does not look like a key.');
    if (typeof req.body?.auto === 'boolean') await saveCallSettings({ demoAuto: req.body.auto });
    if (chatKey || voicePublicKey) await engineKeys({ chatKey: chatKey || undefined, voicePublicKey: voicePublicKey || undefined });
    res.json({ success: true, data: await state() });
  } catch (error) {
    logError('saveEngine', error);
    fail(res, error instanceof CallError ? 400 : 500, error instanceof CallError ? error.message : 'Could not save.');
  }
};

/** Makes the demo engine's call agents with the voice key saved on the Call agent page. */
export const setUpEngineVoice = async (_req: Request, res: Response): Promise<void> => {
  try {
    await engineVoiceSetup();
    res.json({ success: true, data: await state() });
  } catch (error) {
    logError('setUpEngineVoice', error);
    fail(res, error instanceof CallError ? 400 : 500, error instanceof CallError ? error.message : 'Could not set up the voice.');
  }
};

export const getTraining = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const t = await demoTraining(Number(req.params.id));
    if (!t) return fail(res, 404, 'This call has no demo yet.');
    res.json({ success: true, data: t });
  } catch (error) {
    logError('getTraining', error);
    fail(res, error instanceof CallError ? 400 : 500, error instanceof CallError ? error.message : 'Could not load the training.');
  }
};

export const saveTraining = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const brief = typeof req.body?.brief === 'string' ? req.body.brief.trim() : '';
    if (brief.length < 20) return fail(res, 400, 'Write a few sentences about the business.');
    if (!(await trainDemo(Number(req.params.id), brief))) return fail(res, 404, 'This call has no demo yet.');
    res.json({ success: true });
  } catch (error) {
    logError('saveTraining', error);
    fail(res, error instanceof CallError ? 400 : 500, error instanceof CallError ? error.message : 'Could not save the training.');
  }
};

export const openDemoDashboard = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const link = await openDemo(Number(req.params.id));
    if (!link) return fail(res, 404, 'This call has no demo yet.');
    res.json({ success: true, data: { link } });
  } catch (error) {
    logError('openDemoDashboard', error);
    fail(res, error instanceof CallError ? 400 : 500, error instanceof CallError ? error.message : 'Could not open it.');
  }
};

/** The demo part of one call's card, after something changed. */
async function demoOf(callId: number) {
  const r = (await db().query(
    `SELECT k.demo_note, k.demo_url, k.demo_state, k.demo_send_at, k.demo_id, c.country_code, (SELECT s.lon FROM company_searches s WHERE s.id = c.search_id) AS search_lon
     FROM company_calls k LEFT JOIN companies c ON c.id = k.company_id WHERE k.id = $1`, [callId])).rows[0] || {};
  return { demoNote: r.demo_note || '', demoUrl: r.demo_url || '', demoState: r.demo_state || '', demoSendAt: r.demo_send_at || null, hasDemo: !!r.demo_id,
    demoLocal: r.demo_send_at ? localClock(r.demo_send_at, timeZoneFor(r.country_code, r.search_lon)) : '' };
}

/** The demo email as it will go out, for the admin to read first. */
export const previewDemo = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const preview = await demoPreview(Number(req.params.id));
    if (!preview) return fail(res, 404, 'There is no demo waiting on this call.');
    res.json({ success: true, data: { to: preview.to, subject: preview.subject, text: preview.text } });
  } catch (error) {
    logError('previewDemo', error);
    fail(res, 500, 'Could not show the email.');
  }
};

/** The admin's OK: the email goes out in the company's own calling hours. */
export const approveDemoEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    if (!(await approveDemo(Number(req.params.id)))) return fail(res, 400, 'There is no demo waiting on this call.');
    res.json({ success: true, data: await demoOf(Number(req.params.id)) });
  } catch (error) {
    logError('approveDemoEmail', error);
    fail(res, 500, 'Could not approve it.');
  }
};

/** One press: every demo that waits for the OK is approved; each goes out at its own company's time. */
export const approveAllDemos = async (_req: Request, res: Response): Promise<void> => {
  try {
    const { rows } = await db().query(`SELECT id FROM company_calls WHERE demo_state = 'ready' ORDER BY id LIMIT 500`);
    let approved = 0;
    for (const r of rows) if (await approveDemo(Number(r.id))) approved += 1;
    res.json({ success: true, data: { approved } });
  } catch (error) {
    logError('approveAllDemos', error);
    fail(res, 500, 'Could not approve them.');
  }
};

export const holdDemoEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    if (!(await holdDemo(Number(req.params.id)))) return fail(res, 400, 'There is no demo waiting on this call.');
    res.json({ success: true, data: await demoOf(Number(req.params.id)) });
  } catch (error) {
    logError('holdDemoEmail', error);
    fail(res, 500, 'Could not stop it.');
  }
};

/** An admin asks for the demo of one call: made (or found) in the CRM, a new password, emailed. */
export const sendDemo = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const note = await makeDemo(Number(req.params.id), true);
    if (note === null) return fail(res, 404, 'Call not found.');
    res.json({ success: true, data: await demoOf(Number(req.params.id)) });
  } catch (error) {
    logError('sendDemo', error);
    fail(res, 500, 'Could not make the demo.');
  }
};

export const cancelCall = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Call not found.');
    const { rowCount } = await db().query(`UPDATE company_calls SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'queued'`, [Number(req.params.id)]);
    if (rowCount !== 1) return fail(res, 400, 'This call is not waiting any more.');
    res.json({ success: true });
  } catch (error) {
    logError('cancelCall', error);
    fail(res, 500, 'Could not take it out.');
  }
};

/** show=line: waiting calls. show=done: calls to companies (and test calls). show=in: calls made to us. */
export const listCalls = async (req: Request, res: Response): Promise<void> => {
  try {
    const show = ['line', 'in'].includes(String(req.query.show)) ? String(req.query.show) : 'done';
    const outcome = String(req.query.outcome || '');
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const pageSize = 25;
    if (show !== 'line') await askAboutStuck().catch(() => 0); // a call whose end message never came is asked about now
    const params: unknown[] = [];
    let where = show === 'line' ? `k.status = 'queued'` : show === 'in' ? `k.mode = 'inbound'` : `k.mode <> 'inbound' AND k.status IN ('calling', 'done', 'failed')`;
    if (show === 'done' && OUTCOMES.includes(outcome)) {
      params.push(outcome);
      where += ` AND k.outcome = $${params.length}`;
    }
    // hot, warm or cold: by the score the agent gave after the call, hottest first
    const temp = String(req.query.temp || '');
    const TEMPS: Record<string, string> = { hot: 'k.lead_score >= 70', warm: 'k.lead_score >= 40 AND k.lead_score < 70', cold: 'k.lead_score < 40' };
    if (show !== 'line' && TEMPS[temp]) where += ` AND ${TEMPS[temp]}`;
    if (show === 'done' && req.query.demo === 'ready') where += ` AND k.demo_state = 'ready'`; // demos waiting for the admin's OK
    if (show === 'done' && ['approved', 'sent', 'held'].includes(String(req.query.demo))) where += ` AND k.demo_state = '${String(req.query.demo)}'`;
    if (show === 'done' && req.query.demo === 'any') where += ` AND (k.demo_state <> '' OR k.demo_note <> '')`; // every call that has a demo
    if (show === 'done' && !req.query.demo) where += ` AND k.mode <> 'demo'`; // demos made by hand show on Demos, not among the calls
    const total = (await db().query(`SELECT count(*)::int AS n FROM company_calls k WHERE ${where}`, params)).rows[0].n as number;
    const order = show === 'line' ? 'k.call_after, k.id' : `${TEMPS[temp] ? 'k.lead_score DESC, ' : ''}COALESCE(k.started_at, k.created_at) DESC, k.id DESC`;
    const { rows } = await db().query(
      `SELECT k.*, c.name, c.town, c.country, c.country_code, c.website, c.phone, c.result,
              (SELECT s.lon FROM company_searches s WHERE s.id = c.search_id) AS search_lon,
              (SELECT count(*)::int FROM company_calls p WHERE p.company_id = k.company_id AND p.id <= k.id AND p.status IN ('done', 'failed', 'calling')) AS tries
       FROM company_calls k LEFT JOIN companies c ON c.id = k.company_id
       WHERE ${where} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params
    );
    const did = await demoActivityOf(rows.filter((r) => r.demo_id).map((r) => Number(r.id)));
    res.json({
      success: true,
      data: {
        total, page, pages: Math.max(1, Math.ceil(total / pageSize)), crmReady: await crmReady(),
        items: rows.map((r) => ({
          id: String(r.id), companyId: r.company_id ? String(r.company_id) : '', result: r.result || '',
          name: r.company_id ? r.name : r.mode === 'inbound' ? 'Call to us' : 'Test call to your phone',
          town: r.town || '', country: r.country || '', website: r.website || '',
          phone: (r.mode === 'inbound' ? r.from_number : r.to_number) || r.phone || '', status: r.status, mode: r.mode, callAfter: r.call_after,
          localTime: r.company_id ? localClock(r.call_after, timeZoneFor(r.country_code, r.search_lon)) : '', startedAt: r.started_at, seconds: r.seconds, outcome: r.outcome,
          summary: r.summary, nextStep: r.next_step, contactName: r.contact_name, contactEmail: r.contact_email, callbackTime: r.callback_time, transcript: r.transcript,
          provider: r.provider || 'retell', recordingUrl: r.recording_url, error: r.error, infoNote: r.info_note, demoNote: r.demo_note || '', demoUrl: r.demo_url || '', demoState: r.demo_state || '', demoSendAt: r.demo_send_at || null, hasDemo: !!r.demo_id, demoActivity: did.get(Number(r.id))?.items || [], demoActivityTotal: did.get(Number(r.id))?.total || 0,
          demoLocal: r.demo_send_at && r.company_id ? localClock(r.demo_send_at, timeZoneFor(r.country_code, r.search_lon)) : '', leadScore: r.lead_score, leadTemp: leadTemp(r.lead_score), leadReason: r.lead_reason, tries: r.company_id ? r.tries : 1,
        })),
      },
    });
  } catch (error) {
    logError('listCalls', error);
    fail(res, 500, 'Could not load the calls.');
  }
};

/* ---------- no login ---------- */

/** The number people are given to call: the cheaper line's when it answers (unless "first line only"), else the first line's. */
function publicPhoneOf(s: Awaited<ReturnType<typeof getCallSettings>>, telnyxReady: boolean): string {
  if (s.line !== 'retell' && telnyxReady && s.telnyxInboundAssistantId && s.telnyxNumber) return s.telnyxNumber;
  return s.inboundAgentId ? s.fromNumber : '';
}

/** The number shown on the Contact page: only when an admin turned it on and the answering agent exists. */
export const publicNumber = async (_req: Request, res: Response): Promise<void> => {
  try {
    if (!pgConfigured()) {
      res.json({ success: true, data: { phone: '' } });
      return;
    }
    await ensureFinderSchema(db());
    const s = await getCallSettings();
    res.json({ success: true, data: { phone: s.showNumber ? publicPhoneOf(s, telnyxSetUp(s, !!(await telnyxKey()))) : '' } });
  } catch {
    res.json({ success: true, data: { phone: '' } });
  }
};

/** The voice platform tells us a call started, ended or was summed up. Signed with our key. */
export const callHook = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!pgConfigured()) return fail(res, 503, 'Not set up.');
    await ensureFinderSchema(db());
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!signatureOk(raw, req.header('x-retell-signature'), await voiceKey())) return fail(res, 401, 'Bad signature.');
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return fail(res, 400, 'Not JSON.');
    }
    await hook(payload);
    res.json({ success: true });
  } catch (error) {
    logError('callHook', error);
    fail(res, 500, 'Could not keep the call.');
  }
};

/** Demos page: a demo made by hand from the company, its email and one prompt for calls, chat and WhatsApp. */
export const newHandDemo = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = req.body || {};
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const made = await createHandDemo({
      company: str(b.company), email: str(b.email), website: str(b.website), contactName: str(b.contactName), country: str(b.country), city: str(b.city), kind: str(b.kind), prompt: str(b.prompt),
    });
    res.json({ success: true, data: made });
  } catch (err) {
    if (err instanceof CallError) return fail(res, 400, err.message);
    console.error('hand demo error:', err instanceof Error ? err.message : 'unknown');
    fail(res, 500, 'Could not start the demo.');
  }
};

const xmlSafe = (s: string) => s.replace(/[^A-Za-z0-9_.:-]/g, '');

/** Somebody phones our number on the cheaper line: Telnyx asks here who answers. No login (it only names our assistant). */
export const telnyxTexml = async (req: Request, res: Response): Promise<void> => {
  let assistant = '';
  try {
    if (pgConfigured()) {
      await ensureFinderSchema(db());
      const s = await getCallSettings();
      assistant = s.telnyxInboundAssistantId || s.telnyxAssistantId;
      const from = cleanNumber(String(req.body?.From || req.query?.From || ''));
      const to = String(req.body?.To || req.query?.To || '');
      const direction = String(req.body?.Direction || req.query?.Direction || '').toLowerCase();
      // a call to one of the phone-demo numbers: answered by that demo's own agent, kept with the demo
      const demoAgent = await answerFor(to, from, String(req.body?.CallSid || req.query?.CallSid || ''), direction);
      if (demoAgent) assistant = demoAgent;
      else if (assistant && from && !direction.startsWith('outbound')) {
        // kept from the start, like a call to the first line; its words are read when it ends
        await db().query(`INSERT INTO company_calls (company_id, status, mode, provider, provider_call_id, from_number, to_number, started_at) VALUES (NULL, 'calling', 'inbound', 'telnyx', $1, $2, $3, now())`,
          [String(req.body?.CallSid || req.query?.CallSid || '').slice(0, 80), from.slice(0, 24), cleanNumber(String(req.body?.To || req.query?.To || '')).slice(0, 24)]);
      }
    }
  } catch (error) {
    logError('telnyxTexml', error);
  }
  res.type('application/xml').send(assistant
    ? `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><AIAssistant id="${xmlSafe(assistant)}"></AIAssistant></Connect></Response>`
    : '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
};
