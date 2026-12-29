import dotenv from 'dotenv';
import path from 'path';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

import connectDB from '../config/db';
import Pharmacy from '../models/Pharmacy';
import User from '../models/User';
import Role, { RoleName } from '../models/Role';
import PharmacyUser from '../models/PharmacyUser';
import PharmacySetting from '../models/PharmacySetting';
import { ROLE_PERMISSIONS } from '../config/permissions';

dotenv.config({
    path: path.resolve(__dirname, '../../.env')
});

export interface StagingSeedGuardResult {
    allowed: boolean;
    reason?: string;
}

/**
 * Pure safety gate preventing staging demo seeds from ever executing
 * against production or unintended databases.
 */
export const validateStagingSeedGuard = (
    env: NodeJS.ProcessEnv = process.env,
    actualDbName?: string
): StagingSeedGuardResult => {
    const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
    if (nodeEnv === 'production') {
        return {
            allowed: false,
            reason: 'Refusing to seed demo data when NODE_ENV is "production".'
        };
    }

    if (env.AIDFAST_ALLOW_STAGING_SEED !== 'YES') {
        return {
            allowed: false,
            reason: 'Set AIDFAST_ALLOW_STAGING_SEED=YES to explicitly authorize staging seeding.'
        };
    }

    const targetDb = (env.STAGING_SEED_TARGET_DB || '').trim();
    if (!targetDb || !targetDb.toLowerCase().includes('staging')) {
        return {
            allowed: false,
            reason: 'STAGING_SEED_TARGET_DB is required and must contain "staging".'
        };
    }

    if (!env.MONGO_URI?.trim()) {
        return {
            allowed: false,
            reason: 'MONGO_URI is required to connect to the staging database.'
        };
    }

    const demoPassword = env.SEED_DEMO_PASSWORD || '';
    if (demoPassword.length < 12) {
        return {
            allowed: false,
            reason: 'SEED_DEMO_PASSWORD is required and must be at least 12 characters.'
        };
    }

    if (actualDbName !== undefined) {
        const normalizedActual = actualDbName.trim();
        if (
            normalizedActual !== targetDb ||
            !normalizedActual.toLowerCase().includes('staging')
        ) {
            return {
                allowed: false,
                reason: `Connected database "${normalizedActual}" does not match STAGING_SEED_TARGET_DB "${targetDb}".`
            };
        }
    }

    return { allowed: true };
};

interface DemoPharmacySeed {
    key: 'north' | 'south';
    name: string;
    registrationNumber: string;
    address: string;
    contactNumber: string;
    email: string;
    status: 'ACTIVE';
    lowStockThreshold: number;
    publicAvailabilityEnabled: boolean;
}

interface DemoUserSeed {
    fullName: string;
    email: string;
    memberships: Array<{ pharmacyKey: 'north' | 'south'; role: RoleName }>;
}

// Synthetic, anonymized staging fixtures (RFC 2606 .invalid domain, zero real PII)
export const DEMO_PHARMACIES: DemoPharmacySeed[] = [
    {
        key: 'north',
        name: 'Demo Care Pharmacy - North',
        registrationNumber: 'DEMO-REG-NORTH-001',
        address: '100 Demo Avenue, District North',
        contactNumber: '+94 00 000 0001',
        email: 'demo-north@example.invalid',
        status: 'ACTIVE',
        lowStockThreshold: 10,
        publicAvailabilityEnabled: true
    },
    {
        key: 'south',
        name: 'Demo Health Pharmacy - South',
        registrationNumber: 'DEMO-REG-SOUTH-002',
        address: '200 Sample Street, District South',
        contactNumber: '+94 00 000 0002',
        email: 'demo-south@example.invalid',
        status: 'ACTIVE',
        lowStockThreshold: 15,
        publicAvailabilityEnabled: true
    }
];

export const DEMO_USERS: DemoUserSeed[] = [
    {
        fullName: 'Demo Administrator',
        email: 'demo-admin@example.invalid',
        memberships: [
            { pharmacyKey: 'north', role: 'ADMIN' },
            { pharmacyKey: 'south', role: 'ADMIN' }
        ]
    },
    {
        fullName: 'Demo Multi-Branch User',
        email: 'demo-multi@example.invalid',
        memberships: [
            { pharmacyKey: 'north', role: 'PHARMACIST' },
            { pharmacyKey: 'south', role: 'STAFF' }
        ]
    },
    {
        fullName: 'Demo Verifier Officer',
        email: 'demo-verifier@example.invalid',
        memberships: [
            { pharmacyKey: 'north', role: 'VERIFIER' }
        ]
    },
    {
        fullName: 'Demo Counter Staff',
        email: 'demo-staff@example.invalid',
        memberships: [
            { pharmacyKey: 'south', role: 'STAFF' }
        ]
    }
];

