import { z } from 'zod';
import { ROLES, INQUIRY_PRIORITIES, INQUIRY_STATUSES, INQUIRY_SOURCES } from '../constants/index.js';

export const sendOtpSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
  }),
});

export const employeeLoginSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(1, 'Password is required'),
  }),
});

export const otpStatusSchema = z.object({
  query: z.object({
    email: z.string().email('Invalid email address'),
  }),
});

export const verifyOtpSchema = z.object({
  body: z.object({
    email: z.string().email(),
    otp: z.string().length(6, 'OTP must be 6 digits'),
  }),
});

export const superAdminLoginSchema = z.object({
  body: z.object({
    username: z.string().min(3),
    password: z.string().min(8),
  }),
});

export const verifyTotpSchema = z.object({
  body: z.object({
    tempToken: z.string(),
    totpCode: z.string().length(6),
  }),
});

export const createUserSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    email: z.string().email(),
    phone: z.string().optional(),
    role: z.enum([ROLES.ADMIN, ROLES.EMPLOYEE]),
    department: z.string().optional(),
    password: z.string().min(8).optional(),
    confirmPassword: z.string().optional(),
    passwordMode: z.enum(['manual', 'first_login', 'hybrid']).optional(),
    forcePasswordOnFirstLogin: z.boolean().optional(),
    forcePasswordChangeOnFirstLogin: z.boolean().optional(),
    isActive: z.boolean().optional(),
  }).superRefine((data, ctx) => {
    if (data.passwordMode === 'manual' || (data.password && !data.passwordMode)) {
      if (!data.password) {
        ctx.addIssue({ code: 'custom', message: 'Password is required', path: ['password'] });
      }
      if (!data.confirmPassword) {
        ctx.addIssue({ code: 'custom', message: 'Confirm password is required', path: ['confirmPassword'] });
      }
      if (data.password && data.confirmPassword && data.password !== data.confirmPassword) {
        ctx.addIssue({ code: 'custom', message: 'Passwords do not match', path: ['confirmPassword'] });
      }
    }
    if (data.passwordMode === 'hybrid') {
      if (!data.password) {
        ctx.addIssue({ code: 'custom', message: 'Temporary password is required', path: ['password'] });
      }
      if (!data.confirmPassword) {
        ctx.addIssue({ code: 'custom', message: 'Confirm password is required', path: ['confirmPassword'] });
      }
    }
  }),
});

export const setupPasswordSchema = z.object({
  body: z.object({
    newPassword: z.string().min(8),
    confirmPassword: z.string().min(8),
  }).refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  }),
});

export const updateUserSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    name: z.string().min(2).max(100).optional(),
    phone: z.string().optional(),
    department: z.string().optional(),
    isActive: z.boolean().optional(),
  }),
});

export const resetUserPasswordSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    password: z.string().min(8),
    confirmPassword: z.string().min(8),
  }).refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  }),
});

export const createDepartmentSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    code: z.string().min(2).max(10),
    description: z.string().optional(),
  }),
});

export const createInquirySchema = z.object({
  body: z.object({
    customerName: z.string().trim().min(2),
    email: z.string().email().optional().or(z.literal('')),
    phone: z.string().trim().min(10),
    companyName: z.string().optional(),
    address: z.object({
      street: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      pincode: z.string().optional(),
      country: z.string().optional(),
    }).optional(),
    source: z.enum(Object.values(INQUIRY_SOURCES)).optional(),
    department: z.string().optional(),
    assignedTo: z.string().optional(),
    priority: z.enum(Object.values(INQUIRY_PRIORITIES)).optional(),
    status: z.enum(Object.values(INQUIRY_STATUSES)).optional(),
    nextFollowUpDate: z.string().datetime().optional().or(z.literal('')),
    creatorRemark: z.string().trim().min(1, 'Creator remark is required'),
    adminRemark: z.string().trim().optional(),
    dealAmount: z.number().min(0).optional(),
    dealNotes: z.string().optional(),
  }),
});

export const updateInquirySchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    customerName: z.string().min(2).optional(),
    email: z.string().email().optional().or(z.literal('')),
    phone: z.string().min(10).optional(),
    companyName: z.string().optional(),
    address: z.object({
      street: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      pincode: z.string().optional(),
      country: z.string().optional(),
    }).optional(),
    priority: z.enum(Object.values(INQUIRY_PRIORITIES)).optional(),
    status: z.enum(Object.values(INQUIRY_STATUSES)).optional(),
    assignedTo: z.string().optional(),
    nextFollowUpDate: z.string().datetime().optional().nullable(),
    dealAmount: z.number().min(0).optional(),
    dealNotes: z.string().optional(),
    adminRemark: z.string().trim().optional(),
  }),
});

export const assignInquirySchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    assignedTo: z.string(),
    notes: z.string().optional(),
    reason: z.string().optional(),
  }),
});

export const transferInquirySchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    toDepartment: z.string(),
    reason: z.string().min(5),
  }),
});

export const createRemarkSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    content: z.string().min(1).max(5000),
    isInternal: z.boolean().optional(),
  }),
});

export const createFollowUpSchema = z.object({
  body: z.object({
    inquiry: z.string(),
    scheduledDate: z.string().datetime(),
    notes: z.string().optional(),
    assignedTo: z.string().optional(),
    creatorRemark: z.string().min(1, 'Creator remark is required'),
  }),
});

export const scheduleInquiryFollowUpSchema = z.object({
  body: z.object({
    scheduledDate: z.string().datetime(),
    notes: z.string().max(2000).optional(),
  }).refine(
    (data) => new Date(data.scheduledDate) > new Date(),
    { message: 'Follow-up date must be in the future', path: ['scheduledDate'] }
  ),
});

