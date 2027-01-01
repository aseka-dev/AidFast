import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import SafetyNotice from '../models/SafetyNotice';
import SafetyNoticeMatch from '../models/SafetyNoticeMatch';
import { InventoryWorkflowError } from './adjustmentRules';
import { refreshPublicAvailabilitySnapshot } from './availabilitySnapshotService';
import { colomboToday } from './eligibleStock';

export type SafetyAction = 'BLOCK' | 'QUARANTINE' | 'RELEASE';

export interface BatchSafetyRequest {
  pharmacyId: string;
  batchId: string;
  action: SafetyAction;
  reason: string;
  safetyNoticeId: string;
  requestedBy: string;
  idempotencyKey: string;
  matchId?: string;
  ipAddress?: string;
}

export interface BatchSafetyResult {
  batchId: string;
  batchStatus: 'ACTIVE' | 'BLOCKED' | 'QUARANTINED' | 'EXPIRED' | 'DEPLETED';
  safetyStatus: 'CLEAR' | 'UNDER_REVIEW' | 'MATCHED' | 'RESOLVED';
  changed: boolean;
  updatedAt: string;
}

export type BatchSafetyErrorCode = 'BATCH_NOT_FOUND' | 'CROSS_PHARMACY_ACCESS' | 'INVALID_TRANSITION';

export interface BatchSafetyService {
  applySafetyAction(request: BatchSafetyRequest): Promise<BatchSafetyResult>;
}

const actions = { BLOCK: 'BLOCKED', QUARANTINE: 'QUARANTINED', RELEASE: 'RELEASED' } as const;
const invalid = (message: string) => new InventoryWorkflowError(message, 409);

// One hold and one release per unique pharmacy/notice/batch match.
// Both operations write the batch, serializing concurrent sales and overlapping notices.
export const batchSafetyService: BatchSafetyService = {
  async applySafetyAction(input) {
    const { pharmacyId, batchId, safetyNoticeId, action, requestedBy, matchId } = input;
    const ids = [pharmacyId, batchId, safetyNoticeId, requestedBy];
    if (matchId !== undefined) ids.push(matchId);
    if (!ids.every(id => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)) ||
        !Object.prototype.hasOwnProperty.call(actions, action) ||
        input.idempotencyKey !== [safetyNoticeId, batchId, action].join(':') ||
        typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.trim().length > 500) {
      throw new InventoryWorkflowError('Invalid safety action, identifier or reason');
    }

    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async (): Promise<BatchSafetyResult> => {
        const match = await SafetyNoticeMatch.findOne({
          pharmacyId, batchId, safetyNoticeId, ...(matchId ? { _id: matchId } : {})
        }).session(session);
        const batch = await Batch.findOne({ _id: batchId, pharmacyId }).session(session);
        if (!match || !batch) throw new InventoryWorkflowError('Safety match or batch not found in this pharmacy', 404);
        const notice = await SafetyNotice.exists({
          _id: safetyNoticeId, medicineId: batch.medicineId, affectedBatchNumbers: batch.batchNumber,
          verificationStatus: 'VERIFIED', verifiedBy: { $ne: null }, verifiedAt: { $ne: null }
        }).session(session);
        if (!notice) throw invalid('A verified notice matching this medicine and batch is required');
        const result = (changed: boolean, at: Date): BatchSafetyResult => ({
          batchId, batchStatus: batch.batchStatus, safetyStatus: batch.safetyStatus,
          changed, updatedAt: at.toISOString()
        });

        if (match.matchStatus === 'DISMISSED') throw invalid('Dismissed match');
        if (match.actionTaken === actions[action] ||
            (match.matchStatus === 'RESOLVED' && match.actionTaken === 'RELEASED')) {
          return result(false, match.actionAt ?? match.matchedAt);
        }

        const now = new Date();
        const release = action === 'RELEASE';
        if (release) {
          if (match.matchStatus !== 'CONFIRMED' || !['BLOCKED', 'QUARANTINED'].includes(match.actionTaken) ||
              batch.safetyStatus !== 'MATCHED') throw invalid('No active hold for this notice');
        } else {
          if (!['POTENTIAL', 'CONFIRMED'].includes(match.matchStatus) || match.actionTaken !== 'NONE') {
            throw invalid('This match has already been actioned');
          }
          // Do not take ownership of a manual hold, or release it through the notice workflow.
          if (batch.receiptReversedAt || (batch.safetyStatus !== 'MATCHED' &&
              (batch.batchStatus !== 'ACTIVE' || batch.safetyStatus === 'UNDER_REVIEW'))) {
            throw invalid('An existing restriction must be reviewed separately');
          }
        }

        const others = await SafetyNoticeMatch.find({
          pharmacyId, batchId, _id: { $ne: match._id }, matchStatus: { $in: ['POTENTIAL', 'CONFIRMED'] }
        }).select('actionTaken').session(session);
        const holds = others.map(other => other.actionTaken);
        if (!release) holds.push(actions[action]);
        if (holds.includes('QUARANTINED') || holds.includes('BLOCKED')) {
          batch.batchStatus = holds.includes('QUARANTINED') ? 'QUARANTINED' : 'BLOCKED';
          batch.safetyStatus = 'MATCHED';
        } else {
          if (holds.length) throw invalid('Review other outstanding matches before release');
          batch.safetyStatus = 'RESOLVED';
          batch.batchStatus = batch.batchStatus === 'EXPIRED' || batch.expiryDate.toISOString().slice(0, 10) < colomboToday(now)
            ? 'EXPIRED' : batch.currentQuantity === 0 || batch.batchStatus === 'DEPLETED' ? 'DEPLETED' : 'ACTIVE';
        }
        match.matchStatus = release ? 'RESOLVED' : 'CONFIRMED';
        match.actionTaken = actions[action];
        match.actionTakenBy = new mongoose.Types.ObjectId(requestedBy);
        match.actionAt = now;
        match.reason = input.reason.trim();
        await match.save({ session });
        // Force a write even when another notice imposes the same restriction.
        batch.increment();
        await batch.save({ session });
        await AuditLog.create([{
          userId: requestedBy, pharmacyId, action: 'SAFETY_ACTION_APPLIED', entity: 'Batch', entityId: batchId,
          ipAddress: input.ipAddress,
          description: `Applied safety action ${action} on batch ${batchId} for notice ${safetyNoticeId}. Reason: ${match.reason}`
        }], { session });
        await refreshPublicAvailabilitySnapshot(pharmacyId, String(batch.medicineId), session);
        return result(true, now);
      });
    } finally {
      await session.endSession();
    }
  }
};
