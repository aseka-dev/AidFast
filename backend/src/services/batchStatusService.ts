import mongoose from 'mongoose';
import Batch from '../models/Batch';
import AuditLog from '../models/AuditLog';
import { colomboToday } from './eligibleStock';
import { assertManualBatchTransition, InventoryWorkflowError } from './adjustmentRules';
import { refreshPublicAvailabilitySnapshot } from './availabilitySnapshotService';

export interface ManualBatchStatusRequest {
  pharmacyId: string;
  batchId: string;
  requestedStatus: 'ACTIVE' | 'BLOCKED' | 'QUARANTINED';
  requestedBy: string;
  permissions: string[];
  reason: string;
}

/** Authorized manual hold/release. Safety-notice actions remain owned by Member 5. */
export async function changeBatchOperationalStatus(input: ManualBatchStatusRequest) {
  if (!input.permissions.includes('*') && !input.permissions.includes('inventory:adjust')) {
    throw new InventoryWorkflowError('Inventory adjustment permission required', 403);
  }
  if (![input.pharmacyId, input.batchId, input.requestedBy].every(mongoose.isValidObjectId)) {
    throw new InventoryWorkflowError('Invalid identifier');
  }
  if (input.reason.trim().length < 3) throw new InventoryWorkflowError('Reason must be at least 3 characters');
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const batch = await Batch.findOne({ _id: input.batchId, pharmacyId: input.pharmacyId }).session(session);
      if (!batch) throw new InventoryWorkflowError('Batch not found in selected pharmacy', 404);
      if (batch.safetyStatus === 'MATCHED' && batch.batchStatus !== input.requestedStatus) {
        throw new InventoryWorkflowError('Resolve the safety hold through its notice first', 409);
      }
      assertManualBatchTransition(batch.batchStatus, input.requestedStatus,
        batch.safetyStatus, batch.currentQuantity, batch.expiryDate, colomboToday(new Date()));
      if (batch.batchStatus === input.requestedStatus) {
        return { batchId: input.batchId, batchStatus: batch.batchStatus, changed: false };
      }
      const previous = batch.batchStatus;
      const updated = await Batch.findOneAndUpdate({
        _id: input.batchId,
        pharmacyId: input.pharmacyId,
        batchStatus: previous,
        safetyStatus: batch.safetyStatus,
        currentQuantity: batch.currentQuantity
      }, { $set: { batchStatus: input.requestedStatus } },
      { new: true, runValidators: true, session });
      if (!updated) throw new InventoryWorkflowError('Concurrent batch update; retry', 409);
      await AuditLog.create([{
        userId: input.requestedBy, pharmacyId: input.pharmacyId,
        action: 'BATCH_OPERATIONAL_STATUS_CHANGED', entity: 'Batch', entityId: input.batchId,
        description: `${previous} -> ${input.requestedStatus}; ${input.reason.trim()}`
      }], { session });
      await refreshPublicAvailabilitySnapshot(input.pharmacyId, String(updated.medicineId), session);
      return { batchId: input.batchId, batchStatus: updated.batchStatus, changed: true };
    });
  } finally {
    await session.endSession();
  }
}
