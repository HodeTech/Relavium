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
const attachedImage = z.object({
  'image-path': z.string().max(4096),
  'system-entities': z
    .array(
      z.object({
        'mount-point': z.string().max(4096).optional(),
        'dev-entry': z
          .string()
          .regex(/^\/dev\/disk[0-9]+(?:s[0-9]+)*$/u)
          .max(64),
      }),
    )
    .max(32),
});
const imageRegistry = z.object({ images: z.array(attachedImage).max(128) });
const volumeInfo = z.object({
  DeviceIdentifier: diskIdentifier,
  FilesystemType: z.literal('apfs'),
  MountPoint: z.string().max(4096),
  VolumeUUID: volumeUuid,
});

/** State from an explicit managed enrollment, already opened under the project's owner. */
export interface ManagedMacosAttachmentRecord {
  readonly imagePath: string;
  readonly imageIdentity: string;
  readonly mountPath: string;
  readonly volumeUuid: string;
}

/** Decoded output of the host's bounded hdiutil and diskutil observations. */
export interface MacosAttachmentInspector {
  images(): Promise<unknown>;
  volume(mountPath: string): Promise<unknown>;
}

export function macosAttachmentIdentity(value: Pick<BigIntStats, 'dev' | 'ino' | 'birthtimeNs'>) {
  return `${value.dev}:${value.ino}:${value.birthtimeNs}`;
}

function refused(): HostDeniedError {
  return new HostDeniedError('managed macOS project attachment is unavailable');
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
  record: ManagedMacosAttachmentRecord,
  inspector: MacosAttachmentInspector,
  signal: AbortSignal | undefined,
) {
  signal?.throwIfAborted();
  const images = await inspector.images();
  signal?.throwIfAborted();
  const rawVolume = await inspector.volume(record.mountPath);
  signal?.throwIfAborted();
  const image = await lstat(record.imagePath, { bigint: true });
  const mount = await lstat(record.mountPath, { bigint: true });
  signal?.throwIfAborted();
  const registry = imageRegistry.parse(images).images;
  const matches = registry.filter((row) => row['image-path'] === record.imagePath);
  const matched = matches[0];
  if (matches.length !== 1 || matched === undefined) throw refused();
  const mounted = matched['system-entities'].filter((row) => row['mount-point'] !== undefined);
  const entity = mounted[0];
  const volume = volumeInfo.parse(rawVolume);
  const device = `/dev/${volume.DeviceIdentifier}`;
  const claims = registry.flatMap((row) =>
    row['system-entities'].filter(
      (entry) => entry['mount-point'] === record.mountPath || entry['dev-entry'] === device,
    ),
  );
  if (
    mounted.length !== 1 ||
    claims.length !== 1 ||
    entity?.['mount-point'] !== record.mountPath ||
    entity['dev-entry'] !== device ||
    volume.MountPoint !== record.mountPath ||
    volume.VolumeUUID.toLowerCase() !== record.volumeUuid.toLowerCase() ||
    macosAttachmentIdentity(image) !== record.imageIdentity ||
    !image.isFile() ||
    image.nlink !== 1n ||
    !mount.isDirectory() ||
    image.dev === mount.dev
  )
    throw refused();
  return { device, mountIdentity: macosAttachmentIdentity(mount) };
}

/** Verify the OS mapping on both sides of native acquisition. The caller still owns the attachment. */
export async function openVerifiedMacosManagedAdmission(
  record: ManagedMacosAttachmentRecord,
  paths: {
    readonly checkout: string;
    readonly view: string;
    readonly protected: readonly string[];
  },
  inspector: MacosAttachmentInspector,
  signal?: AbortSignal,
): Promise<MacosManagedAdmission | undefined> {
  if (process.platform !== 'darwin') return undefined;
  const expected = { ...record };
  if (
    !canonicalPath(expected.imagePath) ||
    !canonicalPath(expected.mountPath) ||
    !volumeUuid.safeParse(expected.volumeUuid).success
  )
    throw refused();
  let native: MacosManagedAdmission | undefined;
  try {
    const before = await observe(expected, inspector, signal);
    native = await openMacosManagedAdmission({
      imagePath: expected.imagePath,
      imageIdentity: expected.imageIdentity,
      mountPath: expected.mountPath,
      mountedDevice: before.device,
      mountIdentity: before.mountIdentity,
      checkout: paths.checkout,
      view: paths.view,
      protectedPaths: paths.protected,
    });
    if (native === undefined) return undefined;
    const after = await observe(expected, inspector, signal);
    if (
      before.device !== after.device ||
      before.mountIdentity !== after.mountIdentity ||
      !(await native.recheck())
    )
      throw refused();
    signal?.throwIfAborted();
    return native;
  } catch {
    await native?.release();
    signal?.throwIfAborted();
    throw refused();
  }
}
