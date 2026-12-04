import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { EgressWorkScope } from '../../egress-work.js';
import { HostDeniedError } from '../errors.js';
import {
  checkedPermissionStateSync,
  macosImageBackingObserver,
  openMacosManagedAdmission,
  type MacosManagedAdmission,
  type MacosManagedAdmissionRequest,
  type MacosManagedMountRoute,
  type MacosManagedMountRouteRequest,
  type MacosManagedTeardown,
} from '../fs-native-metadata.js';
import {
  attachMacosManagedImage,
  createMacosAttachmentInspector,
  withMacosProvisioningGit,
} from './macos-attachment-inspector.js';
import {
  holdsMacosCommandView,
  MAX_RETIRED_MACOS_IMAGES,
  MacosAttachmentReceiptUnconfirmed,
  MacosManagedCommandRetirementUnconfirmed,
  previousAttachmentFacts,
  type MacosAttachmentMedia,
  type MacosAttachmentReceipt,
  type MacosCommandViewReceipt,
  type MacosEnrollmentApproval,
  type MacosManagedProjectRecord,
} from './macos-managed-project-record.js';

const diskIdentifier = z
  .string()
  .regex(/^disk[0-9]+(?:s[0-9]+)+$/u)
  .max(59);
const volumeUuid = z.string().uuid();
const boundedArray = (limit: number) =>
  z.custom<unknown[]>((value) => Array.isArray(value) && value.length <= limit);
const attachmentEntities = z.object({
  'system-entities': boundedArray(32).pipe(
    z.array(
      z.object({
        'mount-point': z.string().max(4096).optional(),
        'content-hint': z.string().max(96).optional(),
        'dev-entry': z
          .string()
          .regex(/^\/dev\/disk[0-9]+(?:s[0-9]+)*$/u)
          .max(64),
      }),
    ),
  ),
});
const attachedImage = attachmentEntities.extend({
  'image-path': z.string().max(4096),
  'hdid-pid': z.number().int().nonnegative().max(2_147_483_647).optional(),
});
const imageRegistry = z.object({ images: boundedArray(128).pipe(z.array(attachedImage)) });
type ImageInventory = z.infer<typeof imageRegistry>['images'];
const retiredInventoryEntries = Symbol('retired managed image inventory entries');
const enrolledMountRoute = Symbol('enrolled managed mount route');

function claimsAttachment(
  row: z.infer<typeof attachedImage>,
  imagePath: string,
  mountPath: string,
): boolean {
  return (
    row['image-path'] === imagePath ||
    row['system-entities'].some((entry) => entry['mount-point'] === mountPath)
  );
}
const volumeInfo = z.object({
  DeviceIdentifier: diskIdentifier,
  FilesystemType: z.literal('apfs'),
  MountPoint: z.string().max(4096),
  VolumeUUID: volumeUuid,
  APFSPhysicalStores: z.tuple([
    z.object({ APFSPhysicalStore: z.string().regex(/^disk\d{1,10}s\d{1,10}$/u) }),
  ]),
});

/**
 * Fresh receipt from the owner that attached the enrolled image. The caller
 * holds exclusive attachment custody and must never reconstruct this receipt
 * by observing an attachment it did not create.
 */
interface MacosAttachmentLocation {
  readonly imagePath: string;
  readonly imageIdentity: string;
  readonly mountPath: string;
  readonly volumeUuid: string;
  readonly mountedDevice: string;
  readonly mountIdentity: string;
  readonly [retiredInventoryEntries]?: {
    readonly evidence: readonly MacosAttachmentMedia[];
    readonly mediaAbsent: NonNullable<MacosManagedProjectRecord['mediaAbsent']>;
    readonly devicesAbsent: NonNullable<MacosManagedProjectRecord['devicesAbsent']>;
    readonly activePid: number;
    readonly ownsDeviceBindings: MacosManagedTeardown['ownsDeviceBindings'];
  };
}

export interface OwnedMacosAttachment extends MacosAttachmentLocation {
  readonly backingOwner: string;
  readonly holdUnconfirmedCommand?: () => void;
  readonly claimCommandView?: (binding: MacosCommandViewBinding) => MacosCommandViewCustody;
  readonly [enrolledMountRoute]?: () => Promise<boolean>;
}

export interface MacosCommandViewCustody {
  confirm(): Promise<void>;
  recordWorkload(stamp: string): Promise<void>;
  markEmptied(): Promise<void>;
  release(): Promise<void>;
}

type MacosCommandViewBinding = Pick<
  MacosCommandViewReceipt,
  'name' | 'identity' | 'treeIdentity' | 'scratchIdentity'
>;

type MacosAttachmentCandidate = Omit<MacosAttachmentLocation, 'volumeUuid'> & {
  readonly volumeUuid?: string | undefined;
};

/** Decoded output of the host's bounded hdiutil and diskutil observations. */
export interface MacosAttachmentInspector {
  /** Observe using the signal and join the owned utility before returning. */
  images(signal: AbortSignal): Promise<unknown>;
  volume(mountPath: string, signal: AbortSignal): Promise<unknown>;
}

export function macosAttachmentIdentity(value: Pick<BigIntStats, 'dev' | 'ino' | 'birthtimeNs'>) {
  return `${value.dev}:${value.ino}:${value.birthtimeNs}`;
}

function refused(): HostDeniedError {
  return new HostDeniedError('managed macOS project attachment is unavailable');
}

class MacosMountObservationUnconfirmed extends HostDeniedError {
  readonly stage: 'image inventory' | 'volume mapping' | 'physical store' | 'attach receipt';

  constructor(stage: MacosMountObservationUnconfirmed['stage']) {
    super('managed macOS project attachment could not be verified');
    this.stage = stage;
  }
}

async function assertBackingOwner(
  observeBacking: (fd: number, pid: number) => Promise<string | undefined>,
  image: FileHandle,
  pid: number | undefined,
): Promise<string> {
  const proof = pid === undefined ? undefined : await observeBacking(image.fd, pid);
  if (proof === undefined) throw refused();
  return proof;
}

/** The attachment owner keeps custody until disposing this handle has succeeded. */
export class MacosAttachmentReleaseUnconfirmed extends HostDeniedError {
  readonly admission: MacosManagedAdmission;

