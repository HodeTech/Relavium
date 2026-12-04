import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import { isWithinFsRoot } from '../fs-policy.js';
import { checkedPermissionStateSync } from '../fs-native-metadata.js';
import { isProtectedPath } from '../fs.js';
import { createMacosManagedImage, verifyMacosManagedImage } from './macos-attachment-inspector.js';
import {
  attachEnrolledMacosProject,
  attachProvisioningMacosProject,
  macosAttachmentIdentity,
  MANAGED_MACOS_IMAGE,
  type OwnedMacosAttachment,
} from './macos-managed-attachment.js';
import {
  MacosAttachmentReceiptUnconfirmed,
  MacosEnrollmentUnconfirmed,
  type MacosEnrollmentApproval,
  type MacosManagedEnrollment,
  type MacosManagedProjectRecord,
  withMacosManagedProjectOutcome,
} from './macos-managed-project-record.js';

export class MacosManagedCheckoutError extends HostDeniedError {}

function unavailable(message: string) {
  return new MacosManagedCheckoutError(message);
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    (error: unknown) => {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
        return false;
      throw error;
    },
  );
}

/** Read the exact selection for presentation to the operator. It does not allocate storage. */
export async function prepareMacosManagedEnrollment(input: {
  readonly source: string;
  readonly revision: string;
  readonly mount: string;
  readonly imageSizeMiB: number;
  readonly privateVolumeOnly?: true;
}): Promise<MacosEnrollmentApproval> {
  if (process.platform !== 'darwin') throw unavailable('Managed enrollment requires macOS.');
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(input.revision))
    throw unavailable('Choose the full Git commit ID for the managed checkout.');
  if (
    !Number.isInteger(input.imageSizeMiB) ||
    input.imageSizeMiB < 128 ||
    input.imageSizeMiB > 2048
  )
    throw unavailable('Choose a disk size from 128 to 2,048 MiB.');
  const [source, mount] = await Promise.all([realpath(input.source), realpath(input.mount)]).catch(
    () => {
      throw unavailable('Choose an existing Git source and an empty mount directory.');
    },
  );
  if (
    isProtectedPath(mount) ||
    isProtectedPath(dirname(mount)) ||
    isWithinFsRoot(source, mount) ||
    isWithinFsRoot(mount, source)
  )
    throw unavailable('Choose a private mount directory separate from the original checkout.');
  const [sourceStat, metadata, mountStat, parent, contents] = await Promise.all([
    lstat(source, { bigint: true }),
    lstat(join(source, '.git'), { bigint: true }),
    lstat(mount, { bigint: true }),
    lstat(dirname(mount), { bigint: true }),
    readdir(mount),
  ]).catch(() => {
    throw unavailable('The Git source or mount directory could not be inspected.');
  });
  const operator = BigInt(process.geteuid?.() ?? -1);
  if (
    !sourceStat.isDirectory() ||
    !metadata.isDirectory() ||
    sourceStat.uid !== operator ||
    !mountStat.isDirectory() ||
    !parent.isDirectory() ||
    mountStat.uid !== operator ||
    parent.uid !== operator ||
    mountStat.dev !== parent.dev ||
    contents.length !== 0 ||
    (mountStat.mode & 0o7077n) !== 0n ||
    (parent.mode & 0o7077n) !== 0n
  )
    throw unavailable(
      'The mount and its parent must be private directories owned by you. The mount must be empty.',
    );
  return Object.freeze({
    source,
    revision: input.revision,
    sourceIdentity: macosAttachmentIdentity(sourceStat),
    imageSizeMiB: input.imageSizeMiB,
    ...(input.privateVolumeOnly === true ? { privateVolumeOnly: true } : {}),
    mount: Object.freeze({
      path: mount,
      parentIdentity: macosAttachmentIdentity(parent),
      directoryIdentity: macosAttachmentIdentity(mountStat),
    }),
  });
}

