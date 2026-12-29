import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { google } from 'googleapis';
import config from '../config/index.js';
import logger from '../utils/logger.js';
import { encryptSecret, decryptSecret } from '../utils/encryption.js';
import { generateInquiryId } from '../utils/helpers.js';
import {
  GoogleIntegration,
  GoogleOAuthAccount,
  GoogleSheetConnection,
  GoogleSheetSyncLog,
  Inquiry,
  CreatorRemark,
  Department,
  User,
} from '../models/index.js';
import {
  INQUIRY_SOURCES,
  INQUIRY_STATUSES,
  INQUIRY_PRIORITIES,
} from '../constants/index.js';
import { AppError } from '../utils/apiResponse.js';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];

const WRITEBACK_HEADERS = {
  inquiryId: 'MF Inquiry ID',
  status: 'MF Status',
  priority: 'MF Priority',
  assignedTo: 'MF Assigned To',
};

const FIELD_ALIASES = {
  customerName: ['customer name', 'customer', 'name', 'full name', 'client name'],
  phone: ['phone', 'mobile', 'contact', 'phone number', 'mobile number'],
  email: ['email', 'e-mail', 'email address'],
  companyName: ['company', 'company name', 'organisation', 'organization'],
  city: ['city'],
  state: ['state'],
  notes: ['notes', 'remark', 'remarks', 'comment', 'message'],
  department: ['department'],
  priority: ['priority'],
  status: ['status'],
};

const buildDuplicateHash = (phone, email) =>
  crypto.createHash('md5').update(`${phone}-${email || ''}`.toLowerCase()).digest('hex');

const colLetter = (index) => {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const quoteSheet = (title) => `'${String(title).replace(/'/g, "''")}'`;

export const parseSpreadsheetId = (input) => {
  if (!input) return '';
  const value = String(input).trim();
  const match = value.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(value)) return value;
  return '';
};

export const getGoogleCredentials = async () => {
  const settings = await GoogleIntegration.findOne({ key: 'default' }).select('+clientSecret');
  const clientId = settings?.clientId || config.google.clientId;
  const clientSecret = settings?.clientSecret
    ? decryptSecret(settings.clientSecret)
    : config.google.clientSecret;
  const redirectUri = settings?.redirectUri || config.google.redirectUri;
  return {
    clientId: clientId || '',
    clientSecret: clientSecret || '',
    redirectUri,
    configured: Boolean(clientId && clientSecret && redirectUri),
    source: settings?.clientId ? 'database' : (config.google.clientId ? 'env' : 'none'),
  };
};

export const saveGoogleCredentials = async ({ clientId, clientSecret, redirectUri, userId }) => {
  const existing = await GoogleIntegration.findOne({ key: 'default' }).select('+clientSecret');
  const update = {
    clientId: clientId?.trim() || existing?.clientId,
    redirectUri: redirectUri?.trim() || existing?.redirectUri || config.google.redirectUri,
    updatedBy: userId,
  };
  if (!update.clientId) {
    throw new AppError('Client ID is required', 400, 'GOOGLE_CLIENT_ID_REQUIRED');
  }
  if (clientSecret?.trim()) {
    update.clientSecret = encryptSecret(clientSecret.trim());
  }
  if (!existing && !update.clientSecret) {
    throw new AppError('Client secret is required the first time you save Google credentials', 400, 'GOOGLE_SECRET_REQUIRED');
  }
  await GoogleIntegration.findOneAndUpdate(
    { key: 'default' },
    { $set: update },
    { upsert: true, new: true }
  );
  return getPublicGoogleStatus();
};

export const getPublicGoogleStatus = async (userId) => {
  const creds = await getGoogleCredentials();
  let account = null;
  if (userId) {
    account = await GoogleOAuthAccount.findOne({ user: userId });
  }
  return {
    configured: creds.configured,
    clientId: creds.clientId ? `${creds.clientId.slice(0, 12)}…` : '',
    redirectUri: creds.redirectUri,
    source: creds.source,
    connected: Boolean(account),
    googleEmail: account?.googleEmail || null,
  };
};

