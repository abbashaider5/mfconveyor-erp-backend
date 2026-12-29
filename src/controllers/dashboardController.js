import { asyncHandler, successResponse, paginatedResponse } from '../utils/apiResponse.js';
import { buildPagination, parseSort } from '../utils/helpers.js';
import { escapeRegex, sanitizeSearch } from '../utils/security.js';
import {
  Inquiry,
  DealClosure,
  FollowUp,
  ActivityLog,
  User,
  Project,
} from '../models/index.js';
import { ROLES, INQUIRY_STATUSES, FOLLOW_UP_STATUSES, ACTIVITY_ACTIONS, PROJECT_STATUSES } from '../constants/index.js';
import {
  getCachedDashboardStats,
  cacheDashboardStats,
} from '../services/redisService.js';
import { buildInquiryScopeFilter, getAccessibleInquiryIds } from '../utils/inquiryAccess.js';
import { buildProjectScopeFilter } from '../utils/projectAccess.js';

const OPEN_STATUSES = [
  INQUIRY_STATUSES.NEW,
  INQUIRY_STATUSES.CONTACTED,
  INQUIRY_STATUSES.FOLLOW_UP_PENDING,
  INQUIRY_STATUSES.IN_PROGRESS,
];

const formatActivityDescription = (activity) => {
  const name = activity.userName || activity.user?.name || 'Someone';
  const meta = activity.metadata || {};
  const inquiryRef = meta.inquiryId ? `Inquiry ${meta.inquiryId}` : 'inquiry';

  switch (activity.action) {
    case ACTIVITY_ACTIONS.ASSIGN:
      return `${name} assigned ${inquiryRef}`;
    case ACTIVITY_ACTIONS.REASSIGN:
      return `${name} reassigned ${inquiryRef}`;
    case ACTIVITY_ACTIONS.CREATE:
      if (activity.entityType === 'inquiry') return `${name} created ${inquiryRef}`;
      return `${name} created ${activity.entityType?.replace(/_/g, ' ')}`;
    case ACTIVITY_ACTIONS.UPDATE:
      return `${name} updated ${activity.entityType?.replace(/_/g, ' ')}`;
    case ACTIVITY_ACTIONS.LOGIN:
      return `${name} logged in`;
    case ACTIVITY_ACTIONS.LOGOUT:
      return `${name} logged out`;
    case ACTIVITY_ACTIONS.USER_CREATE:
      return `${name} created a user account`;
    case ACTIVITY_ACTIONS.FOLLOW_UP_CREATE:
      return `${name} scheduled a follow-up`;
    case ACTIVITY_ACTIONS.FOLLOW_UP_COMPLETE:
      return `${name} completed a follow-up`;
    case ACTIVITY_ACTIONS.DEAL_CLOSE:
      return `${name} closed a deal`;
    case ACTIVITY_ACTIONS.DEAL_CANCEL:
      return meta.reason || `${name} removed deal closure`;
    case ACTIVITY_ACTIONS.PROJECT_CREATE:
      return `${name} created project ${meta.projectId || ''}`.trim();
    case ACTIVITY_ACTIONS.PROJECT_ASSIGN:
      return `${name} assigned a designer to project ${meta.projectId || ''}`.trim();
    case ACTIVITY_ACTIONS.PROJECT_FILE_UPLOAD:
      return `${name} uploaded design files to project ${meta.projectId || ''}`.trim();
    case ACTIVITY_ACTIONS.PROJECT_FILE_DELETE:
      return `${name} deleted a design file from project ${meta.projectId || ''}`.trim();
    case ACTIVITY_ACTIONS.CALL_INITIATED:
      return meta.description || `${name} initiated a phone call`;
    case ACTIVITY_ACTIONS.EMAIL_INITIATED:
      return meta.description || `${name} initiated an email`;
    case ACTIVITY_ACTIONS.STATUS_CHANGE:
      return `${name} changed inquiry status`;
    default:
      return `${name} ${activity.action?.replace(/_/g, ' ')} ${activity.entityType?.replace(/_/g, ' ')}`;
  }
};

