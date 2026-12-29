import ExcelJS from 'exceljs';
import fs from 'fs/promises';
import { ImportHistory, Inquiry } from '../models/index.js';
import { INQUIRY_SOURCES, INQUIRY_STATUSES } from '../constants/index.js';
import { generateInquiryId } from '../utils/helpers.js';

export const processInquiryImport = async ({ importHistoryId, filePath, userId, departmentId }) => {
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
};

export default processInquiryImport;
