import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

import {
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
} from '../../../instructions/owned-state.js';
import { createNativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import { captureRequiredCreationMask } from '../fs-creation-mask.js';
import {
  checkedPermissionStateSync,
  claimMacosProjectDirectory,
  loadNativeMetadataWriteAdapter,
  preparePermissionState,
} from '../fs-native-metadata.js';
import { runNativeStage } from '../fs-native-write.js';
import { normalizeNodeFsIdentity } from '../fs-stage-inventory.js';
import { macosAttachmentIdentity } from './macos-managed-attachment.js';

const PROJECTS_DIRECTORY = 'managed-projects';
const ENROLLMENT_NAME = 'enrollment.json';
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
  verify(): Promise<void>;
  read(): Promise<Enrollment | undefined>;
  enroll(source: EnrollmentOrigin): Promise<void>;
}

/** Publication may have reached disk. Keep the image and reconcile the record under custody. */
export class MacosEnrollmentUnconfirmed extends HostDeniedError {
  constructor() {
    super('managed macOS project enrollment could not be confirmed');
  }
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
  const canonicalHome = realpathSync.native(home);
  const check = permissionCheck();
  const verifyDirectory = (fd: number, path: string): void => check(fd, path, false);
  const flushDirectory = (fd: number, path: string): void => check(fd, path, true);
  const state = instructionStateDirectory(canonicalHome, create, undefined, true, verifyDirectory);
  if (state === undefined) return undefined;
  const records = instructionStateChild(state, PROJECTS_DIRECTORY, create);
  if (records === undefined) return undefined;
  syncStateDirectory(records, verifyDirectory);
  const project = instructionStateChild(records, name, create);
  if (project === undefined) return undefined;
  const projectIdentity = macosAttachmentIdentity(project.stat);
  const lease = await claimMacosProjectDirectory(project.path, projectIdentity);
  if (lease === undefined) return undefined;
  let available = true;
  const verify = async (): Promise<void> => {
    if (!available || !(await lease.recheck())) throw refused();
  };
  let result: { readonly value: T } | { readonly error: unknown };

  try {
    syncStateDirectory(project, verifyDirectory);
    if (create) {
      syncStateDirectory(records, flushDirectory);
      syncStateDirectory(state, flushDirectory);
    }
    await verify();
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

    const value = await use({
      directory: project.path,
      verify,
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
        const adapter = await loadNativeMetadataWriteAdapter();
        if (typeof adapter.preparePrivateNewMetadata !== 'function') throw refused();
        const processes = createNativeProcessController();
        const mask = async () => {
          const value = await captureRequiredCreationMask(
            processes,
            adapter.requiresCreationMaskProbe() === true,
          );
          await verify();
          return value;
        };
        const stageMask = await mask();
        const owner = normalizeNodeFsIdentity(project.stat);
        const prepared = await adapter
          .preparePrivateNewMetadata(
            join(project.path, ENROLLMENT_NAME),
            stageMask,
            owner.dev.toString(),
            owner.ino.toString(),
          )
          .catch(() => {
            throw refused();
          });
        try {
          await runNativeStage({
            adapter,
            prepared,
            before: null,
            after: bytes,
            home: canonicalHome,
            nonce: randomUUID().replaceAll('-', ''),
            stageMask,
            creationMask: mask,
          });
          await verify();
        } catch {
          throw new MacosEnrollmentUnconfirmed();
        } finally {
          await adapter.releaseNewMetadata(prepared).catch(() => {
            throw new MacosEnrollmentUnconfirmed();
          });
        }
      },
    });
    result = { value };
  } catch (error) {
    result = { error };
  } finally {
    available = false;
  }
  try {
    await lease.release();
  } catch {
    if ('error' in result) throw result.error;
    throw new MacosEnrollmentUnconfirmed();
  }
  if ('error' in result) throw result.error;
  return result.value;
}
