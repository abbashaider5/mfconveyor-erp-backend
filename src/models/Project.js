import mongoose from 'mongoose';
import { PROJECT_STATUSES } from '../constants/index.js';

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

const designFileSchema = new mongoose.Schema(
  {
    originalName: { type: String, required: true },
    storedName: { type: String, required: true },
    gridFsId: String,
    mimeType: String,
    size: Number,
    notes: String,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const projectSchema = new mongoose.Schema(
  {
    projectId: { type: String, required: true, unique: true, index: true },
    inquiry: { type: mongoose.Schema.Types.ObjectId, ref: 'Inquiry', required: true, unique: true, index: true },
    inquiryRef: { type: String, required: true, index: true },
    customerName: { type: String, required: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true, index: true },
    companyName: { type: String, trim: true },
    address: addressSchema,
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    dealAmount: { type: Number, min: 0 },
    closureDate: { type: Date, index: true },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    dealNotes: String,
    assignedDesigner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    assignedAt: Date,
    assignmentNotes: String,
    status: {
      type: String,
      enum: Object.values(PROJECT_STATUSES),
      default: PROJECT_STATUSES.ACTIVE,
      index: true,
    },
    designFiles: [designFileSchema],
    cancelledAt: Date,
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

projectSchema.index({ department: 1, status: 1, createdAt: -1 });
projectSchema.index({ assignedDesigner: 1, status: 1 });
projectSchema.index({
  projectId: 'text',
  customerName: 'text',
  phone: 'text',
  companyName: 'text',
  inquiryRef: 'text',
});

const Project = mongoose.model('Project', projectSchema);
export default Project;
