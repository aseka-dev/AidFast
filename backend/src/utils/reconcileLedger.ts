import mongoose, { type ClientSession } from 'mongoose';
import PharmacyMedicine from '../models/PharmacyMedicine';
import MedicineCatalog from '../models/MedicineCatalog';
import Supplier from '../models/Supplier';
import Batch from '../models/Batch';
import Grn from '../models/Grn';
import GrnItem from '../models/GrnItem';
import Sale from '../models/Sale';
import SaleItem from '../models/SaleItem';
import Allocation from '../models/SaleItemAllocation';
import Return from '../models/Return';
import ReturnItem from '../models/ReturnItem';
import DamagedStock from '../models/DamagedStock';
import StockAdjustment from '../models/StockAdjustment';
import StockMovement from '../models/StockMovement';
import type { MovementType } from '../contracts/stockPosting';
import { scopeId } from '../services/stockBalances';

type Expected = { type: MovementType; batchId: string; medicineId: string; referenceType: string;
  referenceId: string; delta: number; movementId?: string };
type Balance = { medicineId: string; unit: string; ledger: number; stored: number };
type BatchBalance = Balance & { batchId: string; count: number; byType: Partial<Record<MovementType, number>> };
type Issue = { code: string; batchId: string; referenceId?: string };
const str = String;
const key = (type: string, batch: unknown, ref: unknown) => [type, batch, ref].join('/');
const index = <T extends { _id: unknown }>(rows: T[]) => new Map(rows.map(r => [str(r._id), r]));

