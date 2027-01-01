import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import StockMovement from '../models/StockMovement';
import requirePermission from '../middleware/permissionMiddleware';
import { PERMISSIONS } from '../config/permissions';
import auditLogger from '../utils/auditLogger';
import type { AuthRequest } from '../middleware/authMiddleware';
import { isEligibleLot, type EligibleStockLot } from '../services/eligibleStock';
import { classifyExpiry } from '../services/expiryClassification';

const router = Router({ mergeParams: true });
const pid = (req: { params: Record<string, unknown> }) => String(req.params.pharmacyId);
const queryString = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 120) : '';
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const priceSchema = z.object({ retailPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/) }).strict();
const expiryStatuses = ['EXPIRED', 'CRITICAL', 'WARNING', 'ALERT', 'LATER'] as const;
const stockStatuses = ['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK'] as const;
const batchStatuses = ['ACTIVE', 'BLOCKED', 'QUARANTINED', 'EXPIRED', 'DEPLETED'] as const;
const isChoice = <T extends readonly string[]>(choices: T, value: string): value is T[number] =>
  choices.some(choice => choice === value);

function batchRow<T extends {
  pharmacyId: mongoose.Types.ObjectId;
  medicineId: mongoose.Types.ObjectId | { _id: mongoose.Types.ObjectId } | null;
  currentQuantity: number;
  batchStatus: EligibleStockLot['batchStatus'];
  safetyStatus: EligibleStockLot['safetyStatus'];
  expiryDate: Date;
}>(batch: T, minimumStockLevel: number, asOf: Date) {
  const medicineId = String(batch.medicineId && typeof batch.medicineId === 'object' && '_id' in batch.medicineId
    ? batch.medicineId._id : batch.medicineId ?? '');
  const pharmacyId = String(batch.pharmacyId);
  const availableQuantity = isEligibleLot({
    pharmacyId, medicineId, currentQuantity: batch.currentQuantity,
    batchStatus: batch.batchStatus, safetyStatus: batch.safetyStatus, expiryDate: batch.expiryDate
  }, asOf) ? batch.currentQuantity : 0;
  let expiryStatus: typeof expiryStatuses[number] = 'LATER';
  try {
    expiryStatus = classifyExpiry(batch.expiryDate, asOf).category;
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'Batch is outside the expiry alert period') throw error;
  }
  return {
    ...batch, availableQuantity, minimumStockLevel,
    stockStatus: availableQuantity === 0 ? 'OUT_OF_STOCK'
      : availableQuantity <= minimumStockLevel ? 'LOW_STOCK' : 'IN_STOCK',
    expiryStatus
  };
}

