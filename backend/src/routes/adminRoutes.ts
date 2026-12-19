import { Router } from 'express';
import {
  login,
  getProfile,
  updateProfile,
  getStats,
  getBusinessOverview,
  listTeam,
  createTeamMember,
  updateTeamMember,
  deleteTeamMember,
} from '../controllers/adminController';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';
import rateLimit from 'express-rate-limit';

const router = Router();

// Slow down password guessing: 10 failed sign-ins per IP per 15 minutes
// (a correct sign-in doesn't count), on top of the global API limiter.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
});

router.post('/login', loginLimiter, login);
router.get('/profile', adminAuth, getProfile);
router.put('/profile', adminAuth, updateProfile);
router.get('/stats', adminAuth, requireFullAdmin, getStats);
router.get('/business-overview', adminAuth, requireFullAdmin, getBusinessOverview);

router.get('/team', adminAuth, requireFullAdmin, listTeam);
router.post('/team', adminAuth, requireFullAdmin, createTeamMember);
router.put('/team/:id', adminAuth, requireFullAdmin, updateTeamMember);
router.delete('/team/:id', adminAuth, requireFullAdmin, deleteTeamMember);

export default router;
