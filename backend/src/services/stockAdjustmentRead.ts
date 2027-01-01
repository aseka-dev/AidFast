import { z } from 'zod';
import Batch from '../models/Batch';
import StockAdjustment from '../models/StockAdjustment';
import StockMovement from '../models/StockMovement';

export const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const positive = z.string().regex(/^[1-9]\d*$/).transform(Number);
export const adjustmentFilters = z.object({
  page: positive.pipe(z.number().max(100000)).default(1),
  limit: positive.pipe(z.number().max(100)).default(100),
  status: z.enum(['DRAFT', 'PENDING', 'APPROVED', 'POSTED', 'REJECTED']).optional(),
  batchId: objectId.optional()
}).strict();

export async function listStockAdjustments(pharmacyId: string,
  { page, limit, status, batchId }: z.infer<typeof adjustmentFilters>, id?: string) {
  const where = {
    pharmacyId, ...(id && { _id: id }), ...(batchId && { batchId }),
    ...(status && { approvalStatus: status === 'POSTED' ? 'APPROVED' : status }),
    ...((status === 'POSTED' || status === 'APPROVED') && { postedMovementId: { $exists: status === 'POSTED' } })
  };
  const [records, total] = await Promise.all([
    StockAdjustment.find(where).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    StockAdjustment.countDocuments(where)
  ]);
  // Keep the raw IDs for existing clients. Resolve only records belonging to this pharmacy.
  const [batches, movements] = await Promise.all([
    Batch.find({ pharmacyId, _id: { $in: records.map(row => row.batchId) } })
      .select('batchNumber currentQuantity unitOfMeasure batchStatus safetyStatus medicineId receiptReversedAt')
      .populate<{ medicineId: { _id: unknown; medicineName: string } | null }>('medicineId', 'medicineName').lean(),
    StockMovement.find({ pharmacyId, movementType: 'ADJUSTMENT', referenceType: 'STOCK_ADJUSTMENT',
      _id: { $in: records.flatMap(row => row.postedMovementId ? [row.postedMovementId] : []) } })
      .select('referenceId batchId medicineId quantityDelta quantityBefore quantityAfter occurredAt performedBy').lean()
  ]);
  const byBatch = new Map(batches.map(batch => [String(batch._id), batch]));
  const byId = new Map(movements.map(m => [String(m._id), m]));
  const data = records.map(row => {
    const batch = byBatch.get(String(row.batchId));
    const movement = byId.get(String(row.postedMovementId));
    const posting = movement && String(movement.referenceId) === String(row._id) &&
      String(movement.batchId) === String(row.batchId) && movement.quantityDelta === row.quantityDelta &&
      String(movement.medicineId) === String(batch?.medicineId?._id) ? movement : null;
    return { ...row, batch: batch ?? null, posting, status: row.postedMovementId ? 'POSTED' : row.approvalStatus };
  });
  return { data, pagination: { page, limit, total } };
}
