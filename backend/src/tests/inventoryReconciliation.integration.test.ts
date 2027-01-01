import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { stockFixture } from './stockFixture';
import { exerciseRestore } from './inventoryRestore';
import { reconcileAvailability } from '../utils/reconcileAvailability';
import { reconcileLedger } from '../utils/reconcileLedger';
import { stockPostingService } from '../services/stockPostingService';
import { colomboToday } from '../services/eligibleStock';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import DamagedStock from '../models/DamagedStock';
import Link from '../models/PharmacyMedicine';
import Snapshot from '../models/PublicAvailabilitySnapshot';
import Movement from '../models/StockMovement';
import Allocation from '../models/SaleItemAllocation';
import Adjustment from '../models/StockAdjustment';
import Sale from '../models/Sale';

const port = process.env.AIDFAST_M2_LOCAL_PORT;
test('M2 | Reconciliation, checkout isolation and inventory recovery', {
  skip: !port && 'Run npm run test:m2 to use a disposable replica set', timeout: 150000
}, async t => {
  const { fixture, id, url, request, community } = await stockFixture(t, port!, 16);
  const balances = (medicineId: string) => '/inventory/balances/' + medicineId;
  const check = (pharmacyId: string, ...args: string[]) => {
    const name = mongoose.connection.name;
    assert.match(name, /^aidfast_d16_test_[a-f0-9]{32}$/);
    return spawnSync(process.execPath, [join(__dirname, '../scripts/checkInventory.js'), pharmacyId, ...args], {
      env: { ...process.env, AIDFAST_MAINTENANCE_URI:
        'mongodb://127.0.0.1:' + port + '/' + name + '?directConnection=true' },
      encoding: 'utf8', timeout: 25000
    });
  };

  await t.test('D13 | Dry run finds missing stock snapshots. Refresh is idempotent and tenant-scoped.', async () => {
    const f = await fixture(), other = await fixture(f.key.medicineId);
    const p = f.key.pharmacyId;
    const missing = await reconcileAvailability(p);
    assert.deepEqual(missing.changes[0].reasons, ['MISSING']);
    assert.equal(await f.snapshot(), null);
    const corrected = await reconcileAvailability(p, true);
    assert.equal(corrected.repaired, 1);
    assert.equal((await f.snapshot())?.availabilityStatus, 'OUT_OF_STOCK');
    assert.equal(await other.snapshot(), null);
    const current = await reconcileAvailability(p, true);
    assert.deepEqual([current.current, current.repaired, current.failed], [1, 0, 0]);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    assert.equal((await f.ledger()).length, 0);
  });

  await t.test('D13 | An overnight expiry changes public availability with no stock movement. The CLI repairs it once.', async () => {
    const f = await fixture(), p = f.key.pharmacyId;
    const lot = await f.receive('EXPIRY', 11);
    const date = new Date(colomboToday(new Date()) + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    await Batch.updateOne({ _id: lot._id }, { expiryDate: date });
    await Snapshot.updateOne(f.key, { lastUpdatedAt: date });
    const dry = check(p);
    assert.equal(dry.status, 2, dry.stderr);
    const inspected = JSON.parse(dry.stdout);
    assert.ok(inspected.availability.changes[0].reasons.includes('DATE'));
    assert.ok(inspected.availability.changes[0].reasons.includes('STATUS'));
    assert.equal((await f.snapshot())?.availabilityStatus, 'AVAILABLE');
    const run = check(p, '--refresh-snapshots');
    assert.equal(run.status, 0, run.stderr + run.stdout);
    assert.equal(JSON.parse(run.stdout).availability.repaired, 1);
    const live = await f.api(balances(f.key.medicineId));
    assert.deepEqual([live.onHandQuantity, live.saleableQuantity, live.snapshotState], [11, 0, 'CURRENT']);
    assert.equal((await f.ledger()).length, 1);
    await f.availability('OUT_OF_STOCK');
    assert.equal((await reconcileAvailability(p, true)).current, 1);
  });

  await t.test('D13 | Threshold, safety and disconnected product links cannot keep stale public opt-ins', async () => {
    const f = await fixture(), p = f.key.pharmacyId;
    const lot = await f.receive('OPT-IN', 10);
    await Link.updateOne(f.key, { minimumStockLevel: 10 });
    assert.equal((await reconcileAvailability(p, true)).repaired, 1);
    await f.availability('LOW_AVAILABILITY');
    await Batch.updateOne({ _id: lot._id }, { safetyStatus: 'MATCHED' });
    await reconcileAvailability(p, true);
    await f.availability('OUT_OF_STOCK');
    await Link.deleteOne(f.key);
    await Snapshot.updateOne(f.key, { lastUpdatedAt: new Date('2199-01-01') });
    const result = await reconcileAvailability(p, true);
    assert.ok(result.changes[0].reasons.includes('VISIBILITY'));
    assert.equal((await f.snapshot())?.isPubliclyVisible, false);
    await f.availability(null);
    assert.equal((await reconcileAvailability(p, true)).current, 1);
  });

  await t.test('D13 | Failed refresh preserves the previous snapshot. A concurrent sale and retry converge.', async ctx => {
    const f = await fixture(), p = f.key.pharmacyId;
    await f.receive('RACE', 8);
    await Snapshot.updateOne(f.key, { lastUpdatedAt: new Date(0) });
    const mock = ctx.mock.method(Snapshot, 'findOneAndUpdate', () => { throw new Error('Injected write failure'); });
    try {
      const failed = await reconcileAvailability(p, true);
      assert.deepEqual([failed.failed, failed.repaired], [1, 0]);
    } finally { mock.mock.restore(); }
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    const sale = await f.sale(6);
    const [job] = await Promise.all([reconcileAvailability(p, true), f.api(sale + '/complete', 'POST', {})]);
    assert.equal(job.failed, 0);
    assert.equal((await reconcileAvailability(p)).current, 1);
    await f.availability('LOW_AVAILABILITY');
  });

  await t.test('D14 | Receipt, sale, both returns, damage and adjustment reconcile to eight units with no duplicate deductions', async ctx => {
    const f = await fixture(), p = f.key.pharmacyId;
    const reviewer = await f.member('PHARMACIST');
    const receipt = await f.draft([f.line('MIXED', 22, 2)]);
    await f.api(receipt + '/submit', 'POST', {});
    await f.api(receipt + '/confirm', 'POST', {}, 200, f.verifier.token);
    const lot = await Batch.findOne(f.key).orFail();
    const sale = await f.sale(7);
    await f.api(sale + '/complete', 'POST', {});
    const allocation = await Allocation.findOne({ pharmacyId: p, batchId: lot._id }).orFail();
    const customer = async (disposition: string) => {
      const r = await f.api('/returns', 'POST', { returnType: 'CUSTOMER_RETURN',
        saleId: sale.split('/').pop(), reason: 'Synthetic return',
        items: [{ saleItemAllocationId: allocation._id, quantity: 2 }] }, 201);
      await f.api('/returns/' + r._id + '/confirm', 'POST',
        { decision: 'APPROVE', dispositions: { [r.items[0]._id]: disposition } }, 200, reviewer.token);
    };
    await customer('DAMAGED');
    const damagedReturn = await DamagedStock.findOne({ ...f.key, source: 'customer_return' }).orFail();
    await assert.rejects(stockPostingService.postInventoryDamage(p, String(damagedReturn._id)), /not found/);
    assert.equal((await f.ledger()).length, 2);
    const setHold = (requestedStatus: string) => f.api('/inventory/batches/' + lot._id + '/status',
      'PATCH', { requestedStatus, reason: 'Inspect returned stock' });
    await setHold('QUARANTINED');
    await customer('RESTOCK_APPROVED');
    await setHold('ACTIVE');
    const supplierReturn = await f.api('/returns', 'POST', { returnType: 'DISTRIBUTOR_RETURN',
      reason: 'Synthetic supplier return', items: [{ grnItemId: lot.grnItemId, quantity: 3 }] }, 201);
    await f.api('/returns/' + supplierReturn._id + '/confirm', 'POST', { decision: 'APPROVE' }, 200, reviewer.token);
    const damage = await DamagedStock.create({ ...f.key, batchId: lot._id, quantity: 1,
      reason: 'damaged', source: 'inventory', recordedBy: f.admin.id });
    const damageId = String(damage._id);
    assert.ok((await reconcileLedger(p)).issues.some(x => x.code === 'MISSING_DAMAGE'));
    await assert.rejects(stockPostingService.postInventoryDamage(String(id()), damageId), /not found/);
    assert.equal((await stockPostingService.postInventoryDamage(p, damageId)).applied, true);
    assert.equal((await stockPostingService.postInventoryDamage(p, damageId)).applied, false);
    const draft = await f.api('/stock-adjustments', 'POST', { batchId: lot._id, adjustmentType: 'DATA_CORRECTION',
      reason: 'Synthetic recount', quantityDelta: -3 }, 201);
    const link = '/stock-adjustments/' + draft._id;
    await f.api(link + '/submit', 'POST', {});
    await f.api(link + '/approve', 'POST', {}, 200, reviewer.token);
    await f.api(link + '/post', 'POST', { expectedQuantity: 11 });
    const ledger = await reconcileLedger(p);
    assert.deepEqual(ledger.issues, []);
    assert.deepEqual(ledger.batches[0].byType, { GRN_RECEIPT: 20, SALE: -7, CUSTOMER_RETURN: 2,
      DISTRIBUTOR_RETURN: -3, DAMAGE: -1, ADJUSTMENT: -3 });
    assert.deepEqual(ledger.medicines, [{ medicineId: f.key.medicineId, unit: 'tablet', stored: 8, ledger: 8 }]);
    assert.equal((await f.api(balances(f.key.medicineId))).saleableQuantity, 8);
    await f.availability('AVAILABLE');
    await ctx.test('D16 | Restore inventory BSON, indexes, balances, approvals and audit history in a new database',
      () => exerciseRestore(p, f.key.medicineId, 8));
    // Two separate returns of two must reconcile to four even if both are individually valid.
    await Allocation.updateOne({ _id: allocation._id }, { returnedQuantity: 2 });
    assert.ok((await reconcileLedger(p)).issues.some(issue => issue.code === 'RETURN_ALLOCATION_TOTAL'));
  });

  await t.test('D14 | A full reversal offsets its verified receipt and cannot be reused as a new batch', async () => {
    const f = await fixture();
    const grn = await f.draft([f.line('CANCEL', 17)]);
    await f.api(grn + '/submit', 'POST', {});
    await f.api(grn + '/confirm', 'POST', {}, 200, f.verifier.token);
    await f.api(grn + '/reverse', 'POST', { reason: 'Correct synthetic order' });
    const report = await reconcileLedger(f.key.pharmacyId);
    assert.deepEqual(report.issues, []);
    assert.deepEqual(report.batches[0].byType, { GRN_RECEIPT: 17, REVERSAL: -17 });
    assert.equal(report.batches[0].ledger, 0);
    const lot = await Batch.findOne(f.key).orFail();
    await f.api('/stock-adjustments', 'POST', { batchId: lot._id, adjustmentType: 'OTHER',
      quantityDelta: 3, reason: 'Synthetic count' }, 409);
  });

  await t.test('D14 | Dry run detects cache drift. Guarded correction restores the verified balance without rewriting history.', async () => {
    const f = await fixture(), p = f.key.pharmacyId;
    const lot = await f.receive('DRIFT', 12), batchId = String(lot._id);
    const before = await f.ledger();
    await Batch.updateOne({ _id: lot._id }, { currentQuantity: 2 });
    const out = await reconcileLedger(p);
    assert.deepEqual(out.issues, [{ code: 'BALANCE_MISMATCH', batchId }]);
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 2);
    await assert.rejects(stockPostingService.restoreCachedBalance(p, batchId, 3, 12), /Review the ledger/);
    const fixed = check(p, '--restore-cache', batchId, '2', '12');
    assert.equal(fixed.status, 0, fixed.stderr + fixed.stdout);
    assert.equal((await reconcileLedger(p)).consistent, true);
    assert.deepEqual(await f.ledger(), before);
    assert.equal(await AuditLog.countDocuments({ pharmacyId: p, action: 'STOCK_CACHE_REBUILT' }), 1);
    assert.equal((await f.api(balances(f.key.medicineId))).snapshotState, 'CURRENT');
    await f.availability('AVAILABLE');
  });

  await t.test('D14 | A damaged movement chain and an orphan block repairs and are reported separately', async () => {
    const f = await fixture(), p = f.key.pharmacyId;
    const lot = await f.receive('CORRUPT', 9);
    const [receipt] = await f.ledger();
    // Inject corruption only in this synthetic database. Application code never updates movements.
    await Movement.collection.updateOne({ _id: receipt._id }, { $set: { quantityAfter: 111 } });
    await Movement.collection.insertOne({ ...receipt, _id: id(), batchId: id(), idempotencyKey: 'test-orphan' });
    await Batch.updateOne({ _id: lot._id }, { currentQuantity: 4 });
    const codes = (await reconcileLedger(p)).issues.map(x => x.code);
    assert.ok(codes.includes('BROKEN_CHAIN') && codes.includes('ORPHAN_MOVEMENT') && codes.includes('BALANCE_MISMATCH'));
    await assert.rejects(stockPostingService.restoreCachedBalance(p, String(lot._id), 4, 9));
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 4);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
  });

  await t.test('D15 | Shared medicine, two pharmacies, confirmed GRNs, two concurrent sales and private balances', async () => {
    const a = await fixture(), b = await fixture(a.key.medicineId);
    const drug = a.key.medicineId;
    await a.receive('SAME', 9);
    await b.receive('SAME', 15);
    const paths = await Promise.all([a.sale(6), a.sale(6)]);
    const codes = await Promise.all(paths.map(async path => {
      const res = await fetch(url + a.base + path + '/complete', { method: 'POST',
        headers: { Authorization: 'Bearer ' + a.admin.token }, signal: AbortSignal.timeout(12000) });
      await res.text();
      return res.status;
    }));
    assert.deepEqual(codes.sort(), [200, 409]);
    assert.equal(await Sale.countDocuments({ pharmacyId: a.key.pharmacyId, status: 'DRAFT' }), 1);
    assert.equal(await Allocation.countDocuments({ pharmacyId: a.key.pharmacyId }), 1);
    const first = await a.api(balances(drug)), second = await b.api(balances(drug));
    assert.deepEqual([first.onHandQuantity, first.saleableQuantity, second.onHandQuantity, second.saleableQuantity], [3, 3, 15, 15]);
    await request(b.base + balances(drug), 'GET', a.admin.token, undefined, 403);
    const rows = await request(community + '/' + drug + '/availability');
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ['availabilityStatus', 'lastUpdatedAt', 'medicineId', 'pharmacyId']);
      assert.equal(row.availabilityStatus, row.pharmacyId === a.key.pharmacyId ? 'LOW_AVAILABILITY' : 'AVAILABLE');
    }
    assert.equal((await reconcileLedger(a.key.pharmacyId)).consistent, true);
    assert.equal((await reconcileLedger(b.key.pharmacyId)).consistent, true);
    assert.equal((await b.ledger()).length, 1);
  });

  await t.test('D16 | Real unique indexes reject duplicate batch, movement, adjustment and snapshot keys', async () => {
    const f = await fixture(), lot = await f.receive('INDEX', 10);
    const adj = await f.api('/stock-adjustments', 'POST', { batchId: lot._id, quantityDelta: 1,
      adjustmentType: 'OTHER', reason: 'Index check' }, 201);
    const cases = [
      [Batch.collection, { pharmacyId: 1, grnItemId: 1 }, lot._id],
      [Movement.collection, { pharmacyId: 1, idempotencyKey: 1 }, (await f.ledger())[0]._id],
      [Snapshot.collection, { pharmacyId: 1, medicineId: 1 }, (await f.snapshot())!._id],
      [Adjustment.collection, { pharmacyId: 1, adjustmentNumber: 1 }, new mongoose.Types.ObjectId(adj._id)]
    ] as const;
    for (const [collection, keys, objectId] of cases) {
      const indexes = await collection.indexes();
      assert.ok(indexes.some(ix => ix.unique && JSON.stringify(ix.key) === JSON.stringify(keys)));
      const doc = await collection.findOne({ _id: objectId });
      assert.ok(doc);
      await assert.rejects(collection.insertOne({ ...doc, _id: id() }), { code: 11000 });
    }
    assert.deepEqual((await reconcileLedger(f.key.pharmacyId)).issues, []);
  });
});
