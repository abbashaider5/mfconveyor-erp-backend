import mongoose from 'mongoose';

const googleOAuthAccountSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    googleEmail: { type: String, trim: true, lowercase: true },
    accessToken: { type: String, select: false },
    refreshToken: { type: String, select: false },
    expiryDate: Date,
    scopes: [String],
  },
  { timestamps: true }
);

const GoogleOAuthAccount = mongoose.model('GoogleOAuthAccount', googleOAuthAccountSchema);
export default GoogleOAuthAccount;
