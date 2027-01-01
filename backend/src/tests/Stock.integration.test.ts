import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import Batch from '../models/Batch';
import StockMovement from '../models/StockMovement';
import Snapshot from '../models/PublicAvailabilitySnapshot';
import Sale from '../models/Sale';
import SaleItemAllocation from '../models/SaleItemAllocation';
import { stockPostingService } from '../services/stockPostingService';
import { stockFixture } from './stockFixture';

// Use a fresh database on a loopback replica set only. No app .env or Atlas URI.
const localPort = process.env.AIDFAST_DAY10_LOCAL_PORT;
test('AID-63 | authenticated GRN, stock ledger, FIFO sales and public availability', {
  skip: localPort === undefined ? 'Run npm run test:day10 in backend for a disposable replica set' : false,
  timeout: 120000
}, async t => {
  const { fixture, request, url, id, community } = await stockFixture(t, localPort!, 10);

  await t.test('Only independent confirmation posts accepted units once, including a fully rejected line', async () => {
    const f = await fixture();
    const grn = await f.draft([f.line('A', 12, 2), f.line('REJECTED', 4, 4)]);
    assert.equal(await Batch.countDocuments(f.key), 0);
    assert.equal((await f.api(grn + '/submit', 'POST', {})).status, 'PENDING_VERIFICATION');
    await f.api(grn + '/confirm', 'POST', {}, 403);
    assert.equal((await f.ledger()).length, 0);
    assert.equal(await f.snapshot(), null);
    const done = await f.api(grn + '/confirm', 'POST', {}, 200, f.verifier.token);
    assert.equal(done.status, 'CONFIRMED');
    assert.equal(done.inventoryPosted, true);
    await f.api(grn + '/confirm', 'POST', {}, 409, f.verifier.token);
    const lots = await Batch.find(f.key);
    assert.equal(lots.length, 1);
    assert.deepEqual([lots[0].initialQuantity, lots[0].currentQuantity], [10, 10]);
    const movements = await f.ledger();
    assert.equal(movements.length, 1);
    const m = movements[0];
    assert.deepEqual([m.movementType, m.quantityBefore, m.quantityDelta, m.quantityAfter, String(m.referenceId),
      String(m.performedBy)], ['GRN_RECEIPT', 0, 10, 10, String(lots[0].grnItemId), f.verifier.id]);
    await f.availability('AVAILABLE');
    assert.equal((await f.snapshot())?.sourceVersion, 1);
  });

  await t.test('FIFO preview and draft preserve 18, sale takes 10 + 3, retry stays at 5, final sale leaves 0', async () => {
    const f = await fixture();
    // Insert in reverse receipt order to catch accidental allocation by insertion time.
    const newer = await f.receive('B', 8, '2025-02-01');
    const older = await f.receive('A', 10, '2025-01-01');
    const path = await f.sale(13);
    const preview = await f.api('/sales/preview?medicineId=' + f.key.medicineId + '&quantity=13');
    assert.equal(preview.previewOnly, true);
    const planned = [[String(older._id), 10], [String(newer._id), 3]];
    const pairs = (rows: { batchId: string; quantity: number }[]) => rows.map(r => [r.batchId, r.quantity]);
    assert.deepEqual(pairs(preview.allocations), planned);
    assert.equal((await f.ledger()).length, 2);
    assert.equal((await Batch.findById(newer._id))?.currentQuantity, 8);
    await f.availability('AVAILABLE');
    assert.equal((await f.api(path + '/complete', 'POST', {})).status, 'COMPLETED');
    const detail = await f.api(path);
    assert.deepEqual(pairs(detail.items[0].allocations).sort(), planned.sort());
    assert.equal((await f.api('/batches/' + older._id)).batchStatus, 'DEPLETED');
    assert.equal((await f.api('/batches/' + newer._id)).currentQuantity, 5);
    await f.availability('LOW_AVAILABILITY');
    const beforeRetry = await f.snapshot();
    await f.api(path + '/complete', 'POST', {});
    assert.deepEqual(await f.snapshot(), beforeRetry);
    assert.equal((await f.ledger()).length, 4);
    assert.equal(await SaleItemAllocation.countDocuments({ pharmacyId: f.key.pharmacyId }), 2);
    await f.api((await f.sale(5)) + '/complete', 'POST', {});
    await f.availability('OUT_OF_STOCK');
    const movements = await f.ledger();
    assert.equal(movements.length, 5);
    assert.equal((await f.snapshot())?.sourceVersion, 5);
    for (const lot of [older, newer]) {
      let balance = 0;
      for (const m of movements.filter(m => m.batchId.equals(lot._id))) {
        assert.equal(m.quantityBefore, balance);
        balance += m.quantityDelta;
        assert.equal(m.quantityAfter, balance);
        assert.ok(balance >= 0);
      }
      const final = await Batch.findById(lot._id).orFail();
      assert.deepEqual([balance, final.currentQuantity, final.batchStatus], [0, 0, 'DEPLETED']);
      await assert.rejects(stockPostingService.post({ ...f.key, batchId: String(lot._id), performedById: f.verifier.id,
        movementType: 'GRN_RECEIPT', quantityDelta: lot.initialQuantity, referenceType: 'GRN_ITEM',
        referenceId: String(lot.grnItemId), idempotencyKey: randomUUID() }), /already|confirmed/i);
    }
  });

  await t.test('Second sale line cannot oversell, first line, ledger, allocations and snapshot all roll back', async () => {
    const f = await fixture();
    const lot = await f.receive('SMALL', 4);
    const before = await f.snapshot();
    await f.api('/sales', 'POST', { items: [f.item(1.5)] }, 400);
    const path = await f.sale(3, 2);
    await f.api(path + '/complete', 'POST', {}, 409);
    assert.equal((await f.api(path)).status, 'DRAFT');
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 4);
    assert.equal((await f.ledger()).length, 1);
    assert.equal(await SaleItemAllocation.countDocuments({ pharmacyId: f.key.pharmacyId }), 0);
    assert.deepEqual(await f.snapshot(), before);
    await f.availability('LOW_AVAILABILITY');
  });

  await t.test('Unsafe, expired, quarantined and other-pharmacy lots never supply a sale or inflate public stock', async () => {
    const f = await fixture();
    const other = await fixture();
    const foreign = { pharmacyId: other.key.pharmacyId, medicineId: f.key.medicineId };
    const exclusions = [
      { batchStatus: 'BLOCKED' }, { batchStatus: 'QUARANTINED' }, { safetyStatus: 'UNDER_REVIEW' },
      { safetyStatus: 'MATCHED' }, { expiryDate: new Date('2020-01-01') }, foreign
    ] as const;
    for (const [i, extra] of exclusions.entries()) {
      await Batch.create({ ...f.key, supplierId: i === 5 ? other.supplierId : f.supplierId, grnItemId: id(),
        batchNumber: 'EX-' + i, receivedDate: new Date('2019-01-01'), expiryDate: new Date('2099-01-01'),
        initialQuantity: 40, currentQuantity: 40, unitOfMeasure: 'tablet', ...extra });
    }
    const good = await f.receive('OK', 2);
    await request(f.base + '/batches', 'GET', '', undefined, 401);
    await request(f.base + '/sales', 'GET', other.admin.token, undefined, 403);
    await other.api('/batches/' + good._id, 'GET', undefined, 404);
    await f.api('/sales/preview?medicineId=' + f.key.medicineId + '&quantity=3', 'GET', undefined, 400);
    await f.api((await f.sale(2)) + '/complete', 'POST', {});
    assert.equal(await Batch.countDocuments({ currentQuantity: 40, medicineId: f.key.medicineId }), 6);
    assert.equal(await StockMovement.countDocuments(foreign), 0);
    assert.equal(await Snapshot.countDocuments(foreign), 0);
    await f.availability('OUT_OF_STOCK');
  });

  await t.test('Competing sales for the last three units commit exactly once', async () => {
    const f = await fixture();
    const lot = await f.receive('LAST', 3);
    const a = await f.sale(3);
    const b = await f.sale(3);
    const statuses = await Promise.all([a, b].map(async path => {
      const res = await fetch(url + f.base + path + '/complete', { method: 'POST',
        headers: { Authorization: 'Bearer ' + f.admin.token }, signal: AbortSignal.timeout(12000) });
      await res.text();
      return res.status;
    }));
    assert.deepEqual(statuses.sort(), [200, 409]);
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 0);
    assert.equal(await Sale.countDocuments({ pharmacyId: f.key.pharmacyId, status: 'COMPLETED' }), 1);
    assert.equal((await f.ledger()).length, 2);
    assert.equal((await f.snapshot())?.sourceVersion, 2);
    await f.availability('OUT_OF_STOCK');
  });

  await t.test('Threshold, link visibility, search and pharmacy opt-out apply without another sale', async () => {
    const f = await fixture();
    const path = '/medicines/' + f.key.medicineId;
    const search = () => request(community + '?q=' + f.code);
    await f.receive('PUBLIC', 6);
    await f.availability('AVAILABLE');
    assert.equal((await search()).length, 1);
    await f.api(path, 'PATCH', { minimumStockLevel: 6 });
    await f.availability('LOW_AVAILABILITY');
    await f.api(path + '/visibility', 'PATCH', { isPubliclyVisible: false });
    await f.availability(null);
    assert.deepEqual(await search(), []);
    await f.api(path + '/visibility', 'PATCH', { isPubliclyVisible: true });
    await f.availability('LOW_AVAILABILITY');
    await f.api('/settings', 'PUT', { publicAvailabilityEnabled: false });
    assert.equal((await f.api('/inventory/availability/' + f.key.medicineId)).isPubliclyVisible, false);
    await f.availability(null);
    assert.deepEqual(await search(), []);
    await f.api((await f.sale(1)) + '/complete', 'POST', {});
    await f.availability(null);
    await f.api('/settings', 'PUT', { publicAvailabilityEnabled: true });
    await f.availability('LOW_AVAILABILITY');
    await f.api(path, 'DELETE');
    await f.availability(null);
    assert.equal((await f.ledger()).length, 2);
  });

  await t.test('Draft, submission and independent approval preserve stock until one explicit posting', async () => {
    const f = await fixture();
    const lot = await f.receive('ADJ', 7);
    const reviewer = await f.member('PHARMACIST');
    const request = await f.api('/stock-adjustments', 'POST', { batchId: lot._id, adjustmentType: 'STOCK_COUNT',
      quantityDelta: -2, reason: 'Test physical recount' }, 201);
    assert.equal(request.approvalStatus, 'DRAFT');
    const path = '/stock-adjustments/' + request._id;
    await f.api(path + '/post', 'POST', {}, 409);
    await f.api(path + '/submit', 'POST', {});
    await f.api(path + '/approve', 'POST', {}, 403);
    await f.api(path + '/approve', 'POST', {}, 200, reviewer.token);
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 7);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    assert.equal((await f.api(path + '/post', 'POST', {}, 200, reviewer.token)).applied, true);
    assert.equal((await f.api(path + '/post', 'POST', {}, 200, reviewer.token)).applied, false);
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 5);
    assert.deepEqual((await f.ledger()).map(m => m.quantityDelta), [7, -2]);
    await f.availability('LOW_AVAILABILITY');
    assert.equal((await f.snapshot())?.sourceVersion, 2);
  });

  await t.test('Blocking a lot hides its stock immediately and release restores it without a quantity movement', async () => {
    const f = await fixture();
    const lot = await f.receive('HOLD', 9);
    const path = '/inventory/batches/' + lot._id + '/status';
    const update = (requestedStatus: string) => f.api(path, 'PATCH', { requestedStatus, reason: 'Test inspection' });
    await update('BLOCKED');
    await f.availability('OUT_OF_STOCK');
    await f.api('/sales/preview?medicineId=' + f.key.medicineId + '&quantity=1', 'GET', undefined, 400);
    await update('ACTIVE');
    await f.availability('AVAILABLE');
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 9);
    assert.equal((await f.ledger()).length, 1);
    assert.equal((await f.api('/inventory/availability/' + f.key.medicineId)).sourceVersion, 3);
  });

  await t.test('A failed snapshot write rolls back GRN confirmation and a retry posts exactly once', async ctx => {
    const f = await fixture();
    const doc = await f.draft([f.line('RETRY', 10)]);
    await f.api(doc + '/submit', 'POST', {});
    // Inject only the write failure. The router, transaction, batch and ledger writes are real.
    const write = ctx.mock.method(Snapshot, 'findOneAndUpdate', () => {
      throw new InventoryWorkflowError('Simulated snapshot failure', 503);
    });
    try {
      await f.api(doc + '/confirm', 'POST', {}, 503, f.verifier.token);
    } finally {
      write.mock.restore();
    }
    assert.equal((await f.api(doc)).status, 'PENDING_VERIFICATION');
    assert.equal(await Batch.countDocuments(f.key), 0);
    assert.equal((await f.ledger()).length, 0);
    assert.equal(await f.snapshot(), null);
    await f.api(doc + '/confirm', 'POST', {}, 200, f.verifier.token);
    assert.equal((await f.ledger()).length, 1);
    await f.availability('AVAILABLE');
  });

  await t.test('Refresh handles expired stock, rejects a foreign medicine and leaves the ledger intact', async () => {
    const f = await fixture();
    const other = await fixture();
    const lot = await f.receive('DATED', 11);
    const path = '/inventory/availability/' + f.key.medicineId + '/refresh';
    await other.api(path, 'POST', {}, 404);
    await f.api(path, 'POST', {}, 403, f.verifier.token);
    await f.availability('AVAILABLE');
    // Simulate a printed expiry date passing without any new physical movement.
    await Batch.updateOne({ _id: lot._id, ...f.key }, { expiryDate: new Date('2020-01-01') });
    const refreshed = await f.api(path, 'POST', {});
    assert.equal(refreshed.availabilityStatus, 'OUT_OF_STOCK');
    await f.availability('OUT_OF_STOCK');
    assert.equal((await f.ledger()).length, 1);
    assert.equal((await Batch.findById(lot._id))?.currentQuantity, 11);
    assert.equal(await Snapshot.countDocuments({ pharmacyId: other.key.pharmacyId }), 0);
  });

  await t.test('An independent rejection records a reason and cannot be posted', async () => {
    const f = await fixture();
    const lot = await f.receive('REJECT', 6);
    const reviewer = await f.member('PHARMACIST');
    const adjustment = await f.api('/stock-adjustments', 'POST', { batchId: lot._id, adjustmentType: 'OTHER',
      quantityDelta: -6, reason: 'Test rejected write' }, 201);
    const path = '/stock-adjustments/' + adjustment._id;
    await f.api(path + '/submit', 'POST', {});
    const result = await f.api(path + '/reject', 'POST', { comment: 'Count verified' }, 200, reviewer.token);
    assert.equal(result.reviewComment, 'Count verified');
    const saved = (await f.api('/stock-adjustments')).find((row: { _id: string }) => row._id === adjustment._id);
    assert.equal(saved.rejectionReason, 'Count verified');
    await f.api(path + '/post', 'POST', {}, 409);
    assert.equal((await f.ledger()).length, 1);
    assert.equal((await f.snapshot())?.sourceVersion, 1);
    await f.availability('AVAILABLE');
  });
});
