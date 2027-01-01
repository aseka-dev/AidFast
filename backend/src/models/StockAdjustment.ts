import mongoose, { Schema } from 'mongoose';

const stockAdjustmentSchema = new Schema({
    pharmacyId: {
        type: Schema.Types.ObjectId,
        ref: 'Pharmacy',
        required: true
    },
    batchId: {
        type: Schema.Types.ObjectId,
        ref: 'Batch',
        required: true
    },
    adjustmentNumber: {
        type: String,
        required: true,
        trim: true
    },
    adjustmentType: {
        type: String,
        required: true,
        trim: true
    },
    quantityDelta: {
        type: Number,
        required: true,
        validate: {
            validator: (n: number) =>
                Number.isSafeInteger(n) && n !== 0,
            message: 'Adjustment must be a non-zero safe integer'
        }
    },
    reason: {
        type: String,
        required: true,
        trim: true,
        minlength: 3
    },
    approvalStatus: {
        type: String,
        enum: ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'],
        required: true,
        default: 'DRAFT'
    },
    createdBy: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    submittedAt: { type: Date },
    approvedBy: {
        type: Schema.Types.ObjectId,
        ref: 'User'
    },
    approvedAt: { type: Date },
    rejectedBy: {
        type: Schema.Types.ObjectId,
        ref: 'User'
    },
    rejectedAt: { type: Date },

    // Existing review comment
    reviewComment: {
        type: String,
        trim: true
    },

    // Reason for rejecting an adjustment
    rejectionReason: {
        type: String,
        trim: true,
        minlength: 3,
        maxlength: 500
    },

    postedMovementId: {
        type: Schema.Types.ObjectId,
        ref: 'StockMovement'
    },
    postedAt: { type: Date }
}, {
    collection: 'stockAdjustments',
    timestamps: true
});

stockAdjustmentSchema.pre('validate', function () {
    if (this.createdBy && [this.approvedBy, this.rejectedBy].some(id => id?.equals(this.createdBy))) {
        this.invalidate('createdBy', 'A different authorized user must review the adjustment');
    }

    if (
        this.approvalStatus === 'APPROVED' &&
        (!this.approvedBy || !this.approvedAt)
    ) {
        this.invalidate(
            'approvalStatus',
            'Approved adjustments require approver and approval date'
        );
    }

    if (
        this.approvalStatus === 'REJECTED' &&
        (!this.rejectedBy || !this.rejectedAt || !this.rejectionReason)
    ) {
        this.invalidate(
            'approvalStatus',
            'Rejected adjustments require a reviewer and rejection reason'
        );
    }

    if (
        this.postedMovementId &&
        this.approvalStatus !== 'APPROVED'
    ) {
        this.invalidate(
            'postedMovementId',
            'Only approved adjustments may be posted'
        );
    }
});

stockAdjustmentSchema.index(
    { pharmacyId: 1, adjustmentNumber: 1 },
    { unique: true }
);

stockAdjustmentSchema.index(
    { pharmacyId: 1, batchId: 1, createdAt: -1 }
);

stockAdjustmentSchema.index({ pharmacyId: 1, createdAt: -1, _id: -1 });
stockAdjustmentSchema.index({ pharmacyId: 1, approvalStatus: 1, createdAt: -1, _id: -1 });

// Approved does not mean posted. Only CentralStockPostingService may change Batch.currentQuantity.
export default mongoose.model('StockAdjustment', stockAdjustmentSchema);