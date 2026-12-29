import { AppError, asyncHandler, successResponse, paginatedResponse } from '../utils/apiResponse.js';

import { buildPagination, parseSort, sanitizeUser } from '../utils/helpers.js';
import { clampLimit, clampPage } from '../utils/security.js';

import { validatePasswordStrength, assertPasswordsMatch } from '../utils/password.js';

import { User, Department, Inquiry } from '../models/index.js';

import { ROLES } from '../constants/index.js';

import { logActivity, ACTIVITY_ACTIONS, ENTITY_TYPES } from '../services/auditService.js';

import { resetLoginAttempts, revokeAllUserAuth } from '../services/redisService.js';

import { addEmailJob } from '../queues/index.js';

import { sendAccountCreatedEmail } from '../services/emailService.js';

import config from '../config/index.js';

import logger from '../utils/logger.js';

import {

  assertCanManageUser,

  buildUserListFilter,

  canSoftDeleteUser,

} from '../utils/userPermissions.js';



const resolvePasswordOptions = (body) => {

  const mode = body.passwordMode

    || (body.forcePasswordOnFirstLogin ? 'first_login' : null)

    || (body.forcePasswordChangeOnFirstLogin || body.password ? 'hybrid' : 'first_login');



  if (mode === 'first_login' || body.forcePasswordOnFirstLogin) {

    return {

      password: undefined,

      mustSetPasswordOnFirstLogin: true,

      mustChangePassword: false,

      emailMode: 'first_login',

    };

  }



  if (mode === 'manual') {

    assertPasswordsMatch(body.password, body.confirmPassword);

    validatePasswordStrength(body.password);

    return {

      password: body.password,

      mustSetPasswordOnFirstLogin: false,

      mustChangePassword: false,

      emailMode: 'manual',

    };

  }



  // hybrid (default when password provided)

  assertPasswordsMatch(body.password, body.confirmPassword);

  validatePasswordStrength(body.password);

  return {

    password: body.password,

    mustSetPasswordOnFirstLogin: false,

    mustChangePassword: true,

    emailMode: 'hybrid',

  };

};



export const createUser = asyncHandler(async (req, res) => {

  const { name, email, phone, role, department } = req.body;



  if (req.user.role === ROLES.ADMIN && role !== ROLES.EMPLOYEE) {

    throw new AppError('Admins can only create employees', 403);

  }



  const deptId = req.user.role === ROLES.ADMIN

    ? req.user.department._id || req.user.department

    : department;



  if (!deptId && role !== ROLES.SUPER_ADMIN) {

    throw new AppError('Department is required', 400);

  }



  let deptDoc = null;

  if (deptId) {

    deptDoc = await Department.findById(deptId);

    if (!deptDoc?.isActive) throw new AppError('Invalid department', 400);

  }



  const existing = await User.findOne({ email: email.toLowerCase(), deletedAt: null });

  if (existing) throw new AppError('Email already exists', 409);



  const passwordOptions = resolvePasswordOptions(req.body);



  const user = await User.create({

    name,

    email: email.toLowerCase(),

    phone,

    role,

    department: deptId,

    createdBy: req.user._id,

    password: passwordOptions.password,

    mustSetPasswordOnFirstLogin: passwordOptions.mustSetPasswordOnFirstLogin,

    mustChangePassword: passwordOptions.mustChangePassword,

    passwordSetAt: passwordOptions.password ? new Date() : undefined,

    isActive: req.body.isActive !== false,

  });



  try {

    await sendAccountCreatedEmail({

      email: user.email,

      name: user.name,

      role: user.role,

      departmentName: deptDoc?.name,

      loginUrl: `${config.frontendUrl}/login`,

      passwordMode: passwordOptions.emailMode,

      temporaryPassword: passwordOptions.emailMode !== 'first_login' ? req.body.password : undefined,

    });

  } catch (err) {

    logger.error('Account creation email failed:', err.message);

    await addEmailJob({

      type: 'account_created',

      email: user.email,

      name: user.name,

      role: user.role,

      departmentName: deptDoc?.name,

      loginUrl: `${config.frontendUrl}/login`,

      passwordMode: passwordOptions.emailMode,

    });

  }



  await logActivity({

    user: req.user,

    action: ACTIVITY_ACTIONS.USER_CREATE,

    entityType: ENTITY_TYPES.USER,

    entityId: user._id,

    updatedValues: {

      name,

      email,

      role,

      passwordMode: passwordOptions.emailMode,

    },

    ipAddress: req.clientIp,

    deviceInfo: req.deviceInfo,

  });



  const populated = await User.findById(user._id).populate('department', 'name code');
  successResponse(res, sanitizeUser(populated), 'User created', 201);
});

