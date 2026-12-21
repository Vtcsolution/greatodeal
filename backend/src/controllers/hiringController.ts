import { Request, Response } from 'express';
import { applicantsOf, checkMailbox, fileOf, hiringOverview, rankAgain, saveHiringSettings, saveJob, updateApplicant } from '../services/hiring/hiring';

/** Hiring: jobs, the mailbox the CVs come to, and the applicants ranked by the AI. Full admins only. */

const fail = (res: Response, status: number, message: string) => {
  res.status(status).json({ success: false, message });
};
const oops = (res: Response, where: string, err: unknown) => {
  console.error(`hiring ${where} error:`, err instanceof Error ? err.message : 'unknown');
  fail(res, 500, 'Something went wrong. Try again in a moment.');
};
const idOf = (req: Request) => Number(req.params.id) || 0;

export const getHiring = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await hiringOverview() });
  } catch (err) {
    oops(res, 'overview', err);
  }
};

export const putHiringSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = req.body || {};
    await saveHiringSettings({
      addresses: typeof b.addresses === 'string' ? b.addresses : undefined,
      mailboxUser: typeof b.mailboxUser === 'string' ? b.mailboxUser : undefined,
      mailboxPass: typeof b.mailboxPass === 'string' ? b.mailboxPass : undefined,
      forgetLogin: b.forgetLogin === true,
    });
    res.json({ success: true, data: await hiringOverview() });
  } catch (err) {
    oops(res, 'settings', err);
  }
};

export const postCheck = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await checkMailbox() });
  } catch (err) {
    oops(res, 'check', err);
  }
};

export const getApplicants = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await applicantsOf(idOf(req)) });
  } catch (err) {
    oops(res, 'applicants', err);
  }
};

export const postJob = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { id: await saveJob(null, req.body || {}) } });
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : 'Could not save the job.');
  }
};

export const putJob = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { id: await saveJob(idOf(req), req.body || {}) } });
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : 'Could not save the job.');
  }
};

export const putApplicant = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await updateApplicant(idOf(req), req.body || {}))) return fail(res, 404, 'That applicant is not there.');
    res.json({ success: true });
  } catch (err) {
    oops(res, 'applicant', err);
  }
};

export const postRankAgain = async (req: Request, res: Response): Promise<void> => {
  try {
    const score = await rankAgain(idOf(req));
    if (score === null) return fail(res, 502, 'The AI could not rank this one right now. It is tried again by itself.');
    res.json({ success: true, data: { score } });
  } catch (err) {
    oops(res, 'rank', err);
  }
};

export const getFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const f = await fileOf(idOf(req));
    if (!f) return fail(res, 404, 'That file is not there.');
    const safe = f.name.replace(/[^\w.\- ]+/g, '_');
    res.setHeader('Content-Type', f.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  } catch (err) {
    oops(res, 'file', err);
  }
};
