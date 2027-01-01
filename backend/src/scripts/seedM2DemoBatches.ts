import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { app } from '../server';
import Pharmacy from '../models/Pharmacy';
import PharmacySetting from '../models/PharmacySetting';
import PharmacyUser from '../models/PharmacyUser';
import User from '../models/User';
import Role, { type RoleName } from '../models/Role';
import Supplier from '../models/Supplier';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacyMedicine from '../models/PharmacyMedicine';
import Batch from '../models/Batch';
import { colomboToday } from '../services/eligibleStock';
import { reconcileLedger } from '../utils/reconcileLedger';
import { reconcileAvailability } from '../utils/reconcileAvailability';

const localModes = ['test', 'development'];
export async function startDemoDatabase(port: string) {
  if (!localModes.includes(process.env.NODE_ENV ?? '') || mongoose.connection.readyState !== 0 ||
      !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new Error('Use a fresh, local demo process.');
  }
  const name = 'aidfast_m2_demo_' + randomUUID().replace(/-/g, '');
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + name + '?directConnection=true',
    { serverSelectionTimeoutMS: 8000, autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db!;
  const hello = await db.admin().command({ hello: 1 });
  if (mongoose.connection.host !== '127.0.0.1' || db.databaseName !== name ||
      !['aidfastM2Demo', 'aidfastDay10'].includes(hello.setName) || !hello.isWritablePrimary ||
      (await db.listCollections().toArray()).length !== 0) {
    throw new Error('The demo requires a new disposable local replica set.');
  }
  for (const model of Object.values(mongoose.models)) {
    await model.createCollection();
    await model.createIndexes();
  }
  return seedM2Demo();
}

async function seedM2Demo() {
  // Use the actual HTTP routes for all receipts, sales, holds and adjustments.
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No demo listener');
    const url = 'http://127.0.0.1:' + address.port + '/api/v1';
    async function send(path: string, body: unknown, token?: string, method = 'POST') {
      const response = await fetch(url + path, {
        method, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }
      });
      const payload = await response.json() as { message?: string; token?: string; data?: { _id: string } };
      if (!response.ok) throw new Error(path + ' (' + response.status + ') ' + (payload.message ?? 'Demo setup failed'));
      return payload;
    }

    const today = colomboToday(new Date());
    function date(offset: number) {
      const d = new Date(today + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + offset);
      return d.toISOString().slice(0, 10);
    }
    const accounts: Array<{ email: string; password: string; role: RoleName; pharmacy: string }> = [];
    async function tenant(label: string) {
      const name = 'Demo Pharmacy ' + label;
      const pharmacy = await Pharmacy.create({ name, pharmacyName: name, address: 'Training site ' + label,
        status: 'ACTIVE', isPubliclyVisible: true, publicApprovedAt: new Date() });
      const pharmacyId = String(pharmacy._id);
      await PharmacySetting.create({ pharmacyId, publicAvailabilityEnabled: true });
      const supplier = await Supplier.create({ pharmacyId, supplierName: 'Demo Distributor ' + label });
      async function member(role: RoleName) {
        const record = await Role.findOneAndUpdate({ name: role }, { $setOnInsert: { description: role } },
          { upsert: true, returnDocument: 'after' });
        const email = (label + '.' + role).toLowerCase() + '@example.invalid';
        const password = randomBytes(12).toString('hex');
        const user = await User.create({ email, fullName: 'Demo ' + role + ' ' + label,
          password: await bcrypt.hash(password, 10) });
        await PharmacyUser.create({ pharmacyId, userId: user._id, roleId: record._id });
        const login = await send('/auth/login', { email, password });
        const selected = await send('/auth/select-pharmacy', { pharmacyId }, login.token);
        if (!selected.token) throw new Error('Demo login failed');
        accounts.push({ email, password, role, pharmacy: name });
        return selected.token;
      }
      const admin = await member('ADMIN');
      const verifier = await member('VERIFIER');
      const api = async (path: string, body: unknown, token = admin, method = 'POST') =>
        (await send('/pharmacies/' + pharmacyId + path, body, token, method)).data;
      const link = (medicineId: string, visible = true) => PharmacyMedicine.create({
        pharmacyId, medicineId, minimumStockLevel: 5, isPubliclyVisible: visible
      });
      async function receive(invoice: string, daysAgo: number, items: ReturnType<typeof line>[]) {
        const grn = await api('/grns', { supplierId: supplier._id, invoiceNumber: 'DEMO-' + label + '-' + invoice,
          receivedDate: date(-daysAgo), items });
        const path = '/grns/' + grn!._id;
        await api(path + '/submit', {});
        await api(path + '/confirm', {}, verifier);
      }
      return { pharmacyId, link, member, api, receive };
    }
    function line(medicineId: string, batchNumber: string, receivedQuantity: number, days: number) {
      return { medicineId, batchNumber, receivedQuantity, expiryDate: date(days),
        unitOfMeasure: 'tablet', rejectedQuantity: 0, damagedQuantity: 0, wholesalePrice: '1.00', retailPrice: '2.50' };
    }

    const a = await tenant('North');
    const reviewer = await a.member('PHARMACIST');
    const b = await tenant('South');
    async function product(code: string, name: string, visible = true) {
      const m = await MedicineCatalog.create({ medicineCode: 'DEMO-' + code, genericName: name,
        medicineName: name + ' Tablet 10 mg', brandTradeName: 'Training ' + code, dosageForm: 'Tablet',
        strength: '10 mg', category: 'Pharmaceutical Medicines', manufacturer: 'Demo Labs', packSize: '10 tablets' });
      await a.link(String(m._id), visible);
      return String(m._id);
    }
    const regular = await product('001', 'Sample Amber');
    const low = await product('002', 'Sample Birch');
    const held = await product('003', 'Sample Coral');
    const sold = await product('004', 'Sample Drift');
    const expired = await product('005', 'Sample Elm', false);
    await b.link(regular);
    await a.receive('001', 40, [line(regular, 'LOT-101', 25, 100), line(low, 'LOT-202', 4, 225),
      line(held, 'LOT-303', 12, 300), line(sold, 'LOT-404', 2, 500), line(expired, 'LOT-505', 6, -1)]);
    await a.receive('002', 8, [line(regular, 'LOT-102', 10, 500)]);
    await b.receive('001', 10, [line(regular, 'LOT-101', 3, 500)]);
    const batch = (batchNumber: string) => Batch.findOne({ pharmacyId: a.pharmacyId, batchNumber }).orFail();
    await a.api('/inventory/batches/' + (await batch('LOT-303'))._id + '/status',
      { requestedStatus: 'QUARANTINED', reason: 'Training inspection hold' }, undefined, 'PATCH');
    const sale = await a.api('/sales', { items: [
      { medicineId: regular, quantity: 3, unitPrice: 2.5 }, { medicineId: sold, quantity: 2, unitPrice: 2.5 }
    ] });
    await a.api('/sales/' + sale!._id + '/complete', {});
    const adjust = async (lot: string, delta: number) => {
      const draft = await a.api('/stock-adjustments', { batchId: (await batch(lot))._id,
        adjustmentType: 'STOCK_COUNT', quantityDelta: delta, reason: 'Training shelf count for ' + lot });
      const path = '/stock-adjustments/' + draft!._id;
      await a.api(path + '/submit', {});
      return path;
    };
    const path = await adjust('LOT-101', -2);
    await a.api(path + '/approve', {}, reviewer);
    await a.api(path + '/post', { expectedQuantity: 22 });
    await adjust('LOT-202', 1);
    for (const { pharmacyId } of [a, b]) {
      const ledger = await reconcileLedger(pharmacyId);
      const snapshots = await reconcileAvailability(pharmacyId);
      if (!ledger.consistent || snapshots.current !== snapshots.checked || snapshots.failed) {
        throw new Error('Demo inventory failed verification');
      }
    }
    return { accounts, north: a.pharmacyId, south: b.pharmacyId, regular, low, held, sold, expired };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

if (require.main === module) {
  console.error('Use npm run demo:m2 to start a disposable training database.');
  process.exitCode = 1;
}
