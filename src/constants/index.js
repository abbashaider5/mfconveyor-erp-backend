export const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  EMPLOYEE: 'employee',
};

export const INQUIRY_PRIORITIES = {
  RED: 'red',
  YELLOW: 'yellow',
  GREEN: 'green',
};

export const INQUIRY_STATUSES = {
  NEW: 'new',
  CONTACTED: 'contacted',
  FOLLOW_UP_PENDING: 'follow_up_pending',
  IN_PROGRESS: 'in_progress',
  CLOSED_WON: 'closed_won',
  CLOSED_LOST: 'closed_lost',
};

export const INQUIRY_SOURCES = {
  WEBSITE: 'website',
  MANUAL: 'manual',
  EXCEL: 'excel',
  API: 'api',
  PHONE: 'phone',
  EMAIL: 'email',
  REFERRAL: 'referral',
  GOOGLE_SHEET: 'google_sheet',
};

export const FOLLOW_UP_STATUSES = {
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  OVERDUE: 'overdue',
  CANCELLED: 'cancelled',
};

export const TRANSFER_STATUSES = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
};

export const PROJECT_STATUSES = {
  ACTIVE: 'active',
  CANCELLED: 'cancelled',
  COMPLETED: 'completed',
};

export const ACTIVITY_ACTIONS = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  ASSIGN: 'assign',
  REASSIGN: 'reassign',
  TRANSFER: 'transfer',
  STATUS_CHANGE: 'status_change',
  PRIORITY_CHANGE: 'priority_change',
  REMARK_ADD: 'remark_add',
  FOLLOW_UP_CREATE: 'follow_up_create',
  FOLLOW_UP_COMPLETE: 'follow_up_complete',
  DEAL_CLOSE: 'deal_close',
  DEAL_CANCEL: 'deal_cancel',
  PROJECT_CREATE: 'project_create',
  PROJECT_ASSIGN: 'project_assign',
  PROJECT_FILE_UPLOAD: 'project_file_upload',
  PROJECT_FILE_DELETE: 'project_file_delete',
  CALL_INITIATED: 'call_initiated',
  EMAIL_INITIATED: 'email_initiated',
  LOGIN: 'login',
  LOGOUT: 'logout',
  LOGIN_FAILED: 'login_failed',
  ACCOUNT_LOCK: 'account_lock',
  ACCOUNT_UNLOCK: 'account_unlock',
  OTP_SENT: 'otp_sent',
  OTP_VERIFY: 'otp_verify',
  USER_CREATE: 'user_create',
  USER_UPDATE: 'user_update',
  USER_DEACTIVATE: 'user_deactivate',
  IMPORT: 'import',
  EXPORT: 'export',
};

export const ENTITY_TYPES = {
  USER: 'user',
  DEPARTMENT: 'department',
  INQUIRY: 'inquiry',
  FOLLOW_UP: 'follow_up',
  REMARK: 'remark',
  DEAL_CLOSURE: 'deal_closure',
  PROJECT: 'project',
  IMPORT: 'import',
  SYSTEM: 'system',
};

export const NOTIFICATION_TYPES = {
  INQUIRY_ASSIGNED: 'inquiry_assigned',
  FOLLOW_UP_REMINDER: 'follow_up_reminder',
  FOLLOW_UP_OVERDUE: 'follow_up_overdue',
  ACCOUNT_LOCKED: 'account_locked',
  TRANSFER_REQUEST: 'transfer_request',
  TRANSFER_APPROVED: 'transfer_approved',
  LOGIN_ALERT: 'login_alert',
};

export const PRIORITY_ORDER = {
  red: 1,
  yellow: 2,
  green: 3,
};
