import mongoose, { Schema, Document } from "mongoose";

export type ReturnStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "COMPLETED";

export interface IReturn extends Document {
  pharmacyId: mongoose.Types.ObjectId;
  returnNumber: string;
  returnType: "CUSTOMER_RETURN" | "DISTRIBUTOR_RETURN";
  saleId?: mongoose.Types.ObjectId;
  reason: string;
  totalRefund: mongoose.Types.Decimal128;
  status: ReturnStatus;
  createdBy: mongoose.Types.ObjectId;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
}

const ReturnSchema = new Schema<IReturn>(
  {
    pharmacyId: {
      type: Schema.Types.ObjectId,
      ref: "Pharmacy",
      required: true
    },
    returnNumber: {
      type: String,
      required: true,
      trim: true
    },
    returnType: {
      type: String,
      enum: ["CUSTOMER_RETURN", "DISTRIBUTOR_RETURN"],
      required: true
    },
    saleId: {
      type: Schema.Types.ObjectId,
      ref: "Sale"
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 500
    },
    totalRefund: {
      type: Schema.Types.Decimal128,
      required: true,
      default: 0
    },
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED", "COMPLETED"],
      default: "PENDING",
      required: true
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User"
    },
    reviewedAt: Date,
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500
    }
  },
  {
    timestamps: true,
    collection: "returns"
  }
);

ReturnSchema.pre("validate", function () {
  if (this.returnType === "CUSTOMER_RETURN" && !this.saleId) {
    this.invalidate("saleId", "Customer returns must reference a completed sale");
  }
  if (this.returnType === "DISTRIBUTOR_RETURN" && this.saleId) {
    this.invalidate("saleId", "Distributor returns cannot reference a sale");
  }
  if (["APPROVED", "REJECTED", "COMPLETED"].includes(this.status) &&
      (!this.reviewedBy || !this.reviewedAt)) {
    this.invalidate("reviewedBy", "Reviewed returns require a reviewer and review date");
  }
});

ReturnSchema.index(
  { pharmacyId: 1, returnNumber: 1 },
  { unique: true }
);
ReturnSchema.index({ pharmacyId: 1, returnType: 1, status: 1, createdAt: -1 });

export default mongoose.model<IReturn>("Return", ReturnSchema);
