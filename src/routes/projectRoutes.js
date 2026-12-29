import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import {
  getProjects,
  lookupProject,
  getProjectById,
  getDesigners,
  assignDesigner,
  uploadDesignFiles,
  downloadDesignFile,
  deleteDesignFile,
} from '../controllers/projectController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  paginationSchema,
  projectLookupSchema,
  assignDesignerSchema,
} from '../validators/schemas.js';
import { Project } from '../models/index.js';
import { ensureUploadDirs, getUploadRoot } from '../utils/uploadPaths.js';

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.dwg', '.dxf', '.step', '.stp', '.iges', '.igs', '.stl',
  '.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff',
  '.zip', '.rar', '.7z',
  '.xls', '.xlsx', '.csv', '.doc', '.docx', '.ppt', '.pptx', '.txt',
  '.ai', '.psd',
]);

const storage = multer.diskStorage({
  destination: async (req, _file, cb) => {
    try {
      const project = await Project.findById(req.params.id).select('projectId');
      if (!project) return cb(new Error('Project not found'));
      ensureUploadDirs();
      const dir = path.join(getUploadRoot(), 'projects', project.projectId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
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
  limits: { fileSize: 50 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('This file type is not allowed'));
    } else {
      cb(null, true);
    }
  },
});

const router = Router();

router.use(authenticate);

router.get('/', validate(paginationSchema), getProjects);
router.get('/lookup', validate(projectLookupSchema), lookupProject);
router.get('/designers', getDesigners);
router.get('/:id', getProjectById);
router.post('/:id/assign', validate(assignDesignerSchema), assignDesigner);
router.post('/:id/files', upload.array('files', 10), uploadDesignFiles);
router.get('/:id/files/:fileId', downloadDesignFile);
router.delete('/:id/files/:fileId', deleteDesignFile);

export default router;
