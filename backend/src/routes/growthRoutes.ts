import { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';
import { getGrowth, postRestart, putChecks, putTargets, putWeek } from '../controllers/growthController';

// Growth plan: sales numbers, full admins only.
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
    console.error('growth database error:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ success: false, message: 'The database (PostgreSQL) cannot be reached right now.' });
  }
});

router.get('/', getGrowth);
router.put('/weeks/:start', putWeek);
router.put('/targets', putTargets);
router.put('/checks', putChecks);
router.post('/restart', postRestart);

export default router;