export const getDashboard = asyncHandler(async (req, res) => {
  const scope = req.user.role === ROLES.SUPER_ADMIN ? 'global' : req.user.role === ROLES.ADMIN ? 'department' : 'employee';
  const scopeId = scope === 'global' ? 'all' : scope === 'department' ? (req.user.department._id || req.user.department).toString() : req.user._id.toString();

  const cached = await getCachedDashboardStats(scope, scopeId);
  if (cached) return successResponse(res, cached);

  const inquiryFilter = { isDeleted: false, ...buildInquiryScopeFilter(req.user) };
  let activityFilter = {};
  let dealFilter = { status: 'active' };

  if (req.user.role === ROLES.ADMIN) {
    const deptId = req.user.department._id || req.user.department;
    activityFilter.department = deptId;
    dealFilter.department = deptId;
  } else if (req.user.role === ROLES.EMPLOYEE) {
    activityFilter.user = req.user._id;
    dealFilter.closedBy = req.user._id;
  }

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const closedStatusFilter = { $nin: [INQUIRY_STATUSES.CLOSED_WON, INQUIRY_STATUSES.CLOSED_LOST] };

  const [
    totalInquiries,
    openInquiries,
    closedWon,
    closedLost,
    statusDistribution,
    priorityDistribution,
    departmentDistribution,
    totalRevenue,
    revenueByDepartment,
    revenueByEmployee,
    monthlyRevenue,
    todayFollowUps,
    overdueFollowUps,
    lockedAccounts,
    recentActivitiesRaw,
    employeePerformance,
  ] = await Promise.all([
    Inquiry.countDocuments(inquiryFilter),
    Inquiry.countDocuments({ ...inquiryFilter, status: { $in: OPEN_STATUSES } }),
    Inquiry.countDocuments({ ...inquiryFilter, status: INQUIRY_STATUSES.CLOSED_WON }),
    Inquiry.countDocuments({ ...inquiryFilter, status: INQUIRY_STATUSES.CLOSED_LOST }),
    Inquiry.aggregate([
      { $match: inquiryFilter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Inquiry.aggregate([
      { $match: inquiryFilter },
      { $group: { _id: '$priority', count: { $sum: 1 } } },
    ]),
    req.user.role === ROLES.SUPER_ADMIN
      ? Inquiry.aggregate([
          { $match: { isDeleted: false } },
          { $group: { _id: '$department', count: { $sum: 1 } } },
          { $lookup: { from: 'departments', localField: '_id', foreignField: '_id', as: 'dept' } },
          { $unwind: '$dept' },
          { $project: { name: '$dept.name', count: 1 } },
        ])
      : Promise.resolve([]),
    Inquiry.aggregate([
      { $match: { ...inquiryFilter, status: INQUIRY_STATUSES.CLOSED_WON, 'dealClosure.amount': { $exists: true, $ne: null } } },
      { $group: { _id: null, total: { $sum: '$dealClosure.amount' } } },
    ]),
    req.user.role !== ROLES.EMPLOYEE
      ? DealClosure.aggregate([
          { $match: dealFilter },
          { $group: { _id: '$department', total: { $sum: '$amount' }, count: { $sum: 1 } } },
          { $lookup: { from: 'departments', localField: '_id', foreignField: '_id', as: 'dept' } },
          { $unwind: '$dept' },
          { $project: { name: '$dept.name', total: 1, count: 1 } },
        ])
      : Promise.resolve([]),
    req.user.role !== ROLES.EMPLOYEE
      ? DealClosure.aggregate([
          { $match: dealFilter },
          { $group: { _id: '$closedBy', total: { $sum: '$amount' }, count: { $sum: 1 } } },
          { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
          { $unwind: '$user' },
          { $project: { name: '$user.name', total: 1, count: 1 } },
          { $sort: { total: -1 } },
          { $limit: 10 },
        ])
      : Promise.resolve([]),
    DealClosure.aggregate([
      { $match: dealFilter },
      {
        $group: {
          _id: { year: { $year: '$closureDate' }, month: { $month: '$closureDate' } },
          total: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
      { $limit: 12 },
    ]),
    Inquiry.countDocuments({
      ...inquiryFilter,
      nextFollowUpDate: { $gte: todayStart, $lte: todayEnd },
      status: closedStatusFilter,
    }),
    Inquiry.countDocuments({
      ...inquiryFilter,
      nextFollowUpDate: { $lt: todayStart, $exists: true, $ne: null },
      status: closedStatusFilter,
    }),
    req.user.role === ROLES.SUPER_ADMIN ? User.countDocuments({ isLocked: true }) : Promise.resolve(0),
    ActivityLog.find(activityFilter)
      .sort({ createdAt: -1 })
      .limit(5)
      .populate('user', 'name email')
      .populate('department', 'name'),
    req.user.role !== ROLES.EMPLOYEE
      ? Inquiry.aggregate([
          { $match: inquiryFilter },
          { $group: { _id: '$assignedTo', total: { $sum: 1 }, won: { $sum: { $cond: [{ $eq: ['$status', INQUIRY_STATUSES.CLOSED_WON] }, 1, 0] } } } },
          { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
          { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
          { $project: { name: { $ifNull: ['$user.name', 'Unassigned'] }, total: 1, won: 1 } },
          { $sort: { total: -1 } },
          { $limit: 10 },
        ])
      : Promise.resolve([]),
  ]);

  const closedInquiries = closedWon + closedLost;
  const conversionRate = totalInquiries > 0
    ? ((closedWon / totalInquiries) * 100).toFixed(1)
    : 0;

  const recentActivities = recentActivitiesRaw.map((a) => ({
    ...(a.toObject ? a.toObject() : a),
    description: formatActivityDescription(a),
  }));

  const dashboard = {
    summary: {
      totalInquiries,
      openInquiries,
      closedInquiries,
      closedWon,
      closedLost,
      totalRevenue: totalRevenue[0]?.total || 0,
      conversionRate: parseFloat(conversionRate),
      todayFollowUps,
      overdueFollowUps,
      lockedAccounts,
    },
    charts: {
      statusDistribution: statusDistribution.map((s) => ({ name: s._id, value: s.count })),
      priorityDistribution: priorityDistribution.map((p) => ({ name: p._id, value: p.count })),
      departmentDistribution,
      revenueByDepartment,
      revenueByEmployee,
      monthlyRevenue: monthlyRevenue.map((m) => ({
        name: `${m._id.month}/${m._id.year}`,
        revenue: m.total,
        deals: m.count,
      })),
      employeePerformance,
    },
    recentActivities,
  };

  await cacheDashboardStats(scope, scopeId, dashboard);
  successResponse(res, dashboard);
});

export const getActivityLogs = asyncHandler(async (req, res) => {
  const {
    page = 1,
    limit = 25,
    action,
    entityType,
    userId,
    userRole,
    department,
    dateFrom,
    dateTo,
    search,
    inquiryId,
    assignmentChanges,
    statusChanges,
    sortBy,
    sortOrder,
  } = req.query;

  const filter = { ...req.activityFilter };

  if (action) filter.action = action;
  if (entityType) filter.entityType = entityType;
  if (userId) filter.user = userId;
  if (userRole) filter.userRole = userRole;
  if (department && req.user.role === ROLES.SUPER_ADMIN) filter.department = department;
  if (inquiryId) filter['metadata.inquiryId'] = inquiryId;

  if (assignmentChanges === 'true') {
    filter.action = { $in: [ACTIVITY_ACTIONS.ASSIGN, ACTIVITY_ACTIONS.REASSIGN] };
  }
  if (statusChanges === 'true') {
    filter.action = ACTIVITY_ACTIONS.STATUS_CHANGE;
  }

  if (dateFrom || dateTo) {
    filter.createdAt = {};
    if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
    if (dateTo) filter.createdAt.$lte = new Date(dateTo);
  }

  if (search) {
    const term = escapeRegex(sanitizeSearch(search));
    filter.$or = [
      { userName: { $regex: term, $options: 'i' } },
      { 'metadata.inquiryId': { $regex: term, $options: 'i' } },
      { entityId: { $regex: term, $options: 'i' } },
    ];
  }

  const pageLimit = Math.min(Number(limit) || 25, 100);
  const skip = (page - 1) * pageLimit;

  const [logs, total] = await Promise.all([
    ActivityLog.find(filter)
      .populate('user', 'name email role')
      .populate('department', 'name code')
      .sort(parseSort(sortBy || 'createdAt', sortOrder || 'desc'))
      .skip(skip)
      .limit(pageLimit),
    ActivityLog.countDocuments(filter),
  ]);

  const enriched = logs.map((log) => ({
    ...(log.toObject ? log.toObject() : log),
    description: formatActivityDescription(log),
  }));

  paginatedResponse(res, enriched, buildPagination(page, pageLimit, total));
});

export const globalSearch = asyncHandler(async (req, res) => {
  const q = sanitizeSearch(req.query.q);
  if (!q || q.length < 2) {
    return successResponse(res, { inquiries: [], users: [], projects: [] });
  }

  const inquiryFilter = { isDeleted: false, $text: { $search: q }, ...req.inquiryFilter };
  const accessibleInquiryIds = req.user.role === ROLES.EMPLOYEE
    ? await getAccessibleInquiryIds(req.user, Inquiry)
    : [];
  const projectScope = buildProjectScopeFilter(req.user, accessibleInquiryIds);
  const escaped = escapeRegex(q);
  const projectFilter = {
    status: { $ne: PROJECT_STATUSES.CANCELLED },
    $or: [
      { projectId: { $regex: escaped, $options: 'i' } },
      { inquiryRef: { $regex: escaped, $options: 'i' } },
      { customerName: { $regex: escaped, $options: 'i' } },
      { phone: { $regex: escaped, $options: 'i' } },
      { companyName: { $regex: escaped, $options: 'i' } },
    ],
  };
  if (projectScope._id === null) {
    projectFilter._id = null;
  } else if (projectScope.$or) {
    projectFilter.$and = [{ $or: projectScope.$or }];
  } else {
    Object.assign(projectFilter, projectScope);
  }

  const [inquiries, users, projects] = await Promise.all([
    Inquiry.find(inquiryFilter)
      .select('inquiryId customerName email phone status priority projectId')
      .limit(10),
    req.user.role !== ROLES.EMPLOYEE
      ? User.find({
          $or: [
            { name: { $regex: escaped, $options: 'i' } },
            { email: { $regex: escaped, $options: 'i' } },
          ],
          isActive: true,
          role: { $ne: ROLES.SUPER_ADMIN },
          ...(req.user.role === ROLES.ADMIN ? { department: req.user.department._id || req.user.department } : {}),
        })
          .select('name email role')
          .limit(5)
      : Promise.resolve([]),
    Project.find(projectFilter)
      .select('projectId inquiryRef customerName phone status assignedDesigner')
      .limit(8),
  ]);

  successResponse(res, { inquiries, users, projects });
});
