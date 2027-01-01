import mongoose from 'mongoose';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacySetting from '../models/PharmacySetting';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';
import { availabilityStatusFromQuantity, eligibleQuantity, colomboToday } from './eligibleStock';
import { InventoryWorkflowError } from './adjustmentRules';

// Private inventory reads only. Never send batch counts to the public portal.
export async function readStockBalances(pharmacyId: string, medicineId: string) {
  if (![pharmacyId, medicineId].every(value => /^[0-9a-f]{24}$/i.test(value))) {
    throw new InventoryWorkflowError('Invalid pharmacy or medicine ID');
  }
  const key = { pharmacyId: pharmacyId.toLowerCase(), medicineId: medicineId.toLowerCase() };
  return mongoose.connection.transaction(async session => {
    const link = await PharmacyMedicine.findOne({ ...key, status: 'ACTIVE' }).session(session).lean();
    if (!link || !await MedicineCatalog.exists({ _id: key.medicineId, status: 'ACTIVE' }).session(session)) {
      throw new InventoryWorkflowError('Medicine not found in selected pharmacy', 404);
    }
    const setting = await PharmacySetting.findOne({ pharmacyId: key.pharmacyId }).session(session).lean();
    const snapshot = await PublicAvailabilitySnapshot.findOne(key).session(session).lean();
    const lots = await Batch.find(key)
      .select('currentQuantity batchStatus safetyStatus expiryDate updatedAt -_id').session(session).lean();
    const asOf = new Date();
    let onHandQuantity = 0;
    for (const lot of lots) {
      if (!Number.isSafeInteger(lot.currentQuantity) || lot.currentQuantity < 0 ||
          !Number.isSafeInteger(onHandQuantity + lot.currentQuantity)) {
        throw new InventoryWorkflowError('Invalid batch quantity. Review inventory before continuing.', 409);
      }
      onHandQuantity += lot.currentQuantity;
    }
    const saleableQuantity = eligibleQuantity(lots.map(lot => ({ ...lot, ...key })), key.pharmacyId, key.medicineId, asOf);
    const availabilityStatus = availabilityStatusFromQuantity(
      saleableQuantity, link.minimumStockLevel ?? setting?.lowStockThreshold ?? 10
    );
    // A day boundary can change eligibility without a movement. Never present a missing
    // or outdated snapshot as a confirmed zero. The staff figures above are live.
    const lastUpdatedAt = snapshot?.lastUpdatedAt ?? null;
    const snapshotState = !snapshot || !lastUpdatedAt ? 'MISSING'
      : snapshot.availabilityStatus !== availabilityStatus ||
        snapshot.isPubliclyVisible !== link.isPubliclyVisible ||
        colomboToday(lastUpdatedAt) !== colomboToday(asOf) ||
        lots.some(lot => lot.updatedAt > lastUpdatedAt)
        ? 'STALE' : 'CURRENT';
    return { ...key, onHandQuantity, saleableQuantity, excludedQuantity: onHandQuantity - saleableQuantity,
      availabilityStatus, asOf, snapshotState, lastUpdatedAt, sourceVersion: snapshot?.sourceVersion ?? null };
  }, { readConcern: { level: 'snapshot' } });
}
