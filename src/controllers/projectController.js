import path from 'path';
import fs from 'fs/promises';
import { getUploadRoot } from '../utils/uploadPaths.js';
import {
  storeDesignFile,
  openDesignFileDownload,
  deleteDesignFileBlob,
} from '../services/fileStorage.js';
import { AppError, asyncHandler, successResponse, paginatedResponse } from '../utils/apiResponse.js';
import { buildPagination, parseSort } from '../utils/helpers.js';
import { clampLimit, clampPage, escapeRegex, isSafeObjectId, sanitizeFilename, sanitizeSearch } from '../utils/security.js';
import { Inquiry, Project, User } from '../models/index.js';
import { ROLES, PROJECT_STATUSES, ACTIVITY_ACTIONS, ENTITY_TYPES } from '../constants/index.js';
import { logActivity } from '../services/auditService.js';
import {
  buildProjectScopeFilter,
  canManageProject,
  assertProjectAccess,
} from '../utils/projectAccess.js';
import { canAccessInquiry, getAccessibleInquiryIds } from '../utils/inquiryAccess.js';

const getProjectUploadRoot = () => path.resolve(getUploadRoot(), 'projects');

const populateProject = (query) =>
  query
    .populate('department', 'name code')
    .populate('assignedDesigner', 'name email phone role')
    .populate('assignedBy', 'name email')
    .populate('closedBy', 'name email')
    .populate('designFiles.uploadedBy', 'name email')
    .populate('inquiry', 'inquiryId status assignedTo createdBy');

const mergeScope = (scope, extra = {}) => {
  if (scope._id === null) return { _id: null };

  const clauses = [];
  if (scope.$or) clauses.push({ $or: scope.$or });
  else Object.assign(extra, scope);

  const searchOr = extra.$or;
  if (searchOr) {
    clauses.push({ $or: searchOr });
    delete extra.$or;
  }

  const filter = { ...extra };
  if (clauses.length) filter.$and = clauses;
  return filter;
};

const getScopeForUser = async (user) => {
  if (user.role === ROLES.EMPLOYEE) {
    const inquiryIds = await getAccessibleInquiryIds(user, Inquiry);
    return buildProjectScopeFilter(user, inquiryIds);
  }
  return buildProjectScopeFilter(user);
};

const loadProjectOrFail = async (id) => {
  const project = await Project.findById(id);
  if (!project) throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  return project;
};

const loadInquiryForProject = async (project) => {
  if (!project?.inquiry) return null;
  return Inquiry.findById(project.inquiry);
};

const assertAccess = async (user, project) => {
  const inquiry = await loadInquiryForProject(project);
  assertProjectAccess(user, project, inquiry);
  return inquiry;
};

export const getProjects = asyncHandler(async (req, res) => {
  const { search, status, assignedDesigner, sortBy, sortOrder } = req.query;
  const page = clampPage(req.query.page);
  const limit = clampLimit(req.query.limit, 20, 100);
  const extra = {};

  if (status && Object.values(PROJECT_STATUSES).includes(status)) extra.status = status;
  else extra.status = { $ne: PROJECT_STATUSES.CANCELLED };

  if (assignedDesigner && isSafeObjectId(assignedDesigner)) extra.assignedDesigner = assignedDesigner;

  if (search) {
    const term = escapeRegex(sanitizeSearch(search));
    extra.$or = [
      { projectId: { $regex: term, $options: 'i' } },
      { inquiryRef: { $regex: term, $options: 'i' } },
      { customerName: { $regex: term, $options: 'i' } },
      { phone: { $regex: term, $options: 'i' } },
      { companyName: { $regex: term, $options: 'i' } },
      { email: { $regex: term, $options: 'i' } },
    ];
  }

  const filter = mergeScope(await getScopeForUser(req.user), extra);
  const skip = (page - 1) * limit;

  const [projects, total] = await Promise.all([
    populateProject(
      Project.find(filter)
        .sort(parseSort(sortBy || 'createdAt', sortOrder || 'desc'))
        .skip(skip)
        .limit(limit)
    ),
    Project.countDocuments(filter),
  ]);

  paginatedResponse(res, await projects, buildPagination(page, limit, total));
});

