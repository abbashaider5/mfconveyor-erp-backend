import { assertSecureConfig } from './index.js';
import { connectDatabase } from './database.js';
import { ensureRedis } from './ensureRedis.js';
import { getRedisClient } from './redis.js';
import { ensureUploadDirs } from '../utils/uploadPaths.js';
import logger from '../utils/logger.js';

let runtimePromise = null;

const bootRuntime = async () => {
  assertSecureConfig();
  await ensureRedis();
  await connectDatabase();
  ensureUploadDirs();
  await getRedisClient().ping();

  if (!process.env.VERCEL) {
    try {
      const { backfillClosedWonProjects } = await import('../services/projectService.js');
      await backfillClosedWonProjects();
    } catch (error) {
      logger.warn('Project backfill skipped:', error.message);
    }
  }
};

export const initRuntime = async () => {
  if (!runtimePromise) {
    runtimePromise = bootRuntime().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
};

export const isRuntimeReady = () => Boolean(runtimePromise);

export default initRuntime;
