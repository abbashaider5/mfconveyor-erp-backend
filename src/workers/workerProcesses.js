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
import { FollowUp, ImportHistory, Inquiry } from '../models/index.js';
import { FOLLOW_UP_STATUSES, INQUIRY_SOURCES, INQUIRY_STATUSES } from '../constants/index.js';
import { generateInquiryId } from '../utils/helpers.js';
import ExcelJS from 'exceljs';
import fs from 'fs/promises';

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
    async (job) => {
      const { importHistoryId, filePath, userId, departmentId } = job.data;
      const importHistory = await ImportHistory.findById(importHistoryId);
      if (!importHistory) throw new Error('Import history not found');

      importHistory.status = 'processing';
      importHistory.startedAt = new Date();
      await importHistory.save();

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(filePath);
      const worksheet = workbook.worksheets[0];
      const errors = [];
      let successCount = 0;
      let duplicateCount = 0;
      let totalRows = 0;

      const headers = {};
      worksheet.getRow(1).eachCell((cell, colNumber) => {
        headers[colNumber] = cell.value?.toString().toLowerCase().trim();
      });

      for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
        const row = worksheet.getRow(rowNumber);
        if (!row.hasValues) continue;
        totalRows++;

        const getVal = (key) => {
          const col = Object.entries(headers).find(([, v]) => v.includes(key))?.[0];
          return col ? row.getCell(parseInt(col, 10)).value?.toString()?.trim() : '';
        };

        const customerName = getVal('customer') || getVal('name');
        const phone = getVal('phone');
        const email = getVal('email');

        if (!customerName || !phone) {
          errors.push({ row: rowNumber, field: 'required', message: 'Customer name and phone are required' });
          continue;
        }

        const duplicateHash = `${phone}-${email}`.toLowerCase();
        const existing = await Inquiry.findOne({ duplicateHash, isDeleted: false });
        if (existing) {
          duplicateCount++;
          continue;
        }

        try {
          const inquiryId = await generateInquiryId(Inquiry);
          await Inquiry.create({
            inquiryId,
            customerName,
            email,
            phone,
            companyName: getVal('company'),
            address: {
              street: getVal('address') || getVal('street'),
              city: getVal('city'),
              state: getVal('state'),
              pincode: getVal('pincode') || getVal('zip'),
            },
            source: INQUIRY_SOURCES.EXCEL,
            department: departmentId,
            createdBy: userId,
            status: INQUIRY_STATUSES.NEW,
            duplicateHash,
          });
          successCount++;
        } catch (err) {
          errors.push({ row: rowNumber, field: 'general', message: err.message });
        }
      }

      importHistory.totalRows = totalRows;
      importHistory.successCount = successCount;
      importHistory.failureCount = errors.length;
      importHistory.duplicateCount = duplicateCount;
      importHistory.errors = errors;
      importHistory.status = errors.length === totalRows ? 'failed' : errors.length > 0 ? 'partial' : 'completed';
      importHistory.completedAt = new Date();
      await importHistory.save();

      try {
        await fs.unlink(filePath);
      } catch {
        /* ignore */
      }

      return { successCount, duplicateCount, errors: errors.length };
    },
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
