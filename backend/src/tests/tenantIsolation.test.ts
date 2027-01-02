import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type Response, type NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

// Routes & Middleware
import authRoutes from '../routes/authRoutes';
import pharmacyRoutes from '../routes/pharmacyRoutes';
import settingsRoutes from '../routes/settingsRoutes';
import userRoutes from '../routes/userRoutes';
import supplierRoutes from '../routes/supplierRoutes';
import purchaseOrderRoutes from '../routes/purchaseOrderRoutes';
import grnRoutes from '../routes/grnRoutes';
import salesRoutes from '../routes/salesRoutes';
import returnsRoutes from '../routes/returnsRoutes';
import medicineRoutes from '../routes/medicineRoutes';
import batchRoutes from '../routes/batchRoutes';
import stockAdjustmentRoutes from '../routes/stockAdjustmentRoutes';
import alertRoutes from '../routes/alertRoutes';
import safetyRoutes from '../routes/safetyRoutes';
import communityRequestRoutes from '../routes/communityRequestRoutes';
import { authenticate, requireSelectedPharmacy, type AuthRequest } from '../middleware/authMiddleware';
import matchPharmacyParam from '../middleware/matchPharmacyParam';
import errorHandler from '../middleware/errorHandler';

// Models
import User from '../models/User';
import Pharmacy from '../models/Pharmacy';
import PharmacyUser from '../models/PharmacyUser';
import Role from '../models/Role';
import AuditLog from '../models/AuditLog';
import PharmacySetting from '../models/PharmacySetting';
import Batch from '../models/Batch';
import PharmacyMedicine from '../models/PharmacyMedicine';

const newId = () => new mongoose.Types.ObjectId().toString();

const JWT_TEST_SECRET = 'aidfast-isolation-test-secret-2026';

// Tenants
const pharmacyA = newId();
const pharmacyB = newId();
const pharmacyInactive = newId();
const pharmacyOrphanRole = newId();

// Users
const multiUserId = newId(); // PHARMACIST in A, STAFF in B, orphaned role in pharmacyOrphanRole
const staffOnlyUserId = newId(); // STAFF in A only
const pharmacyBMemberUserId = newId(); // STAFF in B only

// Roles
const pharmacistRoleId = newId();
const staffRoleId = newId();

// Foreign resources (belonging strictly to Pharmacy B)
const foreignMembershipId = newId();
const foreignBatchId = newId();
const foreignMedicineId = newId();
const foreignNoticeId = newId();
const foreignMatchId = newId();

// Helper to spawn in-memory Express server via named pipe (Windows) or Unix socket
const createTestServer = async (app: express.Express) => {
    const pipeName = process.platform === 'win32'
        ? `\\\\.\\pipe\\aidfast-iso-${Date.now()}-${Math.floor(Math.random() * 100000)}`
        : `/tmp/aidfast-iso-${Date.now()}-${Math.floor(Math.random() * 100000)}.sock`;

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(pipeName, resolve));

    const request = (
        path: string,
        method = 'GET',
        body?: unknown,
        token?: string | null
    ) => {
        return new Promise<{ status: number; contentType: string; body: any }>((resolve, reject) => {
            const reqHeaders: Record<string, string> = {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            };

            const req = http.request(
                {
                    socketPath: pipeName,
                    path,
                    method,
                    headers: reqHeaders
                },
                (res) => {
                    let data = '';
                    res.on('data', (chunk) => { data += chunk; });
                    res.on('end', () => {
                        let parsed: any = data;
                        try {
                            parsed = JSON.parse(data);
                        } catch {
                            // keep raw string so HTML error responses are caught by assertions
                        }
                        resolve({
                            status: res.statusCode || 500,
                            contentType: String(res.headers['content-type'] || ''),
                            body: parsed
                        });
                    });
                }
            );

            req.on('error', reject);
            if (body !== undefined) {
                req.write(JSON.stringify(body));
            }
            req.end();
        });
    };

    const close = () => new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });

    return { request, close };
};

