
import mongoose, { Schema, Document } from "mongoose";

export interface IDamagedStock extends Document {
  pharmacyId: mongoose.Types.ObjectId;
  medicineId: mongoose.Types.ObjectId;
  batchId: mongoose.Types.ObjectId;
  quantity: number;
  reason: "damaged" | "expired" | "defective" | "other";
  description?: string;
  source: "inventory" | "customer_return" | "supplier_return";
  returnItemId?: mongoose.Types.ObjectId;
  status: "recorded" | "disposed" | "returned_to_supplier";
  recordedBy: mongoose.Types.ObjectId;
  recordedDate: Date;
  disposalDate?: Date;
  disposedBy?: mongoose.Types.ObjectId;
  disposalReason?: string;
}

const DamagedStockSchema = new Schema<IDamagedStock>(
  {
    pharmacyId: {
      type: Schema.Types.ObjectId,
      ref: "Pharmacy",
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

    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "Quantity must be a whole number"
      }
    },

    reason: {
      type: String,
      enum: ["damaged", "expired", "defective", "other"],
      required: true
    },

    description: {
      type: String,
      trim: true,
      maxlength: 500
    },

    source: {
      type: String,
      enum: [
        "inventory",
        "customer_return",
        "supplier_return"
      ],
      required: true,
      default: "inventory"
    },

    returnItemId: {
      type: Schema.Types.ObjectId,
      ref: "ReturnItem"
    },

    status: {
      type: String,
      enum: [
        "recorded",
        "disposed",
        "returned_to_supplier"
      ],
      default: "recorded"
    },

    recordedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    recordedDate: {
      type: Date,
      required: true,
      default: Date.now
    },

    disposalDate: {
      type: Date
    },
    disposedBy: {
      type: Schema.Types.ObjectId,
      ref: "User"
    },
    disposalReason: {
      type: String,
      trim: true,
      maxlength: 500
    }
  },
  {
    timestamps: true
  }
);

// Custom validation
DamagedStockSchema.pre("validate", function () {

  // Returned stock must reference a return item
  if (
    this.source !== "inventory" &&
    !this.returnItemId
  ) {
    this.invalidate(
      "returnItemId",
      "Returned stock must reference a return item"
    );
  }

  // Inventory damage should not reference a return item
  if (
    this.source === "inventory" &&
    this.returnItemId
  ) {
    this.invalidate(
      "returnItemId",
      "Inventory damage cannot reference a return item"
    );
  }

  // Disposal date is required for disposed stock
  if (
    this.status === "disposed" &&
    !this.disposalDate
  ) {
    this.invalidate(
      "disposalDate",
      "Disposal date is required for disposed stock"
    );
  }

  if (
    this.status === "disposed" &&
    !this.disposedBy
  ) {
    this.invalidate(
      "disposedBy",
      "Disposed stock must identify the user who recorded its disposal"
    );
  }

  if (
    this.status === "disposed" &&
    (!this.disposalReason || this.disposalReason.trim().length < 3)
  ) {
    this.invalidate(
      "disposalReason",
      "Disposed stock requires a reason of at least 3 characters"
    );
  }

  if (
    this.disposalReason &&
    this.disposalReason.length > 500
  ) {
    this.invalidate(
      "disposalReason",
      "Disposal reason must be 500 characters or fewer"
    );
  }

  // Disposal date cannot be before recorded date
  if (
    this.disposalDate &&
    this.recordedDate &&
    this.disposalDate < this.recordedDate
  ) {
    this.invalidate(
      "disposalDate",
      "Disposal date cannot be before recorded date"
    );
  }

});

// Indexes for faster searching
DamagedStockSchema.index({ pharmacyId: 1, medicineId: 1, recordedDate: -1 });
DamagedStockSchema.index({ pharmacyId: 1, batchId: 1, status: 1 });
DamagedStockSchema.index({ pharmacyId: 1, status: 1, recordedDate: -1 });

const DamagedStock = mongoose.model<IDamagedStock>(
  "DamagedStock",
  DamagedStockSchema
);

export default DamagedStock;