export const paginationSchema = z.object({
  query: z.object({
    page: z.string().optional(),
    limit: z.string().optional(),
    search: z.string().max(80).optional(),
    sortBy: z.string().max(40).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    status: z.string().max(40).optional(),
    view: z.enum(['open', 'closed', 'won', 'lost']).optional(),
    followUp: z.enum(['today', 'tomorrow', 'overdue']).optional(),
    priority: z.enum(['red', 'yellow', 'green']).optional(),
    department: z.string().max(24).optional(),
    assignedTo: z.string().max(24).optional(),
    assignedDesigner: z.string().max(24).optional(),
    scope: z.enum(['all', 'assigned', 'created']).optional(),
    dateFrom: z.string().max(40).optional(),
    dateTo: z.string().max(40).optional(),
    action: z.string().max(40).optional(),
    entityType: z.string().max(40).optional(),
    userId: z.string().max(24).optional(),
    userRole: z.string().max(20).optional(),
    inquiryId: z.string().max(40).optional(),
    assignmentChanges: z.enum(['true', 'false']).optional(),
    statusChanges: z.enum(['true', 'false']).optional(),
    role: z.enum(['super_admin', 'admin', 'employee']).optional(),
    isActive: z.enum(['true', 'false']).optional(),
    activeOnly: z.enum(['true', 'false']).optional(),
    includeDeleted: z.enum(['true', 'false']).optional(),
  }),
});

export const projectLookupSchema = z.object({
  query: z.object({
    projectId: z.string().trim().min(2).max(40),
  }),
});

export const assignDesignerSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    assignedDesigner: z.string().min(1),
    notes: z.string().optional(),
  }),
});

export const reportSchema = z.object({
  query: z.object({
    type: z.enum(['inquiry', 'follow_up', 'revenue', 'employee', 'department', 'audit']),
    format: z.enum(['excel', 'csv', 'pdf']).default('excel'),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    department: z.string().optional(),
    employee: z.string().optional(),
  }),
});

export const communicationSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    type: z.enum(['call', 'email']),
  }),
});

export const completeFollowUpSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    notes: z.string().max(2000).optional(),
  }),
});

export const updateDepartmentSchema = z.object({
  params: z.object({ id: z.string() }),
  body: z.object({
    name: z.string().min(2).max(100).optional(),
    description: z.string().max(500).optional(),
    isActive: z.boolean().optional(),
    head: z.string().optional(),
  }),
});

export const websiteInquirySchema = z.object({
  body: z.object({
    customerName: z.string().min(2),
    email: z.string().email().optional(),
    phone: z.string().min(10),
    companyName: z.string().optional(),
    address: z.object({
      street: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      pincode: z.string().optional(),
    }).optional(),
    sourceDetails: z.object({
      externalId: z.string().optional(),
      url: z.string().optional(),
      campaign: z.string().optional(),
    }).optional(),
    departmentCode: z.string().optional(),
  }),
});

export const updateProfileSchema = z.object({
  body: z.object({
    name: z.string().min(2).optional(),
    phone: z.string().optional(),
    avatar: z.string().url().optional().or(z.literal('')),
  }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8),
    password: z.string().optional(),
    totpCode: z.string().optional(),
    emailOtp: z.string().optional(),
  }),
});

export const emailChangeSchema = z.object({
  body: z.object({
    newEmail: z.string().email(),
    password: z.string().optional(),
    totpCode: z.string().optional(),
    emailOtp: z.string().optional(),
  }),
});

export const verifyEmailChangeSchema = z.object({
  body: z.object({
    otp: z.string().length(6),
  }),
});

export const mfaPreferenceSchema = z.object({
  body: z.object({
    mfaPreference: z.enum(['otp', 'totp', 'both']).optional(),
    emailOtpEnabled: z.boolean().optional(),
    password: z.string().optional(),
    totpCode: z.string().optional(),
    emailOtp: z.string().optional(),
  }),
});

export const totpVerifySchema = z.object({
  body: z.object({
    totpCode: z.string().length(6),
  }),
});

export const exportPreviewSchema = z.object({
  query: z.object({
    fields: z.string().optional(),
    preset: z.enum(['emails', 'phones', 'contact', 'full']).optional(),
    format: z.enum(['excel', 'csv', 'pdf']).optional(),
    status: z.enum(['new', 'contacted', 'follow_up_pending', 'in_progress', 'closed_won', 'closed_lost']).optional(),
    view: z.enum(['open', 'closed', 'won', 'lost']).optional(),
    followUp: z.enum(['today', 'tomorrow', 'overdue']).optional(),
    priority: z.enum(['red', 'yellow', 'green']).optional(),
    department: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    search: z.string().max(80).optional(),
  }),
});

export const exportExecuteSchema = z.object({
  body: z.object({
    format: z.enum(['excel', 'csv', 'pdf']).default('csv'),
    preset: z.enum(['emails', 'phones', 'contact', 'full']).optional(),
    fields: z.array(z.string()).optional(),
    password: z.string().optional(),
    totpCode: z.string().optional(),
    emailOtp: z.string().optional(),
    status: z.enum(['new', 'contacted', 'follow_up_pending', 'in_progress', 'closed_won', 'closed_lost']).optional(),
    view: z.enum(['open', 'closed', 'won', 'lost']).optional(),
    followUp: z.enum(['today', 'tomorrow', 'overdue']).optional(),
    priority: z.enum(['red', 'yellow', 'green']).optional(),
    department: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    search: z.string().max(80).optional(),
  }),
});
