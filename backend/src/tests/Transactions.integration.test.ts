import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import DamagedStock from '../models/DamagedStock';
import GrnItem from '../models/GrnItem';
import Sale from '../models/Sale';
import SaleItemAllocation from '../models/SaleItemAllocation';
import SafetyNotice from '../models/SafetyNotice';
import SafetyNoticeMatch from '../models/SafetyNoticeMatch';
import Snapshot from '../models/PublicAvailabilitySnapshot';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import { stockFixture } from './stockFixture';

const port = process.env.AIDFAST_DAY11_LOCAL_PORT;

test('Trello 36 | M2 atomic posting, concurrent checkout and safety refresh', {
  skip: port === undefined ? 'Run npm run test:day11 for the isolated MongoDB suite' : false,
  timeout: 120000
}, async t => {
  const { fixture, request, url, id } = await stockFixture(t, port!, 11);
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const balances = (f: Fixture) => '/inventory/balances/' + f.key.medicineId;
  async function post(f: Fixture, path: string, token = f.admin.token, body?: unknown) {
    const response = await fetch(url + f.base + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000)
    });
    await response.text();
    return response.status;
  }
  async function noticeFor(f: Fixture, lot: { _id: ReturnType<typeof id>; batchNumber: string }, verified = true) {
    const notice = await SafetyNotice.create({
      medicineId: f.key.medicineId, noticeType: 'RECALL', referenceNumber: randomUUID(), source: 'Synthetic QA',
      noticeDate: new Date(), description: 'Synthetic test hold', affectedBatchNumbers: [lot.batchNumber],
      ...(verified ? { verificationStatus: 'VERIFIED', verifiedBy: f.verifier.id, verifiedAt: new Date() } : {})
    });
    const match = await SafetyNoticeMatch.create({
      pharmacyId: f.key.pharmacyId, batchId: lot._id, safetyNoticeId: notice._id
    });
    const path = '/safety-matches/' + match._id + '/action';
    const body = { reason: 'Test verified hold', batchId: String(lot._id), safetyNoticeId: String(notice._id) };
    const apply = (action: string, status = 200, token = f.admin.token) =>
      f.api(path, 'POST', { ...body, action }, status, token);
    return { match, notice, path, body, apply };
  }

  await t.test('A second-line snapshot failure rolls back both GRN lines, then simultaneous confirmations post once', async ctx => {
    const f = await fixture();
    const path = await f.draft([f.line('LOT-A', 8), f.line('LOT-B', 5)]);
    await f.api(path + '/submit', 'POST', {});
    const original = Snapshot.findOneAndUpdate.bind(Snapshot);
    let writes = 0;
    const write = ctx.mock.method(Snapshot, 'findOneAndUpdate', (...args: Parameters<typeof original>) => {
      if (++writes === 2) throw new InventoryWorkflowError('Test failure on second line', 503);
      return original(...args);
    });
    try {
      await f.api(path + '/confirm', 'POST', {}, 503, f.verifier.token);
    } finally { write.mock.restore(); }
    assert.equal(writes, 2);
    const failed = await f.api(path);
    assert.equal(failed.status, 'PENDING_VERIFICATION');
    assert.equal(failed.inventoryPosted, false);
    assert.equal(await GrnItem.countDocuments({ ...f.key, batchId: { $ne: null } }), 0);
    assert.equal(await Batch.countDocuments(f.key), 0);
    assert.equal((await f.ledger()).length, 0);
    assert.equal(await f.snapshot(), null);
    const statuses = await Promise.all([1, 2].map(() => post(f, path + '/confirm', f.verifier.token)));
    assert.deepEqual(statuses.sort(), [200, 409]);
    const ledger = await f.ledger();
    assert.equal(ledger.length, 2);
    assert.equal(new Set(ledger.map(row => String(row.referenceId))).size, 2);
    assert.equal((await f.api(path)).inventoryPosted, true);
    assert.equal((await f.api(balances(f))).onHandQuantity, 13);
    assert.equal((await f.snapshot())?.sourceVersion, 2);
    await f.availability('AVAILABLE');
  });

  await t.test('Four simultaneous sales for the last unit commit once and leave three unchanged drafts', async () => {
    const f = await fixture();
    const lot = await f.receive('LAST-UNIT', 1);
    const paths = await Promise.all([1, 2, 3, 4].map(() => f.sale(1)));
    const statuses = await Promise.all(paths.map(path => post(f, path + '/complete')));
    assert.deepEqual([...statuses].sort(), [200, 409, 409, 409]);
    const key = { pharmacyId: f.key.pharmacyId };
    assert.equal(await Sale.countDocuments({ ...key, status: 'COMPLETED' }), 1);
    assert.equal(await Sale.countDocuments({ ...key, status: 'DRAFT' }), 3);
    assert.equal(await SaleItemAllocation.countDocuments(key), 1);
    await f.api(paths[statuses.indexOf(200)] + '/complete', 'POST', {});
    assert.deepEqual((await f.ledger()).map(row => [row.quantityBefore, row.quantityDelta, row.quantityAfter]),
      [[0, 1, 1], [1, -1, 0]]);
    assert.equal((await Batch.findById(lot._id).orFail()).currentQuantity, 0);
    assert.equal((await f.snapshot())?.sourceVersion, 2);
    await f.availability('OUT_OF_STOCK');
  });

  await t.test('Safety write failure rolls back the match, batch, audit and snapshot. Retrying and replaying are safe', async ctx => {
    const f = await fixture();
    const lot = await f.receive('HOLD', 8);
    const draft = await f.sale(1);
    const h = await noticeFor(f, lot);
    const before = await f.snapshot();
    const audit = { action: 'SAFETY_ACTION_APPLIED', pharmacyId: f.key.pharmacyId, entityId: String(lot._id) };
    const write = ctx.mock.method(Snapshot, 'findOneAndUpdate', () => { throw new Error('Test snapshot outage'); });
    try { await h.apply('QUARANTINE', 503); } finally { write.mock.restore(); }
    assert.equal((await SafetyNoticeMatch.findById(h.match._id).orFail()).actionTaken, 'NONE');
    assert.equal((await Batch.findById(lot._id).orFail()).batchStatus, 'ACTIVE');
    assert.equal(await AuditLog.countDocuments(audit), 0);
    assert.deepEqual(await f.snapshot(), before);
    const results = await Promise.all([h.apply('QUARANTINE'), h.apply('QUARANTINE')]);
    assert.deepEqual(results.map(r => r.changed).sort(), [false, true]);
    assert.equal(await AuditLog.countDocuments(audit), 1);
    assert.equal((await f.snapshot())?.sourceVersion, 2);
    await f.api(draft + '/complete', 'POST', {}, 409);
    await f.api('/inventory/batches/' + lot._id + '/status', 'PATCH',
      { requestedStatus: 'ACTIVE', reason: 'Attempt manual release' }, 409);
    const status = await f.api(balances(f));
    assert.deepEqual([status.onHandQuantity, status.saleableQuantity, status.excludedQuantity, status.snapshotState],
      [8, 0, 8, 'CURRENT']);
    const detail = await f.api('/batches/' + lot._id);
    assert.deepEqual([detail.currentQuantity, detail.availableQuantity], [8, 0]);
    await f.availability('OUT_OF_STOCK');
    assert.equal((await h.apply('RELEASE')).batchStatus, 'ACTIVE');
    assert.equal((await h.apply('RELEASE')).changed, false);
    assert.equal((await h.apply('QUARANTINE')).changed, false);
    assert.equal(await AuditLog.countDocuments(audit), 2);
    assert.equal((await f.snapshot())?.sourceVersion, 3);
    assert.equal((await f.ledger()).length, 1);
    await f.availability('AVAILABLE');
  });

  await t.test('Only matching verified notices and authorized users can change the selected pharmacy', async () => {
    const f = await fixture(), other = await fixture();
    const lot = await f.receive('EXACT', 7);
    const h = await noticeFor(f, lot, false);
    await h.apply('BLOCK', 409);
    await SafetyNotice.updateOne({ _id: h.notice._id }, { verificationStatus: 'VERIFIED',
      verifiedBy: f.verifier.id, verifiedAt: new Date(), affectedBatchNumbers: ['OTHER'] });
    await h.apply('BLOCK', 409);
    await SafetyNotice.updateOne({ _id: h.notice._id }, { affectedBatchNumbers: ['EXACT'] });
    await h.apply('BLOCK', 403, (await f.member('STAFF')).token);
    await h.apply('BLOCK', 403, other.admin.token);
    await request(f.base + h.path, 'POST', '', { ...h.body, action: 'BLOCK' }, 401);
    await other.api(h.path, 'POST', { ...h.body, action: 'BLOCK' }, 404);
    await other.api(balances(f), 'GET', undefined, 404);
    await f.api(h.path, 'POST', { ...h.body, batchId: String(id()), action: 'BLOCK' }, 404);
    await f.api(h.path, 'POST', { ...h.body, reason: ' ', action: 'BLOCK' }, 400);
    await h.apply('RELEASE', 409);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    await f.availability('AVAILABLE');
  });

  await t.test('Overlapping notices and a later expiry never allow a premature release', async () => {
    const f = await fixture();
    const lot = await f.receive('MULTIPLE', 7);
    const a = await noticeFor(f, lot), b = await noticeFor(f, lot);
    await a.apply('BLOCK');
    await b.apply('QUARANTINE');
    assert.equal((await a.apply('RELEASE')).batchStatus, 'QUARANTINED');
    await f.availability('OUT_OF_STOCK');
    await Batch.updateOne({ _id: lot._id }, { expiryDate: new Date('2020-01-01') });
    assert.equal((await b.apply('RELEASE')).batchStatus, 'EXPIRED');
    assert.equal((await f.api(balances(f))).saleableQuantity, 0);
    await f.availability('OUT_OF_STOCK');
    assert.equal((await f.ledger()).length, 1);
  });

  await t.test('Missing, stale, current and failed reads are distinct. Public responses expose no exact quantities', async ctx => {
    const f = await fixture();
    const path = balances(f);
    assert.equal((await f.api(path)).snapshotState, 'MISSING');
    await f.receive('FRESHNESS', 11);
    await Snapshot.updateOne(f.key, { lastUpdatedAt: new Date('2000-01-01') });
    assert.equal((await f.api(path)).snapshotState, 'STALE');
    await f.api('/inventory/availability/' + f.key.medicineId + '/refresh', 'POST', {});
    assert.equal((await f.api(path)).snapshotState, 'CURRENT');
    const fault = ctx.mock.method(Batch, 'find', () => { throw new Error('Test read failure'); });
    try { await f.api(path, 'GET', undefined, 503); } finally { fault.mock.restore(); }
    await f.availability('AVAILABLE');
  });

  await t.test('Receipt to sale to approved customer return and distributor return reconciles all signed movements', async () => {
    const f = await fixture();
    const lot = await f.receive('RECON', 12);
    const sale = await f.sale(5);
    await f.api(sale + '/complete', 'POST', {});
    const allocation = await SaleItemAllocation.findOne({ pharmacyId: f.key.pharmacyId, batchId: lot._id }).orFail();
    const customer = await f.api('/returns', 'POST', { returnType: 'CUSTOMER_RETURN',
      reason: 'Synthetic customer return', saleId: sale.split('/').pop(),
      items: [{ saleItemAllocationId: allocation._id, quantity: 2 }] }, 201);
    assert.equal(customer.items[0].disposition, 'QUARANTINE');
    const reviewer = await f.member('PHARMACIST');
    const decision = { decision: 'APPROVE', dispositions: { [customer.items[0]._id]: 'RESTOCK_APPROVED' } };
    const review = '/returns/' + customer._id + '/confirm';
    // M4 requires a quarantined source lot before the reviewed stock can be credited.
    await f.api(review, 'POST', decision, 409, reviewer.token);
    assert.equal((await f.api('/returns/' + customer._id)).status, 'PENDING');
    assert.equal((await f.ledger()).length, 2);
    const hold = (requestedStatus: string) => f.api('/inventory/batches/' + lot._id + '/status',
      'PATCH', { requestedStatus, reason: 'Synthetic return inspection' });
    await hold('QUARANTINED');
    await f.api(review, 'POST', decision, 200, reviewer.token);
    await f.api(review, 'POST', decision, 200, reviewer.token);
    const held = await f.api(balances(f));
    assert.deepEqual([held.onHandQuantity, held.saleableQuantity], [9, 0]);
    await f.availability('OUT_OF_STOCK');
    await hold('ACTIVE');
    const vendor = await f.api('/returns', 'POST', { returnType: 'DISTRIBUTOR_RETURN',
      reason: 'Synthetic distributor return', items: [{ grnItemId: lot.grnItemId, quantity: 4 }] }, 201);
    const confirm = '/returns/' + vendor._id + '/confirm';
    await f.api(confirm, 'POST', { decision: 'APPROVE' }, 200, reviewer.token);
    await f.api(confirm, 'POST', { decision: 'APPROVE' }, 200, reviewer.token);
    const ledger = await f.ledger();
    assert.deepEqual(ledger.map(row => [row.movementType, row.quantityBefore, row.quantityDelta, row.quantityAfter]),
      [['GRN_RECEIPT', 0, 12, 12], ['SALE', 12, -5, 7], ['CUSTOMER_RETURN', 7, 2, 9], ['DISTRIBUTOR_RETURN', 9, -4, 5]]);
    assert.equal(ledger[2].referenceId.toString(), customer.items[0]._id);
    assert.equal(ledger[3].referenceId.toString(), vendor.items[0]._id);
    const batch = await f.api('/batches/' + lot._id);
    const balance = await f.api(balances(f));
    const dashboard = await f.api('/dashboard/overview');
    assert.deepEqual([batch.currentQuantity, batch.availableQuantity, balance.onHandQuantity,
      balance.saleableQuantity, dashboard.totalStockQuantity], [5, 5, 5, 5, 5]);
    assert.deepEqual(batch.movements.map((m: { quantityDelta: number }) => m.quantityDelta), [-4, 2, -5, 12]);
    await f.availability('LOW_AVAILABILITY');
  });

  await t.test('Damaged customer returns are disposed once without changing batch stock', async () => {
    const f = await fixture();
    const other = await fixture();
    const lot = await f.receive('DAMAGED-RETURN', 8);
    const salePath = await f.sale(2);
    await f.api(salePath + '/complete', 'POST', {});
    const allocation = await SaleItemAllocation.findOne({
      pharmacyId: f.key.pharmacyId,
      batchId: lot._id
    }).orFail();
    const customer = await f.api('/returns', 'POST', {
      returnType: 'CUSTOMER_RETURN',
      reason: 'Damaged package returned',
      saleId: salePath.split('/').pop(),
      items: [{
        saleItemAllocationId: allocation._id,
        quantity: 1,
        disposition: 'DAMAGED'
      }]
    }, 201);
    const itemId = String(customer.items[0]._id);
    const reviewer = await f.member('PHARMACIST');
    await f.api('/returns/' + customer._id + '/confirm', 'POST', {
      decision: 'APPROVE',
      dispositions: { [itemId]: 'DAMAGED' }
    }, 200, reviewer.token);

    const damaged = await DamagedStock.findOne({
      pharmacyId: f.key.pharmacyId,
      returnItemId: itemId
    }).orFail();
    assert.equal(damaged.status, 'recorded');
    assert.equal(damaged.source, 'customer_return');
    assert.equal(damaged.quantity, 1);
    assert.equal(damaged.disposalDate, undefined);
    assert.equal(await DamagedStock.countDocuments({
      pharmacyId: f.key.pharmacyId,
      source: 'customer_return'
    }), 1);
    assert.equal((await f.api('/returns/damaged-stock')).length, 1);
    assert.deepEqual(await other.api('/returns/damaged-stock'), []);

    const disposalPath = '/returns/damaged-stock/' + damaged._id + '/dispose';
    await f.api(disposalPath, 'POST', { reason: ' ' }, 400, reviewer.token);
    const staff = await f.member('STAFF');
    await f.api(disposalPath, 'POST', {
      reason: 'Discarded in controlled waste process'
    }, 403, staff.token);
    const outcomes = await Promise.all([
      fetch(url + f.base + disposalPath, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + reviewer.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          reason: 'Discarded in controlled waste process'
        }),
        signal: AbortSignal.timeout(12000)
      }),
      fetch(url + f.base + disposalPath, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + reviewer.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          reason: 'Discarded in controlled waste process'
        }),
        signal: AbortSignal.timeout(12000)
      })
    ]);
    assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
    await Promise.all(outcomes.map(result => result.text()));

    const disposed = await DamagedStock.findById(damaged._id).orFail();
    assert.equal(disposed.status, 'disposed');
    assert.equal(disposed.disposedBy?.toString(), reviewer.id);
    assert.equal(disposed.disposalReason, 'Discarded in controlled waste process');
    assert.ok(disposed.disposalDate);
    assert.equal((await f.api('/batches/' + lot._id)).currentQuantity, 6);
    assert.deepEqual((await f.ledger()).map(row => row.quantityDelta), [8, -2]);
    assert.equal(await AuditLog.countDocuments({
      pharmacyId: f.key.pharmacyId,
      action: 'DAMAGED_STOCK_DISPOSED',
      entityId: String(damaged._id)
    }), 1);
    await f.availability('AVAILABLE');
  });

  const reversal = { reason: 'Correct synthetic receipt error' };
  await t.test('Only a permitted full reversal can offset a receipt. Original history survives and retries cannot deduct twice', async () => {
    const f = await fixture();
    const other = await fixture();
    const path = await f.draft([f.line('SOURCE-A', 7), f.line('SOURCE-B', 4)]);
    await f.api(path + '/submit', 'POST', {});
    await f.api(path + '/reverse', 'POST', reversal, 409);
    await f.api(path + '/confirm', 'POST', {}, 200, f.verifier.token);
    const original = await f.ledger();
    await f.api(path + '/reverse', 'POST', reversal, 403, f.verifier.token);
    await other.api(path + '/reverse', 'POST', reversal, 404);
    await f.api(path + '/reverse', 'POST', { reason: ' ' }, 400);
    await f.api(path + '/reverse', 'POST', { ...reversal, quantity: 1 }, 400);
    assert.deepEqual(await f.ledger(), original);
    const statuses = await Promise.all([1, 2].map(() => post(f, path + '/reverse', f.admin.token, reversal)));
    assert.deepEqual(statuses.sort(), [200, 409]);
    const result = await f.api(path);
    assert.equal(result.status, 'REVERSED');
    assert.equal(result.inventoryPosted, false);
    assert.equal(result.reversalReason, reversal.reason);
    assert.equal(result.reversedBy, f.admin.id);
    await f.api(path + '/reverse', 'POST', reversal, 409);
    const rows = await f.ledger();
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.slice(0, 2), original);
    for (const receipt of original) {
      const offset = rows.find(row => row.referenceId.equals(receipt._id));
      assert.ok(offset);
      assert.deepEqual([offset.movementType, offset.referenceType, offset.quantityDelta, offset.quantityAfter],
        ['REVERSAL', 'STOCK_MOVEMENT', -receipt.quantityDelta, 0]);
      const detail = await f.api('/batches/' + receipt.batchId);
      assert.deepEqual([detail.currentQuantity, detail.movements.length, detail.movements[0].movementType], [0, 2, 'REVERSAL']);
    }
    assert.equal(await AuditLog.countDocuments({ pharmacyId: f.key.pharmacyId, action: 'GRN_REVERSED' }), 1);
    assert.equal((await f.api(balances(f))).onHandQuantity, 0);
    await f.availability('OUT_OF_STOCK');
  });

  await t.test('One consumed line prevents the entire reversal, including the untouched batch and snapshot', async () => {
    const f = await fixture();
    const path = await f.draft([f.line('UNTOUCHED', 8), f.line('USED', 7)]);
    await f.api(path + '/submit', 'POST', {});
    await f.api(path + '/confirm', 'POST', {}, 200, f.verifier.token);
    const first = await Batch.findOne({ ...f.key, batchNumber: 'UNTOUCHED' }).orFail();
    // Hold the first lot so FIFO consumes the second line.
    await f.api('/inventory/batches/' + first._id + '/status', 'PATCH', { requestedStatus: 'BLOCKED', reason: 'Inspection' });
    await f.api((await f.sale(2)) + '/complete', 'POST', {});
    const before = await f.snapshot(), entries = await f.ledger();
    assert.equal(entries[2].batchId.equals(first._id), false);
    await f.api(path + '/reverse', 'POST', reversal, 409);
    assert.equal((await f.api(path)).status, 'CONFIRMED');
    assert.deepEqual(await f.snapshot(), before);
    assert.deepEqual(await f.ledger(), entries);
    assert.equal((await Batch.findById(first._id).orFail()).currentQuantity, 8);
    assert.equal(await AuditLog.countDocuments({ pharmacyId: f.key.pharmacyId, action: 'GRN_REVERSED' }), 0);
    assert.equal((await f.api(balances(f))).onHandQuantity, 13);
  });

  await t.test('A reversal racing a sale cannot remove consumed stock or leave a partial posting', async () => {
    const f = await fixture();
    const path = await f.draft([f.line('REV-RACE', 6)]);
    await f.api(path + '/submit', 'POST', {});
    await f.api(path + '/confirm', 'POST', {}, 200, f.verifier.token);
    const sale = await f.sale(2);
    const [reversed, sold] = await Promise.all([
      post(f, path + '/reverse', f.admin.token, reversal),
      post(f, sale + '/complete')
    ]);
    assert.deepEqual([reversed, sold].sort(), [200, 409]);
    const won = sold === 200;
    assert.equal((await f.api(path)).status, won ? 'CONFIRMED' : 'REVERSED');
    assert.equal((await f.api(sale)).status, won ? 'COMPLETED' : 'DRAFT');
    assert.equal(await SaleItemAllocation.countDocuments({ pharmacyId: f.key.pharmacyId }), won ? 1 : 0);
    assert.deepEqual((await f.ledger()).map(r => r.quantityDelta), [6, won ? -2 : -6]);
    assert.equal((await f.api(balances(f))).onHandQuantity, won ? 4 : 0);
    assert.equal((await f.snapshot())?.sourceVersion, 2);
    await f.availability(won ? 'LOW_AVAILABILITY' : 'OUT_OF_STOCK');
  });

  await t.test('Pending distributor returns reserve the receipt and prevent a reversal', async () => {
    const f = await fixture();
    const path = await f.draft([f.line('RESERVED', 9)]);
    await f.api(path + '/submit', 'POST', {});
    await f.api(path + '/confirm', 'POST', {}, 200, f.verifier.token);
    const lot = await Batch.findOne(f.key).orFail();
    await f.api('/returns', 'POST', { returnType: 'DISTRIBUTOR_RETURN', reason: 'Return reservation',
      items: [{ grnItemId: lot.grnItemId, quantity: 1 }] }, 201);
    await f.api(path + '/reverse', 'POST', reversal, 409);
    assert.equal((await f.api(path)).status, 'CONFIRMED');
    assert.equal((await f.ledger()).length, 1);
    assert.equal((await f.api(balances(f))).onHandQuantity, 9);
    await f.availability('AVAILABLE');
  });
});
