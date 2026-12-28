import { Request, Response } from 'express';
import {
  connectLink, editReply, findAccount, holdReply, liOverview, pollChats, redraft, saveLiSettings, sendReply, setChat, skipReply,
} from '../services/linkedin/dmDesk';

/** LinkedIn DMs: the connection, the switch, and every chat with the AI reply waiting or sent. */

const fail = (res: Response, status: number, message: string) => {
  res.status(status).json({ success: false, message });
};
const idOf = (req: Request) => Number(req.params.id) || 0;
const wrap = (where: string, fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error(`linkedin dms ${where} error:`, err instanceof Error ? err.message : 'unknown');
    fail(res, 500, err instanceof Error && err.message.startsWith('The LinkedIn') ? err.message : 'Something went wrong. Try again in a moment.');
  }
};

export const getState = wrap('state', async (_req, res) => {
  res.json({ success: true, data: await liOverview() });
});

export const putSettings = wrap('settings', async (req, res) => {
  const b = req.body || {};
  const pick: Record<string, unknown> = {};
  for (const k of ['dsn', 'key', 'accountId', 'isOn', 'delayMin', 'delayMax', 'hoursFrom', 'hoursTo', 'timeZone', 'dailyCap', 'onlyOurs']) if (b[k] !== undefined) pick[k] = b[k];
  await saveLiSettings(pick);
  res.json({ success: true, data: await liOverview() });
});

export const postConnect = wrap('connect', async (_req, res) => {
  res.json({ success: true, data: { url: await connectLink() } });
});

export const postFindAccount = wrap('account', async (_req, res) => {
  const found = await findAccount();
  if (!found) return fail(res, 404, 'No LinkedIn account is connected yet. Press Connect LinkedIn and sign in first.');
  res.json({ success: true, data: found });
});

export const postCheck = wrap('check', async (_req, res) => {
  res.json({ success: true, data: { found: await pollChats() } });
});

export const postSendNow = wrap('send', async (req, res) => {
  const why = await sendReply(idOf(req), new Date(), true);
  if (why) return fail(res, 400, why);
  res.json({ success: true });
});

export const putReply = wrap('edit', async (req, res) => {
  if (!(await editReply(idOf(req), String(req.body?.text || '')))) return fail(res, 400, 'This reply can no longer be changed.');
  res.json({ success: true });
});

export const postHold = wrap('hold', async (req, res) => {
  if (!(await holdReply(idOf(req)))) return fail(res, 400, 'This reply is not waiting to go.');
  res.json({ success: true });
});

export const postSkip = wrap('skip', async (req, res) => {
  if (!(await skipReply(idOf(req)))) return fail(res, 400, 'This reply can no longer be skipped.');
  res.json({ success: true });
});

export const postRedraft = wrap('redraft', async (req, res) => {
  if ((await redraft(idOf(req))) === null) return fail(res, 404, 'That reply is not there.');
  res.json({ success: true });
});

export const putChat = wrap('chat', async (req, res) => {
  const b = req.body || {};
  if (!(await setChat(String(req.params.chatId), { paused: typeof b.paused === 'boolean' ? b.paused : undefined, stage: typeof b.stage === 'string' ? b.stage : undefined }))) {
    return fail(res, 404, 'That chat is not there.');
  }
  res.json({ success: true });
});
