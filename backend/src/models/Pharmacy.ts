import mongoose, { Schema, Document } from "mongoose";

export interface IPharmacy extends Document {
  // Existing platform fields
  name: string;
  registrationNumber?: string;
  address: string;
  contactNumber?: string;
  email?: string;

  // Public pharmacy profile
  pharmacyName?: string;
  phone?: string;
  city?: string;
  district?: string;
  province?: string;
  openingHours?: unknown[];
  latitude?: number;
  longitude?: number;
  description?: string;

  // Public visibility and approval
  isPubliclyVisible: boolean;
  publicApprovedAt?: Date | null;

  // Ownership and approval audit references
  ownerUserId?: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  createdBy?: mongoose.Types.ObjectId;

  status: "PENDING" | "ACTIVE" | "SUSPENDED" | "INACTIVE";
}

const pharmacySchema = new Schema<IPharmacy>(
  {
    // Existing platform fields
    name: {
      type: String,
      required: true,
      trim: true,
    },
    registrationNumber: {
      type: String,
      trim: true,
      sparse: true,
      unique: true,
    },
    address: {
      type: String,
      required: true,
      trim: true,
    },
    contactNumber: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
    },

    // Public pharmacy profile
    pharmacyName: {
      type: String,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    city: {
      type: String,
      trim: true,
    },
    district: {
      type: String,
      trim: true,
    },
    province: {
      type: String,
      trim: true,
    },
    openingHours: {
      type: [Schema.Types.Mixed],
      default: undefined,
    },
    latitude: {
      type: Number,
    },
    longitude: {
      type: Number,
    },
    description: {
      type: String,
      trim: true,
    },

    // Public visibility and approval
    isPubliclyVisible: {
      type: Boolean,
      default: false,
    },
    publicApprovedAt: {
      type: Date,
      default: null,
    },

    // Ownership and approval audit references
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    approvedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    approvedAt: {
      type: Date,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    status: {
      type: String,
      enum: ["PENDING", "ACTIVE", "SUSPENDED", "INACTIVE"],
      default: "PENDING",
    },
  },
  {
    timestamps: true,
    collection: "pharmacies",
  },
);

export default mongoose.model<IPharmacy>("Pharmacy", pharmacySchema);
