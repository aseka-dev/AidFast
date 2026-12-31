import crypto from 'node:crypto';
import type { Response, NextFunction } from 'express';
import type { AuthRequest } from './authMiddleware';

export interface AccessLogEntry {
    timestamp: string;
    level: 'info' | 'warn' | 'error';
    type: 'http_access';
    requestId: string;
    method: string;
    path: string;
    statusCode: number;
    durationMs: number;
    ip: string;
    userId: string | null;
    pharmacyId: string | null;
    userAgent: string;
}

const REQUEST_ID_SAFE_REGEX = /^[A-Za-z0-9._-]{1,64}$/;

const resolveRequestId = (headerValue: string | string[] | undefined): string => {
    if (typeof headerValue === 'string' && REQUEST_ID_SAFE_REGEX.test(headerValue.trim())) {
        return headerValue.trim();
    }
    return crypto.randomUUID();
};

const stripQueryString = (rawUrl: string): string => {
    const qIdx = rawUrl.indexOf('?');
    return qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
};

export interface AccessLoggerOptions {
    write?: (line: string) => void;
    forceEnable?: boolean;
}

/**
 * Structured single-line JSON HTTP access logger with request correlation IDs.
 * Never logs Authorization headers, cookies, request bodies, passwords, or query strings.
 */
export const createAccessLogger = (options: AccessLoggerOptions = {}) => {
    const write = options.write ?? ((line: string) => console.log(line));

    return (req: AuthRequest, res: Response, next: NextFunction): void => {
        const startNs = process.hrtime.bigint();
        const requestId = resolveRequestId(req.headers['x-request-id']);
        res.setHeader('X-Request-Id', requestId);

        res.on('finish', () => {
            const disabled =
                process.env.ACCESS_LOG_ENABLED === 'false' ||
                (process.env.NODE_ENV === 'test' && !options.forceEnable);
            if (disabled) return;

            const durationMs = Number((process.hrtime.bigint() - startNs) / BigInt(1_000_000));
            const statusCode = res.statusCode;
            const level: AccessLogEntry['level'] =
                statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';

            const entry: AccessLogEntry = {
                timestamp: new Date().toISOString(),
                level,
                type: 'http_access',
                requestId,
                method: req.method,
                path: stripQueryString(req.originalUrl || req.url || '/'),
                statusCode,
                durationMs,
                ip: req.ip || 'unknown',
                userId: req.user?.userId ? String(req.user.userId) : null,
                pharmacyId: req.user?.pharmacyId ? String(req.user.pharmacyId) : null,
                userAgent: String(req.headers['user-agent'] || '').slice(0, 200)
            };

            write(JSON.stringify(entry));
        });

        next();
    };
};

const accessLogger = createAccessLogger();
export default accessLogger;
