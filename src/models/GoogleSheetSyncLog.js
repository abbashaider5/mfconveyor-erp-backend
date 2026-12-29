import mongoose from 'mongoose';

const googleSheetSyncLogSchema = new mongoose.Schema(
  {
    connection: { type: mongoose.Schema.Types.ObjectId, ref: 'GoogleSheetConnection', required: true, index: true },
    triggeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    trigger: { type: String, enum: ['manual', 'auto', 'writeback'], default: 'manual' },
    status: { type: String, enum: ['running', 'success', 'partial', 'failed'], default: 'running' },
    createdCount: { type: Number, default: 0 },
    updatedCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    syncErrors: [{ row: Number, message: String }],
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
  },
  { timestamps: true }
);

const GoogleSheetSyncLog = mongoose.model('GoogleSheetSyncLog', googleSheetSyncLogSchema);
export default GoogleSheetSyncLog;
