export interface EnvValidationResult {
    valid: boolean;
    errors: string[];
    warnings: string[];
}

const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
const PLACEHOLDER_REGEX = /^(<.*>|replace-with|changeme|your[-_]|example|test[-_]secret|secret$)/i;

const isValidOrigin = (origin: string): boolean => {
    try {
        const parsed = new URL(origin);
        return (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            parsed.pathname === '/' &&
            !parsed.search &&
            !parsed.hash &&
            !parsed.username &&
            !parsed.password
        );
    } catch {
        return false;
    }
};

/**
 * Pure validator for required AidFast runtime environment variables.
 * Never includes secret values in returned error or warning strings.
 */
export const validateRuntimeEnv = (
    env: NodeJS.ProcessEnv = process.env
): EnvValidationResult => {
    const errors: string[] = [];
    const warnings: string[] = [];

    const nodeEnv = (env.NODE_ENV || 'development').trim().toLowerCase();
    const isStrictEnv = nodeEnv === 'staging' || nodeEnv === 'production';

    // 1. MONGO_URI
    const mongoUri = env.MONGO_URI?.trim() || '';
    if (!mongoUri) {
        errors.push('MONGO_URI is required');
    } else if (!mongoUri.startsWith('mongodb://') && !mongoUri.startsWith('mongodb+srv://')) {
        errors.push('MONGO_URI must start with mongodb:// or mongodb+srv://');
    } else if (isStrictEnv && PLACEHOLDER_REGEX.test(mongoUri)) {
        errors.push('MONGO_URI appears to use a placeholder value');
    }

    // 2. JWT_SECRET
    const jwtSecret = env.JWT_SECRET?.trim() || '';
    if (!jwtSecret) {
        errors.push('JWT_SECRET is required');
    } else if (isStrictEnv && jwtSecret.length < 32) {
        errors.push('JWT_SECRET must be at least 32 characters in staging/production');
    } else if (isStrictEnv && PLACEHOLDER_REGEX.test(jwtSecret)) {
        errors.push('JWT_SECRET appears to use a placeholder value');
    } else if (!isStrictEnv && jwtSecret.length < 16) {
        warnings.push('JWT_SECRET is shorter than 16 characters');
    }

    // 3. PHONE_ENCRYPTION_KEY (strictly 64 hex chars = 32 bytes for AES-256-GCM)
    const phoneKey = env.PHONE_ENCRYPTION_KEY?.trim() || '';
    if (!phoneKey) {
        if (isStrictEnv) {
            errors.push('PHONE_ENCRYPTION_KEY is required in staging/production');
        } else {
            warnings.push('PHONE_ENCRYPTION_KEY is not set; public phone encryption endpoints will fail');
        }
    } else if (!HEX_64_REGEX.test(phoneKey)) {
        errors.push('PHONE_ENCRYPTION_KEY must be a 64-character hexadecimal string (32 bytes)');
    }

    // 4. CORS_ORIGINS
    const corsOrigins = env.CORS_ORIGINS?.trim() || '';
    if (!corsOrigins) {
        if (isStrictEnv) {
            errors.push('CORS_ORIGINS is required in staging/production');
        }
    } else {
        const origins = corsOrigins.split(',').map((o) => o.trim()).filter(Boolean);
        if (origins.length === 0) {
            errors.push('CORS_ORIGINS must contain at least one valid origin');
        }
        for (const origin of origins) {
            if (origin === '*') {
                errors.push('CORS_ORIGINS must not use wildcard "*" because credentials are enabled');
            } else if (!isValidOrigin(origin)) {
                errors.push(`CORS_ORIGINS contains an invalid origin (must be scheme + host + optional port, no path): ${origin}`);
            } else if (isStrictEnv && origin.startsWith('http://') && !origin.includes('localhost')) {
                warnings.push(`CORS_ORIGINS entry uses http:// instead of https://: ${origin}`);
            }
        }
    }

    // 5. PORT (optional)
    if (env.PORT !== undefined && env.PORT.trim() !== '') {
        const portNum = Number(env.PORT);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
            errors.push('PORT must be an integer between 1 and 65535');
        }
    }

    return {
        valid: errors.length === 0,
        errors,
        warnings
    };
};

/**
 * Throws an Error listing all invalid env keys if validation fails.
 */
export const assertRuntimeEnv = (env: NodeJS.ProcessEnv = process.env): void => {
    const result = validateRuntimeEnv(env);
    for (const warning of result.warnings) {
        console.warn(`[env warning] ${warning}`);
    }
    if (!result.valid) {
        throw new Error(`Invalid environment configuration:\n - ${result.errors.join('\n - ')}`);
    }
};
