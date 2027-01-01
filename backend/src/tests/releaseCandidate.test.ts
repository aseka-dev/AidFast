import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

import { createAccessLogger, type AccessLogEntry } from '../middleware/accessLogger';
import securityHeaders from '../middleware/securityHeaders';
import errorHandler from '../middleware/errorHandler';
import type { AuthRequest } from '../middleware/authMiddleware';

const createTestServer = async (app: express.Express) => {
    const pipeName = process.platform === 'win32'
        ? `\\\\.\\pipe\\aidfast-rc-${Date.now()}-${Math.floor(Math.random() * 100000)}`
        : `/tmp/aidfast-rc-${Date.now()}-${Math.floor(Math.random() * 100000)}.sock`;

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(pipeName, resolve));

    const request = (
        urlPath: string,
        method = 'GET',
        headers: Record<string, string> = {},
        body?: string
    ) => {
        return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
            const req = http.request({ socketPath: pipeName, path: urlPath, method, headers }, (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => resolve({ status: res.statusCode || 500, headers: res.headers, body: data }));
            });
            req.on('error', reject);
            if (body !== undefined) req.write(body);
            req.end();
        });
    };

    const close = () => new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });

    return { request, close };
};

test('AidFast Sprint 4 Day 17 — Release Candidate Hardening & Access Logs', async (t) => {
    const loggedLines: string[] = [];
    const app = express();
    app.disable('x-powered-by');
    app.use(securityHeaders);
    app.use(createAccessLogger({ forceEnable: true, write: (line) => loggedLines.push(line) }));
    app.use(express.json({ limit: '1mb' }));

    app.use((req: AuthRequest, _res, next) => {
        if (req.headers['x-test-user']) {
            req.user = {
                userId: String(req.headers['x-test-user']),
                pharmacyId: String(req.headers['x-test-pharmacy'] || '')
            };
        }
        next();
    });

    app.get('/ok', (_req, res) => { res.status(200).json({ ok: true }); });
    app.post('/echo-login', (_req, res) => { res.status(200).json({ ok: true }); });
    app.get('/denied', (_req, res) => { res.status(403).json({ ok: false }); });
    app.get('/boom', (_req, res) => { res.status(500).json({ ok: false }); });
    app.use(errorHandler);

    const { request, close } = await createTestServer(app);
    t.after(async () => { await close(); });

    const waitForLogs = async (expectedCount: number) => {
        for (let i = 0; i < 20 && loggedLines.length < expectedCount; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    };

    await t.test('TC-RC-01: accessLogger generates X-Request-Id and logs structured JSON entry with tenant context', async () => {
        loggedLines.length = 0;
        const res = await request('/ok', 'GET', {
            'x-test-user': 'user-123',
            'x-test-pharmacy': 'pharm-456',
            'user-agent': 'AidFast-Smoke/1.0'
        });

        await waitForLogs(1);
        assert.equal(res.status, 200);
        assert.ok(typeof res.headers['x-request-id'] === 'string' && res.headers['x-request-id'].length >= 8);
        assert.equal(loggedLines.length, 1);

        const entry = JSON.parse(loggedLines[0]) as AccessLogEntry;
        assert.equal(entry.type, 'http_access');
        assert.equal(entry.level, 'info');
        assert.equal(entry.requestId, res.headers['x-request-id']);
        assert.equal(entry.method, 'GET');
        assert.equal(entry.path, '/ok');
        assert.equal(entry.statusCode, 200);
        assert.equal(typeof entry.durationMs, 'number');
        assert.equal(entry.userId, 'user-123');
        assert.equal(entry.pharmacyId, 'pharm-456');
    });

    await t.test('TC-RC-02: accessLogger propagates safe caller X-Request-Id and replaces unsafe values', async () => {
        loggedLines.length = 0;
        const safeId = 'req-trace_2026.01';
        const resSafe = await request('/ok', 'GET', { 'x-request-id': safeId });
        await waitForLogs(1);
        assert.equal(resSafe.headers['x-request-id'], safeId);

        const unsafeId = 'bad id with spaces/<script>';
        const resUnsafe = await request('/ok', 'GET', { 'x-request-id': unsafeId });
        await waitForLogs(2);
        assert.notEqual(resUnsafe.headers['x-request-id'], unsafeId);
        assert.match(String(resUnsafe.headers['x-request-id']), /^[A-Za-z0-9._-]{1,64}$/);
    });

    await t.test('TC-RC-03: accessLogger strips query strings and never leaks Authorization, cookies, or body secrets', async () => {
        loggedLines.length = 0;
        const bearerSecret = 'super-secret-jwt-value-xyz';
        const bodyPassword = 'SuperSecretPassword!99';
        const querySecret = 'secret-tracking-token-88';

        const res = await request(
            `/echo-login?trackingToken=${querySecret}`,
            'POST',
            {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${bearerSecret}`,
                Cookie: 'session=secret-cookie-abc'
            },
            JSON.stringify({ email: 'demo@example.invalid', password: bodyPassword })
        );

        await waitForLogs(1);
        assert.equal(res.status, 200);
        assert.equal(loggedLines.length, 1);
        const rawLog = loggedLines[0];
        assert.ok(!rawLog.includes(bearerSecret), 'Must not log Authorization bearer token');
        assert.ok(!rawLog.includes('secret-cookie-abc'), 'Must not log Cookie header');
        assert.ok(!rawLog.includes(bodyPassword), 'Must not log request body password');
        assert.ok(!rawLog.includes(querySecret), 'Must strip query string parameters');
        assert.equal((JSON.parse(rawLog) as AccessLogEntry).path, '/echo-login');
    });

    await t.test('TC-RC-04: accessLogger maps 4xx -> warn, 5xx -> error, and honors ACCESS_LOG_ENABLED=false', async () => {
        loggedLines.length = 0;
        await request('/denied');
        await waitForLogs(1);
        await request('/boom');
        await waitForLogs(2);
        assert.equal((JSON.parse(loggedLines[0]) as AccessLogEntry).level, 'warn');
        assert.equal((JSON.parse(loggedLines[1]) as AccessLogEntry).level, 'error');

        const prev = process.env.ACCESS_LOG_ENABLED;
        process.env.ACCESS_LOG_ENABLED = 'false';
        try {
            loggedLines.length = 0;
            await request('/ok');
            assert.equal(loggedLines.length, 0);
        } finally {
            if (prev === undefined) delete process.env.ACCESS_LOG_ENABLED;
            else process.env.ACCESS_LOG_ENABLED = prev;
        }
    });

    await t.test('TC-RC-05: securityHeaders sets hardening headers, hides X-Powered-By, and enables HSTS in staging/production', async () => {
        const prevEnv = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = 'production';
            const prodRes = await request('/ok');
            assert.equal(prodRes.headers['x-powered-by'], undefined);
            assert.equal(prodRes.headers['x-content-type-options'], 'nosniff');
            assert.equal(prodRes.headers['x-frame-options'], 'DENY');
            assert.equal(prodRes.headers['referrer-policy'], 'no-referrer');
            assert.ok(String(prodRes.headers['permissions-policy']).includes('camera=()'));
            assert.equal(prodRes.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');

            process.env.NODE_ENV = 'development';
            const devRes = await request('/ok');
            assert.equal(devRes.headers['strict-transport-security'], undefined);
        } finally {
            if (prevEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevEnv;
        }
    });

    await t.test('TC-RC-06: Oversized JSON payloads (>1mb) are rejected cleanly with 413', async () => {
        const oversized = JSON.stringify({ payload: 'x'.repeat(1_200_000) });
        const res = await request('/echo-login', 'POST', { 'Content-Type': 'application/json' }, oversized);
        assert.equal(res.status, 413);
    });

    await t.test('TC-RC-07: Production .env templates contain placeholders only and zero seed flags', () => {
        const backendProd = fs.readFileSync(path.resolve(__dirname, '../../.env.production.example'), 'utf8');
        const frontendProd = fs.readFileSync(path.resolve(__dirname, '../../../frontend/.env.production.example'), 'utf8');

        assert.ok(backendProd.includes('NODE_ENV=production'));
        assert.ok(backendProd.includes('ACCESS_LOG_ENABLED=true'));
        assert.ok(backendProd.includes('JWT_SECRET=<replace-with-'));
        assert.ok(backendProd.includes('PHONE_ENCRYPTION_KEY=<replace-with-'));
        assert.ok(!backendProd.includes('SEED_DEMO_PASSWORD'), 'Production template must not include demo seed vars');
        assert.ok(!backendProd.includes('AIDFAST_ALLOW_STAGING_SEED'));
        assert.ok(frontendProd.includes('VITE_APP_MODE=pharmacy'));
        assert.ok(frontendProd.includes('VITE_API_URL=https://<aidfast-api-prod>'));
    });

    await t.test('TC-RC-08: render.yaml defines both staging and production services with sync:false secrets', () => {
        const blueprint = fs.readFileSync(path.resolve(__dirname, '../../../render.yaml'), 'utf8');
        assert.ok(blueprint.includes('name: aidfast-api-staging'));
        assert.ok(blueprint.includes('name: aidfast-api-production'));
        assert.ok(blueprint.includes('healthCheckPath: /api/health'));
        assert.ok(blueprint.includes('autoDeploy: false'));
        assert.ok(blueprint.includes('ACCESS_LOG_ENABLED'));
        assert.ok(blueprint.includes('sync: false'));
    });
});
