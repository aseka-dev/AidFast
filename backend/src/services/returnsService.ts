import mongoose from "mongoose";
import { randomUUID } from "crypto";
import Batch from "../models/Batch";
import DamagedStock from "../models/DamagedStock";
import Grn from "../models/Grn";
import GrnItem from "../models/GrnItem";
import Return, { type IReturn } from "../models/Return";
import ReturnItem from "../models/ReturnItem";
import Sale from "../models/Sale";
import SaleItem from "../models/SaleItem";
import SaleItemAllocation from "../models/SaleItemAllocation";
import { stockPostingService } from "./stockPostingService";

export type ReturnType = "CUSTOMER_RETURN" | "DISTRIBUTOR_RETURN";
export type ReturnDisposition =
  | "QUARANTINE"
  | "DAMAGED"
  | "RETURN_TO_SUPPLIER"
  | "RESTOCK_APPROVED";
export type ReturnDecision = "APPROVE" | "REJECT";

export interface CreateReturnInput {
  pharmacyId: string;
  createdBy: string;
  returnType: ReturnType;
  saleId?: string;
  reason: string;
  items: {
    saleItemAllocationId?: string;
    grnItemId?: string;
    quantity: number;
    disposition?: ReturnDisposition;
    reason?: string;
  }[];
}

export class ReturnWorkflowError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
    this.name = "ReturnWorkflowError";
  }
}

const decimal = (value: string) =>
  mongoose.Types.Decimal128.fromString(value);

const returnItemsFor = (
  returnId: mongoose.Types.ObjectId | string,
  pharmacyId: string
) =>
  ReturnItem.find({ returnId, pharmacyId })
    .populate("medicineId", "medicineName")
    .lean();