const createOAuthClient = async () => {
  const creds = await getGoogleCredentials();
  if (!creds.configured) {
    throw new AppError(
      'Google OAuth is not configured. Add Client ID and Client Secret first.',
      400,
      'GOOGLE_NOT_CONFIGURED'
    );
  }
  return new google.auth.OAuth2(creds.clientId, creds.clientSecret, creds.redirectUri);
};

export const getAuthUrl = async (userId) => {
  const oauth2Client = await createOAuthClient();
  const state = jwt.sign(
    { userId: String(userId), purpose: 'google_oauth' },
    config.jwt.accessSecret,
    { expiresIn: '10m' }
  );
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_SCOPES,
    state,
  });
};

const persistTokens = async (userId, tokens, googleEmail) => {
  const update = {
    user: userId,
    googleEmail,
    scopes: GOOGLE_SCOPES,
  };
  if (tokens.access_token) update.accessToken = encryptSecret(tokens.access_token);
  if (tokens.refresh_token) update.refreshToken = encryptSecret(tokens.refresh_token);
  if (tokens.expiry_date) update.expiryDate = new Date(tokens.expiry_date);

  const existing = await GoogleOAuthAccount.findOne({ user: userId }).select('+refreshToken');
  if (!tokens.refresh_token && !existing?.refreshToken) {
    throw new AppError('Google did not return a refresh token. Disconnect and connect again.', 400, 'GOOGLE_NO_REFRESH');
  }

  await GoogleOAuthAccount.findOneAndUpdate(
    { user: userId },
    { $set: update },
    { upsert: true, new: true }
  );
};

export const handleOAuthCallback = async (code, state) => {
  let decoded;
  try {
    decoded = jwt.verify(state, config.jwt.accessSecret);
  } catch {
    throw new AppError('Invalid or expired Google connect state', 400, 'GOOGLE_STATE_INVALID');
  }
  if (decoded.purpose !== 'google_oauth' || !decoded.userId) {
    throw new AppError('Invalid Google connect state', 400, 'GOOGLE_STATE_INVALID');
  }

  const oauth2Client = await createOAuthClient();
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
  const me = await oauth2.userinfo.get();
  await persistTokens(decoded.userId, tokens, me.data.email);
  return { userId: decoded.userId, googleEmail: me.data.email };
};

export const disconnectGoogle = async (userId) => {
  await GoogleOAuthAccount.deleteOne({ user: userId });
};

const getAuthorizedClient = async (userId) => {
  const account = await GoogleOAuthAccount.findOne({ user: userId }).select('+accessToken +refreshToken');
  if (!account?.refreshToken && !account?.accessToken) {
    throw new AppError('Connect your Google account first', 400, 'GOOGLE_NOT_CONNECTED');
  }

  const oauth2Client = await createOAuthClient();
  oauth2Client.setCredentials({
    access_token: account.accessToken ? decryptSecret(account.accessToken) : undefined,
    refresh_token: account.refreshToken ? decryptSecret(account.refreshToken) : undefined,
    expiry_date: account.expiryDate ? new Date(account.expiryDate).getTime() : undefined,
  });

  oauth2Client.on('tokens', async (tokens) => {
    try {
      const update = {};
      if (tokens.access_token) update.accessToken = encryptSecret(tokens.access_token);
      if (tokens.refresh_token) update.refreshToken = encryptSecret(tokens.refresh_token);
      if (tokens.expiry_date) update.expiryDate = new Date(tokens.expiry_date);
      if (Object.keys(update).length) {
        await GoogleOAuthAccount.updateOne({ user: userId }, { $set: update });
      }
    } catch (error) {
      logger.warn('Failed to persist refreshed Google tokens', { error: error.message });
    }
  });

  return oauth2Client;
};

