import { Request, Response } from 'express';
import {
  buyNumber, demoOverview, fileOf, getDemo, listDemos, publicView, recordingOf, redoSamples, saveDemo, searchNumbers, setupDemo, toolHook, variablesHook,
  demoByToken, SAMPLE_KINDS, ensureDefaultDemo,
} from '../services/companyFinder/phoneDemo';
import { TelnyxError } from '../services/companyFinder/telnyx';

/** Admin, Demos, "Phone demos"; the prospect's own page; and what the voice line asks during a call. */

const fail = (res: Response, status: number, message: string) => {
  res.status(status).json({ success: false, message });
};
const logError = (where: string, error: unknown) => console.error(`phoneDemo ${where} error:`, error instanceof Error ? error.message.slice(0, 200) : 'unknown');
const idOf = (req: Request) => Number.parseInt(String(req.params.id), 10);

async function demoOr404(req: Request, res: Response) {
  const id = idOf(req);
  const d = Number.isFinite(id) ? await getDemo(id) : null;
  if (!d) fail(res, 404, 'Phone demo not found.');
  return d;
}

/* ---------- admin ---------- */

export const listPhoneDemos = async (_req: Request, res: Response): Promise<void> => {
  try {
    await ensureDefaultDemo();
    const demos = await listDemos();
    res.json({ success: true, data: { items: await Promise.all(demos.map(demoOverview)) } });
  } catch (error) {
    logError('list', error);
    fail(res, 500, 'Could not load the phone demos.');
  }
};

export const savePhoneDemo = async (req: Request, res: Response): Promise<void> => {
  try {
    const d = await demoOr404(req, res);
    if (!d) return;
    const why = await saveDemo(d.id, req.body || {});
    if (why) return fail(res, 400, why);
    res.json({ success: true, data: await demoOverview((await getDemo(d.id))!) });
  } catch (error) {
    logError('save', error);
    fail(res, 500, 'Could not save the phone demo.');
  }
};

export const setUpPhoneDemo = async (req: Request, res: Response): Promise<void> => {
  try {
    const d = await demoOr404(req, res);
    if (!d) return;
    const note = await setupDemo(d);
    res.json({ success: true, data: { note } });
  } catch (error) {
    logError('setup', error);
    fail(res, 502, error instanceof Error ? error.message.slice(0, 200) : 'The agent could not be set up.');
  }
};

export const redoPhoneDemoSamples = async (req: Request, res: Response): Promise<void> => {
  try {
    const d = await demoOr404(req, res);
    if (!d) return;
    await redoSamples(d.id);
    res.json({ success: true });
  } catch (error) {
    logError('samples', error);
    fail(res, 500, 'Could not start the sample calls again.');
  }
};

export const findNumbers = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { items: await searchNumbers(String(req.query.area || '')) } });
  } catch (error) {
    logError('numbers', error);
    fail(res, 502, error instanceof TelnyxError ? error.message.slice(0, 200) : 'Telnyx did not list numbers.');
  }
};

export const buyPhoneDemoNumber = async (req: Request, res: Response): Promise<void> => {
  try {
    const d = await demoOr404(req, res);
    if (!d) return;
    const why = await buyNumber(d, String(req.body?.number || ''));
    if (why) return fail(res, 400, why);
    const note = await setupDemo((await getDemo(d.id))!);
    res.json({ success: true, data: { note } });
  } catch (error) {
    logError('buy', error);
    fail(res, 502, error instanceof TelnyxError ? error.message.slice(0, 200) : 'The number could not be bought.');
  }
};

export const phoneDemoRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await recordingOf(Number.parseInt(String(req.params.callId), 10));
    if (!r) return fail(res, 404, 'No recording for this call yet.');
    res.type(r.mime).send(r.bytes);
  } catch (error) {
    logError('recording', error);
    fail(res, 500, 'Could not load the recording.');
  }
};

export const phoneDemoFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const d = await demoOr404(req, res);
    if (!d) return;
    const f = await fileOf(d.id, String(req.params.kind));
    if (!f) return fail(res, 404, 'Not made yet.');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.type(f.mime).send(f.bytes);
  } catch (error) {
    logError('file', error);
    fail(res, 500, 'Could not load the file.');
  }
};

/* ---------- the prospect's page (no login; the link holds a long secret) ---------- */

export const publicPhoneDemo = async (req: Request, res: Response): Promise<void> => {
  try {
    const view = await publicView(String(req.params.token));
    if (!view) return fail(res, 404, 'This demo link is not active.');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.json({ success: true, data: view });
  } catch (error) {
    logError('public', error);
    fail(res, 500, 'Could not load the demo.');
  }
};

export const publicSample = async (req: Request, res: Response): Promise<void> => {
  try {
    const d = await demoByToken(String(req.params.token));
    const kind = String(req.params.kind || '').replace(/\.mp3$/, '');
    if (!d || !SAMPLE_KINDS.includes(kind as any)) return fail(res, 404, 'Not found.');
    const f = await fileOf(d.id, `sample_${kind}`);
    if (!f) return fail(res, 404, 'Not made yet.');
    res.setHeader('X-Robots-Tag', 'noindex');
    if (req.query.download) res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.type(f.mime).send(f.bytes);
  } catch (error) {
    logError('sample', error);
    fail(res, 500, 'Could not load the recording.');
  }
};

/* ---------- the voice line, during a call (no login; the address holds the demo's secret) ---------- */

export const phoneDemoVariables = async (req: Request, res: Response): Promise<void> => {
  try {
    const vars = await variablesHook(String(req.params.secret), req.body);
    if (!vars) return fail(res, 404, 'Unknown line.');
    res.json({ dynamic_variables: vars });
  } catch (error) {
    logError('variables', error);
    res.json({ dynamic_variables: {} });
  }
};

export const phoneDemoTool = async (req: Request, res: Response): Promise<void> => {
  try {
    const out = await toolHook(String(req.params.secret), String(req.params.name), req.body);
    res.status(out.status).json(out.data);
  } catch (error) {
    logError('tool', error);
    res.status(200).json({ result: 'That did not go through. Take their details and say the owner will call them back.' });
  }
};
