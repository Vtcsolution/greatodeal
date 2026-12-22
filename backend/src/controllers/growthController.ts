import { Request, Response } from 'express';
import { growthOverview, restartPlan, saveChecks, saveTargets, saveWeek } from '../services/growth/growth';

/** Growth plan: the weekly funnel numbers, the targets, and the 30-day plan's ticked steps. Full admins only. */

const oops = (res: Response, where: string, err: unknown) => {
  console.error(`growth ${where} error:`, err instanceof Error ? err.message : 'unknown');
  res.status(500).json({ success: false, message: 'Something went wrong. Try again in a moment.' });
};
const bad = (res: Response, err: unknown, fallback: string) => {
  res.status(400).json({ success: false, message: err instanceof Error ? err.message : fallback });
};

export const getGrowth = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await growthOverview() });
  } catch (err) {
    oops(res, 'overview', err);
  }
};

export const putWeek = async (req: Request, res: Response): Promise<void> => {
  try {
    await saveWeek(String(req.params.start || ''), req.body || {});
  } catch (err) {
    bad(res, err, 'Could not save the week.');
    return;
  }
  try {
    res.json({ success: true, data: await growthOverview() });
  } catch (err) {
    oops(res, 'week', err);
  }
};

export const putTargets = async (req: Request, res: Response): Promise<void> => {
  try {
    await saveTargets(req.body || {});
  } catch (err) {
    bad(res, err, 'Could not save the targets.');
    return;
  }
  try {
    res.json({ success: true, data: await growthOverview() });
  } catch (err) {
    oops(res, 'targets', err);
  }
};

export const putChecks = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { checks: await saveChecks((req.body || {}).checks) } });
  } catch (err) {
    bad(res, err, 'Could not save the plan.');
  }
};

export const postRestart = async (_req: Request, res: Response): Promise<void> => {
  try {
    await restartPlan();
    res.json({ success: true, data: await growthOverview() });
  } catch (err) {
    oops(res, 'restart', err);
  }
};
