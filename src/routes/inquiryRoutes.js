import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import {
  createInquiry,
  getInquiries,
  getInquiryById,
  updateInquiry,
  assignInquiry,
  requestTransfer,
  importInquiries,
  getImportTemplate,
  getImportHistory,
  createWebsiteInquiry,
  getFollowUpDashboard,
  trackCommunication,
  scheduleInquiryFollowUp,
} from '../controllers/inquiryController.js';
import {
  addCreatorRemark,
  updateCreatorRemark,
  addAdminRemark,
} from '../controllers/remarkController.js';
import { authenticate, authorize, employeeScope } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  createInquirySchema,
  updateInquirySchema,
  assignInquirySchema,
  transferInquirySchema,
  createRemarkSchema,
  paginationSchema,
  websiteInquirySchema,
  scheduleInquiryFollowUpSchema,
} from '../validators/schemas.js';
import { ROLES } from '../constants/index.js';
import { websiteInquiryRateLimiter } from '../middleware/rateLimiter.js';
import { websiteInquiryGuard } from '../middleware/websiteInquiryGuard.js';
import { communicationSchema } from '../validators/schemas.js';
import { ensureUploadDirs, getUploadRoot } from '../utils/uploadPaths.js';

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      ensureUploadDirs();
      cb(null, getUploadRoot());
    } catch (error) {
      cb(error);
    }
  },
  filename: (_req, file, cb) => {
    cb(null, `${uuidv4()}${path.extname(file.originalname)}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.xls', '.xlsx'];
    if (allowed.includes(path.extname(file.originalname).toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel files allowed'));
    }
  },
});

const router = Router();

router.post('/website', websiteInquiryRateLimiter, websiteInquiryGuard, validate(websiteInquirySchema), createWebsiteInquiry);

router.use(authenticate, employeeScope);

router.get('/follow-ups/dashboard', getFollowUpDashboard);
router.get('/import/template', getImportTemplate);
router.get('/import/history', getImportHistory);
router.post('/import', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), upload.single('file'), importInquiries);

router.route('/')
  .get(validate(paginationSchema), getInquiries)
  .post(validate(createInquirySchema), createInquiry);

router.route('/:id')
  .get(getInquiryById)
  .patch(validate(updateInquirySchema), updateInquiry);

router.post('/:id/assign', validate(assignInquirySchema), assignInquiry);
router.post('/:id/communication', validate(communicationSchema), trackCommunication);
router.post('/:id/next-follow-up', validate(scheduleInquiryFollowUpSchema), scheduleInquiryFollowUp);
router.post('/:id/transfer', validate(transferInquirySchema), requestTransfer);
router.post('/:id/creator-remarks', validate(createRemarkSchema), addCreatorRemark);
router.patch('/:id/creator-remarks/:remarkId', validate(createRemarkSchema), updateCreatorRemark);
router.post('/:id/admin-remarks', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), validate(createRemarkSchema), addAdminRemark);

export default router;
