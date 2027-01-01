import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import Pharmacy from '../models/Pharmacy';
import PharmacySetting from '../models/PharmacySetting';
import Supplier from '../models/Supplier';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacyMedicine from '../models/PharmacyMedicine';
import GRN from '../models/Grn';
import GRNItem from '../models/GrnItem';
import Batch from '../models/Batch';
import StockMovement from '../models/StockMovement';
import Sale from '../models/Sale';
import SaleItem from '../models/SaleItem';
import SaleItemAllocation from '../models/SaleItemAllocation';
import Return from '../models/Return';
import ReturnItem from '../models/ReturnItem';
import StockAdjustment from '../models/StockAdjustment';
import DamagedStock from '../models/DamagedStock';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';
import AuditLog from '../models/AuditLog';

export const inventoryModels = { Pharmacy, PharmacySetting, Supplier, MedicineCatalog, PharmacyMedicine, GRN,
  GRNItem, Batch, StockMovement, Sale, SaleItem, SaleItemAllocation, Return, ReturnItem, StockAdjustment,
  DamagedStock, PublicAvailabilitySnapshot, AuditLog };

// Indexes are database-wide. Never create, drop or rebuild them from a maintenance inspection.
export async function checkInventoryIndexes(db = mongoose.connection.db!) {
  const issues: { collection: string; code: string; fields?: string[] }[] = [];
  let checked = 0;
  for (const model of Object.values(inventoryModels)) {
    const collection = model.collection.name;
    const actual = await db.collection(collection).indexes().catch((error: unknown) => {
      if (error instanceof mongoose.mongo.MongoServerError && error.code === 26) return null;
      throw error;
    });
    if (!actual) {
      issues.push({ collection, code: 'MISSING_COLLECTION' });
      continue;
    }
    for (const [fields, options] of model.schema.indexes()) {
      checked++;
      const sameKey = actual.filter(i => isDeepStrictEqual(Object.entries(i.key), Object.entries(fields)));
      if (!sameKey.some(i => !i.hidden && Boolean(i.unique) === Boolean(options?.unique) &&
        Boolean(i.sparse) === Boolean(options?.sparse) &&
        isDeepStrictEqual(i.partialFilterExpression, options?.partialFilterExpression) &&
        isDeepStrictEqual(i.collation, options?.collation) && i.expireAfterSeconds === options?.expireAfterSeconds)) {
        issues.push({ collection, code: sameKey.length ? 'INDEX_OPTIONS' : 'MISSING_INDEX', fields: Object.keys(fields) });
      }
    }
  }
  return { checked, issues, consistent: issues.length === 0 };
}
