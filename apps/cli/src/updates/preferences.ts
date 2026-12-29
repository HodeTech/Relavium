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
  type StateFile,
} from '../instructions/owned-state.js';
import {
  withOwnedStateClaim,
  withOwnedAsyncClaim,
  OwnedStateBusyError,
} from '../instructions/owned-state-claim.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { nativeFailure, releaseVersion, UpdateError } from './release.js';

export const nativeSummary = z
  .object({
    version: releaseVersion,
    bytes: z
      .number()
      .int()
      .positive()
      .max(128 << 20),
    notes: z
      .string()
      .max(480)
      .transform((notes) =>
        Array.from(sanitizeUntrustedInline(notes).replace(/[\u2028\u2029]/gu, ' '))
          .slice(0, 240)
          .join(''),
      ),
    compatibility: z.enum(['compatible', 'migration', 'launcher']),
  })
  .strict();
export type NativeSummary = z.infer<typeof nativeSummary>;
export const cachedFailure = z.union([
  nativeFailure,
  z.enum(['ownership', 'cancel-unconfirmed', 'network', 'signature', 'installer', 'not-found']),
]);
const schema = z
  .object({
    mode: z.enum(['manual', 'notify', 'automatic']),
    latest: releaseVersion.optional(),
    skipped: releaseVersion.optional(),
    checkedAt: z.number().int().nonnegative().safe().optional(),
    attemptedAt: z.number().int().nonnegative().safe().optional(),
    failure: cachedFailure.optional(),
    failureId: z.string().uuid().optional(),
  })
  .strict();
const nativeSchema = schema.extend({
  revision: z.number().int().nonnegative().safe().optional(),
  skippedVersions: z.array(releaseVersion).max(128).optional(),
  native: z
    .object({
      running: releaseVersion,
      stable: nativeSummary,
      line: nativeSummary.nullable(),
    })
    .strict()
    .optional(),
});
export type Preferences = z.infer<typeof nativeSchema>;
const npmFile = 'cli-updates.json';
const nativeFile = 'cli-native-updates.json';
type FileName = typeof npmFile | typeof nativeFile;

function guarded<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    if (error instanceof OwnedStateBusyError) throw new UpdateError('busy', { cause: error });
    throw new UpdateError('preferences', { cause: error });
  }
}
function load(folder: InstructionStateDirectory | undefined, fileName: FileName): Preferences {
  if (!folder) return { mode: 'manual' };
  return (
    withStateFile(folder, fileName, 'read', (file) => {
      const text = Buffer.from(
        readStateFile(file, fileName === nativeFile ? 8192 : 4096).bytes,
      ).toString('utf8');
      try {
        return (fileName === nativeFile ? nativeSchema : schema).parse(JSON.parse(text));
      } catch (cause) {
        throw new UpdateError('invalid-preferences', { cause });
      }
    }) ?? { mode: 'manual' }
  );
}

export function readPreferences(home = homedir()) {
  return guarded(() => load(instructionStateDirectory(home, false), npmFile));
}

export function readNativePreferences(home = homedir()) {
  return guarded(() => load(instructionStateDirectory(home, false), nativeFile));
}

export function editNativePreferences(change: (old: Preferences) => Preferences, home = homedir()) {
  return writePreferences(change, home, nativeFile);
}

export function editPreferences(change: (old: Preferences) => Preferences, home = homedir()) {
  return writePreferences(change, home, npmFile);
}

/** A short cross-process claim protects read/modify/write. Neither a project
 * config nor --config can authorize a background request. */
function writePreferences(
  change: (old: Preferences) => Preferences,
  home: string,
  fileName: FileName,
) {
  return guarded(() => {
    const folder = instructionStateDirectory(home, true);
    if (!folder) throw new UpdateError('preferences');
    return withOwnedStateClaim(folder, 'cli-updates.lock', () => {
      const before = load(folder, fileName);
      const next = change(before);
      if (next === before) return before;
      const record = (fileName === nativeFile ? nativeSchema : schema).parse(next);
      const temp = 'cli-updates-' + randomUUID() + '.tmp';
      const path = join(folder.path, temp);
      let created: StateFile['stat'] | undefined;
      try {
        const saved = withStateFile(folder, temp, 'new', (file) => {
          created = file.stat;
          return appendStateFile(file, file.stat, [Buffer.from(JSON.stringify(record) + '\n')]);
        });
        if (!saved) throw new UpdateError('preferences');
        assertStateDirectory(folder);
        if (!sameStateFileSnapshot(saved, assertStateFilePath(folder, path, saved)))
          throw new UpdateError('preferences');
        renameSync(path, join(folder.path, fileName));
      } catch (error) {
        if (created) {
          assertStateFilePath(folder, path, created);
          unlinkSync(path);
        }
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
