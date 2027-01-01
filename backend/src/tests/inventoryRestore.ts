import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';

// A scoped recovery rehearsal for synthetic fixtures only. Never load a production URI.
export async function exerciseRestore(pharmacy: string, medicine: string, expected: number) {
  const source = mongoose.connection;
  assert.equal(source.host, '127.0.0.1');
  assert.match(source.name, /^aidfast_d16_test_[a-f0-9]{32}$/);
  const pharmacyId = new mongoose.Types.ObjectId(pharmacy);
  const medicineId = new mongoose.Types.ObjectId(medicine);
  const name = 'aidfast_restore_' + randomUUID().replace(/-/g, '');
  const folder = await mkdtemp(join(tmpdir(), 'aidfast-inventory-'));
  const location = join(folder, 'inventory.bson');
  const target = source.getClient().db(name);
  const { BSON } = mongoose.mongo;
  const models = ['Pharmacy', 'Supplier', 'MedicineCatalog', 'PharmacyMedicine', 'GRN', 'GRNItem',
    'Batch', 'StockMovement', 'Sale', 'SaleItem', 'SaleItemAllocation', 'Return', 'ReturnItem',
    'StockAdjustment', 'DamagedStock', 'PublicAvailabilitySnapshot', 'AuditLog'];
  const collections = models.map(key => {
    const model = Object.values(mongoose.models).find(m => m.modelName.toLowerCase() === key.toLowerCase());
    assert.ok(model, key);
    return { key, name: model.collection.name };
  });
  try {
    const backup = await source.transaction(async session => {
      const data = [];
      for (const entry of collections) {
        const where = entry.key === 'MedicineCatalog' ? { _id: medicineId }
          : entry.key === 'Pharmacy' ? { _id: pharmacyId } : { pharmacyId };
        const docs = await source.db!.collection(entry.name).find(where, { session }).sort({ _id: 1 }).toArray();
        assert.ok(docs.length > 0, 'Empty fixture collection ' + entry.key);
        data.push({ ...entry, docs });
      }
      return data;
    }, { readConcern: { level: 'snapshot' } });
    const file = BSON.serialize({ collections: backup });
    await writeFile(location, file, { flag: 'wx', mode: 0o600 });
    const bytes = await readFile(location);
    assert.deepEqual(bytes, file);
    assert.throws(() => BSON.deserialize(bytes.subarray(0, bytes.length - 1)));
    const restored = BSON.deserialize(bytes).collections as typeof backup;
    assert.equal(restored.length, collections.length);
    assert.deepEqual(await target.listCollections().toArray(), []);
    for (const { name: collection, docs, key } of restored) {
      const destination = target.collection(collection);
      await destination.insertMany(docs);
      const indexes = await source.db!.collection(collection).indexes();
      for (const ix of indexes) {
        if (ix.name === '_id_') continue;
        await destination.createIndex(ix.key, {
          name: ix.name, ...(ix.unique && { unique: true }), ...(ix.sparse && { sparse: true }),
          ...(ix.partialFilterExpression && { partialFilterExpression: ix.partialFilterExpression })
        });
      }
      assert.equal((await destination.indexes()).length, indexes.length);
      const readBack = await destination.find().sort({ _id: 1 }).toArray();
      const original = backup.find(group => group.key === key)!;
      assert.deepEqual(BSON.serialize({ docs: readBack }), BSON.serialize({ docs: original.docs }), key);
    }
    const key = { pharmacyId, medicineId };
    const ledger = await target.collection('stockMovements').find(key).sort({ occurredAt: 1, _id: 1 }).toArray();
    let balance = 0;
    for (const row of ledger) {
      assert.equal(row.quantityBefore, balance);
      balance += row.quantityDelta;
      assert.equal(row.quantityAfter, balance);
    }
    assert.equal(balance, expected);
    assert.equal((await target.collection('batches').findOne(key))?.currentQuantity, expected);
    assert.equal((await target.collection('publicAvailabilitySnapshots').findOne(key))?.availabilityStatus, 'AVAILABLE');
    const approval = await target.collection('stockAdjustments').findOne({ pharmacyId });
    assert.equal(String(approval?.postedMovementId), String(ledger[ledger.length - 1]._id));
    assert.equal(await target.collection('auditLogs').countDocuments({ pharmacyId, action: 'STOCK_ADJUSTMENT_POSTED' }), 1);
    await assert.rejects(target.collection('stockMovements').insertOne({ ...ledger[0], _id: new mongoose.Types.ObjectId() }),
      { code: 11000 });
  } finally {
    await rm(folder, { recursive: true, force: true });
    if (target.databaseName === name && name !== source.name) await target.dropDatabase();
  }
}
