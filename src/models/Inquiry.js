import mongoose from 'mongoose';
import {
  INQUIRY_PRIORITIES,
  INQUIRY_STATUSES,
  INQUIRY_SOURCES,
  TRANSFER_STATUSES,
} from '../constants/index.js';

const addressSchema = new mongoose.Schema(
  {
    street: String,
    city: String,
    state: String,
    pincode: String,
    country: { type: String, default: 'India' },
  },
  { _id: false }
);

const sourceDetailsSchema = new mongoose.Schema(
  {
    externalId: String,
    url: String,
    campaign: String,
    referrer: String,
    rawPayload: mongoose.Schema.Types.Mixed,
  },
  { _id: false }
);

const transferRequestSchema = new mongoose.Schema(
  {
    fromDepartment: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
    toDepartment: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: String,
    status: {
      type: String,
      enum: Object.values(TRANSFER_STATUSES),
      default: TRANSFER_STATUSES.PENDING,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    reviewNotes: String,
  },
  { timestamps: true }
);

const inquirySchema = new mongoose.Schema(
  {
    inquiryId: { type: String, required: true, unique: true, index: true },
    customerName: { type: String, required: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true, index: true },
    phone: { type: String, required: true, trim: true, index: true },
    address: addressSchema,
    companyName: { type: String, trim: true },
    source: {
      type: String,
      enum: Object.values(INQUIRY_SOURCES),
      default: INQUIRY_SOURCES.MANUAL,
      index: true,
    },
    sourceDetails: sourceDetailsSchema,
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: true,
      index: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    priority: {
      type: String,
      enum: Object.values(INQUIRY_PRIORITIES),
      default: INQUIRY_PRIORITIES.YELLOW,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(INQUIRY_STATUSES),
      default: INQUIRY_STATUSES.NEW,
      index: true,
    },
    nextFollowUpDate: { type: Date, index: true },
    lastActivityAt: { type: Date, default: Date.now, index: true },
    duplicateHash: { type: String, index: true },
    isDeleted: { type: Boolean, default: false },
    transferRequest: transferRequestSchema,
    dealClosure: {
      amount: Number,
      closureDate: Date,
      closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      notes: String,
    },
    projectId: { type: String, trim: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', index: true },
  },
  { timestamps: true }
);

inquirySchema.index({ department: 1, status: 1 });
inquirySchema.index({ department: 1, assignedTo: 1 });
inquirySchema.index({ department: 1, priority: 1, nextFollowUpDate: 1 });
inquirySchema.index({ createdAt: -1 });
inquirySchema.index({ customerName: 'text', email: 'text', phone: 'text', companyName: 'text' });

const Inquiry = mongoose.model('Inquiry', inquirySchema);
export default Inquiry;
