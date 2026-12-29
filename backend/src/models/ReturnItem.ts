import mongoose, { Schema, Document } from "mongoose";

export type ReturnDisposition =
  | "QUARANTINE"
  | "DAMAGED"
  | "RETURN_TO_SUPPLIER"
  | "RESTOCK_APPROVED";

export interface IReturnItem extends Document {
  pharmacyId: mongoose.Types.ObjectId;
  returnId: mongoose.Types.ObjectId;
  medicineId: mongoose.Types.ObjectId;
  batchId: mongoose.Types.ObjectId;
  saleItemAllocationId?: mongoose.Types.ObjectId;
  grnItemId?: mongoose.Types.ObjectId;
  quantity: number;
  unitPrice: mongoose.Types.Decimal128;
  disposition: ReturnDisposition;
  reason?: string;
}

const ReturnItemSchema = new Schema<IReturnItem>(
  {
    pharmacyId: {
      type: Schema.Types.ObjectId,
      ref: "Pharmacy",
      required: true
    },
    returnId: {
      type: Schema.Types.ObjectId,
      ref: "Return",
      required: true
    },
    medicineId: {
      type: Schema.Types.ObjectId,
      ref: "MedicineCatalog",
      required: true
    },
    batchId: {
      type: Schema.Types.ObjectId,
      ref: "Batch",
      required: true
    },
    saleItemAllocationId: {
      type: Schema.Types.ObjectId,
      ref: "SaleItemAllocation"
    },
    grnItemId: {
      type: Schema.Types.ObjectId,
      ref: "GRNItem"
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger
    },
    unitPrice: {
      type: Schema.Types.Decimal128,
      required: true,
      min: 0
    },
    disposition: {
      type: String,
      enum: [
        "QUARANTINE",
        "DAMAGED",
        "RETURN_TO_SUPPLIER",
        "RESTOCK_APPROVED"
      ],
      required: true,
      default: "QUARANTINE"
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 500
    }
  },
  {
    timestamps: true,
    collection: "returnitems"
  }
);

ReturnItemSchema.pre("validate", function () {
  if (this.saleItemAllocationId && this.grnItemId) {
    this.invalidate("grnItemId", "A return item must reference either a sale allocation or a GRN item");
  }
  if (!this.saleItemAllocationId && !this.grnItemId) {
    this.invalidate("saleItemAllocationId", "A source sale allocation or GRN item is required");
  }
  if (this.grnItemId && this.disposition !== "RETURN_TO_SUPPLIER") {
    this.invalidate("disposition", "Distributor returns must be returned to the supplier");
  }
  if (this.saleItemAllocationId && this.disposition === "RETURN_TO_SUPPLIER") {
    this.invalidate("disposition", "Customer returns cannot be returned to a supplier");
  }
});

ReturnItemSchema.index({ pharmacyId: 1, returnId: 1 });
ReturnItemSchema.index({ pharmacyId: 1, saleItemAllocationId: 1 });
ReturnItemSchema.index({ pharmacyId: 1, grnItemId: 1 });

export default mongoose.model<IReturnItem>("ReturnItem", ReturnItemSchema);
