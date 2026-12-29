import crypto from 'crypto';
import { AppError } from './apiResponse.js';
import config from '../config/index.js';

export const ACCESS_COOKIE = 'accessToken';
export const REFRESH_COOKIE = 'refreshToken';

export const cookieBaseOptions = () => ({
  httpOnly: true,
  secure: config.env === 'production',
  sameSite: 'strict',
  path: '/',
});

export const setAuthCookies = (res, { accessToken, refreshToken }) => {
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...cookieBaseOptions(),
    maxAge: 15 * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...cookieBaseOptions(),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
};

export const clearAuthCookies = (res) => {
  res.clearCookie(ACCESS_COOKIE, cookieBaseOptions());
  res.clearCookie(REFRESH_COOKIE, cookieBaseOptions());
};

export const hashOtp = (otp) => crypto.createHash('sha256').update(String(otp)).digest('hex');

export const safeEqual = (left, right) => {
  const a = Buffer.from(String(left || ''), 'utf8');
  const b = Buffer.from(String(right || ''), 'utf8');
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
};

export const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const clampLimit = (value, fallback = 20, max = 100) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
};

export const clampPage = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
};

export const sanitizeSearch = (value, max = 80) => {
  if (!value) return '';
  return String(value).trim().slice(0, max);
};

export const isSafeObjectId = (value) => typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value);

export const sanitizeFilename = (name = 'file') => {
  const base = String(name).replace(/\\/g, '/').split('/').pop() || 'file';
  return base.replace(/[^\w.\- ()[\]]+/g, '_').slice(0, 180) || 'file';
};

const hasMongoOperator = (value) => {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasMongoOperator);
  return Object.keys(value).some((key) => key.startsWith('$') || key.includes('.') || hasMongoOperator(value[key]));
};

export const rejectMongoOperators = (req, _res, next) => {
  if (hasMongoOperator(req.body) || hasMongoOperator(req.query) || hasMongoOperator(req.params)) {
    return next(new AppError('Invalid request payload', 400, 'INVALID_PAYLOAD'));
  }
  next();
};

export const assertSafeOrigin = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.get('origin');
  const referer = req.get('referer');
  const allowed = config.frontendUrl;

  if (origin && origin !== allowed) {
    return next(new AppError('Invalid request origin', 403, 'INVALID_ORIGIN'));
  }

  if (!origin && referer) {
    try {
      const refererOrigin = new URL(referer).origin;
      if (refererOrigin !== allowed) {
        return next(new AppError('Invalid request origin', 403, 'INVALID_ORIGIN'));
      }
    } catch {
      return next(new AppError('Invalid request origin', 403, 'INVALID_ORIGIN'));
    }
  }

  next();
};
