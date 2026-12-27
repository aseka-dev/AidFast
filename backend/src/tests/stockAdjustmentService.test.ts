import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Batch from "../models/Batch";
import StockAdjustment from "../models/StockAdjustment";
import type { StockPostingCommand } from "../contracts/stockPosting";
import {
  approveStockAdjustment,
  StockAdjustmentError
} from "../services/stockAdjustmentService";
import { stockPostingService } from "../services/stockPostingService";

const id = () => new mongoose.Types.ObjectId().toString();

const query = <T>(value: T) => {
  const result = Object.assign(Promise.resolve(value), {
    session: () => result,
    select: () => result,
    populate: () => result,
    sort: () => result
  });
  return result;
};

test("approval posts an ADJUSTMENT movement through central stock posting", async (t) => {
  const pharmacyId = id();
  const adjustmentId = id();
  const batchId = id();
  const medicineId = id();
  const creatorId = id();
  const reviewerId = id();
  const record = {
    _id: new mongoose.Types.ObjectId(adjustmentId),
    pharmacyId,
    batchId: new mongoose.Types.ObjectId(batchId),
    adjustmentNumber: "ADJ-TEST",
    adjustmentType: "STOCK_COUNT",
    quantityDelta: -2,
    reason: "Physical stock count mismatch",
    approvalStatus: "PENDING",
    createdBy: new mongoose.Types.ObjectId(creatorId),
    approvedBy: undefined as mongoose.Types.ObjectId | undefined,
    approvedAt: undefined as Date | undefined,
    postedMovementId: undefined as mongoose.Types.ObjectId | undefined,
    postedAt: undefined as Date | undefined,
    save: async () => undefined
  };
  const commands: StockPostingCommand[] = [];

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (callback: () => Promise<void>) => callback(),
    endSession: async () => undefined
  }) as mongoose.ClientSession);
  t.mock.method(StockAdjustment, "findOne", () => query(record));
  t.mock.method(Batch, "findOne", () => query({
    _id: batchId,
    medicineId
  }));
  t.mock.method(stockPostingService, "post", async (command: StockPostingCommand) => {
    commands.push(command);
    return {
      movementId: id(),
      batchId,
      quantityBefore: 5,
      quantityAfter: 3,
      applied: true,
      batchStatus: "ACTIVE"
    };
  });

  const approved = await approveStockAdjustment(
    adjustmentId,
    pharmacyId,
    reviewerId
  );

  assert.equal(approved.approvalStatus, "APPROVED");
  assert.equal(approved.postedMovementId?.toString(), record.postedMovementId?.toString());
  assert.equal(commands.length, 1);
  assert.equal(commands[0].movementType, "ADJUSTMENT");
  assert.equal(commands[0].quantityDelta, -2);
  assert.equal(commands[0].referenceType, "STOCK_ADJUSTMENT");
  assert.equal(commands[0].referenceId, adjustmentId);
  assert.equal(commands[0].performedById, reviewerId);
});

test("a requester cannot approve their own stock adjustment", async (t) => {
  const pharmacyId = id();
  const adjustmentId = id();
  const creatorId = id();
  let posted = false;
  const record = {
    _id: new mongoose.Types.ObjectId(adjustmentId),
    pharmacyId,
    adjustmentNumber: "ADJ-SELF",
    approvalStatus: "PENDING",
    createdBy: new mongoose.Types.ObjectId(creatorId)
  };

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (callback: () => Promise<void>) => callback(),
    endSession: async () => undefined
  }) as mongoose.ClientSession);
  t.mock.method(StockAdjustment, "findOne", () => query(record));
  t.mock.method(stockPostingService, "post", async () => {
    posted = true;
    throw new Error("Should not post");
  });

  await assert.rejects(
    approveStockAdjustment(adjustmentId, pharmacyId, creatorId),
    (error: unknown) =>
      error instanceof StockAdjustmentError &&
      error.statusCode === 409 &&
      /different authorized user/.test(error.message)
  );
  assert.equal(posted, false);
});
