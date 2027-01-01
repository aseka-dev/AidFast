
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';

import Batch from '../models/Batch';
import StockAdjustment from '../models/StockAdjustment';
import StockMovement from '../models/StockMovement';

import requirePermission from '../middleware/permissionMiddleware';
import { PERMISSIONS } from '../config/permissions';

import {
    authenticate,
    requireSelectedPharmacy,
    type AuthRequest
} from '../middleware/authMiddleware';

import matchPharmacyParam from '../middleware/matchPharmacyParam';
import auditLogger from '../utils/auditLogger';

import {
    checkAdjustmentTransition,
    InventoryWorkflowError,
    validateAdjustmentQuantity,
    type AdjustmentStatus
} from '../services/adjustmentRules';

import { stockPostingService } from '../services/stockPostingService';

const router = Router({ mergeParams: true });

router.use(
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam
);

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);

const rejectSchema = z.object({
    comment: z.string().trim().min(3).max(500)
}).strict();

const draftSchema = z.object({
    batchId: objectId,
    adjustmentType: z.enum(['STOCK_COUNT', 'DATA_CORRECTION', 'OTHER']),
    quantityDelta: z.number().refine(
        n => Number.isSafeInteger(n) && n !== 0,
        'Use a non-zero whole number'
    ),
    reason: z.string().trim().min(3).max(500)
}).strict();

function info(req: AuthRequest) {
    return {
        pharmacyId: String(req.user!.pharmacyId),
        actorId: String(req.user!.userId)
    };
}

function validId(res: any, id: unknown): id is string {
    if (typeof id !== 'string' || !mongoose.isValidObjectId(id)) {
        res.status(400).json({
            success: false,
            message: 'Invalid adjustment ID'
        });
        return false;
    }

    return true;
}

function fail(res: any, err: unknown) {
    const status =
        err instanceof InventoryWorkflowError
            ? err.httpStatus
            : err && typeof err === 'object' && 'httpStatus' in err
                ? Number((err as { httpStatus: number }).httpStatus)
                : 500;

    if (status === 500) {
        console.error('Stock adjustment error:', err);
    }

    res.status(status).json({
        success: false,
        message: status === 500
            ? 'Stock adjustment request failed'
            : (err as Error).message
    });
}

// Get stock adjustments
router.get(
    '/',
    requirePermission(PERMISSIONS.INVENTORY_READ),
    async (req, res) => {
        const pharmacyId = String(req.params.pharmacyId);

        const data = await StockAdjustment.find({ pharmacyId })
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();

        res.json({ success: true, data });
    }
);

// Create stock adjustment draft
router.post(
    '/',
    requirePermission(PERMISSIONS.INVENTORY_ADJUST),
    async (req, res) => {
        const parsed = draftSchema.safeParse(req.body);

        if (!parsed.success) {
            res.status(400).json({
                success: false,
                errors: parsed.error.flatten()
            });
            return;
        }

        try {
            const { pharmacyId, actorId } = info(req as AuthRequest);

            const {
                batchId,
                quantityDelta,
                adjustmentType,
                reason
            } = parsed.data;

            validateAdjustmentQuantity(quantityDelta);

            const batch = await Batch.findOne({
                _id: batchId,
                pharmacyId
            });

            if (!batch) {
                throw new InventoryWorkflowError(
                    'Batch not found in selected pharmacy',
                    404
                );
            }

            const adjustment = await StockAdjustment.create({
                pharmacyId,
                batchId,
                quantityDelta,
                adjustmentType,
                reason,
                adjustmentNumber: `ADJ-${Date.now()}-${randomBytes(5).toString('hex')}`,
                approvalStatus: 'DRAFT',
                createdBy: actorId
            });

            await auditLogger({
                userId: actorId,
                pharmacyId,
                action: 'STOCK_ADJUSTMENT_CREATED',
                entity: 'StockAdjustment',
                entityId: String(adjustment._id),
                description: `Created ${adjustmentType} draft (${quantityDelta > 0 ? '+' : ''}${quantityDelta}): ${reason}`,
                ipAddress: req.ip
            });

            res.status(201).json({
                success: true,
                data: adjustment
            });
        } catch (error) {
            fail(res, error);
        }
    }
);

