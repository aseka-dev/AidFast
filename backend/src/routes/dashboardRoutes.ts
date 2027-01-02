
import { Router } from 'express';

import {
    authenticate,
    requireSelectedPharmacy
} from '../middleware/authMiddleware';

import requirePermission from '../middleware/permissionMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';

import {
    getDashboardOverview,
    listDashboardStockMovements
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

router.get(
    '/pharmacies/:pharmacyId/stock-movements',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    requirePermission('inventory:read'),
    listDashboardStockMovements
);

export default router;
