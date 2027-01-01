
import { Router, RequestHandler } from 'express';
import mongoose from 'mongoose';

import { colomboToday } from '../services/eligibleStock';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PharmacySetting from '../models/PharmacySetting';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';

import {
    PublicMedicineDTO,
    PublicAvailabilityDTO
} from '../dto/community.dto';

const router = Router();

const publicPharmacyFilter = {
    status: 'ACTIVE',
    isPubliclyVisible: true,
    publicApprovedAt: { $ne: null }
};

// Old snapshots without a known expiry boundary are trusted for the calculation day only.
function currentPublicSnapshot(now = new Date()) {
    const start = new Date(colomboToday(now) + 'T00:00:00+05:30');
    return {
        isPubliclyVisible: true,
        lastUpdatedAt: { $lte: now },
        $or: [
            { recheckAt: { $gt: now } },
            { recheckAt: null, lastUpdatedAt: { $gte: start } }
        ]
    };
}

// Check the current pharmacy policy even when the snapshot predates the setting.
async function publicPharmacies(pharmacyIds: mongoose.Types.ObjectId[]) {
    const disabled = await PharmacySetting.distinct('pharmacyId', {
        pharmacyId: { $in: pharmacyIds }, publicAvailabilityEnabled: false
    });
    return mongoose.connection.collection('pharmacies')
        .find({ _id: { $in: pharmacyIds, $nin: disabled }, ...publicPharmacyFilter })
        .project({ _id: 1 })
        .toArray();
}
// GET /api/v1/public/medicines?q=paracetamol
const searchMedicines: RequestHandler = async (req, res) => {
    try {
        const q = typeof req.query.q === 'string'
            ? req.query.q.trim().slice(0, 120)
            : '';

        if (q.length < 2) {
            res.status(400).json({
                success: false,
                message: 'Enter at least two characters'
            });
            return;
        }

        const escapedQuery = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const searchRegex = new RegExp(escapedQuery, 'i');

        const matchingMedicines = await MedicineCatalog.find({
            status: 'ACTIVE',
            $or: [
                { medicineName: searchRegex },
                { genericName: searchRegex },
                { brandTradeName: searchRegex }
            ]
        })
            .select(
                '_id medicineName genericName brandTradeName strength dosageForm prescriptionRequired'
            )
            .sort({ medicineName: 1 })
            .limit(50)
            .lean();

        if (matchingMedicines.length === 0) {
            res.status(200).json({
                success: true,
                message: 'Public medicines retrieved successfully',
                query: q,
                data: []
            });
            return;
        }

        const medicineIds = matchingMedicines.map(
            medicine => medicine._id
        );

        // Find public availability snapshots for the matching medicines.
        const snapshots = await PublicAvailabilitySnapshot.find({
            medicineId: { $in: medicineIds },
            ...currentPublicSnapshot()
        })
            .select('medicineId pharmacyId')
            .lean();

        if (snapshots.length === 0) {
            res.status(200).json({
                success: true,
                message: 'Public medicines retrieved successfully',
                query: q,
                data: []
            });
            return;
        }

        const pharmacyIds = [
            ...new Map(
                snapshots.map(snapshot => [
                    String(snapshot.pharmacyId),
                    snapshot.pharmacyId
                ])
            ).values()
        ];

        // Keep only active, approved, publicly visible pharmacies.
        const eligiblePharmacies = await mongoose.connection
            .collection('pharmacies')
            .find({
                _id: { $in: pharmacyIds },
                ...publicPharmacyFilter
            })
            .project({ _id: 1 })
            .toArray();

        if (eligiblePharmacies.length === 0) {
            res.status(200).json({
                success: true,
                message: 'Public medicines retrieved successfully',
                query: q,
                data: []
            });
            return;
        }

        const eligiblePharmacyIds = eligiblePharmacies.map(
            pharmacy => pharmacy._id
        );

        // Find active public medicine links belonging to eligible pharmacies.
        const publicLinks = await PharmacyMedicine.find({
            medicineId: { $in: medicineIds },
            pharmacyId: { $in: eligiblePharmacyIds },
            status: 'ACTIVE',
            isPubliclyVisible: true
        })
            .select('medicineId pharmacyId')
            .lean();

        // Match snapshots and links using the same pharmacy + medicine pair.
        const snapshotPairs = new Set(
            snapshots.map(snapshot =>
                `${String(snapshot.medicineId)}:${String(snapshot.pharmacyId)}`
            )
        );

        const publiclyAvailableMedicineIds = new Set<string>();

        for (const link of publicLinks) {
            const pairKey =
                `${String(link.medicineId)}:${String(link.pharmacyId)}`;

            if (snapshotPairs.has(pairKey)) {
                publiclyAvailableMedicineIds.add(String(link.medicineId));
            }
        }

        const publicMedicines: PublicMedicineDTO[] =
            matchingMedicines
                .filter(medicine =>
                    publiclyAvailableMedicineIds.has(String(medicine._id))
                )
                .map(medicine => ({
                    id: String(medicine._id),
                    medicineName: medicine.medicineName || '',
                    genericName: medicine.genericName || '',
                    brandTradeName: medicine.brandTradeName || '',
                    strength: medicine.strength || '',
                    dosageForm: medicine.dosageForm || '',
                    prescriptionRequired:
                        medicine.prescriptionRequired ?? false
                }));

        res.status(200).json({
            success: true,
            message: 'Public medicines retrieved successfully',
            query: q,
            data: publicMedicines
        });
    } catch (error) {
        console.error('Public medicine search error:', error);

        res.status(500).json({
            success: false,
            message: 'Unable to retrieve public medicines'
        });
    }
};

