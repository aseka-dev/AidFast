import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import Grn from '../models/Grn';
import GrnItem from '../models/GrnItem';
import SaleItemAllocation from '../models/SaleItemAllocation';
import StockMovement from '../models/StockMovement';
import { stockPostingService } from './stockPostingService';
import { StockPostingError } from './stockPostingRules';

type Reversal = {
  pharmacyId: string;
  grnId: string;
  userId: string;
  reason: string;
  ipAddress?: string;
};

// Full reversal only. Recover quantities and original references from the ledger,
// never from a browser payload or a subsequently replenished balance.
export async function reverseGrnStock({ pharmacyId, grnId, userId, reason, ipAddress }: Reversal) {
  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500) {
    throw new StockPostingError('A reversal reason of 5 to 500 characters is required');
  }
  reason = reason.trim();
  return mongoose.connection.transaction(async session => {
    const grn = await Grn.findOne({ _id: grnId, pharmacyId }).session(session);
    if (!grn) throw new StockPostingError('GRN not found in selected pharmacy', 404);
    if (grn.status !== 'CONFIRMED' || !grn.inventoryPosted || !grn.confirmedBy) {
      throw new StockPostingError('Only a posted confirmed GRN can be reversed once', 409);
    }
    const items = await GrnItem.find({ pharmacyId, grnId })
      .sort({ createdAt: 1, _id: 1 }).session(session);
    if (!items.some(item => item.acceptedQuantity > 0)) {
      throw new StockPostingError('No posted GRN lines to reverse', 409);
    }
    const reversedAt = new Date();
    const actor = new mongoose.Types.ObjectId(userId);
    grn.status = 'REVERSED';
    grn.reversedAt = reversedAt;
    grn.reversedBy = actor;
    grn.reversalReason = reason;
    grn.verificationHistory.push({ action: 'REVERSED', comment: reason, userId: actor, at: reversedAt });
    // REVERSED is terminal. The original posting remains in the immutable ledger.
    grn.inventoryPosted = false;
    await grn.save({ session });

    let count = 0;
    for (const item of items) {
      if (item.acceptedQuantity === 0 && !item.batchId) continue;
      if (!item.batchId || item.pendingSupplierReturnQuantity || item.returnedSupplierQuantity) {
        throw new StockPostingError('Missing batch or existing distributor return', 409);
      }
      // Serialize with a distributor return that attempts to reserve this same GRN line.
      const line = await GrnItem.updateOne({ _id: item._id, pharmacyId, grnId }, { $inc: { __v: 1 } }, { session });
      if (line.modifiedCount !== 1) throw new StockPostingError('GRN line changed during reversal', 409);
      const key = { pharmacyId, batchId: item.batchId };
      const batch = await Batch.findOne({
        _id: item.batchId, pharmacyId, medicineId: item.medicineId,
        supplierId: grn.supplierId, grnItemId: item._id
      }).session(session);
      const entries = await StockMovement.find(key).limit(2).session(session);
      const receipt = entries[0];
      if (!batch || batch.initialQuantity !== item.acceptedQuantity || batch.currentQuantity !== item.acceptedQuantity ||
          entries.length !== 1 || receipt.movementType !== 'GRN_RECEIPT' || receipt.referenceType !== 'GRN_ITEM' ||
          !receipt.referenceId.equals(item._id) || !receipt.medicineId.equals(item.medicineId) ||
          receipt.quantityBefore !== 0 || receipt.quantityDelta !== item.acceptedQuantity ||
          receipt.quantityAfter !== item.acceptedQuantity || await SaleItemAllocation.exists(key).session(session)) {
        throw new StockPostingError('Reversal requires an intact receipt with no consumption or later movements', 409);
      }
      const result = await stockPostingService.post({
        pharmacyId, batchId: String(item.batchId), medicineId: String(item.medicineId), performedById: userId,
        movementType: 'REVERSAL', quantityDelta: -receipt.quantityDelta, referenceType: 'STOCK_MOVEMENT',
        referenceId: String(receipt._id), idempotencyKey: 'grn-reversal:' + receipt._id, reason
      }, session);
      if (!result.applied || result.quantityAfter !== 0) throw new StockPostingError('Reversal conflict', 409);
      count++;
    }
    await AuditLog.create([{
      userId, pharmacyId, action: 'GRN_REVERSED', entity: 'GRN', entityId: grnId, ipAddress,
      description: `Reversed ${grn.grnNumber} with ${count} compensating movements. ${reason}`
    }], { session });
    return grn.toObject();
  });
}
