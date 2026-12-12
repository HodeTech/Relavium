import {
  constants,
  fstatSync,
  lstatSync,
  readdirSync,
  realpathSync,
  writeFileSync,
  type BigIntStats,
} from 'node:fs';
import { chmod, lstat, open, readFile, unlink, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, vi } from 'vitest';

import { ToolCommandStoppedError } from '@relavium/core';
import { byCodeUnit, type AbortSignalLike } from '@relavium/shared';

import { nativeProcessPorts } from '../../../process/native-process-owner.js';
import { throwIfAborted } from '../errors.js';
import { createNodeFsCapability } from '../fs.js';
import { createNodeProcessCapability } from '../process.js';
import { MacosManagedAttachmentUnconfirmed } from './macos-managed-attachment.js';
import type { SessionConfinement } from './provider.js';
import type { ConfinementState } from './state.js';

/** Keep the command failure first even when its retained view prevents both closes. */
export function checkManagedFixture(failures: readonly unknown[]): void {
  if (failures.length === 0) return;
  const [first] = failures;
  if (failures.length === 1 && first instanceof Error) throw first;
  const message = failures.map((error) =>
    error instanceof MacosManagedAttachmentUnconfirmed
      ? error.stage
      : error instanceof Error
        ? error.message
        : 'unknown fixture error',
  );
  throw new AggregateError(failures, message.join('\n'), { cause: first });
}

export async function withManagedFixtureClose(
  use: () => Promise<void>,
  close: () => Promise<void>,
): Promise<void> {
  const failures: unknown[] = [];
  try {
    await use();
  } catch (cause) {
    failures.push(cause);
  }
  try {
    await close();
  } catch (cause) {
    failures.push(cause);
  }
  checkManagedFixture(failures);
}

/** Observe the native owner's existing group operations without issuing extra signals. */
export function managedGroupEvidence(ports = nativeProcessPorts()) {
  let observations: string[] | undefined;
  return {
    async measure(
      kind: 'release' | 'require',
      index: number,
      warmups: number,
      dispatch: () => Promise<void>,
    ) {
      observations = [];
      const started = performance.now();
      try {
        await dispatch();
        return performance.now() - started;
      } catch (cause) {
        const observation = {
          phase: index < warmups ? 'warmup' : 'measurement',
          pair: (index < warmups ? index : index - warmups) + 1,
          kind,
          elapsedMs: Math.round(performance.now() - started),
          group: observations,
          ...(cause instanceof ToolCommandStoppedError
            ? { code: cause.code, progress: cause.managedProgress }
            : {}),
        };
        throw new Error(`Managed true control failed. ${JSON.stringify(observation)}`, { cause });
      } finally {
        observations = undefined;
      }
    },
    ports: {
      ...ports,
      signal(target: number, signal: 'SIGKILL' | 0) {
        if (target >= 0 || observations === undefined) return ports.signal(target, signal);
        const action = signal === 0 ? 'probe' : 'reap';
        try {
          ports.signal(target, signal);
          observations.push(signal === 0 ? 'probe-present' : 'reap-sent');
        } catch (cause) {
          const code: unknown =
            cause instanceof Error
              ? Object.getOwnPropertyDescriptor(cause, 'code')?.value
              : undefined;
          const reason =
            code === 'ESRCH' || code === 'EPERM' || code === 'EINVAL' || code === 'EINTR'
              ? code
              : 'other';
          observations.push(`${action}-${reason}`);
          throw cause;
        }
      },
    },
  };
}

// Restricted to the fixed programs and ordinary files of the disposable fixture.
const wrapper = '/usr/bin/sandbox-exec';
const shell = '/bin/bash';
const awk = '/usr/bin/awk';
const noOutputCommand = '/usr/bin/true';
const args = ['{ print $0; print "managed result" > "managed-result.txt" }', 'input.txt'];
const outputName = 'managed-result.txt';
const contents = 'managed result\n';
const original = 'original fixture input\n';
const edited = 'ordinary concurrent fixture edit\n';
const receipt = `printf 'relavium-ready\\n' >&3 || exit 125; exec 3>&-; exec "$@"`;
const profile = `(version 1)
(deny default)
(allow process-exec* (literal "${shell}") (literal "${awk}") (literal "${noOutputCommand}"))
(allow file-read-data (literal "/") (literal "/dev/null"))
(allow file-read* (literal "${shell}") (literal "${awk}") (literal "${noOutputCommand}") (subpath (param "VIEW")))
(allow file-write-create file-write-data (literal (param "OUTPUT")))
(deny file-link network*)`;

