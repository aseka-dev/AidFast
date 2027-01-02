
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import {
    medicineRequestSubmissionLimit,
    medicineRequestTrackingLimit
} from '../middleware/publicRequestRateLimit';

test('Public medicine request rate limits', async (t) => {
    const app = express();

    app.post(
        '/submit',
        medicineRequestSubmissionLimit,
        (_req, res) => {
            res.status(200).json({ success: true });
        }
    );

    app.post(
        '/track',
        medicineRequestTrackingLimit,
        (_req, res) => {
            res.status(200).json({ success: true });
        }
    );

    const server = http.createServer(app);

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });

    t.after(async () => {
        await new Promise<void>((resolve, reject) => {
            server.close((error) => {
                if (error) reject(error);
                else resolve();
            });
        });
    });

    const address = server.address();

    if (!address || typeof address === 'string') {
        throw new Error('Unable to determine test server port');
    }

    const request = (path: string) =>
        new Promise<{
            status: number;
            headers: http.IncomingHttpHeaders;
            body: any;
        }>((resolve, reject) => {
            const req = http.request(
                {
                    hostname: '127.0.0.1',
                    port: address.port,
                    path,
                    method: 'POST'
                },
                (res) => {
                    let raw = '';

                    res.on('data', (chunk) => {
                        raw += chunk;
                    });

                    res.on('end', () => {
                        let body: any = raw;

                        try {
                            body = JSON.parse(raw);
                        } catch {
                            // Preserve non-JSON responses.
                        }

                        resolve({
                            status: res.statusCode || 500,
                            headers: res.headers,
                            body
                        });
                    });
                }
            );

            req.on('error', reject);
            req.end();
        });

    await t.test('Submission: allows 5 requests and blocks the 6th', async () => {
        for (let i = 1; i <= 5; i++) {
            const response = await request('/submit');
            assert.equal(response.status, 200, `Submission ${i} should be allowed`);
        }

        const blocked = await request('/submit');

        assert.equal(blocked.status, 429);
        assert.equal(
            blocked.body.message,
            'Too many medicine requests. Please try again later.'
        );

        assert.ok(
            blocked.headers['ratelimit-limit'] ||
            blocked.headers['ratelimit-policy'] ||
            blocked.headers['ratelimit'],
            'Standard rate-limit headers should be present'
        );

        assert.equal(
            blocked.headers['x-ratelimit-limit'],
            undefined,
            'Legacy rate-limit headers should be disabled'
        );
    });

    await t.test('Tracking: allows 30 attempts and blocks the 31st', async () => {
        for (let i = 1; i <= 30; i++) {
            const response = await request('/track');
            assert.equal(response.status, 200, `Tracking attempt ${i} should be allowed`);
        }

        const blocked = await request('/track');

        assert.equal(blocked.status, 429);
        assert.equal(
            blocked.body.message,
            'Too many tracking attempts. Please try again later.'
        );

        assert.ok(
            blocked.headers['ratelimit-limit'] ||
            blocked.headers['ratelimit-policy'] ||
            blocked.headers['ratelimit'],
            'Standard rate-limit headers should be present'
        );

        assert.equal(
            blocked.headers['x-ratelimit-limit'],
            undefined,
            'Legacy rate-limit headers should be disabled'
        );
    });
});