// Read the source documents and movements from a single point in time. A sale in
// progress must never look like an unmatched debit. No ledger rows are edited.
export async function inspectLedger(pharmacy: string, session: ClientSession) {
  const pharmacyId = scopeId(pharmacy);
  const filter = { pharmacyId };
  const issues: Issue[] = [];
  const issue = (code: string, batch: unknown, ref?: unknown) =>
    issues.push({ code, batchId: str(batch), ...(ref ? { referenceId: str(ref) } : {}) });
  const batches = index(await Batch.find(filter).session(session).lean());
  // Inactive links still legitimately own historical batches. A missing or foreign link never does.
  const links = await PharmacyMedicine.find(filter).select('medicineId').session(session).lean();
  const linked = new Set(links.map(link => str(link.medicineId)));
  const products = index(await MedicineCatalog.find({ _id: { $in: [...linked] } }).select('_id').session(session).lean());
  const suppliers = index(await Supplier.find(filter).select('_id').session(session).lean());
  for (const link of links) {
    if (!products.has(str(link.medicineId))) issue('MISSING_PRODUCT', '', link.medicineId);
  }
  const units = new Map<string, string>();
  for (const [batchId, batch] of batches) {
    const product = str(batch.medicineId);
    if (!linked.has(product)) issue('MISSING_PHARMACY_LINK', batchId, product);
    if (!suppliers.has(str(batch.supplierId))) issue('SUPPLIER_LINK', batchId, batch.supplierId);
    if (batch.receiptReversedAt && batch.currentQuantity !== 0) issue('REVERSED_STOCK', batchId);
    if (!batch.receiptReversedAt && batch.currentQuantity > 0) {
      const unit = batch.unitOfMeasure?.trim().toLowerCase();
      if (!unit || (units.has(product) && units.get(product) !== unit)) issue('INCOMPATIBLE_UNITS', batchId);
      else units.set(product, unit);
    }
  }
  const movements = await StockMovement.find(filter).sort({ batchId: 1, occurredAt: 1, _id: 1 }).session(session).lean();
  const expected = new Map<string, Expected>();
  function add(type: MovementType, batch: unknown, medicine: unknown, referenceType: string,
    reference: unknown, delta: number, movementId?: string) {
    const k = key(type, batch, reference);
    if (expected.has(k)) issue('DUPLICATE_SOURCE', batch, reference);
    if (!Number.isSafeInteger(delta) || delta === 0) issue('INVALID_SOURCE_UNITS', batch, reference);
    expected.set(k, { type, batchId: str(batch), medicineId: str(medicine), referenceType,
      referenceId: str(reference), delta, movementId });
  }

  const grns = index(await Grn.find(filter).select('status inventoryPosted supplierId createdBy confirmedBy verifiedBy confirmedAt').session(session).lean());
  const lines = index(await GrnItem.find(filter).session(session).lean());
  const receipts = new Map(movements.filter(m => m.movementType === 'GRN_RECEIPT')
    .map(m => [str(m.batchId), m]));
  for (const line of lines.values()) {
    const grn = grns.get(str(line.grnId));
    if (!grn) { issue('ORPHAN_GRN_ITEM', line.batchId ?? '', line._id); continue; }
    if (!['CONFIRMED', 'REVERSED'].includes(grn.status) || line.acceptedQuantity === 0) continue;
    if (!grn.confirmedAt || !grn.createdBy || !grn.verifiedBy ||
        str(grn.confirmedBy) !== str(grn.verifiedBy) || str(grn.createdBy) === str(grn.verifiedBy)) {
      issue('GRN_APPROVAL', line.batchId, line._id);
    }
    const batch = batches.get(str(line.batchId));
    if (!batch || str(batch.grnItemId) !== str(line._id) || batch.initialQuantity !== line.acceptedQuantity ||
        str(batch.medicineId) !== str(line.medicineId) || str(batch.supplierId) !== str(grn.supplierId) ||
        batch.batchNumber !== line.batchNumber || batch.unitOfMeasure !== (line.unitOfMeasure || 'unit') ||
        line.receivedQuantity - line.rejectedQuantity !== line.acceptedQuantity ||
        (grn.status === 'CONFIRMED') !== grn.inventoryPosted ||
        (grn.status === 'REVERSED') !== Boolean(batch.receiptReversedAt)) {
      issue('GRN_LINK', line.batchId, line._id);
    }
    add('GRN_RECEIPT', line.batchId, line.medicineId, 'GRN_ITEM', line._id, line.acceptedQuantity);
    if (grn.status === 'REVERSED') {
      const receipt = receipts.get(str(line.batchId));
      if (receipt) add('REVERSAL', line.batchId, line.medicineId, 'STOCK_MOVEMENT', receipt._id, -line.acceptedQuantity);
    }
  }
  const sales = index(await Sale.find(filter).select('status').session(session).lean());
  const items = index(await SaleItem.find(filter).session(session).lean());
  const allocations = index(await Allocation.find(filter).session(session).lean());
  const sold = new Map<string, number>();
  for (const allocation of allocations.values()) {
    const item = items.get(str(allocation.saleItemId));
    if (!item || sales.get(str(item.saleId))?.status !== 'COMPLETED') {
      issue('SALE_LINK', allocation.batchId, allocation._id);
      continue;
    }
    sold.set(str(item._id), (sold.get(str(item._id)) ?? 0) + allocation.quantity);
    add('SALE', allocation.batchId, item.medicineId, 'SALE_ITEM', item._id, -allocation.quantity);
  }
  for (const item of items.values()) {
    if (!sales.has(str(item.saleId))) issue('ORPHAN_SALE_ITEM', '', item._id);
    if (sales.get(str(item.saleId))?.status === 'COMPLETED' && sold.get(str(item._id)) !== item.quantity) {
      issue('SALE_ALLOCATION_TOTAL', '', item._id);
    }
  }

  const returns = index(await Return.find(filter).select('returnType status').session(session).lean());
  const returnedByAllocation = new Map<string, number>();
  const returnedByLine = new Map<string, number>();
  for (const item of await ReturnItem.find(filter).session(session).lean()) {
    const parent = returns.get(str(item.returnId));
    if (!parent) { issue('RETURN_LINK', item.batchId, item._id); continue; }
    if (parent.returnType === 'CUSTOMER_RETURN' && parent.status === 'APPROVED') {
      const sourceId = str(item.saleItemAllocationId);
      const original = allocations.get(sourceId);
      returnedByAllocation.set(sourceId, (returnedByAllocation.get(sourceId) ?? 0) + item.quantity);
      if (!original || str(original.batchId) !== str(item.batchId) ||
          str(items.get(str(original.saleItemId))?.medicineId) !== str(item.medicineId)) {
        issue('RETURN_ALLOCATION', item.batchId, item._id);
      }
      if (item.disposition === 'RESTOCK_APPROVED') {
        add('CUSTOMER_RETURN', item.batchId, item.medicineId, 'RETURN_ITEM', item._id, item.quantity);
      }
    }
    if (parent.returnType === 'DISTRIBUTOR_RETURN' && parent.status === 'COMPLETED') {
      const sourceId = str(item.grnItemId);
      const line = lines.get(sourceId);
      returnedByLine.set(sourceId, (returnedByLine.get(sourceId) ?? 0) + item.quantity);
      if (!line || str(line.batchId) !== str(item.batchId) || str(line.medicineId) !== str(item.medicineId)) {
        issue('RETURN_GRN', item.batchId, item._id);
      }
      add('DISTRIBUTOR_RETURN', item.batchId, item.medicineId, 'RETURN_ITEM', item._id, -item.quantity);
    }
  }
  for (const [sourceId, sale] of allocations) {
    if ((returnedByAllocation.get(sourceId) ?? 0) !== (sale.returnedQuantity ?? 0) ||
        sale.returnedQuantity + sale.pendingReturnQuantity > sale.quantity) {
      issue('RETURN_ALLOCATION_TOTAL', sale.batchId, sourceId);
    }
  }
  for (const [sourceId, line] of lines) {
    if ((returnedByLine.get(sourceId) ?? 0) !== (line.returnedSupplierQuantity ?? 0) ||
        line.returnedSupplierQuantity + line.pendingSupplierReturnQuantity > line.acceptedQuantity) {
      issue('RETURN_GRN_TOTAL', line.batchId, sourceId);
    }
  }
  // Incoming damaged returns were never restocked. Rejected GRN units were never accepted.
  for (const d of await DamagedStock.find({ ...filter, source: 'inventory' }).session(session).lean()) {
    add(d.reason === 'expired' ? 'EXPIRY' : 'DAMAGE', d.batchId, d.medicineId, 'DAMAGED_STOCK', d._id, -d.quantity);
  }
  for (const a of await StockAdjustment.find(filter).session(session).lean()) {
    if (!batches.has(str(a.batchId))) issue('ADJUSTMENT_BATCH', a.batchId, a._id);
    if (!a.postedMovementId) {
      if (a.postedAt) issue('ADJUSTMENT_MOVEMENT', a.batchId, a._id);
      continue;
    }
    if (a.approvalStatus !== 'APPROVED' || !a.submittedAt || !a.approvedAt || !a.approvedBy ||
        !a.postedAt || str(a.createdBy) === str(a.approvedBy)) issue('ADJUSTMENT_APPROVAL', a.batchId, a._id);
    add('ADJUSTMENT', a.batchId, batches.get(str(a.batchId))?.medicineId, 'STOCK_ADJUSTMENT',
      a._id, a.quantityDelta, str(a.postedMovementId));
  }

  const rows = new Map<string, BatchBalance>();
  for (const [batchId, batch] of batches) {
    rows.set(batchId, { batchId, medicineId: str(batch.medicineId), unit: batch.unitOfMeasure,
      ledger: 0, stored: batch.currentQuantity, count: 0, byType: {} });
    if (!receipts.has(batchId)) issue('MISSING_RECEIPT', batchId, batch.grnItemId);
  }
  const seen = new Set<string>();
  for (const m of movements) {
    const row = rows.get(str(m.batchId));
    if (!row) { issue('ORPHAN_MOVEMENT', m.batchId, m._id); continue; }
    if (seen.has(m.idempotencyKey)) issue('DUPLICATE_KEY', m.batchId, m._id);
    seen.add(m.idempotencyKey);
    const k = key(m.movementType, m.batchId, m.referenceId);
    const source = expected.get(k);
    if (!source || source.referenceType !== m.referenceType || source.medicineId !== row.medicineId ||
        str(m.medicineId) !== row.medicineId || source.delta !== m.quantityDelta ||
        (source.movementId && source.movementId !== str(m._id))) issue('SOURCE_MISMATCH', m.batchId, m._id);
    expected.delete(k);
    const next = row.ledger + m.quantityDelta;
    if (!Number.isSafeInteger(m.quantityDelta) || !m.quantityDelta || !Number.isSafeInteger(next) ||
        m.quantityBefore !== row.ledger || next < 0 || m.quantityAfter !== next ||
        (row.count === 0 && m.movementType !== 'GRN_RECEIPT')) issue('BROKEN_CHAIN', m.batchId, m._id);
    row.ledger = next;
    row.count++;
    row.byType[m.movementType] = (row.byType[m.movementType] ?? 0) + m.quantityDelta;
  }
  for (const entry of expected.values()) issue('MISSING_' + entry.type, entry.batchId, entry.referenceId);
  const totals = new Map<string, Balance>();
  for (const row of rows.values()) {
    if (row.ledger !== row.stored) issue('BALANCE_MISMATCH', row.batchId);
    const k = row.medicineId + '/' + row.unit;
    const total = totals.get(k) ?? { medicineId: row.medicineId, unit: row.unit, ledger: 0, stored: 0 };
    total.ledger += row.ledger;
    total.stored += row.stored;
    if (![total.ledger, total.stored].every(Number.isSafeInteger)) issue('UNSAFE_TOTAL', row.batchId);
    totals.set(k, total);
  }
  return { pharmacyId, movementCount: movements.length, batches: [...rows.values()],
    medicines: [...totals.values()], issues, consistent: !issues.length };
}

export async function reconcileLedger(pharmacyId: string) {
  return mongoose.connection.transaction(tx => inspectLedger(pharmacyId, tx), { readConcern: { level: 'snapshot' } });
}
