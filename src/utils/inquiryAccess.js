import { AppError } from './apiResponse.js';
import { ROLES } from '../constants/index.js';

export const buildInquiryScopeFilter = (user) => {
  if (!user) return { _id: null };

  if (user.role === ROLES.SUPER_ADMIN) {
    return {};
  }

  if (user.role === ROLES.ADMIN) {
    const deptId = user.department?._id || user.department;
    if (!deptId) return { _id: null };
    return { department: deptId };
  }

  if (user.role === ROLES.EMPLOYEE) {
    return {
      $or: [
        { createdBy: user._id },
        { assignedTo: user._id },
      ],
    };
  }

  return { _id: null };
};

export const canAccessInquiry = (user, inquiry) => {
  if (!user || !inquiry || inquiry.isDeleted) return false;

  if (user.role === ROLES.SUPER_ADMIN) return true;

  if (user.role === ROLES.ADMIN) {
    const adminDept = user.department?._id?.toString() || user.department?.toString();
    const inquiryDept = inquiry.department?._id?.toString() || inquiry.department?.toString();
    return adminDept === inquiryDept;
  }

  if (user.role === ROLES.EMPLOYEE) {
    const userId = user._id.toString();
    const createdBy = inquiry.createdBy?._id?.toString() || inquiry.createdBy?.toString();
    const assignedTo = inquiry.assignedTo?._id?.toString() || inquiry.assignedTo?.toString();
    return createdBy === userId || assignedTo === userId;
  }

  return false;
};

export const assertCanAccessInquiry = (user, inquiry) => {
  if (!inquiry || inquiry.isDeleted) {
    throw new AppError('Inquiry not found', 404);
  }
  if (!canAccessInquiry(user, inquiry)) {
    throw new AppError('Access denied', 403, 'FORBIDDEN');
  }
};

export const mergeInquiryScope = (user, baseFilter = {}) => {
  const scope = buildInquiryScopeFilter(user);
  if (scope._id === null) {
    return { ...baseFilter, _id: null };
  }
  if (!Object.keys(scope).length) {
    return { ...baseFilter };
  }
  if (baseFilter.$or || scope.$or) {
    return { ...baseFilter, ...scope };
  }
  return { ...baseFilter, ...scope };
};

export const getAccessibleInquiryIds = async (user, Inquiry) => {
  const filter = mergeInquiryScope(user, { isDeleted: false });
  const rows = await Inquiry.find(filter).select('_id').lean();
  return rows.map((r) => r._id);
};

export const assertAdminDepartment = (user, inquiry) => {
  if (user.role !== ROLES.ADMIN) return;
  const adminDept = user.department?._id?.toString() || user.department?.toString();
  const inquiryDept = inquiry.department?._id?.toString() || inquiry.department?.toString();
  if (adminDept !== inquiryDept) {
    throw new AppError('Access denied', 403, 'FORBIDDEN');
  }
};

export const loadInquiryOrFail = async (id, Inquiry) => {
  const inquiry = await Inquiry.findById(id);
  if (!inquiry || inquiry.isDeleted) {
    throw new AppError('Inquiry not found', 404);
  }
  return inquiry;
};

export const assertInquiryAccess = async (user, id, Inquiry) => {
  const inquiry = await loadInquiryOrFail(id, Inquiry);
  assertCanAccessInquiry(user, inquiry);
  return inquiry;
};
