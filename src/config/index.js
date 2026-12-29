import dotenv from 'dotenv';

dotenv.config();

const env = process.env.NODE_ENV || 'development';

const config = {
  env,
  port: parseInt(process.env.PORT, 10) || 5000,
  mongodbUri: process.env.MONGODB_URI,
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
    refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
  },
  email: {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM || 'noreply@mfconveyor.com',
  },
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  disableMfa: env !== 'production' && process.env.DISABLE_MFA === 'true',
  websiteInquirySecret: process.env.WEBSITE_INQUIRY_SECRET || '',
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || 'http://localhost:5000/api/google-sheets/oauth/callback',
  },
  otp: {
    expirySeconds: parseInt(process.env.OTP_EXPIRY_SECONDS, 10) || 300,
    maxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS, 10) || 3,
    resendCooldownSeconds: parseInt(process.env.OTP_RESEND_COOLDOWN_SECONDS, 10) || 60,
  },
  security: {
    loginMaxAttempts: parseInt(process.env.LOGIN_MAX_ATTEMPTS, 10) || 3,
    accountLockDurationSeconds: parseInt(process.env.ACCOUNT_LOCK_DURATION_SECONDS, 10) || 1800,
    sessionTtlSeconds: parseInt(process.env.SESSION_TTL_SECONDS, 10) || 604800,
  },
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 900000,
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 300,
  },
  creatorRemarkEditWindowMinutes: parseInt(process.env.CREATOR_REMARK_EDIT_WINDOW_MINUTES, 10) || 15,
  superAdmin: {
    username: process.env.SUPER_ADMIN_USERNAME || 'mfadmin',
    email: process.env.SUPER_ADMIN_EMAIL || 'superadmin@mfconveyor.com',
    password: process.env.SUPER_ADMIN_PASSWORD,
  },
};

export const assertSecureConfig = () => {
  const missing = [];
  if (!config.mongodbUri) missing.push('MONGODB_URI');
  if (!config.jwt.accessSecret) missing.push('JWT_ACCESS_SECRET');
  if (!config.jwt.refreshSecret) missing.push('JWT_REFRESH_SECRET');
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if (config.jwt.accessSecret.length < 32 || config.jwt.refreshSecret.length < 32) {
    throw new Error('JWT secrets must be at least 32 characters');
  }

  if (config.jwt.accessSecret === config.jwt.refreshSecret) {
    throw new Error('JWT access and refresh secrets must be different');
  }

  if (config.env === 'production') {
    if (process.env.DISABLE_MFA === 'true') {
      throw new Error('DISABLE_MFA cannot be enabled in production');
    }
    if (!config.websiteInquirySecret) {
      throw new Error('WEBSITE_INQUIRY_SECRET is required in production');
    }
    if (!process.env.REDIS_URL) {
      throw new Error('REDIS_URL is required in production');
    }
    if (!config.frontendUrl.startsWith('https://')) {
      throw new Error('FRONTEND_URL must use HTTPS in production');
    }
  }
};

export default config;
