import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

// Routes & Middleware
import dashboardRoutes from '../routes/dashboardRoutes';
import inventoryStatusRoutes from '../routes/inventoryStatusRoutes';
import stockAdjustmentRoutes from '../routes/stockAdjustmentRoutes';
import communityRequestRoutes from '../routes/communityRequestRoutes';
import medicineRequestRoutes from '../routes/medicineRequestRoutes';
import errorHandler from '../middleware/errorHandler';

// Models & Utils
import User from '../models/User';
import Pharmacy from '../models/Pharmacy';
import PharmacyUser from '../models/PharmacyUser';
import Role from '../models/Role';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import Alert from '../models/Alert';
import RequestRecipient from '../models/RequestRecipient';
import MedicineAvailabilityRequest from '../models/MedicineAvailabilityRequest';
import PharmacyRequestResponse from '../models/PharmacyRequestResponse';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';
import StockMovement from '../models/StockMovement';
import { encryptPhone } from '../utils/phoneEncryption';
import { ROLE_PERMISSIONS, PERMISSIONS } from '../config/permissions';

const newId = () => new mongoose.Types.ObjectId().toString();
const JWT_TEST_SECRET = 'aidfast-sprint4-security-test-secret-2026';

const createTestServer = async (app: express.Express) => {
    const pipeName = process.platform === 'win32'
        ? `\\\\.\\pipe\\aidfast-s4-${Date.now()}-${Math.floor(Math.random() * 100000)}`
        : `/tmp/aidfast-s4-${Date.now()}-${Math.floor(Math.random() * 100000)}.sock`;

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(pipeName, resolve));

    const request = (
        path: string,
        method = 'GET',
        body?: unknown,
        token?: string | null
    ) => {
        return new Promise<{ status: number; contentType: string; body: any }>((resolve, reject) => {
            const req = http.request(
                {
                    socketPath: pipeName,
                    path,
                    method,
                    headers: {
                        'Content-Type': 'application/json',
                        ...(token ? { Authorization: `Bearer ${token}` } : {})
                    }
                },
                (res) => {
                    let raw = '';
                    res.on('data', (chunk) => { raw += chunk; });
                    res.on('end', () => {
                        let parsed: any = raw;
                        try { parsed = JSON.parse(raw); } catch { /* keep string */ }
                        resolve({
                            status: res.statusCode || 500,
                            contentType: String(res.headers['content-type'] || ''),
                            body: parsed
                        });
                    });
                }
            );
            req.on('error', reject);
            if (body !== undefined) req.write(JSON.stringify(body));
            req.end();
        });
    };

    const close = () => new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });

    return { request, close };
};

const makeQuery = <T>(value: T) => {
    const q: any = Promise.resolve(value);
    q.select = () => q;
    q.sort = () => q;
    q.limit = () => q;
    q.skip = () => q;
    q.lean = () => Promise.resolve(value);
    q.populate = () => q;
    return q;
};

