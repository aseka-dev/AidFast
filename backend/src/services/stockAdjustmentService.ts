import mongoose from "mongoose";
import { randomUUID } from "crypto";
import Batch from "../models/Batch";
import StockAdjustment from "../models/StockAdjustment";
import { stockPostingService } from "./stockPostingService";

export class StockAdjustmentError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
    this.name = "StockAdjustmentError";
  }
}

const validateIds = (...ids: string[]) => {
  if (ids.some((id) => !mongoose.isValidObjectId(id))) {
    throw new StockAdjustmentError("Invalid stock adjustment ID");
  }
};

export const listStockAdjustments = async (pharmacyId: string) =>
  StockAdjustment.find({ pharmacyId })
    .populate({
      path: "batchId",
      select: "batchNumber currentQuantity batchStatus medicineId",
      populate: { path: "medicineId", select: "medicineName" }
    })
    .populate("createdBy", "fullName")
    .populate("approvedBy", "fullName")
    .populate("rejectedBy", "fullName")
    .sort({ createdAt: -1, _id: -1 })
    .lean();

export const getStockAdjustment = async (
  adjustmentId: string,
  pharmacyId: string
) => {
  validateIds(adjustmentId, pharmacyId);
  return StockAdjustment.findOne({ _id: adjustmentId, pharmacyId })
    .populate({
      path: "batchId",
      select: "batchNumber currentQuantity batchStatus medicineId",
      populate: { path: "medicineId", select: "medicineName" }
    })
    .populate("createdBy", "fullName")
    .populate("approvedBy", "fullName")
    .populate("rejectedBy", "fullName")
    .lean();
};

export const createStockAdjustment = async (data: {
  pharmacyId: string;
  createdBy: string;
  batchId: string;
  adjustmentType: string;
  quantityDelta: number;
  reason: string;
}) => {
  validateIds(data.pharmacyId, data.createdBy, data.batchId);
  if (!["STOCK_COUNT", "DATA_CORRECTION"].includes(data.adjustmentType)) {
    throw new StockAdjustmentError("Invalid adjustment type");
  }
  if (!Number.isSafeInteger(data.quantityDelta) || data.quantityDelta === 0) {
    throw new StockAdjustmentError(
      "Adjustment quantity must be a non-zero whole number"
    );
  }
  if (
    typeof data.reason !== "string" ||
    data.reason.trim().length < 3 ||
    data.reason.trim().length > 500
  ) {
    throw new StockAdjustmentError(
      "Adjustment reason must be 3 to 500 characters"
    );
  }

  const batch = await Batch.findOne({
    _id: data.batchId,
    pharmacyId: data.pharmacyId
  }).select("_id");
  if (!batch) {
    throw new StockAdjustmentError("Batch not found in this pharmacy", 404);
  }

  return StockAdjustment.create({
    pharmacyId: data.pharmacyId,
    batchId: data.batchId,
    adjustmentNumber: `ADJ-${randomUUID()}`,
    adjustmentType: data.adjustmentType,
    quantityDelta: data.quantityDelta,
    reason: data.reason.trim(),
    approvalStatus: "PENDING",
    createdBy: data.createdBy
  });
};

