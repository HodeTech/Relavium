import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, fstatSync, lstatSync, realpathSync, type BigIntStats } from 'node:fs';
import { lstat, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';
import { setTimeout as pause } from 'node:timers/promises';
import { TextDecoder } from 'node:util';
import { expect, it } from 'vitest';
import { z } from 'zod';

import {
  createNativeProcessController,
  type NativeProcessController,
} from '../../../process/native-process-owner.js';
import { createNodeFsCapability } from '../fs.js';
import { createNodeProcessCapability } from '../process.js';
import { macosLauncherWorkloads, macosWorkloads } from './macos-workload-fixtures.test-support.js';
import type { SessionConfinement } from './provider.js';

const fixture = process.env['RELAVIUM_MACOS_CORPUS_PUBLICATION'];
const requestSchema = z
  .object({
    action: z.enum(['dispatch', 'publish']),
    id: z.string().regex(/^V(?:0[1-9]|1[0-9]|20)$/u),
    view: z.string().regex(/^\d+:\d+$/u),
  })
  .strict();
const recipeSchema = z
  .object({ env: z.record(z.string(), z.string()), nodeHash: z.string().regex(/^[0-9a-f]{64}$/u) })
  .strict();
const started = `printf 'relavium-ready\\n' >&3 || exit 125; exec 3>&-; exec "$@"`;
const systemWrapper = '/usr/bin/sandbox-exec';
const systemShell = '/bin/bash';
const cases = [
  ['V02', 'out.txt'],
  ['V16', 'Cargo.lock'],
  ['V17', 'Cargo.lock'],
] as const;

const attachmentReport = z.object({
  images: z.array(
    z.object({
      'image-path': z.string(),
      'system-entities': z.array(
        z.object({ 'dev-entry': z.string(), 'mount-point': z.string().optional() }),
      ),
    }),
  ),
});
const mountReport = z.object({
  DeviceIdentifier: z.string().regex(/^disk\d+s\d+$/u),
  FilesystemType: z.literal('apfs'),
  VolumeUUID: z.string().uuid(),
});

function stamp(file: { dev: bigint; ino: bigint; birthtimeNs: bigint }): string {
  return `${file.dev}:${file.ino}:${file.birthtimeNs}`;
}

async function verifyGroupClosed(pid: number): Promise<void> {
  const deadline = performance.now() + 2_000;
  for (;;) {
    try {
      process.kill(-pid, 0);
    } catch (cause) {
      if (typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'ESRCH')
        return;
      throw cause;
    }
    if (performance.now() >= deadline)
      throw new Error('A managed fixture process group is still present.');
    await pause(10);
  }
}

it.skipIf(process.platform !== 'darwin' || fixture === undefined)(
  'runs the fixed managed macOS workloads and checked output publications through the CLI host',
  async () => {
    if (fixture === undefined) throw new Error('A disposable fixture path is required.');
    const root = await realpath(fixture);
    // Keep this bridge confined to the explicitly prepared, private local prototype.
    expect(dirname(root)).toBe('/private/tmp');
    expect(basename(root)).toMatch(/^relavium-managed-corpus\.[A-Za-z0-9]+$/u);
    const owner = await lstat(root, { bigint: true });
    expect(owner.isDirectory()).toBe(true);
    expect(owner.uid).toBe(BigInt(process.getuid?.() ?? -1));
    expect(owner.mode & 0o777n).toBe(0o700n);
    const mount = join(root, 'mounted');
    const image = join(root, 'cohort.sparseimage');
    let publicationHome: string | undefined;
    let custodyVerified = true;
    const imageHandle = await open(
      image,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const mountHandle = await open(
        mount,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY,
      );
      try {
        const mounted = await mountHandle.stat({ bigint: true });
        expect(mounted.isDirectory()).toBe(true);
        expect(mounted.dev).not.toBe(owner.dev);
        const backing = await imageHandle.stat({ bigint: true });
        expect(backing.isFile() && backing.nlink === 1n).toBe(true);
        expect(backing.dev).toBe(owner.dev);
        expect(backing.uid).toBe(owner.uid);
        const run = (program: string, args: readonly string[], input?: string) =>
          execFileSync(program, args, {
            cwd: root,
            env: { LANG: 'C', PATH: '/usr/bin:/bin' },
            timeout: 8_000,
            maxBuffer: 131_072,
            encoding: 'utf8',
            input,
          });
        const decodePlist = (value: string): unknown =>
          JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', '-'], value));
        const volume = mountReport.parse(
          decodePlist(run('/usr/sbin/diskutil', ['info', '-plist', mount])),
        );
        const attached = attachmentReport.parse(
          decodePlist(run('/usr/bin/hdiutil', ['info', '-plist'])),
        );
        const ownerRows = attached.images
          .filter((entry) => entry['image-path'] === image)
          .flatMap((entry) => entry['system-entities'])
          .filter((entry) => entry['mount-point'] === mount);
        expect(ownerRows).toHaveLength(1);
        expect(ownerRows[0]?.['dev-entry']).toBe(`/dev/${volume.DeviceIdentifier}`);
        expect(stamp(await lstat(image, { bigint: true }))).toBe(stamp(backing));
        expect(`${mounted.dev}:${mounted.ino}:/dev/${volume.DeviceIdentifier}`).toBe(
          process.env['RELAVIUM_MACOS_CORPUS_MOUNT'],
        );

        const home = await mkdtemp(join(root, 'publication-home-'));
        publicationHome = home;
        const manifest = recipeSchema.parse(
          JSON.parse(await readFile(join(root, 'cohort-recipe.json'), 'utf8')),
        );
        const workloadById = new Map(
          [...macosWorkloads, ...macosLauncherWorkloads].map((row) => [row.id, row]),
        );
        const viewPath = join(mount, 'view');
        const basePolicy = join(root, 'corpus.sb');
        const cliPolicies = new Map(
          ['V04', 'V05', 'V06'].map((id) => [id, join(root, `corpus-${id}.sb`)]),
        );
        const observer = join(root, 'observe-output');
        const checkedGit = join(root, 'checked', 'git');
        const checkedNode = join(root, 'official-node', 'bin', 'node');
        const runtimeBindings = new Map<string, string>();
        const version = (file: BigIntStats) =>
          `${stamp(file)}:${file.mode}:${file.uid}:${file.gid}:${file.nlink}:${file.size}:${file.mtimeNs}:${file.ctimeNs}`;
        for (const path of [
          basePolicy,
          ...cliPolicies.values(),
          observer,
          checkedGit,
          checkedNode,
          systemWrapper,
          systemShell,
        ]) {
          const file = lstatSync(path, { bigint: true });
          expect(file.isFile() && file.nlink === 1n && (file.mode & 0o022n) === 0n).toBe(true);
          expect(file.uid).toBe(path === systemWrapper || path === systemShell ? 0n : owner.uid);
          runtimeBindings.set(path, version(file));
        }
        for (const [program, identifier] of [
          [systemWrapper, 'com.apple.sandbox-exec'],
          [systemShell, 'com.apple.bash'],
          [checkedGit, 'com.apple.git'],
        ] as const) {
          run('/usr/bin/codesign', [
            '--verify',
            '--strict',
            '--test-requirement',
            `=anchor apple and identifier "${identifier}"`,
            program,
          ]);
          expect(version(lstatSync(program, { bigint: true }))).toBe(runtimeBindings.get(program));
        }
        const nodeExecutable = await open(
          checkedNode,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const initial = await nodeExecutable.stat({ bigint: true });
          expect(version(initial)).toBe(runtimeBindings.get(checkedNode));
          expect(initial.size > 0n && initial.size <= 128n * 1024n * 1024n).toBe(true);
          const buffer = Buffer.alloc(256 * 1024);
          const total = Number(initial.size);
          const hash = createHash('sha256');
          for (let offset = 0; offset < total; ) {
            const { bytesRead } = await nodeExecutable.read(
              buffer,
              0,
              Math.min(total - offset, buffer.length),
              offset,
            );
            if (bytesRead === 0)
              throw new Error('The fixture Node image ended before its recorded size.');
            hash.update(buffer.subarray(0, bytesRead));
            offset += bytesRead;
          }
          expect(hash.digest('hex')).toBe(manifest.nodeHash);
          expect(version(await nodeExecutable.stat({ bigint: true }))).toBe(version(initial));
        } finally {
          await nodeExecutable.close();
        }
        const verifyMount = () => {
          expect(stamp(fstatSync(mountHandle.fd, { bigint: true }))).toBe(stamp(mounted));
          expect(stamp(fstatSync(imageHandle.fd, { bigint: true }))).toBe(stamp(backing));
          expect(stamp(lstatSync(mount, { bigint: true }))).toBe(stamp(mounted));
          expect(stamp(lstatSync(image, { bigint: true }))).toBe(stamp(backing));
        };

        let handoff: { id: string; view: string; output: string } | undefined;
        const native = createNativeProcessController();
        const publish = async (id: string, cancel: AbortSignal) => {
          const selected = cases.find(([row]) => row === id);
          if (selected === undefined) throw new Error('Unexpected publication fixture row.');
          const [, name] = selected;
          const authorized = handoff;
          handoff = undefined;
          if (authorized?.id !== id) throw new Error('Expected a completed fixture output.');
          verifyMount();
          const parcel = join(mount, 'checked-publications', id);
          const checkout = join(parcel, 'checkout');
          const view = viewPath;
          expect(await realpath(checkout)).toBe(checkout);
          expect(await realpath(view)).toBe(view);
          const originalRoot = await lstat(checkout, { bigint: true });
          const observedRoot = await lstat(view, { bigint: true });
          expect(originalRoot.isDirectory() && observedRoot.isDirectory()).toBe(true);
          expect(originalRoot.dev).toBe(mounted.dev);
          expect(observedRoot.dev).toBe(mounted.dev);
          expect(stamp(observedRoot)).toBe(authorized.view);

          const start = performance.now();
          const output = await open(
            join(view, name),
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          );
          try {
            const file = await output.stat({ bigint: true });
            expect(version(file)).toBe(authorized.output);
            expect(file.isFile() && file.dev === mounted.dev && file.nlink === 1n).toBe(true);
            expect(file.size > 0n && file.size <= 64n * 1024n).toBe(true);
            const buffer = Buffer.alloc(Number(file.size) + 1);
            const { bytesRead } = await output.read(buffer, 0, buffer.length, 0);
            expect(BigInt(bytesRead)).toBe(file.size);
            const data = buffer.subarray(0, bytesRead);
            const current = await output.stat({ bigint: true });
            expect(stamp(current)).toBe(stamp(file));
            expect([current.size, current.nlink, current.mtimeNs, current.ctimeNs]).toEqual([
              file.size,
              file.nlink,
              file.mtimeNs,
              file.ctimeNs,
            ]);
            const host = await open(
              home,
              constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY,
            );
            try {
              expect(version(lstatSync(observer, { bigint: true }))).toBe(
                runtimeBindings.get(observer),
              );
              const observation: unknown = JSON.parse(
                execFileSync(observer, ['check-output'], {
                  cwd: root,
                  env: { LANG: 'C', PATH: '/usr/bin:/bin' },
                  timeout: 5_000,
                  maxBuffer: 1024,
                  encoding: 'utf8',
                  stdio: ['ignore', 'pipe', 'pipe', mountHandle.fd, host.fd, output.fd],
                }),
              );
              expect(observation).toEqual({ ordinary: true });
              expect(version(await output.stat({ bigint: true }))).toBe(version(current));
            } finally {
              await host.close();
            }
            const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
            expect(content.includes('\0')).toBe(false);
            const fs = createNodeFsCapability({
              tier: 'sandboxed',
              workspaceDir: checkout,
              operatorHomeDir: home,
              readOnly: false,
            });
            const target = join(checkout, name);
            const prepared = await fs.prepareWrite?.(
              { kind: 'write', path: target, content },
              cancel,
            );
            if (prepared === undefined) throw new Error('Checked file writer unavailable.');
            try {
              expect(prepared.before).toBeNull();
              expect(stamp(await lstat(mount, { bigint: true }))).toBe(stamp(mounted));
              expect(stamp(await lstat(image, { bigint: true }))).toBe(stamp(backing));
              expect(stamp(await lstat(checkout, { bigint: true }))).toBe(stamp(originalRoot));
              expect(stamp(await lstat(view, { bigint: true }))).toBe(stamp(observedRoot));
              expect(version(await output.stat({ bigint: true }))).toBe(version(current));
              expect(version(await lstat(join(view, name), { bigint: true }))).toBe(
                version(current),
              );
              await prepared.execute(cancel);
            } finally {
              await prepared.release();
            }
            const published = await readFile(target);
            expect(published).toEqual(data);
            return {
              publicationMs: performance.now() - start,
              publishedSha256: createHash('sha256').update(published).digest('hex'),
            };
          } finally {
            await output.close();
          }
        };

        const runtimes = new Map(
          Array.from(workloadById, ([id, workload]) => {
            const isPythonModule = id === 'V11' || id === 'V13';
            const name = isPythonModule
              ? 'python'
              : /^(V01|V02|V03)$/u.test(id)
                ? 'node'
                : workload.program;
            expect(name).toMatch(/^[a-z-]+$/u);
            const selected = join(root, 'bin', name);
            const executable = realpathSync.native(selected);
            expect(isAbsolute(executable)).toBe(true);
            if (name === 'git') expect(executable).toBe(checkedGit);
            if (name === 'node') expect(executable).toBe(checkedNode);
            const launchArgs = isPythonModule
              ? ['-m', workload.program, ...workload.args]
              : workload.args;
            const info = lstatSync(executable, { bigint: true });
            expect(info.isFile()).toBe(true);
            return [
              id,
              { executable, selected, launchArgs, isPythonModule, version: version(info) },
            ] as const;
          }),
        );
        const dispatch = async (id: string, expectedView: string, cancel: AbortSignal) => {
          handoff = undefined;
          cancel.throwIfAborted();
          verifyMount();
          const runtime = runtimes.get(id);
          if (runtime === undefined) throw new Error('Unexpected command fixture row.');
          const { executable, selected, launchArgs, isPythonModule } = runtime;
          const policy = cliPolicies.get(id) ?? basePolicy;
          const env = { ...manifest.env };
          if (!isPythonModule) delete env['PYTHONPATH'];
          const initialView = lstatSync(viewPath, { bigint: true });
          expect(initialView.isDirectory()).toBe(true);
          expect(initialView.dev).toBe(mounted.dev);
          expect(`${initialView.dev}:${initialView.ino}`).toBe(expectedView);
          let healthy = true;
          const active = {
            kind: 'active',
            mechanism: 'seatbelt',
            version: 'fixture-only',
          } as const;
          const unavailable = { kind: 'unavailable', reason: 'start-failed' } as const;
          const confinement: SessionConfinement = {
            detect: () => Promise.resolve(healthy ? active : unavailable),
            peek: () => (healthy ? active : unavailable),
            startFailed: () => {
              healthy = false;
            },
            outcomeUnverified: () => {
              healthy = false;
            },
            close: () => Promise.resolve(),
            wrap: async (command) => {
              expect(command).toMatchObject({
                canonicalExecutable: executable,
                cwd: viewPath,
                args: launchArgs,
              });
              const [programPin, viewPin] = await Promise.allSettled([
                open(executable, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK),
                open(viewPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY),
              ]);
              const cleanup = async () => {
                const results = await Promise.allSettled(
                  [programPin, viewPin].flatMap((pin) =>
                    pin.status === 'fulfilled' ? [pin.value.close()] : [],
                  ),
                );
                if (results.some((result) => result.status === 'rejected'))
                  throw new Error('A managed fixture dispatch descriptor did not close.');
              };
              try {
                if (programPin.status !== 'fulfilled' || viewPin.status !== 'fulfilled')
                  throw new Error('A managed fixture dispatch descriptor could not be acquired.');
                expect(version(await programPin.value.stat({ bigint: true }))).toBe(
                  runtime.version,
                );
                expect(stamp(await viewPin.value.stat({ bigint: true }))).toBe(stamp(initialView));
              } catch (error) {
                await cleanup();
                throw error;
              }
              const program = programPin.value;
              const directory = viewPin.value;
              return {
                mechanism: 'seatbelt',
                seatbeltReceiptBeforeExec: true,
                executable: systemWrapper,
                cwd: viewPath,
                env,
                args: [
                  '-D',
                  `WORKSPACE=${viewPath}`,
                  '-D',
                  `SCRATCH=${join(mount, 'scratch')}`,
                  '-D',
                  `CACHE_ROOT=${join(mount, 'cohort-caches', 'confined')}`,
                  '-f',
                  policy,
                  systemShell,
                  '--noprofile',
                  '--norc',
                  '-c',
                  started,
                  'relavium',
                  executable,
                  ...launchArgs,
                ],
                recheck: () => {
                  verifyMount();
                  expect(stamp(fstatSync(directory.fd, { bigint: true }))).toBe(stamp(initialView));
                  expect(stamp(lstatSync(viewPath, { bigint: true }))).toBe(stamp(initialView));
                  expect(realpathSync.native(selected)).toBe(executable);
                  expect(version(lstatSync(executable, { bigint: true }))).toBe(runtime.version);
                  expect(version(fstatSync(program.fd, { bigint: true }))).toBe(runtime.version);
                  for (const [path, expected] of runtimeBindings)
                    expect(version(lstatSync(path, { bigint: true }))).toBe(expected);
                },
                cleanup,
              };
            },
          };
          const groups = new Set<number>();
          const guardedNative: NativeProcessController = {
            ...native,
            reserve: async (kind) => {
              const reservation = await native.reserve(kind);
              return {
                ...reservation,
                bindChild: (child) => {
                  const pid = child.pid;
                  if (kind !== 'group' || pid === undefined || !Number.isInteger(pid) || pid < 1)
                    custodyVerified = false;
                  else groups.add(pid);
                  reservation.bindChild(child);
                },
              };
            },
          };
          const host = createNodeProcessCapability({
            workspaceDir: viewPath,
            confinement,
            nativeProcesses: guardedNative,
            maxTimeoutMs: 70_000,
            maxBufferBytes: 64 * 1024,
          });
          const command = await host.prepareCommand?.(
            executable,
            launchArgs,
            {},
            { timeoutMs: 70_000 },
            cancel,
          );
          if (command === undefined) throw new Error('Failed to prepare a fixture command.');
          const result = await command.dispatch(cancel, { kind: 'require' }).finally(async () => {
            try {
              for (const pid of groups) await verifyGroupClosed(pid);
            } catch (cause) {
              custodyVerified = false;
              throw cause;
            }
            if (!custodyVerified)
              throw new Error('Managed fixture command custody was not verified.');
          });
          const output = cases.find(([candidate]) => id === candidate);
          if (result.exitCode === 0 && output !== undefined) {
            verifyMount();
            const completed = lstatSync(viewPath, { bigint: true });
            expect(stamp(completed)).toBe(stamp(initialView));
            handoff = {
              id,
              view: stamp(completed),
              output: version(lstatSync(join(viewPath, output[1]), { bigint: true })),
            };
          }
          return result;
        };
        await serveCohort(join(root, 'worker.sock'), (request, cancel) =>
          request.action === 'dispatch'
            ? dispatch(request.id, request.view, cancel)
            : publish(request.id, cancel),
        );
      } finally {
        await mountHandle.close();
      }
    } finally {
      try {
        await imageHandle.close();
      } finally {
        if (publicationHome) await rm(publicationHome, { recursive: true, force: true });
      }
    }
    if (!custodyVerified) throw new Error('Managed fixture command custody was not verified.');
    await writeFile(join(root, 'worker-released'), 'released\n', { mode: 0o600, flag: 'wx' });
  },
  240_000,
);

// Single private connection from the corpus runner. EOF cancels pending work and
// waits for the dispatch promise before Vitest can leave the mounted fixture.
async function serveCohort(
  endpoint: string,
  execute: (request: z.infer<typeof requestSchema>, signal: AbortSignal) => Promise<unknown>,
): Promise<void> {
  let accepted = false;
  let session: Promise<void> | undefined;
  let failure: unknown;
  const server = createServer((socket) => {
    if (accepted) {
      socket.destroy();
      return;
    }
    accepted = true;
    session = handleConnection(socket)
      .catch((error: unknown) => {
        failure = error;
      })
      .finally(() => server.close());
  });
  const closed = new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.once('close', resolve);
  });
  server.listen(endpoint, 1);
  await closed;
  await session;
  if (failure !== undefined)
    throw new Error('The managed fixture connection failed.', { cause: failure });

  async function handleConnection(socket: Socket): Promise<void> {
    const controller = new AbortController();
    const stop = () => controller.abort();
    socket.on('end', stop);
    socket.on('close', stop);
    socket.on('error', stop);
    let lineBytes = 0;
    socket.on('data', (chunk: Buffer) => {
      for (const byte of chunk) {
        lineBytes = byte === 10 ? 0 : lineBytes + 1;
        if (lineBytes > 128) {
          stop();
          socket.destroy();
          break;
        }
      }
    });
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (controller.signal.aborted) break;
        try {
          if (line.length > 128) throw new Error('Unexpected fixture request size.');
          const request = requestSchema.parse(JSON.parse(line));
          const result = await execute(request, controller.signal);
          if (!controller.signal.aborted) socket.write(JSON.stringify({ result }) + '\n');
        } catch (error) {
          if (!controller.signal.aborted) {
            socket.write(
              JSON.stringify({
                error: error instanceof Error ? error.message : 'Fixture request failed',
              }) + '\n',
            );
          }
          break;
        }
      }
    } finally {
      lines.close();
      socket.end();
    }
  }
}
