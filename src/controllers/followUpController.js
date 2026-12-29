import { AppError, asyncHandler, successResponse, paginatedResponse } from '../utils/apiResponse.js';
import { buildPagination, parseSort } from '../utils/helpers.js';
import { clampLimit, clampPage } from '../utils/security.js';
import { FollowUp, Inquiry } from '../models/index.js';
import { ROLES, FOLLOW_UP_STATUSES, ACTIVITY_ACTIONS, ENTITY_TYPES, PRIORITY_ORDER } from '../constants/index.js';
import { logActivity } from '../services/auditService.js';
import { invalidateInquiryCache } from '../services/redisService.js';
import { assertInquiryAccess, getAccessibleInquiryIds } from '../utils/inquiryAccess.js';

const buildFollowUpFilter = async (user, baseFilter = {}) => {
  if (user.role === ROLES.SUPER_ADMIN) {
    return { ...baseFilter };
  }

  if (user.role === ROLES.ADMIN) {
    return {
      ...baseFilter,
      department: user.department._id || user.department,
    };
  }

  if (user.role === ROLES.EMPLOYEE) {
    const inquiryIds = await getAccessibleInquiryIds(user, Inquiry);
    return {
      ...baseFilter,
      inquiry: { $in: inquiryIds },
    };
  }

  return { ...baseFilter, _id: null };
};

export const createFollowUp = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.body.inquiry, Inquiry);

  const followUp = await FollowUp.create({
    inquiry: inquiry._id,
    scheduledBy: req.user._id,
    assignedTo: req.body.assignedTo || inquiry.assignedTo || req.user._id,
    department: inquiry.department,
    scheduledDate: new Date(req.body.scheduledDate),
    notes: req.body.notes,
  });

  inquiry.nextFollowUpDate = new Date(req.body.scheduledDate);
  inquiry.status = inquiry.status === 'new' ? 'follow_up_pending' : inquiry.status;
  inquiry.lastActivityAt = new Date();
  await inquiry.save();
  await invalidateInquiryCache(inquiry._id.toString());

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.FOLLOW_UP_CREATE,
    entityType: ENTITY_TYPES.FOLLOW_UP,
    entityId: followUp._id,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  const populated = await FollowUp.findById(followUp._id)
    .populate('inquiry', 'inquiryId customerName phone priority status')
    .populate('assignedTo scheduledBy', 'name email');

  successResponse(res, populated, 'Follow-up scheduled', 201);
});

export const getFollowUps = asyncHandler(async (req, res) => {
  const { status, dateFrom, dateTo, sortBy, sortOrder } = req.query;
  const page = clampPage(req.query.page);
  const limit = clampLimit(req.query.limit, 20, 100);
  const baseFilter = {};

  if (status && Object.values(FOLLOW_UP_STATUSES).includes(status)) baseFilter.status = status;
  if (dateFrom || dateTo) {
    baseFilter.scheduledDate = {};
    if (dateFrom) baseFilter.scheduledDate.$gte = new Date(dateFrom);
    if (dateTo) baseFilter.scheduledDate.$lte = new Date(dateTo);
  }

  const filter = await buildFollowUpFilter(req.user, baseFilter);
  const skip = (page - 1) * limit;

  const [followUps, total] = await Promise.all([
    FollowUp.find(filter)
      .populate('inquiry', 'inquiryId customerName phone priority status')
      .populate('assignedTo scheduledBy', 'name email')
      .sort(parseSort(sortBy || 'scheduledDate', sortOrder || 'asc'))
      .skip(skip)
      .limit(limit),
    FollowUp.countDocuments(filter),
  ]);

  paginatedResponse(res, followUps, buildPagination(page, limit, total));
});

export const completeFollowUp = asyncHandler(async (req, res) => {
  const followUp = await FollowUp.findById(req.params.id).populate('inquiry');
  if (!followUp) throw new AppError('Follow-up not found', 404);

  if (followUp.inquiry) {
    await assertInquiryAccess(req.user, followUp.inquiry._id.toString(), Inquiry);
  } else {
    throw new AppError('Access denied', 403);
  }

  followUp.status = FOLLOW_UP_STATUSES.COMPLETED;
  followUp.completedAt = new Date();
  followUp.completedBy = req.user._id;
  followUp.completionNotes = req.body.notes;
  await followUp.save();

  if (followUp.inquiry) {
    followUp.inquiry.lastActivityAt = new Date();
    await followUp.inquiry.save();
    await invalidateInquiryCache(followUp.inquiry._id.toString());
  }

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.FOLLOW_UP_COMPLETE,
    entityType: ENTITY_TYPES.FOLLOW_UP,
    entityId: followUp._id,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, followUp, 'Follow-up completed');
});

export const getFollowUpSummary = asyncHandler(async (req, res) => {
  const now = new Date();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const filter = await buildFollowUpFilter(req.user, {
    status: { $in: [FOLLOW_UP_STATUSES.SCHEDULED, FOLLOW_UP_STATUSES.OVERDUE] },
    scheduledDate: { $lte: todayEnd },
  });

  const followUps = await FollowUp.find(filter)
    .populate({
      path: 'inquiry',
      select: 'inquiryId customerName phone priority status assignedTo createdBy',
      populate: { path: 'assignedTo', select: 'name email' },
    })
    .sort({ scheduledDate: 1 })
    .limit(300);

  const sorted = followUps.sort((a, b) => {
    const priorityDiff = (PRIORITY_ORDER[a.inquiry?.priority] || 99) - (PRIORITY_ORDER[b.inquiry?.priority] || 99);
    if (priorityDiff !== 0) return priorityDiff;
    return new Date(a.scheduledDate) - new Date(b.scheduledDate);
  });

  const today = sorted.filter((f) => new Date(f.scheduledDate) >= todayStart && new Date(f.scheduledDate) <= todayEnd);
  const overdue = sorted.filter((f) => new Date(f.scheduledDate) < todayStart);

  successResponse(res, { today, overdue, total: sorted.length });
});
