import { createHash, randomUUID } from 'node:crypto';
import { opendirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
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
  MacosCheckoutChildUnconfirmed,
  preparePermissionState,
  type MacosProjectDirectoryLease,
  type MacosManagedMountRouteRequest,
} from '../fs-native-metadata.js';
import { runNativeStage } from '../fs-native-write.js';
import { normalizeNodeFsIdentity } from '../fs-stage-inventory.js';
import { isProtectedPath } from '../fs.js';
import { macosAttachmentIdentity } from './macos-attachment-identity.js';

const PROJECTS_DIRECTORY = 'managed-projects';
const ENROLLMENT_NAME = 'enrollment.json';
const APPROVAL_NAME = 'provisioning-approval.json';
const IMAGE_INTENT = 'image-allocation.json';
const PROVISION_NAME = 'provisioning.json';
const ATTACHMENT_NAME = 'attachment.json';
const MAX_RECORD_BYTES = 8192;
// One retained native owner per exact project with an unconfirmed command lifetime.
const pendingProjectReleases = new Map<string, () => Promise<void>>();
const projectName = z
  .string()
  .max(48)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u);
const identity = z
  .string()
  .max(100)
  .regex(/^-?\d+:\d+:-?\d+$/u);
const checkoutIdentity = z
  .string()
  .max(80)
  .regex(/^\d+:-?\d+$/u);
const mountRoute = z
  .object({
    path: z
      .string()
      .max(4096)
      .refine(
        (path) =>
          isAbsolute(path) &&
          resolve(path) === path &&
          dirname(path) !== path &&
          !path.includes('\0') &&
          !isProtectedPath(path) &&
          !isProtectedPath(dirname(path)),
      ),
    parentIdentity: identity,
    directoryIdentity: identity,
  })
  .strict();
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

const enrollment = origin.extend({
  version: z.literal(1),
  projectIdentity: identity,
  mount: mountRoute.optional(),
  checkoutIdentity: checkoutIdentity.optional(),
});
const attachmentMedia = z
  .object({
    backingOwner: z.string().regex(/^\d{1,10}:\d{1,20}:\d{1,6}$/u),
    wholeDisk: z.string().regex(/^\/dev\/disk\d{1,10}$/u),
    media: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?::\d{1,20}){3}$/iu),
  })
  .strict();
const commandViewFields = z
  .object({
    operation: z.string().uuid(),
    name: z.string().regex(/^\.relavium-view-[A-Za-z0-9]{6}$/u),
    identity: checkoutIdentity,
    workload: z
      .string()
      .regex(/^\d{1,10}:\d{1,20}:\d{1,6}$/u)
      .optional(),
  })
  .strict();
const commandViewReceipt = commandViewFields.extend({
  treeIdentity: checkoutIdentity,
  scratchIdentity: checkoutIdentity,
  boot: z.string().uuid(),
  phase: z.enum(['owned', 'emptied', 'released']),
});
export type MacosCommandViewReceipt = z.infer<typeof commandViewReceipt>;
export function holdsMacosCommandView(
  view: MacosCommandViewReceipt | undefined,
): view is MacosCommandViewReceipt & { phase: 'owned' | 'emptied' } {
  return view !== undefined && view.phase !== 'released';
}
// A completed older receipt grants no cleanup authority. Owned legacy views still require inspection.
const persistedCommandView = z
  .union([commandViewReceipt, commandViewFields.extend({ phase: z.literal('released') })])
  .transform((receipt) => ('boot' in receipt ? receipt : undefined));

const attachmentFacts = attachmentMedia.extend({
  mountIdentity: identity,
  volumeUuid: z.string().uuid().optional(),
  checkoutStarted: z.literal(true).optional(),
  checkoutPreparedIdentity: checkoutIdentity.optional(),
  checkoutPreparation: z
    .object({
      operation: z.string().regex(/^[0-9a-f]{32}$/u),
      digest: z.string().regex(/^[0-9a-f]{64}$/u),
    })
    .strict()
    .optional(),
  checkoutIdentity: checkoutIdentity.optional(),
  commandView: persistedCommandView.optional(),
});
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
  .strict()
  .refine(
    ({ receipt }) =>
      !('facts' in receipt) ||
      receipt.boot === undefined ||
      receipt.facts.media.slice(0, 36).toLowerCase() === receipt.boot.toLowerCase(),
  );

