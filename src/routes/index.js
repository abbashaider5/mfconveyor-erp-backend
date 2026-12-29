import { Router } from 'express';
import authRoutes from './authRoutes.js';
import userRoutes from './userRoutes.js';
import inquiryRoutes from './inquiryRoutes.js';
import followUpRoutes from './followUpRoutes.js';
import dashboardRoutes from './dashboardRoutes.js';
import reportRoutes from './reportRoutes.js';
import settingsRoutes from './settingsRoutes.js';
import exportRoutes from './exportRoutes.js';
import googleSheetsRoutes from './googleSheetsRoutes.js';
import projectRoutes from './projectRoutes.js';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({ success: true });
});

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/inquiries', inquiryRoutes);
router.use('/follow-ups', followUpRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/reports', reportRoutes);
router.use('/settings', settingsRoutes);
router.use('/exports', exportRoutes);
router.use('/google-sheets', googleSheetsRoutes);
router.use('/projects', projectRoutes);

export default router;
