import { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';
import { getState, postCheck, postConnect, postFindAccount, postHold, postRedraft, postSendNow, postSkip, putChat, putReply, putSettings } from '../controllers/linkedinDmController';

// LinkedIn DMs: full admins only (it holds the LinkedIn connection key and writes as the admin).
const router = Router();
router.use(adminAuth, requireFullAdmin);
router.use(async (_req: Request, res: Response, next: NextFunction) => {
  if (!pgConfigured()) {
    res.status(503).json({ success: false, message: 'The database is not set up yet. Add DATABASE_URL (PostgreSQL) on the server.' });
    return;
  }
  try {
    await ensureFinderSchema(db());
    next();
  } catch (err) {
    console.error('linkedin dms database error:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ success: false, message: 'The database (PostgreSQL) cannot be reached right now.' });
  }
});

router.get('/', getState);
router.put('/settings', putSettings);
router.post('/connect', postConnect);
router.post('/account', postFindAccount);
router.post('/check', postCheck);
router.post('/replies/:id/send', postSendNow);
router.put('/replies/:id', putReply);
router.post('/replies/:id/hold', postHold);
router.post('/replies/:id/skip', postSkip);
router.post('/replies/:id/redraft', postRedraft);
router.put('/chats/:chatId', putChat);

export default router;