export const createReturnService = async (data: CreateReturnInput) => {
  if (
    !mongoose.isValidObjectId(data.pharmacyId) ||
    !mongoose.isValidObjectId(data.createdBy)
  ) {
    throw new ReturnWorkflowError("Invalid pharmacy or user ID");
  }
  if (data.returnType !== "CUSTOMER_RETURN" &&
      data.returnType !== "DISTRIBUTOR_RETURN") {
    throw new ReturnWorkflowError("Invalid return type");
  }
  if (typeof data.reason !== "string" || data.reason.trim().length < 3 ||
      data.reason.trim().length > 500) {
    throw new ReturnWorkflowError("Return reason must be 3 to 500 characters");
  }
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new ReturnWorkflowError("At least one return item is required");
  }
  if (data.returnType === "CUSTOMER_RETURN" &&
      !mongoose.isValidObjectId(data.saleId)) {
    throw new ReturnWorkflowError("Customer returns must reference a sale");
  }
  if (data.returnType === "DISTRIBUTOR_RETURN" && data.saleId) {
    throw new ReturnWorkflowError(
      "Distributor returns cannot reference a customer sale"
    );
  }

  for (const item of data.items) {
    if (!item || typeof item !== "object") {
      throw new ReturnWorkflowError("Return items must be objects");
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new ReturnWorkflowError("Return quantity must be a positive integer");
    }
    if (item.reason !== undefined &&
        (typeof item.reason !== "string" || item.reason.trim().length > 500)) {
      throw new ReturnWorkflowError("Item reason must be 500 characters or fewer");
    }
    if (data.returnType === "CUSTOMER_RETURN") {
      if (!mongoose.isValidObjectId(item.saleItemAllocationId) ||
          item.grnItemId) {
        throw new ReturnWorkflowError(
          "Customer return items must reference a sale allocation"
        );
      }
      if (item.disposition &&
          !["QUARANTINE", "DAMAGED"].includes(item.disposition)) {
        throw new ReturnWorkflowError(
          "Customer returns must be quarantined until reviewed"
        );
      }
    } else if (item.disposition &&
        item.disposition !== "RETURN_TO_SUPPLIER") {
      throw new ReturnWorkflowError(
        "Distributor returns must be returned to the supplier"
      );
    } else if (!mongoose.isValidObjectId(item.grnItemId) ||
        item.saleItemAllocationId) {
      throw new ReturnWorkflowError(
        "Distributor return items must reference a GRN item"
      );
    }
  }

  const session = await mongoose.startSession();
  try {
    const transactionResult: { record?: IReturn } = {};
    await session.withTransaction(async () => {
      let totalRefundCents = 0;
      if (data.returnType === "CUSTOMER_RETURN") {
        const sale = await Sale.findOne({
          _id: data.saleId,
          pharmacyId: data.pharmacyId,
          status: "COMPLETED"
        }).session(session);
        if (!sale) {
          throw new ReturnWorkflowError(
            "Completed sale not found in this pharmacy",
            404
          );
        }
      }

      const returnNumber = `RET-${randomUUID()}`;
      const returnRecord = await Return.create(
        [{
          pharmacyId: data.pharmacyId,
          returnNumber,
          returnType: data.returnType,
          ...(data.saleId ? { saleId: data.saleId } : {}),
          reason: data.reason.trim(),
          totalRefund: decimal("0.00"),
          status: "PENDING",
          createdBy: data.createdBy
        }],
        { session }
      ).then((records) => records[0]);

      const itemsToCreate = [];
      for (const item of data.items) {
        if (data.returnType === "CUSTOMER_RETURN") {
          const allocation = await SaleItemAllocation.findOne({
            _id: item.saleItemAllocationId,
            pharmacyId: data.pharmacyId
          }).session(session);
          if (!allocation) {
            throw new ReturnWorkflowError(
              "Sale allocation not found in this pharmacy",
              404
            );
          }

          const saleItem = await SaleItem.findOne({
            _id: allocation.saleItemId,
            pharmacyId: data.pharmacyId,
            saleId: data.saleId
          }).session(session);
          if (!saleItem) {
            throw new ReturnWorkflowError(
              "Sale allocation does not belong to the referenced sale",
              409
            );
          }

          const reserved = await SaleItemAllocation.findOneAndUpdate(
            {
              _id: allocation._id,
              pharmacyId: data.pharmacyId,
              $expr: {
                $gte: [
                  {
                    $subtract: [
                      {
                        $subtract: [
                          "$quantity",
                          { $ifNull: ["$returnedQuantity", 0] }
                        ]
                      },
                      { $ifNull: ["$pendingReturnQuantity", 0] }
                    ]
                  },
                  item.quantity
                ]
              }
            },
            { $inc: { pendingReturnQuantity: item.quantity } },
            { new: true, session }
          );
          if (!reserved) {
            throw new ReturnWorkflowError(
              "Return quantity exceeds the unreturned sale allocation",
              409
            );
          }

          const unitPriceCents = Math.round(
            Number(allocation.unitPrice.toString()) * 100
          );
          const refundCents = unitPriceCents * item.quantity;
          if (!Number.isSafeInteger(refundCents) ||
              !Number.isSafeInteger(totalRefundCents + refundCents)) {
            throw new ReturnWorkflowError("Return amount is too large");
          }
          totalRefundCents += refundCents;

          itemsToCreate.push({
            pharmacyId: data.pharmacyId,
            returnId: returnRecord._id,
            medicineId: saleItem.medicineId,
            batchId: allocation.batchId,
            saleItemAllocationId: allocation._id,
            quantity: item.quantity,
            unitPrice: allocation.unitPrice,
            disposition: item.disposition ?? "QUARANTINE",
            reason: item.reason?.trim()
          });
        } else {
          const grnItem = await GrnItem.findOne({
            _id: item.grnItemId,
            pharmacyId: data.pharmacyId
          }).session(session);
          if (!grnItem?.batchId) {
            throw new ReturnWorkflowError(
              "GRN item or its source batch was not found",
              404
            );
          }
          const grn = await Grn.findOne({
            _id: grnItem.grnId,
            pharmacyId: data.pharmacyId,
            status: "CONFIRMED"
          }).session(session);
          if (!grn) {
            throw new ReturnWorkflowError(
              "Distributor returns require a confirmed GRN",
              409
            );
          }
          const batch = await Batch.findOne({
            _id: grnItem.batchId,
            pharmacyId: data.pharmacyId,
            medicineId: grnItem.medicineId
          }).session(session);
          if (!batch) {
            throw new ReturnWorkflowError(
              "Source batch not found in this pharmacy",
              404
            );
          }
          const reserved = await GrnItem.findOneAndUpdate(
            {
              _id: grnItem._id,
              pharmacyId: data.pharmacyId,
              $expr: {
                $gte: [
                  {
                    $subtract: [
                      {
                        $subtract: [
                          "$acceptedQuantity",
                          { $ifNull: ["$returnedSupplierQuantity", 0] }
                        ]
                      },
                      { $ifNull: ["$pendingSupplierReturnQuantity", 0] }
                    ]
                  },
                  item.quantity
                ]
              }
            },
            { $inc: { pendingSupplierReturnQuantity: item.quantity } },
            { new: true, session }
          );
          if (!reserved) {
            throw new ReturnWorkflowError(
              "Return quantity exceeds the GRN item's unreturned accepted quantity",
              409
            );
          }

          itemsToCreate.push({
            pharmacyId: data.pharmacyId,
            returnId: returnRecord._id,
            medicineId: grnItem.medicineId,
            batchId: batch._id,
            grnItemId: grnItem._id,
            quantity: item.quantity,
            unitPrice: grnItem.retailPrice ?? decimal("0.00"),
            disposition: "RETURN_TO_SUPPLIER",
            reason: item.reason?.trim()
          });
        }
      }

      if (totalRefundCents > 0) {
        returnRecord.totalRefund = decimal(
          (totalRefundCents / 100).toFixed(2)
        );
      }
      await returnRecord.save({ session });
      await ReturnItem.insertMany(itemsToCreate, { session });
      transactionResult.record = returnRecord;
    });

    const createdReturn = transactionResult.record;
    if (!createdReturn) {
      throw new Error("Return transaction completed without a return record");
    }
    return {
      ...createdReturn.toObject(),
      items: await returnItemsFor(createdReturn._id, data.pharmacyId)
    };
  } finally {
    await session.endSession();
  }
};

