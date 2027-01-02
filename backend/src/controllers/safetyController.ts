
import mongoose from 'mongoose';
import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/authMiddleware';

import SafetyNotice from '../models/SafetyNotice';
import SafetyNoticeMatch from '../models/SafetyNoticeMatch';
import Batch from '../models/Batch';

import { batchSafetyService } from '../services/batchSafetyContract';
import { InventoryWorkflowError } from '../services/adjustmentRules';

import { z } from 'zod';

// ============================================
// GET: List safety notices
// ============================================

export const listSafetyNotices = async (
    req: Request,
    res: Response
) => {
    try {
        const { search, status } = req.query;

        const filter: Record<string, unknown> = {};

        if (typeof status === 'string' && status !== 'ALL') {
            filter.verificationStatus = status;
        }

        if (typeof search === 'string' && search.trim()) {
            const keyword = search.trim();

            const regex = new RegExp(
                keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                'i'
            );

            filter.$or = [
                { referenceNumber: regex },
                { source: regex },
                { description: regex },
                { affectedBatchNumbers: regex }
            ];
        }

        const notices = await SafetyNotice.find(filter)
            .populate('medicineId')
            .sort({ noticeDate: -1 })
            .lean();

        return res.status(200).json({
            success: true,
            data: notices,
            total: notices.length
        });
    } catch (error) {
        console.error('List safety notices error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve safety notices'
        });
    }
};

// ============================================
// POST: Create safety notice
// ============================================

export const createSafetyNotice = async (
    req: AuthRequest,
    res: Response
) => {
    try {
        const {
            medicineId,
            noticeType,
            referenceNumber,
            source,
            sourceUrl,
            noticeDate,
            description,
            affectedBatchNumbers
        } = req.body;

        if (
            !medicineId ||
            !mongoose.isValidObjectId(medicineId) ||
            !noticeType ||
            typeof referenceNumber !== 'string' ||
            !referenceNumber.trim() ||
            typeof source !== 'string' ||
            !source.trim() ||
            !noticeDate ||
            typeof description !== 'string' ||
            !description.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: 'Please provide all required safety notice details'
            });
        }

        if (!['RECALL', 'REVOCATION', 'OTHER'].includes(noticeType)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid notice type'
            });
        }

        const parsedDate = new Date(noticeDate);

        if (Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({
                success: false,
                message: 'Invalid notice date'
            });
        }

        if (
            affectedBatchNumbers !== undefined &&
            (!Array.isArray(affectedBatchNumbers) ||
                !affectedBatchNumbers.every(
                    (batch: unknown) => typeof batch === 'string'
                ))
        ) {
            return res.status(400).json({
                success: false,
                message: 'Affected batch numbers must be an array of strings'
            });
        }

        const notice = await SafetyNotice.create({
            medicineId,
            noticeType,
            referenceNumber: referenceNumber.trim(),
            source: source.trim(),
            sourceUrl:
                typeof sourceUrl === 'string'
                    ? sourceUrl.trim() || undefined
                    : undefined,
            noticeDate: parsedDate,
            description: description.trim(),

            affectedBatchNumbers: (affectedBatchNumbers || [])
                .map((batch: string) => batch.trim())
                .filter(Boolean),

            verificationStatus: 'PENDING'
        });

        return res.status(201).json({
            success: true,
            message: 'Safety notice created successfully',
            data: notice
        });
    } catch (error) {
        console.error('Create safety notice error:', error);

        if (
            error instanceof mongoose.Error.ValidationError ||
            (error as { code?: number })?.code === 11000
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid or duplicate safety notice details'
            });
        }

        return res.status(500).json({
            success: false,
            message: 'Unable to create safety notice'
        });
    }
};

// ============================================
// Update safety notice verification status
// ============================================

const updateNoticeStatus = async (
    req: AuthRequest,
    res: Response,
    status: 'VERIFIED' | 'REJECTED'
) => {
    try {
        const { noticeId } = req.params;

        if (!mongoose.isValidObjectId(noticeId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid safety notice ID'
            });
        }

        const notice = await SafetyNotice.findById(noticeId);

        if (!notice) {
            return res.status(404).json({
                success: false,
                message: 'Safety notice not found'
            });
        }

        if (notice.verificationStatus !== 'PENDING') {
            return res.status(400).json({
                success: false,
                message: 'Only pending notices can be verified or rejected'
            });
        }

        if (status === 'VERIFIED') {
            const userId = req.user?.userId;

            if (!userId || !mongoose.isValidObjectId(userId)) {
                return res.status(401).json({
                    success: false,
                    message: 'Valid authenticated user is required'
                });
            }

            notice.verificationStatus = 'VERIFIED';
            notice.verifiedBy = new mongoose.Types.ObjectId(userId);
            notice.verifiedAt = new Date();
        } else {
            notice.verificationStatus = 'REJECTED';
            notice.verifiedBy = undefined;
            notice.verifiedAt = undefined;
        }

        await notice.save();

        return res.status(200).json({
            success: true,
            message: `Safety notice ${status.toLowerCase()} successfully`,
            data: notice
        });
    } catch (error) {
        console.error('Update safety notice error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to update safety notice'
        });
    }
};

// ============================================
// PATCH: Verify safety notice
// ============================================

export const verifySafetyNotice = async (
    req: AuthRequest,
    res: Response
) => updateNoticeStatus(req, res, 'VERIFIED');

