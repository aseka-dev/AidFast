import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Batch from "../models/Batch";
import MedicineCatalog from "../models/MedicineCatalog";
import PharmacyMedicine from "../models/PharmacyMedicine";
import Sale from "../models/Sale";
import SaleItem from "../models/SaleItem";
import SaleItemAllocation from "../models/SaleItemAllocation";
import type { StockPostingCommand } from "../contracts/stockPosting";
import { completeSaleService } from "../services/salesService";
import { stockPostingService } from "../services/stockPostingService";

const id = () => new mongoose.Types.ObjectId().toString();

const query = <T>(value: T) => {
  const result = Promise.resolve(value) as Promise<T> & {
    session: () => typeof result;
  };
  result.session = () => result;
  return result;
};

test("sale completion posts FIFO batches and records source allocations", async (t) => {
  const pharmacyId = id();
  const userId = id();
  const saleId = id();
  const saleItemId = id();
  const medicineId = id();
  const oldBatchId = id();
  const newBatchId = id();
  const sale = {
    _id: saleId,
    pharmacyId,
    saleNumber: "SALE-TEST",
    status: "DRAFT"
  };
  const completed = { ...sale, status: "COMPLETED" };
  const item = {
    _id: saleItemId,
    medicineId,
    quantity: 5,
    unitPrice: mongoose.Types.Decimal128.fromString("12.50")
  };
  const postings: { batchId: string; quantityDelta: number }[] = [];
  const allocations: { batchId: string; quantity: number }[] = [];

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (callback: () => Promise<void>) => callback(),
    endSession: async () => undefined
  }) as mongoose.ClientSession);
  t.mock.method(Sale, "findOne", () => query(sale));
  t.mock.method(SaleItem, "find", () => query([item]));
  t.mock.method(MedicineCatalog, "findOne", () => query({ _id: medicineId }));
  t.mock.method(PharmacyMedicine, "findOne", () => query({ _id: id() }));
  t.mock.method(Batch, "find", () => query([
    {
      _id: newBatchId,
      receivedDate: new Date("2026-02-01"),
      expiryDate: new Date("2028-01-01"),
      currentQuantity: 5,
      retailPrice: mongoose.Types.Decimal128.fromString("12.50"),
      batchStatus: "ACTIVE",
      safetyStatus: "CLEAR"
    },
    {
      _id: oldBatchId,
      receivedDate: new Date("2026-01-01"),
      expiryDate: new Date("2028-01-01"),
      currentQuantity: 3,
      retailPrice: mongoose.Types.Decimal128.fromString("12.50"),
      batchStatus: "ACTIVE",
      safetyStatus: "CLEAR"
    }
  ]));
  t.mock.method(stockPostingService, "post", async (command: StockPostingCommand) => {
    postings.push({
      batchId: command.batchId,
      quantityDelta: command.quantityDelta
    });
    return {
      movementId: id(),
      batchId: command.batchId,
      quantityBefore: 5,
      quantityAfter: 0,
      applied: true,
      batchStatus: "DEPLETED"
    };
  });
  t.mock.method(SaleItemAllocation, "create", async (records: {
    batchId: unknown;
    quantity: number;
  }[]) => {
    allocations.push(...records.map((record) => ({
      batchId: String(record.batchId),
      quantity: record.quantity
    })));
    return records;
  });
  t.mock.method(Sale, "findOneAndUpdate", () => query(completed));

  const result = await completeSaleService(saleId, pharmacyId, userId);

  assert.equal(result, completed);
  assert.deepEqual(postings.map(({ batchId, quantityDelta }) => ({
    batchId,
    quantityDelta
  })), [
    { batchId: oldBatchId, quantityDelta: -3 },
    { batchId: newBatchId, quantityDelta: -2 }
  ]);
  assert.deepEqual(allocations, [
    { batchId: oldBatchId, quantity: 3 },
    { batchId: newBatchId, quantity: 2 }
  ]);
});

test("repeating a completed sale does not post stock again", async (t) => {
  const saleId = id();
  const pharmacyId = id();
  const userId = id();
  const completed = { _id: saleId, status: "COMPLETED" };
  let postings = 0;

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (callback: () => Promise<void>) => callback(),
    endSession: async () => undefined
  }) as mongoose.ClientSession);
  t.mock.method(Sale, "findOne", () => query(completed));
  t.mock.method(stockPostingService, "post", async () => {
    postings += 1;
    throw new Error("A completed sale must not post again");
  });

  assert.equal(
    await completeSaleService(saleId, pharmacyId, userId),
    completed
  );
  assert.equal(postings, 0);
});