// Submit, approve or reject adjustment
async function transition(
    req: AuthRequest,
    res: any,
    target: 'PENDING' | 'APPROVED' | 'REJECTED'
) {
    try {
        const id = req.params.adjustmentId;

        if (!validId(res, id)) return;

        const rejection = target === 'REJECTED'
            ? rejectSchema.safeParse(req.body)
            : undefined;

        if (rejection && !rejection.success) {
            res.status(400).json({
                success: false,
                errors: rejection.error.flatten()
            });
            return;
        }

        const { pharmacyId, actorId } = info(req);

        const adjustment = await StockAdjustment.findOne({
            _id: id,
            pharmacyId
        });

        if (!adjustment) {
            throw new InventoryWorkflowError(
                'Adjustment not found',
                404
            );
        }

        checkAdjustmentTransition(
            adjustment.approvalStatus as AdjustmentStatus,
            target,
            String(adjustment.createdBy),
            actorId
        );

        const updated = await StockAdjustment.findOneAndUpdate(
            {
                _id: id,
                pharmacyId,
                approvalStatus: adjustment.approvalStatus,
                ...(target === 'PENDING'
                    ? { createdBy: actorId }
                    : { createdBy: { $ne: actorId } })
            },
            {
                $set: {
                    approvalStatus: target,
                    ...(target === 'PENDING'
                        ? { submittedAt: new Date() }
                        : {}),
                    ...(target === 'APPROVED'
                        ? {
                            approvedBy: actorId,
                            approvedAt: new Date()
                        }
                        : {}),
                    ...(target === 'REJECTED'
                        ? {
                            rejectedBy: actorId,
                            rejectedAt: new Date(),
                            reviewComment: rejection!.data!.comment
                        }
                        : {})
                }
            },
            {
                new: true,
                runValidators: true
            }
        );

        if (!updated) {
            throw new InventoryWorkflowError(
                'Adjustment changed concurrently; retry',
                409
            );
        }

        const actionMap: Record<
            'PENDING' | 'APPROVED' | 'REJECTED',
            string
        > = {
            PENDING: 'STOCK_ADJUSTMENT_SUBMITTED',
            APPROVED: 'STOCK_ADJUSTMENT_APPROVED',
            REJECTED: 'STOCK_ADJUSTMENT_REJECTED'
        };

        await auditLogger({
            userId: actorId,
            pharmacyId,
            action: actionMap[target],
            entity: 'StockAdjustment',
            entityId: String(updated._id),
            description: `Transitioned stock adjustment ${updated.adjustmentNumber || id} to ${target}`,
            ipAddress: req.ip
        });

        res.json({
            success: true,
            data: updated
        });
    } catch (error) {
        fail(res, error);
    }
}

router.post(
    '/:adjustmentId/submit',
    requirePermission(PERMISSIONS.INVENTORY_ADJUST),
    (req, res) => transition(req as AuthRequest, res, 'PENDING')
);

router.post(
    '/:adjustmentId/approve',
    requirePermission(PERMISSIONS.INVENTORY_ADJUST),
    (req, res) => transition(req as AuthRequest, res, 'APPROVED')
);

router.post(
    '/:adjustmentId/reject',
    requirePermission(PERMISSIONS.INVENTORY_ADJUST),
    (req, res) => transition(req as AuthRequest, res, 'REJECTED')
);

// Post approved adjustment to stock
router.post(
    '/:adjustmentId/post',
    requirePermission(PERMISSIONS.INVENTORY_ADJUST),
    async (req, res) => {
        try {
            const id = req.params.adjustmentId;

            if (!validId(res, id)) return;

            const { pharmacyId, actorId } = info(req as AuthRequest);

            const session = await mongoose.startSession();

            try {
                const result = await session.withTransaction(async () => {
                    const adjustment = await StockAdjustment.findOne({
                        _id: id,
                        pharmacyId
                    }).session(session);

                    if (!adjustment) {
                        throw new InventoryWorkflowError(
                            'Adjustment not found',
                            404
                        );
                    }

                    if (adjustment.approvalStatus !== 'APPROVED') {
                        throw new InventoryWorkflowError(
                            'Only approved adjustments may be posted',
                            409
                        );
                    }

                    if (adjustment.postedMovementId) {
                        const movement = await StockMovement.findOne({
                            _id: adjustment.postedMovementId,
                            pharmacyId,
                            referenceId: adjustment._id,
                            referenceType: 'STOCK_ADJUSTMENT'
                        }).session(session);

                        if (!movement) {
                            throw new InventoryWorkflowError(
                                'Previously posted movement not found',
                                409
                            );
                        }

                        return {
                            movementId: String(movement._id),
                            applied: false
                        };
                    }

                    const batch = await Batch.findOne({
                        _id: adjustment.batchId,
                        pharmacyId
                    }).session(session);

                    if (!batch) {
                        throw new InventoryWorkflowError(
                            'Batch not found in selected pharmacy',
                            404
                        );
                    }

                    return stockPostingService.post({
                        pharmacyId,
                        medicineId: String(batch.medicineId),
                        batchId: String(batch._id),
                        quantityDelta: adjustment.quantityDelta,
                        movementType: 'ADJUSTMENT',
                        referenceType: 'STOCK_ADJUSTMENT',
                        referenceId: String(adjustment._id),
                        idempotencyKey: `stockadj:${adjustment._id}`,
                        performedById: actorId,
                        reason: adjustment.reason
                    }, session);
                });

                if (result && result.applied !== false) {
                    await auditLogger({
                        userId: actorId,
                        pharmacyId,
                        action: 'STOCK_ADJUSTMENT_POSTED',
                        entity: 'StockAdjustment',
                        entityId: id,
                        description: `Posted approved stock adjustment ${id} (movementId=${result.movementId})`,
                        ipAddress: req.ip
                    });
                }

                res.json({
                    success: true,
                    data: result
                });
            } finally {
                await session.endSession();
            }
        } catch (error) {
            fail(res, error);
        }
    }
);

export default router;
