import fs from 'fs';
import mongoose from 'mongoose';
import { GridFSBucket, ObjectId } from 'mongodb';

const BUCKET_NAME = 'designFiles';

const getBucket = () => {
  if (!mongoose.connection.db) {
    throw new Error('Database is not connected');
  }
  return new GridFSBucket(mongoose.connection.db, { bucketName: BUCKET_NAME });
};

export const storeDesignFile = async ({ filePath, filename, contentType, metadata = {} }) => {
  const bucket = getBucket();
  const uploadStream = bucket.openUploadStream(filename, {
    contentType,
    metadata,
  });

  await new Promise((resolve, reject) => {
    fs.createReadStream(filePath)
      .pipe(uploadStream)
      .on('error', reject)
      .on('finish', resolve);
  });

  return uploadStream.id.toString();
};

export const openDesignFileDownload = (fileId) => {
  if (!ObjectId.isValid(fileId)) return null;
  return getBucket().openDownloadStream(new ObjectId(fileId));
};

export const deleteDesignFileBlob = async (fileId) => {
  if (!fileId || !ObjectId.isValid(fileId)) return;
  try {
    await getBucket().delete(new ObjectId(fileId));
  } catch {
    /* ignore missing blob */
  }
};