  constructor(admission: MacosManagedAdmission) {
    super('managed macOS project attachment release is unconfirmed');
    this.admission = admission;
  }
}

/** The OS may have attached the image. A fresh observation must precede any cleanup. */
export class MacosManagedAttachmentUnconfirmed extends HostDeniedError {
  readonly attachment: MacosAttachmentLocation | undefined;
  readonly stage: string;

  constructor(attachment: MacosAttachmentLocation | undefined, stage: string) {
    super('managed macOS project attachment could not be confirmed');
    this.attachment = attachment;
    this.stage = stage;
  }
}

export class MacosManagedAttachmentBusy extends HostDeniedError {
  constructor() {
    super('managed macOS project is still in use');
  }
}

function wholeDisk(attachment: z.infer<typeof attachmentEntities>): string {
  const whole = attachment['system-entities'].filter(
    (entry) =>
      entry['content-hint'] === 'GUID_partition_scheme' &&
      /^\/dev\/disk\d{1,10}$/u.test(entry['dev-entry']),
  );
  if (whole.length !== 1 || whole[0] === undefined) throw refused();
  return whole[0]['dev-entry'];
}

function withAttachmentCustody(
  native: MacosManagedAdmission,
  verifyRoute: OwnedMacosAttachment[typeof enrolledMountRoute],
): MacosManagedAdmission {
  let valid = true;
  const checkedRoute = async () => {
    if (!valid) return false;
    if (verifyRoute !== undefined && !(await verifyRoute())) valid = false;
    return valid;
  };
  const checked = async (check: () => Promise<boolean>) =>
    (await checkedRoute()) && (await check()) && (await checkedRoute());
  const admission: MacosManagedAdmission = {
    recheck: () => checked(() => native.recheck()),
    prepareInputs: (deadline) => checked(() => native.prepareInputs(deadline)),
    recheckInputs: (scope, deadline) => checked(() => native.recheckInputs(scope, deadline)),
    async readOutputs(deadline, signal) {
      const beforeDeadline = () => signal?.aborted !== true && performance.now() < deadline;
      if (!beforeDeadline()) throw refused();
      if (!(await checkedRoute())) throw refused();
      const output = await native.readOutputs(deadline, signal);
      if (!beforeDeadline() || !(await checkedRoute()) || !beforeDeadline()) throw refused();
      return output;
    },
    async prepareLaunch(cwd, executable, node, deadline) {
      if (!(await checkedRoute())) throw refused();
      const receipt = await native.prepareLaunch(cwd, executable, node, deadline);
      try {
        if (!(await checkedRoute())) throw refused();
      } catch (cause) {
        // The caller has not received a receipt, so the prepared command cannot have started.
        native.releaseLaunch();
        throw cause;
      }
      return receipt;
    },
    recheckLaunch: (deadline) => (valid ? native.recheckLaunch(deadline) : Promise.resolve(false)),
    verifyWorkload: (pid, deadline) =>
      valid ? native.verifyWorkload(pid, deadline) : Promise.resolve(undefined),
    releaseLaunch: () => native.releaseLaunch(),
    async clearView(scope) {
      if (!(await checkedRoute())) throw refused();
      await native.clearView(scope);
      if (!(await checkedRoute())) throw refused();
    },
    async release() {
      try {
        await native.release();
      } catch {
        throw new MacosAttachmentReleaseUnconfirmed(admission);
      }
    },
  };
  return admission;
}

function canonicalPath(path: string): boolean {
  return (
    path.length > 1 &&
    path.length <= 4096 &&
    isAbsolute(path) &&
    resolve(path) === path &&
    !path.includes('\0')
  );
}

function inventoryDeviceNames(row: Pick<ImageInventory[number], 'system-entities'>): string[] {
  return row['system-entities'].map((entry) => entry['dev-entry']);
}

function claimsMedia(row: ImageInventory[number], receipt: MacosAttachmentMedia): boolean {
  return (
    String(row['hdid-pid']) === receipt.backingOwner.split(':')[0] &&
    row['system-entities'].some(
      (entry) =>
        entry['content-hint'] === 'GUID_partition_scheme' &&
        entry['dev-entry'] === receipt.wholeDisk,
    ) &&
    wholeDisk(row) === receipt.wholeDisk
  );
}

async function currentInventory(
  images: ImageInventory,
  origin: MacosAttachmentCandidate,
  mounted = true,
): Promise<{ images: ImageInventory; retiredMedia: string[] }> {
  const retired = origin[retiredInventoryEntries];
  if (retired === undefined) return { images, retiredMedia: [] };
  const matching = images.filter((row) => row['image-path'] === origin.imagePath);
  const stale = new Map<ImageInventory[number], string>();
  for (const witness of retired.evidence) {
    const rows = matching.filter((row) => claimsMedia(row, witness));
    const row = rows[0];
    if (rows.length !== 1 || row === undefined || row['hdid-pid'] === retired.activePid) continue;
    if (retired.evidence.some((other) => other !== witness && claimsMedia(row, other))) continue;
    if (!(await retired.mediaAbsent(witness.media, witness.backingOwner))) continue;
    const names = inventoryDeviceNames(row);
    const verified = mounted
      ? await retired.ownsDeviceBindings(names)
      : await retired.devicesAbsent(names);
    if (verified) stale.set(row, witness.media);
  }
  return { images: images.filter((row) => !stale.has(row)), retiredMedia: [...stale.values()] };
}