test('AidFast Sprint 4 Day 16 — Full Auth, Role, PII & Tenant Security Regression', async (t) => {
    const prevJwtSecret = process.env.JWT_SECRET;
    const prevPhoneKey = process.env.PHONE_ENCRYPTION_KEY;
    process.env.JWT_SECRET = JWT_TEST_SECRET;
    process.env.PHONE_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

    t.after(() => {
        if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = prevJwtSecret;
        if (prevPhoneKey === undefined) delete process.env.PHONE_ENCRYPTION_KEY;
        else process.env.PHONE_ENCRYPTION_KEY = prevPhoneKey;
    });

    const pharmacyA = newId();
    const pharmacyB = newId();
    const medicineId = newId();
    const batchId = newId();
    const routedRequestId = newId();
    const unroutedRequestId = newId();

    const adminUserId = newId();
    const pharmacistUserId = newId();
    const staffUserId = newId();
    const verifierUserId = newId();

    const adminRoleId = newId();
    const pharmacistRoleId = newId();
    const staffRoleId = newId();
    const verifierRoleId = newId();

    const users = [
        { _id: adminUserId, id: adminUserId, fullName: 'Admin A', isActive: true },
        { _id: pharmacistUserId, id: pharmacistUserId, fullName: 'Pharmacist A', isActive: true },
        { _id: staffUserId, id: staffUserId, fullName: 'Staff A', isActive: true },
        { _id: verifierUserId, id: verifierUserId, fullName: 'Verifier A', isActive: true }
    ];

    const roles = [
        { _id: adminRoleId, id: adminRoleId, name: 'ADMIN', permissions: [] },
        { _id: pharmacistRoleId, id: pharmacistRoleId, name: 'PHARMACIST', permissions: [] },
        { _id: staffRoleId, id: staffRoleId, name: 'STAFF', permissions: [] },
        { _id: verifierRoleId, id: verifierRoleId, name: 'VERIFIER', permissions: [] }
    ];

    const memberships = [
        { userId: adminUserId, pharmacyId: pharmacyA, roleId: adminRoleId, isActive: true },
        { userId: pharmacistUserId, pharmacyId: pharmacyA, roleId: pharmacistRoleId, isActive: true },
        { userId: staffUserId, pharmacyId: pharmacyA, roleId: staffRoleId, isActive: true },
        { userId: verifierUserId, pharmacyId: pharmacyA, roleId: verifierRoleId, isActive: true }
    ];

    const samplePhone = '+94700000099';
    const encryptedPhone = encryptPhone(samplePhone);

    // Model Doubles
    t.mock.method(User, 'findById', (id: any) =>
        Promise.resolve(users.find((u) => String(u._id) === String(id)) || null)
    );
    t.mock.method(Pharmacy, 'findOne', (filter: any) =>
        Promise.resolve({ _id: filter._id, id: filter._id, status: 'ACTIVE' })
    );
    t.mock.method(PharmacyUser, 'findOne', (filter: any) =>
        Promise.resolve(
            memberships.find(
                (m) =>
                    String(m.userId) === String(filter.userId) &&
                    String(m.pharmacyId) === String(filter.pharmacyId) &&
                    m.isActive
            ) || null
        )
    );
    t.mock.method(Role, 'findById', (id: any) =>
        Promise.resolve(roles.find((r) => String(r._id) === String(id)) || null)
    );

    t.mock.method(Batch, 'find', () => makeQuery([]));
    t.mock.method(PharmacyMedicine, 'find', () => makeQuery([]));
    t.mock.method(PharmacyMedicine, 'countDocuments', () => Promise.resolve(0));
    t.mock.method(PharmacySetting, 'findOne', () => makeQuery({ lowStockThreshold: 10, expiryAlertMonths: [12, 9, 6] }));
    t.mock.method(Alert, 'countDocuments', () => Promise.resolve(0));
    t.mock.method(PublicAvailabilitySnapshot, 'findOne', () => makeQuery(null));
    t.mock.method(PharmacyRequestResponse, 'find', () => makeQuery([]));
    t.mock.method(StockMovement, 'find', () => makeQuery([]));
    t.mock.method(StockMovement, 'countDocuments', () => Promise.resolve(0));

    t.mock.method(RequestRecipient, 'find', (filter: any) => {
        if (String(filter.pharmacyId) === pharmacyA) {
            return makeQuery([{
                _id: newId(),
                requestId: routedRequestId,
                pharmacyId: pharmacyA,
                deliveryStatus: 'SENT',
                contactStatus: 'PENDING'
            }]);
        }
        return makeQuery([]);
    });

    t.mock.method(RequestRecipient, 'findOne', (filter: any) => {
        if (String(filter.requestId) === routedRequestId && String(filter.pharmacyId) === pharmacyA) {
            return Promise.resolve({
                _id: newId(),
                requestId: routedRequestId,
                pharmacyId: pharmacyA,
                deliveryStatus: 'SENT'
            });
        }
        return Promise.resolve(null);
    });

    t.mock.method(MedicineAvailabilityRequest, 'findById', (id: any) =>
        makeQuery(
            String(id) === routedRequestId
                ? {
                    id: routedRequestId,
                    _id: routedRequestId,
                    medicineName: 'Demo Amoxicillin',
                    preferredBrandTradeName: '',
                    strength: '500mg',
                    dosageForm: 'Capsule',
                    additionalDetails: '',
                    contactPreference: 'PHONE',
                    phoneEncrypted: encryptedPhone,
                    requestStatus: 'ROUTED',
                    submittedAt: new Date()
                }
                : null
        )
    );

    t.mock.method(MedicineAvailabilityRequest, 'findOne', () => makeQuery(null));

    // Express app mounting routers directly (tests defense-in-depth inside each router)
    const app = express();
    app.use(express.json());
    app.use('/api/v1', dashboardRoutes);
    app.use('/api/v1', communityRequestRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/inventory', inventoryStatusRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/stock-adjustments', stockAdjustmentRoutes);
    app.use('/api/v1/public/medicine-requests', medicineRequestRoutes);
    app.use(errorHandler);

    const { request, close } = await createTestServer(app);
    t.after(async () => { await close(); });

    const adminToken = jwt.sign({ userId: adminUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const pharmacistToken = jwt.sign({ userId: pharmacistUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const staffToken = jwt.sign({ userId: staffUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const verifierToken = jwt.sign({ userId: verifierUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const unselectedToken = jwt.sign({ userId: pharmacistUserId }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const expiredToken = jwt.sign({ userId: adminUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api', expiresIn: '-10s' });
    const wrongIssuerToken = jwt.sign({ userId: adminUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'rogue-issuer' });

    
    // 1. AUTHENTICATION REGRESSION (401 INVALID_TOKEN)
    
    await t.test('TC-S4-01: Missing JWT rejected (401) across dashboard, community-requests, and stock-adjustments', async () => {
        for (const p of [
            `/api/v1/pharmacies/${pharmacyA}/dashboard/overview`,
            `/api/v1/pharmacies/${pharmacyA}/community-requests`,
            `/api/v1/pharmacies/${pharmacyA}/stock-adjustments`
        ]) {
            const res = await request(p, 'GET', undefined, null);
            assert.equal(res.status, 401, `Expected 401 on ${p}`);
        }
    });

    await t.test('TC-S4-02: Forged JWT rejected (401 INVALID_TOKEN)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/dashboard/overview`, 'GET', undefined, 'forged.jwt.value');
        assert.equal(res.status, 401);
        assert.equal(res.body.code, 'INVALID_TOKEN');
    });

    await t.test('TC-S4-03: Expired JWT rejected (401 INVALID_TOKEN)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/dashboard/overview`, 'GET', undefined, expiredToken);
        assert.equal(res.status, 401);
        assert.equal(res.body.code, 'INVALID_TOKEN');
    });

    await t.test('TC-S4-04: Wrong-issuer JWT rejected (401 INVALID_TOKEN)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/dashboard/overview`, 'GET', undefined, wrongIssuerToken);
        assert.equal(res.status, 401);
        assert.equal(res.body.code, 'INVALID_TOKEN');
    });

    // 2. DASHBOARD ROUTES TENANT ISOLATION
    
    await t.test('TC-S4-05: Unselected JWT rejected on dashboard/overview (400 PHARMACY_SELECTION_REQUIRED)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/dashboard/overview`, 'GET', undefined, unselectedToken);
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'PHARMACY_SELECTION_REQUIRED');
    });

    await t.test('TC-S4-06: Cross-pharmacy URL rejected on dashboard/overview (403 CROSS_PHARMACY_ACCESS_DENIED)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyB}/dashboard/overview`, 'GET', undefined, pharmacistToken);
        assert.equal(res.status, 403);
        assert.equal(res.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');
    });

    await t.test('TC-S4-07: Authorized tenant retrieves dashboard/overview (200)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/dashboard/overview`, 'GET', undefined, staffToken);
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
    });

    await t.test('TC-S4-07A: Stock movement feed enforces tenant access and date validation', async () => {
        const base = `/api/v1/pharmacies/${pharmacyA}/stock-movements`;
        const anonymous = await request(base, 'GET', undefined, null);
        assert.equal(anonymous.status, 401);
        const crossTenant = await request(`/api/v1/pharmacies/${pharmacyB}/stock-movements`, 'GET', undefined, pharmacistToken);
        assert.equal(crossTenant.status, 403);
        const invalidDate = await request(`${base}?from=2027-02-30`, 'GET', undefined, staffToken);
        assert.equal(invalidDate.status, 400);
        const authorized = await request(`${base}?limit=5&from=2026-01-01`, 'GET', undefined, staffToken);
        assert.equal(authorized.status, 200);
        assert.equal(authorized.body.success, true);
        assert.deepEqual(authorized.body.data, []);
    });

    
    // 3. INVENTORY STATUS ROUTES DEFENSE-IN-DEPTH (EXPOSES S4-SEC-01)
   
    await t.test('TC-S4-08 [S4-SEC-01]: inventoryStatusRoutes mounted directly rejects missing JWT (401)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/inventory/availability/${medicineId}`, 'GET', undefined, null);
        assert.equal(res.status, 401, `Expected 401 from self-protected router, got ${res.status} (${res.body?.code})`);
    });

    await t.test('TC-S4-09 [S4-SEC-01]: inventoryStatusRoutes mounted directly rejects unselected JWT (400 PHARMACY_SELECTION_REQUIRED)', async () => {
        const res = await request(`/api/v1/pharmacies/${pharmacyA}/inventory/availability/${medicineId}`, 'GET', undefined, unselectedToken);
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'PHARMACY_SELECTION_REQUIRED');
    });

    await t.test('TC-S4-10 [S4-SEC-01]: inventoryStatusRoutes mounted directly rejects cross-pharmacy PATCH (403 CROSS_PHARMACY_ACCESS_DENIED)', async () => {
        const res = await request(
            `/api/v1/pharmacies/${pharmacyB}/inventory/batches/${batchId}/status`,
            'PATCH',
            { requestedStatus: 'BLOCKED', reason: 'Cross-tenant test' },
            pharmacistToken
        );
        assert.equal(res.status, 403);
        assert.equal(res.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');
    });

    
    // 4. STOCK ADJUSTMENT REGRESSION GUARD (DEF-01)
    
    await t.test('TC-S4-11 [DEF-01]: stockAdjustmentRoutes mounted directly rejects unauth (401), unselected (400), and cross-pharmacy (403)', async () => {
        const unauth = await request(`/api/v1/pharmacies/${pharmacyA}/stock-adjustments`, 'GET', undefined, null);
        assert.equal(unauth.status, 401);

        const unselected = await request(`/api/v1/pharmacies/${pharmacyA}/stock-adjustments`, 'GET', undefined, unselectedToken);
        assert.equal(unselected.status, 400);
        assert.equal(unselected.body.code, 'PHARMACY_SELECTION_REQUIRED');

        const crossTenant = await request(`/api/v1/pharmacies/${pharmacyB}/stock-adjustments`, 'GET', undefined, pharmacistToken);
        assert.equal(crossTenant.status, 403);
        assert.equal(crossTenant.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');
    });

    
    // 5. COMMUNITY REQUESTS PII & RESPONSE RBAC REGRESSION (S4-SEC-02 / S4-SEC-03)
    
    await t.test('TC-S4-12 [S4-SEC-03]: Decrypted requester phone visible to ADMIN/PHARMACIST only; null for STAFF/VERIFIER', async () => {
        const adminRes = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests`, 'GET', undefined, adminToken);
        assert.equal(adminRes.status, 200);
        assert.equal(adminRes.body.requests[0].phone, samplePhone);
        assert.equal(adminRes.body.requests[0].hasResponded, false);

        const pharmRes = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests`, 'GET', undefined, pharmacistToken);
        assert.equal(pharmRes.status, 200);
        assert.equal(pharmRes.body.requests[0].phone, samplePhone);

        const staffRes = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests`, 'GET', undefined, staffToken);
        assert.equal(staffRes.status, 200);
        assert.equal(staffRes.body.requests[0].phone, null, 'STAFF must NOT see decrypted requester phone numbers');

        const verifierRes = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests`, 'GET', undefined, verifierToken);
        assert.equal(verifierRes.status, 200);
        assert.equal(verifierRes.body.requests[0].phone, null, 'VERIFIER must NOT see decrypted requester phone numbers');
    });

    await t.test('TC-S4-13: STAFF and VERIFIER blocked from responding to community requests (403 PERMISSION_DENIED)', async () => {
        const body = { responseStatus: 'AVAILABLE', responseMessage: 'In stock' };
        const staffRes = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests/${routedRequestId}/responses`, 'POST', body, staffToken);
        assert.equal(staffRes.status, 403);
        assert.equal(staffRes.body.code, 'PERMISSION_DENIED');

        const verifierRes = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests/${routedRequestId}/responses`, 'POST', body, verifierToken);
        assert.equal(verifierRes.status, 403);
        assert.equal(verifierRes.body.code, 'PERMISSION_DENIED');
    });

    await t.test('TC-S4-14: Unrouted foreign requestId and cross-pharmacy POST responses blocked (403)', async () => {
        const body = { responseStatus: 'AVAILABLE', responseMessage: 'Test' };
        const crossTenant = await request(`/api/v1/pharmacies/${pharmacyB}/community-requests/${routedRequestId}/responses`, 'POST', body, pharmacistToken);
        assert.equal(crossTenant.status, 403);
        assert.equal(crossTenant.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');

        const unrouted = await request(`/api/v1/pharmacies/${pharmacyA}/community-requests/${unroutedRequestId}/responses`, 'POST', body, pharmacistToken);
        assert.equal(unrouted.status, 403);
    });

    
    // 6. PUBLIC MEDICINE REQUEST & TRACKING ANTI-ENUMERATION
    
    await t.test('TC-S4-15: REFERENCE_ONLY submission rejects phone numbers (400)', async () => {
        const res = await request('/api/v1/public/medicine-requests', 'POST', {
            medicineName: 'Paracetamol 500mg',
            requestDestination: 'NEARBY_PARTICIPATING_PHARMACIES',
            preferredTownArea: 'Colombo',
            contactPreference: 'REFERENCE_ONLY',
            phone: '+94700000001'
        }, null);
        assert.equal(res.status, 400);
    });

    await t.test('TC-S4-16: PHONE contact submission requires explicit consentAccepted: true (400)', async () => {
        const res = await request('/api/v1/public/medicine-requests', 'POST', {
            medicineName: 'Paracetamol 500mg',
            requestDestination: 'NEARBY_PARTICIPATING_PHARMACIES',
            preferredTownArea: 'Colombo',
            contactPreference: 'PHONE',
            phone: '+94700000001',
            consentAccepted: false
        }, null);
        assert.equal(res.status, 400);
    });

    await t.test('TC-S4-17: Public tracking rejects missing credentials (400)', async () => {
        const res = await request('/api/v1/public/medicine-requests/track', 'POST', { requestReference: 'REQ-1' }, null);
        assert.equal(res.status, 400);
    });

    await t.test('TC-S4-18: Public tracking returns uniform 404 for unknown ref and invalid token (no enumeration)', async () => {
        const res1 = await request('/api/v1/public/medicine-requests/track', 'POST', {
            requestReference: 'REQ-UNKNOWN-001',
            trackingToken: 'bad-token-1'
        }, null);
        const res2 = await request('/api/v1/public/medicine-requests/track', 'POST', {
            requestReference: 'REQ-KNOWN-002',
            trackingToken: 'wrong-token-2'
        }, null);
        assert.equal(res1.status, 404);
        assert.equal(res2.status, 404);
        assert.equal(res1.body.message, res2.body.message);
    });

    // 7. RBAC PERMISSION CATALOGUE INTEGRITY
    
    await t.test('TC-S4-19: ROLE_PERMISSIONS contains valid keys and excludes stale community-requests:read', () => {
        const validKeys = new Set<string>(['*', ...Object.values(PERMISSIONS)]);
        for (const [role, entry] of Object.entries(ROLE_PERMISSIONS)) {
            for (const perm of entry.permissions) {
                assert.ok(validKeys.has(perm), `Role ${role} contains unknown permission "${perm}"`);
            }
            assert.ok(!entry.permissions.includes('community-requests:read'), `Role ${role} must not use stale community-requests:read`);
        }
    });
});
