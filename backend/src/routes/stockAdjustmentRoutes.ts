import { Router } from "express";
import {
  authenticate,
  requireSelectedPharmacy
} from "../middleware/authMiddleware";
import matchPharmacyParam from "../middleware/matchPharmacyParam";
import requirePermission from "../middleware/permissionMiddleware";
import { PERMISSIONS } from "../config/permissions";
import {
  approveStockAdjustmentRequest,
  createStockAdjustmentRequest,
  getStockAdjustmentById,
  getStockAdjustments,
  rejectStockAdjustmentRequest
} from "../controllers/stockAdjustmentController";

const router = Router({ mergeParams: true });

router.use(authenticate, requireSelectedPharmacy, matchPharmacyParam);

router.get(
  "/",
  requirePermission(PERMISSIONS.INVENTORY_READ),
  getStockAdjustments
);
router.get(
  "/:id",
  requirePermission(PERMISSIONS.INVENTORY_READ),
  getStockAdjustmentById
);
router.post(
  "/",
  requirePermission(PERMISSIONS.INVENTORY_ADJUST),
  createStockAdjustmentRequest
);
router.post(
  "/:id/approve",
  requirePermission(PERMISSIONS.INVENTORY_ADJUST),
  approveStockAdjustmentRequest
);
router.post(
  "/:id/reject",
  requirePermission(PERMISSIONS.INVENTORY_ADJUST),
  rejectStockAdjustmentRequest
);

export default router;
