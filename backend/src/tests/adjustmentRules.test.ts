import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAdjustmentTransition, validateAdjustmentQuantity,
  assertManualBatchTransition
} from '../services/adjustmentRules';
import { createPublicAvailabilityProjection } from '../services/eligibleStock';

const future = new Date('2030-12-31T00:00:00.000Z');
const today = new Date('2026-12-27T12:00:00.000Z');
const lot = (quantity: number, batchStatus: 'ACTIVE' | 'BLOCKED' | 'QUARANTINED' | 'EXPIRED' | 'DEPLETED' = 'ACTIVE') => ({
  pharmacyId: 'p1', medicineId: 'm1', currentQuantity: quantity, batchStatus,
  safetyStatus: 'CLEAR' as const, expiryDate: future
});

test('only creator submits draft', () => {
  checkAdjustmentTransition('DRAFT', 'PENDING', 'user1', 'user1');
  assert.throws(() => checkAdjustmentTransition('DRAFT', 'PENDING', 'user1', 'user2'), /Only the creator/);
});
test('independent approver required', () => {
  checkAdjustmentTransition('PENDING', 'APPROVED', 'user1', 'user2');
  assert.throws(() => checkAdjustmentTransition('PENDING', 'APPROVED', 'user1', 'user1'), /different authorized user/);
});
test('rejected or approved adjustments cannot be resubmitted', () => {
  for (const state of ['REJECTED', 'APPROVED'] as const) {
    assert.throws(() => checkAdjustmentTransition(state, 'PENDING', 'u1', 'u1'), /Invalid adjustment transition/);
  }
});
test('quantity must be nonzero safe integer', () => {
  validateAdjustmentQuantity(-3);
  assert.throws(() => validateAdjustmentQuantity(0));
  assert.throws(() => validateAdjustmentQuantity(0.5));
  assert.throws(() => validateAdjustmentQuantity(Number.MAX_SAFE_INTEGER + 1));
});
test('manual release is prohibited while safety hold exists', () => {
  assert.throws(() => assertManualBatchTransition('BLOCKED', 'ACTIVE', 'MATCHED', 20, future, '2026-12-27'), /Safety restrictions/);
});
test('manual release is prohibited after expiry', () => {
  assert.throws(() => assertManualBatchTransition('BLOCKED', 'ACTIVE', 'CLEAR', 20, new Date('2020-01-01'), '2026-12-27'), /Cannot activate/);
});
test('status projection excludes blocked quarantined and expired lots', () => {
  const lots = [lot(10),lot(25, 'BLOCKED'),lot(30,'QUARANTINED'),
    { ...lot(50),expiryDate:new Date('2020-01-01') },
    { ...lot(7), pharmacyId: 'other' }];
  const result = createPublicAvailabilityProjection(lots,'p1','m1',10,true,today);
  assert.equal(result.availabilityStatus,'LOW_AVAILABILITY');
  assert.equal(result.isPubliclyVisible,true);
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'quantity'), false);
});
test('public availability 0 is OUT_OF_STOCK', () => {
  const result = createPublicAvailabilityProjection([lot(50,'BLOCKED')],'p1','m1',10,true,today);
  assert.equal(result.availabilityStatus,'OUT_OF_STOCK');
});
test('public visibility false remains hidden', () => {
  const result = createPublicAvailabilityProjection([lot(50)],'p1','m1',10,false,today);
  assert.equal(result.isPubliclyVisible,false);
});