export const listSpreadsheets = async (userId) => {
  const auth = await getAuthorizedClient(userId);
  const drive = google.drive({ version: 'v3', auth });
  const files = [];
  let pageToken;
  do {
    const res = await drive.files.list({
      q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
      fields: 'nextPageToken, files(id, name, webViewLink, modifiedTime)',
      pageSize: 50,
      pageToken,
      orderBy: 'modifiedTime desc',
    });
    files.push(...(res.data.files || []));
    pageToken = res.data.nextPageToken;
  } while (pageToken && files.length < 200);

  return files.map((file) => ({
    id: file.id,
    name: file.name,
    url: file.webViewLink,
    modifiedTime: file.modifiedTime,
  }));
};

export const previewSpreadsheet = async (userId, spreadsheetId, sheetTitle) => {
  const auth = await getAuthorizedClient(userId);
  const sheets = google.sheets({ version: 'v4', auth });
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'spreadsheetId,properties.title,sheets.properties',
  });

  const sheetList = (meta.data.sheets || []).map((sheet) => ({
    title: sheet.properties.title,
    sheetId: sheet.properties.sheetId,
    rowCount: sheet.properties.gridProperties?.rowCount,
    columnCount: sheet.properties.gridProperties?.columnCount,
  }));

  const selectedTitle = sheetTitle || sheetList[0]?.title;
  if (!selectedTitle) {
    throw new AppError('This spreadsheet has no sheets', 400, 'GOOGLE_EMPTY_SHEET');
  }

  const range = `${quoteSheet(selectedTitle)}!1:6`;
  const valuesRes = await sheets.spreadsheets.values.get({ spreadsheetId, range });
  const rows = valuesRes.data.values || [];
  const headers = (rows[0] || []).map((h) => String(h || '').trim());
  const sampleRows = rows.slice(1, 6);

  return {
    spreadsheetId: meta.data.spreadsheetId,
    title: meta.data.properties?.title,
    url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
    sheets: sheetList,
    selectedSheet: selectedTitle,
    headers,
    sampleRows,
    suggestedMapping: suggestMapping(headers),
  };
};

export const suggestMapping = (headers = []) => {
  const mapping = {};
  const normalized = headers.map((h) => String(h || '').toLowerCase().trim());
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    const idx = normalized.findIndex((header) => aliases.includes(header) || aliases.some((alias) => header.includes(alias)));
    if (idx >= 0) mapping[field] = headers[idx];
  }
  return mapping;
};

const headerIndex = (headers, name) => {
  if (!name) return -1;
  return headers.findIndex((h) => String(h || '').trim().toLowerCase() === String(name).trim().toLowerCase());
};

const cell = (row, index) => {
  if (index < 0) return '';
  const value = row[index];
  return value == null ? '' : String(value).trim();
};

const normalizePriority = (value) => {
  const v = String(value || '').toLowerCase().trim();
  if (['red', 'high', 'urgent'].includes(v)) return INQUIRY_PRIORITIES.RED;
  if (['green', 'low'].includes(v)) return INQUIRY_PRIORITIES.GREEN;
  if (['yellow', 'medium', 'normal'].includes(v)) return INQUIRY_PRIORITIES.YELLOW;
  return null;
};

const normalizeStatus = (value) => {
  const v = String(value || '').toLowerCase().trim().replace(/\s+/g, '_');
  return Object.values(INQUIRY_STATUSES).includes(v) ? v : null;
};

