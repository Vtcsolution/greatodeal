import { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';
import {
  getClosing, postNewToken, putPayLinks, postPaid, postPayNotice, postPilot, putAllAuto, putClosingSettings, putDealStage, putOutreach,
} from '../controllers/closingController';

// Closing by itself. The payment notice is public at its secret address; everything else is for full admins.
const router = Router();
router.use(async (_req: Request, res: Response, next: NextFunction) => {
  if (!pgConfigured()) {
    res.status(503).json({ success: false, message: 'The database is not set up yet. Add DATABASE_URL (PostgreSQL) on the server.' });
    return;
  }
  try {
    await ensureFinderSchema(db());
    next();
  } catch (err) {
    console.error('closing database error:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ success: false, message: 'The database (PostgreSQL) cannot be reached right now.' });
  }
});

router.post('/pay/:token', postPayNotice);

router.use(adminAuth, requireFullAdmin);
router.get('/', getClosing);
router.put('/settings', putClosingSettings);
router.post('/token', postNewToken);
router.put('/paylinks', putPayLinks);
router.post('/deals/:id/pilot', postPilot);
router.post('/deals/:id/paid', postPaid);
router.put('/deals/:id/stage', putDealStage);
router.put('/outreach', putOutreach);
router.put('/auto', putAllAuto);

export default router;
