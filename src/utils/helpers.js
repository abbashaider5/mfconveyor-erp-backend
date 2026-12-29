import crypto from 'crypto';

const SORT_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'customerName',
  'status',
  'priority',
  'scheduledDate',
  'name',
  'email',
  'dealAmount',
  'closureDate',
  'projectId',
  'inquiryId',
  'lastActivityAt',
  'nextFollowUpDate',
]);

export const getClientIp = (req) => {
  return (
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.headers['x-real-ip'] ||
    req.connection?.remoteAddress ||
    req.socket?.remoteAddress ||
    'unknown'
  );
};

export const getDeviceInfo = (req) => {
  const userAgent = req.headers['user-agent'] || 'unknown';
  return {
    userAgent,
    platform: req.headers['sec-ch-ua-platform'] || 'unknown',
    mobile: req.headers['sec-ch-ua-mobile'] || 'unknown',
  };
};

const randomSuffix = () => {
  const chars = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const useNumeric = crypto.randomInt(0, 10) < 4;
  if (useNumeric) {
    return String(crypto.randomInt(1000, 10000));
  }
  return Array.from({ length: 5 }, () => chars[crypto.randomInt(0, chars.length)]).join('');
};

export const generateInquiryId = async (Inquiry) => {
  const maxAttempts = 20;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const inquiryId = `INQ-${randomSuffix()}`;
    const exists = await Inquiry.findOne({ inquiryId }).select('_id').lean();
    if (!exists) return inquiryId;
  }

  return `INQ-${Date.now().toString(36).toUpperCase().slice(-5)}`;
};

export const generateProjectId = async (Project) => {
  const maxAttempts = 20;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const projectId = `PRJ-${randomSuffix()}`;
    const exists = await Project.findOne({ projectId }).select('_id').lean();
    if (!exists) return projectId;
  }

  return `PRJ-${Date.now().toString(36).toUpperCase().slice(-5)}`;
};

export const generateOtp = () => crypto.randomInt(100000, 1000000).toString();

export const sanitizeUser = (user) => {
  if (!user) return null;
  const obj = user.toObject ? user.toObject() : { ...user };
  delete obj.password;
  delete obj.totpSecret;
  delete obj.__v;
  return obj;
};

export const buildPagination = (page = 1, limit = 20, total = 0) => ({
  page: Number(page),
  limit: Number(limit),
  total,
  totalPages: Math.ceil(total / limit) || 1,
  hasNext: page * limit < total,
  hasPrev: page > 1,
});

export const parseSort = (sortBy = 'createdAt', sortOrder = 'desc') => {
  const field = SORT_FIELDS.has(sortBy) ? sortBy : 'createdAt';
  return { [field]: sortOrder === 'asc' ? 1 : -1 };
};
