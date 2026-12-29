import crypto from 'crypto';
import { AppError, asyncHandler, successResponse, paginatedResponse } from '../utils/apiResponse.js';
import {
  generateInquiryId,
  buildPagination,
  parseSort,
} from '../utils/helpers.js';
import { clampLimit, clampPage, isSafeObjectId } from '../utils/security.js';
import { applyInquiryListFilters } from '../utils/inquiryFilters.js';
import { ensureProjectForInquiry, cancelProjectForInquiry } from '../services/projectService.js';
import {
  Inquiry,
  InquiryAssignment,
  DealClosure,
  Department,
  User,
  ImportHistory,
  CreatorRemark,
  AdminRemark,
  FollowUp,
} from '../models/index.js';
import { getInquiryTimelines } from './remarkController.js';
import {
  ROLES,
  INQUIRY_STATUSES,
  INQUIRY_SOURCES,
  TRANSFER_STATUSES,
  ACTIVITY_ACTIONS,
  ENTITY_TYPES,
  PRIORITY_ORDER,
} from '../constants/index.js';
import { logActivity } from '../services/auditService.js';
import {
  invalidateInquiryCache,
  invalidateDashboardCache,
  cacheInquiry,
  getCachedInquiry,
} from '../services/redisService.js';
import { assertInquiryAccess } from '../utils/inquiryAccess.js';
import { addEmailJob, addImportJob } from '../queues/index.js';
import { processInquiryImport } from '../services/importService.js';
import { queueInquiryWriteback } from '../services/googleSheetsService.js';
import ExcelJS from 'exceljs';
import path from 'path';
import fs from 'fs/promises';

const buildDuplicateHash = (phone, email) =>
  crypto.createHash('md5').update(`${phone}-${email || ''}`.toLowerCase()).digest('hex');

const populateInquiry = (query) =>
  query
    .populate('department', 'name code')
    .populate('assignedTo', 'name email phone')
    .populate('createdBy', 'name email');