// Chainable mongoose-like query helper
const makeQuery = <T>(value: T) => {
    const q: any = Promise.resolve(value);
    q.populate = () => q;
    q.select = () => q;
    q.sort = () => q;
    q.limit = () => q;
    q.lean = () => Promise.resolve(value);
    q.session = () => q;
    return q;
};

// Minimal mock filter evaluator for AuditLog.find()
const matchesFilter = (doc: Record<string, any>, filter: Record<string, any>): boolean => {
    for (const [key, expected] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(expected)) {
            if (!expected.some((branch) => matchesFilter(doc, branch))) {
                return false;
            }
            continue;
        }
        if (String(doc[key]) !== String(expected)) {
            return false;
        }
    }
    return true;
};

test('AidFast Cross-Tenant Penetration & Pharmacy Switching Suite (Sprint 3 Day 13)', async (t) => {
    const originalSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = JWT_TEST_SECRET;

    t.after(() => {
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    // In-memory fixtures
    const pharmacies: any[] = [
        { _id: pharmacyA, id: pharmacyA, name: 'Pharmacy Alpha', status: 'ACTIVE', address: '1 Alpha Rd', contactNumber: '0111111111', email: 'a@aidfast.lk' },
        { _id: pharmacyB, id: pharmacyB, name: 'Pharmacy Beta', status: 'ACTIVE', address: '2 Beta Rd', contactNumber: '0222222222', email: 'b@aidfast.lk' },
        { _id: pharmacyInactive, id: pharmacyInactive, name: 'Pharmacy Closed', status: 'INACTIVE', address: '3 Closed Rd', contactNumber: '0333333333', email: 'c@aidfast.lk' },
        { _id: pharmacyOrphanRole, id: pharmacyOrphanRole, name: 'Pharmacy Orphan', status: 'ACTIVE', address: '4 Orphan Rd', contactNumber: '0444444444', email: 'd@aidfast.lk' }
    ];

    const users: any[] = [
        { _id: multiUserId, id: multiUserId, fullName: 'Multi Tenant User', email: 'multi@aidfast.lk', isActive: true },
        { _id: staffOnlyUserId, id: staffOnlyUserId, fullName: 'Staff Alpha', email: 'staff-a@aidfast.lk', isActive: true },
        { _id: pharmacyBMemberUserId, id: pharmacyBMemberUserId, fullName: 'Staff Beta', email: 'staff-b@aidfast.lk', isActive: true }
    ];

    const roles: any[] = [
        { _id: pharmacistRoleId, id: pharmacistRoleId, name: 'PHARMACIST', permissions: [] },
        { _id: staffRoleId, id: staffRoleId, name: 'STAFF', permissions: [] }
    ];

    const memberships: any[] = [
        { _id: newId(), id: newId(), userId: multiUserId, pharmacyId: pharmacyA, roleId: pharmacistRoleId, isActive: true },
        { _id: newId(), id: newId(), userId: multiUserId, pharmacyId: pharmacyB, roleId: staffRoleId, isActive: true },
        { _id: newId(), id: newId(), userId: multiUserId, pharmacyId: pharmacyInactive, roleId: staffRoleId, isActive: true },
        { _id: newId(), id: newId(), userId: multiUserId, pharmacyId: pharmacyOrphanRole, roleId: newId(), isActive: true }, // orphaned roleId
        { _id: newId(), id: newId(), userId: staffOnlyUserId, pharmacyId: pharmacyA, roleId: staffRoleId, isActive: true },
        { _id: foreignMembershipId, id: foreignMembershipId, userId: pharmacyBMemberUserId, pharmacyId: pharmacyB, roleId: staffRoleId, isActive: true }
    ];

    const settingsStore = new Map<string, any>([
        [pharmacyA, { _id: newId(), id: newId(), pharmacyId: pharmacyA, timezone: 'Asia/Colombo', lowStockThreshold: 10, publicAvailabilityEnabled: true, expiryAlertMonths: [12, 9, 6], dateFormat: 'DD MMM YYYY', currency: 'LKR — Sri Lankan Rupee' }],
        [pharmacyB, { _id: newId(), id: newId(), pharmacyId: pharmacyB, timezone: 'Asia/Colombo', lowStockThreshold: 5, publicAvailabilityEnabled: false, expiryAlertMonths: [12, 9, 6], dateFormat: 'DD MMM YYYY', currency: 'LKR — Sri Lankan Rupee' }]
    ]);

    const batches: any[] = [
        { _id: foreignBatchId, id: foreignBatchId, pharmacyId: pharmacyB, batchNumber: 'BETA-LOT-01', currentQuantity: 50, batchStatus: 'ACTIVE' }
    ];

    const pharmacyMedicines: any[] = [
        { _id: newId(), id: newId(), pharmacyId: pharmacyB, medicineId: foreignMedicineId, status: 'ACTIVE', isPubliclyVisible: false, minimumStockLevel: 5 }
    ];

    const auditLogs: any[] = [
        {
            _id: newId(),
            userId: multiUserId,
            pharmacyId: pharmacyA,
            action: 'GRN_CONFIRMED',
            entity: 'GRN',
            entityId: 'GRN-ALPHA-SECRET-001',
            description: 'Confirmed confidential GRN-ALPHA-SECRET-001 in Pharmacy Alpha',
            createdAt: new Date('2026-12-20T10:00:00Z')
        },
        {
            _id: newId(),
            userId: multiUserId,
            pharmacyId: pharmacyB,
            action: 'SALE_CREATED',
            entity: 'Sale',
            entityId: 'SALE-BETA-001',
            description: 'Created sale SALE-BETA-001 in Pharmacy Beta',
            createdAt: new Date('2026-12-21T10:00:00Z')
        },
        {
            _id: newId(),
            userId: staffOnlyUserId,
            pharmacyId: pharmacyA,
            action: 'USER_ROLE_UPDATED',
            entity: 'PharmacyUser',
            entityId: 'MEM-001',
            description: 'Updated role for privileged member in Pharmacy Alpha',
            createdAt: new Date('2026-12-22T10:00:00Z')
        }
    ];

    // Model Doubles
    t.mock.method(User, 'findById', (id: any) =>
        Promise.resolve(users.find((u) => String(u._id) === String(id)) || null)
    );

    t.mock.method(Pharmacy, 'findOne', (filter: any) => {
        const match = pharmacies.find((p) => {
            if (filter._id && String(p._id) !== String(filter._id)) return false;
            if (filter.status && p.status !== filter.status) return false;
            return true;
        });
        return Promise.resolve(match || null);
    });

    t.mock.method(Pharmacy, 'findById', (id: any) =>
        makeQuery(pharmacies.find((p) => String(p._id) === String(id)) || null)
    );

    t.mock.method(Role, 'findById', (id: any) =>
        Promise.resolve(roles.find((r) => String(r._id) === String(id)) || null)
    );

    t.mock.method(Role, 'findOne', (filter: any) =>
        Promise.resolve(roles.find((r) => r.name === filter.name) || null)
    );

    t.mock.method(PharmacyUser, 'findOne', (filter: any) => {
        const raw = memberships.find((m) => {
            if (filter._id && String(m._id) !== String(filter._id)) return false;
            if (filter.userId && String(m.userId) !== String(filter.userId)) return false;
            if (filter.pharmacyId && String(m.pharmacyId) !== String(filter.pharmacyId)) return false;
            if (filter.isActive !== undefined && m.isActive !== filter.isActive) return false;
            return true;
        }) || null;

        const q: any = Promise.resolve(raw);
        q.populate = (field: string) => {
            if (!raw || field !== 'roleId') return Promise.resolve(raw);
            const roleDoc = roles.find((r) => String(r._id) === String(raw.roleId)) || null;
            return Promise.resolve({ ...raw, roleId: roleDoc });
        };
        return q;
    });

    t.mock.method(PharmacyUser, 'find', (filter: any) => {
        const rawList = memberships.filter((m) => {
            if (filter.userId && String(m.userId) !== String(filter.userId)) return false;
            if (filter.pharmacyId && String(m.pharmacyId) !== String(filter.pharmacyId)) return false;
            if (filter.isActive !== undefined && m.isActive !== filter.isActive) return false;
            return true;
        });

        const buildPopulated = () =>
            rawList.map((m) => {
                const ph = pharmacies.find((p) => String(p._id) === String(m.pharmacyId) && p.status === 'ACTIVE') || null;
                const roleDoc = roles.find((r) => String(r._id) === String(m.roleId)) || null;
                return { ...m, pharmacyId: ph, roleId: roleDoc };
            });

        const q: any = {
            populate: (arg: any) => {
                if (typeof arg === 'object' && arg?.path === 'pharmacyId') return q;
                return Promise.resolve(buildPopulated());
            },
            then: (onFulfilled: any, onRejected: any) => Promise.resolve(rawList).then(onFulfilled, onRejected)
        };
        return q;
    });

    t.mock.method(AuditLog, 'create', async (data: any) => {
        const entry = { _id: newId(), ...data, createdAt: new Date() };
        auditLogs.push(entry);
        return entry;
    });

    t.mock.method(AuditLog, 'find', (filter: any) => {
        const matched = auditLogs.filter((doc) => matchesFilter(doc, filter));
        return makeQuery(matched);
    });

    t.mock.method(PharmacySetting, 'findOneAndUpdate', async (filter: any, update: any) => {
        const key = String(filter.pharmacyId);
        const existing = settingsStore.get(key) || { _id: newId(), id: newId(), pharmacyId: key };
        const updated = { ...existing, ...(update.$set || {}) };
        settingsStore.set(key, updated);
        return updated;
    });

    t.mock.method(Batch, 'findOne', (filter: any) => {
        const found = batches.find(
            (b) => String(b._id) === String(filter._id) && String(b.pharmacyId) === String(filter.pharmacyId)
        ) || null;
        return makeQuery(found);
    });

    t.mock.method(PharmacyMedicine, 'findOne', (filter: any) => {
        const found = pharmacyMedicines.find(
            (pm) =>
                String(pm.pharmacyId) === String(filter.pharmacyId) &&
                String(pm.medicineId) === String(filter.medicineId) &&
                (!filter.status || pm.status === filter.status)
        ) || null;
        return makeQuery(found);
    });

    t.mock.method(PharmacyMedicine, 'findOneAndUpdate', (filter: any, update: any) => {
        const found = pharmacyMedicines.find(
            (pm) =>
                String(pm.pharmacyId) === String(filter.pharmacyId) &&
                String(pm.medicineId) === String(filter.medicineId) &&
                (!filter.status || pm.status === filter.status)
        ) || null;
        if (!found) return Promise.resolve(null);
        Object.assign(found, update.$set || {});
        return Promise.resolve(found);
    });

    // Build Express app mirroring server.ts mounts
    const app = express();
    app.use(express.json());

    app.use('/api/v1/auth', authRoutes);
    app.use('/api/v1/pharmacies', pharmacyRoutes);
    app.use('/api/v1/settings', settingsRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/settings', settingsRoutes);
    app.use('/api/v1/users', userRoutes);
    app.use('/api/v1', alertRoutes);
    app.use('/api/v1', safetyRoutes);
    app.use('/api/v1', communityRequestRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/suppliers', supplierRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/purchase-orders', purchaseOrderRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/grns', grnRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/sales', salesRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/returns', returnsRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/medicines', authenticate, requireSelectedPharmacy, matchPharmacyParam, medicineRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/batches', authenticate, requireSelectedPharmacy, matchPharmacyParam, batchRoutes);
    app.use('/api/v1/pharmacies/:pharmacyId/stock-adjustments', stockAdjustmentRoutes);
    app.use(errorHandler);

    const { request, close } = await createTestServer(app);
    t.after(async () => { await close(); });

    const multiTokenA = jwt.sign({ userId: multiUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const unselectedToken = jwt.sign({ userId: multiUserId }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
    const staffTokenA = jwt.sign({ userId: staffOnlyUserId, pharmacyId: pharmacyA }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });

    const assertCrossTenantDenied = (res: { status: number; contentType: string; body: any }) => {
        assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${JSON.stringify(res.body)}`);
        assert.match(res.contentType, /application\/json/, 'Error response must be JSON, not HTML');
        assert.equal(res.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');
    };

    // =========================================================================
    // GROUP A: Cross-Pharmacy URL Mismatch (All 12 Parameterized Route Groups)
    // =========================================================================
    const mismatchCases: Array<[string, string, string, unknown?]> = [
        ['TC-ISO-01', 'settings', `/api/v1/pharmacies/${pharmacyB}/settings`, undefined],
        ['TC-ISO-02', 'suppliers', `/api/v1/pharmacies/${pharmacyB}/suppliers`, undefined],
        ['TC-ISO-03', 'purchase-orders', `/api/v1/pharmacies/${pharmacyB}/purchase-orders`, undefined],
        ['TC-ISO-04', 'grns', `/api/v1/pharmacies/${pharmacyB}/grns`, undefined],
        ['TC-ISO-05', 'sales', `/api/v1/pharmacies/${pharmacyB}/sales`, undefined],
        ['TC-ISO-06', 'returns', `/api/v1/pharmacies/${pharmacyB}/returns`, undefined],
        ['TC-ISO-07', 'medicines', `/api/v1/pharmacies/${pharmacyB}/medicines`, undefined],
        ['TC-ISO-08', 'batches', `/api/v1/pharmacies/${pharmacyB}/batches`, undefined],
        ['TC-ISO-09', 'stock-adjustments', `/api/v1/pharmacies/${pharmacyB}/stock-adjustments`, undefined],
        ['TC-ISO-10', 'alerts & notifications', `/api/v1/pharmacies/${pharmacyB}/alerts`, undefined],
        ['TC-ISO-11', 'safety-matches', `/api/v1/pharmacies/${pharmacyB}/safety-matches`, undefined],
        ['TC-ISO-12', 'community-requests', `/api/v1/pharmacies/${pharmacyB}/community-requests`, undefined]
    ];

    for (const [id, label, path] of mismatchCases) {
        await t.test(`${id}: Blocks cross-pharmacy URL mismatch on ${label} (403 JSON)`, async () => {
            const res = await request(path, 'GET', undefined, multiTokenA);
            assertCrossTenantDenied(res);
        });
    }

    // Also verify write verbs on mismatched pharmacy URLs
    await t.test('TC-ISO-12b: Blocks cross-pharmacy POST/PUT/PATCH writes on alerts, safety, settings, and adjustments', async () => {
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyB}/settings`, 'PUT', { lowStockThreshold: 99 }, multiTokenA));
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyB}/alerts/recompute`, 'POST', {}, multiTokenA));
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyB}/safety-notices/${foreignNoticeId}/match`, 'POST', {}, multiTokenA));
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyB}/safety-matches/${foreignMatchId}/action`, 'POST', { action: 'BLOCK', reason: 'test' }, multiTokenA));
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyB}/stock-adjustments`, 'POST', { batchId: foreignBatchId, adjustmentType: 'STOCK_COUNT', quantityDelta: -1, reason: 'spoof' }, multiTokenA));
    });

    // =========================================================================
    // GROUP B: Unselected Pharmacy Context (400 PHARMACY_SELECTION_REQUIRED)
    // =========================================================================
    const unselectedCases: Array<[string, string]> = [
        ['TC-ISO-13', '/api/v1/pharmacies/selected'],
        ['TC-ISO-14', '/api/v1/settings'],
        ['TC-ISO-15', '/api/v1/users'],
        ['TC-ISO-16', '/api/v1/auth/audit-logs'],
        ['TC-ISO-17', `/api/v1/pharmacies/${pharmacyA}/alerts`],
        ['TC-ISO-17b', `/api/v1/pharmacies/${pharmacyA}/safety-matches`],
        ['TC-ISO-17c', `/api/v1/pharmacies/${pharmacyA}/community-requests`]
    ];

    for (const [id, path] of unselectedCases) {
        await t.test(`${id}: Rejects unselected pharmacy JWT on ${path} with 400 PHARMACY_SELECTION_REQUIRED`, async () => {
            const res = await request(path, 'GET', undefined, unselectedToken);
            assert.equal(res.status, 400, `Expected 400, got ${res.status}: ${JSON.stringify(res.body)}`);
            assert.equal(res.body.code, 'PHARMACY_SELECTION_REQUIRED');
        });
    }

    // =========================================================================
    // GROUP C: Pharmacy Switching & Role Downgrade Lifecycle
    // =========================================================================
    let switchedTokenB = '';

    await t.test('TC-ISO-18: Switching from Pharmacy A (PHARMACIST) to Pharmacy B (STAFF) issues B-scoped token with downgraded role', async () => {
        const res = await request('/api/v1/auth/select-pharmacy', 'POST', { pharmacyId: pharmacyB }, multiTokenA);
        assert.equal(res.status, 200);
        assert.equal(res.body.pharmacy.id, pharmacyB);
        assert.equal(res.body.role, 'STAFF');
        assert.ok(!res.body.permissions.includes('pharmacy:settings'));
        assert.ok(!res.body.permissions.includes('users:create'));
        switchedTokenB = res.body.token;
    });

    await t.test('TC-ISO-19: Switched Pharmacy B (STAFF) token cannot execute PHARMACIST-only writes', async () => {
        const putSettings = await request('/api/v1/settings', 'PUT', { lowStockThreshold: 2 }, switchedTokenB);
        assert.equal(putSettings.status, 403);
        assert.equal(putSettings.body.code, 'PERMISSION_DENIED');

        const createUser = await request('/api/v1/users', 'POST', { fullName: 'X', email: 'x@aidfast.lk', password: 'Password123!', roleName: 'STAFF' }, switchedTokenB);
        assert.equal(createUser.status, 403);
        assert.equal(createUser.body.code, 'PERMISSION_DENIED');
    });

    await t.test('TC-ISO-20: Switched Pharmacy B token cannot access Pharmacy A parameterized routes', async () => {
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyA}/settings`, 'GET', undefined, switchedTokenB));
        assertCrossTenantDenied(await request(`/api/v1/pharmacies/${pharmacyA}/grns`, 'GET', undefined, switchedTokenB));
    });

    await t.test('TC-ISO-21: Cannot switch to a pharmacy where user has no membership (403)', async () => {
        const unlinkedPharmacyId = newId();
        const res = await request('/api/v1/auth/select-pharmacy', 'POST', { pharmacyId: unlinkedPharmacyId }, multiTokenA);
        assert.equal(res.status, 403);
    });

    await t.test('TC-ISO-22: Cannot switch to an INACTIVE pharmacy (404)', async () => {
        const res = await request('/api/v1/auth/select-pharmacy', 'POST', { pharmacyId: pharmacyInactive }, multiTokenA);
        assert.equal(res.status, 404);
    });

    await t.test('TC-ISO-23: Invalid ObjectId format in select-pharmacy returns 400', async () => {
        const res = await request('/api/v1/auth/select-pharmacy', 'POST', { pharmacyId: 'not-an-object-id' }, multiTokenA);
        assert.equal(res.status, 400);
    });

    // =========================================================================
    // GROUP D: Mid-Session Revocation & Deactivation Enforcement
    // =========================================================================
    await t.test('TC-ISO-24: Replaying valid JWT after membership deactivation is immediately blocked (403)', async () => {
        const mem = memberships.find((m) => String(m.userId) === multiUserId && String(m.pharmacyId) === pharmacyA)!;
        mem.isActive = false;
        try {
            const res = await request(`/api/v1/pharmacies/${pharmacyA}/settings`, 'GET', undefined, multiTokenA);
            assert.equal(res.status, 403);
        } finally {
            mem.isActive = true;
        }
    });

    await t.test('TC-ISO-25: Replaying valid JWT after pharmacy becomes INACTIVE is immediately blocked (403)', async () => {
        const ph = pharmacies.find((p) => String(p._id) === pharmacyA)!;
        ph.status = 'INACTIVE';
        try {
            const res = await request(`/api/v1/pharmacies/${pharmacyA}/settings`, 'GET', undefined, multiTokenA);
            assert.equal(res.status, 403);
        } finally {
            ph.status = 'ACTIVE';
        }
    });

    // =========================================================================
    // GROUP E: Audit Log Cross-Tenant Isolation (Exposes F-01 & F-02)
    // =========================================================================
    await t.test('TC-ISO-26 [F-01]: Audit logs after switching to Pharmacy B MUST NOT leak Pharmacy A logs', async () => {
        // Grant PHARMACIST temporarily in B or use a dedicated pharmacist token in B so RBAC passes
        const bMem = memberships.find((m) => String(m.userId) === multiUserId && String(m.pharmacyId) === pharmacyB)!;
        const originalRole = bMem.roleId;
        bMem.roleId = pharmacistRoleId;
        try {
            const tokenBAsPharmacist = jwt.sign({ userId: multiUserId, pharmacyId: pharmacyB }, JWT_TEST_SECRET, { issuer: 'aidfast-api' });
            const res = await request('/api/v1/auth/audit-logs', 'GET', undefined, tokenBAsPharmacist);
            assert.equal(res.status, 200);
            const leakedFromAlpha = (res.body.logs || []).filter(
                (log: any) => String(log.pharmacyId) === pharmacyA
            );
            assert.equal(
                leakedFromAlpha.length,
                0,
                `Cross-tenant leak: returned ${leakedFromAlpha.length} Pharmacy A audit log(s) while scoped to Pharmacy B`
            );
        } finally {
            bMem.roleId = originalRole;
        }
    });

    await t.test('TC-ISO-27 [F-02]: STAFF role without settings/audit permission MUST NOT read tenant audit logs (403)', async () => {
        const res = await request('/api/v1/auth/audit-logs', 'GET', undefined, staffTokenA);
        assert.equal(res.status, 403, `Expected 403 PERMISSION_DENIED for STAFF reading audit logs, got ${res.status}`);
        assert.equal(res.body.code, 'PERMISSION_DENIED');
    });

    // =========================================================================
    // GROUP F: my-pharmacies Resilience & Permission Merging (Exposes F-03)
    // =========================================================================
    await t.test('TC-ISO-28 [F-03]: GET /pharmacies/my-pharmacies skips inactive/orphaned roles and merges ROLE_PERMISSIONS', async () => {
        const res = await request('/api/v1/pharmacies/my-pharmacies', 'GET', undefined, multiTokenA);
        assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.count, 2);
        const alphaEntry = res.body.pharmacies.find((p: any) => String(p.pharmacy._id) === pharmacyA);
        assert.ok(alphaEntry, 'Pharmacy Alpha should be included');
        assert.ok(alphaEntry.permissions.includes('pharmacy:settings'), 'Permissions should include merged ROLE_PERMISSIONS');
    });

    // =========================================================================
    // GROUP G: Foreign ObjectId & Body Spoofing Isolation
    // =========================================================================
    await t.test('TC-ISO-29: Foreign Pharmacy B membershipId cannot be modified or removed from Pharmacy A (404)', async () => {
        const roleRes = await request(`/api/v1/users/${foreignMembershipId}/role`, 'PUT', { roleName: 'ADMIN' }, multiTokenA);
        assert.equal(roleRes.status, 404);

        const delRes = await request(`/api/v1/users/${foreignMembershipId}`, 'DELETE', undefined, multiTokenA);
        assert.equal(delRes.status, 404);

        const betaMem = memberships.find((m) => String(m._id) === foreignMembershipId)!;
        assert.equal(betaMem.isActive, true);
        assert.equal(betaMem.roleId, staffRoleId);
    });

    await t.test('TC-ISO-30: Foreign Pharmacy B batchId cannot be read or repriced from Pharmacy A (404)', async () => {
        const getRes = await request(`/api/v1/pharmacies/${pharmacyA}/batches/${foreignBatchId}`, 'GET', undefined, multiTokenA);
        assert.equal(getRes.status, 404);

        const patchRes = await request(`/api/v1/pharmacies/${pharmacyA}/batches/${foreignBatchId}`, 'PATCH', { retailPrice: '1.00' }, multiTokenA);
        assert.equal(patchRes.status, 404);
    });

    await t.test('TC-ISO-31: Foreign Pharmacy B medicineId cannot be read or toggled from Pharmacy A (404)', async ctx => {
        // The suite uses mocked collections. Execute the transaction callback so the original
        // pharmacy-scoped write filter is exercised without opening a database connection.
        const tx = ctx.mock.method(mongoose.connection, 'transaction',
            async (run: (session: mongoose.ClientSession) => Promise<unknown>) =>
                run({ inTransaction: () => true } as mongoose.ClientSession));
        const getRes = await request(`/api/v1/pharmacies/${pharmacyA}/medicines/${foreignMedicineId}`, 'GET', undefined, multiTokenA);
        assert.equal(getRes.status, 404);

        const visRes = await request(`/api/v1/pharmacies/${pharmacyA}/medicines/${foreignMedicineId}/visibility`, 'PATCH', { isPubliclyVisible: true }, multiTokenA);
        assert.equal(visRes.status, 404);
        assert.equal(tx.mock.callCount(), 1);

        assert.equal(pharmacyMedicines[0].isPubliclyVisible, false);
    });

    await t.test('TC-ISO-32: Foreign Pharmacy B batchId rejected on POST stock-adjustments from Pharmacy A (404)', async () => {
        const res = await request(
            `/api/v1/pharmacies/${pharmacyA}/stock-adjustments`,
            'POST',
            { batchId: foreignBatchId, adjustmentType: 'STOCK_COUNT', quantityDelta: 5, reason: 'Cross-tenant test' },
            multiTokenA
        );
        assert.equal(res.status, 404);
    });

    await t.test('TC-ISO-33: Spoofed pharmacyId in PUT /settings body is ignored; only token pharmacy is updated', async () => {
        const res = await request(
            '/api/v1/settings',
            'PUT',
            { pharmacyId: pharmacyB, lowStockThreshold: 42 },
            multiTokenA
        );
        assert.equal(res.status, 200);
        assert.equal(settingsStore.get(pharmacyA).lowStockThreshold, 42);
        assert.equal(settingsStore.get(pharmacyB).lowStockThreshold, 5, 'Pharmacy B settings must remain untouched');
    });

    // =========================================================================
    // GROUP H: matchPharmacyParam Edge Case Check (F-05)
    // =========================================================================
    await t.test('TC-ISO-34 [F-05]: matchPharmacyParam rejects empty string and array pharmacyId params', async () => {
        const invoke = (pharmacyIdParam: unknown) => {
            let statusCode = 200;
            let body: any = null;
            let nextCalled = false;

            const req = {
                params: { pharmacyId: pharmacyIdParam },
                user: { userId: multiUserId, pharmacyId: pharmacyA }
            } as unknown as AuthRequest;

            const res = {
                status(code: number) { statusCode = code; return this; },
                json(payload: any) { body = payload; return this; }
            } as unknown as Response;

            const next: NextFunction = () => { nextCalled = true; };
            matchPharmacyParam(req, res, next);
            return { statusCode, body, nextCalled };
        };

        const emptyRes = invoke('');
        assert.equal(emptyRes.nextCalled, false, 'Empty pharmacyId param must not bypass tenant matching');
        assert.equal(emptyRes.statusCode, 403);
        assert.equal(emptyRes.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');

        const arrRes = invoke([pharmacyB, pharmacyA]);
        assert.equal(arrRes.nextCalled, false, 'Array pharmacyId param must not bypass tenant matching');
        assert.equal(arrRes.statusCode, 403);
        assert.equal(arrRes.body.code, 'CROSS_PHARMACY_ACCESS_DENIED');
    });
});
