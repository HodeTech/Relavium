import { createHash } from 'node:crypto';

export const UNDO_FILE_LIMIT = 8 * 1024 * 1024;
export const UNDO_DIRECTORY_LIMIT = 32;

export function undoDigest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
