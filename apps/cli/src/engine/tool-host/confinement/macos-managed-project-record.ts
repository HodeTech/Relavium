import { linkSync, unlinkSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

import {
  appendStateFile,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
} from '../../../instructions/owned-state.js';
import { HostDeniedError } from '../errors.js';
import {
  checkedPermissionStateSync,
  claimMacosProjectDirectory,
  preparePermissionState,
} from '../fs-native-metadata.js';
import { macosAttachmentIdentity } from './macos-managed-attachment.js';

const PROJECTS_DIRECTORY = 'managed-projects';
const ENROLLMENT_NAME = 'enrollment.json';
const PENDING_ENROLLMENT_NAME = 'enrollment.pending';
const MAX_RECORD_BYTES = 8192;
const projectName = z
  .string()
  .max(48)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u);
const identity = z
  .string()
  .max(100)
  .regex(/^-?\d+:\d+:-?\d+$/u);
const origin = z
  .object({
    source: z
      .string()
      .min(1)
      .max(4096)
      .refine((path) => isAbsolute(path) && resolve(path) === path && !path.includes('\0')),
    revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u),
    imageIdentity: identity,
    volumeUuid: z.string().uuid(),
  })
  .strict();

const enrollment = origin.extend({ version: z.literal(1), projectIdentity: identity });

type EnrollmentOrigin = z.infer<typeof origin>;
type Enrollment = z.infer<typeof enrollment>;

export interface MacosManagedProjectRecord {
  readonly directory: string;
  read(): Promise<Enrollment | undefined>;
  enroll(source: EnrollmentOrigin): Promise<void>;
}

function refused() {
  return new HostDeniedError('managed macOS project enrollment is unavailable');
}

function permissionCheck() {
  const check = checkedPermissionStateSync();
  if (check === undefined) throw refused();
  return check;
}

/** Keep the directory claim through record checks and the caller's complete project lifetime. */
export async function withMacosManagedProjectRecord<T>(
  home: string,
  name: string,
  create: boolean,
  use: (record: MacosManagedProjectRecord) => Promise<T>,
): Promise<T | undefined> {
  if (process.platform !== 'darwin') return undefined;
  if (!projectName.safeParse(name).success) throw refused();
  await preparePermissionState();
  const check = permissionCheck();
  const verifyDirectory = (fd: number, path: string): void => check(fd, path, false);
  const flushDirectory = (fd: number, path: string): void => check(fd, path, true);
  const state = instructionStateDirectory(home, create, undefined, true, verifyDirectory);
  if (state === undefined) return undefined;
  const records = instructionStateChild(state, PROJECTS_DIRECTORY, create);
  if (records === undefined) return undefined;
  syncStateDirectory(records, verifyDirectory);
  const project = instructionStateChild(records, name, create);
  if (project === undefined) return undefined;
  const lease = await claimMacosProjectDirectory(project.path);
  if (lease === undefined) return undefined;
  let available = true;
  const verify = async (): Promise<void> => {
    if (!available || !(await lease.recheck())) throw refused();
  };

  try {
    syncStateDirectory(project, verifyDirectory);
    if (create) {
      syncStateDirectory(records, flushDirectory);
      syncStateDirectory(state, flushDirectory);
    }
    await verify();
    const projectIdentity = macosAttachmentIdentity(project.stat);
    const read = async (): Promise<Enrollment | undefined> => {
      await verify();
      const saved = withStateFile(project, ENROLLMENT_NAME, 'read', (file) => {
        check(file.fd, file.path, false);
        const { bytes } = readStateFile(file, MAX_RECORD_BYTES);
        try {
          const parsed = enrollment.parse(
            JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes)),
          );
          if (parsed.projectIdentity !== projectIdentity) throw refused();
          return parsed;
        } catch {
          throw refused();
        }
      });
      await verify();
      return saved;
    };

    return await use({
      directory: project.path,
      read,
      async enroll(source) {
        if (!create || (await read()) !== undefined) throw refused();
        await verify();
        const checked = origin.safeParse(source);
        if (!checked.success) throw refused();
        const bytes = Buffer.from(
          JSON.stringify({ ...checked.data, version: 1, projectIdentity }) + '\n',
        );
        if (bytes.length > MAX_RECORD_BYTES) throw refused();
        const pending = withStateFile(project, PENDING_ENROLLMENT_NAME, 'new', (file) => {
          check(file.fd, file.path, false);
          const written = appendStateFile(file, file.stat, [bytes]);
          // Publish the synced record without replacing any enrolled identity.
          const target = join(project.path, ENROLLMENT_NAME);
          assertStateFilePath(project, file.path, written);
          linkSync(file.path, target);
          unlinkSync(file.path);
          assertStateFilePath(project, target, written);
          return written;
        });
        if (pending === undefined) throw refused();
        syncStateDirectory(project, flushDirectory);
        await verify();
      },
    });
  } finally {
    available = false;
    await lease.release();
  }
}