async function observe(
  origin: MacosAttachmentCandidate,
  inspector: MacosAttachmentInspector,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const images = await inspector.images(signal);
  signal.throwIfAborted();
  const rawVolume = await inspector.volume(origin.mountPath, signal);
  signal.throwIfAborted();
  const image = await lstat(origin.imagePath, { bigint: true });
  const mount = await lstat(origin.mountPath, { bigint: true });
  signal.throwIfAborted();
  const { images: registry, retiredMedia } = await currentInventory(
    imageRegistry.parse(images).images,
    origin,
  );
  const matches = registry.filter((row) => row['image-path'] === origin.imagePath);
  const matched = matches[0];
  if (matches.length !== 1 || matched === undefined)
    throw new MacosMountObservationUnconfirmed('image inventory');
  const mounted = matched['system-entities'].filter((row) => row['mount-point'] !== undefined);
  const entity = mounted[0];
  const volume = volumeInfo.parse(rawVolume);
  const device = `/dev/${volume.DeviceIdentifier}`;
  const claims = registry.flatMap((row) =>
    row['system-entities'].filter(
      (entry) => entry['mount-point'] === origin.mountPath || entry['dev-entry'] === device,
    ),
  );
  if (
    mounted.length !== 1 ||
    claims.length !== 1 ||
    entity?.['mount-point'] !== origin.mountPath ||
    entity['dev-entry'] !== device ||
    device !== origin.mountedDevice ||
    volume.MountPoint !== origin.mountPath ||
    (origin.volumeUuid !== undefined &&
      volume.VolumeUUID.toLowerCase() !== origin.volumeUuid.toLowerCase()) ||
    macosAttachmentIdentity(image) !== origin.imageIdentity ||
    macosAttachmentIdentity(mount) !== origin.mountIdentity ||
    !image.isFile() ||
    image.nlink !== 1n ||
    !mount.isDirectory() ||
    image.dev === mount.dev
  )
    throw new MacosMountObservationUnconfirmed('volume mapping');
  const disk = wholeDisk(matched);
  const store = `/dev/${volume.APFSPhysicalStores[0].APFSPhysicalStore}`;
  const diskRows = registry.filter((row) =>
    row['system-entities'].some(
      (item) => item['dev-entry'] === disk || item['dev-entry'] === store,
    ),
  );
  if (
    store.slice(0, store.lastIndexOf('s')) !== disk ||
    !matched['system-entities'].some((item) => item['dev-entry'] === store)
  )
    throw new MacosMountObservationUnconfirmed('physical store');
  if (diskRows.length !== 1) {
    // DiskImages may retain an old row for a reused BSD name. Current device
    // nodes must exist and the kernel must bind them to this retained image.
    const controls = origin[retiredInventoryEntries];
    const nodes = await Promise.all([disk, store].map((path) => lstat(path, { bigint: true })));
    if (
      controls === undefined ||
      !nodes.every((node) => node.isBlockDevice()) ||
      !(await controls.ownsDeviceBindings([disk, store, device]))
    )
      throw new MacosMountObservationUnconfirmed('physical store');
  }
  return { pid: matched['hdid-pid'], disk, retiredMedia, volumeUuid: volume.VolumeUUID };
}

async function observeFreshAttachment(
  origin: MacosAttachmentCandidate,
  inspector: MacosAttachmentInspector,
  disk: string,
  signal: AbortSignal,
) {
  // DiskImages and Disk Arbitration can briefly disagree after attachment.
  // Only retry the observations. The attach utility has already settled.
  for (let attempt = 0; ; attempt += 1) {
    try {
      const current = await observe(origin, inspector, signal);
      if (current.pid === undefined || current.pid === 0 || current.disk !== disk)
        throw new MacosMountObservationUnconfirmed('attach receipt');
      return { ...current, pid: current.pid };
    } catch (error) {
      if (attempt === 7 || !(error instanceof MacosMountObservationUnconfirmed)) throw error;
      // A just-retired, different image can keep a reused BSD name in hdiutil's
      // inventory briefly. Wait for the same full observation rather than filtering it out.
      await delay(200, undefined, { signal });
    }
  }
}

async function findMountedImageOwner(
  origin: Pick<MacosAttachmentLocation, 'imagePath' | 'mountPath' | 'mountedDevice'>,
  inspector: MacosAttachmentInspector,
  disk: string,
  image: FileHandle,
  observeBacking: (fd: number, pid: number) => Promise<string | undefined>,
  signal: AbortSignal,
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    signal.throwIfAborted();
    const { images } = imageRegistry.parse(await inspector.images(signal));
    const candidates = images.filter(
      (row) =>
        row['image-path'] === origin.imagePath &&
        row['system-entities'].some(
          (entry) =>
            entry['mount-point'] === origin.mountPath &&
            entry['dev-entry'] === origin.mountedDevice,
        ),
    );
    if (candidates.length > MAX_RETIRED_MACOS_IMAGES + 2) throw refused();
    const owners: { pid: number; backingOwner: string }[] = [];
    for (const candidate of candidates) {
      const pid = candidate['hdid-pid'];
      if (pid === undefined || pid === 0 || wholeDisk(candidate) !== disk) continue;
      const backingOwner = await observeBacking(image.fd, pid);
      if (backingOwner !== undefined) owners.push({ pid, backingOwner });
    }
    if (owners.length > 1) throw refused();
    if (owners[0] !== undefined) return owners[0];
    if (attempt !== 4) await delay(50, undefined, { signal });
  }
  throw refused();
}

export const MANAGED_MACOS_IMAGE = 'project.sparseimage';
export const MANAGED_MACOS_MOUNT = 'volume';
const MAX_TEARDOWN_ATTEMPTS = 3;
const MAX_EJECT_ATTEMPTS = 7;

export interface MountedMacosManagedProject {
  /** Keep the entire invocation and its publication inside this lifetime. */
  withAttachment<T>(use: (attachment: OwnedMacosAttachment) => Promise<T>): Promise<T>;
  /** Stop admission and join existing work before attempting teardown. */
  close(): Promise<void>;
}

/** Use within the record's exclusive scope. Existing mounts need recovery and cannot supply fresh custody. */
export async function attachEnrolledMacosProject(
  record: MacosManagedProjectRecord,
  native: NativeProcessController,
  callerSignal: AbortSignal,
): Promise<MountedMacosManagedProject> {
  const saved = await record.read();
  if (saved?.mount === undefined) throw refused();
  return attachManagedImage(record, native, callerSignal, { ...saved, mount: saved.mount });
}

/** The first attach obtains the volume UUID only from the host-owned image. */
export async function attachProvisioningMacosProject(
  record: MacosManagedProjectRecord,
  native: NativeProcessController,
  callerSignal: AbortSignal,
): Promise<MountedMacosManagedProject> {
  if (record.supportsCheckout !== true || (await record.read()) !== undefined) throw refused();
  const saved = await record.readProvisioning();
  if (saved === undefined) throw refused();
  return attachManagedImage(record, native, callerSignal, saved);
}

