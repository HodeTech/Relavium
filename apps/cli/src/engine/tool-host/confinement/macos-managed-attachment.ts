import type { BigIntStats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';

import { HostDeniedError } from '../errors.js';
import { openMacosManagedAdmission, type MacosManagedAdmission } from '../fs-native-metadata.js';

const diskIdentifier = z
  .string()
  .regex(/^disk[0-9]+(?:s[0-9]+)+$/u)
  .max(59);
const volumeUuid = z.string().uuid();
const boundedArray = (limit: number) =>
  z.custom<unknown[]>((value) => Array.isArray(value) && value.length <= limit);
const attachedImage = z.object({
  'image-path': z.string().max(4096),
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
export interface OwnedMacosAttachment {
  readonly imagePath: string;
  readonly imageIdentity: string;
  readonly mountPath: string;
  readonly volumeUuid: string;
  readonly mountedDevice: string;
  readonly mountIdentity: string;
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

/** The attachment owner keeps custody until disposing this handle has succeeded. */
export class MacosAttachmentReleaseUnconfirmed extends HostDeniedError {
  constructor(readonly admission: MacosManagedAdmission) {
    super('managed macOS project attachment release is unconfirmed');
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
  origin: OwnedMacosAttachment,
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
  try {
    await observe(expected, inspector, work);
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
    await observe(expected, inspector, work);
    if (!(await native.recheck())) throw refused();
    work.throwIfAborted();
    return native;
  } catch {
    await native?.release();
    signal?.throwIfAborted();
    throw refused();
  }
}
