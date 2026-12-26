import mongoose, { Schema, Document } from "mongoose";

export interface IMedicineAvailabilityRequest extends Document {
  requestReference: string;
  trackingTokenHash: string;
  medicineId?: mongoose.Types.ObjectId;
  medicineName: string;
  preferredBrandTradeName?: string;
  strength?: string;
  dosageForm?: string;
  additionalDetails?: string;
  preferredTownArea?: string;

  requestDestination: "NEARBY_PARTICIPATING_PHARMACIES" | "SPECIFIC_PHARMACY";

  selectedPharmacyId?: mongoose.Types.ObjectId;

  contactPreference: "REFERENCE_ONLY" | "PHONE";
  phoneEncrypted?: string;
  consentAcceptedAt?: Date;

  requestStatus:
    | "SUBMITTED"
    | "ROUTED"
    | "RESPONSES_RECEIVED"
    | "CLOSED"
    | "CANCELLED";

  submittedAt: Date;
createdAt?: Date;
updatedAt: Date;
closedAt?: Date;
}

const medicineAvailabilityRequestSchema =
  new Schema<IMedicineAvailabilityRequest>(
    {
      requestReference: {
        type: String,
        required: true,
        unique: true,
        trim: true,
      },
      trackingTokenHash: {
    type: String,
    required: true,
    select: false
},
      medicineId: {
        type: Schema.Types.ObjectId,
        ref: "MedicineCatalog",
      },
      medicineName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },
      preferredBrandTradeName: {
        type: String,
        trim: true,
      },
      strength: {
        type: String,
        trim: true,
      },
      dosageForm: {
        type: String,
        trim: true,
      },
      additionalDetails: {
        type: String,
        trim: true,
      },
      preferredTownArea: {
        type: String,
        trim: true,
        maxlength: 100,
      },
      requestDestination: {
        type: String,
        enum: ["NEARBY_PARTICIPATING_PHARMACIES", "SPECIFIC_PHARMACY"],
        required: true,
      },
      selectedPharmacyId: {
        type: Schema.Types.ObjectId,
        ref: "Pharmacy",
      },
      contactPreference: {
        type: String,
        enum: ["REFERENCE_ONLY", "PHONE"],
        required: true,
      },
      phoneEncrypted: {
        type: String,
        required: false,
        select: false,
      },
      consentAcceptedAt: {
        type: Date,
        required: false,
      },
      requestStatus: {
        type: String,
        enum: [
          "SUBMITTED",
          "ROUTED",
          "RESPONSES_RECEIVED",
          "CLOSED",
          "CANCELLED",
        ],
        default: "SUBMITTED",
      },
      submittedAt: {
        type: Date,
        default: Date.now,
      },
      closedAt: {
        type: Date,
      },
    },
    {
      timestamps: true,
      collection: "medicineAvailabilityRequests",
    },
  );

export default mongoose.model<IMedicineAvailabilityRequest>(
  "MedicineAvailabilityRequest",
  medicineAvailabilityRequestSchema,
);
