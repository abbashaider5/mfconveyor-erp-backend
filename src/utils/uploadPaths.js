import fs from 'fs';
import os from 'os';
import path from 'path';

export const isServerlessRuntime = () => Boolean(process.env.VERCEL);

export const getUploadRoot = () =>
  isServerlessRuntime() ? path.join(os.tmpdir(), 'mfconveyor-uploads') : path.resolve('uploads');

export const ensureUploadDirs = () => {
  const root = getUploadRoot();
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
  return root;
};
