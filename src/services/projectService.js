import { Inquiry, Project } from '../models/index.js';
import { INQUIRY_STATUSES, PROJECT_STATUSES, ACTIVITY_ACTIONS, ENTITY_TYPES } from '../constants/index.js';
import { generateProjectId } from '../utils/helpers.js';
import { logActivity } from './auditService.js';
import { invalidateInquiryCache } from './redisService.js';

const snapshotFromInquiry = (inquiry) => ({
  inquiry: inquiry._id,
  inquiryRef: inquiry.inquiryId,
  customerName: inquiry.customerName,
  email: inquiry.email,
  phone: inquiry.phone,
  companyName: inquiry.companyName,
  address: inquiry.address,
  department: inquiry.department?._id || inquiry.department,
  dealAmount: inquiry.dealClosure?.amount,
  closureDate: inquiry.dealClosure?.closureDate,
  closedBy: inquiry.dealClosure?.closedBy?._id || inquiry.dealClosure?.closedBy,
  dealNotes: inquiry.dealClosure?.notes,
});

export const ensureProjectForInquiry = async (inquiry, actor = null, req = null) => {
  if (!inquiry || inquiry.status !== INQUIRY_STATUSES.CLOSED_WON) return null;

  let project = await Project.findOne({ inquiry: inquiry._id });
  const snapshot = snapshotFromInquiry(inquiry);

  if (project) {
    Object.assign(project, snapshot);
    if (project.status === PROJECT_STATUSES.CANCELLED) {
      project.status = PROJECT_STATUSES.ACTIVE;
      project.cancelledAt = undefined;
      project.cancelledBy = undefined;
    }
    await project.save();
  } else {
    const projectId = await generateProjectId(Project);
    project = await Project.create({
      ...snapshot,
      projectId,
      status: PROJECT_STATUSES.ACTIVE,
    });

    if (actor) {
      await logActivity({
        user: actor,
        action: ACTIVITY_ACTIONS.PROJECT_CREATE,
        entityType: ENTITY_TYPES.PROJECT,
        entityId: project._id,
        updatedValues: { projectId, inquiryId: inquiry.inquiryId },
        metadata: { inquiryId: inquiry.inquiryId, projectId },
        ipAddress: req?.clientIp,
        deviceInfo: req?.deviceInfo,
      });
    }
  }

  if (inquiry.projectId !== project.projectId || String(inquiry.project || '') !== String(project._id)) {
    inquiry.projectId = project.projectId;
    inquiry.project = project._id;
    await Inquiry.updateOne(
      { _id: inquiry._id },
      { $set: { projectId: project.projectId, project: project._id } }
    );
    await invalidateInquiryCache(inquiry._id.toString());
  }

  return project;
};

export const cancelProjectForInquiry = async (inquiry, actor = null) => {
  if (!inquiry) return null;

  const project = await Project.findOne({ inquiry: inquiry._id });
  if (!project) {
    if (inquiry.projectId || inquiry.project) {
      inquiry.projectId = undefined;
      inquiry.project = undefined;
      await Inquiry.updateOne({ _id: inquiry._id }, { $unset: { projectId: 1, project: 1 } });
      await invalidateInquiryCache(inquiry._id.toString());
    }
    return null;
  }

  project.status = PROJECT_STATUSES.CANCELLED;
  project.cancelledAt = new Date();
  if (actor?._id) project.cancelledBy = actor._id;
  await project.save();

  inquiry.projectId = undefined;
  inquiry.project = undefined;
  await Inquiry.updateOne({ _id: inquiry._id }, { $unset: { projectId: 1, project: 1 } });
  await invalidateInquiryCache(inquiry._id.toString());

  return project;
};

export const backfillClosedWonProjects = async () => {
  const inquiries = await Inquiry.find({
    isDeleted: false,
    status: INQUIRY_STATUSES.CLOSED_WON,
  });

  for (const inquiry of inquiries) {
    await ensureProjectForInquiry(inquiry);
  }
};
