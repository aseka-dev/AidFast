import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';

import { validateRuntimeEnv, assertRuntimeEnv } from '../config/env';
import { encryptPhone, decryptPhone } from '../utils/phoneEncryption';
import generateToken from '../utils/generateToken';
import {
    validateStagingSeedGuard,
    DEMO_PHARMACIES,
    DEMO_USERS
} from '../scripts/seedStagingDemo';

const makeValidStagingEnv = (): NodeJS.ProcessEnv => ({
    NODE_ENV: 'staging',
    PORT: '8080',
    MONGO_URI: 'mongodb+srv://staging_user:fake_pass@cluster.example.net/aidfast_staging?retryWrites=true&w=majority',
    JWT_SECRET: crypto.randomBytes(48).toString('hex'),
    PHONE_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    CORS_ORIGINS: 'https://aidfast-pharmacy-staging.vercel.app,https://aidfast-community-staging.vercel.app'
});

test('AidFast Staging Deployment & Env Secrets Suite (Sprint 3 Day 14)', async (t) => {
    await t.test('TC-STG-01: Valid staging env passes validateRuntimeEnv with zero errors and warnings', () => {
        const result = validateRuntimeEnv(makeValidStagingEnv());
        assert.equal(result.valid, true);
        assert.deepEqual(result.errors, []);
        assert.deepEqual(result.warnings, []);
    });

    await t.test('TC-STG-02: Missing or malformed MONGO_URI is rejected', () => {
        const missing = validateRuntimeEnv({ ...makeValidStagingEnv(), MONGO_URI: '' });
        assert.equal(missing.valid, false);
        assert.ok(missing.errors.some((e) => e.includes('MONGO_URI')));

        const badScheme = validateRuntimeEnv({ ...makeValidStagingEnv(), MONGO_URI: 'https://not-mongo.example.com' });
        assert.equal(badScheme.valid, false);
        assert.ok(badScheme.errors.some((e) => e.includes('mongodb://')));
    });

    await t.test('TC-STG-03: Missing, short, or placeholder JWT_SECRET is rejected without echoing secret value', () => {
        const shortSecret = 'too-short-secret-value';
        const shortRes = validateRuntimeEnv({ ...makeValidStagingEnv(), JWT_SECRET: shortSecret });
        assert.equal(shortRes.valid, false);
        assert.ok(shortRes.errors.some((e) => e.includes('JWT_SECRET')));
        assert.ok(!shortRes.errors.join(' ').includes(shortSecret), 'Validator must never echo secret values');

        const placeholderRes = validateRuntimeEnv({
            ...makeValidStagingEnv(),
            JWT_SECRET: 'replace-with-a-real-secret-value-longer-than-32-chars'
        });
        assert.equal(placeholderRes.valid, false);
        assert.ok(placeholderRes.errors.some((e) => e.includes('placeholder')));
    });

    await t.test('TC-STG-04: Missing, short, or non-hex PHONE_ENCRYPTION_KEY is rejected in staging', () => {
        const missing = validateRuntimeEnv({ ...makeValidStagingEnv(), PHONE_ENCRYPTION_KEY: '' });
        assert.equal(missing.valid, false);
        assert.ok(missing.errors.some((e) => e.includes('PHONE_ENCRYPTION_KEY')));

        const wrongLen = validateRuntimeEnv({ ...makeValidStagingEnv(), PHONE_ENCRYPTION_KEY: 'abcd1234' });
        assert.equal(wrongLen.valid, false);

        const nonHex = validateRuntimeEnv({ ...makeValidStagingEnv(), PHONE_ENCRYPTION_KEY: 'z'.repeat(64) });
        assert.equal(nonHex.valid, false);
    });

    await t.test('TC-STG-05: Missing, wildcard, or path-bearing CORS_ORIGINS is rejected; non-localhost http warns', () => {
        const missing = validateRuntimeEnv({ ...makeValidStagingEnv(), CORS_ORIGINS: '' });
        assert.equal(missing.valid, false);

        const wildcard = validateRuntimeEnv({ ...makeValidStagingEnv(), CORS_ORIGINS: '*' });
        assert.equal(wildcard.valid, false);
        assert.ok(wildcard.errors.some((e) => e.includes('wildcard')));

        const withPath = validateRuntimeEnv({
            ...makeValidStagingEnv(),
            CORS_ORIGINS: 'https://aidfast-pharmacy-staging.vercel.app/dashboard'
        });
        assert.equal(withPath.valid, false);
        assert.ok(withPath.errors.some((e) => e.includes('invalid origin')));

        const httpOrigin = validateRuntimeEnv({
            ...makeValidStagingEnv(),
            CORS_ORIGINS: 'http://staging.example.com'
        });
        assert.equal(httpOrigin.valid, true);
        assert.ok(httpOrigin.warnings.some((w) => w.includes('https://')));
    });

    await t.test('TC-STG-06: Invalid PORT values are rejected', () => {
        const badPort = validateRuntimeEnv({ ...makeValidStagingEnv(), PORT: '99999' });
        assert.equal(badPort.valid, false);
        assert.ok(badPort.errors.some((e) => e.includes('PORT')));

        const nanPort = validateRuntimeEnv({ ...makeValidStagingEnv(), PORT: 'abc' });
        assert.equal(nanPort.valid, false);
    });

    await t.test('TC-STG-07: assertRuntimeEnv throws listing errors without leaking secret values', () => {
        const badSecret = 'weak-super-secret';
        assert.throws(
            () => assertRuntimeEnv({ ...makeValidStagingEnv(), JWT_SECRET: badSecret, PHONE_ENCRYPTION_KEY: 'bad' }),
            (err: Error) => {
                assert.ok(err.message.includes('JWT_SECRET'));
                assert.ok(err.message.includes('PHONE_ENCRYPTION_KEY'));
                assert.ok(!err.message.includes(badSecret));
                return true;
            }
        );
    });

    await t.test('TC-STG-08: PHONE_ENCRYPTION_KEY AES-256-GCM round-trip succeeds and detects tampering', () => {
        const originalKey = process.env.PHONE_ENCRYPTION_KEY;
        const validKey = crypto.randomBytes(32).toString('hex');
        process.env.PHONE_ENCRYPTION_KEY = validKey;
        t.after(() => {
            if (originalKey === undefined) delete process.env.PHONE_ENCRYPTION_KEY;
            else process.env.PHONE_ENCRYPTION_KEY = originalKey;
        });

        const samplePhone = '+94 00 000 0001';
        const encrypted = encryptPhone(samplePhone);
        assert.notEqual(encrypted, samplePhone);
        assert.equal(encrypted.split(':').length, 3);
        assert.equal(decryptPhone(encrypted), samplePhone);

        // Tamper with ciphertext
        const [iv, tag, data] = encrypted.split(':');
        const tampered = `${iv}:${tag}:${data.slice(0, -2)}00`;
        assert.throws(() => decryptPhone(tampered));

        // Reject invalid key format
        process.env.PHONE_ENCRYPTION_KEY = 'invalid-key';
        assert.throws(() => encryptPhone(samplePhone), /Invalid PHONE_ENCRYPTION_KEY/);
    });

    await t.test('TC-STG-09: JWT signing & verification round-trip uses staging secret and issuer', () => {
        const originalSecret = process.env.JWT_SECRET;
        const stagingSecret = crypto.randomBytes(48).toString('hex');
        process.env.JWT_SECRET = stagingSecret;
        t.after(() => {
            if (originalSecret === undefined) delete process.env.JWT_SECRET;
            else process.env.JWT_SECRET = originalSecret;
        });

        const token = generateToken({ userId: 'demo-user-id', pharmacyId: 'demo-pharmacy-id' });
        const decoded = jwt.verify(token, stagingSecret, { issuer: 'aidfast-api' }) as Record<string, any>;
        assert.equal(decoded.userId, 'demo-user-id');
        assert.equal(decoded.pharmacyId, 'demo-pharmacy-id');
        assert.equal(decoded.iss, 'aidfast-api');

        assert.throws(() => jwt.verify(token, 'different-secret', { issuer: 'aidfast-api' }));
    });

    await t.test('TC-STG-10: Staging seed guard blocks production, missing opt-in, non-staging DB, and short passwords', () => {
        const baseEnv: NodeJS.ProcessEnv = {
            NODE_ENV: 'staging',
            AIDFAST_ALLOW_STAGING_SEED: 'YES',
            STAGING_SEED_TARGET_DB: 'aidfast_staging',
            MONGO_URI: 'mongodb+srv://u:p@cluster.example.net/aidfast_staging',
            SEED_DEMO_PASSWORD: 'StrongDemoPassword!2026'
        };

        assert.equal(validateStagingSeedGuard({ ...baseEnv, NODE_ENV: 'production' }).allowed, false);
        assert.equal(validateStagingSeedGuard({ ...baseEnv, AIDFAST_ALLOW_STAGING_SEED: 'NO' }).allowed, false);
        assert.equal(validateStagingSeedGuard({ ...baseEnv, STAGING_SEED_TARGET_DB: 'aidfast_prod' }).allowed, false);
        assert.equal(validateStagingSeedGuard({ ...baseEnv, SEED_DEMO_PASSWORD: 'short' }).allowed, false);
        assert.equal(validateStagingSeedGuard(baseEnv, 'aidfast_prod').allowed, false);
        assert.equal(validateStagingSeedGuard(baseEnv, 'aidfast_other_staging').allowed, false);
    });

    await t.test('TC-STG-11: Staging seed guard allows matching staging DB and fixtures are strictly anonymized', () => {
        const baseEnv: NodeJS.ProcessEnv = {
            NODE_ENV: 'staging',
            AIDFAST_ALLOW_STAGING_SEED: 'YES',
            STAGING_SEED_TARGET_DB: 'aidfast_staging',
            MONGO_URI: 'mongodb+srv://u:p@cluster.example.net/aidfast_staging',
            SEED_DEMO_PASSWORD: 'StrongDemoPassword!2026'
        };

        assert.equal(validateStagingSeedGuard(baseEnv, 'aidfast_staging').allowed, true);
        assert.equal(DEMO_PHARMACIES.length, 2);
        assert.ok(DEMO_PHARMACIES.every((p) => p.email.endsWith('@example.invalid')));
        assert.ok(DEMO_USERS.every((u) => u.email.endsWith('@example.invalid')));
        assert.ok(DEMO_USERS.some((u) => u.memberships.length > 1), 'Must include multi-branch user for switching demos');
    });

    await t.test('TC-STG-12: Staging .env example templates contain placeholders only', () => {
        const backendExample = fs.readFileSync(path.resolve(__dirname, '../../.env.staging.example'), 'utf8');
        const frontendExample = fs.readFileSync(path.resolve(__dirname, '../../../frontend/.env.staging.example'), 'utf8');

        assert.ok(backendExample.includes('JWT_SECRET=<replace-with-'));
        assert.ok(backendExample.includes('PHONE_ENCRYPTION_KEY=<replace-with-'));
        assert.ok(backendExample.includes('MONGO_URI=mongodb+srv://<staging-user>:'));
        assert.ok(frontendExample.includes('VITE_APP_MODE=pharmacy'));
        assert.ok(frontendExample.includes('VITE_API_URL=https://<aidfast-api-staging>'));
    });
});