export const approveStockAdjustment = async (
  adjustmentId: string,
  pharmacyId: string,
  reviewerId: string
) => {
  validateIds(adjustmentId, pharmacyId, reviewerId);
  const session = await mongoose.startSession();
  try {
    const transactionResult: { record?: InstanceType<typeof StockAdjustment> } = {};
    await session.withTransaction(async () => {
      const record = await StockAdjustment.findOne({
        _id: adjustmentId,
        pharmacyId
      }).session(session);
      if (!record) {
        throw new StockAdjustmentError("Stock adjustment not found", 404);
      }
      if (record.approvalStatus === "APPROVED" && record.postedMovementId) {
        transactionResult.record = record;
        return;
      }
      if (record.approvalStatus !== "PENDING" &&
          record.approvalStatus !== "APPROVED") {
        throw new StockAdjustmentError(
          "Only pending stock adjustments can be approved",
          409
        );
      }

      if (record.approvalStatus === "PENDING") {
        if (new mongoose.Types.ObjectId(String(record.createdBy))
            .equals(new mongoose.Types.ObjectId(reviewerId))) {
          throw new StockAdjustmentError(
            "A different authorized user must approve this adjustment",
            409
          );
        }
        record.approvalStatus = "APPROVED";
        record.approvedBy = new mongoose.Types.ObjectId(reviewerId);
        record.approvedAt = new Date();
        await record.save({ session });
      } else if (!record.approvedBy || !record.approvedAt) {
        throw new StockAdjustmentError(
          "Approved adjustment is missing reviewer metadata",
          409
        );
      }

      const batch = await Batch.findOne({
        _id: record.batchId,
        pharmacyId
      }).session(session);
      if (!batch) {
        throw new StockAdjustmentError(
          "Adjustment batch not found in this pharmacy",
          404
        );
      }

      const posted = await stockPostingService.post(
        {
          pharmacyId,
          medicineId: String(batch.medicineId),
          batchId: String(batch._id),
          performedById: String(record.approvedBy),
          movementType: "ADJUSTMENT",
          quantityDelta: record.quantityDelta,
          referenceType: "STOCK_ADJUSTMENT",
          referenceId: String(record._id),
          idempotencyKey: `stock-adjustment:${record._id}`,
          reason: record.reason
        },
        session
      );
      if (!posted.applied) {
        await StockAdjustment.findOneAndUpdate(
          {
            _id: record._id,
            pharmacyId,
            approvalStatus: "APPROVED",
            postedMovementId: { $exists: false }
          },
          {
            $set: {
              postedMovementId: new mongoose.Types.ObjectId(posted.movementId),
              postedAt: new Date()
            }
          },
          { new: true, session }
        );
      }
      record.postedMovementId = new mongoose.Types.ObjectId(posted.movementId);
      record.postedAt = new Date();
      transactionResult.record = record;
    });

    const record = transactionResult.record;
    if (!record) {
      throw new Error(
        "Stock adjustment transaction completed without a result"
      );
    }
    return record;
  } finally {
    await session.endSession();
  }
};

export const rejectStockAdjustment = async (
  adjustmentId: string,
  pharmacyId: string,
  reviewerId: string,
  rejectionReason: string
) => {
  validateIds(adjustmentId, pharmacyId, reviewerId);
  if (
    typeof rejectionReason !== "string" ||
    rejectionReason.trim().length < 3 ||
    rejectionReason.trim().length > 500
  ) {
    throw new StockAdjustmentError(
      "Rejection reason must be 3 to 500 characters"
    );
  }
  const record = await StockAdjustment.findOne({
    _id: adjustmentId,
    pharmacyId
  });
  if (!record) {
    throw new StockAdjustmentError("Stock adjustment not found", 404);
  }
  if (record.approvalStatus !== "PENDING") {
    throw new StockAdjustmentError(
      "Only pending stock adjustments can be rejected",
      409
    );
  }
  if (new mongoose.Types.ObjectId(String(record.createdBy))
      .equals(new mongoose.Types.ObjectId(reviewerId))) {
    throw new StockAdjustmentError(
      "A different authorized user must review this adjustment",
      409
    );
  }
  const rejected = await StockAdjustment.findOneAndUpdate(
    {
      _id: adjustmentId,
      pharmacyId,
      approvalStatus: "PENDING",
      createdBy: { $ne: reviewerId }
    },
    {
      $set: {
        approvalStatus: "REJECTED",
        rejectedBy: new mongoose.Types.ObjectId(reviewerId),
        rejectedAt: new Date(),
        rejectionReason: rejectionReason.trim()
      }
    },
    { new: true, runValidators: true }
  );
  if (!rejected) {
    throw new StockAdjustmentError(
      "Stock adjustment was already reviewed",
      409
    );
  }
  return rejected;
};
