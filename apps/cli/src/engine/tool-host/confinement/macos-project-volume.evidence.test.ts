import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  rmdir,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { z } from 'zod';

import { createNodeFsCapability } from '../fs.js';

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

const volumeInfo = z.object({
  DeviceIdentifier: z.string().regex(/^disk\d+s\d+$/u),
  FilesystemType: z.literal('apfs'),
  VolumeUUID: z.string().uuid(),
});

const imageList = z.object({
  images: z.array(z.object({ 'image-path': z.string() }).passthrough()),
});
const attachedImage = z.object({
  'image-path': z.string(),
  'system-entities': z.array(
    z.object({
      'mount-point': z.string().optional(),
      'dev-entry': z.string().regex(/^\/dev\/disk\d+(?:s\d+)*$/u),
    }),
  ),
});

const fixtureInput = 'relavium-fixture\n';
const fixtureOutput = 'generated\n';
const replacementOutput = 'replacement\n';

function identity(value: { dev: bigint; ino: bigint; birthtimeNs: bigint }): string {
  return `${value.dev}:${value.ino}:${value.birthtimeNs}`;
}

function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round((sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0) * 100) / 100;
}

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_MACOS_PROJECT_VOLUME'] !== '1')(
  'exercises mounted project identity, a private command, and checked macOS publication',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-project-volume-')));
    const mountpoint = join(root, 'volume');
    const home = join(root, 'operator');
    const seed = join(root, 'seed');
    const checkout = join(mountpoint, 'checkout');
    const view = join(mountpoint, 'view');
    const image = join(root, 'project.sparseimage');
    const secondImage = join(root, 'second.sparseimage');
    const hostDevice = (await lstat(root, { bigint: true })).dev;
    const signal = AbortSignal.timeout(45_000);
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
    const run = (program: string, args: readonly string[], cwd = root, input?: string) =>
      execFileSync(program, args, {
        cwd,
        env,
        input,
        encoding: 'utf8',
        timeout: 8_000,
        maxBuffer: 131_072,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    const hdiutil = (...args: string[]) => run('/usr/bin/hdiutil', args);
    const git = (cwd: string, ...args: string[]) => run('/usr/bin/git', args, cwd).trim();
    const decodePlist = (input: string): unknown =>
      JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', '-'], root, input));
    const inspectMount = () =>
      volumeInfo.parse(decodePlist(run('/usr/sbin/diskutil', ['info', '-plist', mountpoint])));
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
      const volume = image?.['system-entities'].find(
        (entry) => entry['mount-point'] === mountpoint,
      );
      const facts = inspectMount();
      const directory = await lstat(mountpoint, { bigint: true });
      if (
        volume?.['dev-entry'] !== `/dev/${facts.DeviceIdentifier}` ||
        !directory.isDirectory() ||
        directory.dev === hostDevice
      )
        throw new Error('The mounted device does not belong to the fixture image.');
      return { facts, directory };
    };

    // Re-identify a fixture attachment before detaching. Preserve any unidentified mount.
    const detach = async () => {
      for (const row of attachedImages()) {
        const path = row['image-path'];
        const entities = row['system-entities'];
        const mounted = entities.filter((entry) => entry['mount-point'] !== undefined);
        const local = mounted.find((entry) => entry['mount-point'] === mountpoint);
        if (mounted.length > Number(local !== undefined))
          throw new Error('Unexpected fixture mount path.');
        await checkBacking(path);
        if (local !== undefined) await bindMount(path);
        const device =
          local?.['dev-entry'] ??
          entities.find((entry) => /^\/dev\/disk\d+$/u.test(entry['dev-entry']))?.['dev-entry'];
        if (device === undefined) throw new Error('Could not identify the disposable attachment.');
        hdiutil('detach', device);
      }
      if ((await lstat(mountpoint, { bigint: true })).dev !== hostDevice)
        throw new Error('An unverified attachment occupies the fixture mountpoint.');
    };
    const createImage = async (path: string) => {
      hdiutil(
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
    try {
      await Promise.all([mkdir(home, { mode: 0o700 }), mkdir(seed, { mode: 0o700 })]);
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
      const imageHandle = await open(image, constants.O_RDONLY | constants.O_NOFOLLOW);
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

        git(root, 'clone', '--quiet', '--no-checkout', '--no-local', '--', seed, checkout);
        git(checkout, 'checkout', '--quiet', '--detach', revision);
        expect(git(checkout, 'rev-parse', 'HEAD')).toBe(revision);
        expect((await lstat(checkout, { bigint: true })).dev).toBe(mountRoot.dev);
        expect(await readFile(join(checkout, 'input.txt'), 'utf8')).toBe(fixtureInput);

        await mkdir(view, { mode: 0o700 });
        run('/bin/cp', ['-c', join(checkout, 'input.txt'), join(view, 'input.txt')]);
        expect((await lstat(view, { bigint: true })).dev).toBe(mountRoot.dev);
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
        const assertPreparedView = async () => {
          await assertIdentity();
          await Promise.all(checks.map((check) => check()));
        };
        const confined = (program: string, args: readonly string[]) =>
          run(
            '/usr/bin/sandbox-exec',
            ['-D', `VIEW=${view}`, '-p', seatbelt, program, ...args],
            view,
          );
        await assertPreparedView();
        const generate = '{ print $0; print "generated" > "result.txt" }';
        const commandStart = performance.now();
        expect(confined('/usr/bin/awk', [generate, 'input.txt'])).toBe(fixtureInput);
        const privateCommandMs = performance.now() - commandStart;
        expect((await readdir(view)).sort()).toEqual(['input.txt', 'result.txt']);
        expect(await readFile(join(view, 'input.txt'), 'utf8')).toBe(fixtureInput);
        const generated = join(view, 'result.txt');
        const output = await open(generated, constants.O_RDONLY | constants.O_NOFOLLOW);
        let contents: string;
        try {
          const stat = await output.stat({ bigint: true });
          expect(stat.isFile()).toBe(true);
          expect(stat.dev).toBe(mountRoot.dev);
          expect(stat.nlink).toBe(1n);
          expect(stat.size).toBe(BigInt(fixtureOutput.length));
          contents = await output.readFile({ encoding: 'utf8' });
          expect(contents).toBe(fixtureOutput);
        } finally {
          await output.close();
        }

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
        const replaceStart = performance.now();
        const ready = await prepareWrite(
          { kind: 'write', path: target, content: replacementOutput },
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
        await createImage(secondImage);
        const replacementMount = await attach(secondImage);
        expect(replacementMount.facts.VolumeUUID).not.toBe(attached.facts.VolumeUUID);
        await expect(assertIdentity()).rejects.toThrow('The project volume identity changed.');
        await detach();
        const reopened = await attach(image);
        expect(reopened.facts.VolumeUUID).toBe(attached.facts.VolumeUUID);
        expect(identity(await lstat(image, { bigint: true }))).toBe(backing);
        expect(await readFile(target, 'utf8')).toBe('operator edit\n');
        await detach();

        console.log(
          JSON.stringify({
            architecture: process.arch,
            kernel: release(),
            osBuild: run('/usr/bin/sw_vers', ['-buildVersion']).trim(),
            imageCreationMs,
            imageAttachMs,
            privateCommandMs,
            checkedCreateMs,
            checkedReplacementMs,
            preparedViewLaunchAddedP95Ms: p95(samples),
            fixedRevisionCheckoutObserved: true,
            replacementMountRefused: true,
            originalImageReopened: true,
            concurrentEditPreserved: true,
          }),
        );
      } finally {
        await imageHandle.close();
      }
    } finally {
      await releasePins();
      await detach();
      await rmdir(mountpoint);
      await rm(root, { recursive: true, force: true });
    }
  },
  55_000,
);
