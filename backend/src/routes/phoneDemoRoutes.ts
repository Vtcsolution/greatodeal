import { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import {
  buyPhoneDemoNumber, findNumbers, listPhoneDemos, phoneDemoFile, phoneDemoRecording, phoneDemoTool, phoneDemoVariables, publicPhoneDemo, publicSample,
  redoPhoneDemoSamples, savePhoneDemo, setUpPhoneDemo,
} from '../controllers/phoneDemoController';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';

const ready = async (_req: Request, res: Response, next: NextFunction) => {
  if (!pgConfigured()) {
    res.status(503).json({ success: false, message: 'The company database is not set up yet.' });
    return;
  }
  try {
    await ensureFinderSchema(db());
    next();
  } catch {
    res.status(503).json({ success: false, message: 'The company database cannot be reached right now.' });
  }
};

// The voice line during a call, and the prospect's own page: no login (each address holds a long secret).
export const phoneDemoPublicRouter = Router();
phoneDemoPublicRouter.use(ready);
phoneDemoPublicRouter.post('/vars/:secret', phoneDemoVariables);
phoneDemoPublicRouter.post('/tool/:secret/:name', phoneDemoTool);
phoneDemoPublicRouter.get('/public/:token', publicPhoneDemo);
phoneDemoPublicRouter.get('/public/:token/:kind', publicSample);

// Admin, Demos, "Phone demos": full admins only (it can buy numbers).
const router = Router();
router.use(adminAuth, requireFullAdmin, ready);
router.get('/', listPhoneDemos);
router.get('/numbers', findNumbers);
router.get('/calls/:callId/recording', phoneDemoRecording);
router.put('/:id', savePhoneDemo);
router.post('/:id/setup', setUpPhoneDemo);
router.post('/:id/samples', redoPhoneDemoSamples);
router.post('/:id/buy', buyPhoneDemoNumber);
router.get('/:id/files/:kind', phoneDemoFile);

export default router;
