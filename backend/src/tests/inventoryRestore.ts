import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { inventoryModels, checkInventoryIndexes } from '../utils/checkInventoryIndexes';
import { inspectLedger } from '../utils/reconcileLedger';
import { availabilityStatusFromQuantity, isEligibleLot } from '../services/eligibleStock';

const { BSON } = mongoose.mongo;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const entries = Object.entries(inventoryModels).map(([key, model]) => ({ key, name: model.collection.name }));
const indexesOf = async (db: NonNullable<typeof mongoose.connection.db>, name: string) =>
  (await db.collection(name).indexes()).filter(ix => ix.name !== '_id_').map(ix => ({
    key: ix.key, name: ix.name, unique: Boolean(ix.unique), sparse: Boolean(ix.sparse),
    ...(ix.partialFilterExpression && { partialFilterExpression: ix.partialFilterExpression })
  })).sort((a, b) => String(a.name).localeCompare(String(b.name)));

async function capture(pharmacyId: mongoose.Types.ObjectId) {
  const source = mongoose.connection;
  const db = source.db!;
  const check = await checkInventoryIndexes(db);
  assert.deepEqual(check.issues, []);
  const indexes = await Promise.all(entries.map(e => indexesOf(db, e.name)));
  const collections = await source.transaction(async session => {
    const ledger = await inspectLedger(String(pharmacyId), session);
    assert.deepEqual(ledger.issues, []);
    const medicineIds = await inventoryModels.PharmacyMedicine.distinct('medicineId', { pharmacyId }).session(session);
    assert.ok(medicineIds.length);
    const result = [];
    for (const [position, entry] of entries.entries()) {
      const where = entry.key === 'MedicineCatalog' ? { _id: { $in: medicineIds } }
        : entry.key === 'Pharmacy' ? { _id: pharmacyId } : { pharmacyId };
      const docs = await db.collection(entry.name).find(where, { session }).sort({ _id: 1 }).toArray();
      if (entry.key === 'Pharmacy') assert.equal(docs.length, 1);
      if (entry.key === 'MedicineCatalog') assert.equal(docs.length, medicineIds.length);
      result.push({ ...entry, indexes: indexes[position], docs });
    }
    return result;
  }, { readConcern: { level: 'snapshot' } });
  assert.deepEqual(await Promise.all(entries.map(e => indexesOf(db, e.name))), indexes);
  return BSON.serialize({ version: 1, pharmacyId, collections });
}

function decode(bytes: Uint8Array, checksum: string, pharmacyId: mongoose.Types.ObjectId) {
  assert.equal(digest(bytes), checksum, 'Inventory archive checksum mismatch');
  const archive = BSON.deserialize(bytes);
  assert.equal(archive.version, 1);
  assert.equal(String(archive.pharmacyId), String(pharmacyId));
  const collections = archive.collections as Array<{
    name: string; key: string; indexes: Awaited<ReturnType<typeof indexesOf>>; docs: mongoose.mongo.Document[];
  }>;
  assert.deepEqual(collections.map(({ key, name }) => ({ key, name })), entries);
  const medicines = new Set(collections.find(e => e.key === 'PharmacyMedicine')!.docs.map(d => String(d.medicineId)));
  for (const { key, docs } of collections) {
    for (const doc of docs) {
      if (key === 'MedicineCatalog') assert.ok(medicines.has(String(doc._id)));
      else assert.equal(String(key === 'Pharmacy' ? doc._id : doc.pharmacyId), String(pharmacyId));
    }
  }
  return collections;
}

