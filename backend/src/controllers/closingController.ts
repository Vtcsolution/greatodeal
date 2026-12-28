import crypto from 'crypto';
import { Request, Response } from 'express';
import { closeOverview, getCloseSettings, markPaid, newPayToken, readPayment, recordPayment, saveCloseSettings, savePayLinks, setDealStage, startPilot } from '../services/closing/closeDesk';
import { autoParts, setAllAuto } from '../services/closing/autoParts';
import { outreachOverview, saveInviteSettings } from '../services/linkedin/outreach';

/** Closing by itself: deals, the free pilot, payments, LinkedIn requests and the one switch for everything. */

const API_PUBLIC_URL = (process.env.API_PUBLIC_URL || `http://localhost:${process.env.PORT || 5001}`).replace(/\/+$/, '');

const oops = (res: Response, where: string, err: unknown) => {
  console.error(`closing ${where} error:`, err instanceof Error ? err.message : 'unknown');
  res.status(500).json({ success: false, message: 'Something went wrong. Try again in a moment.' });
};
const idOf = (req: Request) => Number(req.params.id) || 0;
const overview = async () => ({ ...(await closeOverview(API_PUBLIC_URL)), outreach: await outreachOverview(), auto: await autoParts() });

export const getClosing = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'overview', err);
  }
};

export const putClosingSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = req.body || {};
    await saveCloseSettings({
      isOn: typeof b.isOn === 'boolean' ? b.isOn : undefined,
      pilotPlan: typeof b.pilotPlan === 'string' ? b.pilotPlan : undefined,
      pilotDays: b.pilotDays !== undefined ? Number(b.pilotDays) : undefined,
    });
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'settings', err);
  }
};

export const putPayLinks = async (req: Request, res: Response): Promise<void> => {
  try {
    await savePayLinks(req.body || {});
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Could not save the links.' });
    return;
  }
  try {
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'pay links', err);
  }
};

export const postNewToken = async (_req: Request, res: Response): Promise<void> => {
  try {
    await newPayToken();
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'token', err);
  }
};

export const postPilot = async (req: Request, res: Response): Promise<void> => {
  try {
    const why = await startPilot(idOf(req), { plan: typeof req.body?.plan === 'string' ? req.body.plan : undefined, byHand: true });
    if (why && !/email did not go/.test(why)) {
      res.status(400).json({ success: false, message: why });
      return;
    }
    res.json({ success: true, data: await overview(), message: why });
  } catch (err) {
    oops(res, 'pilot', err);
  }
};

export const postPaid = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await markPaid(idOf(req), req.body || {});
    res.json({ success: true, data: await overview(), message: r.note });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Could not mark it paid.' });
  }
};

export const putDealStage = async (req: Request, res: Response): Promise<void> => {
  try {
    const stage = req.body?.stage === 'demo' ? 'demo' : 'lost';
    await setDealStage(idOf(req), stage);
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'stage', err);
  }
};

export const putOutreach = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = req.body || {};
    await saveInviteSettings({
      inviteOn: typeof b.inviteOn === 'boolean' ? b.inviteOn : undefined,
      invitesPerDay: b.invitesPerDay !== undefined ? Number(b.invitesPerDay) : undefined,
      inviteNote: typeof b.inviteNote === 'string' ? b.inviteNote : undefined,
      searches: typeof b.searches === 'string' ? b.searches : undefined,
      searchPlace: typeof b.searchPlace === 'string' ? b.searchPlace : undefined,
      firstDmOn: typeof b.firstDmOn === 'boolean' ? b.firstDmOn : undefined,
    });
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'outreach', err);
  }
};

export const putAllAuto = async (req: Request, res: Response): Promise<void> => {
  try {
    await setAllAuto(req.body?.on === true);
    res.json({ success: true, data: await overview() });
  } catch (err) {
    oops(res, 'auto', err);
  }
};

/**
 * The payment service's notice (public, but only at the secret address). Always answers 200 to a notice it read,
 * so the service does not send it again and again; a wrong address gets 404.
 */
export const postPayNotice = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await getCloseSettings();
    const given = String(req.params.token || '');
    if (!s.payToken || given.length !== s.payToken.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(s.payToken))) {
      res.status(404).json({ success: false });
      return;
    }
    const pay = readPayment(req.body);
    if (!pay) {
      res.json({ success: true, ignored: true });
      return;
    }
    const r = await recordPayment(pay);
    res.json({ success: true, state: r.state });
  } catch (err) {
    oops(res, 'payment notice', err);
  }
};

