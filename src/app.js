import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import config from './config/index.js';
import routes from './routes/index.js';
import { requestContext } from './middleware/validate.js';
import { apiRateLimiter } from './middleware/rateLimiter.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { rejectMongoOperators, assertSafeOrigin } from './utils/security.js';
import { initRuntime } from './config/runtime.js';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(async (_req, _res, next) => {
  try {
    await initRuntime();
    next();
  } catch (error) {
    next(error);
  }
});

app.use(helmet({
  contentSecurityPolicy: config.env === 'production' ? undefined : false,
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'no-referrer' },
  hsts: config.env === 'production' ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
}));
app.use(cors({
  origin: config.frontendUrl,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Website-Key'],
}));
app.use(compression());
app.use(morgan(config.env === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());
app.use(requestContext);
app.use(rejectMongoOperators);
app.use(assertSafeOrigin);
app.use('/api', apiRateLimiter, routes);

app.use(notFound);
app.use(errorHandler);

export default app;
