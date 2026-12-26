
import { rateLimit } from 'express-rate-limit';

// Limit anonymous medicine request submissions.
export const medicineRequestSubmissionLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: 'Too many medicine requests. Please try again later.'
    }
});

// Limit public request tracking attempts.
export const medicineRequestTrackingLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: 'Too many tracking attempts. Please try again later.'
    }
});
