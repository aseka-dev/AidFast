
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    calculateDashboardStockMetrics,
    type DashboardBatch,
    type DashboardMedicine
} from '../services/stockCalculations';

const pharmacyId = 'P1';
const asOf = new Date('2026-12-27T12:00:00.000Z');

function makeBatch(
    overrides: Partial<DashboardBatch> = {}
): DashboardBatch {
    return {
        pharmacyId: 'P1',
        medicineId: 'M1',
        currentQuantity: 20,
        batchStatus: 'ACTIVE',
        safetyStatus: 'CLEAR',
        expiryDate: new Date('2027-03-27T12:00:00.000Z'),
        ...overrides
    };
}

function makeMedicine(
    overrides: Partial<DashboardMedicine> = {}
): DashboardMedicine {
    return {
        medicineId: 'M1',
        minimumStockLevel: 10,
        ...overrides
    };
}

test('counts only eligible stock for low-stock calculations', () => {
    const batches = [
        makeBatch({ currentQuantity: 4 }),
        makeBatch({
            currentQuantity: 50,
            safetyStatus: 'UNDER_REVIEW'
        }),
        makeBatch({
            currentQuantity: 30,
            safetyStatus: 'MATCHED'
        })
    ];

    const result = calculateDashboardStockMetrics(
        batches,
        [makeMedicine()],
        pharmacyId,
        10,
        [12, 9, 6],
        asOf
    );

    assert.equal(result.lowStockMedicines, 1);
    assert.equal(result.outOfStockMedicines, 0);
    assert.equal(result.totalStockQuantity, 84);
});

test('counts medicine as out of stock when it has no eligible stock', () => {
    const batches = [
        makeBatch({
            currentQuantity: 25,
            safetyStatus: 'UNDER_REVIEW'
        })
    ];

    const result = calculateDashboardStockMetrics(
        batches,
        [makeMedicine()],
        pharmacyId,
        10,
        [12, 9, 6],
        asOf
    );

    assert.equal(result.outOfStockMedicines, 1);
    assert.equal(result.lowStockMedicines, 0);
});

test('does not include another pharmacy stock', () => {
    const batches = [
        makeBatch({
            pharmacyId: 'P1',
            currentQuantity: 20
        }),
        makeBatch({
            pharmacyId: 'P2',
            currentQuantity: 100
        })
    ];

    const result = calculateDashboardStockMetrics(
        batches,
        [makeMedicine()],
        pharmacyId,
        10,
        [12, 9, 6],
        asOf
    );

    assert.equal(result.totalStockQuantity, 20);
});

test('counts expiry independently of stock eligibility', () => {
    const batches = [
        makeBatch({
            currentQuantity: 10,
            safetyStatus: 'UNDER_REVIEW',
            expiryDate: new Date('2027-03-27T12:00:00.000Z')
        }),
        makeBatch({
            currentQuantity: 10,
            batchStatus: 'BLOCKED',
            expiryDate: new Date('2026-12-26T12:00:00.000Z')
        }),
        makeBatch({
            currentQuantity: 10,
            expiryDate: new Date('2028-04-30T12:00:00.000Z')
        })
    ];

    const result = calculateDashboardStockMetrics(
        batches,
        [makeMedicine()],
        pharmacyId,
        10,
        [12, 9, 6],
        asOf
    );

    assert.equal(result.expiredBatches, 1);
    assert.equal(result.expiringSoonBatches, 1);
    assert.equal(result.criticalExpiryBatches, 1);
});

test('counts active batches separately from eligible stock', () => {
    const batches = [
        makeBatch({
            batchStatus: 'ACTIVE',
            safetyStatus: 'UNDER_REVIEW'
        }),
        makeBatch({
            batchStatus: 'BLOCKED',
            safetyStatus: 'CLEAR'
        })
    ];

    const result = calculateDashboardStockMetrics(
        batches,
        [makeMedicine()],
        pharmacyId,
        10,
        [12, 9, 6],
        asOf
    );

    assert.equal(result.activeBatches, 1);
    assert.equal(result.restrictedBatches, 2);
});
