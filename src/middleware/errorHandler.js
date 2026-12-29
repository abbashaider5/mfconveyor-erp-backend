import { AppError } from '../utils/apiResponse.js';
import logger from '../utils/logger.js';

export const notFound = (req, res, next) => {
  next(new AppError(`Route ${req.originalUrl} not found`, 404, 'NOT_FOUND'));
};

export const errorHandler = (err, req, res, _next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  let code = err.code || 'INTERNAL_ERROR';

  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = Object.values(err.errors).map((e) => e.message).join(', ');
    code = 'VALIDATION_ERROR';
  }

  if (err.code === 11000) {
    statusCode = 409;
    message = 'Duplicate entry found';
    code = 'DUPLICATE_ERROR';
  }

  if (err.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid ID format';
    code = 'INVALID_ID';
  }

  if (err.name === 'MulterError' || err.message === 'This file type is not allowed') {
    statusCode = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large. Maximum size is 50 MB.' : err.message;
    code = 'UPLOAD_ERROR';
  }

  if (statusCode >= 500) {
    logger.error('Server error:', {
      error: err.message,
      stack: err.stack,
      url: String(req.originalUrl || '').split('?')[0],
    });
    message = 'Internal Server Error';
  }

  res.status(statusCode).json({
    success: false,
    message,
    code,
    ...(err.meta && { meta: err.meta }),
  });
};