const enrollmentOrigin = origin.extend({ mount: mountRoute });
const enrollmentApproval = enrollmentOrigin.omit({ volumeUuid: true, imageIdentity: true }).extend({
  sourceIdentity: identity,
  privateVolumeOnly: z.literal(true).optional(),
  imageSizeMiB: z.number().int().min(128).max(2048),
});
const approvalRecord = enrollmentApproval.extend({
  version: z.literal(1),
  projectIdentity: identity,
});
const mountClaim = z
  .object({
    version: z.literal(1),
    projectIdentity: identity,
    mount: mountRoute,
  })
  .strict();
const provisioningOrigin = enrollmentOrigin.omit({ volumeUuid: true }).extend({
  approval: enrollmentApproval.optional(),
});
const provisioning = provisioningOrigin.extend({
  version: z.literal(1),
  projectIdentity: identity,
});
type EnrollmentOrigin = z.infer<typeof enrollmentOrigin>;
type Enrollment = z.infer<typeof enrollment>;
type ProvisioningOrigin = z.infer<typeof provisioningOrigin>;
type Provisioning = z.infer<typeof provisioning>;
export type MacosEnrollmentApproval = z.infer<typeof enrollmentApproval>;
export type MacosManagedEnrollment = z.infer<typeof enrollment>;
export type MacosAttachmentReceipt = z.infer<typeof attachment>;
export type MacosAttachmentMedia = z.infer<typeof attachmentMedia>;

export function previousAttachmentFacts(receipt: MacosAttachmentReceipt | undefined) {
  if (receipt === undefined) return undefined;
  return 'facts' in receipt ? receipt.facts : receipt.previousFacts;
}

function retainsCheckout(
  prior: z.infer<typeof attachmentFacts> | undefined,
  next: z.infer<typeof attachmentFacts>,
) {
  return (
    next.checkoutStarted === prior?.checkoutStarted &&
    next.checkoutPreparedIdentity === prior?.checkoutPreparedIdentity &&
    next.checkoutIdentity === prior?.checkoutIdentity &&
    JSON.stringify(next.checkoutPreparation) === JSON.stringify(prior?.checkoutPreparation) &&
    (next.checkoutStarted === undefined || next.volumeUuid === prior?.volumeUuid)
  );
}

function preservesAttachmentIntent(
  previous: MacosAttachmentReceipt | undefined,
  next: MacosAttachmentReceipt,
): boolean {
  return (
    !('facts' in next) &&
    JSON.stringify(next.previousFacts) === JSON.stringify(previousAttachmentFacts(previous)) &&
    JSON.stringify(next.retired) === JSON.stringify(previous?.retired)
  );
}