interface Fixture {
  readonly checkout: string;
  readonly checkoutHandle: FileHandle;
  readonly view: string;
  readonly viewHandle: FileHandle;
  readonly home: string;
  readonly device: bigint;
  readonly expectedInput: string;
  readonly signal: AbortSignal;
  readonly verifyImage: () => void;
  readonly prepareAdmission: () => Promise<void>;
  readonly verifyAdmissionInputs: () => Promise<void>;
  readonly verifyAdmissionSource: () => Promise<void>;
  readonly verifyInputs: (entries: number) => void;
  readonly verifyOutputMetadata: (fd: number) => void;
  readonly addTestAttribute: (path: string) => void;
  readonly verifySignature: (path: string, identifier: string) => void;
}

function stamp(stat: BigIntStats, directory = false): string {
  const binding = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}:${stat.uid}:${stat.gid}:${stat.mode}`;
  return directory
    ? binding
    : `${binding}:${stat.size}:${stat.nlink}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function systemBindings(fixture: Fixture): () => void {
  const identities = new Map<string, { version: string; directory: boolean }>();
  for (const path of [wrapper, shell, awk, noOutputCommand]) {
    expect(realpathSync.native(path)).toBe(path);
    for (let current = path; ; current = dirname(current)) {
      const file = lstatSync(current, { bigint: true });
      const directory = current !== path;
      expect(file.uid).toBe(0n);
      expect(file.mode & 0o7022n).toBe(0n);
      expect(directory ? file.isDirectory() : file.isFile() && file.nlink === 1n).toBe(true);
      identities.set(current, { version: stamp(file, directory), directory });
      if (current === '/') break;
    }
    fixture.verifySignature(path, `com.apple.${path.slice(path.lastIndexOf('/') + 1)}`);
  }
  expect(() => fixture.verifySignature(awk, 'com.apple.true')).toThrow();
  const recheck = () => {
    for (const [path, { version, directory }] of identities)
      expect(stamp(lstatSync(path, { bigint: true }), directory)).toBe(version);
  };
  recheck();
  return recheck;
}

async function readOutput(
  path: string,
  device: bigint,
  boundIdentity?: string,
  verifyMetadata?: (fd: number) => void,
): Promise<{ content: string; version: string }> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    expect(before.isFile() && before.dev === device && before.nlink === 1n).toBe(true);
    if (boundIdentity !== undefined) expect(stamp(before, true)).toBe(boundIdentity);
    const expected = Buffer.from(contents);
    expect(before.size).toBe(BigInt(expected.length));
    const actual = Buffer.alloc(expected.length + 1);
    const { bytesRead } = await handle.read(actual, 0, actual.length, 0);
    expect(bytesRead).toBe(expected.length);
    expect(actual.subarray(0, bytesRead)).toEqual(expected);
    verifyMetadata?.(handle.fd);
    expect(stamp(await handle.stat({ bigint: true }))).toBe(stamp(before));
    expect(stamp(await lstat(path, { bigint: true }))).toBe(stamp(before));
    return { content: actual.toString('utf8', 0, bytesRead), version: stamp(before) };
  } finally {
    await handle.close();
  }
}