export const seedStagingDemo = async (): Promise<void> => {
    const preCheck = validateStagingSeedGuard(process.env);
    if (!preCheck.allowed) {
        console.error(`[seed:staging blocked] ${preCheck.reason}`);
        process.exitCode = 1;
        return;
    }

    const demoPassword = process.env.SEED_DEMO_PASSWORD!;

    try {
        console.log('Connecting to staging MongoDB...');
        await connectDB();

        const postCheck = validateStagingSeedGuard(process.env, mongoose.connection.name);
        if (!postCheck.allowed) {
            throw new Error(postCheck.reason);
        }

        // 1. Upsert finalized RBAC roles from ROLE_PERMISSIONS
        const roleIds = new Map<RoleName, mongoose.Types.ObjectId>();
        for (const [roleName, roleData] of Object.entries(ROLE_PERMISSIONS)) {
            const role = await Role.findOneAndUpdate(
                { name: roleName as RoleName },
                {
                    $set: {
                        name: roleName as RoleName,
                        description: roleData.description,
                        permissions: roleData.permissions
                    }
                },
                { upsert: true, new: true, runValidators: true }
            );
            roleIds.set(roleName as RoleName, role._id as mongoose.Types.ObjectId);
            console.log(`Role ready: ${roleName}`);
        }

        // 2. Upsert anonymized demo pharmacies & default tenant settings
        const pharmacyIds = new Map<'north' | 'south', mongoose.Types.ObjectId>();
        for (const p of DEMO_PHARMACIES) {
            const pharmacy = await Pharmacy.findOneAndUpdate(
                { registrationNumber: p.registrationNumber },
                {
                    $set: {
                        name: p.name,
                        address: p.address,
                        contactNumber: p.contactNumber,
                        email: p.email,
                        status: p.status
                    },
                    $setOnInsert: {
                        registrationNumber: p.registrationNumber
                    }
                },
                { upsert: true, new: true, runValidators: true }
            );

            pharmacyIds.set(p.key, pharmacy._id as mongoose.Types.ObjectId);

            await PharmacySetting.findOneAndUpdate(
                { pharmacyId: pharmacy._id },
                {
                    $setOnInsert: {
                        pharmacyId: pharmacy._id,
                        timezone: 'Asia/Colombo',
                        lowStockThreshold: p.lowStockThreshold,
                        publicAvailabilityEnabled: p.publicAvailabilityEnabled,
                        expiryAlertMonths: [12, 9, 6],
                        dateFormat: 'DD MMM YYYY',
                        currency: 'LKR — Sri Lankan Rupee'
                    }
                },
                { upsert: true, new: true, runValidators: true }
            );

            console.log(`Anonymized pharmacy ready: ${pharmacy.name}`);
        }

        // 3. Upsert anonymized multi-role users & memberships (no passwords logged)
        for (const u of DEMO_USERS) {
            let user = await User.findOne({ email: u.email }).select('+password');
            if (!user) {
                const hashedPassword = await bcrypt.hash(demoPassword, 12);
                user = await User.create({
                    fullName: u.fullName,
                    email: u.email,
                    password: hashedPassword,
                    isActive: true
                });
                console.log(`Created anonymized user: ${u.email}`);
            } else {
                console.log(`Existing anonymized user retained (password unchanged): ${u.email}`);
            }

            for (const m of u.memberships) {
                const pharmacyId = pharmacyIds.get(m.pharmacyKey);
                const roleId = roleIds.get(m.role);
                if (!pharmacyId || !roleId) {
                    throw new Error(`Missing pharmacy/role reference for ${u.email}`);
                }

                await PharmacyUser.findOneAndUpdate(
                    { userId: user._id, pharmacyId },
                    {
                        $set: {
                            userId: user._id,
                            pharmacyId,
                            roleId,
                            isActive: true
                        }
                    },
                    { upsert: true, new: true, runValidators: true }
                );
            }
        }

        console.log('\n==========================================');
        console.log('AidFast anonymized staging seed complete!');
        console.log('==========================================');
        console.log(`Database:   ${mongoose.connection.name}`);
        console.log(`Pharmacies: ${DEMO_PHARMACIES.length}`);
        console.log(`Users:      ${DEMO_USERS.length} (passwords intentionally not printed)`);
        console.log('==========================================');
    } catch (error) {
        console.error('Staging seed failed:', error instanceof Error ? error.message : error);
        process.exitCode = 1;
    } finally {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
            console.log('MongoDB connection closed.');
        }
    }
};

if (require.main === module) {
    void seedStagingDemo();
}