export const createInquiry = asyncHandler(async (req, res) => {
  const data = req.body;
  const departmentId = req.user.role === ROLES.ADMIN || req.user.role === ROLES.EMPLOYEE
    ? req.user.department._id || req.user.department
    : data.department;

  if (!departmentId) throw new AppError('Department is required', 400);

  const creatorRemark = data.creatorRemark?.trim();
  if (!creatorRemark) {
    throw new AppError('Creator remark is required when creating an inquiry', 400, 'CREATOR_REMARK_REQUIRED');
  }

  const duplicateHash = buildDuplicateHash(data.phone, data.email);
  const duplicate = await Inquiry.findOne({ duplicateHash, isDeleted: false });
  if (duplicate) {
    throw new AppError('Duplicate inquiry detected', 409, 'DUPLICATE_INQUIRY');
  }

  const inquiryId = await generateInquiryId(Inquiry);
  const { creatorRemark: remarkText, adminRemark, dealAmount, dealNotes, ...inquiryData } = data;

  if (inquiryData.nextFollowUpDate === '') delete inquiryData.nextFollowUpDate;

  const inquiry = await Inquiry.create({
    ...inquiryData,
    inquiryId,
    department: departmentId,
    createdBy: req.user._id,
    source: data.source || INQUIRY_SOURCES.MANUAL,
    duplicateHash,
    lastActivityAt: new Date(),
  });

  await CreatorRemark.create({
    inquiry: inquiry._id,
    content: remarkText,
    createdBy: req.user._id,
    authorName: req.user.name,
    authorRole: req.user.role,
  });

  if (adminRemark?.trim() && [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(req.user.role)) {
    await AdminRemark.create({
      inquiry: inquiry._id,
      content: adminRemark.trim(),
      addedBy: req.user._id,
      authorName: req.user.name,
      authorRole: req.user.role,
      department: req.user.department?._id || req.user.department,
      departmentName: req.user.department?.name,
    });
  }

  if (data.assignedTo) {
    await InquiryAssignment.create({
      inquiry: inquiry._id,
      assignedTo: data.assignedTo,
      assignedBy: req.user._id,
      department: departmentId,
      type: 'assign',
    });

    const assignee = await User.findById(data.assignedTo);
    if (assignee?.email) {
      await addEmailJob({
        type: 'inquiry_assigned',
        email: assignee.email,
        name: assignee.name,
        inquiry: { inquiryId, customerName: data.customerName, priority: inquiry.priority, status: inquiry.status },
      });
    }
  }

  if (data.status === INQUIRY_STATUSES.CLOSED_WON && dealAmount !== undefined) {
    await DealClosure.findOneAndUpdate(
      { inquiry: inquiry._id },
      {
        inquiry: inquiry._id,
        inquiryRef: inquiryId,
        customerName: data.customerName,
        amount: dealAmount,
        closureDate: new Date(),
        closedBy: req.user._id,
        department: departmentId,
        notes: dealNotes,
      },
      { upsert: true }
    );
    inquiry.dealClosure = {
      amount: dealAmount,
      closureDate: new Date(),
      closedBy: req.user._id,
      notes: dealNotes,
    };
    await inquiry.save();
    await ensureProjectForInquiry(inquiry, req.user, req);
  }

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.CREATE,
    entityType: ENTITY_TYPES.INQUIRY,
    entityId: inquiry._id,
    updatedValues: { inquiryId, customerName: data.customerName },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  await invalidateDashboardCache('department', departmentId);
  const populated = await populateInquiry(Inquiry.findById(inquiry._id));
  successResponse(res, await populated, 'Inquiry created', 201);
});

export const getInquiries = asyncHandler(async (req, res) => {
  const { department, assignedTo, scope, sortBy, sortOrder } = req.query;
  const page = clampPage(req.query.page);
  const limit = clampLimit(req.query.limit, 20, 100);

  const filter = { isDeleted: false };

  if (req.user.role === ROLES.EMPLOYEE && scope === 'assigned') {
    filter.assignedTo = req.user._id;
  } else if (req.user.role === ROLES.EMPLOYEE && scope === 'created') {
    filter.createdBy = req.user._id;
  } else {
    Object.assign(filter, req.inquiryFilter);
  }

  const allowedStatuses = ['new', 'contacted', 'follow_up_pending', 'in_progress', 'closed_won', 'closed_lost'];
  const allowedViews = ['open', 'closed', 'won', 'lost'];
  const allowedFollowUps = ['today', 'tomorrow', 'overdue'];
  const allowedPriorities = ['red', 'yellow', 'green'];
  if (req.query.status && !allowedStatuses.includes(req.query.status)) {
    throw new AppError('Invalid inquiry status filter', 400, 'INVALID_FILTER');
  }
  if (req.query.view && !allowedViews.includes(req.query.view)) {
    throw new AppError('Invalid inquiry view filter', 400, 'INVALID_FILTER');
  }
  if (req.query.followUp && !allowedFollowUps.includes(req.query.followUp)) {
    throw new AppError('Invalid follow-up filter', 400, 'INVALID_FILTER');
  }
  if (req.query.priority && !allowedPriorities.includes(req.query.priority)) {
    throw new AppError('Invalid priority filter', 400, 'INVALID_FILTER');
  }

  applyInquiryListFilters(filter, req.query);
  if (department && req.user.role === ROLES.SUPER_ADMIN && isSafeObjectId(department)) {
    filter.department = department;
  }
  if (assignedTo && isSafeObjectId(assignedTo)) filter.assignedTo = assignedTo;

  const skip = (page - 1) * limit;
  const [inquiries, total] = await Promise.all([
    populateInquiry(
      Inquiry.find(filter)
        .sort(parseSort(sortBy || 'createdAt', sortOrder || 'desc'))
        .skip(skip)
        .limit(limit)
    ),
    Inquiry.countDocuments(filter),
  ]);

  paginatedResponse(res, await inquiries, buildPagination(page, limit, total));
});

export const getInquiryById = asyncHandler(async (req, res) => {
  const inquiryDoc = await assertInquiryAccess(req.user, req.params.id, Inquiry);

  if (inquiryDoc.status === 'closed_won' && !inquiryDoc.projectId) {
    await ensureProjectForInquiry(inquiryDoc, req.user, req);
  }

  const cached = await getCachedInquiry(req.params.id);
  if (cached?.projectId || inquiryDoc.status !== 'closed_won') {
    if (cached) return successResponse(res, cached);
  }

  const result = await populateInquiry(Inquiry.findById(inquiryDoc._id));
  const populated = await result;
  if (!populated) throw new AppError('Inquiry not found', 404);

  const [timelines, assignments] = await Promise.all([
    getInquiryTimelines(populated._id),
    InquiryAssignment.find({ inquiry: populated._id }).sort({ createdAt: -1 })
      .populate('assignedTo assignedBy previousAssignee', 'name email avatar')
      .populate('department', 'name code'),
  ]);

  const fullInquiry = {
    ...populated.toObject(),
    ...timelines,
    assignmentHistory: assignments,
  };
  await cacheInquiry(req.params.id, fullInquiry);

  successResponse(res, fullInquiry);
});

export const updateInquiry = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);

  const previousValues = {
    status: inquiry.status,
    priority: inquiry.priority,
    assignedTo: inquiry.assignedTo,
  };

  const { dealAmount, dealNotes, closureDate, adminRemark, ...updateData } = req.body;

  if (adminRemark?.trim() && [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(req.user.role)) {
    await AdminRemark.create({
      inquiry: inquiry._id,
      content: adminRemark.trim(),
      addedBy: req.user._id,
      authorName: req.user.name,
      authorRole: req.user.role,
      department: req.user.department?._id || req.user.department,
      departmentName: req.user.department?.name,
    });
  }

  if (updateData.status === INQUIRY_STATUSES.CLOSED_WON) {
    if (dealAmount === undefined || dealAmount === null) {
      throw new AppError('Deal amount is required when closing as Won', 400, 'DEAL_AMOUNT_REQUIRED');
    }
    const resolvedClosureDate = closureDate ? new Date(closureDate) : new Date();
    await DealClosure.findOneAndUpdate(
      { inquiry: inquiry._id },
      {
        inquiry: inquiry._id,
        inquiryRef: inquiry.inquiryId,
        customerName: inquiry.customerName,
        amount: dealAmount,
        closureDate: resolvedClosureDate,
        closedBy: req.user._id,
        department: inquiry.department,
        notes: dealNotes,
        status: 'active',
        cancelledAt: undefined,
        cancelledBy: undefined,
        cancellationReason: undefined,
      },
      { upsert: true }
    );

    inquiry.dealClosure = {
      amount: dealAmount,
      closureDate: resolvedClosureDate,
      closedBy: req.user._id,
      notes: dealNotes,
    };

    await logActivity({
      user: req.user,
      action: ACTIVITY_ACTIONS.DEAL_CLOSE,
      entityType: ENTITY_TYPES.DEAL_CLOSURE,
      entityId: inquiry._id,
      updatedValues: { amount: dealAmount },
      metadata: { inquiryId: inquiry.inquiryId },
      ipAddress: req.clientIp,
      deviceInfo: req.deviceInfo,
    });
  } else if (
    previousValues.status === INQUIRY_STATUSES.CLOSED_WON
    && updateData.status
    && updateData.status !== INQUIRY_STATUSES.CLOSED_WON
  ) {
    await DealClosure.findOneAndUpdate(
      { inquiry: inquiry._id },
      {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: req.user._id,
        cancellationReason: 'Deal closure removed due to status change',
      }
    );

    inquiry.dealClosure = undefined;

    await logActivity({
      user: req.user,
      action: ACTIVITY_ACTIONS.DEAL_CANCEL,
      entityType: ENTITY_TYPES.DEAL_CLOSURE,
      entityId: inquiry._id,
      metadata: { inquiryId: inquiry.inquiryId, reason: 'Deal closure removed due to status change' },
      ipAddress: req.clientIp,
      deviceInfo: req.deviceInfo,
    });
  }

  if (updateData.status && updateData.status !== previousValues.status) {
    await logActivity({
      user: req.user,
      action: ACTIVITY_ACTIONS.STATUS_CHANGE,
      entityType: ENTITY_TYPES.INQUIRY,
      entityId: inquiry._id,
      previousValues: { status: previousValues.status },
      updatedValues: { status: updateData.status },
      metadata: { inquiryId: inquiry.inquiryId },
      ipAddress: req.clientIp,
      deviceInfo: req.deviceInfo,
    });
  }

  Object.assign(inquiry, updateData);
  inquiry.lastActivityAt = new Date();
  await inquiry.save();

  if (inquiry.status === INQUIRY_STATUSES.CLOSED_WON) {
    await ensureProjectForInquiry(inquiry, req.user, req);
  } else if (
    previousValues.status === INQUIRY_STATUSES.CLOSED_WON
    && inquiry.status !== INQUIRY_STATUSES.CLOSED_WON
  ) {
    await cancelProjectForInquiry(inquiry, req.user);
  }

  await invalidateInquiryCache(inquiry._id.toString());
  await invalidateDashboardCache('department', inquiry.department.toString());

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.UPDATE,
    entityType: ENTITY_TYPES.INQUIRY,
    entityId: inquiry._id,
    previousValues,
    updatedValues: req.body,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  queueInquiryWriteback(inquiry._id);

  const updated = await populateInquiry(Inquiry.findById(inquiry._id));
  successResponse(res, await updated, 'Inquiry updated');
});

