import { randomUUID } from 'node:crypto';
import { renameSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateDirectory,
  readStateFile,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import {
  withOwnedStateClaim,
  withOwnedAsyncClaim,
  OwnedStateBusyError,
} from '../instructions/owned-state-claim.js';
import { releaseVersion, UpdateError } from './release.js';

const schema = z
  .object({
    mode: z.enum(['manual', 'notify', 'automatic']),
    latest: releaseVersion.optional(),
    skipped: releaseVersion.optional(),
    checkedAt: z.number().int().nonnegative().safe().optional(),
    attemptedAt: z.number().int().nonnegative().safe().optional(),
  })
  .strict();
export type Preferences = z.infer<typeof schema>;
const fileName = 'cli-updates.json';

function guarded<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError('preferences');
  }
}
function load(folder?: InstructionStateDirectory): Preferences {
  if (!folder) return { mode: 'manual' };
  return (
    withStateFile(folder, fileName, 'read', (file) => {
      const text = Buffer.from(readStateFile(file, 4096).bytes).toString('utf8');
      return schema.parse(JSON.parse(text));
    }) ?? { mode: 'manual' }
  );
}

export function readPreferences(home = homedir()) {
  return guarded(() => load(instructionStateDirectory(home, false)));
}

/** A short cross-process claim protects read/modify/write. Neither a project
 * config nor --config can authorize a background request. */
export function editPreferences(change: (old: Preferences) => Preferences, home = homedir()) {
  return guarded(() => {
    const folder = instructionStateDirectory(home, true);
    if (!folder) throw new UpdateError('preferences');
    return withOwnedStateClaim(folder, 'cli-updates.lock', () => {
      const before = load(folder);
      const next = change(before);
      if (next === before) return before;
      const record = schema.parse(next);
      const temp = 'cli-updates-' + randomUUID() + '.tmp';
      const saved = withStateFile(folder, temp, 'new', (file) =>
        appendStateFile(file, file.stat, [Buffer.from(JSON.stringify(record) + '\n')]),
      );
      if (!saved) throw new UpdateError('preferences');
      const path = join(folder.path, temp);
      try {
        assertStateDirectory(folder);
        if (!sameStateFileSnapshot(saved, assertStateFilePath(folder, path, saved)))
          throw new UpdateError('preferences');
        renameSync(path, join(folder.path, fileName));
      } catch (error) {
        unlinkSync(path);
        throw error;
      }
      syncStateDirectory(folder);
      return record;
    });
  });
}

// SQLite releases the OS lock even if an installing process dies. This
// coordinator is separate from history and from the short preferences claim.
export async function withInstallClaim<T>(run: () => Promise<T>, home = homedir()) {
  const folder = guarded(() => instructionStateDirectory(home, true));
  if (!folder) throw new UpdateError('preferences');
  try {
    return await withOwnedAsyncClaim(folder, 'cli-install.lock', run);
  } catch (error) {
    if (error instanceof OwnedStateBusyError) throw new UpdateError('busy');
    throw error;
  }
}
