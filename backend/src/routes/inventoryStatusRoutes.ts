import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { PERMISSIONS } from '../config/permissions';
import requirePermission from '../middleware/permissionMiddleware';
import {
  authenticate,
  requireSelectedPharmacy,
  type AuthRequest
} from '../middleware/authMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';
import { readStockBalances } from '../services/stockBalances';
import { changeBatchOperationalStatus } from '../services/batchStatusService';
import { refreshPublicAvailabilitySnapshot } from '../services/availabilitySnapshotService';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';

const router = Router({ mergeParams: true });
router.use(authenticate, requireSelectedPharmacy, matchPharmacyParam);
const statusInput = z.object({
  requestedStatus: z.enum(['ACTIVE', 'BLOCKED', 'QUARANTINED']),
  reason: z.string().trim().min(3).max(500)
}).strict();
function fail(res: any, error: unknown): void {
  const status = error instanceof InventoryWorkflowError ? error.httpStatus : 500;
  if (status === 500) console.error('Inventory status error:', error);
  res.status(status).json({ success: false,
    message: status === 500 ? 'Inventory request failed' : (error as Error).message });
}

router.patch('/batches/:batchId/status', requirePermission(PERMISSIONS.INVENTORY_ADJUST), async (req, res) => {
  const parsed = statusInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ success: false, errors: parsed.error.flatten() }); return; }
  try {
    const user = (req as AuthRequest).user!;
    const data = await changeBatchOperationalStatus({
      pharmacyId: String(req.params.pharmacyId), batchId: String(req.params.batchId),
      requestedBy: String(user.userId), permissions: user.permissions || [],
      ...parsed.data
    });
    res.json({ success: true, data });
  } catch (error) { fail(res, error); }
});

// Refresh public medicine availability
router.post(
    '/availability/:medicineId/refresh',
    requirePermission(PERMISSIONS.INVENTORY_ADJUST),
    async (req, res) => {
        try {
            const pharmacyId = String(req.params.pharmacyId);
            const medicineId = String(req.params.medicineId);
            if (!mongoose.isValidObjectId(medicineId)) {
                throw new InventoryWorkflowError('Invalid medicine ID');
            }
            if (!await PharmacyMedicine.exists({ pharmacyId, medicineId, status: 'ACTIVE' })) {
                throw new InventoryWorkflowError('Medicine not found in pharmacy', 404);
            }
            const data = await refreshPublicAvailabilitySnapshot(
                pharmacyId,
                medicineId
            );

            res.json({
                success: true,
                data
            });
        } catch (error) {
            fail(res, error);
        }
    }
);

// Get public availability snapshot
router.get(
    '/availability/:medicineId',
    requirePermission(PERMISSIONS.INVENTORY_READ),
    async (req, res) => {
        const pharmacyId = String(req.params.pharmacyId);
        const medicineId = String(req.params.medicineId);

        if (!mongoose.isValidObjectId(medicineId)) {
            res.status(400).json({
                success: false,
                message: 'Invalid medicine ID'
            });
            return;
        }

        const data = await PublicAvailabilitySnapshot.findOne({
            pharmacyId,
            medicineId
        })
            .select(
                'availabilityStatus isPubliclyVisible lastUpdatedAt sourceVersion'
            )
            .lean();

        if (!data) {
            res.status(404).json({
                success: false,
                message: 'No snapshot yet; refresh it first'
            });
            return;
        }

        const disabled = await PharmacySetting.exists({
            pharmacyId,
            publicAvailabilityEnabled: false
        });
        res.json({
            success: true,
            data: {
                ...data,
                isPubliclyVisible: data.isPubliclyVisible && !disabled
            }
        });
    }
);

router.get(
    '/balances/:medicineId',
    requirePermission(PERMISSIONS.INVENTORY_READ),
    async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            const data = await readStockBalances(
                String((req as AuthRequest).user!.pharmacyId),
                String(req.params.medicineId)
            );
            res.json({ success: true, data });
        } catch (error) {
            if (error instanceof InventoryWorkflowError) {
                fail(res, error);
                return;
            }
            res.status(503).json({
                success: false,
                code: 'STOCK_UNAVAILABLE',
                message: 'Unable to retrieve stock. Retry the request.'
            });
        }
    }
);

export default router;
