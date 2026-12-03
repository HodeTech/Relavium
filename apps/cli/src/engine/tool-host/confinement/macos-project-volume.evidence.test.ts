import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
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
    const inspectMount = () =>
      volumeInfo.parse(
        JSON.parse(
          run(
            '/usr/bin/plutil',
            ['-convert', 'json', '-o', '-', '--', '-'],
            root,
            run('/usr/sbin/diskutil', ['info', '-plist', mountpoint]),
          ),
        ),
      );

    // Cleanup never recursively traverses a mounted image, even when a test assertion fails.
    const detach = async () => {
      if ((await lstat(mountpoint, { bigint: true })).dev !== hostDevice)
        hdiutil('detach', mountpoint);
      if ((await lstat(mountpoint, { bigint: true })).dev !== hostDevice)
        throw new Error('The disposable fixture did not detach.');
    };
    const createImage = (path: string) =>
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
    const attach = (path: string) =>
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
      createImage(image);
      const imageCreationMs = performance.now() - created;
      const imageHandle = await open(image, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const backing = identity(await imageHandle.stat({ bigint: true }));
        const attaching = performance.now();
        attach(image);
        const imageAttachMs = performance.now() - attaching;
        const mount = inspectMount();
        const mountRoot = await lstat(mountpoint, { bigint: true });
        expect(mountRoot.isDirectory()).toBe(true);
        expect(mountRoot.dev).not.toBe(hostDevice);

        const assertIdentity = async () => {
          signal.throwIfAborted();
          if (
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
        const confined = (program: string, args: readonly string[]) =>
          run(
            '/usr/bin/sandbox-exec',
            ['-D', `VIEW=${view}`, '-p', seatbelt, program, ...args],
            view,
          );
        await assertIdentity();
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
          await assertIdentity();
          expect(await readFile(join(checkout, 'input.txt'), 'utf8')).toBe(fixtureInput);
          await prepared.execute(signal);
        } finally {
          await prepared.release();
        }
        const checkedCreateMs = performance.now() - publishStart;
        expect(await readFile(target, 'utf8')).toBe(fixtureOutput);

        const attribute = 'user.relavium-fixture';
        run('/usr/bin/xattr', ['-w', attribute, 'opaque fixture metadata', target]);
        const ready = await prepareWrite(
          { kind: 'write', path: target, content: replacementOutput },
          signal,
        );
        const replaceStart = performance.now();
        try {
          expect(ready.before).toBe(fixtureOutput);
          await assertIdentity();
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
        const replacement = await prepareWrite(
          { kind: 'write', path: target, content: 'another revision\n' },
          signal,
        );
        try {
          expect(replacement.before).toBe(replacementOutput);
          await writeFile(target, 'operator edit\n');
          await expect(replacement.execute(signal)).rejects.toThrow();
          expect(await readFile(target, 'utf8')).toBe('operator edit\n');
        } finally {
          await replacement.release();
        }

        const timed = async (restricted: boolean) => {
          const start = performance.now();
          if (restricted) {
            await assertIdentity();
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

        await detach();
        createImage(secondImage);
        attach(secondImage);
        expect(inspectMount().VolumeUUID).not.toBe(mount.VolumeUUID);
        await expect(assertIdentity()).rejects.toThrow('The project volume identity changed.');
        await detach();
        attach(image);
        expect(inspectMount().VolumeUUID).toBe(mount.VolumeUUID);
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
            ordinaryVerifiedCheckout: true,
            replacementMountRefused: true,
            originalImageReopened: true,
            concurrentEditPreserved: true,
          }),
        );
      } finally {
        await imageHandle.close();
      }
    } finally {
      await detach();
      await rm(root, { recursive: true, force: true });
    }
  },
  55_000,
);
