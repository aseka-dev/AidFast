
import mongoose from "mongoose";
import { randomUUID } from "crypto";
import Batch from "../models/Batch";
import MedicineCatalog from "../models/MedicineCatalog";
import PharmacyMedicine from "../models/PharmacyMedicine";
import Sale from "../models/Sale";
import SaleItem from "../models/SaleItem";
import SaleItemAllocation from "../models/SaleItemAllocation";
import { stockPostingService } from "./stockPostingService";
import { allocateFIFO } from "./fifoService";

export class SalesWorkflowError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
    this.name = "SalesWorkflowError";
  }
}

export interface CreateSaleInput {
  pharmacyId: string;
  createdBy: string;
  items: {
    medicineId: string;
    quantity: number;
    unitPrice: number;
  }[];
}

export interface SaleAllocation {
  batchId: string;
  quantity: number;
  unitPrice: number;
}

const toCents = (value: number): number => {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    Math.round(value * 100) / 100 !== value
  ) {
    throw new SalesWorkflowError("Invalid monetary amount");
  }

  return Math.round(value * 100);
};

const money = (cents: number) =>
  mongoose.Types.Decimal128.fromString(
    (cents / 100).toFixed(2)
  );

export const createSaleService = async (
  data: CreateSaleInput
) => {
  if (
    !mongoose.isValidObjectId(data.pharmacyId) ||
    !mongoose.isValidObjectId(data.createdBy)
  ) {
    throw new SalesWorkflowError("Invalid pharmacy or user");
  }

  if (!Array.isArray(data.items) || !data.items.length) {
    throw new SalesWorkflowError("At least one sale item is required");
  }

  let totalCents = 0;

  const items = data.items.map((item) => {
    if (!mongoose.isValidObjectId(item.medicineId)) {
      throw new SalesWorkflowError("Invalid medicine ID");
    }

    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new SalesWorkflowError("Quantity must be a positive integer");
    }

    const priceCents = toCents(item.unitPrice);

    if (priceCents <= 0) {
      throw new SalesWorkflowError("Unit price must be greater than zero");
    }

    const subtotalCents = priceCents * item.quantity;

    if (!Number.isSafeInteger(subtotalCents)) {
      throw new SalesWorkflowError("Sale amount is too large");
    }

    totalCents += subtotalCents;

    return {
      medicineId: item.medicineId,
      quantity: item.quantity,
      unitPrice: money(priceCents),
      subtotal: money(subtotalCents)
    };
  });

  if (!Number.isSafeInteger(totalCents)) {
    throw new SalesWorkflowError("Sale total is too large");
  }

  const session = await mongoose.startSession();

  try {
    let createdSale: unknown;

    await session.withTransaction(async () => {
      const [sale] = await Sale.create(
        [{
          pharmacyId: data.pharmacyId,
          createdBy: data.createdBy,
          saleNumber: `SALE-${randomUUID()}`,
          subtotal: money(totalCents),
          discountAmount: money(0),
          totalAmount: money(totalCents),
          status: "DRAFT"
        }],
        { session }
      );

      await SaleItem.insertMany(
        items.map((item) => ({
          ...item,
          pharmacyId: data.pharmacyId,
          saleId: sale._id
        })),
        { session }
      );

      createdSale = sale;
    });

    return createdSale;
  } finally {
    await session.endSession();
  }
};

export const getSalesService = async (
  pharmacyId: string
) => {
  const sales = await Sale.find({ pharmacyId })
    .sort({ createdAt: -1 })
    .lean();

  const saleIds = sales.map((sale) => sale._id);
  const items = await SaleItem.find({
    pharmacyId,
    saleId: { $in: saleIds }
  }).populate("medicineId", "medicineName").lean();
  const itemIds = items.map((item) => item._id);
  const allocations = await SaleItemAllocation.find({
    pharmacyId,
    saleItemId: { $in: itemIds }
  }).lean();

  const allocationsByItem = new Map<string, typeof allocations>();
  for (const allocation of allocations) {
    const key = String(allocation.saleItemId);
    allocationsByItem.set(key, [
      ...(allocationsByItem.get(key) ?? []),
      allocation
    ]);
  }

  type SaleItemHistory = (typeof items)[number] & {
    allocations: (typeof allocations)[number][];
  };
  const itemsBySale = new Map<string, SaleItemHistory[]>();
  for (const item of items) {
    const key = String(item.saleId);
    itemsBySale.set(key, [
      ...(itemsBySale.get(key) ?? []),
      {
        ...item,
        allocations: allocationsByItem.get(String(item._id)) ?? []
      }
    ]);
  }

  return sales.map((sale) => ({
    ...sale,
    items: itemsBySale.get(String(sale._id)) ?? []
  }));
};

