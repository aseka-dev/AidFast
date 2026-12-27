
import {
    eligibleQuantity,
    availabilityStatusFromQuantity,
    type EligibleStockLot
} from './eligibleStock';

import { classifyExpiry } from './expiryClassification';

export interface DashboardBatch {
    pharmacyId: string;
    medicineId: string;
    currentQuantity: number;
    batchStatus: EligibleStockLot['batchStatus'];
    safetyStatus: EligibleStockLot['safetyStatus'];
    expiryDate: Date;
}

export interface DashboardMedicine {
    medicineId: string;
    minimumStockLevel: number;
}

export interface DashboardStockMetrics {
    activeBatches: number;
    totalStockQuantity: number;
    lowStockMedicines: number;
    outOfStockMedicines: number;
    expiredBatches: number;
    expiringSoonBatches: number;
}

export function calculateDashboardStockMetrics(
    batches: DashboardBatch[],
    medicines: DashboardMedicine[],
    pharmacyId: string,
    lowStockThreshold: number,
    expiryAlertMonths: number[],
    asOf: Date
): DashboardStockMetrics {

    if (!pharmacyId || typeof pharmacyId !== 'string') {
        throw new Error('Pharmacy ID is required');
    }

    if (
        !Number.isSafeInteger(lowStockThreshold) ||
        lowStockThreshold < 0
    ) {
        throw new Error('Invalid low stock threshold');
    }

    if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) {
        throw new Error('Invalid evaluation date');
    }

    if (!Array.isArray(expiryAlertMonths)) {
        throw new Error('Invalid expiry alert settings');
    }

    // Only use batches belonging to the selected pharmacy.
    const pharmacyBatches = batches.filter(
        batch => batch.pharmacyId === pharmacyId
    );

    // Convert pharmacy batches into eligible-stock calculation lots.
    const lots: EligibleStockLot[] = pharmacyBatches.map(batch => ({
        pharmacyId: batch.pharmacyId,
        medicineId: batch.medicineId,
        currentQuantity: batch.currentQuantity,
        batchStatus: batch.batchStatus,
        safetyStatus: batch.safetyStatus,
        expiryDate: batch.expiryDate
    }));

    let activeBatches = 0;
    let totalStockQuantity = 0;
    let expiredBatches = 0;
    let expiringSoonBatches = 0;

    // Calculate physical stock and expiry information.
    for (const batch of pharmacyBatches) {

        if (batch.batchStatus === 'ACTIVE') {
            activeBatches++;
        }

        // Physical stock includes positive quantities,
        // including blocked or quarantined batches.
        if (
            Number.isSafeInteger(batch.currentQuantity) &&
            batch.currentQuantity > 0
        ) {
            totalStockQuantity += batch.currentQuantity;

            if (!Number.isSafeInteger(totalStockQuantity)) {
                throw new Error(
                    'Total stock quantity exceeds safe integer range'
                );
            }
        }

        // Expiry monitoring is independent of stock eligibility.
        try {
            const expiry = classifyExpiry(
                batch.expiryDate,
                asOf,
                expiryAlertMonths
            );

            if (expiry.category === 'EXPIRED') {
                expiredBatches++;
            } else {
                expiringSoonBatches++;
            }
        } catch (error) {
            // Ignore batches outside the configured alert period.
            if (
                error instanceof Error &&
                error.message.includes(
                    'outside the expiry alert period'
                )
            ) {
                continue;
            }

            // Re-throw other errors.
            throw error;
        }
    }

    let lowStockMedicines = 0;
    let outOfStockMedicines = 0;

    // Calculate eligible stock for each medicine.
    for (const medicine of medicines) {

        if (
            !Number.isSafeInteger(medicine.minimumStockLevel) ||
            medicine.minimumStockLevel < 0
        ) {
            throw new Error('Invalid medicine minimum stock level');
        }

        const quantity = eligibleQuantity(
            lots,
            pharmacyId,
            medicine.medicineId,
            asOf
        );

        // Use the higher of the pharmacy threshold
        // and medicine-specific minimum stock level.
        const effectiveThreshold = Math.max(
            medicine.minimumStockLevel,
            lowStockThreshold
        );

        const availability = availabilityStatusFromQuantity(
            quantity,
            effectiveThreshold
        );

        if (availability === 'OUT_OF_STOCK') {
            outOfStockMedicines++;
        } else if (availability === 'LOW_AVAILABILITY') {
            lowStockMedicines++;
        }
    }

    return {
        activeBatches,
        totalStockQuantity,
        lowStockMedicines,
        outOfStockMedicines,
        expiredBatches,
        expiringSoonBatches
    };
}
