
import { Router, RequestHandler } from 'express';
import type {
    SubmitMedicineRequestDTO
} from '../dto/community.dto';

import {
    medicineRequestSubmissionLimit,
    medicineRequestTrackingLimit
} from '../middleware/publicRequestRateLimit';

import {
    submitMedicineRequest as saveMedicineRequest,
    trackMedicineRequest
} from '../services/medicineRequestService';


const router = Router();

// POST /api/v1/public/medicine-requests
const submitMedicineRequest: RequestHandler = async (req, res) => {

    const request = (req.body ?? {}) as Partial<SubmitMedicineRequestDTO>;

    // Validate medicine name
    if (
        typeof request.medicineName !== 'string' ||
        !request.medicineName.trim()
    ) {
        res.status(400).json({
            success: false,
            message: 'Medicine name is required'
        });
        return;
    }

    // Validate request destination
    if (
        request.requestDestination !== 'NEARBY_PARTICIPATING_PHARMACIES' &&
        request.requestDestination !== 'SPECIFIC_PHARMACY'
    ) {
        res.status(400).json({
            success: false,
            message: 'Valid request destination is required'
        });
        return;
    }

    // Validate selected pharmacy
    if (
        request.requestDestination === 'SPECIFIC_PHARMACY' &&
        (
            typeof request.selectedPharmacyId !== 'string' ||
            !request.selectedPharmacyId.trim()
        )
    ) {
        res.status(400).json({
            success: false,
            message: 'Please select a pharmacy'
        });
        return;
    }

    // Validate preferred area
    if (
        request.requestDestination === 'NEARBY_PARTICIPATING_PHARMACIES' &&
        (
            typeof request.preferredTownArea !== 'string' ||
            !request.preferredTownArea.trim()
        )
    ) {
        res.status(400).json({
            success: false,
            message: 'Preferred town or area is required'
        });
        return;
    }
// Validate contact preference
if (
    request.contactPreference !== 'REFERENCE_ONLY' &&
    request.contactPreference !== 'PHONE'
) {
    res.status(400).json({
        success: false,
        message: 'Please select a valid contact preference'
    });
    return;
}

// Validate phone and consent only when phone contact is selected
if (request.contactPreference === 'PHONE') {
    if (
        typeof request.phone !== 'string' ||
        !/^\+?[0-9]{9,15}$/.test(request.phone.trim())
    ) {
        res.status(400).json({
            success: false,
            message: 'Valid phone number is required'
        });
        return;
    }

    if (request.consentAccepted !== true) {
        res.status(400).json({
            success: false,
            message: 'Customer consent is required'
        });
        return;
    }
}

// Do not accept phone details for reference-only requests
if (
    request.contactPreference === 'REFERENCE_ONLY' &&
    request.phone?.trim()
) {
    res.status(400).json({
        success: false,
        message: 'Phone number must not be provided for reference-only requests'
    });
    return;
}

    // Submit the request through the service layer.
// The service handles encryption and pharmacy routing.
        try {
        const result = await saveMedicineRequest(
            request as SubmitMedicineRequestDTO
        );

        res.status(201).json({
            success: true,
            data: result
        });
    } catch (error) {
        console.error(
            'Medicine request submission failed:',
            error instanceof Error ? error.message : 'Unknown error'
        );

        res.status(500).json({
            success: false,
            message: 'Unable to submit medicine request'
        });
    }
};
// POST /api/v1/public/medicine-requests/track
const trackPublicMedicineRequest: RequestHandler = async (req, res) => {
    const { requestReference, trackingToken } = req.body ?? {};

    // Validate tracking credentials
    if (
        typeof requestReference !== 'string' ||
        typeof trackingToken !== 'string' ||
        !requestReference.trim() ||
        !trackingToken.trim()
    ) {
        res.status(400).json({
            success: false,
            message: 'Request reference and tracking token are required'
        });
        return;
    }

    try {
        const result = await trackMedicineRequest(
            requestReference.trim(),
            trackingToken.trim()
        );

        // Use the same response for unknown references and invalid tokens.
        if (!result) {
            res.status(404).json({
                success: false,
                message: 'Invalid request reference or tracking token'
            });
            return;
        }

        res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        console.error(
            'Medicine request tracking failed:',
            error instanceof Error ? error.message : 'Unknown error'
        );

        res.status(500).json({
            success: false,
            message: 'Unable to retrieve medicine request status'
        });
    }
};

router.post(
    '/',
    medicineRequestSubmissionLimit,
    submitMedicineRequest
);
// Public medicine request tracking
router.post(
    '/track',
    medicineRequestTrackingLimit,
    trackPublicMedicineRequest
);

export default router;