export async function exerciseManagedDispatch(fixture: Fixture) {
  const verifyRuntime = systemBindings(fixture);
  const { checkout, view, home, device, signal } = fixture;
  const boundRoots = [
    { path: checkout, handle: fixture.checkoutHandle },
    { path: view, handle: fixture.viewHandle },
  ].map(({ path, handle }) => {
    const file = fstatSync(handle.fd, { bigint: true });
    expect(file.isDirectory() && file.dev === device).toBe(true);
    expect(stamp(lstatSync(path, { bigint: true }), true)).toBe(stamp(file, true));
    return { path, handle, version: stamp(file, true) };
  });
  const verifyRoots = () => {
    for (const { path, handle, version } of boundRoots) {
      expect(stamp(fstatSync(handle.fd, { bigint: true }), true)).toBe(version);
      expect(stamp(lstatSync(path, { bigint: true }), true)).toBe(version);
    }
  };
  const sourceControl = join(checkout, 'managed-control.txt');
  const viewControl = join(view, 'managed-control.txt');
  const output = join(view, outputName);
  const target = join(checkout, outputName);
  const sourceNames = ['.git', 'input.txt', 'managed-control.txt'];
  const viewNames = ['input.txt', 'managed-control.txt'];
  const verifyNames = (sourceHasOutput: boolean, viewHasOutput: boolean) => {
    expect(readdirSync(checkout).sort(byCodeUnit)).toEqual(
      sourceHasOutput ? [...sourceNames, outputName].sort(byCodeUnit) : sourceNames,
    );
    expect(readdirSync(view).sort(byCodeUnit)).toEqual(
      viewHasOutput ? [...viewNames, outputName].sort(byCodeUnit) : viewNames,
    );
  };
  const fs = createNodeFsCapability({
    workspaceDir: checkout,
    operatorHomeDir: home,
    tier: 'sandboxed',
    readOnly: false,
  });
  const prepareWrite = fs.prepareWrite?.bind(fs);
  if (prepareWrite === undefined) throw new Error('Expected the native fixture writer.');

  for (const path of [sourceControl, viewControl])
    await writeFile(path, original, { flag: 'wx', mode: 0o600 });

  const observations: Record<string, number> = {};
  for (const scenario of [
    'create',
    'replace',
    'before-launch',
    'replacement-input-change',
    'after-launch',
    'replacement-output-changed',
    'output-metadata-changed',
    'output-mode-changed',
    'destination-conflict',
    'benchmark',
  ] as const) {
    const benchmark = scenario === 'benchmark';
    const executable = benchmark ? noOutputCommand : awk;
    const selectedArgs = benchmark ? [] : args;
    const replaces =
      scenario === 'replace' ||
      scenario === 'replacement-input-change' ||
      scenario === 'replacement-output-changed' ||
      scenario === 'destination-conflict';
    const succeeds = scenario === 'create' || scenario === 'replace';
    if (replaces) {
      for (const path of [target, output])
        await writeFile(path, original, { flag: 'wx', mode: 0o600 });
    }
    const active = { kind: 'active', mechanism: 'seatbelt', version: 'fixture-only' } as const;
    let state: ConfinementState = active;
    let leased = false;
    let publicationMs: number | undefined;
    const staleDestination = vi.fn();
    const rejectedOutputMetadata = vi.fn();
    const cleanup = vi.fn(() => {
      leased = false;
      return Promise.resolve();
    });
    const publishObserved = vi.fn();
    const wrap = vi.fn<SessionConfinement['wrap']>(async (invocation, prepareSignal) => {
      throwIfAborted(prepareSignal, 'Fixture dispatch was cancelled.');
      expect(leased).toBe(false);
      expect(invocation).toMatchObject({
        executable,
        canonicalExecutable: executable,
        args: selectedArgs,
        cwd: checkout,
      });
      fixture.verifyImage();
      verifyRoots();
      verifyRuntime();
      const paths = [
        sourceControl,
        viewControl,
        join(checkout, 'input.txt'),
        join(view, 'input.txt'),
      ];
      if (replaces) paths.push(target, output);
      const inputs: { path: string; handle: FileHandle; version: string; binding: string }[] = [];
      const handles: FileHandle[] = [];
      try {
        // Keep the admitted leaves open until the process host acknowledges cleanup.
        for (const path of paths) {
          const handle = await open(
            path,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          );
          handles.push(handle);
          const info = fstatSync(handle.fd, { bigint: true });
          inputs.push({ path, handle, version: stamp(info), binding: stamp(info, true) });
          expect(info.isFile() && info.dev === device && info.nlink === 1n).toBe(true);
        }
        const verify = (commandFinished = false) => {
          expect(leased).toBe(true);
          fixture.verifyImage();
          verifyRuntime();
          verifyRoots();
          for (const { path, handle, version, binding } of inputs) {
            const held = fstatSync(handle.fd, { bigint: true });
            const named = lstatSync(path, { bigint: true });
            if (commandFinished && path === output) {
              expect(held.nlink).toBe(1n);
              expect(stamp(held, true)).toBe(binding);
              expect(stamp(named)).toBe(stamp(held));
            } else {
              expect(stamp(held)).toBe(version);
              expect(stamp(named)).toBe(version);
            }
          }
        };
        leased = true;
        verify();
        verifyNames(replaces, replaces);
        fixture.verifyInputs(replaces ? 3 : 2);
        await fixture.prepareAdmission();
        verify();

        return {
          mechanism: 'seatbelt',
          executable: wrapper,
          seatbeltReceiptBeforeExec: true,
          cwd: view,
          env: { HOME: view, LANG: 'C', PATH: '/usr/bin:/bin' },
          args: [
            '-D',
            `VIEW=${view}`,
            '-D',
            `OUTPUT=${output}`,
            '-p',
            profile,
            shell,
            '--noprofile',
            '--norc',
            '-c',
            receipt,
            'relavium',
            executable,
            ...selectedArgs,
          ],
          verifyInputsBeforeSpawn: async () => {
            if (scenario === 'before-launch') writeFileSync(viewControl, edited);
            if (scenario === 'replacement-input-change') writeFileSync(output, edited);
            await fixture.verifyAdmissionInputs();
          },
          recheck: () => {
            verify();
            verifyNames(replaces, replaces);
          },
          publish: async (publishSignal: AbortSignalLike | undefined, mode) => {
            const start = performance.now();
            publishObserved();
            expect(mode).toBe('publish');
            // This test injects an ordinary project edit after the actual child has finished.
            if (scenario === 'after-launch') await writeFile(sourceControl, edited);
            const priorOutput = inputs.find((input) => input.path === output);
            if (scenario === 'replacement-output-changed') {
              const written = await readOutput(output, device, priorOutput?.binding);
              await unlink(output);
              await writeFile(output, written.content, { flag: 'wx', mode: 0o600 });
            }
            if (scenario === 'output-metadata-changed') fixture.addTestAttribute(output);
            if (scenario === 'output-mode-changed') await chmod(output, 0o700);
            await fixture.verifyAdmissionSource();
            verify(true);
            verifyNames(replaces, !benchmark);
            if (benchmark) return;
            const { content, version } = await readOutput(
              output,
              device,
              priorOutput?.binding,
              (fd) => {
                try {
                  fixture.verifyOutputMetadata(fd);
                } catch (error) {
                  if (scenario === 'output-metadata-changed') {
                    expect(error).toMatchObject({ status: 1, stderr: 'metadata-unsupported\n' });
                    rejectedOutputMetadata();
                  }
                  throw error;
                }
              },
            );
            const prepared = await prepareWrite(
              { kind: 'write', path: target, content },
              publishSignal,
            );
            try {
              expect(prepared.before).toBe(replaces ? original : null);
              await fixture.verifyAdmissionSource();
              verify(true);
              expect(stamp(lstatSync(output, { bigint: true }))).toBe(version);
              if (scenario === 'destination-conflict') await writeFile(target, edited);
              try {
                await prepared.execute(publishSignal);
              } catch (error) {
                if (scenario === 'destination-conflict') {
                  expect(error).toMatchObject({ reason: 'stale_file' });
                  staleDestination();
                }
                throw error;
              }
            } finally {
              await prepared.release();
            }
            publicationMs = performance.now() - start;
          },
          cleanup: async () => {
            try {
              await closeInputs(handles);
            } finally {
              await cleanup();
            }
          },
        };
      } catch (error) {
        try {
          await closeInputs(handles);
        } finally {
          leased = false;
        }
        throw error;
      }
    });
    const confinement: SessionConfinement = {
      detect: () => Promise.resolve(state),
      peek: () => state,
      wrap,
      close: () => Promise.resolve(),
      startFailed: () => {
        state = { kind: 'unavailable', reason: 'start-failed' };
      },
      outcomeUnverified: () => {
        state = { kind: 'unavailable', reason: 'workspace-protection' };
      },
    };
    const host = createNodeProcessCapability({ workspaceDir: checkout, confinement });
    const command = await host.prepareCommand?.(
      executable,
      selectedArgs,
      {},
      { timeoutMs: 8_000 },
      signal,
    );
    if (command === undefined) throw new Error('Expected a prepared managed fixture command.');
    if (benchmark) {
      const timed = async (restricted: boolean): Promise<number> => {
        const start = performance.now();
        const result = await command.dispatch(signal, { kind: restricted ? 'require' : 'release' });
        const elapsed = performance.now() - start;
        expect(result).toMatchObject({ exitCode: 0, stdout: '', stderr: '' });
        expect(leased).toBe(false);
        return elapsed;
      };
      for (let index = 0; index < 4; index++) await timed(true);
      const samples: number[] = [];
      for (let index = 0; index < 20; index++) {
        const restrictFirst = index % 2 === 0;
        const first = await timed(restrictFirst);
        const second = await timed(!restrictFirst);
        samples.push(restrictFirst ? first - second : second - first);
      }
      samples.sort((a, b) => a - b);
      const p95 = samples[18];
      if (p95 === undefined) throw new Error('The managed dispatch benchmark did not finish.');
      observations['pairedDispatchAddedP95Ms'] = p95;
      expect(wrap).toHaveBeenCalledTimes(24);
      expect(cleanup).toHaveBeenCalledTimes(24);
      expect(publishObserved).toHaveBeenCalledTimes(24);
      continue;
    }
    const offerRelease = vi.fn(() => Promise.resolve(false));
    const offerToolchainRelease = vi.fn(() => Promise.resolve('unavailable' as const));
    const onConfined = vi.fn();
    const start = performance.now();
    let dispatchMs: number | undefined;
    const result = command
      .dispatch(signal, {
        kind: 'require',
        onConfined,
        offerRelease,
        offerToolchainRelease,
      })
      .then((value) => {
        dispatchMs = performance.now() - start;
        return value;
      });
    if (scenario === 'before-launch' || scenario === 'replacement-input-change') {
      await expect(result).rejects.toMatchObject({ reason: 'confinement_start_failed' });
      expect(publishObserved).not.toHaveBeenCalled();
      expect(confinement.peek()).toEqual({ kind: 'unavailable', reason: 'workspace-protection' });
      if (scenario === 'replacement-input-change') {
        expect(await readFile(output, 'utf8')).toBe(edited);
        expect(await readFile(target, 'utf8')).toBe(original);
        await unlink(output);
        await unlink(target);
      } else {
        await expect(lstat(output)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await readFile(viewControl, 'utf8')).toBe(edited);
        await writeFile(viewControl, original);
      }
    } else {
      expect(
        await readOutputAfterResult(result, succeeds, output, device, fixture.expectedInput),
      ).toBe(contents);
      expect(publishObserved).toHaveBeenCalledOnce();
      expect(confinement.peek()).toBe(active);
      await unlink(output);
    }
    if (succeeds) {
      expect(await readFile(target, 'utf8')).toBe(contents);
      await unlink(target);
      expect(onConfined).toHaveBeenCalledOnce();
      if (publicationMs === undefined || dispatchMs === undefined)
        throw new Error('The fixture writer did not record publication.');
      observations[`${scenario}DispatchMs`] = dispatchMs;
      observations[`${scenario}PublicationMs`] = publicationMs;
    } else {
      expect(onConfined).not.toHaveBeenCalled();
      if (scenario === 'destination-conflict') {
        expect(staleDestination).toHaveBeenCalledOnce();
        expect(await readFile(target, 'utf8')).toBe(edited);
        await unlink(target);
      } else if (scenario === 'replacement-output-changed') {
        expect(await readFile(target, 'utf8')).toBe(original);
        await unlink(target);
      } else {
        if (scenario === 'output-metadata-changed')
          expect(rejectedOutputMetadata).toHaveBeenCalledOnce();
        await expect(lstat(target)).rejects.toMatchObject({ code: 'ENOENT' });
      }
    }
    if (scenario === 'after-launch') {
      expect(await readFile(sourceControl, 'utf8')).toBe(edited);
      await writeFile(sourceControl, original);
    }
    expect(wrap).toHaveBeenCalledOnce();
    expect(offerRelease).not.toHaveBeenCalled();
    expect(offerToolchainRelease).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(leased).toBe(false);
  }

  await unlink(sourceControl);
  await unlink(viewControl);
  return observations;
}

async function readOutputAfterResult(
  result: Promise<{ exitCode: number; stdout: string; stderr: string }>,
  succeeds: boolean,
  path: string,
  device: bigint,
  expectedInput: string,
) {
  if (succeeds) {
    await expect(result).resolves.toMatchObject({
      exitCode: 0,
      stdout: expectedInput,
      stderr: '',
    });
  } else {
    await expect(result).rejects.toThrow(
      'the confined command ran, but its workspace changes could not be confirmed',
    );
  }
  return (await readOutput(path, device)).content;
}

async function closeInputs(handles: readonly FileHandle[]): Promise<void> {
  const results = await Promise.allSettled(handles.map((handle) => handle.close()));
  if (results.some((result) => result.status === 'rejected'))
    throw new Error('A managed fixture descriptor could not be closed.');
}
