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
  type MacosProjectDirectoryLease,
} from '../fs-native-metadata.js';
import { runNativeStage } from '../fs-native-write.js';
import { normalizeNodeFsIdentity } from '../fs-stage-inventory.js';
import { macosAttachmentIdentity } from './macos-managed-attachment.js';

const PROJECTS_DIRECTORY = 'managed-projects';
const ENROLLMENT_NAME = 'enrollment.json';
const ATTACHMENT_NAME = 'attachment.json';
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
const attachmentMedia = z
  .object({
    backingOwner: z.string().regex(/^\d{1,10}:\d{1,20}:\d{1,6}$/u),
    wholeDisk: z.string().regex(/^\/dev\/disk\d{1,10}$/u),
    media: z.string().regex(/^[0-9a-f-]{36}(?::\d{1,20}){3}$/iu),
  })
  .strict();
const attachmentFacts = attachmentMedia.extend({ mountIdentity: identity });
export const MAX_RETIRED_MACOS_IMAGES = 4;
const attachmentFields = z
  .object({
    operation: z.string().uuid(),
    boot: z.string().uuid().optional(),
    mountBefore: identity,
    imageIdentity: identity,
    retired: z.array(attachmentMedia).max(MAX_RETIRED_MACOS_IMAGES).optional(),
  })
  .strict();
const attachment = z.discriminatedUnion('phase', [
  attachmentFields.extend({
    phase: z.enum(['attaching', 'not-started']),
    previousFacts: attachmentFacts.optional(),
  }),
  attachmentFields.extend({
    phase: z.enum(['mounted', 'unmounting', 'ejecting', 'detached']),
    facts: attachmentFacts,
  }),
]);
const attachmentRecord = z
  .object({ version: z.literal(1), projectIdentity: identity, receipt: attachment })
  .strict();

type EnrollmentOrigin = z.infer<typeof origin>;
type Enrollment = z.infer<typeof enrollment>;
export type MacosAttachmentReceipt = z.infer<typeof attachment>;
export type MacosAttachmentMedia = z.infer<typeof attachmentMedia>;

function retainsKnownMedia(
  previous: MacosAttachmentReceipt | undefined,
  next: MacosAttachmentReceipt,
) {
  const known = new Map((previous?.retired ?? []).map((witness) => [witness.media, witness]));
  const latest =
    previous === undefined
      ? undefined
      : 'facts' in previous
        ? previous.facts
        : previous.previousFacts;
  if (latest !== undefined) known.set(latest.media, latest);
  if ('facts' in next || JSON.stringify(next.previousFacts) !== JSON.stringify(latest))
    return false;
  const retired = next.retired ?? [];
  return (
    retired.length === Math.min(known.size, MAX_RETIRED_MACOS_IMAGES) &&
    new Set(retired.map(({ media }) => media)).size === retired.length &&
    retired.every(({ media, backingOwner, wholeDisk }) => {
      const witness = known.get(media);
      return witness?.backingOwner === backingOwner && witness.wholeDisk === wholeDisk;
    })
  );
}

function validAttachmentTransition(
  previous: MacosAttachmentReceipt | undefined,
  next: MacosAttachmentReceipt,
): boolean {
  if (previous === undefined)
    return next.phase === 'attaching' && retainsKnownMedia(previous, next);
  if (previous.imageIdentity !== next.imageIdentity || previous.mountBefore !== next.mountBefore)
    return false;
  if (previous.phase === 'detached' || previous.phase === 'not-started')
    return (
      next.phase === 'attaching' &&
      previous.operation !== next.operation &&
      retainsKnownMedia(previous, next)
    );
  if (next.phase === 'attaching')
    return (
      previous.phase === 'attaching' &&
      previous.operation !== next.operation &&
      previous.boot !== undefined &&
      next.boot !== undefined &&
      previous.boot.toLowerCase() !== next.boot.toLowerCase() &&
      retainsKnownMedia(previous, next)
    );
  if (
    previous.operation !== next.operation ||
    previous.boot !== next.boot ||
    JSON.stringify(previous.retired) !== JSON.stringify(next.retired)
  )
    return false;
  if (previous.phase === 'attaching')
    return (
      next.phase === 'mounted' ||
      (next.phase === 'not-started' &&
        !('facts' in previous) &&
        JSON.stringify(previous.previousFacts) === JSON.stringify(next.previousFacts))
    );
  if (!('facts' in previous) || !('facts' in next)) return false;
  if (
    previous.facts.mountIdentity !== next.facts.mountIdentity ||
    previous.facts.wholeDisk !== next.facts.wholeDisk ||
    previous.facts.backingOwner !== next.facts.backingOwner ||
    previous.facts.media !== next.facts.media
  )
    return false;
  if (previous.phase === 'mounted') return next.phase === 'unmounting' || next.phase === 'detached';
  if (previous.phase === 'unmounting')
    return next.phase === 'unmounting' || next.phase === 'ejecting' || next.phase === 'detached';
  return next.phase === 'ejecting' || next.phase === 'detached';
}

export interface MacosManagedProjectRecord {
  readonly directory: string;
  verify(): Promise<void>;
  read(): Promise<Enrollment | undefined>;
  enroll(source: EnrollmentOrigin): Promise<void>;
  readAttachment(): Promise<MacosAttachmentReceipt | undefined>;
  saveAttachment(receipt: MacosAttachmentReceipt): Promise<void>;
  holdAttachment(release: () => Promise<void>): () => void;
  readonly openTeardown?: MacosProjectDirectoryLease['openTeardown'];
  readonly attachmentBoot?: string;
  readonly mediaAbsent?: MacosProjectDirectoryLease['mediaAbsent'];
}

