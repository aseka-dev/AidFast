import mongoose from 'mongoose';
import PharmacyMedicine from '../models/PharmacyMedicine';
import Snapshot from '../models/PublicAvailabilitySnapshot';
import { inspectSnapshot, scopeId } from '../services/stockBalances';
import { saveSnapshot } from '../services/availabilitySnapshotService';

// A one-shot job for a single pharmacy. Run after local midnight and after imports.
// Each medicine is re-read in its own transaction, including after a concurrent write.
export async function reconcileAvailability(pharmacy: string, apply = false) {
  const pharmacyId = scopeId(pharmacy);
  const match = { pharmacyId: new mongoose.Types.ObjectId(pharmacyId) };
  const report = { pharmacyId, apply, checked: 0, current: 0, repaired: 0, failed: 0,
    changes: [] as Array<{ medicineId: string; reasons: string[]; before: number | null; after: number | null }> };
  // Include snapshots whose catalog link was removed, so stale opt-ins are revoked.
  const cursor = PharmacyMedicine.aggregate<{ _id: mongoose.Types.ObjectId }>([
    { $match: match }, { $project: { medicineId: 1 } },
    { $unionWith: { coll: Snapshot.collection.name, pipeline: [{ $match: match }, { $project: { medicineId: 1 } }] } },
    { $group: { _id: '$medicineId' } }, { $sort: { _id: 1 } }
  ]).allowDiskUse(true).cursor({ batchSize: 100 });
  for await (const row of cursor) {
    const medicineId = String(row._id);
    report.checked++;
    try {
      const change = await mongoose.connection.transaction(async session => {
        const { live, reasons, sourceVersion } = await inspectSnapshot(pharmacyId, scopeId(medicineId), session);
        if (!reasons.length) return null;
        const after = apply ? (await saveSnapshot(live, session)).sourceVersion : sourceVersion;
        return { medicineId, reasons, before: sourceVersion, after };
      }, { readConcern: { level: 'snapshot' } });
      if (!change) report.current++;
      else {
        report.changes.push(change);
        if (apply) report.repaired++;
      }
    } catch {
      report.failed++;
      report.changes.push({ medicineId, reasons: ['CHECK_FAILED'], before: null, after: null });
    }
  }
  return report;
}
