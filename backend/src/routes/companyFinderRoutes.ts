import { Router } from 'express';
import { getOptions, saveKey, removeKey, startSearch, getSearch, listCompanies, setPutAside } from '../controllers/companyFinderController';
import { adminAuth, requireFullAdmin } from '../middleware/adminAuth';

// "Find companies": full admins only (it holds source keys and sends cold email).
const router = Router();
router.use(adminAuth, requireFullAdmin);

router.get('/options', getOptions);
router.put('/keys/:source', saveKey);
router.delete('/keys/:source', removeKey);
router.post('/searches', startSearch);
router.get('/searches/:id', getSearch);
router.get('/', listCompanies);
router.put('/:id/put-aside', setPutAside);

export default router;