export const getSaleByIdService = async (
  saleId: string,
  pharmacyId: string
) => {
  if (!mongoose.isValidObjectId(saleId)) {
    throw new SalesWorkflowError("Invalid sale ID");
  }

  const sale = await Sale.findOne({
    _id: saleId,
    pharmacyId
  }).lean();

  if (!sale) return null;

  const items = await SaleItem.find({
    pharmacyId,
    saleId
  }).populate("medicineId", "medicineName").lean();

  const itemIds = items.map((item) => item._id);
  const allocations = await SaleItemAllocation.find({
    pharmacyId,
    saleItemId: { $in: itemIds }
  }).lean();
  const allocationsByItem = new Map<string, typeof allocations>();
  for (const allocation of allocations) {
    const key = String(allocation.saleItemId);
    allocationsByItem.set(key, [
      ...(allocationsByItem.get(key) ?? []),
      allocation
    ]);
  }

  return {
    ...sale,
    items: items.map((item) => ({
      ...item,
      allocations: allocationsByItem.get(String(item._id)) ?? []
    }))
  };
};

export const completeSaleService = async (
  saleId: string,
  pharmacyId: string,
  performedById: string
) => {
  if (
    !mongoose.isValidObjectId(saleId) ||
    !mongoose.isValidObjectId(pharmacyId) ||
    !mongoose.isValidObjectId(performedById)
  ) {
    throw new SalesWorkflowError("Invalid sale, pharmacy, or user ID");
  }

  const session = await mongoose.startSession();

  try {
    let completedSale: unknown;

    await session.withTransaction(async () => {
      const sale = await Sale.findOne({
        _id: saleId,
        pharmacyId
      }).session(session);

      if (!sale) {
        throw new SalesWorkflowError("Sale not found", 404);
      }
      if (sale.status === "COMPLETED") {
        completedSale = sale;
        return;
      }
      if (sale.status !== "DRAFT") {
        throw new SalesWorkflowError(
          "Only draft sales can be completed",
          409
        );
      }

      const saleItems = await SaleItem.find({
        pharmacyId,
        saleId
      }).session(session);
      if (!saleItems.length) {
        throw new SalesWorkflowError(
          "A sale must contain at least one item"
        );
      }

      for (const item of saleItems) {
        // Run operations sequentially on the shared transaction session.
        const medicine = await MedicineCatalog.findOne({
          _id: item.medicineId,
          status: "ACTIVE"
        }).session(session);
        const pharmacyMedicine = await PharmacyMedicine.findOne({
          pharmacyId,
          medicineId: item.medicineId,
          status: "ACTIVE"
        }).session(session);

        if (!medicine || !pharmacyMedicine) {
          throw new SalesWorkflowError(
            "A sale item is no longer active in this pharmacy",
            409
          );
        }

        const batches = await Batch.find({
          pharmacyId,
          medicineId: item.medicineId
        }).session(session);
        const allocations = allocateFIFO(
          batches.map((batch) => ({
            batchId: String(batch._id),
            receivedDate: batch.receivedDate,
            expiryDate: batch.expiryDate,
            quantityAvailable: batch.currentQuantity,
            unitPrice: Number(batch.retailPrice?.toString() ?? 0),
            status:
              batch.batchStatus === "ACTIVE"
                ? "AVAILABLE" as const
                : batch.batchStatus === "QUARANTINED"
                  ? "QUARANTINED" as const
                  : "BLOCKED" as const,
            safetyStatus: batch.safetyStatus
          })),
          item.quantity
        );

        for (const allocation of allocations) {
          await stockPostingService.post(
            {
              pharmacyId,
              medicineId: String(item.medicineId),
              batchId: allocation.batchId,
              performedById,
              movementType: "SALE",
              quantityDelta: -allocation.quantity,
              referenceType: "SALE_ITEM",
              referenceId: String(item._id),
              idempotencyKey:
                `sale:${saleId}:item:${item._id}:batch:${allocation.batchId}`,
              reason: `Completed sale ${sale.saleNumber}`
            },
            session
          );

          await SaleItemAllocation.create(
            [{
              pharmacyId,
              saleItemId: item._id,
              batchId: allocation.batchId,
              quantity: allocation.quantity,
              unitPrice: item.unitPrice
            }],
            { session }
          );
        }
      }

      const updatedSale = await Sale.findOneAndUpdate(
        { _id: saleId, pharmacyId, status: "DRAFT" },
        { $set: { status: "COMPLETED", saleDate: new Date() } },
        { new: true, runValidators: true, session }
      );

      if (!updatedSale) {
        throw new SalesWorkflowError(
          "Sale status changed while it was being completed",
          409
        );
      }

      completedSale = updatedSale;
    });

    return completedSale;
  } finally {
    await session.endSession();
  }
};
