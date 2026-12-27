import { Response } from 'express';
import PharmacyUser from '../models/PharmacyUser';
import { RoleName } from '../models/Role';
import { ROLE_PERMISSIONS } from '../config/permissions';
import { AuthRequest } from '../middleware/authMiddleware';

export const getMyPharmacies = async (
    req: AuthRequest,
    res: Response
): Promise<void> => {
    try {
        const memberships = await PharmacyUser.find({
            userId: req.user?.userId,
            isActive: true
        })
            .populate({
                path: 'pharmacyId',
                match: { status: 'ACTIVE' },
                select: 'name address contactNumber email'
            })
            .populate('roleId');

        const pharmacies = memberships
            .filter((item: any) => item.pharmacyId && item.roleId?.name)
            .map((item: any) => {
                const roleName = (item.roleId.name || '').toUpperCase() as RoleName;
                const configPermissions = ROLE_PERMISSIONS[roleName]?.permissions || [];
                const mergedPermissions = Array.from(
                    new Set([...configPermissions, ...(item.roleId.permissions || [])])
                );

                return {
                    pharmacy: item.pharmacyId,
                    role: item.roleId.name,
                    permissions: mergedPermissions
                };
            });

        res.status(200).json({
            count: pharmacies.length,
            pharmacies
        });

    } catch (error) {
        res.status(500).json({
            message: 'Unable to retrieve pharmacies'
        });
    }
};