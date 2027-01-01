import { Router, RequestHandler } from 'express';
import mongoose from 'mongoose';
import type { PublicPharmacyDTO } from '../dto/community.dto';
import MedicineCatalog from '../models/MedicineCatalog';
import PharmacyMedicine from '../models/PharmacyMedicine';
import PublicAvailabilitySnapshot from '../models/PublicAvailabilitySnapshot';

const router = Router();

const publicPharmacyFilter = {
    status: 'ACTIVE',
    isPubliclyVisible: true,
    publicApprovedAt: { $ne: null }
};

// GET /api/v1/public/pharmacies?area=Kandana
const getPublicPharmacies: RequestHandler = async (req, res) => {
    try {
        const area = typeof req.query.area === 'string'
            ? req.query.area.trim()
            : '';

        const filter: Record<string, unknown> = {
            ...publicPharmacyFilter
        };

        if (area) {
            const escapedArea = area.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const areaRegex = new RegExp(escapedArea, 'i');

            filter.$or = [
                { city: areaRegex },
                { district: areaRegex },
                { address: areaRegex }
            ];
        }

        const records = await mongoose.connection
            .collection('pharmacies')
            .find(filter)
            .project({
                name: 1,
                pharmacyName: 1,
                address: 1,
                city: 1,
                district: 1,
                latitude: 1,
                longitude: 1,
                openingHours: 1
            })
            .sort({ name: 1 })
            .toArray();

        const pharmacies: PublicPharmacyDTO[] = records.map((pharmacy) => ({
            id: pharmacy._id.toString(),
            pharmacyName: pharmacy.pharmacyName || pharmacy.name || '',
            address: pharmacy.address || '',
            city: pharmacy.city || '',
            district: pharmacy.district || '',
            latitude: typeof pharmacy.latitude === 'number'
                ? pharmacy.latitude
                : undefined,
            longitude: typeof pharmacy.longitude === 'number'
                ? pharmacy.longitude
                : undefined,
            openingHours: Array.isArray(pharmacy.openingHours)
                ? pharmacy.openingHours
                : undefined
        }));

        res.status(200).json({
            success: true,
            message: 'Public pharmacies retrieved successfully',
            area,
            data: pharmacies
        });
    } catch (error) {
        console.error('Public pharmacy directory error:', error);

        res.status(500).json({
            success: false,
            message: 'Unable to retrieve public pharmacies'
        });
    }
};

