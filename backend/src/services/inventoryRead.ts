import { Types, type PipelineStage } from 'mongoose';
import { z } from 'zod';
import Batch from '../models/Batch';
import PharmacySetting from '../models/PharmacySetting';
import StockMovement from '../models/StockMovement';
import { colomboToday } from './eligibleStock';

const search = z.string().trim().max(120).optional();
const pageNumber = z.string().regex(/^[1-9]\d*$/).transform(Number);
export const inventoryQuery = z.object({
  page: pageNumber.pipe(z.number().max(100000)).default(1),
  limit: pageNumber.pipe(z.number().max(50)).default(10),
  medicineId: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
  q: search, batchNumber: search, distributor: search, category: search,
  batchStatus: z.enum(['ACTIVE', 'BLOCKED', 'QUARANTINED', 'EXPIRED', 'DEPLETED']).optional(),
  safetyStatus: z.enum(['CLEAR', 'UNDER_REVIEW', 'MATCHED', 'RESOLVED']).optional(),
  stock: z.enum(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK']).optional(),
  expiry: z.enum(['EXPIRED', 'CRITICAL', 'WARNING', 'ALERT', 'LATER']).optional()
}).strict();

type Filters = z.infer<typeof inventoryQuery>;
type Facet = { data: Record<string, unknown>[]; count: { total: number }[] };
const literal = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

// Stored expiry is a printed calendar date. Clamp month ends, e.g. Aug 31 -> Feb 28.
export function expiryBounds(asOf: Date) {
  const today = new Date(colomboToday(asOf) + 'T00:00:00Z');
  const plusMonths = (months: number) => {
    const year = today.getUTCFullYear();
    const month = today.getUTCMonth() + months;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(last, today.getUTCDate())));
  };
  return { today, six: plusMonths(6), nine: plusMonths(9), twelve: plusMonths(12) };
}