export const lookupProject = asyncHandler(async (req, res) => {
  const projectId = sanitizeSearch(req.query.projectId, 40);
  if (!projectId) throw new AppError('Project ID is required', 400, 'PROJECT_ID_REQUIRED');

  const project = await populateProject(
    Project.findOne({ projectId: { $regex: `^${escapeRegex(projectId)}$`, $options: 'i' } })
  );

  if (!project) throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');

  await assertAccess(req.user, project);
  successResponse(res, project);
});

export const getProjectById = asyncHandler(async (req, res) => {
  const project = await populateProject(Project.findById(req.params.id));
  if (!project) throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  await assertAccess(req.user, project);
  successResponse(res, project);
});

export const getDesigners = asyncHandler(async (req, res) => {
  if (![ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(req.user.role)) {
    throw new AppError('Access denied', 403, 'FORBIDDEN');
  }

  const filter = {
    isActive: true,
    deletedAt: null,
    role: { $in: [ROLES.ADMIN, ROLES.EMPLOYEE] },
  };

  if (req.user.role === ROLES.ADMIN) {
    filter.department = req.user.department?._id || req.user.department;
  }

  const users = await User.find(filter)
    .select('name email role department')
    .populate('department', 'name code')
    .sort({ name: 1 });

  successResponse(res, users);
});

export const assignDesigner = asyncHandler(async (req, res) => {
  const project = await loadProjectOrFail(req.params.id);
  await assertAccess(req.user, project);

  if (!canManageProject(req.user, project)) {
    throw new AppError('Only admin can assign a designer', 403, 'FORBIDDEN');
  }

  if (project.status === PROJECT_STATUSES.CANCELLED) {
    throw new AppError('Cannot assign a designer to a cancelled project', 400, 'PROJECT_CANCELLED');
  }

  const designer = await User.findById(req.body.assignedDesigner);
  if (!designer || !designer.isActive || designer.deletedAt) {
    throw new AppError('Designer not found', 404, 'DESIGNER_NOT_FOUND');
  }

  if (req.user.role === ROLES.ADMIN) {
    const adminDept = req.user.department?._id?.toString() || req.user.department?.toString();
    const designerDept = designer.department?._id?.toString() || designer.department?.toString();
    if (adminDept !== designerDept) {
      throw new AppError('Designer must belong to your department', 403, 'FORBIDDEN');
    }
  }

  project.assignedDesigner = designer._id;
  project.assignedBy = req.user._id;
  project.assignedAt = new Date();
  project.assignmentNotes = req.body.notes;
  await project.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.PROJECT_ASSIGN,
    entityType: ENTITY_TYPES.PROJECT,
    entityId: project._id,
    updatedValues: { assignedDesigner: designer._id, designerName: designer.name },
    metadata: { projectId: project.projectId },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  const populated = await populateProject(Project.findById(project._id));
  successResponse(res, await populated, 'Designer assigned');
});

export const uploadDesignFiles = asyncHandler(async (req, res) => {
  const project = await loadProjectOrFail(req.params.id);
  await assertAccess(req.user, project);

  const inquiry = await loadInquiryForProject(project);
  const isDesigner = project.assignedDesigner?.toString() === req.user._id.toString();
  if (!canManageProject(req.user, project) && !isDesigner && !canAccessInquiry(req.user, inquiry)) {
    throw new AppError('You cannot upload files to this project', 403, 'FORBIDDEN');
  }

  if (project.status === PROJECT_STATUSES.CANCELLED) {
    throw new AppError('Cannot upload files to a cancelled project', 400, 'PROJECT_CANCELLED');
  }

  const files = req.files || [];
  if (!files.length) throw new AppError('At least one design file is required', 400, 'FILE_REQUIRED');

  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 500) : undefined;
  for (const file of files) {
    const gridFsId = await storeDesignFile({
      filePath: file.path,
      filename: file.filename,
      contentType: file.mimetype,
      metadata: { projectId: project.projectId },
    });
    project.designFiles.push({
      originalName: sanitizeFilename(file.originalname),
      storedName: file.filename,
      gridFsId,
      mimeType: file.mimetype,
      size: file.size,
      notes,
      uploadedBy: req.user._id,
      uploadedAt: new Date(),
    });
    await fs.unlink(file.path).catch(() => {});
  }

  await project.save();

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.PROJECT_FILE_UPLOAD,
    entityType: ENTITY_TYPES.PROJECT,
    entityId: project._id,
    updatedValues: { files: files.map((file) => file.originalname) },
    metadata: { projectId: project.projectId },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  const populated = await populateProject(Project.findById(project._id));
  successResponse(res, await populated, 'Design files uploaded');
});