export const getReturnsService = async (pharmacyId: string) => {
  const returns = await Return.find({ pharmacyId })
    .sort({ createdAt: -1 })
    .lean();
  const returnIds = returns.map((record) => record._id);
  const items = await ReturnItem.find({
    pharmacyId,
    returnId: { $in: returnIds }
  }).populate("medicineId", "medicineName").lean();
  const itemsByReturn = new Map<string, typeof items>();
  for (const item of items) {
    const key = String(item.returnId);
    itemsByReturn.set(key, [
      ...(itemsByReturn.get(key) ?? []),
      item
    ]);
  }
  return returns.map((record) => ({
    ...record,
    items: itemsByReturn.get(String(record._id)) ?? []
  }));
};

export const getDamagedStockService = async (pharmacyId: string) => {
  if (!mongoose.isValidObjectId(pharmacyId)) {
    throw new ReturnWorkflowError("Invalid pharmacy ID");
  }
  return DamagedStock.find({
    pharmacyId,
    source: "customer_return"
  })
    .populate("medicineId", "medicineName")
    .populate("batchId", "batchNumber")
    .populate("recordedBy", "fullName")
    .populate("disposedBy", "fullName")
    .sort({ recordedDate: -1, _id: -1 })
    .lean();
};

export const disposeDamagedStockService = async (data: {
  damagedStockId: string;
  pharmacyId: string;
  disposedBy: string;
  reason: string;
}) => {
  if (
    !mongoose.isValidObjectId(data.damagedStockId) ||
    !mongoose.isValidObjectId(data.pharmacyId) ||
    !mongoose.isValidObjectId(data.disposedBy)
  ) {
    throw new ReturnWorkflowError("Invalid damaged stock, pharmacy, or user ID");
  }
  if (
    typeof data.reason !== "string" ||
    data.reason.trim().length < 3 ||
    data.reason.trim().length > 500
  ) {
    throw new ReturnWorkflowError(
      "Disposal reason must be 3 to 500 characters"
    );
  }

  const session = await mongoose.startSession();
  try {
    const transactionResult: {
      record?: InstanceType<typeof DamagedStock>;
    } = {};
    await session.withTransaction(async () => {
      const disposed = await DamagedStock.findOneAndUpdate(
        {
          _id: data.damagedStockId,
          pharmacyId: data.pharmacyId,
          source: "customer_return",
          status: "recorded"
        },
        {
          $set: {
            status: "disposed",
            disposalDate: new Date(),
            disposedBy: data.disposedBy,
            disposalReason: data.reason.trim()
          }
        },
        { new: true, runValidators: true, session }
      );

      if (!disposed) {
        const existing = await DamagedStock.findOne({
          _id: data.damagedStockId,
          pharmacyId: data.pharmacyId,
          source: "customer_return"
        }).session(session);
        if (!existing) {
          throw new ReturnWorkflowError("Damaged stock record not found", 404);
        }
        throw new ReturnWorkflowError(
          "Damaged stock has already been disposed",
          409
        );
      }
      transactionResult.record = disposed;
    });

    const disposed = transactionResult.record;
    if (!disposed) {
      throw new Error("Disposal transaction completed without a record");
    }
    return disposed;
  } finally {
    await session.endSession();
  }
};

