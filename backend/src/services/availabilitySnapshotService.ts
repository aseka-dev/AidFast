import mongoose, { type ClientSession } from 'mongoose';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';
import { InventoryWorkflowError } from './adjustmentRules';
import { measureStock, scopeId } from './stockBalances';

export async function saveSnapshot(live: Awaited<ReturnType<typeof measureStock>>, session: ClientSession) {
  if (!session.inTransaction()) throw new InventoryWorkflowError('Availability refresh requires a transaction', 409);
  const { pharmacyId, medicineId } = live.balances;
  const snapshot = await PublicAvailabilitySnapshot.findOneAndUpdate(
    { pharmacyId, medicineId },
    { $set: live.projection, $setOnInsert: { pharmacyId, medicineId }, $inc: { sourceVersion: 1 } },
    { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: false, session }
  );
  if (!snapshot) throw new InventoryWorkflowError('Could not save availability snapshot', 500);
  return { pharmacyId, medicineId, availabilityStatus: snapshot.availabilityStatus,
    isPubliclyVisible: snapshot.isPubliclyVisible && live.enabled,
    lastUpdatedAt: snapshot.lastUpdatedAt, sourceVersion: snapshot.sourceVersion };
}

export async function refreshPublicAvailabilitySnapshot(
  pharmacyId: string, medicineId: string, session?: ClientSession
): Promise<{ pharmacyId: string; medicineId: string; availabilityStatus: string;
  isPubliclyVisible: boolean; lastUpdatedAt: Date; sourceVersion: number }> {
  pharmacyId = scopeId(pharmacyId);
  medicineId = scopeId(medicineId);
  if (!session) {
    return mongoose.connection.transaction(tx => refreshPublicAvailabilitySnapshot(pharmacyId, medicineId, tx));
  }
  if (!session.inTransaction()) throw new InventoryWorkflowError('Availability refresh requires a transaction', 409);
  return saveSnapshot(await measureStock(pharmacyId, medicineId, session), session);
}
