import mongoose from 'mongoose';
import Batch from '../models/Batch';
import DamagedStock from '../models/DamagedStock';
import AuditLog from '../models/AuditLog';
import { inspectLedger } from '../utils/reconcileLedger';
import { scopeId } from './stockBalances';
import StockMovement from '../models/StockMovement';
import StockAdjustment from '../models/StockAdjustment';
import GrnItem from '../models/GrnItem';
import Grn from '../models/Grn';
import type { StockPostingCommand, StockPostingResult, IStockPostingService } from '../contracts/stockPosting';
import { isEligibleLot, colomboToday } from './eligibleStock';
import { calculateNewQuantity, samePosting, StockPostingError, validateStockPostingCommand } from './stockPostingRules';
import { refreshPublicAvailabilitySnapshot } from './availabilitySnapshotService';

const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

const str = (value: unknown): string => String(value);

/** Internal service only.*/
export class CentralStockPostingService implements IStockPostingService {
  // Maintenance only. A verified cache rebuild never represents a physical count change.
  // The operator must name the pharmacy, batch and exact previously reviewed balances.
  async restoreCachedBalance(pharmacy: string, batch: string, stored: number, ledger: number) {
    const pharmacyId = scopeId(pharmacy), batchId = scopeId(batch);
    return mongoose.connection.transaction(async session => {
      const report = await inspectLedger(pharmacyId, session);
      const row = report.batches.find(b => b.batchId === batchId);
      if (!row || row.stored !== stored || row.ledger !== ledger || stored === ledger ||
          ![stored, ledger].every(n => Number.isSafeInteger(n) && n >= 0) ||
          report.issues.some(issue => issue.code !== 'BALANCE_MISMATCH')) {
        throw new StockPostingError('Review the ledger and sources again before correcting a cache', 409);
      }
      const current = await Batch.findOne({ _id: batchId, pharmacyId, currentQuantity: stored }).session(session);
      if (!current) throw new StockPostingError('Batch changed during reconciliation', 409);
      // Preserve every safety hold. A cache rebuild never authorizes release or restocking.
      const batchStatus = ledger === 0 && current.batchStatus === 'ACTIVE' ? 'DEPLETED' : current.batchStatus;
      const result = await Batch.updateOne({ _id: batchId, pharmacyId, currentQuantity: stored },
        { $set: { currentQuantity: ledger, batchStatus } }, { session, runValidators: true });
      if (result.modifiedCount !== 1) throw new StockPostingError('Batch changed during reconciliation', 409);
      await refreshPublicAvailabilitySnapshot(pharmacyId, row.medicineId, session);
      await AuditLog.create([{ pharmacyId, entity: 'Batch', entityId: batchId, action: 'STOCK_CACHE_REBUILT',
        description: 'Inventory reconciliation restored the cached balance from ' + stored + ' to ' + ledger
          + ' using ' + row.count + ' verified movements.' }], { session });
      return { pharmacyId, batchId, stored, ledger };
    }, { readConcern: { level: 'snapshot' } });
  }

  // M4 supplies a saved inventory damage record. No caller-supplied quantity or second deduction.
  async postInventoryDamage(pharmacy: string, damage: string, session?: mongoose.ClientSession): Promise<StockPostingResult> {
    const pharmacyId = scopeId(pharmacy), damageId = scopeId(damage);
    if (!session) return mongoose.connection.transaction<StockPostingResult>(
      tx => this.postInventoryDamage(pharmacyId, damageId, tx));
    const source = await DamagedStock.findOne({ _id: damageId, pharmacyId, source: 'inventory' }).session(session);
    if (!source) throw new StockPostingError('Inventory damage record not found', 404);
    return this.post({
      pharmacyId, medicineId: str(source.medicineId), batchId: str(source.batchId),
      quantityDelta: -source.quantity, movementType: source.reason === 'expired' ? 'EXPIRY' : 'DAMAGE',
      performedById: str(source.recordedBy), reason: source.description?.trim() || source.reason,
      referenceType: 'DAMAGED_STOCK', referenceId: damageId, idempotencyKey: 'damage:' + damageId
    }, session);
  }

  async postStockIn(command: Omit<StockPostingCommand, 'quantityDelta'> & { quantity: number }): Promise<StockPostingResult> {
    const { quantity, ...other } = command;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new StockPostingError('Stock-in quantity must be positive');
    return this.post({ ...other, quantityDelta: quantity });
  }

  async postStockOut(command: Omit<StockPostingCommand, 'quantityDelta'> & { quantity: number }): Promise<StockPostingResult> {
    const { quantity, ...other } = command;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new StockPostingError('Stock-out quantity must be positive');
    return this.post({ ...other, quantityDelta: -quantity });
  }

