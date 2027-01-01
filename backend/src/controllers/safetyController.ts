import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/authMiddleware';
import { batchSafetyService } from '../services/batchSafetyContract';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import { z } from 'zod';

const notImplemented = (res: Response, name: string, plannedDay: number) =>
    res.status(501).json({ message: `${name} is not implemented yet`, plannedDay });

export const listSafetyNotices = (_req: Request, res: Response) =>
    notImplemented(res, 'listSafetyNotices', 8);

export const createSafetyNotice = (_req: Request, res: Response) =>
    notImplemented(res, 'createSafetyNotice', 8);

export const verifySafetyNotice = (_req: Request, res: Response) =>
    notImplemented(res, 'verifySafetyNotice', 8);

export const rejectSafetyNotice = (_req: Request, res: Response) =>
    notImplemented(res, 'rejectSafetyNotice', 8);

export const listSafetyMatches = (_req: Request, res: Response) =>
    notImplemented(res, 'listSafetyMatches', 9);

export const runSafetyMatching = (_req: Request, res: Response) =>
    notImplemented(res, 'runSafetyMatching', 9);

const safetyInput = z.object({
    action: z.enum(['BLOCK', 'QUARANTINE', 'RELEASE']),
    reason: z.string().trim().min(3).max(500),
    batchId: z.string().regex(/^[a-f0-9]{24}$/i),
    safetyNoticeId: z.string().regex(/^[a-f0-9]{24}$/i)
}).strict();

export const applySafetyAction = async (req: AuthRequest, res: Response) => {
    const parsed = safetyInput.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ success: false, message: 'Provide a valid action, reason, batch ID and notice ID' });
        return;
    }
    const matchId = String(req.params.matchId);
    const { safetyNoticeId, batchId, action } = parsed.data;
    try {
        const result = await batchSafetyService.applySafetyAction({
            ...parsed.data, matchId, pharmacyId: String(req.user!.pharmacyId),
            requestedBy: String(req.user!.userId), ipAddress: req.ip,
            idempotencyKey: [safetyNoticeId, batchId, action].join(':')
        });
        res.json({ success: true, matchId, result, data: result });
    } catch (error) {
        if (error instanceof InventoryWorkflowError) {
            res.status(error.httpStatus).json({ success: false, message: error.message });
            return;
        }
        res.status(503).json({ success: false, message: 'Unable to apply safety action. Check the batch before retrying.' });
    }
};
