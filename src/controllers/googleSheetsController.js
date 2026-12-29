import { AppError, asyncHandler, successResponse } from '../utils/apiResponse.js';
import {
  GoogleSheetConnection,
  GoogleSheetSyncLog,
  GoogleOAuthAccount,
} from '../models/index.js';
import { ROLES } from '../constants/index.js';
import config from '../config/index.js';
import {
  getPublicGoogleStatus,
  saveGoogleCredentials,
  getAuthUrl,
  handleOAuthCallback,
  disconnectGoogle,
  listSpreadsheets,
  previewSpreadsheet,
  parseSpreadsheetId,
  syncConnection,
  assertDepartmentForUser,
} from '../services/googleSheetsService.js';

const connectionFilter = (user) => {
  if (user.role === ROLES.SUPER_ADMIN) return {};
  return { defaultDepartment: user.department._id || user.department };
};

export const getStatus = asyncHandler(async (req, res) => {
  const status = await getPublicGoogleStatus(req.user._id);
  successResponse(res, status);
});

export const saveCredentials = asyncHandler(async (req, res) => {
  const { clientId, clientSecret, redirectUri } = req.body;
  const status = await saveGoogleCredentials({
    clientId,
    clientSecret,
    redirectUri,
    userId: req.user._id,
  });
  successResponse(res, status, 'Google credentials saved');
});

export const startOAuth = asyncHandler(async (req, res) => {
  const url = await getAuthUrl(req.user._id);
  successResponse(res, { url });
});

export const oauthCallback = asyncHandler(async (req, res) => {
  const frontend = `${config.frontendUrl}/google-sheets`;
  try {
    const { code, state, error } = req.query;
    if (error) {
      return res.redirect(`${frontend}?error=${encodeURIComponent(error)}`);
    }
    if (!code || !state) {
      return res.redirect(`${frontend}?error=${encodeURIComponent('Missing Google authorization code')}`);
    }
    await handleOAuthCallback(code, state);
    return res.redirect(`${frontend}?connected=1`);
  } catch (err) {
    return res.redirect(`${frontend}?error=${encodeURIComponent(err.message || 'Google connect failed')}`);
  }
});

export const disconnect = asyncHandler(async (req, res) => {
  await disconnectGoogle(req.user._id);
  successResponse(res, await getPublicGoogleStatus(req.user._id), 'Google account disconnected');
});

export const getSpreadsheets = asyncHandler(async (req, res) => {
  const files = await listSpreadsheets(req.user._id);
  successResponse(res, files);
});

export const previewSheet = asyncHandler(async (req, res) => {
  const spreadsheetId = parseSpreadsheetId(req.query.spreadsheetId || req.query.url);
  if (!spreadsheetId) throw new AppError('Enter a valid Google Sheet URL or ID', 400);
  const preview = await previewSpreadsheet(req.user._id, spreadsheetId, req.query.sheetTitle);
  successResponse(res, preview);
});

export const listConnections = asyncHandler(async (req, res) => {
  const connections = await GoogleSheetConnection.find(connectionFilter(req.user))
    .populate('defaultDepartment', 'name code')
    .populate('connectedBy', 'name email')
    .sort({ createdAt: -1 });
  successResponse(res, connections);
});

export const createConnection = asyncHandler(async (req, res) => {
  const account = await GoogleOAuthAccount.findOne({ user: req.user._id });
  if (!account) throw new AppError('Connect your Google account first', 400, 'GOOGLE_NOT_CONNECTED');

  const spreadsheetId = parseSpreadsheetId(req.body.spreadsheetId || req.body.spreadsheetUrl);
  if (!spreadsheetId) throw new AppError('Enter a valid Google Sheet URL or ID', 400);
  if (!req.body.sheetTitle) throw new AppError('Select a sheet tab', 400);
  if (!req.body.columnMapping?.customerName || !req.body.columnMapping?.phone) {
    throw new AppError('Map Customer Name and Phone columns', 400, 'MAPPING_REQUIRED');
  }

  const departmentId = await assertDepartmentForUser(req.user, req.body.defaultDepartment);
  const preview = await previewSpreadsheet(req.user._id, spreadsheetId, req.body.sheetTitle);

  const connection = await GoogleSheetConnection.create({
    name: req.body.name?.trim() || preview.title || 'Google Sheet',
    spreadsheetId,
    spreadsheetUrl: req.body.spreadsheetUrl || preview.url,
    sheetTitle: req.body.sheetTitle,
    headerRow: req.body.headerRow || 1,
    columnMapping: req.body.columnMapping,
    defaultDepartment: departmentId,
    connectedBy: req.user._id,
    googleAccountUser: req.user._id,
    autoSync: req.body.autoSync !== false,
    twoWaySync: req.body.twoWaySync !== false,
  });

  const populated = await GoogleSheetConnection.findById(connection._id)
    .populate('defaultDepartment', 'name code')
    .populate('connectedBy', 'name email');

  successResponse(res, populated, 'Google Sheet connected', 201);
});

export const updateConnection = asyncHandler(async (req, res) => {
  const connection = await GoogleSheetConnection.findOne({
    _id: req.params.id,
    ...connectionFilter(req.user),
  });
  if (!connection) throw new AppError('Google Sheet connection not found', 404);

  const allowed = ['name', 'autoSync', 'twoWaySync', 'isActive', 'columnMapping', 'sheetTitle', 'headerRow'];
  for (const key of allowed) {
    if (req.body[key] !== undefined) connection[key] = req.body[key];
  }
  if (req.body.defaultDepartment) {
    connection.defaultDepartment = await assertDepartmentForUser(req.user, req.body.defaultDepartment);
  }
  await connection.save();
  const populated = await GoogleSheetConnection.findById(connection._id)
    .populate('defaultDepartment', 'name code')
    .populate('connectedBy', 'name email');
  successResponse(res, populated, 'Connection updated');
});

export const deleteConnection = asyncHandler(async (req, res) => {
  const connection = await GoogleSheetConnection.findOneAndDelete({
    _id: req.params.id,
    ...connectionFilter(req.user),
  });
  if (!connection) throw new AppError('Google Sheet connection not found', 404);
  successResponse(res, { id: connection._id }, 'Google Sheet disconnected');
});

export const syncNow = asyncHandler(async (req, res) => {
  const connection = await GoogleSheetConnection.findOne({
    _id: req.params.id,
    ...connectionFilter(req.user),
  });
  if (!connection) throw new AppError('Google Sheet connection not found', 404);
  const result = await syncConnection(connection._id, { triggeredBy: req.user._id, trigger: 'manual' });
  successResponse(res, result, 'Sync completed');
});

export const getSyncLogs = asyncHandler(async (req, res) => {
  const connection = await GoogleSheetConnection.findOne({
    _id: req.params.id,
    ...connectionFilter(req.user),
  });
  if (!connection) throw new AppError('Google Sheet connection not found', 404);
  const logs = await GoogleSheetSyncLog.find({ connection: connection._id })
    .populate('triggeredBy', 'name')
    .sort({ createdAt: -1 })
    .limit(20);
  successResponse(res, logs);
});