// Keep each lookup scoped, even if a damaged foreign key references another pharmacy.
// The shared product is reached only through a receipt lot from the selected pharmacy.
function joinedRows(pharmacyId: Types.ObjectId, filters: Filters, threshold: number,
  asOf: Date, id?: Types.ObjectId) {
  const match: Record<string, unknown> = { pharmacyId };
  if (id) match._id = id;
  if (filters.medicineId) match.medicineId = new Types.ObjectId(filters.medicineId);
  if (filters.batchNumber) match.batchNumber = literal(filters.batchNumber);
  if (filters.batchStatus) match.batchStatus = filters.batchStatus;
  if (filters.safetyStatus) match.safetyStatus = filters.safetyStatus;
  const { today, six, nine, twelve } = expiryBounds(asOf);
  // Expiry windows use an indexed date range, including the entire printed day.
  const end = (d: Date) => new Date(d.getTime() + 86_400_000);
  if (filters.expiry) match.expiryDate = {
    EXPIRED: { $lt: today }, CRITICAL: { $gte: today, $lt: end(six) },
    WARNING: { $gte: end(six), $lt: end(nine) }, ALERT: { $gte: end(nine), $lt: end(twelve) },
    LATER: { $gte: end(twelve) }
  }[filters.expiry];
  const conditions: Record<string, unknown> = {};
  if (filters.q) {
    const term = literal(filters.q);
    conditions.$or = ['batchNumber', 'medicineId.medicineName', 'medicineId.genericName',
      'medicineId.brandTradeName', 'medicineId.medicineCode'].map(field => ({ [field]: term }));
  }
  if (filters.category) conditions['medicineId.category'] = filters.category;
  if (filters.distributor) conditions['supplierId.supplierName'] = literal(filters.distributor);
  if (filters.stock) conditions.stockStatus = filters.stock;

  const receipts: PipelineStage[] = [
    { $match: match },
    { $sort: { expiryDate: 1, _id: 1 } },
    { $lookup: {
      from: 'grnItems', localField: 'grnItemId', foreignField: '_id', as: 'line',
      let: { product: '$medicineId', lot: '$_id' },
      pipeline: [
        { $match: { pharmacyId, acceptedQuantity: { $gt: 0 }, $expr: { $and: [
          { $eq: ['$medicineId', '$$product'] }, { $eq: ['$batchId', '$$lot'] }
        ] } } },
        { $project: { grnId: 1, batchNumber: 1, acceptedQuantity: 1 } }
      ]
    } },
    { $unwind: '$line' },
    { $lookup: {
      from: 'grns', localField: 'line.grnId', foreignField: '_id', as: 'source',
      let: { supplier: '$supplierId', remaining: '$currentQuantity' },
      pipeline: [
        { $match: { pharmacyId, $or: [
          { status: 'CONFIRMED', inventoryPosted: true },
          { status: 'REVERSED', inventoryPosted: false, reversedAt: { $ne: null }, $expr: { $eq: ['$$remaining', 0] } }
        ], $expr: { $eq: ['$supplierId', '$$supplier'] } } },
        { $project: { grnNumber: 1 } }
      ]
    } },
    { $unwind: '$source' }
  ];
  const details: PipelineStage.FacetPipelineStage[] = [
    { $lookup: {
      from: 'pharmacyMedicines', localField: 'medicineId', foreignField: 'medicineId', as: 'link',
      pipeline: [{ $match: { pharmacyId } }, { $project: { minimumStockLevel: 1 } }]
    } },
    { $lookup: {
      from: 'medicineCatalog', localField: 'medicineId', foreignField: '_id', as: 'product',
      pipeline: [{ $project: { medicineName: 1, genericName: 1, brandTradeName: 1,
        medicineCode: 1, category: 1, manufacturer: 1, packSize: 1 } }]
    } },
    { $lookup: {
      from: 'suppliers', localField: 'supplierId', foreignField: '_id', as: 'supplier',
      pipeline: [{ $match: { pharmacyId } }, { $project: { supplierName: 1 } }]
    } },
    { $set: {
      medicineId: { $ifNull: [{ $first: '$product' }, null] },
      supplierId: { $ifNull: [{ $first: '$supplier' }, null] },
      grnItemId: '$line', sourceGrnNumber: '$source.grnNumber',
      minimumStockLevel: { $ifNull: [{ $first: '$link.minimumStockLevel' }, threshold] },
      expiryStatus: { $switch: {
        branches: [
          { case: { $lt: ['$expiryDate', today] }, then: 'EXPIRED' },
          { case: { $lt: ['$expiryDate', end(six)] }, then: 'CRITICAL' },
          { case: { $lt: ['$expiryDate', end(nine)] }, then: 'WARNING' },
          { case: { $lt: ['$expiryDate', end(twelve)] }, then: 'ALERT' }
        ], default: 'LATER'
      } },
      // Mirror eligibleStock.isEligibleLot for stock filtering and display.
      availableQuantity: { $cond: [{ $and: [
        { $eq: ['$batchStatus', 'ACTIVE'] }, { $in: ['$safetyStatus', ['CLEAR', 'RESOLVED']] },
        { $eq: [{ $type: '$expiryDate' }, 'date'] }, { $gte: ['$expiryDate', today] },
        { $gt: ['$currentQuantity', 0] }, { $lte: ['$currentQuantity', Number.MAX_SAFE_INTEGER] },
        { $cond: [{ $isNumber: '$currentQuantity' },
          { $eq: ['$currentQuantity', { $trunc: '$currentQuantity' }] }, false] }
      ] }, '$currentQuantity', 0] }
    } },
    { $set: { stockStatus: { $switch: {
      branches: [
        { case: { $eq: ['$availableQuantity', 0] }, then: 'OUT_OF_STOCK' },
        { case: { $lte: ['$availableQuantity', '$minimumStockLevel'] }, then: 'LOW_STOCK' }
      ], default: 'IN_STOCK'
    } } } },
    { $project: {
      pharmacyId: 1, medicineId: 1, supplierId: 1, batchNumber: 1, batchStatus: 1, safetyStatus: 1,
      initialQuantity: 1, currentQuantity: 1, availableQuantity: 1, unitOfMeasure: 1, minimumStockLevel: 1,
      stockStatus: 1, expiryStatus: 1, expiryDate: 1, receivedDate: 1, purchaseDate: 1,
      grnItemId: 1, sourceGrnNumber: 1, wholesalePrice: 1, retailPrice: 1, createdAt: 1, updatedAt: 1
    } }
  ];
  // Never page before checking the source GRN or an active filter. Otherwise
  // only enrich this page, avoiding three additional lookups per skipped lot.
  if (Object.keys(conditions).length) {
    receipts.push(...details, { $match: conditions });
    return { receipts, details: [] };
  }
  return { receipts, details };
}

async function rowsFor(pharmacy: string, filters: Filters, id?: Types.ObjectId) {
  const pharmacyId = new Types.ObjectId(pharmacy);
  const settings = await PharmacySetting.findOne({ pharmacyId }).select('lowStockThreshold').lean();
  return joinedRows(pharmacyId, filters, settings?.lowStockThreshold ?? 10, new Date(), id);
}

export async function listInventory(pharmacy: string, filters: Filters) {
  const { page, limit } = filters;
  const { receipts, details } = await rowsFor(pharmacy, filters);
  const [result] = await Batch.aggregate<Facet>([
    ...receipts,
    { $facet: {
      data: [{ $skip: (page - 1) * limit }, { $limit: limit }, ...details],
      count: [{ $count: 'total' }]
    } }
  ]);
  return { data: result.data, pagination: { page, limit, total: result.count[0]?.total ?? 0 } };
}

export async function getInventoryBatch(pharmacy: string, id: string) {
  const batchId = new Types.ObjectId(id);
  // Reject an unknown or out-of-scope ID before executing the detail joins.
  if (!await Batch.findOne({ _id: batchId, pharmacyId: pharmacy }).select('_id').lean()) return null;
  const { receipts, details } = await rowsFor(pharmacy, { page: 1, limit: 1 }, batchId);
  const [batch] = await Batch.aggregate([...receipts, ...details]);
  if (!batch) return null;
  const movements = await StockMovement.find({ pharmacyId: pharmacy, batchId, medicineId: batch.medicineId?._id })
    .select('movementType quantityBefore quantityDelta quantityAfter occurredAt referenceType')
    .sort({ occurredAt: -1, _id: -1 }).limit(20).lean();
  return { ...batch, movements };
}