export const assignInquiry = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);

  const isEmployee = req.user.role === ROLES.EMPLOYEE;
  if (isEmployee) {
    const isAssigned = inquiry.assignedTo?.toString() === req.user._id.toString();
    const isCreator = inquiry.createdBy?.toString() === req.user._id.toString();
    if (!isAssigned && !isCreator) {
      throw new AppError('You can only reassign inquiries assigned to you or created by you', 403);
    }
  }

  const assignee = await User.findById(req.body.assignedTo).populate('department');
  if (!assignee?.isActive) throw new AppError('Invalid assignee', 400);

  if (req.user.role === ROLES.ADMIN) {
    const adminDept = req.user.department._id?.toString() || req.user.department?.toString();
    const assigneeDept = assignee.department?._id?.toString() || assignee.department?.toString();
    if (adminDept !== assigneeDept) {
      throw new AppError('Can only assign to employees in your department', 403);
    }
  }

  if (isEmployee) {
    const inquiryDept = inquiry.department?.toString();
    const assigneeDept = assignee.department?._id?.toString() || assignee.department?.toString();
    if (inquiryDept !== assigneeDept) {
      throw new AppError('Can only assign within your department', 403);
    }
  }

  const previousAssignee = inquiry.assignedTo;
  const previousAssigneeUser = previousAssignee ? await User.findById(previousAssignee).select('name') : null;

  inquiry.assignedTo = req.body.assignedTo;
  inquiry.lastActivityAt = new Date();
  await inquiry.save();

  const assignmentReason = req.body.reason || req.body.notes;

  await InquiryAssignment.create({
    inquiry: inquiry._id,
    assignedTo: req.body.assignedTo,
    assignedBy: req.user._id,
    department: inquiry.department,
    previousAssignee,
    type: previousAssignee ? 'reassign' : 'assign',
    notes: req.body.notes,
    reason: assignmentReason,
  });

  if (assignee.email) {
    await addEmailJob({
      type: 'inquiry_assigned',
      email: assignee.email,
      name: assignee.name,
      inquiry: { inquiryId: inquiry.inquiryId, customerName: inquiry.customerName, priority: inquiry.priority, status: inquiry.status },
    });
  }

  await invalidateInquiryCache(inquiry._id.toString());

  await logActivity({
    user: req.user,
    action: previousAssignee ? ACTIVITY_ACTIONS.REASSIGN : ACTIVITY_ACTIONS.ASSIGN,
    entityType: ENTITY_TYPES.INQUIRY,
    entityId: inquiry._id,
    previousValues: { assignedTo: previousAssignee },
    updatedValues: { assignedTo: req.body.assignedTo },
    metadata: {
      inquiryId: inquiry.inquiryId,
      previousAssigneeName: previousAssigneeUser?.name || null,
      newAssigneeName: assignee.name,
      reason: assignmentReason,
    },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  queueInquiryWriteback(inquiry._id);

  successResponse(res, await populateInquiry(Inquiry.findById(inquiry._id)), 'Inquiry assigned');
});