// Synthetic inventory rehearsal only. Neither database name nor URI comes from user input.
export async function exerciseRestore(pharmacy: string, medicine: string, expected: number,
  counts?: { lots: number; medicines: number; movementCount: number }) {
  const source = mongoose.connection;
  assert.equal(source.host, '127.0.0.1');
  assert.match(source.name, /^aidfast_(d16_test|m2_demo)_[a-f0-9]{32}$/);
  const pharmacyId = new mongoose.Types.ObjectId(pharmacy);
  const medicineId = new mongoose.Types.ObjectId(medicine);
  const name = 'aidfast_restore_' + randomUUID().replace(/-/g, '');
  const target = source.getClient().db(name);
  const folder = await mkdtemp(join(tmpdir(), 'aidfast-inventory-'));
  const location = join(folder, 'inventory.bson');
  let created = false;
  try {
    const bytes = await capture(pharmacyId);
    const hash = digest(bytes);
    await writeFile(location, bytes, { flag: 'wx', mode: 0o600 });
    const file = await readFile(location);
    assert.throws(() => decode(file.subarray(0, file.length - 1), hash, pharmacyId), /checksum/);
    const corrupt = Buffer.from(file);
    corrupt[Math.floor(corrupt.length / 2)] ^= 1;
    assert.throws(() => decode(corrupt, hash, pharmacyId), /checksum/);
    assert.throws(() => decode(file, hash, new mongoose.Types.ObjectId()), assert.AssertionError);
    const groups = decode(file, hash, pharmacyId);
    assert.deepEqual(await target.listCollections().toArray(), []);
    for (const { name: collection, docs, indexes } of groups) {
      const destination = await target.createCollection(collection);
      created = true;
      for (const { key, ...options } of indexes) await destination.createIndex(key, options);
      if (docs.length) await destination.insertMany(docs);
      assert.deepEqual(await indexesOf(target, collection), indexes);
      const restored = await destination.find().sort({ _id: 1 }).toArray();
      assert.deepEqual(BSON.serialize({ docs: restored }), BSON.serialize({ docs }), collection);
    }
    assert.deepEqual((await checkInventoryIndexes(target)).issues, []);
    const db = (key: keyof typeof inventoryModels) => target.collection(inventoryModels[key].collection.name);
    const batches = await db('Batch').find({ pharmacyId }).toArray();
    const links = await db('PharmacyMedicine').find({ pharmacyId }).toArray();
    let movementCount = 0;
    for (const lot of batches) {
      const ledger = await db('StockMovement').find({ pharmacyId, batchId: lot._id, medicineId: lot.medicineId })
        .sort({ occurredAt: 1, _id: 1 }).toArray();
      assert.equal(ledger[0]?.movementType, 'GRN_RECEIPT');
      let balance = 0;
      for (const row of ledger) {
        assert.equal(row.quantityBefore, balance);
        balance += row.quantityDelta;
        assert.equal(row.quantityAfter, balance);
        assert.ok(Number.isSafeInteger(balance) && balance >= 0);
        movementCount++;
      }
      assert.equal(lot.currentQuantity, balance);
    }
    assert.equal(await db('StockMovement').countDocuments(), movementCount);
    for (const link of links) {
      const lots = batches.filter(b => String(b.medicineId) === String(link.medicineId));
      const now = new Date();
      const saleable = lots.filter(lot => isEligibleLot({
        pharmacyId: pharmacy, medicineId: String(link.medicineId), currentQuantity: lot.currentQuantity,
        batchStatus: lot.batchStatus, safetyStatus: lot.safetyStatus, expiryDate: lot.expiryDate
      }, now)).reduce((sum, lot) => sum + lot.currentQuantity, 0);
      const snapshot = await db('PublicAvailabilitySnapshot').findOne({ pharmacyId, medicineId: link.medicineId });
      assert.equal(snapshot?.availabilityStatus, availabilityStatusFromQuantity(saleable, link.minimumStockLevel));
    }
    const key = { pharmacyId, medicineId };
    assert.equal(batches.filter(b => String(b.medicineId) === medicine)
      .reduce((sum, lot) => sum + lot.currentQuantity, 0), expected);
    assert.equal((await db('PublicAvailabilitySnapshot').findOne(key))?.availabilityStatus, 'AVAILABLE');
    const approvals = await db('StockAdjustment').find({ pharmacyId, postedMovementId: { $exists: true } }).toArray();
    assert.ok(approvals.length);
    for (const approval of approvals) {
      assert.ok(await db('StockMovement').findOne({ pharmacyId, _id: approval.postedMovementId,
        movementType: 'ADJUSTMENT', batchId: approval.batchId, referenceId: approval._id }));
    }
    assert.equal(await db('AuditLog').countDocuments({ pharmacyId, action: 'STOCK_ADJUSTMENT_POSTED' }), approvals.length);
    const receipt = await db('StockMovement').findOne({ ...key, movementType: 'GRN_RECEIPT' });
    assert.ok(receipt);
    await assert.rejects(db('StockMovement').insertOne({ ...receipt, _id: new mongoose.Types.ObjectId() }), { code: 11000 });
    if (counts) assert.deepEqual({ lots: batches.length, medicines: links.length, movementCount }, counts);
  } finally {
    try {
      if (created && target.databaseName === name && name !== source.name) await target.dropDatabase();
    } finally { await rm(folder, { recursive: true, force: true }); }
  }
}
