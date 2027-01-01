import { Router } from 'express';
import {
    applySafetyAction,
    createSafetyNotice,
    listSafetyNotices,
    rejectSafetyNotice,
    verifySafetyNotice
} from '../controllers/safetyController';
import { authenticate, requireSelectedPharmacy } from "../middleware/authMiddleware";
import requirePermission from "../middleware/permissionMiddleware";
import matchPharmacyParam from '../middleware/matchPharmacyParam';

const router = Router();

router.get(
    '/safety-notices',
    authenticate,
    requireSelectedPharmacy,
    requirePermission('safety:read'),
    listSafetyNotices
);

router.post(
    '/safety-notices',
    authenticate,
    requireSelectedPharmacy,
    requirePermission('safety:create'),
    createSafetyNotice
);

router.patch(
    '/safety-notices/:noticeId/verify',
    authenticate,
    requireSelectedPharmacy,
    requirePermission('safety:verify'),
    verifySafetyNotice
);

router.patch(
    '/safety-notices/:noticeId/reject',
    authenticate,
    requireSelectedPharmacy,
    requirePermission('safety:verify'),
    rejectSafetyNotice
);

router.post(
    '/pharmacies/:pharmacyId/safety-matches/:matchId/action',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('safety:action'),
    applySafetyAction
);

export default router;