export const requestTransfer = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);

  if (inquiry.transferRequest?.status === TRANSFER_STATUSES.PENDING) {
    throw new AppError('Transfer already pending', 400);
  }

  inquiry.transferRequest = {
    fromDepartment: inquiry.department,
    toDepartment: req.body.toDepartment,
    requestedBy: req.user._id,
    reason: req.body.reason,
    status: req.user.role === ROLES.SUPER_ADMIN ? TRANSFER_STATUSES.APPROVED : TRANSFER_STATUSES.PENDING,
  };

  if (req.user.role === ROLES.SUPER_ADMIN) {
    inquiry.department = req.body.toDepartment;
    inquiry.transferRequest.reviewedBy = req.user._id;
    inquiry.transferRequest.reviewedAt = new Date();
  }

  await inquiry.save();
  await invalidateInquiryCache(inquiry._id.toString());

  successResponse(res, inquiry, req.user.role === ROLES.SUPER_ADMIN ? 'Inquiry transferred' : 'Transfer request submitted');
});

export const importInquiries = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError('File required', 400);

  const departmentId = req.user.role === ROLES.ADMIN
    ? req.user.department._id || req.user.department
    : req.body.department;

  const importHistory = await ImportHistory.create({
    fileName: req.file.originalname,
    fileSize: req.file.size,
    importedBy: req.user._id,
    department: departmentId,
    status: 'pending',
  });

  const importPayload = {
    importHistoryId: importHistory._id,
    filePath: req.file.path,
    userId: req.user._id,
    departmentId,
  };

  if (process.env.VERCEL) {
    await processInquiryImport(importPayload);
    const completed = await ImportHistory.findById(importHistory._id);
    return successResponse(res, completed, 'Import processed');
  }

  await addImportJob(importPayload);

  successResponse(res, importHistory, 'Import queued for processing', 202);
});

