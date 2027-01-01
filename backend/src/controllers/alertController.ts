
import { Response } from 'express';
import mongoose from 'mongoose';

import { AuthRequest } from '../middleware/authMiddleware';
import Alert from '../models/Alert';
import Notification from '../models/Notification';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import { classifyExpiry } from '../services/expiryClassification';
import { eligibleQuantity } from '../services/eligibleStock';

const getIds = (req: AuthRequest) => {
    const pharmacyId = req.params.pharmacyId;
    const userId = req.user?.userId;

    if (
        typeof pharmacyId !== 'string' ||
        !mongoose.Types.ObjectId.isValid(pharmacyId)
    ) {
        return null;
    }

    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return null;
    }

    return {
        pharmacyId: new mongoose.Types.ObjectId(pharmacyId),
        userId: new mongoose.Types.ObjectId(userId)
    };
};

export const listAlerts = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ids = getIds(req);
        if (!ids) {
            res.status(400).json({ success: false, message: 'Invalid pharmacy or user ID' });
            return;
        }

        const { status, alertType, page = '1', limit = '20' } = req.query;
        const pageNumber = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(limit) || 20));

        const filter: Record<string, unknown> = {
            pharmacyId: ids.pharmacyId
        };

        if (typeof status === 'string') filter.status = status;
        if (typeof alertType === 'string') filter.alertType = alertType;

        const [alerts, total] = await Promise.all([
            Alert.find(filter)
                .sort({ createdAt: -1 })
                .skip((pageNumber - 1) * pageSize)
                .limit(pageSize)
                .lean(),
            Alert.countDocuments(filter)
        ]);

        res.status(200).json({
            success: true,
            data: alerts,
            pagination: {
                page: pageNumber,
                limit: pageSize,
                total,
                pages: Math.ceil(total / pageSize)
            }
        });
    } catch (error) {
        console.error('List alerts error:', error);
        res.status(500).json({ success: false, message: 'Failed to retrieve alerts' });
    }
};

export const getAlertSummary = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ids = getIds(req);
        if (!ids) {
            res.status(400).json({ success: false, message: 'Invalid pharmacy or user ID' });
            return;
        }

        const summary = await Alert.aggregate([
            { $match: { pharmacyId: ids.pharmacyId } },
            {
                $group: {
                    _id: {
                        status: '$status',
                        level: '$alertLevel',
                        type: '$alertType'
                    },
                    count: { $sum: 1 }
                }
            }
        ]);

        const result = {
            total: 0,
            open: 0,
            acknowledged: 0,
            resolved: 0,
            byType: {} as Record<string, number>,
            byLevel: {} as Record<string, number>
        };

        for (const item of summary) {
            result.total += item.count;

            if (item._id.status === 'OPEN') result.open += item.count;
            if (item._id.status === 'ACKNOWLEDGED') result.acknowledged += item.count;
            if (item._id.status === 'RESOLVED') result.resolved += item.count;

            result.byType[item._id.type] =
                (result.byType[item._id.type] || 0) + item.count;

            result.byLevel[item._id.level] =
                (result.byLevel[item._id.level] || 0) + item.count;
        }

        res.status(200).json({ success: true, data: result });
    } catch (error) {
        console.error('Alert summary error:', error);
        res.status(500).json({ success: false, message: 'Failed to retrieve alert summary' });
    }
};

export const acknowledgeAlert = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ids = getIds(req);
        const alertId = req.params.alertId;

        if (!ids || typeof alertId !== 'string' || !mongoose.Types.ObjectId.isValid(alertId)) {
            res.status(400).json({ success: false, message: 'Invalid ID' });
            return;
        }

        const alert = await Alert.findOneAndUpdate(
            {
                _id: alertId,
                pharmacyId: ids.pharmacyId,
                status: 'OPEN'
            },
            {
                $set: {
                    status: 'ACKNOWLEDGED',
                    acknowledgedBy: ids.userId,
                    acknowledgedAt: new Date()
                }
            },
            { new: true, runValidators: true }
        );

        if (!alert) {
            res.status(404).json({ success: false, message: 'Open alert not found' });
            return;
        }

        res.status(200).json({
            success: true,
            message: 'Alert acknowledged',
            data: alert
        });
    } catch (error) {
        console.error('Acknowledge alert error:', error);
        res.status(500).json({ success: false, message: 'Failed to acknowledge alert' });
    }
};

export const resolveAlert = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ids = getIds(req);
        const alertId = req.params.alertId;

        if (!ids || typeof alertId !== 'string' || !mongoose.Types.ObjectId.isValid(alertId)) {
            res.status(400).json({ success: false, message: 'Invalid ID' });
            return;
        }

        const alert = await Alert.findOneAndUpdate(
            {
                _id: alertId,
                pharmacyId: ids.pharmacyId,
                status: { $in: ['OPEN', 'ACKNOWLEDGED'] }
            },
            {
                $set: {
                    status: 'RESOLVED',
                    resolvedAt: new Date()
                }
            },
            { new: true, runValidators: true }
        );

        if (!alert) {
            res.status(404).json({ success: false, message: 'Unresolved alert not found' });
            return;
        }

        res.status(200).json({
            success: true,
            message: 'Alert resolved',
            data: alert
        });
    } catch (error) {
        console.error('Resolve alert error:', error);
        res.status(500).json({ success: false, message: 'Failed to resolve alert' });
    }
};

