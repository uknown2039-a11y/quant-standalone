import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const UPLOADS_DIR = path.resolve(STORAGE_ROOT, 'uploads');
export const COVERS_DIR = path.resolve(STORAGE_ROOT, 'covers');
export const TTS_CACHE_DIR = path.resolve(STORAGE_ROOT, 'tts-cache');

export function ensureStorageDirs(): void {
  for (const dir of [STORAGE_ROOT, UPLOADS_DIR, COVERS_DIR, TTS_CACHE_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function resolveSafePath(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativePath);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

export function sanitizeUidFolder(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'user';
}

export function generateSafeFilename(ext: string): string {
  const cleanExt = ext.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${crypto.randomUUID()}.${cleanExt || 'bin'}`;
}

export function safeDeleteFile(baseDir: string, relativePath: string): void {
  try {
    const resolved = resolveSafePath(baseDir, relativePath);
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch (err) {
    console.warn('Could not delete file:', relativePath, err);
  }
}
