import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import grnRoutes from '../routes/grnRoutes';
import User from '../models/User';
import Pharmacy from '../models/Pharmacy';
import PharmacyUser from '../models/PharmacyUser';
import Role from '../models/Role';
import GRN from '../models/Grn';
import GRNItem from '../models/GrnItem';
import Supplier from '../models/Supplier';
import PurchaseOrder from '../models/PurchaseOrder';
import Batch from '../models/Batch';

const id = () => new mongoose.Types.ObjectId().toString();
const query = <T>(value: T) => {
  const result = Object.assign(Promise.resolve(value), { sort: () => result, session: () => result });
  return result;
};

test('confirmed GRN and purchase history read routes enforce status, scope, permissions and read-only data', async t => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'grn-read-route-test';
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const pharmacyId = id();
  const otherPharmacyId = id();
  const userId = id();
  const supplierId = id();
  const orderId = id();
  const medicineId = id();
  const batchId = id();
  const confirmed = new GRN({ _id: id(), pharmacyId, supplierId, purchaseOrderId: orderId, grnNumber: 'GRN-C', receivedDate: new Date(), confirmedAt: new Date(), status: 'CONFIRMED', inventoryPosted: true });
  const draft = new GRN({ _id: id(), pharmacyId, supplierId, grnNumber: 'GRN-D', receivedDate: new Date(), status: 'DRAFT' });
  const item = new GRNItem({ _id: id(), pharmacyId, grnId: confirmed._id, medicineId, batchId, batchNumber: 'B-1', expiryDate: new Date('2030-01-01'), receivedQuantity: 9, rejectedQuantity: 2, acceptedQuantity: 7 });
  let roleName = 'PHARMACIST';
  const matches = (doc: { toObject(): Record<string, unknown> }, filter: Record<string, unknown>) => Object.entries(filter).every(([key, value]) => String(doc.toObject()[key]) === String(value));
  t.mock.method(User, 'findById', () => Promise.resolve({ _id: userId, id: userId, isActive: true }));
  t.mock.method(Pharmacy, 'findOne', () => Promise.resolve({ _id: pharmacyId }));
  t.mock.method(PharmacyUser, 'findOne', () => Promise.resolve({ roleId: id() }));
  t.mock.method(Role, 'findById', () => Promise.resolve({ name: roleName, permissions: [] }));
  t.mock.method(GRN, 'find', (filter: Record<string, unknown>) => query([confirmed, draft].filter(d => matches(d, filter))));
  t.mock.method(GRN, 'findOne', (filter: Record<string, unknown>) => query([confirmed, draft].find(d => matches(d, filter)) ?? null));
  t.mock.method(GRNItem, 'find', (filter: Record<string, unknown>) => query(matches(confirmed, { _id: filter.grnId, pharmacyId: filter.pharmacyId }) ? [item] : []));
  t.mock.method(Supplier, 'findOne', (filter: Record<string, unknown>) => query(String(filter.pharmacyId) === pharmacyId ? { _id: supplierId, supplierName: 'Supplier' } : null));
  t.mock.method(PurchaseOrder, 'findOne', (filter: Record<string, unknown>) => query(String(filter.pharmacyId) === pharmacyId ? { _id: orderId, purchaseOrderNumber: 'PO-1' } : null));
  t.mock.method(Batch, 'findOne', (filter: Record<string, unknown>) => query(String(filter.pharmacyId) === pharmacyId ? { _id: batchId, batchNumber: 'B-1' } : null));

  const app = express();
  app.use('/api/v1/pharmacies/:pharmacyId/grns', grnRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  const port = (server.address() as { port: number }).port;
  const token = jwt.sign({ userId, pharmacyId }, process.env.JWT_SECRET!, { issuer: 'aidfast-api' });
  const request = async (path: string, options: { token?: string; pharmacy?: string; method?: string; body?: object } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/pharmacies/${options.pharmacy ?? pharmacyId}/grns${path}`, { method: options.method ?? 'GET', headers: { ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}), 'Content-Type': 'application/json' }, body: options.body ? JSON.stringify(options.body) : undefined });
    const text = await response.text();
    let body: { data?: unknown } = {};
    try { body = JSON.parse(text) as { data?: unknown }; } catch { /* Express 404 for unsupported mutation methods. */ }
    return { status: response.status, body };
  };
  const register = await request('/confirmed', { token });
  assert.equal(register.status, 200);
  assert.deepEqual((register.body.data as Array<{ _id: unknown }>).map(x => String(x._id)), [String(confirmed._id)]);
  const details = await request(`/confirmed/${confirmed.id}`, { token });
  assert.equal(details.status, 200);
  const record = details.body.data as Record<string, unknown>;
  assert.equal((record.supplier as { supplierName: string }).supplierName, 'Supplier');
  assert.equal((record.purchaseOrder as { purchaseOrderNumber: string }).purchaseOrderNumber, 'PO-1');
  assert.equal(((record.items as Array<{ receivedQuantity: number; rejectedQuantity: number; acceptedQuantity: number }>)[0]).acceptedQuantity, 7);
  assert.equal((await request('/purchase-history', { token })).status, 200);
  const history = (await request('/purchase-history', { token })).body.data as Array<Record<string, unknown>>;
  assert.equal(history.length, 1);
  assert.equal(((history[0].items as Array<{ batch: { batchNumber: string } }>)[0]).batch.batchNumber, 'B-1');
  assert.equal((await request(`/confirmed/${draft.id}`, { token })).status, 404);
  assert.equal((await request('/confirmed/not-an-id', { token })).status, 400);
  assert.equal((await request('/confirmed', { token, pharmacy: otherPharmacyId })).status, 403);
  assert.equal((await request('/purchase-history', { token, pharmacy: otherPharmacyId })).status, 403);
  assert.equal((await request('/confirmed')).status, 401);
  // STAFF is intentionally allowed grn:read by the M1 role matrix. Use a role
  // with no configured GRN permissions to verify the route permission gate.
  roleName = 'UNPRIVILEGED';
  assert.equal((await request('/confirmed', { token })).status, 403);
  roleName = 'PHARMACIST';
  const before = JSON.stringify(confirmed.toObject());
  assert.equal((await request(`/confirmed/${confirmed.id}`, { token, method: 'POST', body: { status: 'DRAFT' } })).status, 404);
  assert.equal(JSON.stringify(confirmed.toObject()), before);
});