export const downloadDesignFile = asyncHandler(async (req, res) => {
  const project = await loadProjectOrFail(req.params.id);
  await assertAccess(req.user, project);

  const file = project.designFiles.id(req.params.fileId);
  if (!file) throw new AppError('File not found', 404, 'FILE_NOT_FOUND');

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');

  if (file.gridFsId) {
    const downloadStream = openDesignFileDownload(file.gridFsId);
    if (!downloadStream) throw new AppError('File not found', 404, 'FILE_NOT_FOUND');
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(file.originalName)}"`);
    if (file.mimeType) res.setHeader('Content-Type', file.mimeType);
    downloadStream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).json({ success: false, message: 'File not found', code: 'FILE_NOT_FOUND' });
      } else {
        res.end();
      }
    });
    downloadStream.pipe(res);
    return;
  }

  const projectDir = path.resolve(getProjectUploadRoot(), project.projectId);
  const filePath = path.resolve(projectDir, file.storedName);
  if (!filePath.startsWith(projectDir + path.sep)) {
    throw new AppError('Invalid file path', 400, 'INVALID_FILE');
  }
  try {
    await fs.access(filePath);
  } catch {
    throw new AppError('File not found on disk', 404, 'FILE_NOT_FOUND');
  }

  res.download(filePath, sanitizeFilename(file.originalName));
});

export const deleteDesignFile = asyncHandler(async (req, res) => {
  const project = await loadProjectOrFail(req.params.id);
  await assertAccess(req.user, project);

  const file = project.designFiles.id(req.params.fileId);
  if (!file) throw new AppError('File not found', 404, 'FILE_NOT_FOUND');

  const isOwner = file.uploadedBy?.toString() === req.user._id.toString();
  if (!canManageProject(req.user, project) && !isOwner) {
    throw new AppError('You cannot delete this file', 403, 'FORBIDDEN');
  }

  const gridFsId = file.gridFsId;
  const projectDir = path.resolve(getProjectUploadRoot(), project.projectId);
  const filePath = path.resolve(projectDir, file.storedName);
  if (!file.gridFsId && !filePath.startsWith(projectDir + path.sep)) {
    throw new AppError('Invalid file path', 400, 'INVALID_FILE');
  }
  file.deleteOne();
  await project.save();

  if (gridFsId) {
    await deleteDesignFileBlob(gridFsId);
  } else {
    try {
      await fs.unlink(filePath);
    } catch {
      /* ignore missing file */
    }
  }

  await logActivity({
    user: req.user,
    action: ACTIVITY_ACTIONS.PROJECT_FILE_DELETE,
    entityType: ENTITY_TYPES.PROJECT,
    entityId: project._id,
    metadata: { projectId: project.projectId, fileName: file.originalName },
    ipAddress: req.clientIp,
    deviceInfo: req.deviceInfo,
  });

  const populated = await populateProject(Project.findById(project._id));
  successResponse(res, await populated, 'Design file deleted');
});
