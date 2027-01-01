import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import StockAdjustment from '../models/StockAdjustment';
import type { StockPostingCommand } from '../contracts/stockPosting';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import { transitionStockAdjustment, postStockAdjustment } from '../services/stockAdjustmentService';
import { stockPostingService } from '../services/stockPostingService';

const id = () => String(new mongoose.Types.ObjectId());

function setup(t: TestContext) {
  const pharmacyId = id(), actorId = id(), batchId = id(), medicineId = id(), adjustmentId = id();
  const record = new StockAdjustment({
    _id: adjustmentId, pharmacyId, batchId, createdBy: id(), adjustmentNumber: 'ADJ-TEST',
    adjustmentType: 'STOCK_COUNT', quantityDelta: -2, reason: 'Physical count mismatch',
    approvalStatus: 'PENDING', submittedAt: new Date()
  });
  const commands: StockPostingCommand[] = [];
  const events: string[] = [];
  const session = {
    withTransaction: async (callback: () => Promise<unknown>) => callback(),
    endSession: async () => undefined
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(StockAdjustment, 'findOne', () => ({ session: async () => record }));
  t.mock.method(StockAdjustment, 'findOneAndUpdate', async (where: object, update: { $set: object }) => {
    assert.deepEqual(where, { pharmacyId, _id: adjustmentId, createdBy: record.createdBy,
      approvalStatus: 'PENDING', postedMovementId: { $exists: false } });
    return record.set(update.$set);
  });
  t.mock.method(Batch, 'findOne', () => ({ session: async () => ({ _id: batchId, medicineId, currentQuantity: 5 }) }));
  t.mock.method(AuditLog, 'create', async (rows: Array<{ action: string }>, options: { session: unknown }) => {
    assert.equal(options.session, session);
    events.push(rows[0].action);
  });
  t.mock.method(stockPostingService, 'post', async (command: StockPostingCommand, active: unknown) => {
    assert.equal(active, session);
    commands.push(command);
    return { movementId: id(), batchId, quantityBefore: 5, quantityAfter: 3, applied: true, batchStatus: 'ACTIVE' };
  });
  return { reviewer: { pharmacyId, actorId }, adjustmentId, record, commands, events, batchId, medicineId };
}

test('approval leaves stock unchanged until explicit ADJUSTMENT posting through the central service', async t => {
  const { reviewer, adjustmentId, record, commands, events, batchId, medicineId } = setup(t);
  const approved = await transitionStockAdjustment(reviewer, adjustmentId, { target: 'APPROVED' });
  assert.equal(approved.approvalStatus, 'APPROVED');
  assert.equal(String(approved.approvedBy), reviewer.actorId);
  assert.ok(approved.approvedAt);
  assert.equal(approved.postedMovementId, undefined);
  assert.equal(commands.length, 0);
  assert.deepEqual(events, ['STOCK_ADJUSTMENT_APPROVED']);
  const receipt = await postStockAdjustment(reviewer, adjustmentId, 5);
  assert.equal(receipt.quantityAfter, 3);
  assert.deepEqual(commands, [{
    pharmacyId: reviewer.pharmacyId, batchId, medicineId, movementType: 'ADJUSTMENT', quantityDelta: -2,
    referenceType: 'STOCK_ADJUSTMENT', referenceId: adjustmentId, performedById: reviewer.actorId,
    idempotencyKey: 'stockadj:' + adjustmentId, reason: record.reason
  }]);
  assert.deepEqual(events, ['STOCK_ADJUSTMENT_APPROVED', 'STOCK_ADJUSTMENT_POSTED']);
});

test('a requester cannot approve their own stock adjustment or produce an audit success', async t => {
  const { reviewer, adjustmentId, record, commands, events } = setup(t);
  await assert.rejects(transitionStockAdjustment({ ...reviewer, actorId: String(record.createdBy) },
    adjustmentId, { target: 'APPROVED' }), (error: unknown) =>
    error instanceof InventoryWorkflowError && error.httpStatus === 403 && /different authorized user/.test(error.message));
  assert.equal(record.approvalStatus, 'PENDING');
  assert.equal(commands.length, 0);
  assert.equal(events.length, 0);
});
