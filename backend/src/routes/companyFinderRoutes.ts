import { NextFunction, Request, Response, Router } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import {
  getOptions, saveKey, removeKey, startSearch, getSearch, listCompanies, listEmailed, setPutAside, deleteCompany, setResult,
  retryFollowUp, getSettings, saveSettings, previewEmail, getCompanyMail, sendCompanyMail, sendTest, sendToCompanies, cancelSend, switchAutopilot, addPlace, removePlace,
  getCounts, getGeo, editCompany, readSiteAgain, setWhatsappSent, addCompanyByHand, clearCompanies, sendNext, searchPlaceAgain,
} from '../controllers/companyFinderController';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';
import { getDeals, getHotContacts, postCallNow, postContactDone, postHoldAnswer, postRedraftAnswer, postSendAnswer, postSkipAnswer, putDealSettings } from '../controllers/dealController';

// "Find companies": full admins only (it holds source keys and sends cold email).
const router = Router();
router.use(adminAuth, requireFullAdmin);

// The feature keeps its data in PostgreSQL. Until that is set up, say so plainly.
router.use(async (_req: Request, res: Response, next: NextFunction) => {
  if (!pgConfigured()) {
    res.status(503).json({ success: false, message: 'The company database is not set up yet. Add DATABASE_URL (PostgreSQL) on the server.' });
    return;
  }
  try {
    await ensureFinderSchema(db());
    next();
  } catch (err) {
    console.error('companyFinder database error:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ success: false, message: 'The company database (PostgreSQL) cannot be reached right now.' });
  }
});

router.get('/options', getOptions);

// Deal desk: replies, the AI answers, quick ways to reach them
router.get('/deals', getDeals);
router.get('/deals/hot', getHotContacts);
router.post('/deals/contacted', postContactDone);
router.put('/deals/settings', putDealSettings);
router.post('/deals/answers/:id/send', postSendAnswer);
router.post('/deals/answers/:id/skip', postSkipAnswer);
router.post('/deals/answers/:id/hold', postHoldAnswer);
router.post('/deals/answers/:id/redraft', postRedraftAnswer);
router.post('/deals/companies/:id/call', postCallNow);
router.put('/keys/:source', saveKey);
router.delete('/keys/:source', removeKey);
router.post('/searches', startSearch);
router.get('/searches/:id', getSearch);

router.get('/settings', getSettings);
router.put('/settings', saveSettings);
router.put('/autopilot', switchAutopilot);
router.post('/autopilot/places', addPlace);
router.delete('/autopilot/places/:placeId', removePlace);
router.post('/autopilot/places/:placeId/search-again', searchPlaceAgain);

router.get('/counts', getCounts);
router.get('/geo', getGeo);
router.post('/add', addCompanyByHand);
router.post('/clear', clearCompanies);
router.post('/send-next', sendNext);

router.get('/', listCompanies);
router.get('/emailed', listEmailed);
router.post('/send', sendToCompanies);
router.post('/cancel', cancelSend);

router.get('/:id/mail', getCompanyMail);
router.post('/:id/mail', sendCompanyMail);
router.get('/:id/preview', previewEmail);
router.post('/:id/test', sendTest);
router.put('/:id/put-aside', setPutAside);
router.put('/:id/result', setResult);
router.post('/:id/retry-follow-up', retryFollowUp);
router.put('/:id', editCompany);
router.post('/:id/read-again', readSiteAgain);
router.put('/:id/whatsapp-sent', setWhatsappSent);
router.delete('/:id', deleteCompany);

export default router;
