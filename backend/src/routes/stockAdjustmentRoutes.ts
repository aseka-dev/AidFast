import { Router } from 'express';
import { PERMISSIONS } from '../config/permissions';
import { authenticate, requireSelectedPharmacy } from '../middleware/authMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';
import requirePermission from '../middleware/permissionMiddleware';
import * as adjustments from '../controllers/stockAdjustmentController';

const router = Router({ mergeParams: true });
router.use(authenticate, requireSelectedPharmacy, matchPharmacyParam);

const read = requirePermission(PERMISSIONS.INVENTORY_READ);
const adjust = requirePermission(PERMISSIONS.INVENTORY_ADJUST);
router.get('/', read, adjustments.list);
router.get('/:adjustmentId', read, adjustments.detail);
router.post('/', adjust, adjustments.create);
router.post('/:adjustmentId/submit', adjust, adjustments.transition('PENDING'));
router.post('/:adjustmentId/approve', adjust, adjustments.transition('APPROVED'));
router.post('/:adjustmentId/reject', adjust, adjustments.transition('REJECTED'));
router.post('/:adjustmentId/post', adjust, adjustments.post);

export default router;
