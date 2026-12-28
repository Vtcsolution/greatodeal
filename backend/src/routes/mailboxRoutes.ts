import { Router } from 'express';
import { getFolderCounts, getFolderMessages, getMessage, moveMessage, deleteMessage, replyToMessage } from '../controllers/mailboxController';
import { adminAuth } from '../middleware/adminAuth';
import { checkMailboxNow, mailReaderStatus } from '../services/imapService';

const router = Router();
router.get('/status', adminAuth, (_req, res) => { res.json({ success: true, data: mailReaderStatus() }); });
router.post('/check', adminAuth, async (_req, res) => { res.json({ success: true, data: await checkMailboxNow() }); });
router.get('/folders', adminAuth, getFolderCounts);
router.get('/folders/:folder', adminAuth, getFolderMessages);
router.get('/message/:id', adminAuth, getMessage);
router.put('/message/:id/move', adminAuth, moveMessage);
router.delete('/message/:id', adminAuth, deleteMessage);
router.post('/message/:id/reply', adminAuth, replyToMessage);

export default router;
