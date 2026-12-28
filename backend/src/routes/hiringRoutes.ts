import { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';
import { getApplicants, getFile, getHiring, postCheck, postJob, postRankAgain, putApplicant, putHiringSettings, putJob } from '../controllers/hiringController';

// Hiring: CVs and applicants are private; full admins only.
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
    console.error('hiring database error:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ success: false, message: 'The database (PostgreSQL) cannot be reached right now.' });
  }
});

router.get('/', getHiring);
router.put('/settings', putHiringSettings);
router.post('/check', postCheck);
router.post('/jobs', postJob);
router.put('/jobs/:id', putJob);
router.get('/jobs/:id/applicants', getApplicants);
router.put('/applicants/:id', putApplicant);
router.post('/applicants/:id/rank', postRankAgain);
router.get('/files/:id', getFile);

export default router;
