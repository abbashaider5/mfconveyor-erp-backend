import mongoose from 'mongoose';

const inquiryAssignmentSchema = new mongoose.Schema(
  {
    inquiry: { type: mongoose.Schema.Types.ObjectId, ref: 'Inquiry', required: true, index: true },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    previousAssignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    previousDepartment: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
    type: {
      type: String,
      enum: ['assign', 'reassign', 'transfer'],
      default: 'assign',
    },
    notes: String,
    reason: String,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

inquiryAssignmentSchema.index({ inquiry: 1, createdAt: -1 });

const InquiryAssignment = mongoose.model('InquiryAssignment', inquiryAssignmentSchema);
export default InquiryAssignment;
