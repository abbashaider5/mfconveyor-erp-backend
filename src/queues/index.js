import { Queue } from 'bullmq';
import config from '../config/index.js';

const getConnection = () => ({ url: process.env.REDIS_URL || config.redisUrl });

export const QUEUE_NAMES = {
  EMAIL: 'email-queue',
  IMPORT: 'import-queue',
  FOLLOW_UP: 'follow-up-queue',
  REPORT: 'report-queue',
  SYNC: 'sync-queue',
};

export const emailQueue = new Queue(QUEUE_NAMES.EMAIL, { connection: getConnection() });
export const importQueue = new Queue(QUEUE_NAMES.IMPORT, { connection: getConnection() });
export const followUpQueue = new Queue(QUEUE_NAMES.FOLLOW_UP, { connection: getConnection() });
export const reportQueue = new Queue(QUEUE_NAMES.REPORT, { connection: getConnection() });
export const syncQueue = new Queue(QUEUE_NAMES.SYNC, { connection: getConnection() });

const sendEmailJobNow = async (data) => {
  const {
    sendOtpEmail,
    sendAccountLockedEmail,
    sendFollowUpReminderEmail,
    sendInquiryAssignedEmail,
    sendAccountCreatedEmail,
    sendEmail,
  } = await import('../services/emailService.js');

  const { type, ...payload } = data;
  switch (type) {
    case 'otp':
      return sendOtpEmail(payload.email, payload.otp, payload.name);
    case 'account_locked':
      return sendAccountLockedEmail(payload.email, payload.name);
    case 'follow_up_reminder':
      return sendFollowUpReminderEmail(payload.email, payload.name, payload.followUps);
    case 'inquiry_assigned':
      return sendInquiryAssignedEmail(payload.email, payload.name, payload.inquiry);
    case 'account_created':
      return sendAccountCreatedEmail(payload);
    default:
      return sendEmail(payload);
  }
};

export const addEmailJob = async (data, options = {}) => {
  if (process.env.VERCEL) {
    return sendEmailJobNow(data);
  }
  return emailQueue.add('send-email', data, { attempts: 3, backoff: { type: 'exponential', delay: 2000 }, ...options });
};

export const addImportJob = (data) =>
  importQueue.add('process-import', data, { attempts: 2, backoff: { type: 'fixed', delay: 5000 } });

export const addFollowUpReminderJob = () =>
  followUpQueue.add('follow-up-reminders', {}, { repeat: { pattern: '0 8 * * *' } });

export const addOverdueFollowUpJob = () =>
  followUpQueue.add('overdue-follow-ups', {}, { repeat: { pattern: '0 9,14 * * *' } });

export const addReportJob = (data) =>
  reportQueue.add('generate-report', data, { attempts: 2 });

export const addSyncJob = (data) =>
  syncQueue.add('sync-inquiries', data, { repeat: { every: 3600000 } });

export const addGoogleSheetAutoSyncJob = () =>
  syncQueue.add(
    'google-sheets-auto-sync',
    {},
    { repeat: { every: 15 * 60 * 1000 }, jobId: 'google-sheets-auto-sync' }
  );

export const scheduleRecurringJobs = async () => {
  await addFollowUpReminderJob();
  await addOverdueFollowUpJob();
  await addGoogleSheetAutoSyncJob();
};