export const getImportTemplate = asyncHandler(async (_req, res) => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Inquiries');
  sheet.columns = [
    { header: 'Customer Name', key: 'customerName', width: 25 },
    { header: 'Email', key: 'email', width: 30 },
    { header: 'Phone', key: 'phone', width: 15 },
    { header: 'Company', key: 'company', width: 25 },
    { header: 'Address', key: 'address', width: 30 },
    { header: 'City', key: 'city', width: 15 },
    { header: 'State', key: 'state', width: 15 },
    { header: 'Pincode', key: 'pincode', width: 10 },
    { header: 'Priority', key: 'priority', width: 10 },
  ];

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=inquiry-import-template.xlsx');
  await workbook.xlsx.write(res);
});

export const getImportHistory = asyncHandler(async (req, res) => {
  const filter = req.user.role === ROLES.SUPER_ADMIN
    ? {}
    : { department: req.user.department._id || req.user.department };

  const history = await ImportHistory.find(filter)
    .populate('importedBy', 'name email')
    .sort({ createdAt: -1 })
    .limit(50);

  successResponse(res, history);
});

export const createWebsiteInquiry = asyncHandler(async (req, res) => {
  const data = req.body;
  let department = null;

  if (data.departmentCode) {
    department = await Department.findOne({ code: data.departmentCode.toUpperCase(), isActive: true });
  }
  if (!department) {
    department = await Department.findOne({ isActive: true }).sort({ createdAt: 1 });
  }
  if (!department) throw new AppError('No active department', 400);

  const externalId = data.sourceDetails?.externalId;
  if (externalId) {
    const existing = await Inquiry.findOne({ 'sourceDetails.externalId': externalId });
    if (existing) throw new AppError('Duplicate import', 409);
  }

  const duplicateHash = buildDuplicateHash(data.phone, data.email);
  const inquiryId = await generateInquiryId(Inquiry);

  const superAdmin = await User.findOne({ role: ROLES.SUPER_ADMIN });

  const inquiry = await Inquiry.create({
    inquiryId,
    customerName: data.customerName,
    email: data.email,
    phone: data.phone,
    companyName: data.companyName,
    address: data.address,
    source: INQUIRY_SOURCES.WEBSITE,
    sourceDetails: data.sourceDetails,
    department: department._id,
    createdBy: superAdmin?._id,
    duplicateHash,
    lastActivityAt: new Date(),
  });

  successResponse(res, { inquiryId: inquiry.inquiryId }, 'Inquiry received', 201);
});

