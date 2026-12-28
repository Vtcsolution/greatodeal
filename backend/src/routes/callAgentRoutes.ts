import express, { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import {
  approveDemoEmail, approveAllDemos, newHandDemo, callCompany, callHook, getTraining, holdDemoEmail, openDemoDashboard, previewDemo, saveEngine, saveTraining, setUpEngineVoice, callMe, cancelCall, getState, listCallable, listCalls, publicNumber, saveCrmLink, saveKeys, saveOptions, sendDemo, sendInfoEmail, setUpAgent, switchOn, telnyxTexml,
} from '../controllers/callAgentController';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';

// The voice platform's messages (no login; each one is signed). Mounted in server.ts with the raw body.
export const callHookRouter = Router();
callHookRouter.post('/', callHook);

// "AI call agent": full admins only (it holds the voice key and phones companies).
const router = Router();
router.get('/number', publicNumber); // the Contact page, no login
router.all('/telnyx-texml', express.urlencoded({ extended: false }), telnyxTexml); // the cheaper line asks who answers our number, no login
router.use(adminAuth, requireFullAdmin);
router.use(async (_req: Request, res: Response, next: NextFunction) => {
  if (!pgConfigured()) {
    res.status(503).json({ success: false, message: 'The company database is not set up yet. Add DATABASE_URL (PostgreSQL) on the server.' });
    return;
  }
  try {
    await ensureFinderSchema(db());
    next();
  } catch (err) {
    console.error('callAgent database error:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ success: false, message: 'The company database (PostgreSQL) cannot be reached right now.' });
  }
});

router.get('/', getState);
router.put('/keys', saveKeys);
router.put('/crm', saveCrmLink);
router.put('/engine', saveEngine);
router.post('/engine/voice', setUpEngineVoice);
router.put('/switch', switchOn);
router.put('/options', saveOptions);
router.post('/setup', setUpAgent);
router.post('/test', callMe);
router.get('/companies', listCallable);
router.post('/call', callCompany);
router.get('/list', listCalls);
router.post('/:id/cancel', cancelCall);
router.post('/:id/info', sendInfoEmail);
router.post('/demos/approve-all', approveAllDemos);
router.post('/demos/new', newHandDemo);
router.post('/:id/demo', sendDemo);
router.get('/:id/demo', previewDemo);
router.post('/:id/demo/approve', approveDemoEmail);
router.post('/:id/demo/hold', holdDemoEmail);
router.get('/:id/demo/train', getTraining);
router.put('/:id/demo/train', saveTraining);
router.post('/:id/demo/open', openDemoDashboard);

export default router;
