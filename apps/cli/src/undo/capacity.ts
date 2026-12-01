import { randomUUID } from 'node:crypto';
import { renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import {
  assertStateDirectory,
  readStateFile,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { UNDO_INDEX_LIMIT } from './index-codec.js';
import { withUndoRootClaim, type UndoOwnership } from './owner.js';

const CAPACITY = '.capacity.json';
const CapacitySchema = z
  .object({
    version: z.literal(1),
    sessions: z.record(z.string().uuid(), z.number().int().safe().nonnegative()),
  })
  .strict();

export function readUndoCharges(root: InstructionStateDirectory): Record<string, number> {
  return (
    withStateFile(root, CAPACITY, 'read', (file) => {
      const bytes = readStateFile(file, UNDO_INDEX_LIMIT).bytes;
      return CapacitySchema.parse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      ).sessions;
    }) ?? {}
  );
}

/** The caller holds the root claim. Reserve in the kernel before allowing image bytes to be written. */
export function publishUndoCharges(
  root: InstructionStateDirectory,
  sessions: Record<string, number>,
): boolean {
  const temp = `.capacity.${randomUUID()}.tmp`;
  const bytes = Buffer.from(JSON.stringify({ version: 1, sessions }), 'utf8');
  if (bytes.length > UNDO_INDEX_LIMIT) return false;
  withStateFile(root, temp, 'new', (file) => {
    let offset = 0;
    while (offset < bytes.length) {
      const count = writeSync(file.fd, bytes, offset, bytes.length - offset);
      if (count === 0) throw new Error('The undo capacity reservation could not be written.');
      offset += count;
    }
  });
  assertStateDirectory(root);
  renameSync(join(root.path, temp), join(root.path, CAPACITY));
  return true;
}

/** Charge before writing an image, and return capacity only after its image is removed. */
export function changeUndoCharge(
  owner: UndoOwnership,
  session: string,
  delta: number,
  limit: number,
): boolean {
  if (delta === 0) return true;
  return withUndoRootClaim(owner.root, () => {
    owner.assert();
    const sessions = readUndoCharges(owner.root);
    const next = (sessions[session] ?? 0) + delta;
    const total = Object.values(sessions).reduce((sum, bytes) => sum + bytes, 0) + delta;
    if (!Number.isSafeInteger(total) || next < 0 || (delta > 0 && total > limit)) return false;
    if (next === 0) delete sessions[session];
    else sessions[session] = next;
    return publishUndoCharges(owner.root, sessions);
  });
}
