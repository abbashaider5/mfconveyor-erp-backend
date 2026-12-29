import { Worker } from 'bullmq';
import config from '../config/index.js';
import logger from '../utils/logger.js';
import { QUEUE_NAMES } from '../queues/index.js';
import {
  sendOtpEmail,
  sendAccountLockedEmail,
  sendFollowUpReminderEmail,
  sendInquiryAssignedEmail,
  sendAccountCreatedEmail,
  sendEmail,
} from '../services/emailService.js';
import { FollowUp } from '../models/index.js';
import { FOLLOW_UP_STATUSES } from '../constants/index.js';
import { processInquiryImport } from '../services/importService.js';

export default function startWorkerProcesses() {
  startEmailWorker();
  startImportWorker();
  startFollowUpWorker();
  startGoogleSheetSyncWorker();
}

export function startEmailWorker() {
  const connection = { url: process.env.REDIS_URL || config.redisUrl };

  const emailWorker = new Worker(
    QUEUE_NAMES.EMAIL,
    async (job) => {
      const { type, ...data } = job.data;
      switch (type) {
        case 'otp':
          return sendOtpEmail(data.email, data.otp, data.name);
        case 'account_locked':
          return sendAccountLockedEmail(data.email, data.name);
        case 'follow_up_reminder':
          return sendFollowUpReminderEmail(data.email, data.name, data.followUps);
        case 'inquiry_assigned':
          return sendInquiryAssignedEmail(data.email, data.name, data.inquiry);
        case 'account_created':
          return sendAccountCreatedEmail(data);
        default:
          return sendEmail(data);
      }
    },
    { connection, concurrency: 5 }
  );

  emailWorker.on('completed', (job) => logger.info(`Email job ${job.id} completed`));
  emailWorker.on('failed', (job, err) => logger.error(`Email job ${job?.id} failed:`, err));

  return emailWorker;
}

function startImportWorker() {
  const connection = { url: process.env.REDIS_URL || config.redisUrl };

  const importWorker = new Worker(
    QUEUE_NAMES.IMPORT,
    async (job) => processInquiryImport(job.data),
    { connection, concurrency: 2 }
  );

  importWorker.on('completed', (job) => logger.info(`Import job ${job.id} completed`));
  importWorker.on('failed', (job, err) => logger.error(`Import job ${job?.id} failed:`, err));

  return importWorker;
}

function startFollowUpWorker() {
  const connection = { url: process.env.REDIS_URL || config.redisUrl };

  const followUpWorker = new Worker(
    QUEUE_NAMES.FOLLOW_UP,
    async (job) => {
      const now = new Date();
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(23, 59, 59, 999);

      if (job.name === 'follow-up-reminders') {
        const followUps = await FollowUp.find({
          status: FOLLOW_UP_STATUSES.SCHEDULED,
          scheduledDate: { $gte: now, $lte: tomorrow },
          reminderSent: false,
        }).populate('assignedTo inquiry');

        const byUser = {};
        for (const fu of followUps) {
          const userId = fu.assignedTo._id.toString();
          if (!byUser[userId]) byUser[userId] = { user: fu.assignedTo, followUps: [] };
          byUser[userId].followUps.push({
            customerName: fu.inquiry?.customerName,
            scheduledDate: fu.scheduledDate,
          });
        }

        for (const { user, followUps: userFollowUps } of Object.values(byUser)) {
          await sendFollowUpReminderEmail(user.email, user.name, userFollowUps);
          await FollowUp.updateMany(
            { _id: { $in: followUps.filter((f) => f.assignedTo._id.toString() === user._id.toString()).map((f) => f._id) } },
            { reminderSent: true }
          );
        }
      }

      if (job.name === 'overdue-follow-ups') {
        const overdue = await FollowUp.find({
          status: FOLLOW_UP_STATUSES.SCHEDULED,
          scheduledDate: { $lt: now },
          overdueNotified: false,
        }).populate('assignedTo inquiry');

        await FollowUp.updateMany(
          { _id: { $in: overdue.map((f) => f._id) } },
          { status: FOLLOW_UP_STATUSES.OVERDUE }
        );

        for (const fu of overdue) {
          if (fu.assignedTo?.email) {
            await sendEmail({
              to: fu.assignedTo.email,
              subject: `Overdue Follow-up: ${fu.inquiry?.customerName}`,
              html: `<p>You have an overdue follow-up for ${fu.inquiry?.customerName} scheduled on ${fu.scheduledDate}.</p>`,
            });
          }
        }

        await FollowUp.updateMany(
          { _id: { $in: overdue.map((f) => f._id) } },
          { overdueNotified: true }
        );
      }
    },
    { connection, concurrency: 1 }
  );

  followUpWorker.on('completed', (job) => logger.info(`Follow-up job ${job.id} completed`));
  followUpWorker.on('failed', (job, err) => logger.error(`Follow-up job ${job?.id} failed:`, err));

  return followUpWorker;
}

export function startGoogleSheetSyncWorker() {
  const connection = { url: process.env.REDIS_URL || config.redisUrl };

  const syncWorker = new Worker(
    QUEUE_NAMES.SYNC,
    async (job) => {
      if (job.name === 'google-sheets-auto-sync') {
        const { syncAllAutoConnections } = await import('../services/googleSheetsService.js');
        return syncAllAutoConnections();
      }
      return null;
    },
    { connection, concurrency: 1 }
  );

  syncWorker.on('completed', (job) => logger.info(`Sync job ${job.id} completed`));
  syncWorker.on('failed', (job, err) => logger.error(`Sync job ${job?.id} failed:`, err));

  return syncWorker;
}
