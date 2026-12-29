import { Router } from 'express';
import { getExportConfig, previewExport, executeExport } from '../controllers/exportController.js';
import { authenticate, employeeScope } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { exportPreviewSchema, exportExecuteSchema } from '../validators/schemas.js';

const router = Router();

router.use(authenticate, employeeScope);

router.get('/config', getExportConfig);
router.get('/inquiries/preview', validate(exportPreviewSchema), previewExport);
router.post('/inquiries', validate(exportExecuteSchema), executeExport);

export default router;
