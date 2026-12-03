import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, opendir, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import {
  checkedPermissionStateSync,
  macosImageBackingObserver,
  openMacosManagedAdmission,
  type MacosManagedAdmission,
} from '../fs-native-metadata.js';
import {
  attachMacosManagedImage,
  createMacosAttachmentInspector,
  detachMacosManagedImage,
} from './macos-attachment-inspector.js';
import type { MacosManagedProjectRecord } from './macos-managed-project-record.js';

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
  'hdid-pid': z.number().int().positive().max(2_147_483_647).optional(),
});
const imageRegistry = z.object({ images: boundedArray(128).pipe(z.array(attachedImage)) });
const volumeInfo = z.object({
  DeviceIdentifier: diskIdentifier,
  FilesystemType: z.literal('apfs'),
  MountPoint: z.string().max(4096),
  VolumeUUID: volumeUuid,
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
}

export interface OwnedMacosAttachment extends MacosAttachmentLocation {
  readonly backingOwner: string;
}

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
  constructor(readonly admission: MacosManagedAdmission) {
    super('managed macOS project attachment release is unconfirmed');
  }
}

/** The OS may have attached the image. A fresh observation must precede any cleanup. */
export class MacosManagedAttachmentUnconfirmed extends HostDeniedError {
  constructor(readonly attachment: MacosAttachmentLocation | undefined) {
    super('managed macOS project attachment could not be confirmed');
  }
}

