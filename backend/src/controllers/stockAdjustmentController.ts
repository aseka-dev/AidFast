import type { RequestHandler } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../middleware/authMiddleware';
import { InventoryWorkflowError } from '../services/adjustmentRules';
import { StockPostingError } from '../services/stockPostingRules';
import { adjustmentFilters, listStockAdjustments, objectId } from '../services/stockAdjustmentRead';
import {
  type AdjustmentActor, createStockAdjustment, transitionStockAdjustment, postStockAdjustment
} from '../services/stockAdjustmentService';

const reason = z.string().trim().min(3).max(500);
const draft = z.object({
  batchId: objectId, adjustmentType: z.enum(['STOCK_COUNT', 'DATA_CORRECTION', 'OTHER']),
  quantityDelta: z.number().refine(n => Number.isSafeInteger(n) && n !== 0), reason
}).strict();
const empty = z.object({}).strict();
const rejection = z.object({ comment: reason }).strict();
const posting = z.object({ expectedQuantity: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() }).strict();

function endpoint(handler: (actor: AdjustmentActor, req: AuthRequest) => Promise<object>, code = 200): RequestHandler {
  return async (req: AuthRequest, res) => {
    try {
      const { pharmacyId, userId } = req.user!;
      if (!pharmacyId || !userId) throw new InventoryWorkflowError('Select a pharmacy', 403);
      const result = await handler({ pharmacyId, actorId: userId, ipAddress: req.ip }, req);
      res.status(code).json({ success: true, ...result });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ success: false, message: 'Invalid adjustment request', errors: error.flatten() });
      } else if (error instanceof InventoryWorkflowError || error instanceof StockPostingError) {
        res.status(error.httpStatus).json({ success: false, message: error.message });
      } else {
        console.error('Stock adjustment request failed', error);
        res.status(500).json({ success: false, message: 'Stock adjustment request failed. Refresh and try again.' });
      }
    }
  };
}

export const list = endpoint((actor, req) =>
  listStockAdjustments(actor.pharmacyId, adjustmentFilters.parse(req.query)));

export const detail = endpoint(async (actor, req) => {
  const id = objectId.parse(req.params.adjustmentId);
  const result = await listStockAdjustments(actor.pharmacyId, { page: 1, limit: 1 }, id);
  if (!result.data.length) throw new InventoryWorkflowError('Adjustment not found', 404);
  return { data: result.data[0] };
});

export const create = endpoint(async (actor, req) =>
  ({ data: await createStockAdjustment(actor, draft.parse(req.body)) }), 201);

export const transition = (target: 'PENDING' | 'APPROVED' | 'REJECTED') => endpoint(async (actor, req) => {
  const id = objectId.parse(req.params.adjustmentId);
  if (target === 'REJECTED') {
    const { comment } = rejection.parse(req.body);
    const row = await transitionStockAdjustment(actor, id, { target, comment });
    return { data: { ...row.toObject(), reviewComment: row.rejectionReason } };
  }
  empty.parse(req.body ?? {});
  return { data: await transitionStockAdjustment(actor, id, { target }) };
});

export const post = endpoint(async (actor, req) => {
  const { expectedQuantity } = posting.parse(req.body ?? {});
  return { data: await postStockAdjustment(actor, objectId.parse(req.params.adjustmentId), expectedQuantity) };
});
