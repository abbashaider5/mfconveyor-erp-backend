import mongoose from 'mongoose';

const googleIntegrationSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    clientId: { type: String, trim: true },
    clientSecret: { type: String, select: false },
    redirectUri: { type: String, trim: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

const GoogleIntegration = mongoose.model('GoogleIntegration', googleIntegrationSchema);
export default GoogleIntegration;