function withAttachmentCustody(native: MacosManagedAdmission): MacosManagedAdmission {
  const admission: MacosManagedAdmission = {
    ...native,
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

async function observe(
  origin: MacosAttachmentLocation,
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
  const registry = imageRegistry.parse(images).images;
  const matches = registry.filter((row) => row['image-path'] === origin.imagePath);
  const matched = matches[0];
  if (matches.length !== 1 || matched === undefined) throw refused();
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
    volume.VolumeUUID.toLowerCase() !== origin.volumeUuid.toLowerCase() ||
    macosAttachmentIdentity(image) !== origin.imageIdentity ||
    macosAttachmentIdentity(mount) !== origin.mountIdentity ||
    !image.isFile() ||
    image.nlink !== 1n ||
    !mount.isDirectory() ||
    image.dev === mount.dev
  )
    throw refused();
  return matched['hdid-pid'];
}

export const MANAGED_MACOS_IMAGE = 'project.sparseimage';
export const MANAGED_MACOS_MOUNT = 'volume';

export interface MountedMacosManagedProject {
  readonly attachment: OwnedMacosAttachment;
  /** Join all admitted users before closing. An unconfirmed detach retains custody for retry. */
  close(): Promise<void>;
}

/** Use within the record's exclusive scope. Existing mounts need recovery and cannot supply fresh custody. */
export async function attachEnrolledMacosProject(
  record: MacosManagedProjectRecord,
  native: NativeProcessController,
  callerSignal: AbortSignal,
): Promise<MountedMacosManagedProject> {
  const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(8_000)]);
  signal.throwIfAborted();
  const saved = await record.read();
  if (saved === undefined || process.platform !== 'darwin') throw refused();
  const imagePath = join(record.directory, MANAGED_MACOS_IMAGE);
  const mountPath = join(record.directory, MANAGED_MACOS_MOUNT);
  const checkPermissions = checkedPermissionStateSync();
  const observeBacking = await macosImageBackingObserver();
  if (checkPermissions === undefined || observeBacking === undefined) throw refused();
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
  let attaching = false;
  let observed: MacosAttachmentLocation | undefined;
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
    signal.throwIfAborted();
    const file = await fileIdentity();
    phase = 'mountpoint';
    const mountBefore = await lstat(mountPath, { bigint: true });
    if (
      !mountBefore.isDirectory() ||
      mountBefore.uid !== operator ||
      mountBefore.dev !== file.dev ||
      (mountBefore.mode & 0o7777n) !== 0o700n
    )
      throw refused();
    const entries = await opendir(mountPath, { bufferSize: 1 });
    try {
      if ((await entries.read()) !== null) throw refused();
    } finally {
      await entries.close();
    }
    const registry = imageRegistry.parse(await inspector.images(signal));
    phase = 'attachment registry';
    if (
      registry.images.some(
        (row) =>
          row['image-path'] === imagePath ||
          row['system-entities'].some((entry) => entry['mount-point'] === mountPath),
      )
    )
      throw refused();
    await record.verify();
    await fileIdentity();
    if (
      macosAttachmentIdentity(await lstat(mountPath, { bigint: true })) !==
      macosAttachmentIdentity(mountBefore)
    )
      throw refused();
    signal.throwIfAborted();
    attaching = true;
    const attached = attachmentEntities.parse(
      await attachMacosManagedImage(native, imagePath, mountPath, signal),
    );
    const mounted = attached['system-entities'].filter(
      (entry) => entry['mount-point'] !== undefined,
    );
    const entity = mounted[0];
    if (mounted.length !== 1 || entity?.['mount-point'] !== mountPath) throw refused();
    const mountNow = await lstat(mountPath, { bigint: true });
    const location: MacosAttachmentLocation = Object.freeze({
      imagePath,
      mountPath,
      imageIdentity: saved.imageIdentity,
      volumeUuid: saved.volumeUuid,
      mountedDevice: entity['dev-entry'],
      mountIdentity: macosAttachmentIdentity(mountNow),
    });
    observed = location;
    const openedBy = await observe(location, inspector, signal);
    const backingOwner = await assertBackingOwner(observeBacking, image, openedBy);
    const attachment: OwnedMacosAttachment = Object.freeze({ ...location, backingOwner });
    await fileIdentity();
    await record.verify();
    signal.throwIfAborted();

    let cleanup: Promise<void> | undefined;
    const close = async () => {
      await record.verify();
      await fileIdentity();
      const deadline = AbortSignal.timeout(8_000);
      const stillAttached = async () => {
        const current = imageRegistry.parse(await inspector.images(deadline));
        return current.images.some(
          (row) =>
            row['image-path'] === imagePath ||
            row['system-entities'].some(
              (entry) =>
                entry['mount-point'] === mountPath ||
                entry['dev-entry'] === attachment.mountedDevice,
            ),
        );
      };
      if (await stillAttached()) {
        const currentOwner = await observe(attachment, inspector, deadline);
        if (
          currentOwner !== openedBy ||
          (await assertBackingOwner(observeBacking, image, currentOwner)) !== backingOwner
        )
          throw refused();
        await record.verify();
        await detachMacosManagedImage(native, attachment.mountedDevice, deadline);
      }
      if (await stillAttached()) throw refused();
      if (
        macosAttachmentIdentity(await lstat(mountPath, { bigint: true })) !==
        macosAttachmentIdentity(mountBefore)
      )
        throw refused();
      await record.verify();
      await image.close();
    };
    return {
      attachment,
      close() {
        cleanup ??= close().catch(() => {
          cleanup = undefined;
          throw refused();
        });
        return cleanup;
      },
    };
  } catch {
    // A failed attach may still have left an image attached. Only a later verified recovery may detach it.
    await image.close().catch(() => undefined);
    if (attaching) throw new MacosManagedAttachmentUnconfirmed(observed);
    callerSignal.throwIfAborted();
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
    image = await open(
      expected.imagePath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    if (macosAttachmentIdentity(await image.stat({ bigint: true })) !== expected.imageIdentity)
      throw refused();
    const originalOwner = await assertBackingOwner(
      observeBacking,
      image,
      await observe(expected, inspector, work),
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
    });
    native = acquired === undefined ? undefined : withAttachmentCustody(acquired);
    work.throwIfAborted();
    if (native === undefined) return undefined;
    const currentOwner = await assertBackingOwner(
      observeBacking,
      image,
      await observe(expected, inspector, work),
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
