import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import config from '../config/index.js';
import { getRedisClient } from '../config/redis.js';

export const apiRateLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args) => getRedisClient().call(...args),
    prefix: 'rl:api:',
  }),
  message: { success: false, message: 'Too many requests, please try again later' },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args) => getRedisClient().call(...args),
    prefix: 'rl:auth:',
  }),
  message: { success: false, message: 'Too many authentication attempts' },
});

export const refreshRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args) => getRedisClient().call(...args),
    prefix: 'rl:refresh:',
  }),
  message: { success: false, message: 'Too many token refresh attempts' },
});

export const websiteInquiryRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args) => getRedisClient().call(...args),
    prefix: 'rl:website:',
  }),
  message: { success: false, message: 'Too many website inquiries, please try again later' },
});

export const otpRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args) => getRedisClient().call(...args),
    prefix: 'rl:otp:',
  }),
  message: { success: false, message: 'OTP request limit exceeded' },
});