function retainsKnownMedia(previous: MacosAttachmentReceipt, next: MacosAttachmentReceipt) {
  const known = new Map((previous.retired ?? []).map((witness) => [witness.media, witness]));
  const latest = previousAttachmentFacts(previous);
  if (latest !== undefined) known.set(latest.media, latest);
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
    return next.phase === 'attaching' && preservesAttachmentIntent(previous, next);
  if (previous.imageIdentity !== next.imageIdentity || previous.mountBefore !== next.mountBefore)
    return false;
  if (previous.phase === 'detached' || previous.phase === 'not-started')
    return (
      next.phase === 'attaching' &&
      previous.operation !== next.operation &&
      preservesAttachmentIntent(previous, next)
    );
  if (next.phase === 'attaching')
    return (
      previous.phase === 'attaching' &&
      previous.operation !== next.operation &&
      previous.boot !== undefined &&
      next.boot !== undefined &&
      previous.boot.toLowerCase() !== next.boot.toLowerCase() &&
      preservesAttachmentIntent(previous, next)
    );
  if (previous.operation !== next.operation || previous.boot !== next.boot) return false;
  if (previous.phase === 'attaching')
    return (
      (next.phase === 'mounted' &&
        retainsCheckout(previous.previousFacts, next.facts) &&
        (!holdsMacosCommandView(previous.previousFacts?.commandView) ||
          JSON.stringify(previous.previousFacts.commandView) ===
            JSON.stringify(next.facts.commandView)) &&
        retainsKnownMedia(previous, next)) ||
      (next.phase === 'not-started' && preservesAttachmentIntent(previous, next))
    );
  if (!('facts' in previous) || !('facts' in next)) return false;
  if (
    previous.facts.mountIdentity !== next.facts.mountIdentity ||
    previous.facts.wholeDisk !== next.facts.wholeDisk ||
    previous.facts.backingOwner !== next.facts.backingOwner ||
    previous.facts.media !== next.facts.media ||
    previous.facts.volumeUuid !== next.facts.volumeUuid ||
    JSON.stringify(previous.retired) !== JSON.stringify(next.retired)
  )
    return false;
  const viewBefore = previous.facts.commandView;
  const viewAfter = next.facts.commandView;
  if (JSON.stringify(viewBefore) !== JSON.stringify(viewAfter)) {
    if (
      previous.phase !== 'mounted' ||
      next.phase !== 'mounted' ||
      previous.facts.checkoutIdentity === undefined ||
      !retainsCheckout(previous.facts, next.facts) ||
      viewAfter === undefined
    )
      return false;
    if (!holdsMacosCommandView(viewBefore))
      return (
        viewAfter.phase === 'owned' &&
        viewAfter.workload === undefined &&
        viewAfter.boot === next.boot &&
        viewAfter.operation !== viewBefore?.operation
      );
    const sameView =
      viewBefore.operation === viewAfter.operation &&
      viewBefore.name === viewAfter.name &&
      viewBefore.identity === viewAfter.identity &&
      viewBefore.treeIdentity === viewAfter.treeIdentity &&
      viewBefore.scratchIdentity === viewAfter.scratchIdentity &&
      viewBefore.boot === viewAfter.boot;
    if (!sameView) return false;
    if (viewBefore.phase === 'emptied')
      return viewAfter.phase === 'released' && viewBefore.workload === viewAfter.workload;
    return viewAfter.phase === 'owned'
      ? viewBefore.workload === undefined && viewAfter.workload !== undefined
      : viewBefore.workload === viewAfter.workload;
  }
  if (holdsMacosCommandView(viewBefore))
    return (
      next.phase === 'detached' && (previous.phase === 'mounted' || previous.phase === 'unmounting')
    );
  if (previous.facts.checkoutStarted !== next.facts.checkoutStarted)
    return (
      previous.phase === 'mounted' &&
      next.phase === 'mounted' &&
      previous.facts.checkoutPreparedIdentity === undefined &&
      previous.facts.checkoutPreparation === undefined &&
      previous.facts.checkoutIdentity === undefined &&
      next.facts.checkoutPreparedIdentity === undefined &&
      next.facts.checkoutPreparation === undefined &&
      next.facts.checkoutIdentity === undefined
    );
  if (previous.facts.checkoutPreparedIdentity !== next.facts.checkoutPreparedIdentity)
    return (
      previous.phase === 'mounted' &&
      next.phase === 'mounted' &&
      previous.facts.checkoutStarted === true &&
      previous.facts.checkoutPreparedIdentity === undefined &&
      previous.facts.checkoutPreparation === undefined &&
      next.facts.checkoutPreparedIdentity !== undefined &&
      next.facts.checkoutPreparation?.operation === next.operation.replaceAll('-', '') &&
      next.facts.checkoutIdentity === undefined
    );
  if (
    JSON.stringify(previous.facts.checkoutPreparation) !==
    JSON.stringify(next.facts.checkoutPreparation)
  )
    return false;
  if (previous.facts.checkoutIdentity !== next.facts.checkoutIdentity)
    return (
      previous.phase === 'mounted' &&
      next.phase === 'mounted' &&
      previous.facts.checkoutIdentity === undefined &&
      next.facts.checkoutIdentity !== undefined &&
      next.facts.checkoutIdentity === next.facts.checkoutPreparedIdentity &&
      next.facts.checkoutStarted === true
    );
  if (previous.phase === 'mounted') return next.phase === 'unmounting' || next.phase === 'detached';
  if (previous.phase === 'unmounting')
    return next.phase === 'unmounting' || next.phase === 'ejecting' || next.phase === 'detached';
  return next.phase === 'ejecting' || next.phase === 'detached';
}

