import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import GrnItem from "../models/GrnItem";
import Return from "../models/Return";
import ReturnItem from "../models/ReturnItem";
import Sale from "../models/Sale";
import SaleItem from "../models/SaleItem";
import SaleItemAllocation from "../models/SaleItemAllocation";
import {
  createReturnService,
  ReturnWorkflowError
} from "../services/returnsService";

const id = () => new mongoose.Types.ObjectId().toString();

const query = <T>(value: T) => {
  const result = Object.assign(Promise.resolve(value), {
    session: () => result,
    populate: () => result,
    lean: () => result,
    sort: () => result
  });
  return result;
};

const transactionSession = () => ({
  withTransaction: async (callback: () => Promise<void>) => callback(),
  endSession: async () => undefined
}) as mongoose.ClientSession;

test("customer return reserves no more than the sale allocation balance", async (t) => {
  const pharmacyId = id();
  const createdBy = id();
  const saleId = id();
  const allocationId = id();
  const saleItemId = id();
  const returnId = id();
  const medicineId = id();
  const batchId = id();
  let reservationFilter: Record<string, unknown> | undefined;
  let reservationUpdate: Record<string, unknown> | undefined;

  const returnRecord = {
    _id: returnId,
    returnNumber: "RET-TEST",
    returnType: "CUSTOMER_RETURN",
    reason: "Customer reported a damaged package",
    status: "PENDING",
    toObject() {
      return {
        _id: returnId,
        returnNumber: this.returnNumber,
        returnType: this.returnType,
        reason: this.reason,
        status: this.status
      };
    },
    save: async () => undefined
  };

  t.mock.method(mongoose, "startSession", async () => transactionSession());
  t.mock.method(Sale, "findOne", () => query({ _id: saleId }));
  t.mock.method(Return, "create", async () => [returnRecord]);
  t.mock.method(SaleItemAllocation, "findOne", () => query({
    _id: allocationId,
    saleItemId,
    batchId,
    unitPrice: mongoose.Types.Decimal128.fromString("12.50")
  }));
  t.mock.method(SaleItem, "findOne", () => query({
    _id: saleItemId,
    medicineId
  }));
  t.mock.method(
    SaleItemAllocation,
    "findOneAndUpdate",
    (
      filter: Record<string, unknown>,
      update: Record<string, unknown>
    ) => {
    reservationFilter = filter as Record<string, unknown>;
    reservationUpdate = update as Record<string, unknown>;
    return query({ _id: allocationId });
    }
  );
  t.mock.method(ReturnItem, "insertMany", async () => []);
  t.mock.method(ReturnItem, "find", () => query([]));

  const created = await createReturnService({
    pharmacyId,
    createdBy,
    returnType: "CUSTOMER_RETURN",
    saleId,
    reason: "Customer reported a damaged package",
    items: [{ saleItemAllocationId: allocationId, quantity: 1 }]
  });

  assert.equal(created.returnNumber, "RET-TEST");
  assert.deepEqual(reservationUpdate, {
    $inc: { pendingReturnQuantity: 1 }
  });
  assert.ok(reservationFilter?.$expr);
  assert.equal(created.items.length, 0);
});

test("return creation rejects invalid quantity before opening a transaction", async () => {
  await assert.rejects(
    createReturnService({
      pharmacyId: id(),
      createdBy: id(),
      returnType: "DISTRIBUTOR_RETURN",
      reason: "Damaged delivery",
      items: [{ grnItemId: id(), quantity: 0 }]
    }),
    (error: unknown) =>
      error instanceof ReturnWorkflowError &&
      error.statusCode === 400 &&
      /positive integer/.test(error.message)
  );
});

test("GRN item schema bounds supplier return reservations to accepted quantity", async () => {
  const doc = new GrnItem({
    pharmacyId: id(),
    grnId: id(),
    medicineId: id(),
    batchId: id(),
    batchNumber: "LOT-1",
    expiryDate: new Date("2028-01-01"),
    receivedQuantity: 5,
    rejectedQuantity: 0,
    pendingSupplierReturnQuantity: 4,
    returnedSupplierQuantity: 2
  });

  await assert.rejects(
    doc.validate(),
    (error: unknown) =>
      error instanceof mongoose.Error.ValidationError &&
      Boolean(error.errors.returnedSupplierQuantity)
  );
});
