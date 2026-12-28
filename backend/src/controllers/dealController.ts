import { Request, Response } from 'express';
import { getDealSettings, holdAnswer, listDeals, redraftAnswer, saveDealSettings, sendAnswer, skipAnswer } from '../services/companyFinder/dealDesk';
import { callByHand, getCallSettings, isSetUp, setup, voiceKey } from '../services/companyFinder/callAgent';
import { contactDone, hotContacts } from '../services/companyFinder/contactShare';

/** Deal desk: everyone who answered us, the AI answer for each, and the quick ways to reach them. */

const fail = (res: Response, status: number, message: string) => {
  res.status(status).json({ success: false, message });
};
const oops = (res: Response, where: string, err: unknown) => {
  console.error(`deal desk ${where} error:`, err instanceof Error ? err.message : 'unknown');
  fail(res, 500, 'Something went wrong. Try again in a moment.');
};
const idOf = (req: Request) => Number(req.params.id) || 0;

export const getDeals = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [list, settings] = await Promise.all([listDeals(), getDealSettings()]);
    res.json({ success: true, data: { ...list, settings } });
  } catch (err) {
    oops(res, 'list', err);
  }
};

export const putDealSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const saved = await saveDealSettings(req.body || {});
    let agentNote = '';
    if (req.body && req.body.plans !== undefined) {
      // new prices: Sara learns them now, so the next call already quotes them
      try {
        if (isSetUp(await getCallSettings(), !!(await voiceKey()))) {
          await setup();
          agentNote = 'Sara knows the new prices now.';
        }
      } catch (e) {
        agentNote = `Saved, but Sara could not be updated yet: ${e instanceof Error ? e.message.slice(0, 120) : 'unknown'}. Press "Set up the agent" on Call agent.`;
      }
    }
    res.json({ success: true, data: { ...saved, agentNote } });
  } catch (err) {
    oops(res, 'settings', err);
  }
};

export const postSendAnswer = async (req: Request, res: Response): Promise<void> => {
  try {
    const { to, subject, body } = req.body || {};
    const why = await sendAnswer(idOf(req), {
      to: typeof to === 'string' ? to : undefined,
      subject: typeof subject === 'string' ? subject : undefined,
      body: typeof body === 'string' ? body : undefined,
    });
    if (why) return fail(res, 400, why);
    res.json({ success: true });
  } catch (err) {
    oops(res, 'send', err);
  }
};

export const postSkipAnswer = async (req: Request, res: Response): Promise<void> => {
  try {
    await skipAnswer(idOf(req));
    res.json({ success: true });
  } catch (err) {
    oops(res, 'skip', err);
  }
};

export const postHoldAnswer = async (req: Request, res: Response): Promise<void> => {
  try {
    await holdAnswer(idOf(req));
    res.json({ success: true });
  } catch (err) {
    oops(res, 'hold', err);
  }
};

export const postRedraftAnswer = async (req: Request, res: Response): Promise<void> => {
  try {
    await redraftAnswer(idOf(req));
    res.json({ success: true });
  } catch (err) {
    oops(res, 'redraft', err);
  }
};

/** The AI call agent phones the company now. */
export const postCallNow = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await callByHand(idOf(req), 'now');
    if (r.error) return fail(res, 400, r.error);
    res.json({ success: true, data: { callId: r.callId } });
  } catch (err) {
    oops(res, 'call', err);
  }
};

/** People who gave a phone, an email or a profile, not contacted yet: shown at the top of the dashboard. */
export const getHotContacts = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await hotContacts() });
  } catch (err) {
    oops(res, 'hot contacts', err);
  }
};

export const postContactDone = async (req: Request, res: Response): Promise<void> => {
  try {
    const source = req.body?.source === 'linkedin' ? 'linkedin' : 'company';
    const id = String(req.body?.id || '').slice(0, 200);
    if (!id) return fail(res, 400, 'Pick a lead.');
    if (!(await contactDone(source, id))) return fail(res, 404, 'Lead not found.');
    res.json({ success: true });
  } catch (err) {
    oops(res, 'contact done', err);
  }
};
