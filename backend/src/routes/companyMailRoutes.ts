import { Router } from 'express';
import { trackOpen, trackClick, unsubscribe } from '../controllers/companyMailController';

// Public routes (no login): they are opened from inside emails sent by "Find companies".
const router = Router();
router.get('/o/:file', trackOpen);
router.get('/c/:trackId/:linkId', trackClick);
router.get('/u/:token', unsubscribe);
router.post('/u/:token', unsubscribe);

export default router;
