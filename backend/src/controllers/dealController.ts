import { Request, Response } from 'express';
import { getDealSettings, holdAnswer, listDeals, redraftAnswer, saveDealSettings, sendAnswer, skipAnswer } from '../services/companyFinder/dealDesk';
import { callByHand } from '../services/companyFinder/callAgent';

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
    res.json({ success: true, data: await saveDealSettings(req.body || {}) });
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
