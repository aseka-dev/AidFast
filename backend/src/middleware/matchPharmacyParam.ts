import { Response, NextFunction } from 'express';
import { AuthRequest } from './authMiddleware';

// Rejects requests where the URL pharmacy differs from the pharmacy in the token.
const matchPharmacyParam = (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): void => {
    if (!req.user?.pharmacyId) {
        res.status(400).json({
            success: false,
            status: 'fail',
            code: 'PHARMACY_SELECTION_REQUIRED',
            message: 'Please select a pharmacy first'
        });
        return;
    }

    const rawPharmacyParam = req.params.pharmacyId;
    if (rawPharmacyParam !== undefined) {
        const isInvalidParam =
            Array.isArray(rawPharmacyParam) ||
            typeof rawPharmacyParam !== 'string' ||
            rawPharmacyParam.trim() === '' ||
            rawPharmacyParam !== String(req.user.pharmacyId);

        if (isInvalidParam) {
            res.status(403).json({
                success: false,
                status: 'fail',
                code: 'CROSS_PHARMACY_ACCESS_DENIED',
                message: 'You cannot access another pharmacy'
            });
            return;
        }
    }

    next();
};

export default matchPharmacyParam;