/** Called only after the operator confirms the displayed source, revision, destination and size. */
export async function provisionMacosManagedCheckout(input: {
  readonly home: string;
  readonly name: string;
  readonly approval: MacosEnrollmentApproval;
  readonly native: NativeProcessController;
  readonly signal: AbortSignal;
}): Promise<MacosManagedEnrollment> {
  const { home, name, approval, native, signal } = input;
  const purpose = approval.privateVolumeOnly === true ? 'current-project' : 'checkout';
  signal.throwIfAborted();
  if (
    resolve(approval.source) !== approval.source ||
    resolve(approval.mount.path) !== approval.mount.path
  )
    throw unavailable('The approved checkout paths could not be verified.');
  const provision = async (record: MacosManagedProjectRecord) => {
    if (record.supportsCheckout !== true || record.openMountRoute === undefined)
      throw unavailable('This macOS installation cannot prepare a managed checkout.');
    const enrolled = await record.read();
    if (
      purpose === 'current-project' &&
      enrolled?.source === approval.source &&
      enrolled.revision === approval.revision &&
      enrolled.mount?.path === approval.mount.path
    )
      return enrolled;
    if (enrolled !== undefined) throw unavailable('A managed checkout already uses this name.');
    const previous = await record.readApproval();
    if (previous === undefined) {
      signal.throwIfAborted();
      await record.approveProvisioning(approval);
    } else if (
      JSON.stringify(previous) !==
      JSON.stringify({
        source: approval.source,
        revision: approval.revision,
        mount: approval.mount,
        sourceIdentity: approval.sourceIdentity,
        ...(approval.privateVolumeOnly === true ? { privateVolumeOnly: true } : {}),
        imageSizeMiB: approval.imageSizeMiB,
      })
    ) {
      throw unavailable('This managed project name already has a different approved request.');
    }
    await record.verifyMountClaim(approval.mount);
    const attachment = await record.readAttachment();
    if (attachment?.phase === 'detached' && attachment.facts.checkoutIdentity !== undefined)
      return record.finishProvisioning();
    if ((await record.readProvisioning()) === undefined) {
      const image = join(record.directory, MANAGED_MACOS_IMAGE);
      const route = await record.openMountRoute(approval.mount);
      const verifyRoute = async () => {
        await record.verify();
        if (!(await route.recheck('unmounted')))
          throw unavailable('The approved mount could not be verified.');
        const source = await lstat(approval.source, { bigint: true });
        if (!source.isDirectory() || macosAttachmentIdentity(source) !== approval.sourceIdentity)
          throw unavailable('The approved Git source changed.');
        signal.throwIfAborted();
      };
      const beforeSpawn = async () => {
        await verifyRoute();
        if (await exists(image))
          throw unavailable('An image already occupies the requested allocation.');
      };
      let imageIdentity: string;
      try {
        await verifyRoute();
        const wasStarted = await record.imageAllocationStarted();
        if (!wasStarted) await record.beginImageAllocation(beforeSpawn);
        const work = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
        if (!(await exists(image))) {
          if (wasStarted) throw new MacosEnrollmentUnconfirmed();
          let dispatched = false;
          try {
            await createMacosManagedImage(
              native,
              image,
              approval.imageSizeMiB,
              work,
              beforeSpawn,
              () => {
                dispatched = true;
              },
            );
          } catch (cause) {
            if (!dispatched)
              await record.recordImageNotStarted(async () => {
                if (!(await route.recheck('unmounted')) || (await exists(image)))
                  throw new MacosEnrollmentUnconfirmed();
              });
            throw cause;
          }
        }
        const backing = await open(
          image,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const verified = await backing.stat({ bigint: true });
          const maximum = BigInt(approval.imageSizeMiB) * 1024n * 1024n;
          imageIdentity = macosAttachmentIdentity(verified);
          if (
            !verified.isFile() ||
            verified.nlink !== 1n ||
            verified.size === 0n ||
            verified.size > maximum ||
            verified.uid !== BigInt(process.geteuid?.() ?? -1) ||
            macosAttachmentIdentity(await lstat(image, { bigint: true })) !== imageIdentity
          )
            throw unavailable('The newly created image could not be verified.');
          await verifyMacosManagedImage(native, image, approval.imageSizeMiB, work);
          if (macosAttachmentIdentity(await lstat(image, { bigint: true })) !== imageIdentity)
            throw new MacosEnrollmentUnconfirmed();
          await backing.chmod(0o600);
          const permission = checkedPermissionStateSync();
          if (permission === undefined)
            throw unavailable('The new image permissions could not be verified.');
          permission(backing.fd, image, true);
        } finally {
          await backing.close();
        }
        await verifyRoute();
      } finally {
        route.release();
      }
      await record.beginProvisioning({
        source: approval.source,
        revision: approval.revision,
        mount: approval.mount,
        imageIdentity,
        approval,
      });
    }
    const mounted = await attachProvisioningMacosProject(record, native, signal);
    await mounted.close();
    return record.finishProvisioning();
  };
  const result = await withMacosManagedProjectOutcome(home, name, true, provision, purpose);
  if (result === undefined)
    throw unavailable('Managed enrollment is unavailable on this installation.');
  if (!result.attachmentReleased) throw new MacosAttachmentReceiptUnconfirmed();
  if (!result.leaseReleased) throw new MacosEnrollmentUnconfirmed();
  return result.value;
}

/** Keep the managed checkout mounted for the owning chat and its entered work. */
export async function withMacosManagedCheckout<T>(
  input: {
    readonly home: string;
    readonly name: string;
    readonly native: NativeProcessController;
    readonly signal: AbortSignal;
    readonly purpose?: 'current-project';
  },
  use: (cwd: string, attachment: OwnedMacosAttachment) => Promise<T>,
): Promise<({ readonly value: T } | { readonly error: unknown }) & { readonly released: boolean }> {
  const { home, name, native, signal } = input;
  signal.throwIfAborted();
  const useCheckout = async (record: MacosManagedProjectRecord) => {
    const saved = await record.read();
    if (saved?.mount === undefined || saved.checkoutIdentity === undefined)
      throw unavailable('This name has no verified managed checkout.');
    await record.verifyMountClaim(saved.mount);
    const attached = await attachEnrolledMacosProject(record, native, signal);
    const chat = await attached
      .withAttachment((attachment) => use(join(attachment.mountPath, 'checkout'), attachment))
      .then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
    const released = await attached.close().then(
      () => true,
      () => false,
    );
    return { ...chat, released };
  };
  const result = await withMacosManagedProjectOutcome(
    home,
    name,
    false,
    useCheckout,
    input.purpose,
  );
  if (result === undefined)
    throw unavailable('No enrolled managed checkout is available with this name.');
  return {
    ...result.value,
    released: result.value.released && result.attachmentReleased && result.leaseReleased,
  };
}
