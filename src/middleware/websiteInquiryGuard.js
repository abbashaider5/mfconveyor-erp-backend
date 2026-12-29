import crypto from 'crypto';
import config from '../config/index.js';
import { AppError } from '../utils/apiResponse.js';

const safeEqual = (left, right) => {
  const a = Buffer.from(String(left || ''), 'utf8');
  const b = Buffer.from(String(right || ''), 'utf8');
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
};

export const websiteInquiryGuard = (req, _res, next) => {
  const secret = config.websiteInquirySecret;

  if (!secret) {
    if (config.env === 'production') {
      return next(new AppError('Website inquiry intake is not configured', 503, 'WEBSITE_INTAKE_DISABLED'));
    }
    return next();
  }

  const provided = req.get('x-website-key') || '';
  if (!safeEqual(provided, secret)) {
    return next(new AppError('Unauthorized website inquiry', 401, 'UNAUTHORIZED'));
  }

  next();
};
