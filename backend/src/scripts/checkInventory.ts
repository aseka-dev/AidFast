import mongoose from 'mongoose';
import { z } from 'zod';
import { reconcileAvailability } from '../utils/reconcileAvailability';
import { reconcileLedger } from '../utils/reconcileLedger';
import { stockPostingService } from '../services/stockPostingService';
import Pharmacy from '../models/Pharmacy';

// Explicit URI and tenant only. Never auto-load a developer's .env or change indexes.
const id = z.string().regex(/^[a-f\d]{24}$/i);
const quantity = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number).pipe(z.number().int().nonnegative());
const args = z.union([
  z.tuple([id]),
  z.tuple([id, z.literal('--refresh-snapshots')]),
  z.tuple([id, z.literal('--restore-cache'), id, quantity, quantity])
]);

async function main() {
  const parsed = args.safeParse(process.argv.slice(2));
  const uri = process.env.AIDFAST_MAINTENANCE_URI;
  if (!uri || !parsed.success) {
    console.error('Set AIDFAST_MAINTENANCE_URI and pass one pharmacy ID. See the M2 inventory runbook.');
    process.exitCode = 1;
    return;
  }
  const [pharmacyId, operation] = parsed.data;
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 10000 });
  if (!await Pharmacy.exists({ _id: pharmacyId })) throw new Error('Unknown pharmacy');
  if (operation === '--restore-cache' && parsed.data.length === 5) {
    await stockPostingService.restoreCachedBalance(pharmacyId, parsed.data[2], parsed.data[3], parsed.data[4]);
  }
  const ledger = await reconcileLedger(pharmacyId);
  // An unexplained balance should never be used to advertise newly available stock.
  const availability = await reconcileAvailability(pharmacyId,
    operation === '--refresh-snapshots' && ledger.consistent);
  console.log(JSON.stringify({ ledger, availability }, null, 2));
  if (!ledger.consistent || availability.failed || availability.checked !== availability.current + availability.repaired) {
    process.exitCode = 2;
  }
}

main().catch(() => {
  console.error('Inventory check failed. Verify the pharmacy, database, replica set and reviewed balances.');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
