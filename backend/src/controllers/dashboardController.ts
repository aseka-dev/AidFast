
import { Response } from 'express';
import mongoose from 'mongoose';

import { AuthRequest } from '../middleware/authMiddleware';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import Alert from '../models/Alert';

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