/** Publication may have reached disk. Keep the image and reconcile the record under custody. */
export class MacosEnrollmentUnconfirmed extends HostDeniedError {
  constructor() {
    super('managed macOS project enrollment could not be confirmed');
  }
}

/** Keep an attachment when intent or outcome publication is uncertain. */
export class MacosAttachmentReceiptUnconfirmed extends HostDeniedError {
  constructor() {
    super('managed macOS project attachment receipt could not be confirmed');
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
  let attachmentRelease: (() => Promise<void>) | undefined;
  let writingAttachment = false;

  try {
    syncStateDirectory(project, verifyDirectory);
    if (create) {
      syncStateDirectory(records, flushDirectory);
      syncStateDirectory(state, flushDirectory);
    }
    await verify();
    const readBytes = async (name: string) => {
      await verify();
      const saved = withStateFile(project, name, 'read', (file) => {
        check(file.fd, file.path, false);
        const { bytes, stat } = readStateFile(file, MAX_RECORD_BYTES);
        const observed = normalizeNodeFsIdentity(stat);
        return {
          bytes: Buffer.from(bytes),
          dev: observed.dev.toString(),
          ino: observed.ino.toString(),
        };
      });
      await verify();
      return saved;
    };
    const decode = (bytes: Buffer | undefined): unknown =>
      bytes === undefined
        ? undefined
        : JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes));
    const read = async (): Promise<Enrollment | undefined> => {
      const saved = await readBytes(ENROLLMENT_NAME);
      if (saved === undefined) return undefined;
      try {
        const parsed = enrollment.parse(decode(saved.bytes));
        if (parsed.projectIdentity !== projectIdentity) throw refused();
        return parsed;
      } catch {
        throw refused();
      }
    };
    const decodeAttachment = (saved: Awaited<ReturnType<typeof readBytes>>) => {
      if (saved === undefined) return undefined;
      try {
        const parsed = attachmentRecord.parse(decode(saved.bytes));
        if (parsed.projectIdentity !== projectIdentity) throw refused();
        return parsed.receipt;
      } catch {
        throw new MacosAttachmentReceiptUnconfirmed();
      }
    };
    const readAttachment = async (): Promise<MacosAttachmentReceipt | undefined> => {
      try {
        return decodeAttachment(await readBytes(ATTACHMENT_NAME));
      } catch {
        throw new MacosAttachmentReceiptUnconfirmed();
      }
    };
    const write = async (
      name: string,
      before: Awaited<ReturnType<typeof readBytes>>,
      bytes: Buffer,
      uncertain: () => HostDeniedError,
    ): Promise<void> => {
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
      const path = join(project.path, name);
      const prepared = await (
        before === undefined
          ? adapter.preparePrivateNewMetadata(
              path,
              stageMask,
              owner.dev.toString(),
              owner.ino.toString(),
            )
          : adapter.prepareExistingMetadata(path, false, stageMask)
      ).catch(() => {
        throw refused();
      });
      try {
        if (before !== undefined) {
          const native = await adapter.existingMetadataIdentity(prepared);
          if (
            typeof native !== 'object' ||
            native === null ||
            !('dev' in native) ||
            !('ino' in native) ||
            native.dev !== before.dev ||
            native.ino !== before.ino
          )
            throw refused();
        }
        const outcome = await runNativeStage({
          adapter,
          prepared,
          before: before?.bytes ?? null,
          after: bytes,
          home: canonicalHome,
          nonce: randomUUID().replaceAll('-', ''),
          stageMask,
          creationMask: mask,
          beforePublish: verify,
        });
        if (outcome === undefined) throw refused();
        await verify();
      } catch {
        throw uncertain();
      } finally {
        await (
          before === undefined
            ? adapter.releaseNewMetadata(prepared)
            : adapter.releaseExistingMetadata(prepared)
        ).catch(() => {
          throw uncertain();
        });
      }
    };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value) + '\n');
    const value = await use({
      directory: project.path,
      verify,
      read,
      readAttachment,
      holdAttachment(release) {
        if (!available || attachmentRelease !== undefined) throw refused();
        attachmentRelease = release;
        return () => {
          if (attachmentRelease === release) attachmentRelease = undefined;
        };
      },
      ...(lease.openTeardown === undefined ? {} : { openTeardown: lease.openTeardown }),
      ...(lease.attachmentBoot === undefined ? {} : { attachmentBoot: lease.attachmentBoot }),
      ...(lease.mediaAbsent === undefined ? {} : { mediaAbsent: lease.mediaAbsent }),
      async enroll(source) {
        if (!create || (await read()) !== undefined) throw refused();
        const checked = origin.safeParse(source);
        if (!checked.success) throw refused();
        await write(
          ENROLLMENT_NAME,
          undefined,
          encode({ ...checked.data, version: 1, projectIdentity }),
          () => new MacosEnrollmentUnconfirmed(),
        );
      },
      async saveAttachment(receipt) {
        if (writingAttachment) throw new MacosAttachmentReceiptUnconfirmed();
        writingAttachment = true;
        try {
          const value = attachmentRecord.parse({ version: 1, projectIdentity, receipt });
          const before = await readBytes(ATTACHMENT_NAME);
          if (!validAttachmentTransition(decodeAttachment(before), value.receipt))
            throw new MacosAttachmentReceiptUnconfirmed();
          await write(
            ATTACHMENT_NAME,
            before,
            encode(value),
            () => new MacosAttachmentReceiptUnconfirmed(),
          );
        } finally {
          writingAttachment = false;
        }
      },
    });
    result = { value };
  } catch (error) {
    result = { error };
  }
  try {
    await attachmentRelease?.();
  } catch {
    if ('value' in result) result = { error: new MacosAttachmentReceiptUnconfirmed() };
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
