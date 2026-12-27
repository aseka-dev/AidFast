import { Response } from "express";
import mongoose from "mongoose";
import { ZodError, z } from "zod";
import { AuthRequest } from "../middleware/authMiddleware";
import { StockPostingError } from "../services/stockPostingRules";
import {
  approveStockAdjustment,
  createStockAdjustment,
  getStockAdjustment,
  listStockAdjustments,
  rejectStockAdjustment,
  StockAdjustmentError
} from "../services/stockAdjustmentService";
import auditLogger from "../utils/auditLogger";

const createSchema = z.object({
  batchId: z.string().refine(mongoose.isValidObjectId, "Invalid batch ID"),
  adjustmentType: z.enum(["STOCK_COUNT", "DATA_CORRECTION"]),
  quantityDelta: z.number().safe().int().refine((value) => value !== 0),
  reason: z.string().trim().min(3).max(500)
}).strict();

const rejectSchema = z.object({
  rejectionReason: z.string().trim().min(3).max(500)
}).strict();

const sendFailure = (res: Response, error: unknown, fallback: string) => {
  if (error instanceof StockAdjustmentError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message
    });
    return;
  }
  if (error instanceof StockPostingError) {
    res.status(error.httpStatus).json({
      success: false,
      message: error.message
    });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: error.issues.map((issue) => issue.message).join("; ")
    });
    return;
  }
  if (error instanceof mongoose.Error.ValidationError ||
      error instanceof mongoose.Error.CastError) {
    res.status(400).json({ success: false, message: error.message });
    return;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  ) {
    res.status(409).json({
      success: false,
      message: "Adjustment number already exists in this pharmacy"
    });
    return;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 20
  ) {
    res.status(503).json({
      success: false,
      message: "Stock adjustments require MongoDB transaction support"
    });
    return;
  }
  console.error(`${fallback}:`, error);
  res.status(500).json({ success: false, message: fallback });
};

const scope = (req: AuthRequest) => req.user!.pharmacyId!;

export const getStockAdjustments = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const records = await listStockAdjustments(scope(req));
    res.status(200).json({ success: true, data: records });
  } catch (error) {
    sendFailure(res, error, "Unable to retrieve stock adjustments");
  }
};

export const getStockAdjustmentById = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const record = await getStockAdjustment(
      String(req.params.id ?? ""),
      scope(req)
    );
    if (!record) {
      res.status(404).json({
        success: false,
        message: "Stock adjustment not found"
      });
      return;
    }
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    sendFailure(res, error, "Unable to retrieve stock adjustment");
  }
};

export const createStockAdjustmentRequest = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const input = createSchema.parse(req.body);
    const record = await createStockAdjustment({
      ...input,
      pharmacyId: scope(req),
      createdBy: req.user!.userId
    });
    await auditLogger({
      userId: req.user!.userId,
      pharmacyId: scope(req),
      action: "STOCK_ADJUSTMENT_CREATED",
      entity: "StockAdjustment",
      entityId: String(record._id),
      description: `Requested ${record.adjustmentType} ${record.quantityDelta > 0 ? "+" : ""}${record.quantityDelta}: ${record.reason}`,
      ipAddress: req.ip
    });
    res.status(201).json({
      success: true,
      message: "Stock adjustment submitted for review",
      data: record
    });
  } catch (error) {
    sendFailure(res, error, "Unable to create stock adjustment");
  }
};

export const approveStockAdjustmentRequest = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const adjustmentId = String(req.params.id ?? "");
  try {
    const record = await approveStockAdjustment(
      adjustmentId,
      scope(req),
      req.user!.userId
    );
    await auditLogger({
      userId: req.user!.userId,
      pharmacyId: scope(req),
      action: "STOCK_ADJUSTMENT_APPROVED",
      entity: "StockAdjustment",
      entityId: adjustmentId,
      description: `Approved and posted stock adjustment ${record.adjustmentNumber}`,
      ipAddress: req.ip
    });
    res.status(200).json({
      success: true,
      message: "Stock adjustment approved and posted",
      data: record
    });
  } catch (error) {
    sendFailure(res, error, "Unable to approve stock adjustment");
  }
};

export const rejectStockAdjustmentRequest = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const adjustmentId = String(req.params.id ?? "");
  try {
    const { rejectionReason } = rejectSchema.parse(req.body);
    const record = await rejectStockAdjustment(
      adjustmentId,
      scope(req),
      req.user!.userId,
      rejectionReason
    );
    await auditLogger({
      userId: req.user!.userId,
      pharmacyId: scope(req),
      action: "STOCK_ADJUSTMENT_REJECTED",
      entity: "StockAdjustment",
      entityId: adjustmentId,
      description: `Rejected stock adjustment ${record.adjustmentNumber}: ${rejectionReason}`,
      ipAddress: req.ip
    });
    res.status(200).json({
      success: true,
      message: "Stock adjustment rejected",
      data: record
    });
  } catch (error) {
    sendFailure(res, error, "Unable to reject stock adjustment");
  }
};
