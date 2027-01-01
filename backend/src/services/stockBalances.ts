import mongoose, { type ClientSession } from 'mongoose';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacySetting from '../models/PharmacySetting';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';
import { availabilityStatusFromQuantity, isEligibleLot, colomboToday } from './eligibleStock';
import { InventoryWorkflowError } from './adjustmentRules';

export function scopeId(id: string) {
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/i.test(id)) {
    throw new InventoryWorkflowError('Invalid pharmacy or medicine ID');
  }
  return id.toLowerCase();
}

// Internal only. The public API continues to return the allowlisted status DTO.
export async function measureStock(pharmacyId: string, medicineId: string, session: ClientSession) {
  const key = { pharmacyId, medicineId };
  const link = await PharmacyMedicine.findOne(key).session(session).lean();
  const active = link?.status === 'ACTIVE' &&
    !!await MedicineCatalog.exists({ _id: medicineId, status: 'ACTIVE' }).session(session);
  const setting = await PharmacySetting.findOne({ pharmacyId }).session(session).lean();
  const lots = await Batch.find(key)
    .select('currentQuantity unitOfMeasure batchStatus safetyStatus expiryDate receiptReversedAt updatedAt -_id').session(session).lean();
  const asOf = new Date();
  let onHandQuantity = 0, saleableQuantity = 0, latestBatch = 0;
  let firstExpiry: Date | null = null;
  let dispensingUnit: string | undefined;
  for (const lot of lots) {
    if (!Number.isSafeInteger(lot.currentQuantity) || lot.currentQuantity < 0 ||
        !Number.isSafeInteger(onHandQuantity + lot.currentQuantity) ||
        (lot.receiptReversedAt && lot.currentQuantity !== 0)) {
      throw new InventoryWorkflowError('Invalid batch quantity. Review inventory before continuing.', 409);
    }
    if (lot.currentQuantity > 0) {
      const unit = lot.unitOfMeasure?.trim().toLowerCase();
      if (!unit || (dispensingUnit && dispensingUnit !== unit)) {
        throw new InventoryWorkflowError('Use the same dispensing unit for all batches of this medicine.', 409);
      }
      dispensingUnit = unit;
    }
    onHandQuantity += lot.currentQuantity;
    if (isEligibleLot({ ...lot, ...key }, asOf)) {
      saleableQuantity += lot.currentQuantity;
      if (!firstExpiry || lot.expiryDate < firstExpiry) firstExpiry = lot.expiryDate;
    }
    latestBatch = Math.max(latestBatch, lot.updatedAt?.getTime() ?? 0);
  }
  // A positive snapshot must stop being served when its first contributing lot
  // crosses midnight after the printed date, even when the nightly job is late.
  const recheckAt = firstExpiry
    ? new Date(firstExpiry.toISOString().slice(0, 10) + 'T00:00:00+05:30') : null;
  if (recheckAt) recheckAt.setUTCDate(recheckAt.getUTCDate() + 1);
  const availabilityStatus = availabilityStatusFromQuantity(
    saleableQuantity, link?.minimumStockLevel ?? setting?.lowStockThreshold ?? 10
  );
  // Visibility here is the product opt-in. Public reads also check the current pharmacy policy.
  const projection = { availabilityStatus, recheckAt, isPubliclyVisible: Boolean(active && link?.isPubliclyVisible), lastUpdatedAt: asOf };
  return { active, projection, latestBatch, enabled: setting?.publicAvailabilityEnabled !== false,
    balances: { ...key, onHandQuantity, saleableQuantity, excludedQuantity: onHandQuantity - saleableQuantity,
      availabilityStatus, asOf } };
}

export async function inspectSnapshot(pharmacyId: string, medicineId: string, session: ClientSession) {
  const live = await measureStock(pharmacyId, medicineId, session);
  const saved = await PublicAvailabilitySnapshot.findOne({ pharmacyId, medicineId }).session(session).lean();
  const stamp = saved?.lastUpdatedAt;
  const reasons: string[] = [];
  if (!saved) reasons.push('MISSING');
  else {
    if (!stamp || !Number.isFinite(stamp.getTime()) || stamp > live.balances.asOf ||
        colomboToday(stamp) !== colomboToday(live.balances.asOf)) reasons.push('DATE');
    if (stamp && stamp.getTime() < live.latestBatch) reasons.push('BATCH_CHANGED');
    if (saved.recheckAt?.getTime() !== live.projection.recheckAt?.getTime()) reasons.push('EXPIRY_BOUNDARY');
    if (saved.availabilityStatus !== live.projection.availabilityStatus) reasons.push('STATUS');
    if (saved.isPubliclyVisible !== live.projection.isPubliclyVisible) reasons.push('VISIBILITY');
  }
  const snapshotState = !saved ? 'MISSING' : reasons.length ? 'STALE' : 'CURRENT';
  return { live, reasons, snapshotState, lastUpdatedAt: stamp ?? null, sourceVersion: saved?.sourceVersion ?? null };
}

export async function readStockBalances(pharmacyId: string, medicineId: string) {
  return mongoose.connection.transaction(async session => {
    const { live, snapshotState, lastUpdatedAt, sourceVersion } =
      await inspectSnapshot(scopeId(pharmacyId), scopeId(medicineId), session);
    if (!live.active) throw new InventoryWorkflowError('Medicine not found in selected pharmacy', 404);
    return { ...live.balances, snapshotState, lastUpdatedAt, sourceVersion };
  }, { readConcern: { level: 'snapshot' } });
}