// GET /api/v1/public/pharmacies/:id/medicines?q=paracetamol
const getPublicPharmacyMedicines: RequestHandler = async (req, res) => {
    try {
        const pharmacyId = String(req.params.id);

        if (!mongoose.Types.ObjectId.isValid(pharmacyId)) {
            res.status(400).json({
                success: false,
                message: 'Invalid pharmacy ID'
            });
            return;
        }

        const pharmacyObjectId = new mongoose.Types.ObjectId(pharmacyId);

        const pharmacy = await mongoose.connection
            .collection('pharmacies')
            .findOne({
                _id: pharmacyObjectId,
                ...publicPharmacyFilter
            });

        if (!pharmacy) {
            res.status(404).json({
                success: false,
                message: 'Public pharmacy not found'
            });
            return;
        }

        const q = typeof req.query.q === 'string'
            ? req.query.q.trim().slice(0, 120)
            : '';

        if (q && q.length < 2) {
            res.status(400).json({
                success: false,
                message: 'Search query must contain at least two characters'
            });
            return;
        }

        const publicLinks = await PharmacyMedicine.find({
            pharmacyId: pharmacyObjectId,
            status: 'ACTIVE',
            isPubliclyVisible: true
        })
            .select('medicineId publicDescription')
            .lean();

        if (publicLinks.length === 0) {
            res.status(200).json({
                success: true,
                message: 'Public pharmacy medicines retrieved successfully',
                pharmacyId,
                data: []
            });
            return;
        }

        const medicineIds = publicLinks.map(link => link.medicineId);

        const snapshots = await PublicAvailabilitySnapshot.find({
            pharmacyId: pharmacyObjectId,
            medicineId: { $in: medicineIds },
            isPubliclyVisible: true
        })
            .select('medicineId availabilityStatus lastUpdatedAt')
            .lean();

        const snapshotMap = new Map(
            snapshots.map(snapshot => [
                String(snapshot.medicineId),
                snapshot
            ])
        );

        const escapedQuery = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const searchRegex = q ? new RegExp(escapedQuery, 'i') : null;

        const medicineFilter: Record<string, unknown> = {
            _id: { $in: medicineIds },
            status: 'ACTIVE'
        };

        if (searchRegex) {
            medicineFilter.$or = [
                { medicineName: searchRegex },
                { genericName: searchRegex },
                { brandTradeName: searchRegex }
            ];
        }

        const medicines = await MedicineCatalog.find(medicineFilter)
            .select(
                '_id medicineName genericName brandTradeName strength dosageForm prescriptionRequired'
            )
            .sort({ medicineName: 1 })
            .limit(100)
            .lean();

        const linkMap = new Map(
            publicLinks.map(link => [
                String(link.medicineId),
                link
            ])
        );

        const data = medicines
            .filter(medicine => snapshotMap.has(String(medicine._id)))
            .map(medicine => {
                const medicineId = String(medicine._id);
                const snapshot = snapshotMap.get(medicineId)!;
                const link = linkMap.get(medicineId);

                return {
                    id: medicineId,
                    medicineName: medicine.medicineName || '',
                    genericName: medicine.genericName || '',
                    brandTradeName: medicine.brandTradeName || '',
                    strength: medicine.strength || '',
                    dosageForm: medicine.dosageForm || '',
                    prescriptionRequired:
                        medicine.prescriptionRequired ?? false,
                    availabilityStatus: snapshot.availabilityStatus,
                    lastUpdatedAt: new Date(
                        snapshot.lastUpdatedAt
                    ).toISOString(),
                    publicDescription: link?.publicDescription || ''
                };
            });

        res.status(200).json({
            success: true,
            message: 'Public pharmacy medicines retrieved successfully',
            pharmacyId,
            query: q,
            data
        });
    } catch (error) {
        console.error('Public pharmacy medicines error:', error);

        res.status(500).json({
            success: false,
            message: 'Unable to retrieve public pharmacy medicines'
        });
    }
};

// GET /api/v1/public/pharmacies/:id
const getPublicPharmacyById: RequestHandler = async (req, res) => {
    try {
        const pharmacyId = String(req.params.id);

        if (!mongoose.Types.ObjectId.isValid(pharmacyId)) {
            res.status(400).json({
                success: false,
                message: 'Invalid pharmacy ID'
            });
            return;
        }

        const pharmacy = await mongoose.connection
            .collection('pharmacies')
            .findOne(
                {
                    _id: new mongoose.Types.ObjectId(pharmacyId),
                    ...publicPharmacyFilter
                },
                {
                    projection: {
                        name: 1,
                        pharmacyName: 1,
                        address: 1,
                        city: 1,
                        district: 1,
                        latitude: 1,
                        longitude: 1,
                        openingHours: 1,
                        description: 1
                    }
                }
            );

        if (!pharmacy) {
            res.status(404).json({
                success: false,
                message: 'Public pharmacy not found'
            });
            return;
        }

        const data: PublicPharmacyDTO = {
            id: pharmacy._id.toString(),
            pharmacyName: pharmacy.pharmacyName || pharmacy.name || '',
            address: pharmacy.address || '',
            city: pharmacy.city || '',
            district: pharmacy.district || '',
            latitude: typeof pharmacy.latitude === 'number'
                ? pharmacy.latitude
                : undefined,
            longitude: typeof pharmacy.longitude === 'number'
                ? pharmacy.longitude
                : undefined,
            openingHours: Array.isArray(pharmacy.openingHours)
                ? pharmacy.openingHours
                : undefined
        };

        res.status(200).json({
            success: true,
            message: 'Public pharmacy details retrieved successfully',
            data: {
                ...data,
                description: pharmacy.description || ''
            }
        });
    } catch (error) {
        console.error('Public pharmacy details error:', error);

        res.status(500).json({
            success: false,
            message: 'Unable to retrieve public pharmacy details'
        });
    }
};

router.get('/', getPublicPharmacies);
router.get('/:id/medicines', getPublicPharmacyMedicines);
router.get('/:id', getPublicPharmacyById);

export default router;
