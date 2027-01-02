
import { Response } from 'express';
import mongoose from 'mongoose';

import { AuthRequest } from '../middleware/authMiddleware';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import Alert from '../models/Alert';
import StockMovement from '../models/StockMovement';

import {
    calculateDashboardStockMetrics,
    type DashboardBatch,
    type DashboardMedicine
} from '../services/stockCalculations';

export const getDashboardOverview = async (
    req: AuthRequest,
    res: Response
): Promise<void> => {
    try {
        const pharmacyId = Array.isArray(req.params.pharmacyId)
            ? req.params.pharmacyId[0]
            : req.params.pharmacyId;

        if (!mongoose.Types.ObjectId.isValid(pharmacyId)) {
            res.status(400).json({
                success: false,
                message: 'Invalid pharmacy ID'
            });
            return;
        }

        const pharmacyObjectId = new mongoose.Types.ObjectId(pharmacyId);
        const asOf = new Date();

        const [
            batches,
            medicines,
            settings,
            openAlerts,
            totalMedicines
        ] = await Promise.all([
            Batch.find({
                pharmacyId: pharmacyObjectId
            }).lean(),

            PharmacyMedicine.find({
                pharmacyId: pharmacyObjectId,
                status: 'ACTIVE'
            }).select('medicineId minimumStockLevel').lean(),

            PharmacySetting.findOne({
                pharmacyId: pharmacyObjectId
            }).lean(),

            Alert.countDocuments({
                pharmacyId: pharmacyObjectId,
                status: 'OPEN'
            }),

            PharmacyMedicine.countDocuments({
                pharmacyId: pharmacyObjectId,
                status: 'ACTIVE'
            })
        ]);

        const dashboardBatches: DashboardBatch[] = batches.map(batch => ({
            pharmacyId: batch.pharmacyId.toString(),
            medicineId: batch.medicineId.toString(),
            currentQuantity: batch.currentQuantity,
            batchStatus: batch.batchStatus,
            safetyStatus: batch.safetyStatus,
            expiryDate: batch.expiryDate
        }));

        const dashboardMedicines: DashboardMedicine[] = medicines.map(
            medicine => ({
                medicineId: medicine.medicineId.toString(),
                minimumStockLevel: medicine.minimumStockLevel
            })
        );

        const metrics = calculateDashboardStockMetrics(
            dashboardBatches,
            dashboardMedicines,
            pharmacyId,
            settings?.lowStockThreshold ?? 10,
            settings?.expiryAlertMonths ?? [12, 9, 6],
            asOf
        );

        res.status(200).json({
            success: true,
            message: 'Dashboard overview retrieved successfully',
            data: {
                totalMedicines,
                ...metrics,
                openAlerts
            }
        });
    } catch (error) {
        console.error('Dashboard overview error:', error);

        res.status(500).json({
            success: false,
            message: 'Failed to retrieve dashboard overview'
        });
    }
};

const parseDateFilter = (value: unknown, inclusiveEnd = false): Date | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error('Date filters must use YYYY-MM-DD format');
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new Error('Date filter is invalid');
    }
    if (inclusiveEnd) date.setUTCHours(23, 59, 59, 999);
    return date;
};

export const listDashboardStockMovements = async (
    req: AuthRequest,
    res: Response
): Promise<void> => {
    try {
        const pharmacyId = Array.isArray(req.params.pharmacyId)
            ? req.params.pharmacyId[0]
            : req.params.pharmacyId;
        if (!mongoose.Types.ObjectId.isValid(pharmacyId)) {
            res.status(400).json({ success: false, message: 'Invalid pharmacy ID' });
            return;
        }

        const page = req.query.page === undefined ? 1 : Number(req.query.page);
        const limit = req.query.limit === undefined ? 5 : Number(req.query.limit);
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
            res.status(400).json({ success: false, message: 'Invalid pagination' });
            return;
        }

        let from: Date | undefined;
        let to: Date | undefined;
        try {
            from = parseDateFilter(req.query.from);
            to = parseDateFilter(req.query.to, true);
        } catch (error) {
            res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Invalid date filter' });
            return;
        }
        if (from && to && from > to) {
            res.status(400).json({ success: false, message: 'The from date must not be after the to date' });
            return;
        }

        const filter: Record<string, unknown> = {
            pharmacyId: new mongoose.Types.ObjectId(pharmacyId),
        };
        if (from || to) {
            filter.occurredAt = {
                ...(from ? { $gte: from } : {}),
                ...(to ? { $lte: to } : {}),
            };
        }
        const [movements, total] = await Promise.all([
            StockMovement.find(filter)
                .sort({ occurredAt: -1, _id: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .populate('medicineId', 'medicineName brandTradeName')
                .populate('batchId', 'batchNumber')
                .populate('performedBy', 'fullName')
                .lean(),
            StockMovement.countDocuments(filter),
        ]);

        res.status(200).json({
            success: true,
            data: movements,
            pagination: { page, limit, total, pages: Math.ceil(total / limit) },
        });
    } catch (error) {
        console.error('Dashboard stock movements error:', error);
        res.status(500).json({ success: false, message: 'Failed to retrieve stock movements' });
    }
};
