import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose, { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { expiryBounds, inventoryQuery } from '../services/inventoryRead';
import { isEligibleLot } from '../services/eligibleStock';
import { type AuthRequest, requireSelectedPharmacy } from '../middleware/authMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';
import medicineRoutes from '../routes/medicineRoutes';
import batchRoutes from '../routes/batchRoutes';
import Batch from '../models/Batch';
import Medicine from '../models/MedicineCatalog';
import Link from '../models/PharmacyMedicine';
import Grn from '../models/Grn';
import Line from '../models/GrnItem';
import StockMovement from '../models/StockMovement';
import Supplier from '../models/Supplier';

test('day 9 filters reject malformed IDs, unknown fields and unsafe pagination', () => {
  assert.deepEqual(inventoryQuery.parse({}), { limit: 10, page: 1 });
  for (const input of [{ medicineId: 'bad' }, { pharmacyId: 'override' }, { page: '-1' },
    { page: '2e1' }, { limit: '51' }, { q: ['a', 'b'] }, { stock: 'NONE' }, { q: 'a'.repeat(121) }]) {
    assert.equal(inventoryQuery.safeParse(input).success, false);
  }
});
test('day 9 expiry bands start at Colombo midnight and clamp calendar month ends', () => {
  const day = expiryBounds(new Date('2027-08-30T18:30:00Z'));
  assert.equal(day.today.toISOString().slice(0, 10), '2027-08-31');
  assert.equal(day.six.toISOString().slice(0, 10), '2028-02-29');
  assert.equal(day.nine.toISOString().slice(0, 10), '2028-05-31');
  assert.equal(day.twelve.toISOString().slice(0, 10), '2028-08-31');
});
test('day 9 schema indexes support catalog, pharmacy summaries and stable inventory paging', () => {
  const indexes = [Medicine.schema.indexes(), Link.schema.indexes(), Batch.schema.indexes(),
    StockMovement.schema.indexes()].flat().map(([fields]) => Object.entries(fields));
  for (const keys of [{ status: 1, medicineName: 1, _id: 1 }, { pharmacyId: 1, status: 1, medicineId: 1 },
    { pharmacyId: 1, expiryDate: 1, _id: 1 }, { pharmacyId: 1, medicineId: 1, expiryDate: 1 },
    { pharmacyId: 1, batchNumber: 1 }, { pharmacyId: 1, batchId: 1, occurredAt: -1 }]) {
    assert.ok(indexes.some(i => JSON.stringify(i) === JSON.stringify(Object.entries(keys))));
  }
});

// Opt in with a local MongoDB port only. Never load .env, MONGO_URI or a shared test URI.
const port = process.env.AIDFAST_DAY9_LOCAL_PORT;
test('day 9 isolated HTTP + MongoDB integration', { skip: !port }, async t => {
  assert.match(port!, /^\d{1,5}$/);
  const name = 'aidfast_day9_test_' + randomUUID().replace(/-/g, '');
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + name + '?directConnection=true',
    { serverSelectionTimeoutMS: 4000 });
  t.after(async () => {
    try {
      if (mongoose.connection.name === name) await mongoose.connection.dropDatabase();
    } finally { await mongoose.disconnect(); }
  });
  await Promise.all([Batch.init(), Medicine.init(), Link.init(), StockMovement.init()]);
  const id = () => new Types.ObjectId();
  const a = id(), b = id(), actor = id();
  const drug = await Medicine.create({ medicineName: 'Example Tablet', genericName: 'Example',
    brandTradeName: 'Test[Brand]', medicineCode: 'EXAMPLE', category: 'Pharmaceutical Medicines',
    manufacturer: 'QA', dosageForm: 'Tablet', strength: '10 mg', packSize: '10 tablets' });
  const medicineId = drug._id;
  const foreign = await Medicine.create({ medicineName: 'Foreign only', medicineCode: 'B-ONLY',
    category: 'Oral & Dental Care', manufacturer: 'QA', packSize: '1' });
  await Link.create([{ pharmacyId: a, medicineId, minimumStockLevel: 5 },
    { pharmacyId: b, medicineId, minimumStockLevel: 100 },
    { pharmacyId: b, medicineId: foreign._id }]);
  const supplier = await Supplier.create({ pharmacyId: a, supplierName: 'Local Supplies' });
  const other = await Supplier.create({ pharmacyId: b, supplierName: 'Foreign Supplies' });
  const now = new Date();
  const { today, six, nine, twelve } = expiryBounds(now);
  type Status = 'ACTIVE'|'BLOCKED'|'QUARANTINED'|'DEPLETED';
  type Safety = 'CLEAR'|'UNDER_REVIEW'|'MATCHED'|'RESOLVED';
  async function lot(pharmacyId: Types.ObjectId, batchNumber: string, expiryDate: Date,
    quantity: number, batchStatus: Status = 'ACTIVE', safetyStatus: Safety = 'CLEAR', posted = true) {
    const supplierId = pharmacyId === a ? supplier._id : other._id;
    const grn = await Grn.create({ pharmacyId, supplierId, grnNumber: 'G-' + id(), receivedDate: now,
      status: posted ? 'CONFIRMED' : 'PENDING_VERIFICATION', inventoryPosted: posted });
    const batchId = id();
    const line = await Line.create({ pharmacyId, medicineId, batchId, grnId: grn._id,
      batchNumber, expiryDate, receivedQuantity: 20, acceptedQuantity: 20 });
    return Batch.create({ _id: batchId, pharmacyId, medicineId, supplierId, grnItemId: line._id,
      batchNumber, receivedDate: now, expiryDate, currentQuantity: quantity, initialQuantity: 20,
      unitOfMeasure: 'tablet', batchStatus, safetyStatus, retailPrice: '2.50' });
  }
  const active = await lot(a, 'LOT-1', today, 5, 'ACTIVE', 'RESOLVED');
  const outside = await lot(b, 'LOT-1', today, 18);
  const hidden = await lot(a, 'UNPOSTED', six, 5, 'ACTIVE', 'CLEAR', false);
  const lots = [active, await lot(a, 'LOT-1', nine, 12), await lot(a, 'HOLD', twelve, 4, 'BLOCKED'),
    await lot(a, 'OLD', new Date(today.getTime() - 86400000), 8), await lot(a, 'QA', six, 3, 'QUARANTINED'),
    await lot(a, 'REVIEW', six, 9, 'ACTIVE', 'UNDER_REVIEW'), await lot(a, 'MATCH', twelve, 9, 'ACTIVE', 'MATCHED'),
    await lot(a, 'ZERO', twelve, 0, 'DEPLETED')];
  for (const pharmacyId of [a, b]) {
    await StockMovement.create({ pharmacyId, medicineId, batchId: active._id, performedBy: actor,
      movementType: 'SALE', quantityBefore: 6, quantityDelta: -1, quantityAfter: 5, reason: 'Test',
      referenceType: pharmacyId === a ? 'SALE' : 'FOREIGN', referenceId: id(), idempotencyKey: 'test-' + id() });
  }
  const app = express();
  app.use(express.json());
  app.use((req: AuthRequest, _res, next) => {
    req.user = { userId: String(actor), pharmacyId: String(a),
      permissions: req.headers['x-restricted'] ? [] : ['catalog:read', 'inventory:read'] };
    next();
  });
  for (const [path, handler] of [['medicines', medicineRoutes], ['batches', batchRoutes]] as const) {
    app.use('/api/v1/pharmacies/:pharmacyId/' + path, requireSelectedPharmacy, matchPharmacyParam, handler);
  }
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  async function get(path: string, status = 200, pharmacy = a, restricted = false) {
    const reply = await fetch('http://127.0.0.1:' + (address as { port: number }).port +
      '/api/v1/pharmacies/' + pharmacy + '/' + path, { headers: restricted ? { 'x-restricted': '1' } : {} });
    assert.equal(reply.status, status, path);
    return reply.json();
  }
  await t.test('real indexes exist and the inventory sort can use a tenant index', async () => {
    const indexes = await Batch.collection.indexes();
    assert.ok(indexes.some(i => i.name === 'pharmacyId_1_grnItemId_1' && i.unique));
    assert.ok(indexes.some(i => i.name === 'pharmacyId_1_batchNumber_1' && !i.unique));
    const query = await Batch.collection.find({ pharmacyId: a }).sort({ expiryDate: 1, _id: 1 })
      .hint({ pharmacyId: 1, expiryDate: 1, _id: 1 }).explain('executionStats');
    const plan = JSON.stringify(query.queryPlanner.winningPlan);
    assert.match(plan, /IXSCAN/);
    assert.doesNotMatch(plan, /"stage":"SORT"/);
    assert.ok(indexes.some(i => i.name === 'pharmacyId_1_medicineId_1_expiryDate_1'));
    assert.ok((await Link.collection.indexes()).some(i => i.name === 'pharmacyId_1_status_1_medicineId_1'));
    assert.ok((await Medicine.collection.indexes()).some(i => i.name === 'status_1_medicineName_1__id_1'));
    assert.ok((await Link.collection.indexes()).some(i => i.name === 'pharmacyId_1_medicineId_1' && i.unique));
    assert.ok((await Medicine.collection.indexes()).some(i => i.name === 'medicineCode_1' && i.unique));
  });
  await t.test('catalog and inventory access reject the wrong pharmacy, missing access and invalid filters', async () => {
    for (const path of ['medicines', 'batches']) {
      await get(path, 403, b);
      await get(path, 403, a, true);
    }
    assert.equal((await get('medicines')).pagination.total, 1);
    await get('medicines/' + foreign._id, 404);
    await get('batches/' + outside._id, 404);
    await get('batches/' + hidden._id, 404);
    await get('batches/invalid', 400);
    await get('batches?pharmacyId=' + b, 400);
    await get('batches?stock=BAD', 400);
  });
  await t.test('availability matches Day 7 eligibility, including expiry today and safety holds', async () => {
    const result = await get('batches?limit=50');
    assert.equal(result.pagination.total, lots.length);
    for (const row of result.data) {
      const item = lots.find(l => String(l._id) === row._id);
      assert.ok(item);
      const eligible = isEligibleLot({ ...item.toObject(), pharmacyId: String(a), medicineId: String(medicineId) }, now);
      assert.equal(row.availableQuantity, eligible ? item.currentQuantity : 0);
      assert.equal(row.minimumStockLevel, 5);
    }
  });
  await t.test('combined filters apply before pagination, with literal search and stable receipt lot IDs', async () => {
    const filters = 'q=%5BBrand%5D&distributor=Local&medicineId=' + medicineId + '&batchNumber=LOT-1&limit=1';
    const first = await get('batches?' + filters);
    const second = await get('batches?' + filters + '&page=2');
    assert.equal(first.pagination.total, 2);
    assert.equal(first.data[0]._id, String(active._id));
    assert.notEqual(first.data[0]._id, second.data[0]._id);
    for (const [filter, count] of [['stock=LOW_STOCK', 1], ['stock=OUT_OF_STOCK', 6], ['stock=IN_STOCK', 1],
      ['expiry=EXPIRED', 1], ['expiry=CRITICAL', 3], ['expiry=WARNING', 1], ['expiry=ALERT', 3],
      ['batchStatus=BLOCKED', 1], ['safetyStatus=MATCHED', 1], ['q=Foreign', 0], ['q=LOT-1', 2],
      ['distributor=Foreign', 0], ['category=Other', 0],
      ['category=Pharmaceutical%20Medicines&stock=IN_STOCK&expiry=WARNING', 1]] as const) {
      assert.equal((await get('batches?' + filter)).pagination.total, count, filter);
    }
  });
  await t.test('receipt, supplier, movement history and Decimal128 price stay scoped', async () => {
    const { data } = await get('batches/' + active._id);
    assert.equal(data.supplierId.supplierName, 'Local Supplies');
    assert.equal(data.retailPrice.$numberDecimal, '2.50');
    assert.match(data.sourceGrnNumber, /^G-/);
    assert.equal(data.movements.length, 1);
    assert.equal(data.movements[0].referenceType, 'SALE');
    await Batch.updateOne({ _id: active._id, pharmacyId: a }, { $set: { grnItemId: outside.grnItemId } });
    await get('batches/' + active._id, 404);
  });
});