export const recomputeAlerts = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ids = getIds(req);
        if (!ids) {
            res.status(400).json({ success: false, message: 'Invalid pharmacy or user ID' });
            return;
        }

        const [batches, medicines, settings] = await Promise.all([
            Batch.find({ pharmacyId: ids.pharmacyId }).lean(),
            PharmacyMedicine.find({
                pharmacyId: ids.pharmacyId,
                status: 'ACTIVE'
            }).lean(),
            PharmacySetting.findOne({ pharmacyId: ids.pharmacyId }).lean()
        ]);

        const now = new Date();
        const threshold = settings?.lowStockThreshold ?? 10;
        const expiryMonths = settings?.expiryAlertMonths ?? [12, 9, 6];

        const operations: Array<Record<string, unknown>> = [];

        for (const medicine of medicines) {
            const medicineId = medicine.medicineId.toString();

            const quantity = eligibleQuantity(
                batches.map(batch => ({
                    pharmacyId: batch.pharmacyId.toString(),
                    medicineId: batch.medicineId.toString(),
                    currentQuantity: batch.currentQuantity,
                    batchStatus: batch.batchStatus,
                    safetyStatus: batch.safetyStatus,
                    expiryDate: batch.expiryDate
                })),
                ids.pharmacyId.toString(),
                medicineId,
                now
            );

            const minimum = Math.max(medicine.minimumStockLevel, threshold);

            let alertType: 'LOW_STOCK' | 'OUT_OF_STOCK' | null = null;
            let level: 'ALERT' | 'CRITICAL' = 'ALERT';

            if (quantity <= 0) {
                alertType = 'OUT_OF_STOCK';
                level = 'CRITICAL';
            } else if (quantity <= minimum) {
                alertType = 'LOW_STOCK';
            }

            if (alertType) {
                const dedupeKey = `${alertType}:${medicineId}`;

                operations.push({
                    updateOne: {
                        filter: {
                            pharmacyId: ids.pharmacyId,
                            dedupeKey
                        },
                        update: {
                            $set: {
                                medicineId: medicine.medicineId,
                                alertType,
                                alertLevel: level,
                                message: `${
                                    alertType === 'OUT_OF_STOCK'
                                        ? 'Medicine is out of stock'
                                        : 'Medicine stock is low'
                                } (available quantity: ${quantity})`,
                                status: 'OPEN'
                            },
                            $setOnInsert: {
                                pharmacyId: ids.pharmacyId,
                                dedupeKey
                            }
                        },
                        upsert: true
                    }
                });
            }
        }

        for (const batch of batches) {
            try {
                const expiry = classifyExpiry(
                    batch.expiryDate,
                    now,
                    expiryMonths
                );

                const dedupeKey = `EXPIRY:${batch._id.toString()}`;

                operations.push({
                    updateOne: {
                        filter: {
                            pharmacyId: ids.pharmacyId,
                            dedupeKey
                        },
                        update: {
                            $set: {
                                medicineId: batch.medicineId,
                                batchId: batch._id,
                                alertType: 'EXPIRY',
                                alertLevel:
                                    expiry.category === 'EXPIRED' ||
                                    expiry.category === 'CRITICAL'
                                        ? 'CRITICAL'
                                        : expiry.category === 'WARNING'
                                            ? 'WARNING'
                                            : 'ALERT',
                                expiryCategory: expiry.category,
                                message: `Batch ${batch.batchNumber} expiry status: ${expiry.category}`,
                                status: 'OPEN'
                            },
                            $setOnInsert: {
                                pharmacyId: ids.pharmacyId,
                                dedupeKey
                            }
                        },
                        upsert: true
                    }
                });
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message.includes('outside the expiry alert period')
                ) {
                    continue;
                }

                throw error;
            }
        }

        if (operations.length > 0) {
            await Alert.bulkWrite(operations as never[]);
        }

        res.status(200).json({
            success: true,
            message: 'Alerts recomputed successfully',
            alertsProcessed: operations.length
        });
    } catch (error) {
        console.error('Recompute alerts error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to recompute alerts'
        });
    }
};

export const listNotifications = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const ids = getIds(req);

        if (!ids) {
            res.status(400).json({ success: false, message: 'Invalid pharmacy or user ID' });
            return;
        }

        const notifications = await Notification.find({
            pharmacyId: ids.pharmacyId,
            userId: ids.userId
        })
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();

        res.status(200).json({ success: true, data: notifications });
    } catch (error) {
        console.error('List notifications error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to retrieve notifications'
        });
    }
};

export const markNotificationRead = async (
    req: AuthRequest,
    res: Response
): Promise<void> => {
    try {
        const ids = getIds(req);
        const notificationId = req.params.notificationId;

        if (
            !ids ||
            typeof notificationId !== 'string' ||
            !mongoose.Types.ObjectId.isValid(notificationId)
        ) {
            res.status(400).json({ success: false, message: 'Invalid ID' });
            return;
        }

        const notification = await Notification.findOneAndUpdate(
            {
                _id: notificationId,
                pharmacyId: ids.pharmacyId,
                userId: ids.userId
            },
            { $set: { isRead: true } },
            { new: true }
        );

        if (!notification) {
            res.status(404).json({
                success: false,
                message: 'Notification not found'
            });
            return;
        }

        res.status(200).json({
            success: true,
            message: 'Notification marked as read',
            data: notification
        });
    } catch (error) {
        console.error('Mark notification read error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update notification'
        });
    }
};