async function attachManagedImage(
  record: MacosManagedProjectRecord,
  native: NativeProcessController,
  callerSignal: AbortSignal,
  saved: {
    readonly mount: MacosManagedMountRouteRequest;
    readonly imageIdentity: string;
    readonly volumeUuid?: string;
    readonly checkoutIdentity?: string | undefined;
    readonly source: string;
    readonly revision: string;
    readonly approval?: MacosEnrollmentApproval | undefined;
  },
): Promise<MountedMacosManagedProject> {
  const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(8_000)]);
  signal.throwIfAborted();
  if (process.platform !== 'darwin') throw refused();
  const registeredMount = saved.mount;
  const imagePath = join(record.directory, MANAGED_MACOS_IMAGE);
  const mountPath = registeredMount.path;
  const checkPermissions = checkedPermissionStateSync();
  const observeBacking = await macosImageBackingObserver();
  const boot = record.attachmentBoot;
  const mediaAbsent = record.mediaAbsent;
  const devicesAbsent = record.devicesAbsent;
  const openMountRoute = record.openMountRoute;
  if (
    checkPermissions === undefined ||
    observeBacking === undefined ||
    boot === undefined ||
    openMountRoute === undefined ||
    mediaAbsent === undefined ||
    devicesAbsent === undefined
  )
    throw refused();
  const operator = BigInt(process.geteuid?.() ?? -1);
  const image = await open(
    imagePath,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => {
    callerSignal.throwIfAborted();
    throw new HostDeniedError('managed macOS project backing image is unavailable');
  });
  const inspector = createMacosAttachmentInspector(native);
  let phase = 'backing';
  let intent: Extract<MacosAttachmentReceipt, { phase: 'attaching' | 'not-started' }> | undefined;
  let dispatched = false;
  let settled = false;
  let pendingReceipt = false;
  let observed: MacosAttachmentLocation | undefined;
  let route: MacosManagedMountRoute | undefined;
  let teardown: MacosManagedTeardown | undefined;
  let cleanup: Promise<void> | undefined;
  let closed = false;
  let finishing = false;
  let commandRetirementUnconfirmed = false;
  const users = new EgressWorkScope();
  let forget: (() => void) | undefined;
  const releaseAttachment = async () => {
    if (teardown !== undefined) {
      await teardown.retireCheckoutChild();
      teardown.release();
    }
    teardown = undefined;
    if (!closed) await image.close();
    closed = true;
  };
  const release = async () => {
    await releaseAttachment();
    route?.release();
    route = undefined;
  };
  const fileIdentity = async () => {
    const current = await image.stat({ bigint: true });
    if (
      !current.isFile() ||
      current.uid !== operator ||
      current.nlink !== 1n ||
      (current.mode & 0o7077n) !== 0n ||
      macosAttachmentIdentity(current) !== saved.imageIdentity ||
      macosAttachmentIdentity(await lstat(imagePath, { bigint: true })) !== saved.imageIdentity
    )
      throw refused();
    checkPermissions(image.fd, imagePath, false);
    return current;
  };
  try {
    forget = record.holdAttachment(async () => {
      finishing = true;
      users.seal();
      await users.done;
      if (commandRetirementUnconfirmed) throw new MacosManagedCommandRetirementUnconfirmed();
      await cleanup?.catch(() => undefined);
      await release();
      if (dispatched && !settled) throw new MacosManagedAttachmentUnconfirmed(observed, phase);
    });
    signal.throwIfAborted();
    await fileIdentity();
    const previous = await record.readAttachment();
    const previousFacts = previousAttachmentFacts(previous);
    const recovering = saved.volumeUuid === undefined && previousFacts?.checkoutStarted === true;
    if (recovering) {
      if (previous?.phase === 'detached' && previousFacts.checkoutIdentity !== undefined)
        throw new HostDeniedError('the verified macOS checkout is ready to finish enrollment');
      if (
        previousFacts.checkoutPreparedIdentity === undefined ||
        previousFacts.checkoutPreparation === undefined ||
        previousFacts.volumeUuid === undefined
      )
        throw new HostDeniedError('the incomplete macOS checkout needs verified recovery');
    }
    pendingReceipt =
      previous !== undefined && previous.phase !== 'detached' && previous.phase !== 'not-started';
    if (
      previous?.phase === 'attaching' &&
      (previous.boot === undefined || previous.boot.toLowerCase() === boot.toLowerCase())
    )
      throw new MacosAttachmentReceiptUnconfirmed();
    phase = 'mountpoint';
    const mountedRoute = await openMountRoute(registeredMount);
    route = mountedRoute;
    const verifyEmptyMount = async () => {
      if (!(await mountedRoute.recheck('unmounted'))) throw refused();
    };
    const readRegistry = async () => imageRegistry.parse(await inspector.images(signal)).images;
    const registry = await readRegistry();
    phase = 'attachment registry';
    const mountBeforeIdentity = registeredMount.directoryIdentity;
    const claims = (rows: ImageInventory) =>
      rows.filter((row) => claimsAttachment(row, imagePath, mountPath));
    if (
      previous !== undefined &&
      (previous.imageIdentity !== saved.imageIdentity ||
        previous.mountBefore !== mountBeforeIdentity)
    )
      throw new MacosAttachmentReceiptUnconfirmed();
    const prior = previous !== undefined && 'facts' in previous ? previous : undefined;
    const recoverView = holdsMacosCommandView(previousFacts?.commandView)
      ? previousFacts.commandView
      : undefined;
    if (
      recoverView !== undefined &&
      (recoverView.boot.toLowerCase() === boot.toLowerCase() ||
        previousFacts?.volumeUuid?.toLowerCase() !== saved.volumeUuid?.toLowerCase())
    )
      throw new MacosAttachmentReceiptUnconfirmed();
    const priorBootOnly = prior?.phase === 'mounted' || prior?.phase === 'unmounting';
    const history = new Map<string, MacosAttachmentMedia>();
    if (previousFacts !== undefined) history.set(previousFacts.media, previousFacts);
    for (const witness of previous?.retired ?? []) {
      if (!history.has(witness.media)) history.set(witness.media, witness);
    }
    const verifiedRetired = async (rows: ImageInventory) => {
      if (
        previousFacts !== undefined &&
        !(await mediaAbsent(previousFacts.media, previousFacts.backingOwner, priorBootOnly))
      )
        return undefined;
      const found = new Set<string>();
      for (const row of claims(rows)) {
        if (row['image-path'] !== imagePath || !(await devicesAbsent(inventoryDeviceNames(row))))
          return undefined;
        const witnesses = [...history.values()].filter((receipt) => claimsMedia(row, receipt));
        const witness = witnesses[0];
        if (witnesses.length !== 1 || witness === undefined || found.has(witness.media))
          return undefined;
        if (
          witness.media !== previousFacts?.media &&
          !(await mediaAbsent(witness.media, witness.backingOwner))
        )
          return undefined;
        found.add(witness.media);
      }
      return found;
    };
    const beforeIntent = await verifiedRetired(registry);
    if (beforeIntent === undefined || beforeIntent.size > MAX_RETIRED_MACOS_IMAGES)
      throw new MacosAttachmentReceiptUnconfirmed();
    if (prior !== undefined && prior.phase !== 'detached') {
      await record.saveAttachment({ ...prior, phase: 'detached' }, async () => {
        await verifyEmptyMount();
        if ((await verifiedRetired(await readRegistry())) === undefined) throw refused();
      });
    }
    pendingReceipt = false;
    await record.verify();
    await fileIdentity();
    await verifyEmptyMount();
    const receipt = {
      operation: randomUUID(),
      boot,
      mountBefore: mountBeforeIdentity,
      imageIdentity: saved.imageIdentity,
    };
    signal.throwIfAborted();
    const declaredIntent = {
      ...receipt,
      phase: 'attaching' as const,
      previousFacts,
      retired: previous?.retired,
    };
    await record.saveAttachment(declaredIntent);
    intent = declaredIntent;
    const afterIntent = await verifiedRetired(await readRegistry());
    if (afterIntent === undefined || afterIntent.size > MAX_RETIRED_MACOS_IMAGES) throw refused();
    signal.throwIfAborted();
    phase = 'attach utility';
    const attached = attachmentEntities.parse(
      await attachMacosManagedImage(native, imagePath, mountPath, signal, {
        async beforeSpawn() {
          await record.verify();
          await fileIdentity();
          await verifyEmptyMount();
        },
        onDispatched() {
          dispatched = true;
        },
      }),
    );
    const mounted = attached['system-entities'].filter(
      (entry) => entry['mount-point'] !== undefined,
    );
    const entity = mounted[0];
    if (mounted.length !== 1 || entity?.['mount-point'] !== mountPath) throw refused();
    const settleSignal = AbortSignal.timeout(8_000);
    const mountNow = await lstat(mountPath, { bigint: true });
    const boundLocation = {
      imagePath,
      mountPath,
      imageIdentity: saved.imageIdentity,
      mountedDevice: entity['dev-entry'],
      mountIdentity: macosAttachmentIdentity(mountNow),
    };
    phase = 'mounted backing owner';
    const disk = wholeDisk(attached);
    const { pid, backingOwner } = await findMountedImageOwner(
      boundLocation,
      inspector,
      disk,
      image,
      observeBacking,
      settleSignal,
    );
    await fileIdentity();
    await record.verify();
    phase = 'native custody';
    const nativeTeardown = await mountedRoute.openTeardown({
      mountPath,
      mountIdentity: boundLocation.mountIdentity,
      imageIdentity: saved.imageIdentity,
      mountedDevice: boundLocation.mountedDevice,
      wholeDisk: disk,
      imagePid: pid,
      backingOwner,
    });
    teardown = nativeTeardown;
    if (!nativeTeardown.media.startsWith(`${boot}:`)) throw refused();
    const candidate: MacosAttachmentCandidate = {
      ...boundLocation,
      volumeUuid: saved.volumeUuid ?? (recovering ? previousFacts.volumeUuid : undefined),
      [retiredInventoryEntries]: {
        activePid: pid,
        evidence: [...history.values()],
        mediaAbsent,
        devicesAbsent,
        ownsDeviceBindings: (paths) => nativeTeardown.ownsDeviceBindings(paths),
      },
    };
    phase = 'mounted image proof';
    const owner = await observeFreshAttachment(candidate, inspector, disk, settleSignal);
    if (
      owner.pid !== pid ||
      (await assertBackingOwner(observeBacking, image, pid)) !== backingOwner ||
      owner.retiredMedia.length > MAX_RETIRED_MACOS_IMAGES
    )
      throw refused();
    const location: MacosAttachmentLocation = Object.freeze({
      ...candidate,
      volumeUuid: owner.volumeUuid,
    });
    observed = location;
    // Keep visible rows first when choosing the bounded receipt. Preserve
    // newest-first ordering among the selected witnesses.
    const keep = new Set(
      [
        ...new Set([...owner.retiredMedia, ...afterIntent, ...beforeIntent, ...history.keys()]),
      ].slice(0, MAX_RETIRED_MACOS_IMAGES),
    );
    const retired = [...history.values()]
      .filter(({ media }) => keep.has(media))
      .map(({ media, backingOwner, wholeDisk }) => ({ media, backingOwner, wholeDisk }));
    const verifyMountedRoute = () => mountedRoute.recheck('mounted');
    if (!(await verifyMountedRoute())) throw refused();
    const attachment: OwnedMacosAttachment = Object.freeze({
      ...location,
      backingOwner,
      holdUnconfirmedCommand() {
        commandRetirementUnconfirmed = true;
      },
      claimCommandView: (binding: MacosCommandViewBinding): MacosCommandViewCustody => {
        if (holdsMacosCommandView(commandView) || checkoutIdentity === undefined || finishing)
          throw refused();
        const previousView = commandView;
        const ownedView: MacosCommandViewReceipt = {
          ...binding,
          operation: randomUUID(),
          phase: 'owned',
          boot,
        };
        commandView = ownedView;
        const currentView = (): MacosCommandViewReceipt => {
          if (commandView?.operation !== ownedView.operation) throw refused();
          return commandView;
        };
        return {
          confirm: () => save('mounted', verifyMountedAttachment),
          async recordWorkload(workload) {
            const current = currentView();
            if (current.phase !== 'owned' || current.workload !== undefined || finishing)
              throw refused();
            const next = { ...current, workload };
            await save('mounted', verifyMountedAttachment, next);
            commandView = next;
          },
          async markEmptied() {
            const current = currentView();
            if (current.phase === 'emptied') return;
            if (current.phase !== 'owned') throw refused();
            await recordViewState({ ...current, phase: 'emptied' }, verifyMountedAttachment);
          },
          async release() {
            const current = currentView();
            if (current.phase === 'released') return;
            // The grant write can reach disk even when its caller loses the response.
            const saved = await record.readAttachment();
            if (saved?.phase !== 'mounted' || saved.operation !== receipt.operation)
              throw refused();
            if (saved.facts.commandView?.operation !== current.operation) {
              if (JSON.stringify(saved.facts.commandView) !== JSON.stringify(previousView))
                throw refused();
              commandView = previousView;
              return;
            }
            const retired: MacosCommandViewReceipt = {
              ...saved.facts.commandView,
              phase: 'released',
            };
            await recordViewState(retired, verifyMountedAttachment);
          },
        };
      },
      [enrolledMountRoute]: verifyMountedRoute,
    });
    const facts = {
      mountIdentity: location.mountIdentity,
      backingOwner,
      wholeDisk: disk,
      media: nativeTeardown.media,
      volumeUuid: location.volumeUuid,
    };
    let checkoutStarted = previousFacts?.checkoutStarted;
    let checkoutPreparedIdentity = previousFacts?.checkoutPreparedIdentity;
    let checkoutPreparation = previousFacts?.checkoutPreparation;
    let checkoutIdentity = previousFacts?.checkoutIdentity;
    let commandView: MacosCommandViewReceipt | undefined = recoverView;
    const save = (
      phase: Extract<MacosAttachmentReceipt, { facts: unknown }>['phase'],
      beforePublish?: () => Promise<void>,
      savedView: MacosCommandViewReceipt | undefined = commandView,
    ) =>
      record.saveAttachment(
        {
          ...receipt,
          facts: {
            ...facts,
            ...(checkoutStarted === undefined ? {} : { checkoutStarted }),
            ...(checkoutPreparedIdentity === undefined ? {} : { checkoutPreparedIdentity }),
            ...(checkoutPreparation === undefined ? {} : { checkoutPreparation }),
            ...(checkoutIdentity === undefined ? {} : { checkoutIdentity }),
            ...(savedView === undefined ? {} : { commandView: savedView }),
          },
          phase,
          ...(retired.length === 0 ? {} : { retired }),
        },
        beforePublish,
      );
    let checkingMount: Promise<void> | undefined;
    const verifyMountedAttachment = () => {
      checkingMount ??= nativeTeardown
        .ownsDeviceBindings([location.mountedDevice, disk])
        .then((confirmed) => {
          if (!confirmed) throw refused();
        })
        .finally(() => {
          checkingMount = undefined;
        });
      return checkingMount;
    };
    const recordViewState = async (state: MacosCommandViewReceipt, verify: () => Promise<void>) => {
      try {
        await save('mounted', verify, state);
      } catch (error) {
        const observed = await record.readAttachment().catch(() => undefined);
        if (
          observed?.phase !== 'mounted' ||
          observed.operation !== receipt.operation ||
          JSON.stringify(observed.facts.commandView) !== JSON.stringify(state)
        )
          throw error;
        await verify();
      }
      commandView = state;
    };
    phase = 'mounted receipt';
    await save('mounted', verifyMountedAttachment);
    if (recoverView !== undefined) {
      phase = 'managed command view recovery';
      const path = join(mountPath, recoverView.name);
      const absent = async () =>
        await lstat(path).then(
          () => false,
          (error: unknown) =>
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === 'ENOENT',
        );
      if (recoverView.phase === 'owned' || !(await absent())) {
        const held = await openVerifiedMacosManagedAdmission(
          attachment,
          {
            checkout: 'checkout',
            view: `${recoverView.name}/tree`,
            protected: [record.directory],
            recovery: {
              anchor: recoverView.identity,
              tree: recoverView.treeIdentity,
              scratch: recoverView.scratchIdentity,
            },
          },
          inspector,
          signal,
        );
        if (held === undefined) throw refused();
        try {
          if (recoverView.phase === 'owned') {
            await held.clearView('recovery-contents');
            await recordViewState({ ...recoverView, phase: 'emptied' }, async () => {
              await verifyMountedAttachment();
              if (!(await held.recheck())) throw refused();
            });
          }
          await held.clearView('empty-anchor');
        } finally {
          await held.release();
        }
      }
      const retired: MacosCommandViewReceipt = { ...recoverView, phase: 'released' };
      await recordViewState(retired, async () => {
        await verifyMountedAttachment();
        if (!(await absent())) throw refused();
      });
    }

    let unmounted = false;
    let uncertain = false;
    let unmountAttempts = 0;
    let ejectAttempts = 0;
    const restored = () =>
      verifyEmptyMount().then(
        () => true,
        () => false,
      );
    const confirmDetached = async (deadline: AbortSignal) => {
      // The utility inventory can briefly retain an entry after the native call returns.
      let absent = false;
      for (;;) {
        deadline.throwIfAborted();
        if (!(await restored())) return false;
        if (callerSignal.aborted) {
          // Dispatch has sealed. Use the original validated OS attachment
          // objects and backing owner, without starting another utility.
          const gone =
            (await mediaAbsent(facts.media, facts.backingOwner)) &&
            (await devicesAbsent(inventoryDeviceNames(attached)));
          if (gone && absent) return restored();
          absent = gone;
          await delay(100, undefined, { signal: deadline });
          continue;
        }
        const observedImages = await inspector.images(deadline).catch((cause: unknown) => {
          if (!callerSignal.aborted) throw cause;
          return undefined;
        });
        if (observedImages === undefined) continue;
        const { images: rows } = await currentInventory(
          imageRegistry.parse(observedImages).images,
          location,
          false,
        );
        const remaining = claims(rows);
        const stale = remaining[0];
        if (
          remaining.length <= 1 &&
          (stale === undefined ||
            (stale['image-path'] === imagePath &&
              claimsMedia(stale, facts) &&
              (await devicesAbsent(inventoryDeviceNames(stale))))) &&
          (await mediaAbsent(facts.media, facts.backingOwner))
        ) {
          if (absent) return restored();
          absent = true;
        } else {
          if (
            remaining.length > MAX_RETIRED_MACOS_IMAGES + 1 ||
            remaining.some((entry) => entry['image-path'] !== imagePath)
          )
            return false;
          absent = false;
        }
        await delay(100, undefined, { signal: deadline });
      }
    };
    const close = async () => {
      finishing = true;
      users.seal();
      await users.done;
      if (commandRetirementUnconfirmed)
        throw new MacosManagedAttachmentUnconfirmed(location, 'managed command retirement');
      if (holdsMacosCommandView(commandView))
        throw new MacosManagedAttachmentUnconfirmed(location, 'managed command view release');
      if (settled) {
        await release();
        forget?.();
        return;
      }
      if (uncertain) throw new MacosManagedAttachmentUnconfirmed(location, phase);
      await record.verify();
      await fileIdentity();
      const deadline = AbortSignal.timeout(8_000);
      if (!unmounted) {
        if (unmountAttempts === MAX_TEARDOWN_ATTEMPTS) throw new MacosManagedAttachmentBusy();
        await nativeTeardown.retireCheckoutChild();
        const currentOwner = callerSignal.aborted
          ? undefined
          : await observe(attachment, inspector, deadline).catch((cause: unknown) => {
              if (!callerSignal.aborted) throw cause;
              return undefined;
            });
        if (currentOwner === undefined) {
          // Signal shutdown seals new subprocesses. The owned device and backing
          // descriptors still supply the identity check for native teardown.
          await verifyMountedAttachment();
          if ((await assertBackingOwner(observeBacking, image, owner.pid)) !== backingOwner)
            throw refused();
        } else {
          if (
            currentOwner.pid !== owner.pid ||
            currentOwner.disk !== owner.disk ||
            (await assertBackingOwner(observeBacking, image, currentOwner.pid)) !== backingOwner
          )
            throw refused();
        }
        await save('unmounting');
        deadline.throwIfAborted();
        uncertain = true;
        phase = 'native unmount';
        unmountAttempts += 1;
        const result = await nativeTeardown.run('unmount');
        if (result === 'busy') {
          uncertain = false;
          throw new MacosManagedAttachmentBusy();
        }
        if (result !== 'unmounted') throw new MacosManagedAttachmentUnconfirmed(location, phase);
        unmounted = true;
        uncertain = false;
      }
      for (;;) {
        if (ejectAttempts === MAX_EJECT_ATTEMPTS) throw new MacosManagedAttachmentBusy();
        if (!(await restored())) throw refused();
        await save('ejecting');
        deadline.throwIfAborted();
        uncertain = true;
        phase = 'native eject';
        ejectAttempts += 1;
        const result = await nativeTeardown.run('eject').catch(() => 'uncertain' as const);
        if (result !== 'busy') break;
        uncertain = false;
        if (ejectAttempts < MAX_EJECT_ATTEMPTS)
          await delay(300 * Math.min(ejectAttempts, 3), undefined, { signal: deadline });
      }
      // A settled native error can still have removed this image. Prove the result without replay.
      await releaseAttachment();
      phase = 'detachment observation';
      if (!(await confirmDetached(deadline)))
        throw new MacosManagedAttachmentUnconfirmed(location, phase);
      if (macosAttachmentIdentity(await lstat(imagePath, { bigint: true })) !== saved.imageIdentity)
        throw new MacosManagedAttachmentUnconfirmed(location, phase);
      await record.verify();
      phase = 'detached receipt';
      await save('detached', verifyEmptyMount);
      settled = true;
      uncertain = false;
      await release();
      forget?.();
    };
    if (signal.aborted) {
      await close();
      signal.throwIfAborted();
    }
    const verifyCheckout = async (identity: string) => {
      await verifyMountedAttachment();
      const current = await lstat(join(mountPath, 'checkout'), { bigint: true });
      if (
        !current.isDirectory() ||
        current.dev !== mountNow.dev ||
        `${current.ino}:${current.birthtimeNs}` !== identity
      )
        throw refused();
    };
    try {
      if (saved.volumeUuid === undefined) {
        const work = AbortSignal.any([callerSignal, AbortSignal.timeout(30_000)]);
        let published: string;
        if (recovering) {
          if (checkoutPreparedIdentity === undefined || checkoutPreparation === undefined)
            throw refused();
          published = await nativeTeardown.publishCheckout(
            { identity: checkoutPreparedIdentity, digest: checkoutPreparation.digest },
            work,
            checkoutPreparation.operation,
          );
        } else {
          const operation = receipt.operation.replaceAll('-', '');
          const prepare = async (git: string, gitIdentity: string) => {
            checkoutStarted = true;
            await save('mounted', async () => {
              work.throwIfAborted();
              await verifyMountedAttachment();
            });
            if (work.aborted) {
              // The native call has not been entered. Record that fact before detaching.
              checkoutStarted = undefined;
              await save('mounted', verifyMountedAttachment);
              work.throwIfAborted();
            }
            const proof = await nativeTeardown.prepareCheckout(
              {
                source: saved.source,
                revision: saved.revision,
                operation,
                git,
                gitIdentity,
                ...(saved.approval?.privateVolumeOnly === true ? { privateVolumeOnly: true } : {}),
                ...(saved.approval === undefined
                  ? {}
                  : {
                      sourceIdentity: saved.approval.sourceIdentity,
                      imageSizeMib: saved.approval.imageSizeMiB,
                    }),
              },
              work,
            );
            checkoutPreparedIdentity = proof.identity;
            checkoutPreparation = { operation, digest: proof.digest };
            await save('mounted', verifyMountedAttachment);
            return proof;
          };
          const prepared =
            saved.approval?.privateVolumeOnly === true
              ? await prepare('', '')
              : await withMacosProvisioningGit(native, record.directory, mountPath, work, prepare);
          published = await nativeTeardown.publishCheckout(prepared, work);
        }
        if (published !== checkoutPreparedIdentity) throw refused();
        if (checkoutIdentity === undefined) {
          checkoutIdentity = published;
          await save('mounted', () => verifyCheckout(published));
        }
      } else if (saved.checkoutIdentity !== undefined) {
        await verifyCheckout(saved.checkoutIdentity);
      }
    } catch (error) {
      if (checkoutStarted !== undefined) {
        const savedMount = await record.readAttachment();
        if (
          savedMount?.phase !== 'mounted' ||
          savedMount.operation !== receipt.operation ||
          savedMount.facts.volumeUuid !== facts.volumeUuid ||
          (savedMount.facts.checkoutPreparedIdentity !== undefined &&
            savedMount.facts.checkoutPreparedIdentity !== checkoutPreparedIdentity) ||
          (savedMount.facts.checkoutPreparation !== undefined &&
            JSON.stringify(savedMount.facts.checkoutPreparation) !==
              JSON.stringify(checkoutPreparation)) ||
          (savedMount.facts.checkoutIdentity !== undefined &&
            savedMount.facts.checkoutIdentity !== checkoutIdentity)
        )
          throw error;
        checkoutStarted = savedMount.facts.checkoutStarted;
        checkoutPreparedIdentity = savedMount.facts.checkoutPreparedIdentity;
        checkoutPreparation = savedMount.facts.checkoutPreparation;
        checkoutIdentity = savedMount.facts.checkoutIdentity;
      }
      await close();
      throw error;
    }
    if (callerSignal.aborted) {
      await close();
      callerSignal.throwIfAborted();
    }
    return {
      async withAttachment(use) {
        if (finishing || commandRetirementUnconfirmed) throw refused();
        return users.retainWork(async () => {
          await verifyMountedAttachment();
          return use(attachment);
        });
      },
      close() {
        cleanup ??= close().catch((error: unknown) => {
          cleanup = undefined;
          if (uncertain) throw new MacosManagedAttachmentUnconfirmed(location, phase);
          if (error instanceof HostDeniedError) throw error;
          throw refused();
        });
        return cleanup;
      },
    };
  } catch (error) {
    // A failed attach may still have left an image attached. Only a later verified recovery may detach it.
    if (error instanceof MacosMountObservationUnconfirmed) phase = error.stage;
    try {
      if (intent !== undefined && !dispatched) {
        await record.saveAttachment({ ...intent, phase: 'not-started' });
      }
      await release();
      if (!dispatched || settled) forget?.();
    } catch {
      if (intent !== undefined) throw new MacosManagedAttachmentUnconfirmed(observed, phase);
      if (pendingReceipt) throw new MacosAttachmentReceiptUnconfirmed();
      throw refused();
    }
    if (dispatched && !settled) throw new MacosManagedAttachmentUnconfirmed(observed, phase);
    if (error instanceof MacosAttachmentReceiptUnconfirmed) throw error;
    if (pendingReceipt) throw new MacosAttachmentReceiptUnconfirmed();
    callerSignal.throwIfAborted();
    if (!dispatched && error instanceof HostDeniedError) throw error;
    throw new HostDeniedError(`managed macOS project ${phase} is unavailable`);
  }
}

