import config from './config/index.js';
import { initRuntime } from './config/runtime.js';
import logger from './utils/logger.js';

const startServer = async () => {
  try {
    await initRuntime();

    const { default: app } = await import('./app.js');

    if (config.env !== 'test') {
      try {
        const { scheduleRecurringJobs } = await import('./queues/index.js');
        await scheduleRecurringJobs();
        logger.info('BullMQ recurring jobs scheduled');
      } catch (error) {
        logger.warn('BullMQ jobs not scheduled:', error.message);
      }

      try {
        const { startEmailWorker, startGoogleSheetSyncWorker } = await import('./workers/workerProcesses.js');
        startEmailWorker();
        startGoogleSheetSyncWorker();
        logger.info('Email and Google Sheets workers started');
      } catch (error) {
        logger.warn('Email worker not started:', error.message);
      }
    }

    app.listen(config.port, () => {
      logger.info(`Server running on port ${config.port} in ${config.env} mode`);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
