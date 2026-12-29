import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const uploadDirectory = process.env.UPLOADS_DIR?.trim()
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(serverDirectory, 'uploads');

export function storedFileUrl(file, kind) {
  return `/uploads/${kind}/${path.basename(file.path)}`;
}

export async function removeStoredFile(filePathOrUrl) {
  const candidate = filePathOrUrl.startsWith('/uploads/')
    ? path.resolve(uploadDirectory, filePathOrUrl.slice('/uploads/'.length))
    : path.resolve(filePathOrUrl);
  const root = path.resolve(uploadDirectory) + path.sep;
  if (!candidate.startsWith(root)) throw new Error('Refusing to remove a file outside the upload directory');
  try {
    await fs.unlink(candidate);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