/** Verify the OS mapping on both sides of native acquisition. The caller still owns the attachment. */
export async function openVerifiedMacosManagedAdmission(
  origin: OwnedMacosAttachment,
  paths: {
    readonly checkout: string;
    readonly view: string;
    readonly protected: readonly string[];
    readonly recovery?: MacosManagedAdmissionRequest['recovery'];
    readonly liveProject?: MacosManagedAdmissionRequest['liveProject'];
  },
  inspector: MacosAttachmentInspector,
  signal?: AbortSignal,
): Promise<MacosManagedAdmission | undefined> {
  if (process.platform !== 'darwin') return undefined;
  signal?.throwIfAborted();
  const expected = { ...origin };
  if (
    !canonicalPath(expected.imagePath) ||
    !canonicalPath(expected.mountPath) ||
    !volumeUuid.safeParse(expected.volumeUuid).success ||
    paths.protected.length > 128
  )
    throw refused();
  const checkout = paths.checkout;
  const view = paths.view;
  const protectedPaths = [...paths.protected];
  let native: MacosManagedAdmission | undefined;
  const deadline = AbortSignal.timeout(3_000);
  const work = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
  let image: FileHandle | undefined;
  try {
    const observeBacking = await macosImageBackingObserver();
    if (observeBacking === undefined) return undefined;
    const verifyRoute = expected[enrolledMountRoute];
    if (verifyRoute !== undefined && !(await verifyRoute())) throw refused();
    image = await open(
      expected.imagePath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    if (macosAttachmentIdentity(await image.stat({ bigint: true })) !== expected.imageIdentity)
      throw refused();
    const originalOwner = await assertBackingOwner(
      observeBacking,
      image,
      (await observe(expected, inspector, work)).pid,
    );
    if (originalOwner !== expected.backingOwner) throw refused();
    const acquired = await openMacosManagedAdmission({
      imagePath: expected.imagePath,
      imageIdentity: expected.imageIdentity,
      mountPath: expected.mountPath,
      mountedDevice: expected.mountedDevice,
      mountIdentity: expected.mountIdentity,
      checkout,
      view,
      protectedPaths,
      ...(paths.liveProject === undefined ? {} : { liveProject: paths.liveProject }),
      ...(paths.recovery === undefined ? {} : { recovery: paths.recovery }),
    });
    native = acquired === undefined ? undefined : withAttachmentCustody(acquired, verifyRoute);
    work.throwIfAborted();
    if (native === undefined) return undefined;
    const currentOwner = await assertBackingOwner(
      observeBacking,
      image,
      (await observe(expected, inspector, work)).pid,
    );
    if (currentOwner !== originalOwner) throw refused();
    if (!(await native.recheck())) throw refused();
    work.throwIfAborted();
    return native;
  } catch {
    await native?.release();
    signal?.throwIfAborted();
    throw refused();
  } finally {
    await image?.close().catch(() => undefined);
  }
}