// GET /api/v1/public/medicines/:id/availability
const getMedicineAvailability: RequestHandler = async (req, res) => {
    try {
        const medicineId = String(req.params.id);

        if (!mongoose.Types.ObjectId.isValid(medicineId)) {
            res.status(400).json({
                success: false,
                message: 'Invalid medicine ID'
            });
            return;
        }

        const medicineExists = await MedicineCatalog.exists({
            _id: medicineId,
            status: 'ACTIVE'
        });

        if (!medicineExists) {
            res.status(404).json({
                success: false,
                message: 'Public medicine not found'
            });
            return;
        }

        const snapshots = await PublicAvailabilitySnapshot.find({
            medicineId: new mongoose.Types.ObjectId(medicineId),
            ...currentPublicSnapshot()
        })
            .select('medicineId pharmacyId availabilityStatus lastUpdatedAt')
            .lean();

        if (snapshots.length === 0) {
            res.status(200).json({
                success: true,
                message: 'No public availability information found',
                medicineId,
                data: []
            });
            return;
        }

        const pharmacyIds = snapshots.map(
            snapshot => snapshot.pharmacyId
        );

        const eligiblePharmacies = await mongoose.connection
            .collection('pharmacies')
            .find({
                _id: { $in: pharmacyIds },
                ...publicPharmacyFilter
            })
            .project({ _id: 1 })
            .toArray();

        const eligiblePharmacyIds = new Set(
            eligiblePharmacies.map(pharmacy => String(pharmacy._id))
        );

        const publicLinks = await PharmacyMedicine.find({
            medicineId: new mongoose.Types.ObjectId(medicineId),
            pharmacyId: { $in: eligiblePharmacies.map(p => p._id) },
            status: 'ACTIVE',
            isPubliclyVisible: true
        })
            .select('pharmacyId')
            .lean();

        const linkedPharmacyIds = new Set(
            publicLinks.map(link => String(link.pharmacyId))
        );

        const availability: PublicAvailabilityDTO[] = snapshots
            .filter(snapshot => {
                const pharmacyId = String(snapshot.pharmacyId);

                return eligiblePharmacyIds.has(pharmacyId)
                    && linkedPharmacyIds.has(pharmacyId);
            })
            .map(snapshot => ({
                medicineId: String(snapshot.medicineId),
                pharmacyId: String(snapshot.pharmacyId),
                availabilityStatus: snapshot.availabilityStatus,
                lastUpdatedAt: new Date(snapshot.lastUpdatedAt).toISOString()
            }));

        res.status(200).json({
            success: true,
            message: 'Medicine availability retrieved successfully',
            medicineId,
            data: availability
        });
    } catch (error) {
        console.error('Public medicine availability error:', error);

        res.status(500).json({
            success: false,
            message: 'Unable to retrieve medicine availability'
        });
    }
};

router.get('/', searchMedicines);
router.get('/:id/availability', getMedicineAvailability);

export default router;