// ============================================
// PATCH: Reject safety notice
// ============================================

export const rejectSafetyNotice = async (
    req: AuthRequest,
    res: Response
) => updateNoticeStatus(req, res, 'REJECTED');

// ============================================
// GET: List inventory safety matches
// ============================================

export const listSafetyMatches = async (
    req: Request,
    res: Response
) => {
    try {
        const { pharmacyId } = req.params;

        if (!mongoose.isValidObjectId(pharmacyId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid pharmacy ID'
            });
        }

        const matches = await SafetyNoticeMatch.find({
            pharmacyId
        })
            .populate(
                'safetyNoticeId',
                'referenceNumber noticeType source noticeDate description verificationStatus'
            )
            .populate(
                'batchId',
                'batchNumber currentQuantity batchStatus safetyStatus expiryDate'
            )
            .sort({ matchedAt: -1 });

        return res.status(200).json({
            success: true,
            count: matches.length,
            data: matches
        });
    } catch (error) {
        console.error('List safety matches error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to load safety matches'
        });
    }
};

// ============================================
// POST: Run inventory matching
// ============================================

export const runSafetyMatching = async (
    req: Request,
    res: Response
) => {
    try {
        const { pharmacyId, noticeId } = req.params;

        if (
            !mongoose.isValidObjectId(pharmacyId) ||
            !mongoose.isValidObjectId(noticeId)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid pharmacy ID or safety notice ID'
            });
        }

        // Find a verified notice.
        const notice = await SafetyNotice.findOne({
            _id: noticeId,
            verificationStatus: 'VERIFIED',
            verifiedBy: { $ne: null },
            verifiedAt: { $ne: null }
        });

        if (!notice) {
            return res.status(404).json({
                success: false,
                message: 'Verified safety notice not found'
            });
        }

        // Remove empty and duplicate batch numbers.
        const batchNumbers = [
            ...new Set(
                (notice.affectedBatchNumbers || [])
                    .map(number => number.trim())
                    .filter(Boolean)
            )
        ];

        if (batchNumbers.length === 0) {
            return res.status(200).json({
                success: true,
                message: 'No affected batch numbers were specified in this notice',
                matchedCount: 0,
                data: []
            });
        }

        // Find batches belonging to this pharmacy and medicine.
        const batches = await Batch.find({
            pharmacyId,
            medicineId: notice.medicineId,
            batchNumber: { $in: batchNumbers }
        }).select('_id batchNumber');

        // Save matches without overwriting existing actions.
        for (const batch of batches) {
            await SafetyNoticeMatch.updateOne(
                {
                    pharmacyId,
                    safetyNoticeId: notice._id,
                    batchId: batch._id
                },
                {
                    $setOnInsert: {
                        matchStatus: 'POTENTIAL',
                        actionTaken: 'NONE',
                        matchedAt: new Date()
                    }
                },
                {
                    upsert: true
                }
            );
        }

        // Retrieve saved matches.
        const matches = await SafetyNoticeMatch.find({
            pharmacyId,
            safetyNoticeId: notice._id
        })
            .populate(
                'batchId',
                'batchNumber currentQuantity batchStatus safetyStatus expiryDate'
            )
            .populate(
                'safetyNoticeId',
                'referenceNumber noticeType source noticeDate description'
            )
            .sort({ matchedAt: -1 });

        return res.status(200).json({
            success: true,
            message: 'Safety matching completed successfully',
            matchedCount: batches.length,
            data: matches
        });
    } catch (error) {
        console.error('Run safety matching error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to run safety matching'
        });
    }
};

// ============================================
// POST: Apply safety action
// ============================================

export const applySafetyAction = async (
    req: AuthRequest,
    res: Response
) => {
    const safetyInput = z.object({
        action: z.enum(['BLOCK', 'QUARANTINE', 'RELEASE']),
        reason: z.string().trim().min(3).max(500),
        batchId: z.string().regex(/^[a-f0-9]{24}$/i),
        safetyNoticeId: z.string().regex(/^[a-f0-9]{24}$/i)
    }).strict();

    const parsed = safetyInput.safeParse(req.body);

    if (!parsed.success) {
        return res.status(400).json({
            success: false,
            message: 'Provide a valid action, reason, batch ID and notice ID'
        });
    }

    const matchId = req.params.matchId;

    if (!matchId || !mongoose.isValidObjectId(matchId)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid safety match ID'
        });
    }

    if (!req.user?.userId || !req.user.pharmacyId) {
        return res.status(401).json({
            success: false,
            message: 'Authenticated pharmacy user is required'
        });
    }

    try {
        const result = await batchSafetyService.applySafetyAction({
            ...parsed.data,
            matchId: String(matchId),
            pharmacyId: req.user.pharmacyId,
            requestedBy: req.user.userId,
            ipAddress: req.ip,
            idempotencyKey: [
                parsed.data.safetyNoticeId,
                parsed.data.batchId,
                parsed.data.action
            ].join(':')
        });

        return res.status(200).json({
            success: true,
            matchId,
            data: result,
            result
        });
    } catch (error) {
        if (error instanceof InventoryWorkflowError) {
            return res.status(error.httpStatus).json({
                success: false,
                message: error.message
            });
        }

        console.error('Apply safety action error:', error);

        return res.status(503).json({
            success: false,
            message: 'Unable to apply safety action. Check the batch before retrying.'
        });
    }
};
