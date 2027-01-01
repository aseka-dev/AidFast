import type { Request, Response, NextFunction } from 'express';

/**
 * Lightweight zero-dependency HTTP security headers middleware.
 * Disables MIME sniffing, framing, referrer leakage, and unnecessary browser features,
 * and enforces HSTS on staging/production deployments.
 */
const securityHeaders = (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const env = (process.env.NODE_ENV || '').trim().toLowerCase();
    if (env === 'staging' || env === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
};

export default securityHeaders;