export const getFollowUpDashboard = asyncHandler(async (req, res) => {
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(now);
  todayEnd.setHours(23, 59, 59, 999);
  const tomorrowStart = new Date(todayEnd);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  tomorrowStart.setHours(0, 0, 0, 0);
  const tomorrowEnd = new Date(tomorrowStart);
  tomorrowEnd.setHours(23, 59, 59, 999);

  const baseFilter = { isDeleted: false, nextFollowUpDate: { $exists: true, $ne: null }, ...req.inquiryFilter };

  const sortByPriorityAndTime = (items) =>
    items.sort((a, b) => {
      const priorityDiff = (PRIORITY_ORDER[a.priority] || 99) - (PRIORITY_ORDER[b.priority] || 99);
      if (priorityDiff !== 0) return priorityDiff;
      return new Date(a.nextFollowUpDate) - new Date(b.nextFollowUpDate);
    });

  const [today, tomorrow, overdue] = await Promise.all([
    populateInquiry(Inquiry.find({ ...baseFilter, nextFollowUpDate: { $gte: todayStart, $lte: todayEnd } }).limit(200)),
    populateInquiry(Inquiry.find({ ...baseFilter, nextFollowUpDate: { $gte: tomorrowStart, $lte: tomorrowEnd } }).limit(200)),
    populateInquiry(Inquiry.find({
      ...baseFilter,
      nextFollowUpDate: { $lt: todayStart },
      status: { $nin: [INQUIRY_STATUSES.CLOSED_WON, INQUIRY_STATUSES.CLOSED_LOST] },
    }).limit(200)),
  ]);

  successResponse(res, {
    today: sortByPriorityAndTime(await today),
    tomorrow: sortByPriorityAndTime(await tomorrow),
    overdue: sortByPriorityAndTime(await overdue),
  });
});

export const trackCommunication = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);
  const { type } = req.body;

  if (!['call', 'email'].includes(type)) {
    throw new AppError('Invalid communication type', 400);
  }

  const action = type === 'call' ? ACTIVITY_ACTIONS.CALL_INITIATED : ACTIVITY_ACTIONS.EMAIL_INITIATED;
  const description = type === 'call'
    ? 'Customer call initiated.'
    : 'Customer email initiated.';

  inquiry.lastActivityAt = new Date();
  await inquiry.save();
  await invalidateInquiryCache(inquiry._id.toString());

  const log = await logActivity({
    user: req.user,
    action,
    entityType: ENTITY_TYPES.INQUIRY,
    entityId: inquiry._id,
    metadata: { inquiryId: inquiry.inquiryId, type, description },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, log, 'Communication tracked', 201);
});

export const scheduleInquiryFollowUp = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);
  const scheduledDate = new Date(req.body.scheduledDate);

  if (scheduledDate <= new Date()) {
    throw new AppError('Follow-up date must be in the future', 400);
  }

  const followUp = await FollowUp.create({
    inquiry: inquiry._id,
    scheduledBy: req.user._id,
    assignedTo: inquiry.assignedTo || req.user._id,
    department: inquiry.department,
    scheduledDate,
    notes: req.body.notes,
  });

  inquiry.nextFollowUpDate = scheduledDate;
  if (inquiry.status === INQUIRY_STATUSES.NEW) {
    inquiry.status = INQUIRY_STATUSES.FOLLOW_UP_PENDING;
  }
  inquiry.lastActivityAt = new Date();
  await inquiry.save();
  await invalidateInquiryCache(inquiry._id.toString());

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.FOLLOW_UP_CREATE,
    entityType: ENTITY_TYPES.FOLLOW_UP,
    entityId: followUp._id,
    metadata: { inquiryId: inquiry.inquiryId, scheduledDate },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  const populated = await FollowUp.findById(followUp._id)
    .populate('inquiry', 'inquiryId customerName phone priority status nextFollowUpDate')
    .populate('assignedTo scheduledBy', 'name email');

  successResponse(res, populated, 'Follow-up scheduled', 201);
});
