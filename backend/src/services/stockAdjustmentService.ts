import { randomBytes } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import StockAdjustment from '../models/StockAdjustment';
import StockMovement from '../models/StockMovement';
import { checkAdjustmentTransition, InventoryWorkflowError, validateAdjustmentQuantity } from './adjustmentRules';
import { calculateNewQuantity } from './stockPostingRules';
import { stockPostingService } from './stockPostingService';

export type AdjustmentActor = { pharmacyId: string; actorId: string; ipAddress?: string };
export type Draft = {
  batchId: string; adjustmentType: 'STOCK_COUNT' | 'DATA_CORRECTION' | 'OTHER';
  quantityDelta: number; reason: string;
};

async function transaction<T>(work: (session: ClientSession) => Promise<T>) {
  const session = await mongoose.startSession();
  try { return await session.withTransaction(() => work(session)); }
  finally { await session.endSession(); }
}

// A missing audit event must roll back the associated business operation.
async function audit(session: ClientSession, actor: AdjustmentActor, entityId: string,
  event: 'CREATED' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'POSTED', description: string) {
  await AuditLog.create([{
    pharmacyId: actor.pharmacyId, userId: actor.actorId, ipAddress: actor.ipAddress,
    action: 'STOCK_ADJUSTMENT_' + event, entity: 'StockAdjustment', entityId, description
  }], { session });
}

export async function createStockAdjustment(actor: AdjustmentActor, input: Draft) {
  validateAdjustmentQuantity(input.quantityDelta);
  const { pharmacyId, actorId } = actor;
  const batch = await Batch.findOne({ _id: input.batchId, pharmacyId });
  if (!batch) throw new InventoryWorkflowError('Batch not found in selected pharmacy', 404);
  if (batch.receiptReversedAt) throw new InventoryWorkflowError('This receipt was reversed', 409);
  // Early feedback only. Posting rechecks the live balance inside its transaction.
  calculateNewQuantity(batch.currentQuantity, input.quantityDelta);
  return transaction(async session => {
    const [record] = await StockAdjustment.create([{
      ...input, pharmacyId, createdBy: actorId, approvalStatus: 'DRAFT',
      adjustmentNumber: 'ADJ-' + Date.now() + '-' + randomBytes(5).toString('hex')
    }], { session });
    await audit(session, actor, String(record._id), 'CREATED',
      `Created ${record.adjustmentNumber} for ${input.quantityDelta} units. ${input.reason}`);
    return record;
  });
}

type Transition = { target: 'PENDING' | 'APPROVED' } | { target: 'REJECTED'; comment: string };

export async function transitionStockAdjustment(actor: AdjustmentActor, id: string, change: Transition) {
  const { pharmacyId, actorId } = actor;
  const { target } = change;
  return transaction(async session => {
    const current = await StockAdjustment.findOne({ _id: id, pharmacyId }).session(session);
    if (!current) throw new InventoryWorkflowError('Adjustment not found', 404);
    checkAdjustmentTransition(current.approvalStatus, target, String(current.createdBy), actorId);
    const now = new Date();
    const metadata = change.target === 'REJECTED'
      ? { rejectedAt: now, rejectedBy: actorId, rejectionReason: change.comment }
      : target === 'APPROVED' ? { approvedAt: now, approvedBy: actorId } : { submittedAt: now };
    const updated = await StockAdjustment.findOneAndUpdate({
      _id: id, pharmacyId, approvalStatus: current.approvalStatus, createdBy: current.createdBy,
      postedMovementId: { $exists: false }
    }, { $set: { approvalStatus: target, ...metadata } }, { returnDocument: 'after', session, runValidators: true });
    if (!updated) throw new InventoryWorkflowError('Adjustment changed. Refresh the list.', 409);
    await audit(session, actor, id, target === 'PENDING' ? 'SUBMITTED' : target,
      `Changed ${updated.adjustmentNumber} to ${target}.`);
    return updated;
  });
}

export async function postStockAdjustment(actor: AdjustmentActor, id: string, expectedQuantity?: number) {
  const { pharmacyId, actorId } = actor;
  return transaction(async session => {
    const record = await StockAdjustment.findOne({ _id: id, pharmacyId }).session(session);
    if (!record) throw new InventoryWorkflowError('Adjustment not found', 404);
    if (record.approvalStatus !== 'APPROVED') {
      throw new InventoryWorkflowError('Only approved adjustments may be posted', 409);
    }
    const batch = await Batch.findOne({ _id: record.batchId, pharmacyId }).session(session);
    if (!batch) throw new InventoryWorkflowError('Batch not found in selected pharmacy', 404);
    // Retrying a committed request must return its original receipt, even after another sale.
    if (record.postedMovementId) {
      const original = await StockMovement.findOne({
        _id: record.postedMovementId, pharmacyId, batchId: batch._id, medicineId: batch.medicineId,
        referenceType: 'STOCK_ADJUSTMENT', referenceId: record._id,
        movementType: 'ADJUSTMENT', quantityDelta: record.quantityDelta
      }).session(session);
      if (!original) throw new InventoryWorkflowError('Cannot verify the posted movement', 409);
      return { movementId: String(original._id), applied: false, batchId: String(batch._id),
        quantityBefore: original.quantityBefore, quantityAfter: original.quantityAfter, batchStatus: batch.batchStatus };
    }
    if (expectedQuantity !== undefined && expectedQuantity !== batch.currentQuantity) {
      throw new InventoryWorkflowError('Stock changed. Check the refreshed balance before posting.', 409);
    }
    const result = await stockPostingService.post({
      pharmacyId, medicineId: String(batch.medicineId), batchId: String(batch._id),
      quantityDelta: record.quantityDelta, movementType: 'ADJUSTMENT',
      referenceType: 'STOCK_ADJUSTMENT', referenceId: String(record._id),
      idempotencyKey: 'stockadj:' + record._id, performedById: actorId, reason: record.reason
    }, session);
    if (!result.applied) throw new InventoryWorkflowError('Posted movement has no matching adjustment link', 409);
    await audit(session, actor, id, 'POSTED',
      `Posted ${record.adjustmentNumber} from ${result.quantityBefore} to ${result.quantityAfter} units (movementId=${result.movementId}).`);
    return result;
  });
}