export interface MacosManagedProjectRecord {
  readonly directory: string;
  verify(): Promise<void>;
  read(): Promise<Enrollment | undefined>;
  readProvisioning(): Promise<Provisioning | undefined>;
  readApproval(): Promise<MacosEnrollmentApproval | undefined>;
  approveProvisioning(approval: MacosEnrollmentApproval): Promise<void>;
  verifyMountClaim(mount: MacosManagedMountRouteRequest): Promise<void>;
  imageAllocationStarted(): Promise<boolean>;
  beginImageAllocation(verifyAbsent: () => Promise<void>): Promise<void>;
  recordImageNotStarted(verifyAbsent: () => Promise<void>): Promise<void>;
  beginProvisioning(source: ProvisioningOrigin): Promise<void>;
  finishProvisioning(): Promise<Enrollment>;
  enroll(source: EnrollmentOrigin): Promise<void>;
  readAttachment(): Promise<MacosAttachmentReceipt | undefined>;
  saveAttachment(
    receipt: MacosAttachmentReceipt,
    verifyEffect?: () => Promise<void>,
  ): Promise<void>;
  holdAttachment(release: () => Promise<void>): () => void;
  readonly openMountRoute?: MacosProjectDirectoryLease['openMountRoute'];
  readonly attachmentBoot?: string;
  readonly supportsCheckout?: boolean;
  readonly devicesAbsent?: MacosProjectDirectoryLease['devicesAbsent'];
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

export class MacosManagedCommandRetirementUnconfirmed extends HostDeniedError {
  constructor() {
    super('managed macOS command retirement could not be confirmed');
  }
}

function holdsManagedCommand(error: unknown): boolean {
  return (
    error instanceof MacosCheckoutChildUnconfirmed ||
    error instanceof MacosManagedCommandRetirementUnconfirmed
  );
}

function refused() {
  return new HostDeniedError('managed macOS project enrollment is unavailable');
}

export class MacosEnrollmentRouteRefused extends HostDeniedError {
  constructor() {
    super('managed macOS project mount route is unavailable');
  }
}

function permissionCheck() {
  const check = checkedPermissionStateSync();
  if (check === undefined) throw refused();
  return check;
}

export interface MacosManagedProjectOutcome<T> {
  readonly value: T;
  readonly attachmentReleased: boolean;
  readonly leaseReleased: boolean;
}

/** Keep the completed callback value separate from the attachment and directory release facts. */
export async function withMacosManagedProjectOutcome<T>(
  home: string,
  name: string,
  create: boolean,
  use: (record: MacosManagedProjectRecord) => Promise<T>,
  purpose: 'checkout' | 'current-project' = 'checkout',
): Promise<MacosManagedProjectOutcome<T> | undefined> {
  if (process.platform !== 'darwin') return undefined;
  if (!projectName.safeParse(name).success) throw refused();
  await preparePermissionState();
  const canonicalHome = realpathSync.native(home);
  const check = permissionCheck();
  const verifyDirectory = (fd: number, path: string): void => check(fd, path, false);
  const flushDirectory = (fd: number, path: string): void => check(fd, path, true);
  const state = instructionStateDirectory(canonicalHome, create, undefined, true, verifyDirectory);
  if (state === undefined) return undefined;
  const records = instructionStateChild(
    state,
    purpose === 'current-project' ? 'confinement-projects' : PROJECTS_DIRECTORY,
    create,
  );
  if (records === undefined) return undefined;
  syncStateDirectory(records, verifyDirectory);
  const project = instructionStateChild(records, name, create);
  if (project === undefined) return undefined;
  await pendingProjectReleases.get(project.path)?.();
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
    const readBytes = async (name: string, parent = project) => {
      await verify();
      const saved = withStateFile(parent, name, 'read', (file) => {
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
    const readProvisioning = async (): Promise<Provisioning | undefined> => {
      const saved = await readBytes(PROVISION_NAME);
      if (saved === undefined) return undefined;
      try {
        const parsed = provisioning.parse(decode(saved.bytes));
        if (parsed.projectIdentity !== projectIdentity) throw refused();
        return parsed;
      } catch {
        throw refused();
      }
    };
    const readApproval = async (): Promise<MacosEnrollmentApproval | undefined> => {
      const saved = await readBytes(APPROVAL_NAME);
      if (saved === undefined) return undefined;
      try {
        const parsed = approvalRecord.parse(decode(saved.bytes));
        if (parsed.projectIdentity !== projectIdentity) throw refused();
        return enrollmentApproval.parse({
          source: parsed.source,
          revision: parsed.revision,
          mount: parsed.mount,
          sourceIdentity: parsed.sourceIdentity,
          imageSizeMiB: parsed.imageSizeMiB,
          ...(parsed.privateVolumeOnly === true ? { privateVolumeOnly: true } : {}),
        });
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
      beforePublish = verify,
      parent = project,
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
      const owner = normalizeNodeFsIdentity(parent.stat);
      const path = join(parent.path, name);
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
          beforePublish,
        });
        if (outcome === undefined) throw refused();
        await verify();
      } catch (error) {
        if (error instanceof MacosEnrollmentRouteRefused) throw error;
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
    const imageReservation = encode({ version: 1, projectIdentity });
    const imageNotStarted = encode({ version: 1, projectIdentity, notStarted: true });
    const imageAllocationStarted = async () => {
      const saved = await readBytes(IMAGE_INTENT);
      if (saved === undefined || saved.bytes.equals(imageNotStarted)) return false;
      if (!saved.bytes.equals(imageReservation)) throw refused();
      return true;
    };
    const checkMountClaim = async (mount: MacosManagedMountRouteRequest, reserve: boolean) => {
      const fold = (path: string) =>
        path.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
      const spelling = fold(mount.path);
      const claimName = `mount-${createHash('sha256').update(spelling).digest('hex')}.json`;
      const saved = await readBytes(claimName, records);
      const expected = { version: 1, projectIdentity, mount };
      if (saved === undefined) {
        const enrolled = await read();
        const approved = await readApproval();
        const oldRoute = approved?.mount ?? enrolled?.mount;
        if (!reserve && JSON.stringify(oldRoute) !== JSON.stringify(mount))
          throw new MacosEnrollmentRouteRefused();
        if (lease.openMountRoute === undefined) throw refused();
        const route = await lease.openMountRoute(mount);
        try {
          const directory = opendirSync(records.path);
          const names: string[] = [];
          try {
            for (let count = 0; ; count++) {
              const entry = directory.readSync();
              if (entry === null) break;
              if (count === 1024) throw new MacosEnrollmentRouteRefused();
              if (entry.name !== name && projectName.safeParse(entry.name).success)
                names.push(entry.name);
            }
          } finally {
            directory.closeSync();
          }
          for (const name of names) {
            const other = instructionStateChild(records, name, false);
            if (other === undefined) continue;
            const otherId = macosAttachmentIdentity(other.stat);
            const savedApproval = await readBytes(APPROVAL_NAME, other);
            const savedEnrollment = await readBytes(ENROLLMENT_NAME, other);
            const oldApproval =
              savedApproval === undefined
                ? undefined
                : approvalRecord.parse(decode(savedApproval.bytes));
            const oldEnrollment =
              savedEnrollment === undefined
                ? undefined
                : enrollment.parse(decode(savedEnrollment.bytes));
            for (const prior of [oldApproval, oldEnrollment]) {
              if (
                prior !== undefined &&
                (prior.projectIdentity !== otherId ||
                  (prior.mount !== undefined && fold(prior.mount.path) === spelling))
              )
                throw new MacosEnrollmentRouteRefused();
            }
          }
          await write(
            claimName,
            undefined,
            encode(expected),
            () => new MacosEnrollmentUnconfirmed(),
            async () => {
              await verify();
              if (!(await route.recheck('unmounted'))) throw new MacosEnrollmentRouteRefused();
            },
            records,
          );
        } finally {
          route.release();
        }
        return;
      }
      const parsed = mountClaim.safeParse(decode(saved?.bytes));
      if (!parsed.success || JSON.stringify(parsed.data) !== JSON.stringify(expected))
        throw new MacosEnrollmentRouteRefused();
    };
    const writeEnrollment = async (
      name: string,
      source: { readonly mount: MacosManagedMountRouteRequest },
    ) => {
      if (lease.openMountRoute === undefined) throw refused();
      const route = await lease.openMountRoute(source.mount).catch(() => {
        throw new MacosEnrollmentRouteRefused();
      });
      try {
        await write(
          name,
          undefined,
          encode({ ...source, version: 1, projectIdentity }),
          () => new MacosEnrollmentUnconfirmed(),
          async () => {
            await verify();
            if (!(await route.recheck('unmounted'))) throw new MacosEnrollmentRouteRefused();
          },
        );
      } finally {
        route.release();
      }
    };
    const value = await use({
      directory: project.path,
      verify,
      read,
      readProvisioning,
      readApproval,
      verifyMountClaim: (mount) => checkMountClaim(mount, false),
      imageAllocationStarted,
      async beginImageAllocation(verifyAbsent) {
        if (
          !create ||
          (await readApproval()) === undefined ||
          (await imageAllocationStarted()) ||
          (await readProvisioning()) !== undefined
        )
          throw refused();
        await write(
          IMAGE_INTENT,
          await readBytes(IMAGE_INTENT),
          imageReservation,
          () => new MacosEnrollmentUnconfirmed(),
          async () => {
            await verify();
            await verifyAbsent();
          },
        );
      },
      async recordImageNotStarted(verifyAbsent) {
        const prior = await readBytes(IMAGE_INTENT);
        if (
          prior === undefined ||
          !prior.bytes.equals(imageReservation) ||
          (await readProvisioning()) !== undefined
        )
          throw refused();
        await write(
          IMAGE_INTENT,
          prior,
          imageNotStarted,
          () => new MacosEnrollmentUnconfirmed(),
          async () => {
            await verify();
            await verifyAbsent();
          },
        );
      },
      readAttachment,
      holdAttachment(release) {
        if (!available || attachmentRelease !== undefined) throw refused();
        attachmentRelease = release;
        return () => {
          if (attachmentRelease === release) attachmentRelease = undefined;
        };
      },
      ...(lease.openMountRoute === undefined ? {} : { openMountRoute: lease.openMountRoute }),
      ...(lease.attachmentBoot === undefined ? {} : { attachmentBoot: lease.attachmentBoot }),
      ...(lease.supportsCheckout === undefined ? {} : { supportsCheckout: lease.supportsCheckout }),
      ...(lease.devicesAbsent === undefined ? {} : { devicesAbsent: lease.devicesAbsent }),
      ...(lease.mediaAbsent === undefined ? {} : { mediaAbsent: lease.mediaAbsent }),
      async approveProvisioning(request) {
        if (
          !create ||
          lease.supportsCheckout !== true ||
          (await read()) !== undefined ||
          (await readApproval()) !== undefined ||
          (await readProvisioning()) !== undefined ||
          (await readAttachment()) !== undefined
        )
          throw refused();
        const approval = enrollmentApproval.safeParse(request);
        if (!approval.success) throw refused();
        await checkMountClaim(approval.data.mount, true);
        await writeEnrollment(APPROVAL_NAME, approval.data);
      },
      async beginProvisioning(source) {
        if (
          !create ||
          (await read()) !== undefined ||
          (await readProvisioning()) !== undefined ||
          (await readAttachment()) !== undefined
        )
          throw refused();
        const checked = provisioningOrigin.safeParse(source);
        if (!checked.success) throw refused();
        const approval = await readApproval();
        if (
          JSON.stringify(approval) !== JSON.stringify(checked.data.approval) ||
          (approval !== undefined &&
            (approval.source !== checked.data.source ||
              approval.revision !== checked.data.revision ||
              JSON.stringify(approval.mount) !== JSON.stringify(checked.data.mount)))
        )
          throw refused();
        await writeEnrollment(PROVISION_NAME, checked.data);
      },
      async enroll(source) {
        if (
          !create ||
          (await read()) !== undefined ||
          (await readProvisioning()) !== undefined ||
          (await readApproval()) !== undefined
        )
          throw refused();
        const checked = enrollmentOrigin.safeParse(source);
        if (!checked.success) throw refused();
        await writeEnrollment(ENROLLMENT_NAME, checked.data);
      },
      async finishProvisioning() {
        if (!create || (await read()) !== undefined) throw refused();
        const pending = await readProvisioning();
        const receipt = await readAttachment();
        if (
          pending === undefined ||
          receipt?.phase !== 'detached' ||
          receipt.imageIdentity !== pending.imageIdentity ||
          receipt.mountBefore !== pending.mount.directoryIdentity ||
          receipt.facts.volumeUuid === undefined ||
          receipt.facts.checkoutStarted !== true ||
          receipt.facts.checkoutIdentity === undefined ||
          receipt.facts.checkoutIdentity !== receipt.facts.checkoutPreparedIdentity
        )
          throw refused();
        const finished = {
          source: pending.source,
          revision: pending.revision,
          mount: pending.mount,
          imageIdentity: pending.imageIdentity,
          version: pending.version,
          projectIdentity: pending.projectIdentity,
          volumeUuid: receipt.facts.volumeUuid,
          checkoutIdentity: receipt.facts.checkoutIdentity,
        };
        await writeEnrollment(ENROLLMENT_NAME, finished);
        return finished;
      },
      async saveAttachment(receipt, verifyEffect) {
        if (writingAttachment) throw new MacosAttachmentReceiptUnconfirmed();
        writingAttachment = true;
        try {
          const parsed = attachmentRecord.safeParse({ version: 1, projectIdentity, receipt });
          if (
            !parsed.success ||
            (receipt.phase === 'attaching' &&
              (lease.attachmentBoot === undefined ||
                receipt.boot?.toLowerCase() !== lease.attachmentBoot.toLowerCase()))
          )
            throw new MacosAttachmentReceiptUnconfirmed();
          const value = parsed.data;
          const before = await readBytes(ATTACHMENT_NAME);
          const previous = decodeAttachment(before);
          if (
            !validAttachmentTransition(previous, value.receipt) ||
            (value.receipt.phase === 'detached' &&
              previous !== undefined &&
              'facts' in previous &&
              (previous.facts.checkoutStarted === true ||
                holdsMacosCommandView(previous.facts.commandView)) &&
              previous.phase !== 'ejecting' &&
              (previous.boot === undefined ||
                lease.attachmentBoot === undefined ||
                previous.boot.toLowerCase() === lease.attachmentBoot.toLowerCase() ||
                verifyEffect === undefined))
          )
            throw new MacosAttachmentReceiptUnconfirmed();
          await write(
            ATTACHMENT_NAME,
            before,
            encode(value),
            () => new MacosAttachmentReceiptUnconfirmed(),
            async () => {
              await verify();
              await verifyEffect?.();
            },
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
  let attachmentReleased = false;
  let childUnconfirmed = false;
  try {
    await attachmentRelease?.();
    attachmentReleased = true;
  } catch (cause) {
    // The pending receipt retains the attachment state for the next owner.
    childUnconfirmed = holdsManagedCommand(cause);
  } finally {
    available = false;
  }
  let leaseReleased = false;
  if (childUnconfirmed) {
    let retry: Promise<void> | undefined;
    const release = async () => {
      try {
        await attachmentRelease?.();
      } catch (cause) {
        if (holdsManagedCommand(cause)) throw cause;
        // The child has retired. The attachment receipt still owns its teardown disposition.
      }
      await lease.release();
      pendingProjectReleases.delete(project.path);
    };
    pendingProjectReleases.set(project.path, () => {
      retry ??= release().finally(() => {
        retry = undefined;
      });
      return retry;
    });
  } else {
    try {
      await lease.release();
      leaseReleased = true;
    } catch {
      // Only actual release supplies a positive custody fact.
    }
  }
  if ('error' in result) throw result.error;
  return { value: result.value, attachmentReleased, leaseReleased };
}

/** An enrollment or inspection operation requires both releases before returning. */
export async function withMacosManagedProjectRecord<T>(
  home: string,
  name: string,
  create: boolean,
  use: (record: MacosManagedProjectRecord) => Promise<T>,
): Promise<T | undefined> {
  const outcome = await withMacosManagedProjectOutcome(home, name, create, use);
  if (outcome === undefined) return undefined;
  if (!outcome.attachmentReleased) throw new MacosAttachmentReceiptUnconfirmed();
  if (!outcome.leaseReleased) throw new MacosEnrollmentUnconfirmed();
  return outcome.value;
}
