import { Router } from 'express';
import { startChat, sendMessage, getChatHistory, getAllChats } from '../controllers/chatController';
import rateLimit from 'express-rate-limit';
import { adminAuth } from '../middleware/adminAuth';

const router = Router();
router.post('/start', startChat);
// each message is a paid AI answer: at most 40 an hour from one address
const sendLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many messages. Please contact the Greatodeal team on WhatsApp +92 301 1060841 or at sales@greatodeal.com.' } });
router.post('/send', sendLimiter, sendMessage);
router.get('/all-users', adminAuth, getAllChats);
router.get('/:chatId', getChatHistory);

export default router;
