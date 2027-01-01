import mongoose from 'mongoose';
import Batch from '../models/Batch';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';
import { createPublicAvailabilityProjection, type EligibleStockLot } from './eligibleStock';
import { InventoryWorkflowError } from './adjustmentRules';

/** Derive public status only; do not persist or return inventory counts. */
export async function refreshPublicAvailabilitySnapshot(
  pharmacyId: string,
  medicineId: string,
  session?: mongoose.ClientSession
): Promise<{
  pharmacyId: string;
  medicineId: string;
  availabilityStatus: string;
  isPubliclyVisible: boolean;
  lastUpdatedAt: Date;
  sourceVersion: number;
}> {
  if (!mongoose.isValidObjectId(pharmacyId) || !mongoose.isValidObjectId(medicineId)) {
    throw new InventoryWorkflowError('Invalid pharmacy or medicine ID');
  }
  if (!session) {
    // A manual refresh must retry against fresh balances if a sale commits concurrently.
    return mongoose.connection.transaction(tx => refreshPublicAvailabilitySnapshot(pharmacyId, medicineId, tx));
  }
  if (!session.inTransaction()) throw new InventoryWorkflowError('Availability refresh requires a transaction', 409);
  pharmacyId = new mongoose.Types.ObjectId(pharmacyId).toHexString();
  medicineId = new mongoose.Types.ObjectId(medicineId).toHexString();
  const key = { pharmacyId, medicineId };
  // A MongoDB transaction session can run only one operation at a time.
  const link = await PharmacyMedicine.findOne(key).session(session).lean();
  const settings = await PharmacySetting.findOne({ pharmacyId }).session(session).lean();
  const medicine = await MedicineCatalog.exists({ _id: medicineId, status: 'ACTIVE' }).session(session);
  const batches = await Batch.find({ ...key, currentQuantity: { $gt: 0 }, batchStatus: 'ACTIVE' })
    .select('pharmacyId medicineId currentQuantity batchStatus safetyStatus expiryDate -_id')
    .session(session).lean();
  const now = new Date();
  // Store the product opt-in. The public API checks the live pharmacy switch separately,
  // so either direction of a settings change takes effect without a new stock movement.
  const visible = Boolean(link?.status === 'ACTIVE' && link.isPubliclyVisible && medicine);
  const threshold = link?.minimumStockLevel ?? settings?.lowStockThreshold ?? 10;
  const lots: EligibleStockLot[] = batches.map(batch => ({
    pharmacyId: String(batch.pharmacyId),
    medicineId: String(batch.medicineId),
    currentQuantity: batch.currentQuantity,
    batchStatus: batch.batchStatus,
    safetyStatus: batch.safetyStatus,
    expiryDate: batch.expiryDate
  }));
  const projection = createPublicAvailabilityProjection(
    lots, pharmacyId, medicineId, threshold, visible, now
  );
  const snapshot = await PublicAvailabilitySnapshot.findOneAndUpdate(
    { pharmacyId, medicineId },
    {
      $set: projection,
      $setOnInsert: { pharmacyId, medicineId },
      $inc: { sourceVersion: 1 }
    },
    { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: false, session }
  );
  if (!snapshot) throw new InventoryWorkflowError('Could not save availability snapshot', 500);
  return {
    pharmacyId,
    medicineId,
    availabilityStatus: snapshot.availabilityStatus,
    isPubliclyVisible: snapshot.isPubliclyVisible && settings?.publicAvailabilityEnabled !== false,
    lastUpdatedAt: snapshot.lastUpdatedAt,
    sourceVersion: snapshot.sourceVersion
  };
}
