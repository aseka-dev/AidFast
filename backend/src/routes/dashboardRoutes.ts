
import { Router } from 'express';

import {
    authenticate,
    requireSelectedPharmacy
} from '../middleware/authMiddleware';

import requirePermission from '../middleware/permissionMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';

import {
    getDashboardOverview
} from '../controllers/dashboardController';

const router = Router();

router.get(
    '/pharmacies/:pharmacyId/dashboard/overview',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('alerts:read'),
    getDashboardOverview
);

export default router;
