import { Router } from 'express';
import { authenticate, requireSelectedPharmacy } from '../middleware/authMiddleware';
import requirePermission from '../middleware/permissionMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';
import {
    listAlerts,
    getAlertSummary,
    acknowledgeAlert,
    resolveAlert,
    recomputeAlerts,
    listNotifications,
    markNotificationRead
} from '../controllers/alertController';

const router = Router();
const base = '/pharmacies/:pharmacyId';

router.get(`${base}/alerts`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:read'), listAlerts);
router.get(`${base}/alerts/summary`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:read'), getAlertSummary);
router.patch(`${base}/alerts/:alertId/acknowledge`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:update'), acknowledgeAlert);
router.patch(`${base}/alerts/:alertId/resolve`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:update'), resolveAlert);
router.post(`${base}/alerts/recompute`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:update'), recomputeAlerts);

router.get(`${base}/notifications`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:read'), listNotifications);
router.patch(`${base}/notifications/:notificationId/read`, authenticate, requireSelectedPharmacy, matchPharmacyParam, requirePermission('alerts:read'), markNotificationRead);

export default router;