export const getReturnByIdService = async (
  returnId: string,
  pharmacyId: string
) => {
  if (!mongoose.isValidObjectId(returnId)) {
    throw new ReturnWorkflowError("Invalid return ID");
  }
  const record = await Return.findOne({
    _id: returnId,
    pharmacyId
  }).lean();
  if (!record) return null;
  return {
    ...record,
    items: await returnItemsFor(record._id, pharmacyId)
  };
};

export const confirmReturnService = async (
  returnId: string,
  pharmacyId: string,
  reviewerId: string,
  decision: ReturnDecision,
  dispositions: Record<string, ReturnDisposition> = {},
  rejectionReason?: string
) => {
  if (
    !mongoose.isValidObjectId(returnId) ||
    !mongoose.isValidObjectId(pharmacyId) ||
    !mongoose.isValidObjectId(reviewerId)
  ) {
    throw new ReturnWorkflowError("Invalid return, pharmacy, or reviewer ID");
  }
  if (decision !== "APPROVE" && decision !== "REJECT") {
    throw new ReturnWorkflowError("Invalid return decision");
  }
  if (decision === "REJECT" &&
      (typeof rejectionReason !== "string" ||
       rejectionReason.trim().length < 3 ||
       rejectionReason.trim().length > 500)) {
    throw new ReturnWorkflowError(
      "A rejection reason between 3 and 500 characters is required"
    );
  }

  const session = await mongoose.startSession();
  try {
    const transactionResult: { record?: IReturn } = {};
    await session.withTransaction(async () => {
      const record = await Return.findOne({
        _id: returnId,
        pharmacyId
      }).session(session);
      if (!record) {
        throw new ReturnWorkflowError("Return not found", 404);
      }
      if (record.status !== "PENDING") {
        if (
          (decision === "APPROVE" &&
            ["APPROVED", "COMPLETED"].includes(record.status)) ||
          (decision === "REJECT" && record.status === "REJECTED")
        ) {
          transactionResult.record = record;
          return;
        }
        throw new ReturnWorkflowError(
          "Return has already been reviewed",
          409
        );
      }

      const items = await ReturnItem.find({
        returnId,
        pharmacyId
      }).session(session);
      if (!items.length) {
        throw new ReturnWorkflowError(
          "Return has no items and cannot be reviewed",
          409
        );
      }

      for (const item of items) {
        if (record.returnType === "CUSTOMER_RETURN") {
          const allocationUpdate = decision === "REJECT"
            ? { $inc: { pendingReturnQuantity: -item.quantity } }
            : {
                $inc: {
                  pendingReturnQuantity: -item.quantity,
                  returnedQuantity: item.quantity
                }
              };
          const allocation = await SaleItemAllocation.findOneAndUpdate(
            {
              _id: item.saleItemAllocationId,
              pharmacyId,
              pendingReturnQuantity: { $gte: item.quantity }
            },
            allocationUpdate,
            { new: true, session }
          );
          if (!allocation) {
            throw new ReturnWorkflowError(
              "Sale return reservation is no longer valid",
              409
            );
          }

          if (decision === "APPROVE") {
            const disposition = dispositions[String(item._id)] ??
              item.disposition;
            if (!["QUARANTINE", "DAMAGED", "RESTOCK_APPROVED"].includes(disposition)) {
              throw new ReturnWorkflowError("Invalid customer return disposition");
            }
            if (disposition === "RESTOCK_APPROVED") {
              await stockPostingService.post(
                {
                  pharmacyId,
                  medicineId: String(item.medicineId),
                  batchId: String(item.batchId),
                  performedById: reviewerId,
                  movementType: "CUSTOMER_RETURN",
                  quantityDelta: item.quantity,
                  referenceType: "RETURN_ITEM",
                  referenceId: String(item._id),
                  idempotencyKey:
                    `return:${returnId}:item:${item._id}:customer-return`,
                  reason: `Approved customer return ${record.returnNumber}`
                },
                session
              );
            }
            if (disposition === "DAMAGED") {
              await DamagedStock.create(
                [{
                  pharmacyId,
                  medicineId: item.medicineId,
                  batchId: item.batchId,
                  quantity: item.quantity,
                  reason: "damaged",
                  source: "customer_return",
                  returnItemId: item._id,
                  status: "recorded",
                  recordedBy: reviewerId,
                  recordedDate: new Date()
                }],
                { session }
              );
            }
            item.disposition = disposition;
            await item.save({ session });
          }
        } else {
          const grnItem = await GrnItem.findOneAndUpdate(
            {
              _id: item.grnItemId,
              pharmacyId,
              pendingSupplierReturnQuantity: { $gte: item.quantity }
            },
            decision === "REJECT"
              ? { $inc: { pendingSupplierReturnQuantity: -item.quantity } }
              : {
                  $inc: {
                    pendingSupplierReturnQuantity: -item.quantity,
                    returnedSupplierQuantity: item.quantity
                  }
                },
            { new: true, session }
          );
          if (!grnItem) {
            throw new ReturnWorkflowError(
              "GRN return reservation is no longer valid",
              409
            );
          }
          if (decision === "APPROVE") {
            await stockPostingService.post(
              {
                pharmacyId,
                medicineId: String(item.medicineId),
                batchId: String(item.batchId),
                performedById: reviewerId,
                movementType: "DISTRIBUTOR_RETURN",
                quantityDelta: -item.quantity,
                referenceType: "RETURN_ITEM",
                referenceId: String(item._id),
                idempotencyKey:
                  `return:${returnId}:item:${item._id}:supplier-return`,
                reason: `Approved distributor return ${record.returnNumber}`
              },
              session
            );
          }
        }
      }

      record.status = decision === "REJECT"
        ? "REJECTED"
        : record.returnType === "CUSTOMER_RETURN"
          ? "APPROVED"
          : "COMPLETED";
      record.reviewedBy = new mongoose.Types.ObjectId(reviewerId);
      record.reviewedAt = new Date();
      if (decision === "REJECT") {
        record.rejectionReason = rejectionReason!.trim();
      }
      await record.save({ session });
      transactionResult.record = record;
    });

    const confirmedReturn = transactionResult.record;
    if (!confirmedReturn) {
      throw new Error("Return transaction completed without a reviewed record");
    }
    return {
      ...confirmedReturn.toObject(),
      items: await returnItemsFor(confirmedReturn._id, pharmacyId)
    };
  } finally {
    await session.endSession();
  }
};
