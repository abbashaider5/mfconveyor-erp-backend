import { AppError, asyncHandler, successResponse } from '../utils/apiResponse.js';
import config from '../config/index.js';
import {
  CreatorRemark,
  AdminRemark,
  Inquiry,
  FollowUp,
  ActivityLog,
  DealClosure,
} from '../models/index.js';
import { ROLES, ACTIVITY_ACTIONS, ENTITY_TYPES } from '../constants/index.js';
import { logActivity } from '../services/auditService.js';
import { invalidateInquiryCache } from '../services/redisService.js';
import { assertInquiryAccess } from '../utils/inquiryAccess.js';

export const addCreatorRemark = asyncHandler(async (req, res) => {
  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);

  if ([ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(req.user.role)) {
    const creatorId = inquiry.createdBy?._id?.toString() || inquiry.createdBy?.toString();
    if (creatorId !== req.user._id.toString()) {
      throw new AppError('Admins can only add creator remarks on inquiries they created', 403);
    }
  }

  const remark = await CreatorRemark.create({
    inquiry: inquiry._id,
    content: req.body.content,
    createdBy: req.user._id,
    authorName: req.user.name,
    authorRole: req.user.role,
  });

  inquiry.lastActivityAt = new Date();
  await inquiry.save();
  await invalidateInquiryCache(inquiry._id.toString());

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.REMARK_ADD,
    entityType: ENTITY_TYPES.REMARK,
    entityId: remark._id,
    metadata: { type: 'creator' },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, remark, 'Creator remark added', 201);
});

export const updateCreatorRemark = asyncHandler(async (req, res) => {
  const remark = await CreatorRemark.findById(req.params.remarkId);
  if (!remark) throw new AppError('Remark not found', 404);

  await assertInquiryAccess(req.user, remark.inquiry.toString(), Inquiry);

  if (remark.createdBy.toString() !== req.user._id.toString()) {
    throw new AppError('Only the creator can edit this remark', 403);
  }

  const editWindowMs = config.creatorRemarkEditWindowMinutes * 60 * 1000;
  if (Date.now() - new Date(remark.createdAt).getTime() > editWindowMs) {
    throw new AppError(`Edit window expired (${config.creatorRemarkEditWindowMinutes} minutes)`, 403);
  }

  remark.editHistory.push({ content: remark.content, editedAt: new Date() });
  remark.content = req.body.content;
  await remark.save();
  await invalidateInquiryCache(remark.inquiry.toString());

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.UPDATE,
    entityType: ENTITY_TYPES.REMARK,
    entityId: remark._id,
    metadata: { type: 'creator_edit' },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, remark, 'Creator remark updated');
});

export const addAdminRemark = asyncHandler(async (req, res) => {
  if (![ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(req.user.role)) {
    throw new AppError('Only Admin or Super Admin can add admin remarks', 403);
  }

  const inquiry = await assertInquiryAccess(req.user, req.params.id, Inquiry);

  if (req.user.role === ROLES.ADMIN) {
    const adminDept = req.user.department._id?.toString() || req.user.department?.toString();
    if (inquiry.department.toString() !== adminDept) {
      throw new AppError('Access denied', 403);
    }
  }

  const remark = await AdminRemark.create({
    inquiry: inquiry._id,
    content: req.body.content,
    addedBy: req.user._id,
    authorName: req.user.name,
    authorRole: req.user.role,
    department: req.user.department?._id || req.user.department,
    departmentName: req.user.department?.name,
  });

  inquiry.lastActivityAt = new Date();
  await inquiry.save();
  await invalidateInquiryCache(inquiry._id.toString());

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.REMARK_ADD,
    entityType: ENTITY_TYPES.REMARK,
    entityId: remark._id,
    metadata: { type: 'admin' },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, remark, 'Admin remark added', 201);
});

export const getInquiryTimelines = async (inquiryId) => {
  const [creatorRemarks, adminRemarks, followUps, activities, dealClosure] = await Promise.all([
    CreatorRemark.find({ inquiry: inquiryId }).sort({ createdAt: -1 }),
    AdminRemark.find({ inquiry: inquiryId })
      .populate('department', 'name code')
      .sort({ createdAt: -1 }),
    FollowUp.find({ inquiry: inquiryId })
      .populate('assignedTo scheduledBy completedBy', 'name email')
      .sort({ scheduledDate: -1 }),
    ActivityLog.find({ entityId: inquiryId.toString() })
      .sort({ createdAt: -1 })
      .limit(50),
    DealClosure.findOne({ inquiry: inquiryId }).populate('closedBy', 'name email'),
  ]);

  return { creatorRemarks, adminRemarks, followUps, activities, dealClosure };
};
