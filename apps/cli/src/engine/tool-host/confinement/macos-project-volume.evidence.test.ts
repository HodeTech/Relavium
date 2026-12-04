import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { constants, fstatSync, lstatSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  symlink,
  truncate,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { BUILTIN_TOOLS, createToolRegistry, ToolCommandStoppedError } from '@relavium/core';
import {
  createClient,
  createEffectJournalPort,
  createEffectJournalStore,
  runMigrations,
} from '@relavium/db';
import type { EffectCorrelation, ManagedCommandProgress } from '@relavium/shared';
import { expect, it } from 'vitest';
import { z } from 'zod';

import { ApprovalCache, buildTurnPolicy } from '../../../chat/chat-mode.js';
import { createNativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import { createNodeFsCapability } from '../fs.js';
import { createFsPathPolicy } from '../fs-policy.js';
import { createNodeGitReadCapability } from '../git-read.js';
import { createNodeProcessCapability } from '../process.js';
import {
  claimMacosProjectDirectory,
  loadNativeMetadataProtocol,
  macosImageBackingObserver,
  openMacosManagedAdmission,
  type MacosManagedAdmission,
  type MacosManagedAdmissionRequest,
} from '../fs-native-metadata.js';
import { createMacosAttachmentInspector } from './macos-attachment-inspector.js';
import {
  attachEnrolledMacosProject,
  attachProvisioningMacosProject,
  macosAttachmentIdentity as identity,
  MacosAttachmentReleaseUnconfirmed,
  MacosManagedAttachmentBusy,
  MacosManagedAttachmentUnconfirmed,
  MANAGED_MACOS_IMAGE,
  MANAGED_MACOS_MOUNT,
  openVerifiedMacosManagedAdmission,
} from './macos-managed-attachment.js';
import { exerciseManagedDispatch } from './macos-managed-dispatch.test-support.js';
import {
  prepareMacosManagedEnrollment,
  provisionMacosManagedCheckout,
} from './macos-managed-enrollment.js';
import {
  MacosAttachmentReceiptUnconfirmed,
  withMacosManagedProjectRecord,
  type MacosCommandViewReceipt,
} from './macos-managed-project-record.js';
import { createSessionConfinement } from './provider.js';

// Fixed, disposable workload. This profile and fixture never receive a user command or path.
const seatbelt = `
(version 1)
(deny default)
(allow process-exec* (literal "/usr/bin/awk") (literal "/usr/bin/true"))
(allow file-read-data (literal "/"))
(allow file-read* (subpath (param "VIEW")))
(allow file-write* (subpath (param "VIEW")))
(deny file-link network*)
`;

// The executable inspects only the fixture directory descriptor explicitly passed as fd 3.
const mountProbeSource = String.raw`
#include <stdio.h>
#include <string.h>
#include <sys/mount.h>

int main(void) {
    struct statfs mount;
    if (fstatfs(3, &mount) != 0 || !(mount.f_flags & MNT_LOCAL) ||
        strcmp(mount.f_fstypename, "apfs") != 0) return 1;
    printf("%s\n%d:%d\n", mount.f_mntfromname, mount.f_fsid.val[0], mount.f_fsid.val[1]);
    return 0;
}
`;

const volumeInfo = z.object({
  DeviceIdentifier: z.string().regex(/^disk\d+s\d+$/u),
  FilesystemType: z.literal('apfs'),
  VolumeUUID: z.string().uuid(),
  APFSPhysicalStores: z.tuple([
    z.object({ APFSPhysicalStore: z.string().regex(/^disk\d+s\d+$/u) }),
  ]),
});

const imageList = z.object({
  images: z.array(z.object({ 'image-path': z.string() }).passthrough()),
});
const attachedImage = z.object({
  'image-path': z.string(),
  'hdid-pid': z.number().int().nonnegative().optional(),
  'system-entities': z.array(
    z.object({
      'mount-point': z.string().optional(),
      'dev-entry': z.string().regex(/^\/dev\/disk\d+(?:s\d+)*$/u),
      'content-hint': z.string().optional(),
    }),
  ),
});

const fixtureInput = 'relavium-fixture\n';
const fixtureOutput = 'generated\n';
const replacementOutput = 'replacement\n';
const admissionResult = z.object({
  entries: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
const measuredAdmissionResult = admissionResult.extend({
  fullReadMs: z.number().nonnegative(),
  inventoryP95Ms: z.number().nonnegative(),
});

function refusesAdmission(error: unknown, reason: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 1 &&
    'stderr' in error &&
    typeof error.stderr === 'string' &&
    error.stderr.trim() === reason
  );
}

function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round((sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0) * 100) / 100;
}

async function releaseWithFixtureCustody(admission: MacosManagedAdmission | undefined) {
  if (admission === undefined) return;
  try {
    await admission.release();
  } catch (error) {
    if (error instanceof MacosAttachmentReleaseUnconfirmed) throw error;
    throw new MacosAttachmentReleaseUnconfirmed(admission);
  }
}

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_MACOS_PROJECT_VOLUME'] !== '1')(
  'exercises mounted project identity, a private command, and checked macOS publication',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-project-volume-')));
    const mountpoint = join(root, 'volume');
    const managedParent = join(root, 'managed-checkout');
    const registeredMount = join(managedParent, MANAGED_MACOS_MOUNT);
    let registeredIdentity: string | undefined;
    const provisionedMount = join(root, 'provisioned-volume');
    let provisionedIdentity: string | undefined;
    const interruptedMount = join(root, 'interrupted-volume');
    let interruptedIdentity: string | undefined;
    const home = join(root, 'operator');
    const seed = join(root, 'seed');
    const checkout = join(mountpoint, 'checkout');
    const view = join(mountpoint, 'view');
    const image = join(root, 'project.sparseimage');
    const secondImage = join(root, 'second.sparseimage');
    const mountProbe = join(root, 'observe-mount');
    const admissionProbe = join(root, 'observe-inputs');
    const hostDevice = (await lstat(root, { bigint: true })).dev;
    const signal = AbortSignal.timeout(105_000);
    const ownedImages = new Map<string, string>();
    const pins: FileHandle[] = [];
    const releasePins = async () => {
      const results = await Promise.allSettled(pins.splice(0).map((handle) => handle.close()));
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('A disposable project descriptor did not close.');
    };
    const env = {
      HOME: home,
      TMPDIR: root,
      PATH: '/usr/bin:/bin',
      LANG: 'C',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
    };
    const run = (
      program: string,
      args: readonly string[],
      cwd = root,
      input?: string,
      timeout = 8_000,
    ) =>
      execFileSync(program, args, {
        cwd,
        env,
        input,
        encoding: 'utf8',
        timeout,
        maxBuffer: 131_072,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    const hdiutil = (...args: string[]) => run('/usr/bin/hdiutil', args);
    const git = (cwd: string, ...args: string[]) => run('/usr/bin/git', args, cwd).trim();
    const decodePlist = (input: string): unknown =>
      JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', '-'], root, input));
    const inspectMount = () =>
      volumeInfo.parse(decodePlist(run('/usr/sbin/diskutil', ['info', '-plist', mountpoint])));
    const inspectionProcesses = createNativeProcessController();
    const inspector = createMacosAttachmentInspector(inspectionProcesses);
    const attachedImages = () =>
      imageList
        .parse(decodePlist(hdiutil('info', '-plist')))
        .images.filter((row) => ownedImages.has(row['image-path']))
        .map((row) => attachedImage.parse(row));
    const checkBacking = async (path: string) => {
      const existing = await lstat(path, { bigint: true });
      if (!existing.isFile() || identity(existing) !== ownedImages.get(path))
        throw new Error('The fixture backing image identity changed.');
    };
    const bindMount = async (path: string) => {
      await checkBacking(path);
      const image = attachedImages().find((row) => row['image-path'] === path);
      const entities = image?.['system-entities'] ?? [];
      const mounted = entities.filter((entry) => entry['mount-point'] === mountpoint);
      const facts = inspectMount();
      const directory = await lstat(mountpoint, { bigint: true });
      const store = '/dev/' + facts.APFSPhysicalStores[0].APFSPhysicalStore;
      const disk = store.slice(0, store.lastIndexOf('s'));
      if (
        mounted.length !== 1 ||
        mounted[0]?.['dev-entry'] !== `/dev/${facts.DeviceIdentifier}` ||
        !entities.some((entry) => entry['dev-entry'] === store) ||
        !entities.some(
          (entry) =>
            entry['dev-entry'] === disk && entry['content-hint'] === 'GUID_partition_scheme',
        ) ||
        !directory.isDirectory() ||
        directory.dev === hostDevice
      )
        throw new Error('The mounted device does not belong to the fixture image.');
      return { facts, directory, disk };
    };

    // Legacy fixture transition for disposable hosts. Platform qualification
    // cannot rely on this device-name cleanup for managed teardown.
    const detach = async () => {
      for (const row of attachedImages()) {
        const path = row['image-path'];
        const entities = row['system-entities'];
        if (
          entities.every(
            (entry) => lstatSync(entry['dev-entry'], { throwIfNoEntry: false }) === undefined,
          )
        )
          continue;
        const mounted = entities.filter((entry) => entry['mount-point'] !== undefined);
        const local = mounted.find((entry) => entry['mount-point'] === mountpoint);
        if (mounted.length !== 1 || local === undefined)
          throw new Error('Unexpected fixture mount path.');
        const current = await bindMount(path);
        run('/usr/bin/hdiutil', ['detach', current.disk], root, undefined, 20_000);
      }
      if ((await lstat(mountpoint, { bigint: true })).dev !== hostDevice)
        throw new Error('An unverified attachment occupies the fixture mountpoint.');
    };
    const createImage = async (path: string) => {
      run(
        '/usr/bin/hdiutil',
        [
          'create',
          '-size',
          '128m',
          '-fs',
          'APFS',
          '-type',
          'SPARSE',
          '-volname',
          'RelaviumFixture',
          path,
        ],
        root,
        undefined,
        25_000,
      );
      await chmod(path, 0o600);
      ownedImages.set(path, identity(await lstat(path, { bigint: true })));
    };
    const attach = async (path: string) => {
      await checkBacking(path);
      if (
        (await lstat(mountpoint, { bigint: true })).dev !== hostDevice ||
        (await readdir(mountpoint)).length !== 0
      )
        throw new Error('Expected an empty underlying mountpoint.');
      hdiutil(
        'attach',
        '-nobrowse',
        '-noautoopen',
        '-owners',
        'on',
        '-mountpoint',
        mountpoint,
        path,
      );
      return bindMount(path);
    };

    await mkdir(mountpoint, { mode: 0o700 });
    const failures: unknown[] = [];
    try {
      for (const fault of ['abort', 'stdout', 'stderr'] as const) {
        const observation = new AbortController();
        const observationCancelled = new Error('Fixture stopped an active OS observer.');
        const watchdog = AbortSignal.timeout(3_000);
        const observationSignal = AbortSignal.any([observation.signal, watchdog]);
        const closeDeadline = new Promise<never>((_, reject) => {
          watchdog.addEventListener(
            'abort',
            () => reject(new Error('The fixture observer did not close in time.')),
            { once: true },
          );
        });
        let stopRequests = 0;
        let liveAtFault = false;
        let closed = false;
        let childClosed: () => void = () => undefined;
        let stopFixtureChild: () => void = () => undefined;
        let allowOwnerClose: () => void = () => undefined;
        const physicalClose = new Promise<void>((resolve) => {
          childClosed = resolve;
        });
        const ownerGate = new Promise<void>((resolve) => {
          allowOwnerClose = resolve;
        });
        const interruptedInspector = createMacosAttachmentInspector({
          ...inspectionProcesses,
          async reserve(kind) {
            const reservation = await inspectionProcesses.reserve(kind);
            return {
              ...reservation,
              bindChild(child) {
                reservation.bindChild(child);
                stopFixtureChild = () => {
                  child.kill('SIGKILL');
                };
                child.on('close', () => {
                  closed = true;
                  childClosed();
                });
                queueMicrotask(() => {
                  liveAtFault = child.exitCode == null && child.signalCode == null;
                  if (fault === 'abort') observation.abort(observationCancelled);
                  else {
                    const stream: unknown = Reflect.get(child, fault);
                    if (!(stream instanceof Readable)) {
                      observation.abort(new Error('The fixture observer stream was missing.'));
                      return;
                    }
                    stream.destroy(new Error('Fixture observer stream failed.'));
                  }
                });
              },
              stop() {
                stopRequests++;
                return reservation.stop();
              },
              whenClosed: reservation.whenClosed.then(() => ownerGate),
            };
          },
        });
        let settled = false;
        const inspection = interruptedInspector.images(observationSignal).finally(() => {
          settled = true;
        });
        const outcome =
          fault === 'abort'
            ? expect(inspection).rejects.toBe(observationCancelled)
            : expect(inspection).rejects.toThrow(
                'managed macOS project attachment observation failed',
              );
        try {
          await Promise.race([physicalClose, closeDeadline]);
          await new Promise<void>((done) => setImmediate(done));
          expect(liveAtFault).toBe(true);
          expect(stopRequests).toBeGreaterThan(0);
          expect(settled).toBe(false);
        } finally {
          allowOwnerClose();
          if (!closed) stopFixtureChild();
          await outcome;
        }
      }

      await mkdir(home, { mode: 0o700 });
      await mkdir(seed, { mode: 0o700 });
      const source = join(root, 'observe-mount.c');
      await writeFile(source, mountProbeSource, { mode: 0o600 });
      run('/usr/bin/clang', ['-Wall', '-Wextra', '-Werror', source, '-o', mountProbe]);
      run('/usr/bin/clang', [
        '-Wall',
        '-Wextra',
        '-Werror',
        '-O2',
        fileURLToPath(
          new URL(
            '../../../../../../tools/confinement-spike/macos-project-admission.c',
            import.meta.url,
          ),
        ),
        '-o',
        admissionProbe,
      ]);
      git(seed, 'init', '--quiet');
      await writeFile(join(seed, 'input.txt'), fixtureInput);
      git(seed, 'add', '--', 'input.txt');
      git(
        seed,
        '-c',
        'user.name=Relavium fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '--quiet',
        '-m',
        'known fixture',
      );
      const revision = git(seed, 'rev-parse', 'HEAD');

      const created = performance.now();
      await createImage(image);
      const imageCreationMs = performance.now() - created;
      await createImage(secondImage);
      await withMacosManagedProjectRecord(home, 'first', true, (record) =>
        createImage(join(record.directory, MANAGED_MACOS_IMAGE)),
      );
      const imageHandle = await open(
        image,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const backing = identity(await imageHandle.stat({ bigint: true }));
        const attaching = performance.now();
        const attached = await attach(image);
        const imageAttachMs = performance.now() - attaching;
        const mountRoot = attached.directory;

        const assertIdentity = async () => {
          signal.throwIfAborted();
          if (
            identity(await imageHandle.stat({ bigint: true })) !== backing ||
            identity(await lstat(image, { bigint: true })) !== backing ||
            identity(await lstat(mountpoint, { bigint: true })) !== identity(mountRoot)
          )
            throw new Error('The project volume identity changed.');
        };
        const recheckAttachment = async () => {
          const current = await bindMount(image);
          expect(current.facts).toEqual(attached.facts);
          await assertIdentity();
        };

        git(root, 'clone', '--quiet', '--no-checkout', '--no-local', '--', seed, checkout);
        git(checkout, 'checkout', '--quiet', '--detach', revision);
        expect(git(checkout, 'rev-parse', 'HEAD')).toBe(revision);
        expect((await lstat(checkout, { bigint: true })).dev).toBe(mountRoot.dev);
        expect(await readFile(join(checkout, 'input.txt'), 'utf8')).toBe(fixtureInput);

        await mkdir(view, { mode: 0o700 });
        run('/bin/cp', ['-c', join(checkout, 'input.txt'), join(view, 'input.txt')]);
        expect((await lstat(view, { bigint: true })).dev).toBe(mountRoot.dev);
        const selectedConfig = join(home, 'config.toml');
        const missingConfig = join(home, 'missing.toml');
        await writeFile(selectedConfig, 'fixture = true\n', { flag: 'wx', mode: 0o600 });
        const nativeRequest: MacosManagedAdmissionRequest = {
          imagePath: image,
          mountPath: mountpoint,
          mountedDevice: `/dev/${attached.facts.DeviceIdentifier}`,
          imageIdentity: backing,
          mountIdentity: identity(mountRoot),
          checkout: 'checkout',
          view: 'view',
          protectedPaths: [home, selectedConfig, missingConfig],
        };
        const helper = attachedImages().find((row) => row['image-path'] === image)?.['hdid-pid'];
        if (helper === undefined) throw new Error('Expected the image owner process.');
        const observeBacking = await macosImageBackingObserver();
        if (observeBacking === undefined) throw new Error('Expected native backing observer.');
        const backingOwner = await observeBacking(imageHandle.fd, helper);
        if (backingOwner === undefined) throw new Error('Expected the image owner backing proof.');
        expect(await observeBacking(imageHandle.fd, process.pid)).toBeUndefined();
        const attachment = {
          imagePath: image,
          imageIdentity: backing,
          mountPath: mountpoint,
          volumeUuid: attached.facts.VolumeUUID,
          mountedDevice: nativeRequest.mountedDevice,
          mountIdentity: nativeRequest.mountIdentity,
          backingOwner,
        };
        const admittedPaths = {
          checkout: nativeRequest.checkout,
          view: nativeRequest.view,
          protected: nativeRequest.protectedPaths,
        };
        const expectAttachmentRefusal = async (
          openAttachment: () => ReturnType<typeof openVerifiedMacosManagedAdmission>,
          cancelled?: Error,
        ) => {
          let unexpected: Awaited<ReturnType<typeof openVerifiedMacosManagedAdmission>>;
          try {
            unexpected = await openAttachment();
          } catch (error) {
            if (error instanceof MacosAttachmentReleaseUnconfirmed) throw error;
            if (cancelled !== undefined) expect(error).toBe(cancelled);
            else
              expect(error).toMatchObject({
                message: 'managed macOS project attachment is unavailable',
              });
            return;
          }
          await releaseWithFixtureCustody(unexpected);
          throw new Error('Expected the managed attachment to refuse.');
        };
        const addon = await loadNativeMetadataProtocol();
        const backingNative = addon.checkMacosImageBacking;
        if (backingNative === undefined)
          throw new Error('Expected the native image backing export.');
        try {
          delete addon.checkMacosImageBacking;
          expect(await macosImageBackingObserver()).toBeUndefined();
        } finally {
          addon.checkMacosImageBacking = backingNative;
        }
        const releaseNative = addon.releaseMacosManagedAdmission;
        if (releaseNative === undefined) throw new Error('The native release is missing.');
        let attachmentReads = 0;
        let attachmentReleases = 0;
        addon.releaseMacosManagedAdmission = (handle) => {
          attachmentReleases++;
          return releaseNative.call(addon, handle);
        };
        try {
          await expectAttachmentRefusal(() =>
            openVerifiedMacosManagedAdmission(
              attachment,
              admittedPaths,
              {
                ...inspector,
                async images(probeSignal) {
                  const snapshot = imageList.parse(await inspector.images(probeSignal));
                  if (++attachmentReads === 1) return snapshot;
                  const owned = snapshot.images.find((row) => row['image-path'] === image);
                  if (owned === undefined) throw new Error('Expected the owned fixture image.');
                  return { images: [...snapshot.images, { ...owned, 'image-path': secondImage }] };
                },
              },
              signal,
            ),
          );
          expect(attachmentReads).toBe(2);
          expect(attachmentReleases).toBe(1);
          const controller = new AbortController();
          const cancelled = new Error('Fixture attachment cancelled.');
          let cancellationReads = 0;
          await expectAttachmentRefusal(
            () =>
              openVerifiedMacosManagedAdmission(
                attachment,
                admittedPaths,
                {
                  ...inspector,
                  async images(probeSignal) {
                    if (++cancellationReads === 2) {
                      controller.abort(cancelled);
                      await new Promise<void>((done) => setImmediate(done));
                      expect(attachmentReleases).toBe(1);
                    }
                    return await inspector.images(probeSignal);
                  },
                },
                controller.signal,
              ),
            cancelled,
          );
          expect(cancellationReads).toBe(2);
          expect(attachmentReleases).toBe(2);
        } finally {
          addon.releaseMacosManagedAdmission = releaseNative;
        }
        let releaseAllowed = false;
        let releaseAttempts = 0;
        addon.releaseMacosManagedAdmission = (handle) => {
          releaseAttempts++;
          return releaseAllowed && releaseNative.call(addon, handle);
        };
        let retryable: MacosManagedAdmission | undefined;
        try {
          retryable = await openVerifiedMacosManagedAdmission(
            attachment,
            admittedPaths,
            inspector,
            signal,
          );
          if (retryable === undefined) throw new Error('Expected a retryable attachment lease.');
          const disposal = await Promise.allSettled([retryable.release(), retryable.release()]);
          for (const result of disposal) {
            expect(result.status).toBe('rejected');
            if (result.status === 'rejected') {
              expect(result.reason).toBeInstanceOf(MacosAttachmentReleaseUnconfirmed);
              expect(result.reason).toHaveProperty('admission', retryable);
            }
          }
          expect(releaseAttempts).toBe(1);
          expect(await retryable.recheck()).toBe(false);
          releaseAllowed = true;
          await releaseWithFixtureCustody(retryable);
          expect(releaseAttempts).toBe(2);
        } finally {
          releaseAllowed = true;
          addon.releaseMacosManagedAdmission = releaseNative;
          await releaseWithFixtureCustody(retryable);
        }
        for (const invalidAttachment of [
          { ...attachment, mountIdentity: '0:0:0' },
          { ...attachment, volumeUuid: '00000000-0000-4000-8000-000000000000' },
          { ...attachment, backingOwner: '1:1:1' },
        ]) {
          await expectAttachmentRefusal(() =>
            openVerifiedMacosManagedAdmission(invalidAttachment, admittedPaths, inspector, signal),
          );
        }
        const version = addon.macosManagedAdmissionVersion;
        if (version === undefined) throw new Error('The native admission revision is missing.');
        try {
          delete addon.macosManagedAdmissionVersion;
          expect(await openMacosManagedAdmission(nativeRequest)).toBeUndefined();
          for (const stale of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
            addon.macosManagedAdmissionVersion = () => stale;
            expect(await openMacosManagedAdmission(nativeRequest)).toBeUndefined();
            expect(
              await claimMacosProjectDirectory(root, attachment.imageIdentity),
            ).toBeUndefined();
            expect(await macosImageBackingObserver()).toBeUndefined();
          }
        } finally {
          addon.macosManagedAdmissionVersion = version;
        }
        const expectNativeRefusal = async (request: MacosManagedAdmissionRequest) => {
          let unexpected: Awaited<ReturnType<typeof openMacosManagedAdmission>>;
          try {
            unexpected = await openMacosManagedAdmission(request);
          } catch (error) {
            expect(error).toBeInstanceOf(HostDeniedError);
            expect(error).toHaveProperty(
              'message',
              'managed macOS project admission is unavailable',
            );
            return;
          }
          // Release even if an unexpected success would fail the assertion.
          await releaseWithFixtureCustody(unexpected);
          throw new Error('Expected the native admission adapter to refuse.');
        };
        for (const request of [
          { ...nativeRequest, mountIdentity: '0:0:0' },
          { ...nativeRequest, imageIdentity: '0:0:0' },
          { ...nativeRequest, protectedPaths: [join(view, 'missing')] },
          { ...nativeRequest, protectedPaths: Array<string>(129).fill(home) },
          { ...nativeRequest, view: 'checkout' },
        ]) {
          await expectNativeRefusal(request);
        }
        const invalidated = await openMacosManagedAdmission(nativeRequest);
        if (invalidated === undefined)
          throw new Error('The native admission adapter is unavailable.');
        try {
          expect(await invalidated.recheck()).toBe(true);
          await writeFile(missingConfig, '{}\n', { flag: 'wx', mode: 0o600 });
          expect(await invalidated.prepareInputs()).toBe(false);
          await rm(missingConfig);
          expect(await invalidated.prepareInputs()).toBe(false);
          expect(await invalidated.recheck()).toBe(false);
        } finally {
          await releaseWithFixtureCustody(invalidated);
        }
        expect(await invalidated.recheck()).toBe(false);
        const nestedParent = join(mountpoint, 'private');
        await mkdir(nestedParent, { mode: 0o700 });
        await mkdir(join(nestedParent, 'view'), { mode: 0o700 });
        const nestedRequest = { ...nativeRequest, view: 'private/view' };
        const aclLease = await openMacosManagedAdmission(nestedRequest);
        if (aclLease === undefined) throw new Error('The native admission adapter is unavailable.');
        try {
          expect(await aclLease.recheck()).toBe(true);
          run('/bin/chmod', ['+a', 'everyone deny delete', nestedParent]);
          expect(await aclLease.recheck()).toBe(false);
          await expectNativeRefusal(nestedRequest);
        } finally {
          await releaseWithFixtureCustody(aclLease);
          run('/bin/chmod', ['-N', nestedParent]);
          await rm(nestedParent, { recursive: true });
        }
        const attributeLease = await openMacosManagedAdmission(nativeRequest);
        if (attributeLease === undefined)
          throw new Error('The native admission adapter is unavailable.');
        const fixtureAttribute = 'dev.relavium.fixture';
        try {
          run('/usr/bin/xattr', ['-w', fixtureAttribute, 'fixture metadata', view]);
          expect(await attributeLease.recheck()).toBe(false);
        } finally {
          await releaseWithFixtureCustody(attributeLease);
          run('/usr/bin/xattr', ['-d', fixtureAttribute, view]);
        }
        const pin = async (path: string, directory: boolean) => {
          const handle = await open(
            path,
            constants.O_RDONLY |
              constants.O_NOFOLLOW |
              (directory ? constants.O_DIRECTORY : constants.O_NONBLOCK),
          );
          pins.push(handle);
          const stat = await handle.stat({ bigint: true });
          expect(stat.dev).toBe(mountRoot.dev);
          if (directory) expect(stat.isDirectory()).toBe(true);
          else {
            expect(stat.isFile()).toBe(true);
            expect(stat.nlink).toBe(1n);
            expect(stat.size).toBe(BigInt(fixtureInput.length));
          }
          return async () => {
            expect(await realpath(path)).toBe(path);
            expect(identity(await lstat(path, { bigint: true }))).toBe(identity(stat));
            expect(identity(await handle.stat({ bigint: true }))).toBe(identity(stat));
            if (!directory) {
              const { buffer, bytesRead } = await handle.read({
                buffer: Buffer.alloc(fixtureInput.length + 1),
                position: 0,
              });
              expect(bytesRead).toBe(fixtureInput.length);
              expect(buffer.subarray(0, bytesRead).toString('utf8')).toBe(fixtureInput);
              const current = await handle.stat({ bigint: true });
              expect([
                current.nlink,
                current.size,
                current.mode,
                current.mtimeNs,
                current.ctimeNs,
              ]).toEqual([stat.nlink, stat.size, stat.mode, stat.mtimeNs, stat.ctimeNs]);
            }
          };
        };
        const checks = [
          await pin(mountpoint, true),
          await pin(checkout, true),
          await pin(view, true),
          await pin(join(checkout, 'input.txt'), false),
          await pin(join(view, 'input.txt'), false),
        ];
        const [mountHandle, checkoutHandle, viewHandle] = pins;
        if (mountHandle === undefined || checkoutHandle === undefined || viewHandle === undefined)
          throw new Error('The fixture directories were not pinned.');
        const descriptorMount = () =>
          execFileSync(mountProbe, [], {
            cwd: root,
            env,
            encoding: 'utf8',
            timeout: 5_000,
            maxBuffer: 1024,
            stdio: ['ignore', 'pipe', 'pipe', mountHandle.fd],
          }).trim();
        const mountFingerprint = descriptorMount();
        expect(mountFingerprint.split('\n')[0]).toBe(`/dev/${attached.facts.DeviceIdentifier}`);
        const assertPreparedView = async () => {
          await assertIdentity();
          expect(descriptorMount()).toBe(mountFingerprint);
          await Promise.all(checks.map((check) => check()));
        };
        const host = await open(
          home,
          constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
        );
        const inspectInputs = (
          hostFd: number,
          args: readonly string[],
          outputFd?: number,
        ): unknown =>
          JSON.parse(
            execFileSync(admissionProbe, args, {
              cwd: root,
              env,
              encoding: 'utf8',
              timeout: 5_000,
              maxBuffer: 1024,
              stdio: [
                'ignore',
                'pipe',
                'pipe',
                mountHandle.fd,
                hostFd,
                ...(outputFd === undefined ? [] : [outputFd]),
              ],
            }),
          );
        const admit = (hostFd = host.fd) => admissionResult.parse(inspectInputs(hostFd, []));
        const refuseAdmission = (reason: string, hostFd?: number) => {
          try {
            admit(hostFd);
          } catch (error) {
            if (refusesAdmission(error, reason)) return;
            throw error;
          }
          throw new Error(`Expected input admission to refuse with ${reason}.`);
        };
        let inputAdmission: z.infer<typeof measuredAdmissionResult> & {
          firstMs: number;
          fullCommandP95Ms: number;
        };
        let managedDispatch: Awaited<ReturnType<typeof exerciseManagedDispatch>>;
        let attachmentAdmissionMs: number;
        let nativeAdmission: { readonly prepareMs: number; readonly recheckP95Ms: number };
        try {
          await assertPreparedView();
          expect(admit()).toEqual({ entries: 1, bytes: fixtureInput.length });
          await recheckAttachment();
          const attachmentAdmissionStart = performance.now();
          const native = await openVerifiedMacosManagedAdmission(
            attachment,
            admittedPaths,
            inspector,
            signal,
          );
          attachmentAdmissionMs = performance.now() - attachmentAdmissionStart;
          if (native === undefined) throw new Error('The native admission adapter is unavailable.');
          try {
            await recheckAttachment();
            managedDispatch = await exerciseManagedDispatch({
              checkout,
              checkoutHandle,
              view,
              viewHandle,
              home,
              device: mountRoot.dev,
              expectedInput: fixtureInput,
              signal,
              prepareAdmission: async () => {
                expect(await native.prepareInputs()).toBe(true);
              },
              verifyAdmissionInputs: async () => {
                expect(await native.recheckInputs('source-and-view')).toBe(true);
              },
              verifyAdmissionSource: async () => {
                expect(await native.recheckInputs('source')).toBe(true);
              },
              verifyImage: () => {
                expect(identity(fstatSync(imageHandle.fd, { bigint: true }))).toBe(backing);
                expect(identity(lstatSync(image, { bigint: true }))).toBe(backing);
                expect(identity(fstatSync(mountHandle.fd, { bigint: true }))).toBe(
                  identity(mountRoot),
                );
                expect(identity(lstatSync(mountpoint, { bigint: true }))).toBe(identity(mountRoot));
              },
              verifyInputs: (entries) => {
                expect(admit()).toMatchObject({ entries });
              },
              verifyOutputMetadata: (fd) => {
                expect(inspectInputs(host.fd, ['check-output'], fd)).toEqual({ ordinary: true });
              },
              addTestAttribute: (path) => {
                run('/usr/bin/xattr', ['-w', 'user.relavium-fixture', 'ordinary test', path]);
              },
              verifySignature: (path, identifier) => {
                run('/usr/bin/codesign', [
                  '--verify',
                  '--strict',
                  '--test-requirement',
                  `=anchor apple and identifier "${identifier}"`,
                  path,
                ]);
              },
            });
          } finally {
            await releaseWithFixtureCustody(native);
          }
          expect(admit()).toEqual({ entries: 1, bytes: fixtureInput.length });
          refuseAdmission('filesystem-separation', viewHandle.fd);

          const sourceInputs = join(checkout, 'admission-inputs');
          const viewInputs = join(view, 'admission-inputs');
          const modifiedName = 'file-0000';
          const bytes = Buffer.alloc(4096, 65);
          await mkdir(sourceInputs);
          for (let start = 0; start < 5000; start += 64) {
            const writes = await Promise.allSettled(
              Array.from({ length: Math.min(64, 5000 - start) }, (_, index) =>
                writeFile(
                  join(sourceInputs, `file-${String(start + index).padStart(4, '0')}`),
                  bytes,
                ),
              ),
            );
            const failures: unknown[] = [];
            for (const write of writes) {
              if (write.status === 'rejected') failures.push(write.reason);
            }
            if (failures.length !== 0)
              throw new AggregateError(failures, 'Fixture inputs could not be created.');
          }
          run('/bin/cp', ['-cR', sourceInputs, viewInputs]);
          const expected = { entries: 5002, bytes: 5000 * bytes.length + fixtureInput.length };
          const t0 = performance.now();
          expect(admit()).toEqual(expected);
          const firstMs = performance.now() - t0;
          const warm: number[] = [];
          for (let index = 0; index < 12; index++) {
            const start = performance.now();
            expect(admit()).toEqual(expected);
            warm.push(performance.now() - start);
          }
          const measured = measuredAdmissionResult.parse(inspectInputs(host.fd, ['benchmark']));
          expect(measured).toMatchObject(expected);
          inputAdmission = { ...measured, firstMs, fullCommandP95Ms: p95(warm) };

          const ordinaryFile = join(viewInputs, modifiedName);
          const receipt = await openMacosManagedAdmission(nativeRequest);
          if (receipt === undefined) throw new Error('The native input receipt is unavailable.');
          try {
            const started = performance.now();
            expect(await receipt.prepareInputs()).toBe(true);
            const prepareMs = performance.now() - started;
            const samples: number[] = [];
            for (let sample = 0; sample < 20; sample++) {
              const start = performance.now();
              expect(await receipt.recheckInputs('source-and-view')).toBe(true);
              samples.push(performance.now() - start);
            }
            nativeAdmission = { prepareMs, recheckP95Ms: p95(samples) };

            await writeFile(ordinaryFile, Buffer.alloc(bytes.length, 66));
            expect(await receipt.recheckInputs('source')).toBe(true);
            expect(await receipt.recheckInputs('source-and-view')).toBe(false);
            expect(await receipt.prepareInputs()).toBe(false);
            await writeFile(ordinaryFile, bytes);
            expect(await receipt.prepareInputs()).toBe(true);

            const sourceFile = join(sourceInputs, modifiedName);
            await writeFile(sourceFile, Buffer.alloc(bytes.length, 66));
            expect(await receipt.recheckInputs('source')).toBe(false);
            await writeFile(sourceFile, bytes);
            expect(await receipt.prepareInputs()).toBe(true);
            expect(await receipt.recheckInputs('source-and-view')).toBe(true);

            const attribute = 'dev.relavium.input-fixture';
            run('/usr/bin/xattr', ['-w', attribute, 'fixture', ordinaryFile]);
            expect(await receipt.recheckInputs('source-and-view')).toBe(false);
            expect(await receipt.prepareInputs()).toBe(false);
            run('/usr/bin/xattr', ['-d', attribute, ordinaryFile]);

            const added = join(viewInputs, 'added.txt');
            await writeFile(added, 'added');
            expect(await receipt.prepareInputs()).toBe(false);
            await rm(added);

            const sourceExtra = join(sourceInputs, 'extra.txt');
            const viewExtra = join(viewInputs, 'extra.txt');
            await symlink(modifiedName, sourceExtra);
            await symlink(modifiedName, viewExtra);
            expect(await receipt.prepareInputs()).toBe(false);
            await rm(sourceExtra);
            await rm(viewExtra);
            for (const file of [sourceExtra, viewExtra]) {
              await writeFile(file, '');
              await truncate(file, 8 * 1024 * 1024 + 1);
            }
            expect(await receipt.prepareInputs()).toBe(false);
            await rm(sourceExtra);
            await rm(viewExtra);
            expect(await receipt.prepareInputs()).toBe(true);
          } finally {
            await releaseWithFixtureCustody(receipt);
          }
          const checkEditedBaseline = async (path: string, reason: string) => {
            const deadline = AbortSignal.timeout(8_000);
            const child = spawn(admissionProbe, ['check-after-edit'], {
              cwd: root,
              env,
              signal: deadline,
              stdio: ['pipe', 'pipe', 'pipe', mountHandle.fd, host.fd],
            });
            const physicallyClosed = new Promise<void>((resolve) => {
              child.once('close', () => resolve());
            });
            const closed = once(child, 'close', { signal: deadline });
            const { stdin, stdout, stderr } = child;
            if (stdin === null || stdout === null || stderr === null) {
              child.kill('SIGKILL');
              await closed.catch(() => undefined);
              await physicallyClosed;
              throw new Error('Expected the input control pipes.');
            }
            const lines = createInterface({ input: stdout });
            const errors: string[] = [];
            stderr.setEncoding('utf8');
            stderr.on('data', (chunk: string) => errors.push(chunk));
            const inputFailed = new Promise<never>((_resolve, reject) => {
              stdin.once('error', reject);
            });
            try {
              const ready = once(lines, 'line', { signal: deadline });
              const first = await Promise.race([ready, closed, inputFailed]);
              expect(first).toEqual(['ready']);
              await writeFile(path, Buffer.alloc(bytes.length, 66));
              const written = once(stdin, 'finish', { signal: deadline });
              stdin.end('\n');
              const [finished] = await Promise.race([Promise.all([closed, written]), inputFailed]);
              expect(finished).toEqual([1, null]);
              expect(errors.join('').trim()).toBe(reason);
            } finally {
              lines.close();
              if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
              await physicallyClosed;
              await writeFile(path, bytes);
            }
          };
          await checkEditedBaseline(join(sourceInputs, modifiedName), 'benchmark-source-changed');
          await checkEditedBaseline(ordinaryFile, 'benchmark-view-changed');
          await writeFile(ordinaryFile, Buffer.alloc(bytes.length, 66));
          refuseAdmission('input-bytes');
          await writeFile(ordinaryFile, bytes);
          run('/usr/bin/xattr', ['-w', 'user.relavium-fixture', 'ordinary test', ordinaryFile]);
          refuseAdmission('metadata-unsupported');
          run('/usr/bin/xattr', ['-d', 'user.relavium-fixture', ordinaryFile]);
          await symlink(modifiedName, join(sourceInputs, 'local-alias'));
          await symlink(modifiedName, join(viewInputs, 'local-alias'));
          refuseAdmission('input-type');
          await rm(sourceInputs, { recursive: true });
          await rm(viewInputs, { recursive: true });
          await assertPreparedView();
          expect(admit()).toEqual({ entries: 1, bytes: fixtureInput.length });
        } finally {
          await host.close();
        }
        const confined = (program: string, args: readonly string[]) =>
          run(
            '/usr/bin/sandbox-exec',
            ['-D', `VIEW=${view}`, '-p', seatbelt, program, ...args],
            view,
          );
        const beforeRecheck = performance.now();
        await recheckAttachment();
        const attachmentRecheckMs = performance.now() - beforeRecheck;
        await assertPreparedView();
        const generate = '{ print $0; print "generated" > "result.txt" }';
        const commandStart = performance.now();
        expect(confined('/usr/bin/awk', [generate, 'input.txt'])).toBe(fixtureInput);
        const privateCommandMs = performance.now() - commandStart;
        expect((await readdir(view)).sort()).toEqual(['input.txt', 'result.txt']);
        expect(await readFile(join(view, 'input.txt'), 'utf8')).toBe(fixtureInput);
        const observeOutput = async (expected: string) => {
          const output = await open(
            join(view, 'result.txt'),
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          );
          try {
            const stat = await output.stat({ bigint: true });
            expect(stat.isFile()).toBe(true);
            expect(stat.dev).toBe(mountRoot.dev);
            expect(stat.nlink).toBe(1n);
            expect(stat.size).toBe(BigInt(expected.length));
            const contents = await output.readFile({ encoding: 'utf8' });
            expect(contents).toBe(expected);
            return contents;
          } finally {
            await output.close();
          }
        };
        const contents = await observeOutput(fixtureOutput);

        const fs = createNodeFsCapability({
          workspaceDir: checkout,
          operatorHomeDir: home,
          tier: 'sandboxed',
          readOnly: false,
        });
        const prepareWrite = fs.prepareWrite?.bind(fs);
        if (prepareWrite === undefined) throw new Error('Expected native checked publication.');
        const publishStart = performance.now();
        const target = join(checkout, 'result.txt');
        const prepared = await prepareWrite(
          { kind: 'write', path: target, content: contents },
          signal,
        );
        try {
          expect(prepared.before).toBeNull();
          await assertPreparedView();
          await prepared.execute(signal);
        } finally {
          await prepared.release();
        }
        const checkedCreateMs = performance.now() - publishStart;
        expect(await readFile(target, 'utf8')).toBe(fixtureOutput);

        const attribute = 'user.relavium-fixture';
        run('/usr/bin/xattr', ['-w', attribute, 'opaque fixture metadata', target]);
        await assertPreparedView();
        expect(
          confined('/usr/bin/awk', ['{ print "replacement" > "result.txt" }', 'input.txt']),
        ).toBe('');
        const replacementContents = await observeOutput(replacementOutput);
        const replaceStart = performance.now();
        const ready = await prepareWrite(
          { kind: 'write', path: target, content: replacementContents },
          signal,
        );
        try {
          expect(ready.before).toBe(fixtureOutput);
          await assertPreparedView();
          await ready.execute(signal);
        } finally {
          await ready.release();
        }
        const checkedReplacementMs = performance.now() - replaceStart;
        expect(await readFile(target, 'utf8')).toBe(replacementOutput);
        expect(run('/usr/bin/xattr', ['-p', attribute, target]).trim()).toBe(
          'opaque fixture metadata',
        );

        // Exercise the same native writer when another legitimate application owns the
        // new value by the time the prepared replacement is considered for publication.
        const staleAttempt = AbortSignal.timeout(8_000);
        const replacement = await prepareWrite(
          { kind: 'write', path: target, content: 'another revision\n' },
          staleAttempt,
        );
        try {
          expect(replacement.before).toBe(replacementOutput);
          await writeFile(target, 'operator edit\n');
          await expect(replacement.execute(staleAttempt)).rejects.toMatchObject({
            reason: 'stale_file',
          });
          expect(await readFile(target, 'utf8')).toBe('operator edit\n');
        } finally {
          await replacement.release();
        }
        await assertPreparedView();

        const timed = async (restricted: boolean) => {
          const start = performance.now();
          if (restricted) {
            await assertPreparedView();
            expect(confined('/usr/bin/true', [])).toBe('');
          } else expect(run('/usr/bin/true', [], view)).toBe('');
          return performance.now() - start;
        };
        for (let index = 0; index < 10; index++) await timed(true);
        const samples: number[] = [];
        for (let index = 0; index < 60; index++) {
          const restrictedFirst = index % 2 === 0;
          const first = await timed(restrictedFirst);
          const second = await timed(!restrictedFirst);
          samples.push(restrictedFirst ? first - second : second - first);
        }

        await releasePins();
        await detach();
        if (addon.supportsMacosManagedTeardown?.() !== true)
          throw new Error('The managed volume evidence requires retained teardown support.');
        const replacementMount = await attach(secondImage);
        expect(replacementMount.facts.VolumeUUID).not.toBe(attached.facts.VolumeUUID);
        await mkdir(checkout, { mode: 0o755 });
        await mkdir(view, { mode: 0o700 });
        const different = await openMacosManagedAdmission({
          ...nativeRequest,
          imagePath: secondImage,
          imageIdentity: identity(await lstat(secondImage, { bigint: true })),
          mountIdentity: identity(replacementMount.directory),
          mountedDevice: `/dev/${replacementMount.facts.DeviceIdentifier}`,
        });
        if (different === undefined)
          throw new Error('The native admission adapter is unavailable.');
        try {
          expect(await different.recheck()).toBe(true);
          await expectNativeRefusal(nativeRequest);
          await expectAttachmentRefusal(() =>
            openVerifiedMacosManagedAdmission(attachment, admittedPaths, inspector, signal),
          );
          const inFlight = different.recheck();
          await releaseWithFixtureCustody(different);
          expect(await inFlight).toBe(false);
          expect(await different.recheck()).toBe(false);
        } finally {
          await releaseWithFixtureCustody(different);
        }
        await expect(assertIdentity()).rejects.toThrow('The project volume identity changed.');
        await expect(bindMount(image)).rejects.toThrow('The mounted device does not belong');
        await rmdir(checkout);
        await rmdir(view);
        await detach();
        const name = 'fixture';
        await mkdir(managedParent, { mode: 0o700 });
        await mkdir(registeredMount, { mode: 0o700 });
        const mountDirectory = await lstat(registeredMount, { bigint: true });
        registeredIdentity = identity(mountDirectory);
        const enrolled = await withMacosManagedProjectRecord(home, name, true, async (record) => {
          const registeredImage = join(record.directory, MANAGED_MACOS_IMAGE);
          await rename(image, registeredImage);
          ownedImages.delete(image);
          ownedImages.set(registeredImage, backing);
          await record.enroll({
            source: seed,
            revision: git(seed, 'rev-parse', 'HEAD'),
            imageIdentity: backing,
            volumeUuid: attached.facts.VolumeUUID,
            mount: {
              path: registeredMount,
              parentIdentity: identity(await lstat(managedParent, { bigint: true })),
              directoryIdentity: identity(mountDirectory),
            },
          });
          return registeredImage;
        });
        if (enrolled === undefined) throw new Error('Expected the fixture enrollment.');
        const reopening = await withMacosManagedProjectRecord(home, name, false, async (record) => {
          const openMountRoute = record.openMountRoute;
          if (openMountRoute === undefined)
            throw new Error('The mount custody port is unavailable.');
          const movedMount = join(managedParent, 'original-volume');
          await rename(registeredMount, movedMount);
          try {
            await mkdir(registeredMount, { mode: 0o700 });
            try {
              await expect(
                attachEnrolledMacosProject(record, inspectionProcesses, signal),
              ).rejects.toBeInstanceOf(HostDeniedError);
              expect(await record.readAttachment()).toBeUndefined();
            } finally {
              await rmdir(registeredMount);
            }
          } finally {
            await rename(movedMount, registeredMount);
          }
          for (const checkpoint of ['attaching', 'attach reservation'] as const) {
            const controller = new AbortController();
            const stopped = new Error('The fixture cancelled at the durable checkpoint.');
            let reservationsAfterIntent: number | undefined;
            let attachedAfterCancellation = false;
            await expect(
              attachEnrolledMacosProject(
                {
                  ...record,
                  async saveAttachment(receipt, verifyEffect) {
                    await record.saveAttachment(receipt, verifyEffect);
                    if (receipt.phase === checkpoint) controller.abort(stopped);
                    if (receipt.phase === 'attaching') reservationsAfterIntent = 0;
                  },
                },
                {
                  ...inspectionProcesses,
                  async reserve(kind) {
                    const reservation = await inspectionProcesses.reserve(kind);
                    if (
                      checkpoint !== 'attach reservation' ||
                      reservationsAfterIntent === undefined
                    )
                      return reservation;
                    reservationsAfterIntent += 1;
                    // The post-intent inventory uses hdiutil and plutil before attach reserves.
                    if (reservationsAfterIntent !== 3) return reservation;
                    controller.abort(stopped);
                    return {
                      ...reservation,
                      bindChild(child) {
                        attachedAfterCancellation = true;
                        reservation.bindChild(child);
                      },
                    };
                  },
                },
                AbortSignal.any([signal, controller.signal]),
              ),
              checkpoint,
            ).rejects.toBe(stopped);
            expect((await record.readAttachment())?.phase).toBe('not-started');
            expect(attachedAfterCancellation).toBe(false);
          }
          // Substitute an old boot UUID before this path has ever been attached.
          // This controls recovery without retaining stale utility inventory from this boot.
          const earlierIntent = {
            operation: randomUUID(),
            boot: randomUUID(),
            imageIdentity: backing,
            mountBefore: identity(mountDirectory),
            phase: 'attaching' as const,
          };
          await expect(record.saveAttachment(earlierIntent)).rejects.toBeInstanceOf(
            MacosAttachmentReceiptUnconfirmed,
          );
          const projectIdentity = identity(await lstat(record.directory, { bigint: true }));
          // Stand in for the receipt that an earlier OS boot published.
          await writeFile(
            join(record.directory, 'attachment.json'),
            JSON.stringify({ version: 1, projectIdentity, receipt: earlierIntent }) + '\n',
            { mode: 0o600 },
          );
          let closeRequested = false;
          let commandFinished = false;
          let enteredTeardownEarly = false;
          const reopened = await attachEnrolledMacosProject(
            {
              ...record,
              async openMountRoute(routeRequest) {
                const route = await openMountRoute(routeRequest);
                return {
                  ...route,
                  async openTeardown(request) {
                    const teardown = await route.openTeardown(request);
                    try {
                      expect(
                        await teardown.ownsDeviceBindings([
                          request.mountedDevice,
                          request.wholeDisk,
                        ]),
                      ).toBe(true);
                      expect(await record.devicesAbsent?.([request.mountedDevice])).toBe(false);
                      expect(await teardown.ownsDeviceBindings(['/dev/null'])).toBe(false);
                      return teardown;
                    } catch (error) {
                      teardown.release();
                      throw error;
                    }
                  },
                };
              },
              verify() {
                if (closeRequested && !commandFinished) enteredTeardownEarly = true;
                return record.verify();
              },
            },
            inspectionProcesses,
            signal,
          );
          const outputPath = join(registeredMount, 'checkout', 'result.txt');
          try {
            expect(identity(await lstat(enrolled, { bigint: true }))).toBe(backing);
            const active = await record.readAttachment();
            if (active?.phase !== 'mounted') throw new Error('Missing mounted receipt.');
            expect(await record.mediaAbsent?.(active.facts.media, active.facts.backingOwner)).toBe(
              false,
            );
            await expect(
              attachEnrolledMacosProject(record, inspectionProcesses, signal),
            ).rejects.toBeInstanceOf(HostDeniedError);
            const busyFile = await open(outputPath, constants.O_RDONLY | constants.O_NOFOLLOW);
            try {
              let finishCommand: () => void = () => undefined;
              const joined = new Promise<void>((resolve) => {
                finishCommand = resolve;
              });
              const work = reopened.withAttachment(async (attachment) => {
                await joined;
                expect(attachment.volumeUuid).toBe(attached.facts.VolumeUUID);
                const workspaceDir = join(attachment.mountPath, 'checkout');
                const custodyPaths = {
                  checkout: 'custody-source',
                  view: 'custody-view',
                  protected: admittedPaths.protected,
                };
                for (const path of [custodyPaths.checkout, custodyPaths.view]) {
                  const directory = join(attachment.mountPath, path);
                  await mkdir(directory, { mode: 0o700 });
                  await writeFile(join(directory, 'input.txt'), fixtureInput, { mode: 0o600 });
                }
                const custody = await openVerifiedMacosManagedAdmission(
                  attachment,
                  custodyPaths,
                  inspector,
                  signal,
                );
                if (custody === undefined) throw new Error('Expected enrolled route admission.');
                try {
                  expect(await custody.prepareInputs()).toBe(true);
                  expect(await custody.recheckInputs('source')).toBe(true);
                  await chmod(managedParent, 0o755);
                  try {
                    expect(await custody.recheckInputs('source')).toBe(false);
                    await expectAttachmentRefusal(() =>
                      openVerifiedMacosManagedAdmission(
                        attachment,
                        custodyPaths,
                        inspector,
                        signal,
                      ),
                    );
                  } finally {
                    await chmod(managedParent, 0o700);
                  }
                  expect(await custody.recheckInputs('source')).toBe(false);
                } finally {
                  await releaseWithFixtureCustody(custody);
                }
                const renewed = await openVerifiedMacosManagedAdmission(
                  attachment,
                  custodyPaths,
                  inspector,
                  signal,
                );
                if (renewed === undefined)
                  throw new Error('Expected fresh enrolled route admission.');
                try {
                  expect(await renewed.recheck()).toBe(true);
                } finally {
                  await releaseWithFixtureCustody(renewed);
                }
                const processHost = createNodeProcessCapability({ workspaceDir });
                const command = await processHost.prepareCommand?.(
                  '/bin/cat',
                  ['result.txt'],
                  {},
                  { timeoutMs: 5_000 },
                  signal,
                );
                if (command === undefined) throw new Error('Fixture command was not prepared.');
                const result = await command.dispatch(signal, { kind: 'release' });
                expect(result.exitCode).toBe(0);
                const fs = createNodeFsCapability({
                  workspaceDir,
                  operatorHomeDir: home,
                  tier: 'sandboxed',
                  readOnly: false,
                });
                const prepareWrite = fs.prepareWrite?.bind(fs);
                if (prepareWrite === undefined) throw new Error('Fixture writer was unavailable.');
                const write = await prepareWrite(
                  { kind: 'write', path: 'lifetime-result.txt', content: result.stdout },
                  signal,
                );
                try {
                  await write.execute(signal);
                } finally {
                  await write.release();
                }
                expect(await readFile(join(workspaceDir, 'lifetime-result.txt'), 'utf8')).toBe(
                  result.stdout,
                );
                const privateRecord = join(record.directory, 'enrollment.json');
                const savedEnrollment = await readFile(privateRecord);
                await expect(
                  prepareWrite({ kind: 'write', path: privateRecord, content: 'fixture' }, signal),
                ).rejects.toThrow('this path is protected');
                expect(await readFile(privateRecord)).toEqual(savedEnrollment);
                commandFinished = true;
                return result.stdout;
              });
              closeRequested = true;
              const firstClose = reopened.close().then(
                () => undefined,
                (error: unknown) => error,
              );
              try {
                await expect(
                  reopened.withAttachment(() => Promise.resolve()),
                ).rejects.toBeInstanceOf(HostDeniedError);
                expect((await record.readAttachment())?.phase).toBe('mounted');
              } finally {
                finishCommand();
              }
              expect(await work).toBe('operator edit\n');
              expect(await firstClose).toBeInstanceOf(MacosManagedAttachmentBusy);
              expect(enteredTeardownEarly).toBe(false);
              await expect(reopened.close()).rejects.toBeInstanceOf(MacosManagedAttachmentBusy);
              expect((await record.readAttachment())?.phase).toBe('unmounting');
            } finally {
              await busyFile.close();
            }
          } finally {
            await reopened.close();
          }
          expect((await record.readAttachment())?.phase).toBe('detached');
          return true;
        });
        expect(reopening).toBe(true);

        if (reopening === true) {
          for (let attempt = 0; attempt < 5; attempt += 1) {
            await withMacosManagedProjectRecord(home, name, false, async (record) => {
              const prior = await record.readAttachment();
              if (prior?.phase !== 'detached') throw new Error('Missing fixture teardown receipt.');
              const reopened = await attachEnrolledMacosProject(
                record,
                inspectionProcesses,
                signal,
              );
              await reopened.close();
              const receipt = await record.readAttachment();
              expect(receipt?.phase).toBe('detached');
              const retained = receipt?.retired?.map(({ media }) => media) ?? [];
              expect(retained).toHaveLength(Math.min(attempt + 1, 4));
              const newestFirst = [
                prior.facts.media,
                ...(prior.retired ?? []).map(({ media }) => media),
              ];
              expect(retained).toEqual(newestFirst.filter((media) => retained.includes(media)));
            });
          }
          await withMacosManagedProjectRecord(home, name, false, async (record) => {
            const settled = await record.readAttachment();
            if (settled?.phase !== 'detached') throw new Error('Missing fixture teardown receipt.');
            const { imageIdentity, mountBefore } = settled;
            const intent = {
              operation: randomUUID(),
              boot: settled.boot,
              imageIdentity,
              mountBefore,
              phase: 'attaching' as const,
              previousFacts: settled.facts,
            };
            await expect(record.saveAttachment(intent)).rejects.toBeInstanceOf(
              MacosAttachmentReceiptUnconfirmed,
            );
            await record.saveAttachment({ ...intent, retired: settled.retired });
          });
          await withMacosManagedProjectRecord(home, name, false, async (record) => {
            await expect(
              attachEnrolledMacosProject(record, inspectionProcesses, signal),
            ).rejects.toBeInstanceOf(MacosAttachmentReceiptUnconfirmed);
            expect((await record.readAttachment())?.phase).toBe('attaching');
            const images = imageList.parse(await inspector.images(signal)).images;
            expect(
              images
                .filter((row) => row['image-path'] === enrolled)
                .every((row) =>
                  attachedImage
                    .parse(row)
                    [
                      'system-entities'
                    ].every((entry) => lstatSync(entry['dev-entry'], { throwIfNoEntry: false }) === undefined),
                ),
            ).toBe(true);
          });
          expect(identity(await lstat(registeredMount, { bigint: true }))).toBe(
            identity(mountDirectory),
          );
          ownedImages.delete(enrolled);
        }

        await mkdir(provisionedMount, { mode: 0o700 });
        const provisionDirectory = await lstat(provisionedMount, { bigint: true });
        provisionedIdentity = identity(provisionDirectory);
        const sourceText = join(seed, 'input.txt');
        const localEdit = 'uncommitted edit in the original fixture\n';
        await writeFile(sourceText, localEdit);
        await writeFile(join(seed, 'staged.txt'), 'staged source-only fixture\n');
        await writeFile(join(seed, 'untracked.txt'), 'untracked source-only fixture\n');
        git(seed, 'add', 'staged.txt');
        const stagedObject = git(seed, 'rev-parse', ':staged.txt');
        await withMacosManagedProjectRecord(home, 'first', true, async (record) => {
          const backing = join(record.directory, MANAGED_MACOS_IMAGE);
          await checkBacking(backing);
          const backingIdentity = identity(await lstat(backing, { bigint: true }));
          const source = {
            source: seed,
            revision: git(seed, 'rev-parse', 'HEAD'),
            imageIdentity: backingIdentity,
            mount: {
              path: provisionedMount,
              parentIdentity: identity(await lstat(root, { bigint: true })),
              directoryIdentity: identity(provisionDirectory),
            },
          };
          await record.beginProvisioning(source);
          await expect(
            attachEnrolledMacosProject(record, inspectionProcesses, signal),
          ).rejects.toBeInstanceOf(HostDeniedError);
          await expect(record.finishProvisioning()).rejects.toBeInstanceOf(HostDeniedError);
          const cancel = new AbortController();
          const stopped = new Error('The fixture cancelled after acquiring native mount custody.');
          await attachProvisioningMacosProject(
            {
              ...record,
              async saveAttachment(receipt, verifyEffect) {
                await record.saveAttachment(receipt, verifyEffect);
                if (receipt.phase === 'mounted') cancel.abort(stopped);
              },
            },
            inspectionProcesses,
            AbortSignal.any([cancel.signal, signal]),
          ).then(
            () => {
              throw new Error('The stopped fixture unexpectedly returned a mounted project.');
            },
            (error: unknown) => {
              if (error !== stopped) throw error;
            },
          );
          expect((await record.readAttachment())?.phase).toBe('detached');
          await expect(record.finishProvisioning()).rejects.toBeInstanceOf(HostDeniedError);
          let publishedWithoutCompletion = false;
          await expect(
            attachProvisioningMacosProject(
              {
                ...record,
                async saveAttachment(receipt, verifyEffect) {
                  if (receipt.phase === 'mounted' && receipt.facts.checkoutIdentity !== undefined) {
                    publishedWithoutCompletion =
                      (await readFile(join(provisionedMount, 'checkout', 'input.txt'), 'utf8')) ===
                      fixtureInput;
                    throw new Error('The fixture interrupted the checkout completion receipt.');
                  }
                  await record.saveAttachment(receipt, verifyEffect);
                },
              },
              inspectionProcesses,
              signal,
            ),
          ).rejects.toBeInstanceOf(HostDeniedError);
          expect(publishedWithoutCompletion).toBe(true);
          const pendingCompletion = await record.readAttachment();
          expect(pendingCompletion?.phase).toBe('detached');
          if (pendingCompletion?.phase !== 'detached')
            throw new Error('Expected detached receipt.');
          expect(pendingCompletion.facts.checkoutIdentity).toBeUndefined();
          const first = await attachProvisioningMacosProject(record, inspectionProcesses, signal);
          let uuid: string;
          try {
            uuid = await first.withAttachment(async (attachment) => {
              const checkout = join(attachment.mountPath, 'checkout');
              expect(git(checkout, 'rev-parse', 'HEAD')).toBe(source.revision);
              expect(await readFile(join(checkout, 'input.txt'), 'utf8')).toBe(fixtureInput);
              await expect(lstat(join(checkout, 'staged.txt'))).rejects.toMatchObject({
                code: 'ENOENT',
              });
              await expect(lstat(join(checkout, 'untracked.txt'))).rejects.toMatchObject({
                code: 'ENOENT',
              });
              expect(() => git(checkout, 'cat-file', '-e', stagedObject)).toThrow();
              return attachment.volumeUuid;
            });
            await expect(record.finishProvisioning()).rejects.toBeInstanceOf(HostDeniedError);
          } finally {
            await first.close();
          }
          await expect(
            attachProvisioningMacosProject(record, inspectionProcesses, signal),
          ).rejects.toThrow('ready to finish enrollment');
          await expect(
            record.enroll({ ...source, volumeUuid: randomUUID() }),
          ).rejects.toBeInstanceOf(HostDeniedError);
          expect(await record.finishProvisioning()).toMatchObject({
            volumeUuid: uuid,
            revision: source.revision,
          });
          const reopened = await attachEnrolledMacosProject(record, inspectionProcesses, signal);
          try {
            await reopened.withAttachment(({ mountPath, volumeUuid }) => {
              expect(volumeUuid).toBe(uuid);
              expect(git(join(mountPath, 'checkout'), 'rev-parse', 'HEAD')).toBe(source.revision);
              return Promise.resolve();
            });
          } finally {
            await reopened.close();
          }
          expect(await readFile(sourceText, 'utf8')).toBe(localEdit);
          ownedImages.delete(backing);
        });

        await mkdir(interruptedMount, { mode: 0o700 });
        const interruptedDirectory = await lstat(interruptedMount, { bigint: true });
        interruptedIdentity = identity(interruptedDirectory);
        await withMacosManagedProjectRecord(home, 'interrupted', true, async (record) => {
          const backing = join(record.directory, MANAGED_MACOS_IMAGE);
          await checkBacking(secondImage);
          await rename(secondImage, backing);
          ownedImages.delete(secondImage);
          const backingIdentity = identity(await lstat(backing, { bigint: true }));
          ownedImages.set(backing, backingIdentity);
          await record.beginProvisioning({
            source: seed,
            revision: git(seed, 'rev-parse', 'HEAD'),
            imageIdentity: backingIdentity,
            mount: {
              path: interruptedMount,
              parentIdentity: identity(await lstat(root, { bigint: true })),
              directoryIdentity: identity(interruptedDirectory),
            },
          });
          const cancellation = new AbortController();
          const stopped = new Error('The fixture stopped before checkout publication.');
          let partialDirectoryObserved = false;
          await expect(
            attachProvisioningMacosProject(
              {
                ...record,
                async saveAttachment(receipt, verifyEffect) {
                  await record.saveAttachment(receipt, verifyEffect);
                  if (
                    receipt.phase === 'mounted' &&
                    receipt.facts.checkoutPreparedIdentity !== undefined
                  ) {
                    const stage = join(
                      interruptedMount,
                      `.relavium-provision-${receipt.operation.replaceAll('-', '')}`,
                    );
                    partialDirectoryObserved = (await lstat(stage)).isDirectory();
                    await expect(lstat(join(interruptedMount, 'checkout'))).rejects.toMatchObject({
                      code: 'ENOENT',
                    });
                    cancellation.abort(stopped);
                  }
                },
              },
              inspectionProcesses,
              AbortSignal.any([signal, cancellation.signal]),
            ),
          ).rejects.toBe(stopped);
          expect(partialDirectoryObserved).toBe(true);
          const prepared = await record.readAttachment();
          if (prepared?.phase !== 'detached') throw new Error('Expected a detached stage.');
          expect(prepared.facts.checkoutStarted).toBe(true);
          expect(prepared.facts.checkoutPreparation?.digest).toMatch(/^[a-f0-9]{64}$/u);
          await expect(record.finishProvisioning()).rejects.toBeInstanceOf(HostDeniedError);
        });
        await withMacosManagedProjectRecord(home, 'interrupted', true, async (record) => {
          const recovered = await attachProvisioningMacosProject(
            record,
            inspectionProcesses,
            signal,
          );
          try {
            await recovered.withAttachment(async ({ mountPath }) => {
              expect(git(join(mountPath, 'checkout'), 'rev-parse', 'HEAD')).toBe(revision);
              expect(await readFile(join(mountPath, 'checkout', 'input.txt'), 'utf8')).toBe(
                fixtureInput,
              );
            });
          } finally {
            await recovered.close();
          }
          expect(await record.finishProvisioning()).toMatchObject({ revision });
          ownedImages.delete(join(record.directory, MANAGED_MACOS_IMAGE));
        });

        console.log(
          JSON.stringify({
            architecture: process.arch,
            kernel: release(),
            osBuild: run('/usr/bin/sw_vers', ['-buildVersion']).trim(),
            imageCreationMs,
            inputAdmission,
            nativeAdmission,
            managedDispatch,
            imageAttachMs,
            attachmentRecheckMs,
            attachmentAdmissionMs,
            privateCommandMs,
            checkedCreateMs,
            checkedReplacementMs,
            preparedViewLaunchAddedP95Ms: p95(samples),
            fixedRevisionCheckoutObserved: true,
            replacementMountRefused: true,
            enrolledRouteRecheckedAtAdmissionAndInputValidation: reopening === true,
            originalImageReopened: reopening === true,
            retainedTeardownPassed: reopening === true,
            firstEnrollmentLearnedVolumeIdentity: true,
            publishedEnrollmentRecoveredBeforeReceipt: true,
            preparedEnrollmentRecoveredUnderFreshClaim: true,
            concurrentEditPreserved: true,
          }),
        );
      } finally {
        await imageHandle.close().catch((error: unknown) => failures.push(error));
      }
    } catch (error) {
      failures.push(error);
    }
    await releasePins().catch((error: unknown) => failures.push(error));
    try {
      if (
        failures.some(
          (error) =>
            error instanceof MacosAttachmentReleaseUnconfirmed ||
            error instanceof MacosManagedAttachmentUnconfirmed,
        )
      )
        throw new Error('Preserving the fixture attachment while native release is unconfirmed.');
      await detach();
      if (registeredIdentity !== undefined) {
        if (identity(await lstat(registeredMount, { bigint: true })) !== registeredIdentity)
          throw new Error('The separate fixture mountpoint was not restored.');
        await rmdir(registeredMount);
      }
      if (provisionedIdentity !== undefined) {
        if (identity(await lstat(provisionedMount, { bigint: true })) !== provisionedIdentity)
          throw new Error('The provisioning fixture mountpoint was not restored.');
        await rmdir(provisionedMount);
      }
      if (interruptedIdentity !== undefined) {
        if (identity(await lstat(interruptedMount, { bigint: true })) !== interruptedIdentity)
          throw new Error('The interrupted fixture mountpoint was not restored.');
        await rmdir(interruptedMount);
      }
      await rmdir(mountpoint);
      await rm(root, { recursive: true, force: true });
    } catch (error) {
      failures.push(error);
    }
    const [first] = failures;
    if (failures.length === 1 && first instanceof Error) throw first;
    if (failures.length !== 0)
      throw new AggregateError(
        failures,
        failures
          .map((error) =>
            error instanceof MacosManagedAttachmentUnconfirmed
              ? error.stage
              : error instanceof Error
                ? error.message
                : 'unknown fixture error',
          )
          .join('\n'),
      );
  },
  120_000,
);

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_MACOS_PROJECT_VOLUME'] !== '1')(
  'creates an approved managed checkout through the host enrollment entry point',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-enrollment-')));
    const home = join(root, 'operator');
    const source = join(root, 'source');
    const mount = join(root, 'mount');
    const native = createNativeProcessController();
    const signal = AbortSignal.timeout(100_000);
    const git = (...arguments_: string[]) =>
      execFileSync('/usr/bin/git', arguments_, {
        cwd: source,
        encoding: 'utf8',
        env: { PATH: '/usr/bin:/bin', HOME: home, LANG: 'C', GIT_CONFIG_NOSYSTEM: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    try {
      await mkdir(home, { mode: 0o700 });
      await mkdir(source, { mode: 0o700 });
      await mkdir(mount, { mode: 0o700 });
      git('init', '--quiet');
      await writeFile(join(source, 'example.txt'), 'verified contents\n');
      await mkdir(join(source, 'example'));
      await writeFile(join(source, 'example', 'input.txt'), 'nested contents\n');
      await writeFile(
        join(source, 'check.test.mjs'),
        [
          "import { writeFileSync } from 'node:fs';",
          "import { test } from 'node:test';",
          "test('ordinary project test', () => {",
          "  writeFileSync('verified-node.txt', 'ordinary project test passed\\n');",
          '});',
          '',
        ].join('\n'),
      );
      await writeFile(
        join(source, 'release.test.mjs'),
        [
          "import { writeFileSync } from 'node:fs';",
          "import { test } from 'node:test';",
          "test('managed writer release', () => writeFileSync('release-result.txt', 'confirmed\\n'));",
          '',
        ].join('\n'),
      );
      await writeFile(
        join(source, 'timeout.test.mjs'),
        [
          "import { writeFileSync } from 'node:fs';",
          "import { setTimeout } from 'node:timers/promises';",
          "writeFileSync('timed-out-result.txt', 'private until completion\\n');",
          "process.stdout.write('managed timeout test started\\n');",
          'await setTimeout(10000);',
          '',
        ].join('\n'),
      );
      await writeFile(
        join(source, 'single.test.mjs'),
        [
          "import { strict as assert } from 'node:assert';",
          "import { spawnSync } from 'node:child_process';",
          "import { writeFileSync } from 'node:fs';",
          "import { test } from 'node:test';",
          "import { Worker } from 'node:worker_threads';",
          "test('in-process project test denies ordinary subprocesses', async () => {",
          "  assert.equal(spawnSync('/usr/bin/true').error?.code, 'EPERM');",
          '  await new Promise((resolve, reject) => {',
          "    const worker = new Worker(new URL('data:text/javascript,export%20%7B%7D'));",
          "    worker.once('error', reject);",
          "    worker.once('exit', (code) => code === 0 ? resolve() : reject(new Error('Worker test failed.')));",
          '  });',
          "  writeFileSync('in-process-result.txt', 'confirmed without subprocesses\\n');",
          '});',
          '',
        ].join('\n'),
      );
      git(
        'add',
        '--',
        'example.txt',
        'example/input.txt',
        'check.test.mjs',
        'release.test.mjs',
        'single.test.mjs',
        'timeout.test.mjs',
      );
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '-qm',
        'fixture',
      );
      const revision = git('rev-parse', 'HEAD');
      const approval = await prepareMacosManagedEnrollment({
        source,
        revision,
        mount,
        imageSizeMiB: 128,
      });
      await expect(lstat(join(home, '.relavium'))).rejects.toMatchObject({ code: 'ENOENT' });
      const command = { home, name: 'product', approval, native, signal };
      const stoppedBeforeCreate = new Error(
        'The fixture stopped before launching the image utility.',
      );
      await expect(
        provisionMacosManagedCheckout({
          ...command,
          native: { ...native, reserve: () => Promise.reject(stoppedBeforeCreate) },
        }),
      ).rejects.toBe(stoppedBeforeCreate);
      await withMacosManagedProjectRecord(home, 'product', false, async (record) => {
        expect(await record.imageAllocationStarted()).toBe(false);
        await expect(lstat(join(record.directory, MANAGED_MACOS_IMAGE))).rejects.toMatchObject({
          code: 'ENOENT',
        });
      });
      let reservation = 0;
      const interrupted = new Error('The fixture interrupted allocation after the image utility.');
      await expect(
        provisionMacosManagedCheckout({
          ...command,
          native: {
            ...native,
            reserve(kind) {
              if (++reservation === 2) return Promise.reject(interrupted);
              return native.reserve(kind);
            },
          },
        }),
      ).rejects.toBe(interrupted);
      await withMacosManagedProjectRecord(home, 'product', false, async (record) => {
        expect(await record.imageAllocationStarted()).toBe(true);
        expect((await lstat(join(record.directory, MANAGED_MACOS_IMAGE))).isFile()).toBe(true);
        expect(await record.readProvisioning()).toBeUndefined();
      });
      const enrolled = await provisionMacosManagedCheckout(command);
      expect(enrolled.revision).toBe(revision);
      expect(enrolled.mount).toMatchObject({ path: mount });
      await expect(provisionMacosManagedCheckout(command)).rejects.toThrow(
        'already uses this name',
      );
      const claim = createHash('sha256')
        .update(mount.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC'))
        .digest('hex');
      await rename(
        join(home, '.relavium', 'managed-projects', `mount-${claim}.json`),
        join(root, 'fixture-previous-version-claim'),
      );
      await expect(
        provisionMacosManagedCheckout({ ...command, name: 'other' }),
      ).rejects.toBeInstanceOf(HostDeniedError);
      await withMacosManagedProjectRecord(home, 'other', false, async (record) => {
        expect(await record.readApproval()).toBeUndefined();
        await expect(lstat(join(record.directory, MANAGED_MACOS_IMAGE))).rejects.toMatchObject({
          code: 'ENOENT',
        });
      });
      await withMacosManagedProjectRecord(home, 'product', false, async (record) => {
        expect(await record.readApproval()).toEqual(approval);
        await record.verifyMountClaim(approval.mount);
        let sawEmptiedReceipt = false;
        let lostReleaseReply = false;
        let interruptedView: MacosCommandViewReceipt | undefined;
        const attachment = await attachEnrolledMacosProject(
          {
            ...record,
            async saveAttachment(receipt, verify) {
              await record.saveAttachment(receipt, verify);
              if (receipt.phase !== 'mounted' || receipt.facts.commandView?.workload === undefined)
                return;
              const view = receipt.facts.commandView;
              if (view.phase === 'emptied') {
                expect(await readdir(join(mount, view.name))).toEqual([]);
                sawEmptiedReceipt = true;
              }
              if (view.phase === 'released' && !lostReleaseReply) {
                lostReleaseReply = true;
                throw new Error('The fixture lost the release acknowledgement after publication.');
              }
            },
          },
          native,
          signal,
        );
        let reportedFailure: unknown;
        try {
          await attachment.withAttachment(async (owned) => {
            const checkout = join(mount, 'checkout');
            expect(await readFile(join(checkout, 'example.txt'), 'utf8')).toBe(
              'verified contents\n',
            );
            const fs = createNodeFsCapability({
              workspaceDir: checkout,
              operatorHomeDir: home,
              tier: 'sandboxed',
              readOnly: false,
            });
            let replaceBeforeWriting = false;
            let candidateRefusal: string | undefined;
            const statSignature = spawnSync(
              '/usr/bin/codesign',
              ['--display', '--verbose=1', '/usr/bin/stat'],
              { encoding: 'utf8', timeout: 2_000 },
            );
            const statIdentifier = /^Identifier=([^\n]+)$/mu.exec(statSignature.stderr ?? '')?.[1];
            console.log(JSON.stringify({ systemStatSignatureIdentifier: statIdentifier }));
            const confinement = createSessionConfinement(
              {
                workspace: checkout,
                home,
                managedMacos: owned,
                nodeTestOptIn: process.env['RELAVIUM_MACOS_MANAGED_NODE'] === '1',
                observeManagedCandidateRefusal: (phase, cause) => {
                  const detail =
                    cause instanceof Error
                      ? cause.cause instanceof Error
                        ? `${cause.message} (${cause.cause.message})`
                        : cause.message
                      : 'unknown refusal';
                  candidateRefusal = `${phase}: ${detail}`;
                },
                managedFs: () => ({
                  async prepareManagedWrite(output, cancellation) {
                    if (replaceBeforeWriting) {
                      const target = join(checkout, 'created.txt');
                      const replacement = join(checkout, 'editor-replacement.txt');
                      await writeFile(replacement, await readFile(target));
                      await rename(replacement, target);
                    }
                    const write = await fs.prepareManagedWrite(output, cancellation);
                    if (output.path === 'release-result.txt')
                      return {
                        ...write,
                        async release() {
                          await write.release();
                          throw new Error(
                            'The fixture could not confirm the checked writer release.',
                          );
                        },
                      };
                    if (output.path !== 'partial-second.txt') return write;
                    return {
                      ...write,
                      async execute(...args: Parameters<typeof write.execute>) {
                        await writeFile(join(checkout, output.path), 'operator output\n', {
                          flag: 'wx',
                        });
                        return write.execute(...args);
                      },
                    };
                  },
                }),
                nativeProcesses: native,
              },
              new Set(['seatbelt']),
            );
            try {
              const detected = await confinement.detect(signal);
              if (detected.kind !== 'active')
                throw new Error(
                  `Expected managed candidate, observed ${JSON.stringify(detected)}${candidateRefusal === undefined ? '' : ` in ${candidateRefusal}`}.`,
                );
              expect(detected).toMatchObject({
                mechanism: 'seatbelt',
              });
              const gitRead = createNodeGitReadCapability({
                workspaceDir: checkout,
                fsPolicy: createFsPathPolicy({ workspaceDir: checkout }),
                nativeProcesses: native,
                confinement,
              });
              const log = await gitRead.inspect({ op: 'log', maxCount: 1 }, signal);
              expect(log).toMatchObject({ exitCode: 0, stderr: '' });
              expect(log.stdout).not.toBe('');
              expect(confinement.gitRead?.peek()).toMatchObject({
                kind: 'active',
                mechanism: 'seatbelt',
              });
              let preparationFailure: unknown;
              let readonlyScratch: string | undefined;
              let createReadonlyScratch = false;
              const processHost = createNodeProcessCapability({
                workspaceDir: checkout,
                confinement: {
                  ...confinement,
                  wrap: async (...arguments_) => {
                    try {
                      const launch = await confinement.wrap(...arguments_);
                      const publish = launch.publish;
                      const cleanup = launch.cleanup;
                      return {
                        ...launch,
                        ...(cleanup === undefined
                          ? {}
                          : {
                              async cleanup() {
                                if (createReadonlyScratch) {
                                  const scratch = launch.env['TMPDIR'];
                                  if (scratch === undefined) throw new Error('Expected scratch.');
                                  readonlyScratch = join(scratch, 'readonly-fixture');
                                  await mkdir(readonlyScratch);
                                  await writeFile(join(readonlyScratch, 'ordinary.txt'), 'fixture');
                                  await chmod(readonlyScratch, 0o555);
                                }
                                await cleanup();
                              },
                            }),
                        ...(publish === undefined
                          ? {}
                          : {
                              publish: (...args: Parameters<typeof publish>) =>
                                publish(...args).catch((cause: unknown) => {
                                  preparationFailure = cause;
                                  throw cause;
                                }),
                            }),
                      };
                    } catch (cause) {
                      preparationFailure = cause;
                      throw cause;
                    }
                  },
                },
              });
              const prepared = await processHost.prepareCommand?.(
                '/usr/bin/awk',
                ['{ print $0; print "checked output" > "created.txt" }', 'example.txt'],
                {},
                { timeoutMs: 5_000 },
                signal,
              );
              if (prepared === undefined) throw new Error('Expected a managed process command.');
              const outcome = await prepared
                .dispatch(signal, { kind: 'require' })
                .catch((cause: unknown) => {
                  throw preparationFailure ?? cause;
                });
              expect(outcome).toMatchObject({
                exitCode: 0,
                stdout: 'verified contents\n',
                stderr: '',
              });
              expect(await readFile(join(checkout, 'created.txt'), 'utf8')).toBe(
                'checked output\n',
              );
              expect(await readFile(join(checkout, 'example.txt'), 'utf8')).toBe(
                'verified contents\n',
              );
              const replacement = await processHost.prepareCommand?.(
                '/usr/bin/awk',
                ['{ print "updated output" > "created.txt" }', 'example.txt'],
                {},
                { timeoutMs: 5_000 },
                signal,
              );
              if (replacement === undefined) throw new Error('Expected a replacement command.');
              expect(await replacement.dispatch(signal, { kind: 'require' })).toMatchObject({
                exitCode: 0,
              });
              expect(await readFile(join(checkout, 'created.txt'), 'utf8')).toBe(
                'updated output\n',
              );
              const instruction = await processHost.prepareCommand?.(
                '/usr/bin/awk',
                ['{ print "generated instruction" > "example/AGENTS.md" }', 'example.txt'],
                {},
                { timeoutMs: 5_000 },
                signal,
              );
              if (instruction === undefined) throw new Error('Expected an instruction fixture.');
              expect((await instruction.dispatch(signal, { kind: 'require' })).exitCode).not.toBe(
                0,
              );
              await expect(lstat(join(checkout, 'example', 'AGENTS.md'))).rejects.toMatchObject({
                code: 'ENOENT',
              });
              const stale = await processHost.prepareCommand?.(
                '/usr/bin/awk',
                ['{ print "command output" > "created.txt" }', 'example.txt'],
                {},
                { timeoutMs: 5_000 },
                signal,
              );
              if (stale === undefined) throw new Error('Expected a stale output fixture.');
              replaceBeforeWriting = true;
              try {
                await expect(stale.dispatch(signal, { kind: 'require' })).rejects.toMatchObject({
                  code: 'unverified',
                });
              } finally {
                replaceBeforeWriting = false;
              }
              expect(preparationFailure).toMatchObject({ reason: 'stale_file' });
              expect(await readFile(join(checkout, 'created.txt'), 'utf8')).toBe(
                'updated output\n',
              );
              if ((process.umask() & 0o077) !== 0o077) {
                const restrictedMode = await processHost.prepareCommand?.(
                  '/bin/bash',
                  ['-c', 'umask 077; printf "%s\n" "private fixture" > mode-result.txt'],
                  {},
                  { timeoutMs: 5_000 },
                  signal,
                );
                if (restrictedMode === undefined) throw new Error('Expected a file mode fixture.');
                await expect(
                  restrictedMode.dispatch(signal, { kind: 'require' }),
                ).rejects.toMatchObject({ code: 'unverified' });
                await expect(lstat(join(checkout, 'mode-result.txt'))).rejects.toMatchObject({
                  code: 'ENOENT',
                });
              }
              await chmod(join(checkout, 'example'), 0o555);
              try {
                const unwritableParent = await processHost.prepareCommand?.(
                  '/usr/bin/awk',
                  [
                    '{ print "first output" > "a-output.txt"; print "second output" > "example/input.txt" }',
                    'example.txt',
                  ],
                  {},
                  { timeoutMs: 5_000 },
                  signal,
                );
                if (unwritableParent === undefined) throw new Error('Expected a parent fixture.');
                await expect(
                  unwritableParent.dispatch(signal, { kind: 'require' }),
                ).rejects.toMatchObject({ code: 'unverified' });
                await expect(lstat(join(checkout, 'a-output.txt'))).rejects.toMatchObject({
                  code: 'ENOENT',
                });
                expect(await readFile(join(checkout, 'example', 'input.txt'), 'utf8')).toBe(
                  'nested contents\n',
                );
              } finally {
                await chmod(join(checkout, 'example'), 0o755);
              }
              const partial = await processHost.prepareCommand?.(
                '/usr/bin/awk',
                [
                  '{ print $0; print "first write" > "partial-first.txt"; print "second write" > "partial-second.txt" }',
                  'example.txt',
                ],
                {},
                { timeoutMs: 5_000 },
                signal,
              );
              if (partial === undefined) throw new Error('Expected a partial publication fixture.');
              const progress: ManagedCommandProgress[] = [];
              const partialResult = await partial
                .dispatch(signal, {
                  kind: 'require',
                  recordManagedProgress: (receipt) => {
                    progress.push(receipt);
                    return Promise.resolve();
                  },
                })
                .catch((cause: unknown) => cause);
              if (!(partialResult instanceof ToolCommandStoppedError))
                throw new Error('Expected a managed command with an unconfirmed write.');
              expect(partialResult.code).toBe('unverified');
              expect(partialResult.output).toContain('verified contents\n');
              expect(progress.at(-1)).toEqual({
                exitCode: 0,
                confirmedWrites: 1,
                pendingWrite: true,
                publication: 'refused',
                cleanup: 'released',
              });
              expect(await readFile(join(checkout, 'partial-first.txt'), 'utf8')).toBe(
                'first write\n',
              );
              expect(await readFile(join(checkout, 'partial-second.txt'), 'utf8')).toBe(
                'operator output\n',
              );
              if (process.env['RELAVIUM_MACOS_MANAGED_NODE'] === '1') {
                const notices: string[] = [];
                const policy = buildTurnPolicy('auto', {
                  cache: new ApprovalCache(),
                  autoAccepted: () => true,
                  governed: new Set(['run_command']),
                  commandPaths: undefined,
                  commandProject: {
                    workRoot: checkout,
                    authorisedRoots: [checkout],
                    tempDir: root,
                  },
                  decisionLog: undefined,
                  instructionFloor: undefined,
                  reviewer: undefined,
                  confinement,
                  prompt: () => Promise.reject(new Error('The verification asked for a card.')),
                  notify: (notice) => notices.push(notice),
                });
                const confirm = policy.confirm;
                if (confirm === undefined) throw new Error('Expected the Auto approval hook.');
                preparationFailure = undefined;
                const journalPath = join(home, 'managed-command-proof.db');
                const journalDeps = { uuid: randomUUID, now: Date.now };
                const session: EffectCorrelation = {
                  kind: 'session',
                  sessionId: 'managed-proof',
                  turn: 1,
                };
                const registry = createToolRegistry({
                  tools: BUILTIN_TOOLS,
                  host: { process: processHost },
                });
                const client = createClient(journalPath);
                try {
                  runMigrations(client.db);
                  const store = createEffectJournalStore(client.db, journalDeps);
                  const isolationFlag = process.versions.node.startsWith('22.')
                    ? '--experimental-test-isolation=none'
                    : '--test-isolation=none';
                  const missingTest = await processHost.prepareCommand?.(
                    'node',
                    ['--test', isolationFlag, 'missing.test.mjs'],
                    {},
                    { timeoutMs: 5_000 },
                    signal,
                  );
                  if (missingTest === undefined)
                    throw new Error('Expected a prepared Node command.');
                  await expect(
                    missingTest.dispatch(signal, { kind: 'require' }),
                  ).rejects.toMatchObject({
                    reason: 'confinement_start_failed',
                  });
                  expect(confinement.peek()?.kind).toBe('active');
                  const nodeTest = (
                    file: string,
                    slot: number,
                    extraArgs: readonly string[] = [],
                  ) => {
                    const attempt = { providerAttempt: 0, toolCallId: `session-tool:1:${slot}` };
                    return registry.dispatch(
                      {
                        type: 'tool_call',
                        id: attempt.toolCallId,
                        name: 'run_command',
                        args: { command: 'node', args: ['--test', ...extraArgs, file] },
                      },
                      {
                        nodeId: 'managed-proof',
                        grantedToolIds: new Set(['run_command']),
                        config: {},
                        toolPolicy: { allowedCommands: [] },
                        fsScope: 'sandboxed',
                        gateApproved: false,
                        effects: createEffectJournalPort(store, session, attempt),
                        effectSlot: slot,
                        approval: { confirm },
                        signal,
                      },
                    );
                  };
                  const direct = spawnSync(
                    process.execPath,
                    ['--test', isolationFlag, 'check.test.mjs'],
                    { cwd: source, encoding: 'utf8', timeout: 5_000 },
                  );
                  expect(direct.error).toBeUndefined();
                  expect(direct.status).toBe(0);
                  const checked = await nodeTest('check.test.mjs', 0, [isolationFlag]).catch(
                    (cause: unknown) => {
                      const observed = preparationFailure ?? cause;
                      if (observed instanceof Error) throw observed;
                      throw new Error('The Node verification failed.');
                    },
                  );
                  expect(checked.output).toMatchObject({ exitCode: 0 });
                  const output = checked.output;
                  if (
                    typeof output !== 'object' ||
                    output === null ||
                    !('stdout' in output) ||
                    !('stderr' in output)
                  )
                    throw new Error('Expected the verified command output.');
                  expect(output.stdout).toContain('ordinary project test');
                  if (typeof output.stdout !== 'string')
                    throw new Error('Expected text from the confined Node test.');
                  const withoutDuration = (stdout: string) =>
                    stdout
                      .split('\n')
                      .filter((line) => !/^\s*(?:# |ℹ )?duration_ms[ :]+[\d.]+\s*$/u.test(line))
                      .map((line) => line.replace(/ \([\d.]+ms\)$/u, ''))
                      .join('\n');
                  expect(withoutDuration(output.stdout)).toBe(withoutDuration(direct.stdout));
                  expect(output.stderr).toBe(direct.stderr);
                  expect(await readFile(join(checkout, 'verified-node.txt'))).toEqual(
                    await readFile(join(source, 'verified-node.txt')),
                  );
                  preparationFailure = undefined;
                  const single = await nodeTest('single.test.mjs', 1, [isolationFlag]).catch(
                    (cause: unknown) => {
                      const observed = preparationFailure ?? cause;
                      if (observed instanceof Error) throw observed;
                      throw new Error('The in-process Node verification failed.');
                    },
                  );
                  expect(single.output).toMatchObject({ exitCode: 0 });
                  if (
                    typeof single.output !== 'object' ||
                    single.output === null ||
                    !('stdout' in single.output)
                  )
                    throw new Error('Expected the in-process test output.');
                  expect(single.output.stdout).toContain('in-process project test');
                  const savedView = await record.readAttachment();
                  if (savedView?.phase !== 'mounted')
                    throw new Error('Expected the owned mount record.');
                  const viewReceipt = savedView.facts.commandView;
                  expect(viewReceipt?.phase).toBe('released');
                  expect(viewReceipt?.workload).toMatch(/^\d{1,10}:\d{1,20}:\d{1,6}$/u);
                  expect(sawEmptiedReceipt).toBe(true);
                  expect(lostReleaseReply).toBe(true);
                  if (viewReceipt === undefined)
                    throw new Error('Expected a managed view receipt.');
                  await expect(lstat(join(mount, viewReceipt.name))).rejects.toMatchObject({
                    code: 'ENOENT',
                  });
                  const recoveryAnchor = await mkdtemp(join(mount, '.relavium-view-'));
                  await mkdir(join(recoveryAnchor, 'tree'), { mode: 0o700 });
                  await mkdir(join(recoveryAnchor, 'scratch'), { mode: 0o700 });
                  const recoveredFile = join(recoveryAnchor, 'tree', 'fixture.txt');
                  await writeFile(recoveredFile, 'fixture only\n');
                  const original = await lstat(recoveryAnchor, { bigint: true });
                  const originalTree = await lstat(join(recoveryAnchor, 'tree'), { bigint: true });
                  const originalScratch = await lstat(join(recoveryAnchor, 'scratch'), {
                    bigint: true,
                  });
                  const exact = {
                    anchor: `${original.ino}:${original.birthtimeNs}`,
                    tree: `${originalTree.ino}:${originalTree.birthtimeNs}`,
                    scratch: `${originalScratch.ino}:${originalScratch.birthtimeNs}`,
                  };
                  const paths = {
                    checkout: 'checkout',
                    view: relative(mount, join(recoveryAnchor, 'tree')),
                    protected: [record.directory],
                  };
                  const inspector = createMacosAttachmentInspector(native);
                  const wrongAnchor = await openVerifiedMacosManagedAdmission(
                    owned,
                    {
                      ...paths,
                      recovery: {
                        ...exact,
                        anchor: `${original.ino}:${original.birthtimeNs + 1n}`,
                      },
                    },
                    inspector,
                    signal,
                  ).then(
                    (admission) => ({ admission }),
                    (error: unknown) => ({ error }),
                  );
                  if ('admission' in wrongAnchor) {
                    await wrongAnchor.admission?.release();
                    throw new Error('The mismatched recovery anchor was admitted.');
                  }
                  expect(wrongAnchor.error).toMatchObject({
                    message: 'managed macOS project attachment is unavailable',
                  });
                  const wrongChild = await openVerifiedMacosManagedAdmission(
                    owned,
                    {
                      ...paths,
                      recovery: {
                        ...exact,
                        tree: `${originalTree.ino}:${originalTree.birthtimeNs + 1n}`,
                      },
                    },
                    inspector,
                    signal,
                  );
                  if (wrongChild === undefined) throw new Error('Expected recovery-only custody.');
                  try {
                    await expect(wrongChild.clearView('entire')).rejects.toThrow();
                  } finally {
                    await wrongChild.release();
                  }
                  expect(await readFile(recoveredFile, 'utf8')).toBe('fixture only\n');
                  await rmdir(join(recoveryAnchor, 'scratch'));
                  const recovered = await openVerifiedMacosManagedAdmission(
                    owned,
                    {
                      ...paths,
                      recovery: exact,
                    },
                    inspector,
                    signal,
                  );
                  if (recovered === undefined)
                    throw new Error('Expected exact view recovery custody.');
                  try {
                    await recovered.clearView('recovery-contents');
                    expect(await readdir(recoveryAnchor)).toEqual([]);
                    await recovered.clearView('empty-anchor');
                  } finally {
                    await recovered.release();
                  }
                  await expect(lstat(recoveryAnchor)).rejects.toMatchObject({ code: 'ENOENT' });
                  const liveAnchor = await mkdtemp(join(mount, '.relavium-view-'));
                  const liveTree = join(liveAnchor, 'tree');
                  await mkdir(liveTree, { mode: 0o700 });
                  await mkdir(join(liveAnchor, 'scratch'), { mode: 0o700 });
                  const liveView = await openVerifiedMacosManagedAdmission(
                    owned,
                    { ...paths, view: relative(mount, liveTree) },
                    inspector,
                    signal,
                  );
                  if (liveView === undefined)
                    throw new Error('Expected ordinary native view custody.');
                  try {
                    await liveView.clearView('recovery-contents');
                    await liveView.clearView('recovery-contents');
                    expect(await readdir(liveAnchor)).toEqual([]);
                    await liveView.clearView('empty-anchor');
                  } finally {
                    await liveView.release();
                  }
                  await expect(lstat(liveAnchor)).rejects.toMatchObject({ code: 'ENOENT' });
                  expect(await readFile(join(checkout, 'in-process-result.txt'), 'utf8')).toBe(
                    'confirmed without subprocesses\n',
                  );
                  const slowTest = await processHost.prepareCommand?.(
                    'node',
                    ['--test', isolationFlag, 'timeout.test.mjs'],
                    {},
                    { timeoutMs: 3_000 },
                    signal,
                  );
                  if (slowTest === undefined) throw new Error('Expected a prepared timeout test.');
                  const timedOut = await slowTest
                    .dispatch(signal, { kind: 'require' })
                    .catch((cause: unknown) => cause);
                  if (!(timedOut instanceof ToolCommandStoppedError))
                    throw new Error('Expected a managed command timeout.');
                  expect(timedOut).toMatchObject({ code: 'timed_out', managed: true });
                  expect(timedOut.output).toContain('managed timeout test started');
                  await expect(lstat(join(checkout, 'timed-out-result.txt'))).rejects.toMatchObject(
                    {
                      code: 'ENOENT',
                    },
                  );
                  const afterTimeout = await record.readAttachment();
                  if (
                    afterTimeout?.phase !== 'mounted' ||
                    afterTimeout.facts.commandView === undefined
                  )
                    throw new Error('Expected the timed-out workload receipt.');
                  expect(afterTimeout.facts.commandView.phase).toBe('released');
                  expect(afterTimeout.facts.commandView.identity).not.toBe(viewReceipt.identity);
                  expect(afterTimeout.facts.commandView.workload).toMatch(
                    /^\d{1,10}:\d{1,20}:\d{1,6}$/u,
                  );
                  await expect(
                    lstat(join(mount, afterTimeout.facts.commandView.name)),
                  ).rejects.toMatchObject({
                    code: 'ENOENT',
                  });
                  await expect(
                    nodeTest('release.test.mjs', 2, [isolationFlag]),
                  ).rejects.toMatchObject({
                    code: 'unverified',
                    recoverable: false,
                    managedProgress: { publication: 'complete', cleanup: 'unconfirmed' },
                  });
                  expect(await readFile(join(checkout, 'release-result.txt'), 'utf8')).toBe(
                    'confirmed\n',
                  );
                } finally {
                  client.sqlite.close();
                }
                const reopened = createClient(journalPath);
                try {
                  const { disclosures } = createEffectJournalStore(
                    reopened.db,
                    journalDeps,
                  ).readSessionDisclosureSnapshot('managed-proof');
                  expect(disclosures).toEqual([
                    {
                      toolId: 'run_command',
                      state: 'committed',
                      reason: 'turn_incomplete',
                      managedCommand: {
                        exitCode: 0,
                        confirmedWrites: 1,
                        pendingWrite: false,
                        publication: 'complete',
                        cleanup: 'released',
                      },
                    },
                    {
                      toolId: 'run_command',
                      state: 'committed',
                      reason: 'turn_incomplete',
                      managedCommand: {
                        exitCode: 0,
                        confirmedWrites: 1,
                        pendingWrite: false,
                        publication: 'complete',
                        cleanup: 'released',
                      },
                    },
                    {
                      toolId: 'run_command',
                      state: 'ambiguous',
                      reason: 'unresolved',
                      managedCommand: {
                        exitCode: 0,
                        confirmedWrites: 1,
                        pendingWrite: false,
                        publication: 'complete',
                        cleanup: 'unconfirmed',
                      },
                    },
                  ]);
                } finally {
                  reopened.sqlite.close();
                }
                expect(notices).toEqual([
                  'Command ran confined: no network, writes inside the workspace and scratch.',
                ]);
                expect(await readFile(join(checkout, 'verified-node.txt'), 'utf8')).toBe(
                  'ordinary project test passed\n',
                );
                console.log(
                  JSON.stringify({
                    nodeVersion: process.versions.node,
                    limitedWorkloadEquivalent: true,
                    timedOutWorkloadRetiredWithoutPublication: true,
                  }),
                );
              }
              const control = await processHost.prepareCommand?.(
                '/usr/bin/true',
                [],
                {},
                {
                  timeoutMs: 5_000,
                },
                signal,
              );
              if (control === undefined) throw new Error('Expected a managed no-output command.');
              createReadonlyScratch = true;
              expect(await control.dispatch(signal, { kind: 'require' })).toMatchObject({
                exitCode: 0,
              });
              createReadonlyScratch = false;
              if (readonlyScratch === undefined) throw new Error('Expected read-only fixture.');
              await expect(lstat(readonlyScratch)).rejects.toMatchObject({ code: 'ENOENT' });
              const measure = async (kind: 'release' | 'require') => {
                const started = performance.now();
                expect(await control.dispatch(signal, { kind })).toMatchObject({ exitCode: 0 });
                return performance.now() - started;
              };
              const warmups = 20;
              const pairs = 200;
              const warm: number[] = [];
              for (let index = 0; index < warmups + pairs; index++) {
                const confinedFirst = index % 2 !== 0;
                const first = await measure(confinedFirst ? 'require' : 'release');
                const second = await measure(confinedFirst ? 'release' : 'require');
                if (index >= warmups) warm.push(confinedFirst ? first - second : second - first);
              }
              console.log(
                JSON.stringify({
                  managedProductionPathFixtureWarmups: warmups,
                  managedProductionPathFixtureWarmPairs: warm.length,
                  managedProductionPathFixtureWarmAddedP95Ms: p95(warm),
                }),
              );
              const fixtureAnchor = await mkdtemp(join(mount, '.relavium-view-'));
              const fixtureTree = join(fixtureAnchor, 'tree');
              const fixtureScratch = join(fixtureAnchor, 'scratch');
              await mkdir(fixtureTree, { mode: 0o700 });
              await mkdir(fixtureScratch, { mode: 0o700 });
              await writeFile(join(fixtureTree, 'fixture.txt'), 'retired fixture\n');
              const stamp = async (path: string) => {
                const info = await lstat(path, { bigint: true });
                return `${info.ino}:${info.birthtimeNs}`;
              };
              interruptedView = {
                operation: randomUUID(),
                name: basename(fixtureAnchor),
                identity: await stamp(fixtureAnchor),
                treeIdentity: await stamp(fixtureTree),
                scratchIdentity: await stamp(fixtureScratch),
                boot: randomUUID(),
                phase: 'owned',
              };
            } catch (cause) {
              reportedFailure = cause;
              console.error(
                'Managed checkout fixture failed before closing the command host.',
                cause,
              );
              throw cause;
            } finally {
              await confinement.close();
            }
          });
        } catch (cause) {
          if (cause !== reportedFailure)
            console.error('Managed checkout fixture could not close the command host.', cause);
          throw cause;
        } finally {
          await attachment.close();
        }
        const detached = await record.readAttachment();
        if (detached?.phase !== 'detached' || detached.facts.commandView?.phase !== 'released')
          throw new Error('Expected the released managed view in the detached receipt.');
        const { operation, name, identity: viewIdentity } = detached.facts.commandView;
        const priorReceipt = {
          ...detached,
          facts: {
            ...detached.facts,
            commandView: { operation, name, identity: viewIdentity, phase: 'released' },
          },
        };
        const attachmentPath = join(record.directory, 'attachment.json');
        const currentBytes = await readFile(attachmentPath);
        try {
          await writeFile(
            attachmentPath,
            JSON.stringify({
              version: 1,
              projectIdentity: identity(await lstat(record.directory, { bigint: true })),
              receipt: priorReceipt,
            }),
          );
          const legacy = await record.readAttachment();
          if (legacy?.phase !== 'detached')
            throw new Error('Expected the legacy detached receipt.');
          expect(legacy.facts.volumeUuid).toBe(detached.facts.volumeUuid);
          expect(legacy.facts.commandView).toBeUndefined();
        } finally {
          await writeFile(attachmentPath, currentBytes);
        }
        // Simulate a prior-boot receipt only after this real disposable media has been detached.
        // The recovery must still reacquire the registered volume and delete only the recorded view.
        const recoveryCase = interruptedView;
        if (recoveryCase === undefined) throw new Error('Expected the interrupted view fixture.');
        const mediaSuffix = detached.facts.media.slice(36);
        const interruptedReceipt = {
          ...detached,
          phase: 'mounted',
          boot: recoveryCase.boot,
          facts: {
            ...detached.facts,
            media: recoveryCase.boot + mediaSuffix,
            commandView: recoveryCase,
          },
        };
        await writeFile(
          attachmentPath,
          JSON.stringify({
            version: 1,
            projectIdentity: identity(await lstat(record.directory, { bigint: true })),
            receipt: interruptedReceipt,
          }),
        );
        const beforeDispatch = new AbortController();
        const cancelled = new Error(
          'The fixture cancelled the first recovery attach before dispatch.',
        );
        await expect(
          attachEnrolledMacosProject(
            {
              ...record,
              async saveAttachment(receipt, verify) {
                await record.saveAttachment(receipt, verify);
                if (receipt.phase === 'attaching') beforeDispatch.abort(cancelled);
              },
            },
            native,
            beforeDispatch.signal,
          ),
        ).rejects.toBe(cancelled);
        expect(await record.readAttachment()).toMatchObject({
          phase: 'not-started',
          previousFacts: {
            commandView: { operation: recoveryCase.operation, boot: recoveryCase.boot },
          },
        });
        const reopened = await attachEnrolledMacosProject(record, native, signal);
        try {
          await reopened.withAttachment(async () => {
            await expect(lstat(join(mount, recoveryCase.name))).rejects.toMatchObject({
              code: 'ENOENT',
            });
            expect(await record.readAttachment()).toMatchObject({
              phase: 'mounted',
              facts: { commandView: { operation: recoveryCase.operation, phase: 'released' } },
            });
          });
        } finally {
          await reopened.close();
        }
      });
    } finally {
      const current = await lstat(mount, { bigint: true }).catch(() => undefined);
      const parent = await lstat(root, { bigint: true });
      if (current !== undefined && current.dev === parent.dev)
        await rm(root, { recursive: true, force: true });
    }
  },
  105_000,
);
