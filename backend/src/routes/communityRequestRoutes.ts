import { Router } from 'express';

import {
    authenticate,
    requireSelectedPharmacy
} from '../middleware/authMiddleware';

import matchPharmacyParam from '../middleware/matchPharmacyParam';
import requirePermission from '../middleware/permissionMiddleware';

import {
    listCommunityRequests,
    submitCommunityRequestResponse
} from '../controllers/communityRequestController';

const router = Router();

const base = '/pharmacies/:pharmacyId';

// GET requests received by the selected pharmacy
router.get(
    `${base}/community-requests`,
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('requests:read'),
    listCommunityRequests
);

// POST a response to a community medicine request
router.post(
    `${base}/community-requests/:requestId/responses`,
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('requests:respond'),
    submitCommunityRequestResponse
);

export default router;