  async post(command: StockPostingCommand, transactionSession?: mongoose.ClientSession): Promise<StockPostingResult> {
    validateStockPostingCommand(command);
    if (transactionSession && !transactionSession.inTransaction()) {
      throw new StockPostingError('Caller must start a transaction before posting stock', 409);
    }
    const lookup = { pharmacyId: command.pharmacyId, idempotencyKey: command.idempotencyKey.trim() };

    const session = transactionSession ?? await mongoose.startSession();
    const ownsSession = !transactionSession;

    const replay = async (existing: any): Promise<StockPostingResult> => {
      if (!samePosting(command, {
        pharmacyId: str(existing.pharmacyId), medicineId: str(existing.medicineId),
        batchId: str(existing.batchId), movementType: existing.movementType,
        quantityDelta: existing.quantityDelta, referenceType: existing.referenceType,
        referenceId: str(existing.referenceId), performedById: str(existing.performedBy)
      })) throw new StockPostingError('Idempotency key reused for a different operation', 409);
      const batch = await Batch.findOne({ _id: command.batchId, pharmacyId: command.pharmacyId, medicineId: command.medicineId }).session(session);
      if (!batch) throw new StockPostingError('Original batch not found', 404);
      return {
        movementId: str(existing._id), batchId: command.batchId,
        quantityBefore: existing.quantityBefore, quantityAfter: existing.quantityAfter,
        applied: false, batchStatus: batch.batchStatus
      };
    };

    try {
      try {
        const execute = async (): Promise<StockPostingResult> => {
          const previous = await StockMovement.findOne(lookup).session(session);
          if (previous) return replay(previous);

          const batch = await Batch.findOne({
            _id: command.batchId, pharmacyId: command.pharmacyId, medicineId: command.medicineId
          }).session(session);
          if (!batch) throw new StockPostingError('Batch not found in selected pharmacy', 404);

          if (batch.receiptReversedAt) throw new StockPostingError('This receipt was reversed', 409);
          if (command.movementType === 'REVERSAL') {
            if (ownsSession || command.referenceType !== 'STOCK_MOVEMENT' ||
                command.idempotencyKey !== 'grn-reversal:' + command.referenceId ||
                command.quantityDelta !== -batch.currentQuantity || !command.reason?.trim()) {
              throw new StockPostingError('A linked full reversal transaction is required', 409);
            }
            const receipt = await StockMovement.exists({
              _id: command.referenceId, pharmacyId: batch.pharmacyId, medicineId: batch.medicineId,
              batchId: batch._id, movementType: 'GRN_RECEIPT', quantityDelta: -command.quantityDelta,
              referenceType: 'GRN_ITEM', referenceId: batch.grnItemId
            }).session(session);
            const item = await GrnItem.findOne({ _id: batch.grnItemId, pharmacyId: batch.pharmacyId,
              batchId: batch._id }).session(session);
            if (!receipt || !item || !await Grn.exists({ _id: item.grnId, pharmacyId: batch.pharmacyId,
              status: 'REVERSED', reversedBy: command.performedById }).session(session)) {
              throw new StockPostingError('Reversal does not match its original receipt', 409);
            }
          }
          const before = batch.currentQuantity;
          const after = calculateNewQuantity(before, command.quantityDelta);

          // A sale may use only active, safe, unexpired stock. Blocked stock can still be removed physically for disposal/return under another movement type.
          if (command.movementType === 'SALE' && !isEligibleLot({
            pharmacyId: command.pharmacyId,
            medicineId: command.medicineId,
            currentQuantity: before,
            batchStatus: batch.batchStatus,
            safetyStatus: batch.safetyStatus,
            expiryDate: batch.expiryDate
          }, new Date())) {
            throw new StockPostingError('Batch is not eligible for sale', 409);
          }

          if (command.movementType === 'GRN_RECEIPT') {
            // Requires an existing zero-balance batch shell, linked to a verified GRN item.
            const item = await GrnItem.findOne({
              _id: command.referenceId,
              pharmacyId: command.pharmacyId,
              medicineId: command.medicineId,
              batchId: command.batchId
            }).session(session);
            if (!item || str(batch.grnItemId) !== str(item._id) || item.acceptedQuantity !== command.quantityDelta) {
              throw new StockPostingError('GRN item is missing, mismatched, or quantity is incorrect', 409);
            }
            const grn = await Grn.findOne({ _id: item.grnId, pharmacyId: command.pharmacyId }).session(session);
            // M3 claims CONFIRMED before posting and sets inventoryPosted after the last line.
            if (!grn || grn.status !== 'CONFIRMED' || !grn.verifiedBy || !grn.createdBy ||
                !grn.confirmedAt || !grn.confirmedBy || str(grn.confirmedBy) !== str(grn.verifiedBy) ||
                str(grn.verifiedBy) === str(grn.createdBy) || str(grn.verifiedBy) !== command.performedById) {
              throw new StockPostingError('GRN must be confirmed by an independent verifier before stock posting', 409);
            }
            // A sale can restore a zero balance. It must never reopen the original receipt.
            if (grn.inventoryPosted || before !== 0 || batch.initialQuantity !== 0) {
              throw new StockPostingError('GRN item stock already received or batch is not empty', 409);
            }
          }

          if (command.movementType === 'ADJUSTMENT') {
            const adjustment = await StockAdjustment.findOne({
              _id: command.referenceId,
              pharmacyId: command.pharmacyId,
              batchId: command.batchId,
              approvalStatus: 'APPROVED',
              postedMovementId: { $exists: false },
              quantityDelta: command.quantityDelta
            }).session(session);
            if (!adjustment || !adjustment.submittedAt || !adjustment.approvedAt || !adjustment.approvedBy ||
                !adjustment.createdBy || str(adjustment.approvedBy) === str(adjustment.createdBy) ||
                adjustment.rejectedAt || adjustment.rejectedBy ||
                command.idempotencyKey !== 'stockadj:' + adjustment._id || command.reason !== adjustment.reason) {
              throw new StockPostingError('An independently approved matching stock adjustment is required', 409);
            }
          }

          if (command.movementType === 'DAMAGE' || command.movementType === 'EXPIRY') {
            const damage = await DamagedStock.findOne({
              _id: command.referenceId, pharmacyId: command.pharmacyId, batchId: command.batchId,
              medicineId: command.medicineId, source: 'inventory', quantity: -command.quantityDelta,
              recordedBy: command.performedById
            }).session(session);
            if (!damage || (damage.reason === 'expired') !== (command.movementType === 'EXPIRY') ||
                command.referenceType !== 'DAMAGED_STOCK' || command.idempotencyKey !== 'damage:' + damage._id) {
              throw new StockPostingError('A matching inventory damage record is required', 409);
            }
          }

          if (command.movementType === 'CUSTOMER_RETURN' && batch.batchStatus !== 'QUARANTINED') {
            throw new StockPostingError('Customer return must be credited into a quarantined batch', 409);
          }

          let nextStatus = batch.batchStatus;
          if (after === 0 && batch.batchStatus === 'ACTIVE') nextStatus = 'DEPLETED';
          if (
            after > 0 &&
            batch.batchStatus === 'DEPLETED' &&
            command.quantityDelta > 0 &&
            ['CLEAR', 'RESOLVED'].includes(batch.safetyStatus) &&
            batch.expiryDate.toISOString().slice(0, 10) >= colomboToday(new Date())
          ) {
            nextStatus = 'ACTIVE';
          }

          const updated = await Batch.findOneAndUpdate(
            { _id: batch._id, pharmacyId: command.pharmacyId, medicineId: command.medicineId, currentQuantity: before },
            { $inc: { currentQuantity: command.quantityDelta, ...(command.movementType === 'GRN_RECEIPT' ? { initialQuantity: command.quantityDelta } : {}) }, $set: {
              batchStatus: nextStatus, ...(command.movementType === 'REVERSAL' ? { receiptReversedAt: new Date() } : {})
            } },
            { returnDocument: 'after', runValidators: true, session }
          );
          if (!updated) throw new StockPostingError('Concurrent stock update; retry operation', 409);

          const [movement] = await StockMovement.create([{
            pharmacyId: command.pharmacyId, medicineId: command.medicineId,
            batchId: command.batchId, performedBy: command.performedById,
            movementType: command.movementType, quantityDelta: command.quantityDelta,
            quantityBefore: before, quantityAfter: after,
            reason: command.reason?.trim() || command.movementType,
            referenceType: command.referenceType, referenceId: command.referenceId,
            idempotencyKey: command.idempotencyKey
          }], { session });

          if (command.movementType === 'ADJUSTMENT') {
            const adjustmentUpdate = await StockAdjustment.updateOne(
              { _id: command.referenceId, pharmacyId: command.pharmacyId, batchId: batch._id,
                approvalStatus: 'APPROVED', quantityDelta: command.quantityDelta, postedMovementId: { $exists: false } },
              { $set: { postedMovementId: movement._id, postedAt: new Date() } }, { session }
            );
            if (adjustmentUpdate.modifiedCount !== 1) throw new StockPostingError('Adjustment was already posted', 409);
          }

          // A failure here must also abort the batch, ledger and enclosing GRN or sale.
          await refreshPublicAvailabilitySnapshot(
            command.pharmacyId,
            command.medicineId,
            session
          );

          return {
            movementId: str(movement._id), batchId: command.batchId,
            quantityBefore: before, quantityAfter: after, applied: true,
            batchStatus: updated.batchStatus
          };
        };
        return ownsSession ? await session.withTransaction(execute) : await execute();
      } catch (error) {
        if (ownsSession && isDuplicateKey(error)) {
          const existing = await StockMovement.findOne(lookup).session(session);
          if (existing) return await replay(existing);
        }
        throw error;
      }
    } finally {
      if (ownsSession) await session.endSession();
    }
  }
}

export const stockPostingService = new CentralStockPostingService();
