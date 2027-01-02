import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { app } from '../server';
import { startDemoDatabase } from '../scripts/seedM2DemoBatches';
import { checkInventoryIndexes } from '../utils/checkInventoryIndexes';
import { reconcileLedger } from '../utils/reconcileLedger';
import { reconcileAvailability } from '../utils/reconcileAvailability';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import { exerciseRestore } from './inventoryRestore';
import Batch from '../models/Batch';
import Link from '../models/PharmacyMedicine';
import Product from '../models/MedicineCatalog';
import Snapshot from '../models/PublicAvailabilitySnapshot';
import Movement from '../models/StockMovement';
import Adjustment from '../models/StockAdjustment';
import Supplier from '../models/Supplier';

const port = process.env.AIDFAST_M2_LOCAL_PORT;
test('M2 | Final inventory, UAT rehearsal and recovery', {
  skip: !port && 'Use npm run test:m2 for a disposable database', timeout: 180000
}, async t => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  await t.test('D17 | Reject URI strings, malformed ports and production mode before connecting', async () => {
    await assert.rejects(startDemoDatabase('mongodb://example.invalid/demo'), /fresh/);
    await assert.rejects(startDemoDatabase('65536'), /fresh/);
    process.env.NODE_ENV = 'production';
    try { await assert.rejects(startDemoDatabase(port!), /fresh/); } finally { process.env.NODE_ENV = 'test'; }
    assert.equal(mongoose.connection.readyState, 0);
  });

  t.after(async () => { await mongoose.disconnect(); });
  const demo = await startDemoDatabase(port!);
  const { north, south, regular, low, expired, held, sold } = demo;
  const db = mongoose.connection.db!;
  assert.match(db.databaseName, /^aidfast_m2_demo_[a-f0-9]{32}$/);
  assert.equal(mongoose.connection.host, '127.0.0.1');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const root = 'http://127.0.0.1:' + address.port + '/api/v1';
  async function request(path: string, method = 'GET', body?: unknown, token?: string, status = 200) {
    const r = await fetch(root + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
    const payload = await r.json();
    assert.equal(r.status, status, method + ' ' + path + ' ' + (payload.message || ''));
    return payload;
  }
  async function login(tenant: string, role = 'ADMIN') {
    const account = demo.accounts.find(a => a.role === role && a.pharmacy === 'Demo Pharmacy ' + tenant)!;
    const auth = await request('/auth/login', 'POST', { email: account.email, password: account.password });
    assert.equal(auth.pharmacies.length, 1);
    const pharmacyId = auth.pharmacies[0].pharmacyId;
    const selected = await request('/auth/select-pharmacy', 'POST', { pharmacyId }, auth.token);
    assert.equal(selected.role, role);
    return selected.token as string;
  }
  const admin = await login('North');
  const other = await login('South');
  const review = await login('North', 'PHARMACIST');
  const url = '/pharmacies/' + north;
  const api = async (path: string, method = 'GET', body?: unknown, status = 200, token = admin) =>
    (await request(url + path, method, body, token, status)).data;
  const publicRows = async (medicine: string) => (await request('/public/medicines/' + medicine + '/availability')).data;
  const key = { pharmacyId: north, medicineId: regular };
  const findLot = (batchNumber: string) => Batch.findOne({ pharmacyId: north, batchNumber }).orFail();
  const check = (...args: string[]) => spawnSync(process.execPath,
    [join(__dirname, '../scripts/checkInventory.js'), north, ...args], {
      env: { ...process.env, AIDFAST_MAINTENANCE_URI:
        'mongodb://127.0.0.1:' + port + '/' + db.databaseName + '?directConnection=true' },
      encoding: 'utf8', timeout: 30000
    });

  await t.test('D17 | The seed uses verified receipts and has no destructive rerun path', async () => {
    await assert.rejects(startDemoDatabase(port!), /fresh/);
    assert.equal(await Batch.countDocuments(), 7);
    assert.equal(await Movement.countDocuments({ pharmacyId: north }), 9);
    assert.equal(await Movement.countDocuments({ pharmacyId: south }), 1);
    assert.equal(await Adjustment.countDocuments({ pharmacyId: north, approvalStatus: 'PENDING' }), 1);
    assert.deepEqual((await reconcileLedger(north)).issues, []);
    assert.deepEqual((await reconcileLedger(south)).issues, []);
    const receipt = await Movement.findOne(key).orFail();
    await assert.rejects(Movement.updateOne({ _id: receipt._id }, { quantityDelta: 400 }), /immutable/);
  });

  await t.test('D17 | Failed projection rolls back opt-in, creation, threshold, product, visibility and archive', async ctx => {
    const target = '/medicines/' + low;
    const old = await Product.findById(low).lean();
    const link = await Link.findOne({ pharmacyId: north, medicineId: low }).lean();
    const mock = ctx.mock.method(Snapshot, 'findOneAndUpdate', () => {
      throw new InventoryWorkflowError('Simulated projection failure', 409);
    });
    try {
      await api(target, 'PATCH', { minimumStockLevel: 11, manufacturer: 'Do not persist' }, 409);
      await api(target + '/visibility', 'PATCH', { isPubliclyVisible: false }, 409);
      await api(target, 'DELETE', undefined, 409);
      await api('/medicines', 'POST', { medicineCode: 'ROLLBACK', category: 'Medical & Surgical Supplies',
        productName: 'Training swab', manufacturer: 'Training', packSize: '10 units' }, 409);
      await request('/pharmacies/' + south + '/medicines/opt-in', 'POST', { medicineId: low }, other, 409);
    } finally { mock.mock.restore(); }
    assert.deepEqual(await Product.findById(low).lean(), old);
    assert.deepEqual(await Link.findOne({ pharmacyId: north, medicineId: low }).lean(), link);
    assert.equal(await Product.countDocuments({ medicineCode: 'ROLLBACK' }), 0);
    assert.equal(await Link.countDocuments({ pharmacyId: south, medicineId: low }), 0);
  });

  await t.test('D17 | Reject mixed units on receipt and retain the earlier balance and ledger', async () => {
    const supplier = await Supplier.findOne({ pharmacyId: north }).orFail();
    const record = await api('/grns', 'POST', { supplierId: supplier._id, invoiceNumber: 'UNIT-MISMATCH',
      receivedDate: '2025-01-01', items: [{ medicineId: regular, batchNumber: 'INVALID-BOX',
        expiryDate: '2099-01-01', unitOfMeasure: 'box', receivedQuantity: 5, wholesalePrice: '1', retailPrice: '2' }] }, 201);
    const path = '/grns/' + record._id;
    await api(path + '/submit', 'POST', {});
    await api(path + '/confirm', 'POST', {}, 409, await login('North', 'VERIFIER'));
    assert.equal(await Batch.countDocuments({ ...key, batchNumber: 'INVALID-BOX' }), 0);
    assert.equal((await api('/inventory/balances/' + regular)).saleableQuantity, 30);
    assert.deepEqual((await reconcileLedger(north)).issues, []);
  });

  await t.test('D18 | Catalog, inventory filters, detail and signed stock history work after login', async () => {
    assert.equal((await api('/medicines?q=Amber'))[0]._id, regular);
    assert.equal((await api('/medicines')).length, 5);
    assert.equal((await api('/batches?expiry=EXPIRED'))[0].batchNumber, 'LOT-505');
    assert.equal((await api('/batches?batchStatus=QUARANTINED'))[0].batchNumber, 'LOT-303');
    assert.equal((await api('/batches?stock=LOW_STOCK'))[0].batchNumber, 'LOT-202');
    const rows = await api('/batches?batchNumber=LOT-101');
    assert.equal(rows.length, 1);
    const lot = await api('/batches/' + rows[0]._id);
    assert.equal(lot.availableQuantity, 20);
    assert.deepEqual(lot.movements.map((m: { quantityDelta: number }) => m.quantityDelta), [-2, -3, 25]);
    for (const medicine of [held, sold, expired]) {
      assert.equal((await api('/inventory/balances/' + medicine)).saleableQuantity, 0);
    }
  });

  await t.test('D18 | Duplicate lot number across pharmacies does not leak stock or allow cross-tenant access', async () => {
    const path = '/pharmacies/' + south + '/batches?batchNumber=LOT-101';
    await request(path, 'GET', undefined, admin, 403);
    const [lot] = (await request(path, 'GET', undefined, other)).data;
    assert.equal(lot.availableQuantity, 3);
    await api('/batches/' + lot._id, 'GET', undefined, 404);
    await request('/pharmacies/' + south + '/medicines/' + low + '/visibility',
      'PATCH', { isPubliclyVisible: false }, other, 404);
    assert.equal((await Link.findOne({ pharmacyId: north, medicineId: low }).orFail()).isPubliclyVisible, true);
    const rows = await publicRows(regular);
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ['availabilityStatus', 'lastUpdatedAt', 'medicineId', 'pharmacyId']);
      assert.equal(row.availabilityStatus, row.pharmacyId === north ? 'AVAILABLE' : 'LOW_AVAILABILITY');
    }
    assert.deepEqual(await publicRows(expired), []);
  });

  await t.test('D19 | Reject expired, future and old legacy projections until a scoped refresh', async () => {
    const scope = { pharmacyId: north, medicineId: low };
    const good = await Snapshot.findOne(scope).orFail();
    const date = (await findLot('LOT-202')).expiryDate;
    const cutoff = new Date(date.toISOString().slice(0, 10) + 'T00:00:00+05:30');
    cutoff.setUTCDate(cutoff.getUTCDate() + 1);
    assert.equal(good.recheckAt?.getTime(), cutoff.getTime());
    const version = (await Snapshot.findOne({ pharmacyId: south }).orFail()).sourceVersion;
    for (const fields of [{ recheckAt: new Date(0) }, { lastUpdatedAt: new Date('2199-01-01') },
      { recheckAt: null, lastUpdatedAt: new Date(0) }]) {
      await Snapshot.updateOne(scope, { $set: fields });
      assert.deepEqual(await publicRows(low), []);
      assert.deepEqual((await request('/public/medicines?q=Birch')).data, []);
      assert.equal((await reconcileAvailability(north, true)).repaired, 1);
      assert.equal((await publicRows(low))[0].availabilityStatus, 'LOW_AVAILABILITY');
      assert.equal((await reconcileAvailability(north, true)).repaired, 0);
    }
    assert.equal((await Snapshot.findOne({ pharmacyId: south }).orFail()).sourceVersion, version);
  });

  await t.test('D19 | Missing and nonunique idempotency indexes block maintenance writes', async () => {
    assert.deepEqual((await checkInventoryIndexes()).issues, []);
    const fields = { pharmacyId: 1, idempotencyKey: 1 } as const;
    const name = 'pharmacyId_1_idempotencyKey_1';
    const before = await Snapshot.findOne(key).orFail();
    await Snapshot.updateOne(key, { recheckAt: new Date(0) });
    await Movement.collection.dropIndex(name);
    try {
      const result = check('--refresh-snapshots');
      assert.equal(result.status, 2, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.indexes.issues[0].code, 'MISSING_INDEX');
      assert.equal(report.availability.apply, false);
      await Movement.collection.createIndex(fields);
      assert.equal((await checkInventoryIndexes()).issues[0].code, 'INDEX_OPTIONS');
      assert.equal((await Snapshot.findOne(key).orFail()).sourceVersion, before.sourceVersion);
    } finally {
      if (await Movement.collection.indexExists(name)) await Movement.collection.dropIndex(name);
      await Movement.collection.createIndex(fields, { unique: true });
    }
    const reset = check('--refresh-snapshots');
    assert.equal(reset.status, 0, reset.stderr || reset.stdout);
    assert.equal(JSON.parse(reset.stdout).availability.repaired, 1);
  });

  await t.test('D19 | Foreign distributor and missing catalog links fail verification until repaired', async () => {
    const lot = await findLot('LOT-101');
    const foreign = await Supplier.findOne({ pharmacyId: south }).orFail();
    const link = await Link.findOne(key).orFail();
    try {
      await Batch.updateOne({ _id: lot._id }, { supplierId: foreign._id });
      await Link.collection.deleteOne({ _id: link._id });
      const codes = (await reconcileLedger(north)).issues.map(i => i.code);
      assert.ok(codes.includes('SUPPLIER_LINK') && codes.includes('MISSING_PHARMACY_LINK'));
      assert.deepEqual((await reconcileLedger(south)).issues, []);
    } finally {
      await Batch.updateOne({ _id: lot._id }, { supplierId: lot.supplierId });
      if (!await Link.exists(key)) await Link.collection.insertOne(link.toObject());
    }
    assert.deepEqual((await reconcileLedger(north)).issues, []);
    await reconcileAvailability(north, true);
  });

  await t.test('D19 | Rebuild all scoped lots and indexes from BSON, reject corrupt files, preserve source', async () => {
    const before = await Movement.find().sort({ _id: 1 }).lean();
    await exerciseRestore(north, regular, 30, { lots: 6, medicines: 5, movementCount: 9 });
    assert.deepEqual(await Movement.find().sort({ _id: 1 }).lean(), before);
    assert.equal((await api('/inventory/balances/' + regular)).snapshotState, 'CURRENT');
  });

  await t.test('D20 | Independent review updates the live demo once, including history and availability', async () => {
    const pending = await Adjustment.findOne({ pharmacyId: north, approvalStatus: 'PENDING' }).orFail();
    const path = '/stock-adjustments/' + pending._id;
    await api(path + '/approve', 'POST', {}, 403);
    await api(path + '/approve', 'POST', {}, 200, review);
    await api(path + '/post', 'POST', { expectedQuantity: 4 });
    const balance = await api('/inventory/balances/' + low);
    assert.deepEqual([balance.saleableQuantity, balance.snapshotState], [5, 'CURRENT']);
    assert.equal(await Movement.countDocuments({ pharmacyId: north, referenceId: pending._id }), 1);
    assert.equal((await publicRows(low))[0].availabilityStatus, 'LOW_AVAILABILITY');
    assert.deepEqual((await reconcileLedger(north)).issues, []);
  });
});
