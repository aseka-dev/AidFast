
import { Response } from "express";
import mongoose from "mongoose";
import { AuthRequest } from "../middleware/authMiddleware";
import auditLogger from "../utils/auditLogger";
import { StockPostingError as StockError } from "../services/stockPostingRules";
import {
  confirmReturnService,
  createReturnService,
  disposeDamagedStockService,
  getDamagedStockService,
  getReturnByIdService,
  getReturnsService,
  ReturnWorkflowError,
  type ReturnDecision,
  type ReturnDisposition,
  type ReturnType
} from "../services/returnsService";

const getPharmacy = (req: AuthRequest, res: Response): string | null => {
  const pharmacyId = String(req.params.pharmacyId || "");

  const isValidPharmacy =
    mongoose.isValidObjectId(pharmacyId) &&
    req.user?.pharmacyId === pharmacyId;

  if (!isValidPharmacy) {
    res.status(403).json({
      success: false,
      message: "Unauthorized pharmacy"
    });
    return null;
  }

  return pharmacyId;
};

const sendFailure = (
  res: Response,
  error: unknown,
  fallback: string
): void => {
  if (error instanceof ReturnWorkflowError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message
    });
    return;
  }

  if (
    error instanceof mongoose.Error.ValidationError ||
    error instanceof mongoose.Error.CastError
  ) {
    res.status(400).json({
      success: false,
      message: error.message
    });
    return;
  }

  if (error instanceof StockError) {
    res.status(error.httpStatus).json({
      success: false,
      message: error.message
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
      message: "Return processing requires MongoDB transaction support"
    });
    return;
  }

  console.error(`${fallback}:`, error);

  res.status(500).json({
    success: false,
    message: fallback
  });
};

export const createReturn = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const { returnType, saleId, reason, items } = req.body ?? {};

    const record = await createReturnService({
      pharmacyId,
      createdBy: req.user!.userId,
      returnType: returnType as ReturnType,
      saleId,
      reason,
      items
    });

    await auditLogger({
      userId: req.user!.userId,
      pharmacyId,
      action: "RETURN_CREATED",
      entity: "Return",
      entityId: String(record._id ?? ""),
      description: `Created ${record.returnType} ${record.returnNumber}: ${record.reason}`,
      ipAddress: req.ip
    });

    res.status(201).json({
      success: true,
      message: "Return submitted for review",
      data: record
    });
  } catch (error) {
    sendFailure(res, error, "Unable to create return");
  }
};

export const getReturns = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const records = await getReturnsService(pharmacyId);
    res.status(200).json({ success: true, data: records });
  } catch (error) {
    sendFailure(res, error, "Unable to retrieve returns");
  }
};

export const getDamagedStock = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const records = await getDamagedStockService(pharmacyId);
    res.status(200).json({ success: true, data: records });
  } catch (error) {
    sendFailure(res, error, "Unable to retrieve damaged returns");
  }
};

export const disposeDamagedStock = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const record = await disposeDamagedStockService({
      damagedStockId: String(req.params.id || ""),
      pharmacyId,
      disposedBy: req.user!.userId,
      reason: req.body?.reason
    });

    await auditLogger({
      userId: req.user!.userId,
      pharmacyId,
      action: "DAMAGED_STOCK_DISPOSED",
      entity: "DamagedStock",
      entityId: String(record._id),
      description: `Disposed ${record.quantity} damaged returned item(s): ${record.disposalReason}`,
      ipAddress: req.ip
    });

    res.status(200).json({
      success: true,
      message: "Damaged returned stock marked as disposed",
      data: record
    });
  } catch (error) {
    sendFailure(res, error, "Unable to dispose damaged returned stock");
  }
};

export const getReturnById = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const returnId = String(req.params.id || "");
    const record = await getReturnByIdService(returnId, pharmacyId);

    if (!record) {
      res.status(404).json({
        success: false,
        message: "Return not found"
      });
      return;
    }

    res.status(200).json({ success: true, data: record });
  } catch (error) {
    sendFailure(res, error, "Unable to retrieve return");
  }
};

export const confirmReturn = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  const decision = req.body?.decision as ReturnDecision;
  const rawDispositions: unknown = req.body?.dispositions;

  if (
    rawDispositions !== undefined &&
    (
      typeof rawDispositions !== "object" ||
      rawDispositions === null ||
      Array.isArray(rawDispositions)
    )
  ) {
    res.status(400).json({
      success: false,
      message: "Dispositions must be an object keyed by return item ID"
    });
    return;
  }

  const dispositions = rawDispositions as
    | Record<string, ReturnDisposition>
    | undefined;

  try {
    const returnId = String(req.params.id || "");

    const record = await confirmReturnService(
      returnId,
      pharmacyId,
      req.user!.userId,
      decision,
      dispositions,
      req.body?.rejectionReason
    );

    const isRejected = decision === "REJECT";

    await auditLogger({
      userId: req.user!.userId,
      pharmacyId,
      action: isRejected ? "RETURN_REJECTED" : "RETURN_CONFIRMED",
      entity: "Return",
      entityId: returnId,
      description: isRejected
        ? `Rejected return ${record.returnNumber}: ${req.body?.rejectionReason}`
        : `Approved return ${record.returnNumber}`,
      ipAddress: req.ip
    });

    res.status(200).json({
      success: true,
      message: isRejected ? "Return rejected" : "Return approved",
      data: record
    });
  } catch (error) {
    sendFailure(res, error, "Unable to review return");
  }
};
