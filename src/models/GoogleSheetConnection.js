import mongoose from 'mongoose';

const columnMappingSchema = new mongoose.Schema(
  {
    customerName: String,
    phone: String,
    email: String,
    companyName: String,
    city: String,
    state: String,
    notes: String,
    department: String,
    priority: String,
    status: String,
  },
  { _id: false }
);

const googleSheetConnectionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    spreadsheetId: { type: String, required: true, index: true },
    spreadsheetUrl: { type: String, required: true },
    sheetTitle: { type: String, required: true },
    headerRow: { type: Number, default: 1 },
    columnMapping: { type: columnMappingSchema, default: {} },
    defaultDepartment: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true },
    connectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    googleAccountUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    autoSync: { type: Boolean, default: true },
    twoWaySync: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    lastSyncAt: Date,
    lastSyncStatus: { type: String, enum: ['idle', 'running', 'success', 'partial', 'failed'], default: 'idle' },
    lastSyncSummary: {
      created: { type: Number, default: 0 },
      updated: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

googleSheetConnectionSchema.index({ spreadsheetId: 1, sheetTitle: 1 }, { unique: true });

const GoogleSheetConnection = mongoose.model('GoogleSheetConnection', googleSheetConnectionSchema);
export default GoogleSheetConnection;
