import { AppError } from './apiResponse.js';
import { ROLES } from '../constants/index.js';
import { canAccessInquiry } from './inquiryAccess.js';

const idOf = (value) => value?._id?.toString() || value?.toString();

export const buildProjectScopeFilter = (user, accessibleInquiryIds = []) => {
  if (!user) return { _id: null };

  if (user.role === ROLES.SUPER_ADMIN) {
    return {};
  }

  if (user.role === ROLES.ADMIN) {
    const deptId = user.department?._id || user.department;
    if (!deptId) return { _id: null };
    return {
      $or: [
        { department: deptId },
        { assignedDesigner: user._id },
      ],
    };
  }

  if (user.role === ROLES.EMPLOYEE) {
    return {
      $or: [
        { assignedDesigner: user._id },
        { inquiry: { $in: accessibleInquiryIds } },
      ],
    };
  }

  return { _id: null };
};

export const canAccessProject = (user, project, inquiry = null) => {
  if (!user || !project) return false;

  if (user.role === ROLES.SUPER_ADMIN) return true;

  const userId = user._id.toString();
  if (idOf(project.assignedDesigner) === userId) return true;

  if (user.role === ROLES.ADMIN) {
    const adminDept = idOf(user.department);
    const projectDept = idOf(project.department);
    return Boolean(adminDept && projectDept && adminDept === projectDept);
  }

  if (inquiry && canAccessInquiry(user, inquiry)) return true;

  return false;
};

export const canManageProject = (user, project) => {
  if (!user || !project) return false;
  if (user.role === ROLES.SUPER_ADMIN) return true;
  if (user.role === ROLES.ADMIN) {
    const adminDept = idOf(user.department);
    const projectDept = idOf(project.department);
    return Boolean(adminDept && projectDept && adminDept === projectDept);
  }
  return false;
};

export const canUploadDesign = (user, project) => {
  if (!canAccessProject(user, project)) return false;
  if (canManageProject(user, project)) return true;
  return idOf(project.assignedDesigner) === user._id.toString();
};

export const assertProjectAccess = (user, project, inquiry = null) => {
  if (!project) throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  if (!canAccessProject(user, project, inquiry)) {
    throw new AppError('Access denied', 403, 'FORBIDDEN');
  }
};