export const getUsers = asyncHandler(async (req, res) => {
  const { sortBy, sortOrder, ...filters } = req.query;
  const page = clampPage(req.query.page);
  const limit = clampLimit(req.query.limit, 20, 100);
  const filter = buildUserListFilter(req.user, filters);

  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    User.find(filter)
      .populate('department', 'name code')
      .populate('createdBy', 'name email')
      .sort(parseSort(sortBy, sortOrder))
      .skip(skip)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  paginatedResponse(res, users.map(sanitizeUser), buildPagination(page, limit, total));
});

export const getUserById = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).populate('department', 'name code');
  if (!user || user.deletedAt) throw new AppError('User not found', 404);

  if (req.user._id.toString() !== user._id.toString()) {
    assertCanManageUser(req.user, user);
  }

  successResponse(res, sanitizeUser(user));
});

export const updateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user || user.deletedAt) throw new AppError('User not found', 404);

  assertCanManageUser(req.user, user);

  const allowedFields = ['name', 'phone', 'department', 'isActive'];
  if (req.user.role === ROLES.SUPER_ADMIN) allowedFields.push('role');

  const previousValues = { name: user.name, phone: user.phone, isActive: user.isActive, department: user.department };
  for (const key of allowedFields) {
    if (req.body[key] !== undefined) user[key] = req.body[key];
  }
  await user.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.USER_UPDATE,
    entityType: ENTITY_TYPES.USER,
    entityId: user._id,
    previousValues,
    updatedValues: req.body,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  const updated = await User.findById(user._id).populate('department', 'name code');
  successResponse(res, sanitizeUser(updated), 'User updated');
});

export const reactivateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('User not found', 404);

  assertCanManageUser(req.user, user);

  user.isActive = true;
  user.deletedAt = null;
  await user.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.USER_UPDATE,
    entityType: ENTITY_TYPES.USER,
    entityId: user._id,
    updatedValues: { isActive: true },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, sanitizeUser(user), 'User reactivated');
});

export const deactivateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('User not found', 404);
  if (user.role === ROLES.SUPER_ADMIN) throw new AppError('Cannot deactivate Super Admin', 403);

  assertCanManageUser(req.user, user);

  user.isActive = false;
  await user.save();
  await revokeAllUserAuth(user._id);

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.USER_DEACTIVATE,
    entityType: ENTITY_TYPES.USER,
    entityId: user._id,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, null, 'User deactivated');
});

export const deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('User not found', 404);

  assertCanManageUser(req.user, user);

  const { allowed, reason } = await canSoftDeleteUser(user._id);
  if (!allowed) {
    user.isActive = false;
    await user.save();
    throw new AppError(reason, 409, 'SOFT_DELETE_ONLY');
  }

  user.isActive = false;
  user.deletedAt = new Date();
  await user.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.DELETE,
    entityType: ENTITY_TYPES.USER,
    entityId: user._id,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, null, 'User deleted');
});

export const resetUserPassword = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user || user.deletedAt) throw new AppError('User not found', 404);
  if (user.role === ROLES.SUPER_ADMIN) {
    throw new AppError('Cannot reset Super Admin password through this action', 403);
  }

  assertCanManageUser(req.user, user);

  const { password, confirmPassword } = req.body;
  assertPasswordsMatch(password, confirmPassword);
  validatePasswordStrength(password);

  user.password = password;
  user.mustSetPasswordOnFirstLogin = false;
  user.mustChangePassword = true;
  user.passwordSetAt = new Date();
  await user.save();
  await revokeAllUserAuth(user._id);

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.USER_UPDATE,
    entityType: ENTITY_TYPES.USER,
    entityId: user._id,
    metadata: { action: 'admin_password_reset', requireChangeOnLogin: true },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, sanitizeUser(user), 'Password reset. User must update password on next login.');
});

export const unlockUserAccount = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('User not found', 404);

  if (req.user.role === ROLES.ADMIN) {
    assertCanManageUser(req.user, user);
  } else if (req.user.role !== ROLES.SUPER_ADMIN) {
    throw new AppError('Access denied', 403);
  }

  user.isLocked = false;
  user.lockedAt = undefined;
  user.lockedReason = undefined;
  await user.save();
  await resetLoginAttempts(user.email);

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.ACCOUNT_UNLOCK,
    entityType: ENTITY_TYPES.USER,
    entityId: user._id,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, sanitizeUser(user), 'Account unlocked');
});

export const createDepartment = asyncHandler(async (req, res) => {
  const { name, code, description } = req.body;

  const existing = await Department.findOne({ $or: [{ name }, { code: code.toUpperCase() }] });
  if (existing) throw new AppError('Department already exists', 409);

  const department = await Department.create({
    name,
    code: code.toUpperCase(),
    description,
    createdBy: req.user._id,
  });

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.CREATE,
    entityType: ENTITY_TYPES.DEPARTMENT,
    entityId: department._id,
    updatedValues: { name, code },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, department, 'Department created', 201);
});

