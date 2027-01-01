import { Router } from 'express';
import {
    applySafetyAction,
    createSafetyNotice,
    listSafetyNotices,
    rejectSafetyNotice,
    verifySafetyNotice,
    listSafetyMatches,
    runSafetyMatching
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
// List safety matches for a pharmacy
router.get(
    '/pharmacies/:pharmacyId/safety-matches',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('safety:read'),
    listSafetyMatches
);

// Run safety matching for a notice
router.post(
    '/pharmacies/:pharmacyId/safety-notices/:noticeId/match',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('safety:action'),
    runSafetyMatching
);
export default router;