router.get('/', requirePermission(PERMISSIONS.INVENTORY_READ), async (req, res) => {
  try {
    const medicineId = queryString(req.query.medicineId);
    if (medicineId && !mongoose.isValidObjectId(medicineId)) {
      res.status(400).json({ success: false, message: 'Invalid medicine ID' }); return;
    }
    const page = Math.max(1, Number.parseInt(queryString(req.query.page), 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(queryString(req.query.limit), 10) || 10));
    const batchNumber = queryString(req.query.batchNumber);
    const q = queryString(req.query.q).toLowerCase();
    const expiry = queryString(req.query.expiry).toUpperCase();
    const batchStatus = queryString(req.query.batchStatus).toUpperCase();
    const stock = queryString(req.query.stock).toUpperCase();
    if ((expiry && !isChoice(expiryStatuses, expiry)) ||
        (stock && !isChoice(stockStatuses, stock)) ||
        (batchStatus && !isChoice(batchStatuses, batchStatus))) {
      res.status(400).json({ success: false, message: 'Invalid inventory filter' }); return;
    }
    const filter: mongoose.QueryFilter<any> = { pharmacyId: pid(req) };
    if (medicineId) filter.medicineId = medicineId;
    if (batchNumber) filter.batchNumber = new RegExp(escapeRegex(batchNumber), 'i');
    if (batchStatus) filter.batchStatus = batchStatus;
    const findBatches = () => Batch.find(filter)
      .populate<{ medicineId: { _id: mongoose.Types.ObjectId; medicineName: string; genericName: string;
        brandTradeName: string; medicineCode: string; packSize: string; manufacturer: string } | null }>(
        'medicineId', 'medicineName genericName brandTradeName medicineCode packSize manufacturer')
      .populate<{ supplierId: { supplierName: string } | null }>('supplierId', 'supplierName')
      .populate<{ grnItemId: { grnId: { grnNumber: string } | mongoose.Types.ObjectId; acceptedQuantity: number;
        batchNumber: string } | null }>({
        path: 'grnItemId', select: 'grnId batchNumber acceptedQuantity',
        populate: { path: 'grnId', select: 'grnNumber' }
      })
      .sort({ expiryDate: 1, _id: 1 }).lean();
    const filterAfterEnrichment = Boolean(expiry || stock || q);
    let batches: Awaited<ReturnType<typeof findBatches>>;
    let total: number;
    if (filterAfterEnrichment) {
      batches = await findBatches();
      total = 0;
    } else {
      [batches, total] = await Promise.all([
        findBatches().skip((page - 1) * limit).limit(limit),
        Batch.countDocuments(filter)
      ]);
    }
    const medicineIds = [...new Set(batches.map(batch => {
      const medicine = batch.medicineId;
      return String(medicine && typeof medicine === 'object' && '_id' in medicine ? medicine._id : medicine);
    }))];
    const links = await PharmacyMedicine.find({ pharmacyId: pid(req), medicineId: { $in: medicineIds } })
      .select('medicineId minimumStockLevel').lean();
    const thresholds = new Map(links.map(link => [String(link.medicineId), link.minimumStockLevel]));
    const asOf = new Date();
    const rows = batches.map(batch => {
      const row = batchRow(batch, thresholds.get(String(
        batch.medicineId && typeof batch.medicineId === 'object' && '_id' in batch.medicineId
          ? batch.medicineId._id : batch.medicineId
      )) ?? 0, asOf);
      const grnItem = batch.grnItemId;
      const sourceGrnNumber = grnItem?.grnId && typeof grnItem.grnId === 'object' && 'grnNumber' in grnItem.grnId
        ? grnItem.grnId.grnNumber : '';
      return { ...row, sourceGrnNumber };
    }).filter(row => {
      if (expiry && row.expiryStatus !== expiry) return false;
      if (stock && row.stockStatus !== stock) return false;
      if (q) {
        const medicine = row.medicineId;
        const text = [row.batchNumber, medicine && typeof medicine === 'object' ? medicine.medicineName : '',
          medicine && typeof medicine === 'object' ? medicine.genericName : '',
          medicine && typeof medicine === 'object' ? medicine.brandTradeName : ''].join(' ').toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
    if (filterAfterEnrichment) total = rows.length;
    const data = filterAfterEnrichment ? rows.slice((page - 1) * limit, page * limit) : rows;
    res.json({ success: true, data, pagination: { page, limit, total } });
  } catch (error) { console.error('Batch list error', error); res.status(500).json({ success: false, message: 'Batch lookup failed' }); }
});

router.get('/:batchId', requirePermission(PERMISSIONS.INVENTORY_READ), async (req, res) => {
  try {
    const batchId = String(req.params.batchId);
    if (!mongoose.isValidObjectId(batchId)) {
      res.status(400).json({ success: false, message: 'Invalid batch ID' }); return;
    }
    const batch = await Batch.findOne({ _id: batchId, pharmacyId: pid(req) })
      .populate<{ medicineId: { _id: mongoose.Types.ObjectId; medicineName: string; genericName: string;
        brandTradeName: string; medicineCode: string; category: string; packSize: string; manufacturer: string } | null }>(
        'medicineId', 'medicineName genericName brandTradeName medicineCode category packSize manufacturer')
      .populate('supplierId', 'supplierName')
      .populate<{ grnItemId: { grnId: { grnNumber: string } | mongoose.Types.ObjectId; acceptedQuantity: number;
        batchNumber: string } | null }>({
        path: 'grnItemId', select: 'grnId batchNumber acceptedQuantity',
        populate: { path: 'grnId', select: 'grnNumber' }
      }).lean();
    if (!batch) { res.status(404).json({ success: false, message: 'Batch not found' }); return; }
    const medicineId = String(batch.medicineId?._id ?? '');
    const link = await PharmacyMedicine.findOne({ pharmacyId: pid(req), medicineId })
      .select('minimumStockLevel').lean();
    const row = batchRow(batch, link?.minimumStockLevel ?? 0, new Date());
    const grnItem = batch.grnItemId;
    const sourceGrnNumber = grnItem?.grnId && typeof grnItem.grnId === 'object' && 'grnNumber' in grnItem.grnId
      ? grnItem.grnId.grnNumber : '';
    const movements = await StockMovement.find({ pharmacyId: pid(req), batchId })
      .select('_id movementType occurredAt quantityBefore quantityDelta quantityAfter')
      .sort({ occurredAt: -1, _id: -1 }).limit(20).lean();
    res.json({ success: true, data: { ...row, sourceGrnNumber, movements } });
  } catch (error) { console.error('Batch detail error', error); res.status(500).json({ success: false, message: 'Batch lookup failed' }); }
});

// IMPORTANT: direct batch creation would bypass the mandatory second-person GRN
// confirmation and immutable stock ledger. This endpoint intentionally rejects direct requests.
router.post('/', requirePermission(PERMISSIONS.INVENTORY_ADJUST), (_req, res) => {
  res.status(409).json({ success: false,
    message: 'Batch creation must occur through an independently confirmed GRN and central stock posting service.' });
});

router.patch('/:batchId', requirePermission(PERMISSIONS.CATALOG_UPDATE), async (req, res) => {
  const parsed = priceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false,
      message: 'Only retailPrice may be changed directly; submit a decimal string such as "12.50".',
      errors: parsed.error.flatten() }); return;
  }
  try {
    const batchId = String(req.params.batchId);
    if (!mongoose.isValidObjectId(batchId)) {
      res.status(400).json({ success: false, message: 'Invalid batch ID' }); return;
    }
    const previous = await Batch.findOne({ _id: batchId, pharmacyId: pid(req) });
    if (!previous) { res.status(404).json({ success: false, message: 'Batch not found' }); return; }
    const oldPrice = previous.retailPrice?.toString() || '(unset)';
    const updated = await Batch.findOneAndUpdate(
      { _id: batchId, pharmacyId: pid(req) },
      { $set: { retailPrice: mongoose.Types.Decimal128.fromString(parsed.data.retailPrice) } },
      { new: true, runValidators: true });
    if (!updated) { res.status(404).json({ success: false, message: 'Batch not found' }); return; }
    await auditLogger({
      pharmacyId: pid(req), userId: (req as AuthRequest).user?.userId,
      entity: 'Batch', entityId: batchId, action: 'BATCH_RETAIL_PRICE_UPDATED',
      description: `Batch retail price changed from ${oldPrice} to ${parsed.data.retailPrice}`,
      ipAddress: req.ip
    });
    res.json({ success: true, data: updated });
  } catch (error) { console.error('Batch update error', error); res.status(500).json({ success: false, message: 'Batch update failed' }); }
});

router.delete('/:batchId', requirePermission(PERMISSIONS.INVENTORY_ADJUST), (_req, res) => {
  res.status(409).json({ success: false,
    message: 'Historical stock batches cannot be deleted; use an audited adjustment or GRN reversal.' });
});

export default router;