export const getDepartments = asyncHandler(async (req, res) => {
  const filter = { deletedAt: null };
  if (req.query.activeOnly === 'true') filter.isActive = true;
  if (req.query.includeDeleted === 'true' && req.user.role === ROLES.SUPER_ADMIN) {
    delete filter.deletedAt;
  }

  const departments = await Department.find(filter)
    .populate('head', 'name email')
    .sort({ name: 1 })
    .lean();

  const deptIds = departments.map((d) => d._id);
  const [userCounts, inquiryCounts] = await Promise.all([
    User.aggregate([
      { $match: { department: { $in: deptIds }, deletedAt: null, isActive: true } },
      { $group: { _id: '$department', count: { $sum: 1 } } },
    ]),
    Inquiry.aggregate([
      { $match: { department: { $in: deptIds }, isDeleted: false } },
      { $group: { _id: '$department', count: { $sum: 1 } } },
    ]),
  ]);

  const userMap = Object.fromEntries(userCounts.map((u) => [u._id.toString(), u.count]));
  const inquiryMap = Object.fromEntries(inquiryCounts.map((i) => [i._id.toString(), i.count]));

  const enriched = departments.map((d) => ({
    ...d,
    totalUsers: userMap[d._id.toString()] || 0,
    totalInquiries: inquiryMap[d._id.toString()] || 0,
  }));

  successResponse(res, enriched);
});

export const getDepartmentById = asyncHandler(async (req, res) => {
  const department = await Department.findById(req.params.id).populate('head', 'name email');
  if (!department || department.deletedAt) throw new AppError('Department not found', 404);

  const [totalUsers, totalInquiries] = await Promise.all([
    User.countDocuments({ department: department._id, deletedAt: null, isActive: true }),
    Inquiry.countDocuments({ department: department._id, isDeleted: false }),
  ]);

  successResponse(res, { ...department.toObject(), totalUsers, totalInquiries });
});

export const deactivateDepartment = asyncHandler(async (req, res) => {
  const department = await Department.findById(req.params.id);
  if (!department || department.deletedAt) throw new AppError('Department not found', 404);

  department.isActive = false;
  await department.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.UPDATE,
    entityType: ENTITY_TYPES.DEPARTMENT,
    entityId: department._id,
    updatedValues: { isActive: false },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, department, 'Department deactivated');
});

export const reactivateDepartment = asyncHandler(async (req, res) => {
  const department = await Department.findById(req.params.id);
  if (!department || department.deletedAt) throw new AppError('Department not found', 404);

  department.isActive = true;
  await department.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.UPDATE,
    entityType: ENTITY_TYPES.DEPARTMENT,
    entityId: department._id,
    updatedValues: { isActive: true },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, department, 'Department reactivated');
});

export const deleteDepartment = asyncHandler(async (req, res) => {
  const department = await Department.findById(req.params.id);
  if (!department || department.deletedAt) throw new AppError('Department not found', 404);

  const [activeUsers, activeInquiries] = await Promise.all([
    User.countDocuments({ department: department._id, deletedAt: null, isActive: true }),
    Inquiry.countDocuments({ department: department._id, isDeleted: false }),
  ]);

  if (activeUsers > 0 || activeInquiries > 0) {
    department.isActive = false;
    await department.save();
    throw new AppError(
      `Cannot delete department with ${activeUsers} active user(s) and ${activeInquiries} active inquiry(ies). Department has been deactivated instead.`,
      409,
      'DEPT_HAS_DEPENDENCIES'
    );
  }

  department.isActive = false;
  department.deletedAt = new Date();
  await department.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.DELETE,
    entityType: ENTITY_TYPES.DEPARTMENT,
    entityId: department._id,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, null, 'Department deleted');
});

export const updateDepartment = asyncHandler(async (req, res) => {
  const department = await Department.findById(req.params.id);
  if (!department || department.deletedAt) throw new AppError('Department not found', 404);

  const previousValues = { name: department.name, isActive: department.isActive };
  const { name, description, isActive, head } = req.body;
  if (name !== undefined) department.name = name;
  if (description !== undefined) department.description = description;
  if (isActive !== undefined) department.isActive = isActive;
  if (head !== undefined) department.head = head;
  await department.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.UPDATE,
    entityType: ENTITY_TYPES.DEPARTMENT,
    entityId: department._id,
    previousValues,
    updatedValues: req.body,
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  successResponse(res, department, 'Department updated');
});

export const getLockedAccounts = asyncHandler(async (req, res) => {
  const filter = { isLocked: true, deletedAt: null };
  if (req.user.role === ROLES.SUPER_ADMIN) {
    filter.createdBy = req.user._id;
  } else if (req.user.role === ROLES.ADMIN) {
    filter.createdBy = req.user._id;
    filter.department = req.user.department._id || req.user.department;
  }

  const users = await User.find(filter)
    .populate('department', 'name code')
    .select('-password');

  successResponse(res, users.map(sanitizeUser));
});