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
  const linkQuery = PharmacyMedicine.findOne({ pharmacyId, medicineId });
  const settingQuery = PharmacySetting.findOne({ pharmacyId });
  const medicineQuery = MedicineCatalog.findOne({ _id: medicineId, status: 'ACTIVE' });
  const batchQuery = Batch.find({ pharmacyId, medicineId });
  if (session) {
    linkQuery.session(session);
    settingQuery.session(session);
    medicineQuery.session(session);
    batchQuery.session(session);
  }
  const [link, settings, medicine, batches] = await Promise.all([
    linkQuery.lean(), settingQuery.lean(), medicineQuery.select('_id').lean(), batchQuery.lean()
  ]);
  const now = new Date();
  const visible = Boolean(link && link.status === 'ACTIVE' && link.isPubliclyVisible &&
    medicine && (settings?.publicAvailabilityEnabled ?? true));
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
    { new: true, upsert: true, runValidators: true, ...(session ? { session } : {}) }
  );
  if (!snapshot) throw new InventoryWorkflowError('Could not save availability snapshot', 500);
  return {
    pharmacyId,
    medicineId,
    availabilityStatus: snapshot.availabilityStatus,
    isPubliclyVisible: snapshot.isPubliclyVisible,
    lastUpdatedAt: snapshot.lastUpdatedAt,
    sourceVersion: snapshot.sourceVersion
  };
}
