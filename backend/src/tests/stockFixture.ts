import type { TestContext } from 'node:test';
import returns from '../routes/returnsRoutes';
import safety from '../routes/safetyRoutes';
import dashboard from '../routes/dashboardRoutes';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import mongoose from 'mongoose';
import grns from '../routes/grnRoutes';
import sales from '../routes/salesRoutes';
import medicines from '../routes/medicineRoutes';
import batches from '../routes/batchRoutes';
import publicMedicines from '../routes/publicMedicineRoutes';
import inventory from '../routes/inventoryStatusRoutes';
import adjustments from '../routes/stockAdjustmentRoutes';
import { authenticate, requireSelectedPharmacy } from '../middleware/authMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';
import generateToken from '../utils/generateToken';
import Pharmacy from '../models/Pharmacy';
import settings from '../routes/settingsRoutes';
import PharmacyUser from '../models/PharmacyUser';
import User from '../models/User';
import Role, { type RoleName } from '../models/Role';
import Supplier from '../models/Supplier';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacyMedicine from '../models/PharmacyMedicine';
import Batch from '../models/Batch';
import StockMovement from '../models/StockMovement';
import Snapshot from '../models/PublicAvailabilitySnapshot';

// Unique, disposable loopback database. Never use the application URI.
const id = () => new mongoose.Types.ObjectId();
const route = '/api/v1/pharmacies/:pharmacyId';
const community = '/api/v1/public/medicines';

export async function stockFixture(t: TestContext, localPort: string, day: 10 | 11 | 12 | 16) {
  assert.match(localPort, /^[1-9][0-9]{0,4}$/);
  assert.ok(Number(localPort) <= 65535);
  const name = 'aidfast_d' + day + '_test_' + randomUUID().replace(/-/g, '');
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  const app = express();
  app.use(express.json());
  app.use(route + '/settings', settings);
  app.use(route + '/grns', grns);
  app.use(route + '/sales', sales);
  app.use(route + '/stock-adjustments', adjustments);
  app.use(route + '/inventory', authenticate, requireSelectedPharmacy, matchPharmacyParam, inventory);
  app.use(route + '/medicines', authenticate, requireSelectedPharmacy, matchPharmacyParam, medicines);
  app.use(route + '/batches', authenticate, requireSelectedPharmacy, matchPharmacyParam, batches);
  app.use(route + '/returns', returns);
  app.use('/api/v1', safety, dashboard);
  app.use(community, publicMedicines);
  await mongoose.connect('mongodb://127.0.0.1:' + localPort + '/' + name + '?directConnection=true',
    { serverSelectionTimeoutMS: 7000 });
  t.after(async () => {
    try {
      if (mongoose.connection.db?.databaseName === name) await mongoose.connection.db.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
  assert.ok(hello.setName && hello.isWritablePrimary, 'The test requires a writable replica set');
  for (const model of Object.values(mongoose.models)) await model.init();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;

  async function request(path: string, method = 'GET', token = '', body?: unknown, expected = 200) {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12000)
    });
    const result = await response.json() as { success: boolean; message?: string; data: any };
    assert.equal(response.status, expected, [method, path, response.status, result.message].join(' '));
    assert.equal(result.success, expected < 400);
    return result.data;
  }

  async function fixture(sharedMedicineId?: string) {
    const pharmacy = await Pharmacy.create({ name: 'Test pharmacy', address: 'Test only', status: 'ACTIVE' });
    const pharmacyId = String(pharmacy._id);
    const base = '/api/v1/pharmacies/' + pharmacyId;
    // Public directory approval fields are read from the native collection by Member 6.
    await Pharmacy.collection.updateOne({ _id: pharmacy._id },
      { $set: { isPubliclyVisible: true, publicApprovedAt: new Date() } });
    const supplier = await Supplier.create({ pharmacyId, supplierName: 'Test supplier' });
    async function member(name: RoleName) {
      const role = await Role.findOneAndUpdate({ name }, { $setOnInsert: { description: name } },
        { upsert: true, returnDocument: 'after' });
      const user = await User.create({ fullName: name, email: randomUUID() + '@example.invalid', password: randomUUID() });
      await PharmacyUser.create({ roleId: role._id, userId: user._id, pharmacyId });
      return { id: String(user._id), token: generateToken({ userId: String(user._id), pharmacyId }) };
    }
    const admin = await member('ADMIN');
    const verifier = await member('VERIFIER');
    const code = 'QA' + String(id());
    const drug = sharedMedicineId ? await MedicineCatalog.findById(sharedMedicineId).orFail()
      : await MedicineCatalog.create({ medicineCode: code, medicineName: code,
      category: 'Pharmaceutical Medicines', manufacturer: 'Test manufacturer', packSize: '10 tablets' });
    const medicineId = String(drug._id);
    const key = { pharmacyId, medicineId };
    await PharmacyMedicine.create({ ...key, minimumStockLevel: 5, isPubliclyVisible: true });
    const api = (path: string, method = 'GET', body?: unknown, expected = 200, token = admin.token) =>
      request(base + path, method, token, body, expected);
    const line = (batchNumber: string, receivedQuantity: number, rejectedQuantity = 0) => ({
      medicineId, batchNumber, expiryDate: '2099-12-31', receivedQuantity,
      rejectedQuantity, damagedQuantity: rejectedQuantity, wholesalePrice: '1.00', retailPrice: '2.50',
      unitOfMeasure: 'tablet'
    });
    async function draft(items: ReturnType<typeof line>[], receivedDate = '2025-01-01') {
      const grn = await api('/grns', 'POST', { supplierId: supplier._id, invoiceNumber: randomUUID(),
        receivedDate, items }, 201);
      assert.equal(grn.status, 'DRAFT');
      return '/grns/' + grn._id;
    }
    async function receive(batchNumber: string, qty: number, date?: string) {
      const path = await draft([line(batchNumber, qty)], date);
      await api(path + '/submit', 'POST', {});
      await api(path + '/confirm', 'POST', {}, 200, verifier.token);
      return Batch.findOne({ ...key, batchNumber }).orFail();
    }
    const item = (quantity: number) => ({ medicineId, quantity, unitPrice: 2.5 });
    async function sale(...quantities: number[]) {
      const record = await api('/sales', 'POST', { items: quantities.map(item) }, 201);
      assert.equal(record.status, 'DRAFT');
      return '/sales/' + record._id;
    }
    const snapshot = () => Snapshot.findOne(key).lean();
    const ledger = () => StockMovement.find(key).sort({ _id: 1 }).lean();
    async function availability(status: string | null) {
      const records = await request(community + '/' + medicineId + '/availability');
      if (!status) return assert.deepEqual(records, []);
      assert.equal(records.length, 1);
      const row = records[0];
      assert.deepEqual(Object.keys(row).sort(), ['availabilityStatus', 'lastUpdatedAt', 'medicineId', 'pharmacyId']);
      assert.equal(row.pharmacyId, pharmacyId);
      assert.equal(row.medicineId, medicineId);
      assert.equal(row.availabilityStatus, status);
      const snap = await snapshot();
      assert.equal(snap?.availabilityStatus, status);
      assert.equal(row.lastUpdatedAt, snap?.lastUpdatedAt.toISOString());
      assert.equal(await Snapshot.countDocuments(key), 1);
    }
    return { key, base, admin, verifier, member, api, line, draft, receive, item, sale, snapshot, ledger,
      availability, code: drug.medicineCode, supplierId: supplier._id };
  }

  return { fixture, request, url, id, community };
}
