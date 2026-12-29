import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { ROLES } from '../constants/index.js';
import {
  getStatus,
  saveCredentials,
  startOAuth,
  oauthCallback,
  disconnect,
  getSpreadsheets,
  previewSheet,
  listConnections,
  createConnection,
  updateConnection,
  deleteConnection,
  syncNow,
  getSyncLogs,
} from '../controllers/googleSheetsController.js';

const router = Router();

router.get('/oauth/callback', oauthCallback);

router.use(authenticate);
router.use(authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN));

router.get('/status', getStatus);
router.patch('/credentials', authorize(ROLES.SUPER_ADMIN), saveCredentials);
router.get('/oauth/url', startOAuth);
router.post('/disconnect', disconnect);
router.get('/spreadsheets', getSpreadsheets);
router.get('/preview', previewSheet);
router.get('/connections', listConnections);
router.post('/connections', createConnection);
router.patch('/connections/:id', updateConnection);
router.delete('/connections/:id', deleteConnection);
router.post('/connections/:id/sync', syncNow);
router.get('/connections/:id/logs', getSyncLogs);

export default router;
