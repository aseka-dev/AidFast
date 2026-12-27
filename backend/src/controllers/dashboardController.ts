
import { Response } from 'express';
import mongoose from 'mongoose';

import { AuthRequest } from '../middleware/authMiddleware';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import Alert from '../models/Alert';
import { classifyExpiry } from '../services/expiryClassification';
import { isEligibleLot } from '../services/eligibleStock';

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

        const [medicines, batches, settings, openAlerts] = await Promise.all([
            PharmacyMedicine.countDocuments({
                pharmacyId: pharmacyObjectId,
                status: 'ACTIVE'
            }),

            Batch.find({
                pharmacyId: pharmacyObjectId
            }).lean(),

            PharmacySetting.findOne({
                pharmacyId: pharmacyObjectId
            }).lean(),

            Alert.countDocuments({
                pharmacyId: pharmacyObjectId,
                status: 'OPEN'
            })
        ]);

        const lowStockThreshold = settings?.lowStockThreshold ?? 10;
        const expiryAlertMonths = settings?.expiryAlertMonths ?? [12, 9, 6];

        const medicineStock = new Map<string, number>();

        let activeBatches = 0;
        let totalStockQuantity = 0;
        let expiredBatches = 0;
        let expiringSoonBatches = 0;

        for (const batch of batches) {
            const medicineId = batch.medicineId.toString();

            if (batch.batchStatus === 'ACTIVE') {
                activeBatches++;
            }

            if (
                Number.isSafeInteger(batch.currentQuantity) &&
                batch.currentQuantity > 0
            ) {
                totalStockQuantity += batch.currentQuantity;
            }

            if (
                batch.batchStatus === 'ACTIVE' &&
                batch.currentQuantity > 0
            ) {
                const current = medicineStock.get(medicineId) ?? 0;

                medicineStock.set(
                    medicineId,
                    current + batch.currentQuantity
                );
            }

            try {
                const classification = classifyExpiry(
                    batch.expiryDate,
                    asOf,
                    expiryAlertMonths
                );

                if (classification.category === 'EXPIRED') {
                    expiredBatches++;
                } else {
                    expiringSoonBatches++;
                }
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

        let lowStockMedicines = 0;
        let outOfStockMedicines = 0;

        const activePharmacyMedicines = await PharmacyMedicine.find({
            pharmacyId: pharmacyObjectId,
            status: 'ACTIVE'
        }).select('medicineId minimumStockLevel').lean();

        for (const medicine of activePharmacyMedicines) {
            const medicineId = medicine.medicineId.toString();

            const quantity = medicineStock.get(medicineId) ?? 0;

            if (quantity === 0) {
                outOfStockMedicines++;
            } else if (
                quantity <= medicine.minimumStockLevel ||
                quantity <= lowStockThreshold
            ) {
                lowStockMedicines++;
            }
        }

        res.status(200).json({
            success: true,
            message: 'Dashboard overview retrieved successfully',
            data: {
                totalMedicines: medicines,
                activeBatches,
                totalStockQuantity,
                lowStockMedicines,
                outOfStockMedicines,
                expiredBatches,
                expiringSoonBatches,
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
