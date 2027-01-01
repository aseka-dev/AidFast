import test from 'node:test';
import assert from 'node:assert/strict';
import AuditLog from '../models/AuditLog';
import Batch from '../models/Batch';
import StockAdjustment from '../models/StockAdjustment';
import SaleItemAllocation from '../models/SaleItemAllocation';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import { stockFixture } from './stockFixture';

const port = process.env.AIDFAST_DAY12_LOCAL_PORT;

test('M2 Day 12 | M4 stock adjustment workflow with a real ledger', {
  skip: port === undefined ? 'Run npm run test:day12 for a temporary replica set' : false, timeout: 120000
}, async t => {
  const { fixture, request, url, id } = await stockFixture(t, port!, 12);
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const path = '/stock-adjustments';
  const body = (batchId: unknown, quantityDelta: number) =>
    ({ batchId, quantityDelta, adjustmentType: 'STOCK_COUNT', reason: 'Shelves recounted' });
  async function draft(f: Fixture, lot: { _id: unknown }, delta: number) {
    const record = await f.api(path, 'POST', body(lot._id, delta), 201);
    assert.equal(record.approvalStatus, 'DRAFT');
    return path + '/' + record._id;
  }
  async function approve(f: Fixture, link: string, reviewer: string) {
    await f.api(link + '/submit', 'POST', {});
    const reviewed = await f.api(link + '/approve', 'POST', {}, 200, reviewer);
    assert.equal(reviewed.approvalStatus, 'APPROVED');
    assert.equal(reviewed.postedMovementId, undefined);
  }
  const history = (f: Fixture, link: string) => AuditLog.find({ pharmacyId: f.key.pharmacyId,
    entity: 'StockAdjustment', entityId: link.split('/').pop() }).sort({ _id: 1 }).lean();
  const qty = async (lot: { _id: unknown }) => (await Batch.findById(lot._id).orFail()).currentQuantity;
  async function send(f: Fixture, uri: string, token: string, method = 'GET', payload?: object) {
    const response = await fetch(url + f.base + uri, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: payload && JSON.stringify(payload), signal: AbortSignal.timeout(12000)
    });
    return { status: response.status, result: await response.json() as {
      data: Array<{ _id: string }>; pagination: { page: number; limit: number; total: number }
    } };
  }

  await t.test('Only the creator submits. A different authorized reviewer approves. A double post writes once.', async () => {
    const f = await fixture();
    const lot = await f.receive('DOUBLE', 12);
    const reviewer = await f.member('PHARMACIST');
    const link = await draft(f, lot, -7);
    await f.api(link + '/submit', 'POST', {}, 403, reviewer.token);
    await f.api(link + '/approve', 'POST', {}, 409, reviewer.token);
    await f.api(link + '/submit', 'POST', {});
    await f.api(link + '/reject', 'POST', { comment: 'Self review' }, 403);
    await f.api(link + '/approve', 'POST', {}, 403);
    await f.api(link + '/post', 'POST', {}, 409);
    await f.api(link + '/approve', 'POST', {}, 200, reviewer.token);
    const ready = await f.api(link);
    assert.equal(ready.status, 'APPROVED');
    assert.equal(ready.approvedBy, reviewer.id);
    assert.equal(ready.batchId, String(lot._id));
    assert.equal(ready.batch.medicineId.medicineName, f.code);
    assert.equal(ready.batch.currentQuantity, 12);
    assert.equal(ready.posting, null);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    const posts = await Promise.all([reviewer.token, f.admin.token].map(token =>
      f.api(link + '/post', 'POST', { expectedQuantity: 12 }, 200, token)));
    assert.deepEqual(posts.map(p => p.applied).sort(), [false, true]);
    assert.equal(posts[0].movementId, posts[1].movementId);
    for (const result of posts) assert.deepEqual([result.quantityBefore, result.quantityAfter], [12, 5]);
    const saved = await f.api(link);
    assert.equal(saved.status, 'POSTED');
    assert.equal(saved.approvalStatus, 'APPROVED');
    assert.equal(saved.posting._id, posts[0].movementId);
    assert.equal(saved.posting.quantityBefore, 12);
    assert.equal(saved.posting.quantityAfter, 5);
    assert.equal(saved.posting.performedBy, posts[0].applied ? reviewer.id : f.admin.id);
    const events = await history(f, link);
    assert.deepEqual(events.map(row => row.action), ['CREATED', 'SUBMITTED', 'APPROVED', 'POSTED']
      .map(suffix => 'STOCK_ADJUSTMENT_' + suffix));
    assert.deepEqual(events.map(row => String(row.userId)), [f.admin.id, f.admin.id, reviewer.id, saved.posting.performedBy]);
    assert.deepEqual((await f.ledger()).map(row => row.quantityDelta), [12, -7]);
    assert.equal((await f.snapshot())?.sourceVersion, 2);
    await f.availability('LOW_AVAILABILITY');
    assert.equal((await f.api(path + '?status=APPROVED')).length, 0);
    assert.equal((await f.api(path + '?status=POSTED'))[0]._id, ready._id);
    await f.api((await f.sale(2)) + '/complete', 'POST', {});
    const replay = await f.api(link + '/post', 'POST', { expectedQuantity: 12 });
    assert.deepEqual([replay.applied, replay.quantityBefore, replay.quantityAfter, await qty(lot)], [false, 12, 5, 3]);
    assert.equal((await history(f, link)).length, 4);
  });

  await t.test('Invalid quantities, state injection and a blank rejection never reach the ledger', async () => {
    const f = await fixture();
    const lot = await f.receive('VALIDATE', 7);
    for (const delta of [0, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      await f.api(path, 'POST', body(lot._id, delta), 400);
    }
    await f.api(path, 'POST', body(lot._id, -8), 409);
    await f.api(path, 'POST', { ...body(lot._id, 1), approvalStatus: 'APPROVED' }, 400);
    await f.api(path, 'POST', { ...body(lot._id, 1), reason: '   ' }, 400);
    await f.api(path + '?status=bad', 'GET', undefined, 400);
    await f.api(path + '?limit=101', 'GET', undefined, 400);
    await f.api(path + '/broken', 'GET', undefined, 400);
    assert.equal((await f.api(path)).length, 0);
    const reviewer = await f.member('PHARMACIST');
    const link = await draft(f, lot, 2);
    await f.api(link + '/submit', 'POST', {});
    await f.api(link + '/reject', 'POST', { comment: '  ' }, 400, reviewer.token);
    await f.api(link + '/approve', 'POST', { quantityDelta: 100 }, 400, reviewer.token);
    await f.api(link + '/reject', 'POST', { comment: '  Count was correct  ' }, 200, reviewer.token);
    const saved = await f.api(link);
    assert.equal(saved.rejectionReason, 'Count was correct');
    assert.equal(saved.rejectedBy, reviewer.id);
    await f.api(link + '/approve', 'POST', {}, 409, reviewer.token);
    await f.api(link + '/post', 'POST', {}, 409);
    assert.equal((await history(f, link))[2].action, 'STOCK_ADJUSTMENT_REJECTED');
    assert.equal((await f.ledger()).length, 1);
    assert.equal(await qty(lot), 7);
  });

  await t.test('No foreign batches, adjustments or permissions leak through M4 list, detail or action routes', async () => {
    const f = await fixture(), other = await fixture();
    const staff = await f.member('STAFF');
    const lot = await f.receive('LOCAL', 9);
    const link = await draft(f, lot, -1);
    await request(f.base + link, 'GET', '', undefined, 401);
    await request(f.base + link, 'GET', other.admin.token, undefined, 403);
    await other.api(link, 'GET', undefined, 404);
    await other.api(path, 'POST', body(lot._id, 1), 404);
    await other.api(path, 'POST', { ...body(lot._id, 1), pharmacyId: f.key.pharmacyId }, 400);
    assert.deepEqual(await other.api(path + '?batchId=' + lot._id), []);
    assert.equal((await f.api(link, 'GET', undefined, 200, staff.token)).batch.batchNumber, 'LOCAL');
    await f.api(path, 'POST', body(lot._id, 1), 403, staff.token);
    for (const action of ['submit', 'approve', 'reject', 'post']) {
      const payload = action === 'reject' ? { comment: 'Denied' } : {};
      await f.api(link + '/' + action, 'POST', payload, 403, staff.token);
      await other.api(link + '/' + action, 'POST', payload, 404);
    }
    assert.equal((await f.api(link)).status, 'DRAFT');
    assert.equal((await history(f, link)).length, 1);
  });

  await t.test('History pagination can reach an old pending request beyond the first hundred rows', async () => {
    const f = await fixture(), lot = await f.receive('PAGE', 10);
    const link = await draft(f, lot, -1);
    await f.api(link + '/submit', 'POST', {});
    await StockAdjustment.insertMany(Array.from({ length: 100 }, (_, i) => ({
      ...body(lot._id, 1), adjustmentNumber: 'PAGE-' + i, createdBy: f.admin.id, pharmacyId: f.key.pharmacyId
    })));
    const response = await send(f, path + '?batchId=' + lot._id + '&page=11&limit=10', f.admin.token);
    assert.equal(response.status, 200);
    assert.deepEqual(response.result.pagination, { page: 11, limit: 10, total: 101 });
    assert.equal(response.result.data[0]._id, link.split('/').pop());
    assert.equal((await f.api(path + '?status=PENDING')).length, 1);
    assert.deepEqual(await f.api(path + '?batchId=' + id()), []);
  });

  await t.test('Two competing reviewers can commit only one decision', async () => {
    const f = await fixture(), lot = await f.receive('REVIEW', 9);
    const link = await draft(f, lot, 3);
    await f.api(link + '/submit', 'POST', {});
    const a = await f.member('PHARMACIST'), b = await f.member('PHARMACIST');
    const results = await Promise.all([
      send(f, link + '/approve', a.token, 'POST', {}),
      send(f, link + '/reject', b.token, 'POST', { comment: 'Repeat count' })
    ]);
    assert.deepEqual(results.map(x => x.status).sort(), [200, 409]);
    const record = await f.api(link);
    assert.equal(record.status, results[0].status === 200 ? 'APPROVED' : 'REJECTED');
    assert.ok(Boolean(record.approvedBy) !== Boolean(record.rejectedBy));
    assert.equal((await history(f, link)).length, 3);
    assert.equal((await f.ledger()).length, 1);
  });

  await t.test('A sale invalidates the displayed balance. A stale or excessive deduction cannot post.', async () => {
    const f = await fixture(), lot = await f.receive('CHANGED', 10);
    const reviewer = await f.member('PHARMACIST');
    const link = await draft(f, lot, -5);
    await approve(f, link, reviewer.token);
    await f.api((await f.sale(3)) + '/complete', 'POST', {});
    await f.api(link + '/post', 'POST', { expectedQuantity: 10 }, 409);
    assert.equal((await f.api(link)).batch.currentQuantity, 7);
    await f.api((await f.sale(5)) + '/complete', 'POST', {});
    await f.api(link + '/post', 'POST', { expectedQuantity: 2 }, 409);
    assert.equal((await f.api(link)).status, 'APPROVED');
    assert.equal(await qty(lot), 2);
    assert.equal((await history(f, link)).length, 3);
    assert.equal((await f.snapshot())?.sourceVersion, 3);
  });

  await t.test('A failed audit aborts approval and the entire stock transaction. Retrying produces a single receipt.', async t => {
    const f = await fixture(), lot = await f.receive('ATOMIC', 6);
    const reviewer = await f.member('PHARMACIST');
    const link = await draft(f, lot, -2);
    await f.api(link + '/submit', 'POST', {});
    const fail = () => t.mock.method(AuditLog, 'create', async () => {
      throw new InventoryWorkflowError('Simulated audit failure', 503);
    });
    const denied = fail();
    try { await f.api(link + '/approve', 'POST', {}, 503, reviewer.token); }
    finally { denied.mock.restore(); }
    assert.equal((await f.api(link)).status, 'PENDING');
    await f.api(link + '/approve', 'POST', {}, 200, reviewer.token);
    const failed = fail();
    try { await f.api(link + '/post', 'POST', {}, 503); }
    finally { failed.mock.restore(); }
    assert.equal((await f.api(link)).postedMovementId, undefined);
    assert.equal(await qty(lot), 6);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    assert.equal((await f.ledger()).length, 1);
    assert.equal((await history(f, link)).length, 3);
    await f.availability('AVAILABLE');
    await f.api(link + '/post', 'POST', { expectedQuantity: 6 });
    assert.equal((await f.ledger()).length, 2);
    assert.equal((await history(f, link)).length, 4);
    await f.availability('LOW_AVAILABILITY');
  });

  await t.test('A damaged approval record cannot bypass independent review through central posting', async () => {
    const f = await fixture(), lot = await f.receive('REVIEWER', 8);
    const link = await draft(f, lot, -3);
    const record = await f.api(link);
    await StockAdjustment.updateOne({ _id: record._id },
      { $set: { approvalStatus: 'APPROVED', approvedBy: lot._id, approvedAt: new Date() } });
    await f.api(link + '/post', 'POST', {}, 409);
    await StockAdjustment.updateOne({ _id: record._id },
      { $set: { approvedBy: f.admin.id, submittedAt: new Date() } });
    await f.api(link + '/post', 'POST', {}, 409);
    assert.equal(await qty(lot), 8);
    assert.equal((await f.ledger()).length, 1);
  });

  await t.test('Positive adjustments restore depleted stock. Quarantined returns stay excluded from sale.', async () => {
    const f = await fixture(), lot = await f.receive('RETURN', 6);
    const reviewer = await f.member('PHARMACIST');
    const sale = await f.sale(6);
    await f.api(sale + '/complete', 'POST', {});
    const link = await draft(f, lot, 3);
    await approve(f, link, reviewer.token);
    const result = await f.api(link + '/post', 'POST', { expectedQuantity: 0 });
    assert.equal(result.batchStatus, 'ACTIVE');
    await f.availability('LOW_AVAILABILITY');
    const allocation = await SaleItemAllocation.findOne({ pharmacyId: f.key.pharmacyId, batchId: lot._id }).orFail();
    const returned = await f.api('/returns', 'POST', { returnType: 'CUSTOMER_RETURN',
      reason: 'Synthetic return', saleId: sale.split('/').pop(),
      items: [{ saleItemAllocationId: allocation._id, quantity: 2 }] }, 201);
    assert.equal(returned.items[0].disposition, 'QUARANTINE');
    await f.api('/inventory/batches/' + lot._id + '/status', 'PATCH',
      { requestedStatus: 'QUARANTINED', reason: 'Inspect return' });
    await f.api('/returns/' + returned._id + '/confirm', 'POST',
      { decision: 'APPROVE', dispositions: { [returned.items[0]._id]: 'RESTOCK_APPROVED' } }, 200, reviewer.token);
    const plus = await draft(f, lot, 4);
    await approve(f, plus, reviewer.token);
    const receipt = await f.api(plus + '/post', 'POST', { expectedQuantity: 5 });
    assert.equal(receipt.batchStatus, 'QUARANTINED');
    const balances = await f.api('/inventory/balances/' + f.key.medicineId);
    assert.deepEqual([balances.onHandQuantity, balances.saleableQuantity, balances.excludedQuantity], [9, 0, 9]);
    assert.deepEqual((await f.ledger()).map(m => m.quantityDelta), [6, -6, 3, 2, 4]);
    await f.availability('OUT_OF_STOCK');
  });
});