const ensureWritebackHeaders = async (sheets, spreadsheetId, sheetTitle, headers) => {
  const nextHeaders = [...headers];
  const missing = [];
  for (const label of Object.values(WRITEBACK_HEADERS)) {
    if (headerIndex(nextHeaders, label) < 0) {
      missing.push(label);
      nextHeaders.push(label);
    }
  }
  if (missing.length) {
    const startCol = colLetter(headers.length);
    const endCol = colLetter(nextHeaders.length - 1);
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${quoteSheet(sheetTitle)}!${startCol}1:${endCol}1`,
      valueInputOption: 'RAW',
      requestBody: { values: [missing] },
    });
  }
  return nextHeaders;
};

const writeRowWriteback = async (sheets, spreadsheetId, sheetTitle, headers, rowNumber, inquiry, assigneeName) => {
  const values = [];
  const ranges = [];
  const pairs = [
    [WRITEBACK_HEADERS.inquiryId, inquiry.inquiryId],
    [WRITEBACK_HEADERS.status, inquiry.status],
    [WRITEBACK_HEADERS.priority, inquiry.priority],
    [WRITEBACK_HEADERS.assignedTo, assigneeName || ''],
  ];
  for (const [label, value] of pairs) {
    const idx = headerIndex(headers, label);
    if (idx >= 0) {
      ranges.push(`${quoteSheet(sheetTitle)}!${colLetter(idx)}${rowNumber}`);
      values.push([value || '']);
    }
  }
  if (!ranges.length) return;
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: 'RAW',
      data: ranges.map((range, i) => ({ range, values: [values[i]] })),
    },
  });
};

export const syncConnection = async (connectionId, { triggeredBy, trigger = 'manual' } = {}) => {
  const connection = await GoogleSheetConnection.findById(connectionId);
  if (!connection || !connection.isActive) {
    throw new AppError('Google Sheet connection not found', 404, 'SHEET_NOT_FOUND');
  }

  if (connection.lastSyncStatus === 'running' && connection.lastSyncAt && Date.now() - connection.lastSyncAt.getTime() < 10 * 60 * 1000) {
    throw new AppError('A sync is already running for this sheet', 409, 'SYNC_IN_PROGRESS');
  }

  connection.lastSyncStatus = 'running';
  connection.lastSyncAt = new Date();
  await connection.save();

  const log = await GoogleSheetSyncLog.create({
    connection: connection._id,
    triggeredBy,
    trigger,
    status: 'running',
  });

  const summary = { created: 0, updated: 0, skipped: 0, failed: 0 };
  const errors = [];

  try {
    const auth = await getAuthorizedClient(connection.googleAccountUser);
    const sheets = google.sheets({ version: 'v4', auth });
    const range = `${quoteSheet(connection.sheetTitle)}`;
    const valuesRes = await sheets.spreadsheets.values.get({
      spreadsheetId: connection.spreadsheetId,
      range,
    });
    const rows = valuesRes.data.values || [];
    const headerRowIndex = Math.max((connection.headerRow || 1) - 1, 0);
    let headers = (rows[headerRowIndex] || []).map((h) => String(h || '').trim());
    headers = await ensureWritebackHeaders(sheets, connection.spreadsheetId, connection.sheetTitle, headers);

    const mapping = connection.columnMapping || {};
    const idx = {
      customerName: headerIndex(headers, mapping.customerName),
      phone: headerIndex(headers, mapping.phone),
      email: headerIndex(headers, mapping.email),
      companyName: headerIndex(headers, mapping.companyName),
      city: headerIndex(headers, mapping.city),
      state: headerIndex(headers, mapping.state),
      notes: headerIndex(headers, mapping.notes),
      priority: headerIndex(headers, mapping.priority),
      status: headerIndex(headers, mapping.status),
      inquiryId: headerIndex(headers, WRITEBACK_HEADERS.inquiryId),
    };

    if (idx.customerName < 0 || idx.phone < 0) {
      throw new AppError('Map Customer Name and Phone columns before syncing', 400, 'MAPPING_REQUIRED');
    }

    const createdBy = triggeredBy || connection.connectedBy;

    for (let i = headerRowIndex + 1; i < rows.length; i++) {
      const row = rows[i] || [];
      const rowNumber = i + 1;
      const customerName = cell(row, idx.customerName);
      const phone = cell(row, idx.phone);
      const email = cell(row, idx.email);
      if (!customerName && !phone && !email) continue;

      try {
        if (!customerName || !phone) {
          summary.failed += 1;
          errors.push({ row: rowNumber, message: 'Customer name and phone are required' });
          continue;
        }

        const existingInquiryId = cell(row, idx.inquiryId);
        let inquiry = existingInquiryId
          ? await Inquiry.findOne({ inquiryId: existingInquiryId, isDeleted: false })
          : null;

        if (!inquiry) {
          const duplicateHash = buildDuplicateHash(phone, email);
          const duplicate = await Inquiry.findOne({ duplicateHash, isDeleted: false });
          if (duplicate) {
            summary.skipped += 1;
            if (connection.twoWaySync) {
              const assignee = duplicate.assignedTo ? await User.findById(duplicate.assignedTo).select('name') : null;
              await writeRowWriteback(
                sheets,
                connection.spreadsheetId,
                connection.sheetTitle,
                headers,
                rowNumber,
                duplicate,
                assignee?.name
              );
            }
            continue;
          }

          const inquiryId = await generateInquiryId(Inquiry);
          inquiry = await Inquiry.create({
            inquiryId,
            customerName,
            phone,
            email: email || undefined,
            companyName: cell(row, idx.companyName) || undefined,
            address: {
              city: cell(row, idx.city) || undefined,
              state: cell(row, idx.state) || undefined,
            },
            source: INQUIRY_SOURCES.GOOGLE_SHEET,
            sourceDetails: {
              externalId: `${connection.spreadsheetId}:${connection.sheetTitle}:${rowNumber}`,
              url: connection.spreadsheetUrl,
              rawPayload: {
                connectionId: connection._id.toString(),
                spreadsheetId: connection.spreadsheetId,
                sheetTitle: connection.sheetTitle,
                rowNumber,
              },
            },
            department: connection.defaultDepartment,
            createdBy,
            priority: normalizePriority(cell(row, idx.priority)) || INQUIRY_PRIORITIES.YELLOW,
            status: INQUIRY_STATUSES.NEW,
            duplicateHash,
            lastActivityAt: new Date(),
          });

          const notes = cell(row, idx.notes);
          const author = await User.findById(createdBy).select('name role');
          await CreatorRemark.create({
            inquiry: inquiry._id,
            content: notes || `Imported from Google Sheet: ${connection.name}`,
            createdBy,
            authorName: author?.name || 'Google Sheets',
            authorRole: author?.role || 'admin',
          });

          summary.created += 1;
        } else if (connection.twoWaySync) {
          const nextStatus = normalizeStatus(cell(row, idx.status));
          const nextPriority = normalizePriority(cell(row, idx.priority));
          let changed = false;
          if (nextStatus && nextStatus !== inquiry.status) {
            inquiry.status = nextStatus;
            changed = true;
          }
          if (nextPriority && nextPriority !== inquiry.priority) {
            inquiry.priority = nextPriority;
            changed = true;
          }
          if (changed) {
            inquiry.lastActivityAt = new Date();
            await inquiry.save();
            summary.updated += 1;
          } else {
            summary.skipped += 1;
          }
        } else {
          summary.skipped += 1;
        }

        if (connection.twoWaySync) {
          const assignee = inquiry.assignedTo ? await User.findById(inquiry.assignedTo).select('name') : null;
          await writeRowWriteback(
            sheets,
            connection.spreadsheetId,
            connection.sheetTitle,
            headers,
            rowNumber,
            inquiry,
            assignee?.name
          );
        }
      } catch (error) {
        summary.failed += 1;
        errors.push({ row: rowNumber, message: error.message });
      }
    }

    const status = summary.failed && (summary.created || summary.updated || summary.skipped)
      ? 'partial'
      : summary.failed
        ? 'failed'
        : 'success';

    connection.lastSyncStatus = status;
    connection.lastSyncAt = new Date();
    connection.lastSyncSummary = summary;
    await connection.save();

    log.status = status;
    log.createdCount = summary.created;
    log.updatedCount = summary.updated;
    log.skippedCount = summary.skipped;
    log.failedCount = summary.failed;
    log.syncErrors = errors.slice(0, 50);
    log.finishedAt = new Date();
    await log.save();

    return { connection, summary, errors: errors.slice(0, 50), logId: log._id };
  } catch (error) {
    connection.lastSyncStatus = 'failed';
    connection.lastSyncAt = new Date();
    await connection.save();
    log.status = 'failed';
    log.syncErrors = [{ message: error.message }];
    log.finishedAt = new Date();
    await log.save();
    throw error;
  }
};

export const syncAllAutoConnections = async () => {
  const connections = await GoogleSheetConnection.find({ isActive: true, autoSync: true });
  const results = [];
  for (const connection of connections) {
    try {
      const result = await syncConnection(connection._id, { trigger: 'auto' });
      results.push({ id: connection._id, ok: true, summary: result.summary });
    } catch (error) {
      logger.error('Auto Google Sheet sync failed', { connectionId: connection._id, error: error.message });
      results.push({ id: connection._id, ok: false, error: error.message });
    }
  }
  return results;
};

export const writeInquiryToSheet = async (inquiryId) => {
  const inquiry = await Inquiry.findById(inquiryId).populate('assignedTo', 'name');
  if (!inquiry || inquiry.source !== INQUIRY_SOURCES.GOOGLE_SHEET) return;
  const connectionId = inquiry.sourceDetails?.rawPayload?.connectionId;
  if (!connectionId) return;

  const connection = await GoogleSheetConnection.findById(connectionId);
  if (!connection?.isActive || !connection.twoWaySync) return;

  const auth = await getAuthorizedClient(connection.googleAccountUser);
  const sheets = google.sheets({ version: 'v4', auth });
  const valuesRes = await sheets.spreadsheets.values.get({
    spreadsheetId: connection.spreadsheetId,
    range: quoteSheet(connection.sheetTitle),
  });
  const rows = valuesRes.data.values || [];
  let headers = (rows[0] || []).map((h) => String(h || '').trim());
  headers = await ensureWritebackHeaders(sheets, connection.spreadsheetId, connection.sheetTitle, headers);
  const idIdx = headerIndex(headers, WRITEBACK_HEADERS.inquiryId);
  if (idIdx < 0) return;

  let rowNumber = inquiry.sourceDetails?.rawPayload?.rowNumber;
  const foundIndex = rows.findIndex((row, i) => i > 0 && cell(row, idIdx) === inquiry.inquiryId);
  if (foundIndex >= 0) rowNumber = foundIndex + 1;
  if (!rowNumber) return;

  await writeRowWriteback(
    sheets,
    connection.spreadsheetId,
    connection.sheetTitle,
    headers,
    rowNumber,
    inquiry,
    inquiry.assignedTo?.name
  );
};

export const queueInquiryWriteback = (inquiryId) => {
  writeInquiryToSheet(inquiryId).catch((error) => {
    logger.warn('Google Sheet writeback failed', { inquiryId, error: error.message });
  });
};

export const assertDepartmentForUser = async (user, departmentId) => {
  if (user.role === 'admin') {
    const adminDept = user.department?._id?.toString() || user.department?.toString();
    if (!adminDept) throw new AppError('No department assigned', 403, 'NO_DEPARTMENT');
    if (departmentId && departmentId !== adminDept) {
      throw new AppError('Admins can only connect sheets to their department', 403, 'FORBIDDEN');
    }
    return adminDept;
  }
  if (!departmentId) throw new AppError('Department is required', 400);
  const dept = await Department.findById(departmentId);
  if (!dept || !dept.isActive) throw new AppError('Invalid department', 400);
  return departmentId;
};
