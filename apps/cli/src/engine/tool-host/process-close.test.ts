import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ToolCommandStoppedError } from '@relavium/core';
import type { AbortSignalLike, ManagedCommandProgress } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCliInvocation } from '../../process/invocation.js';
import {
  nativeProcessesForInvocation,
  type NativeProcessController,
} from '../../process/native-process-owner.js';
import {
  createNodeProcessCapability,
  ProcessCapabilityError,
  ProcessDeniedError,
} from './process.js';
import {
  ConfinementToolchainUnavailableError,
  LinuxToolchainUnavailableError,
} from './confinement/state.js';

vi.mock('node:child_process', { spy: true });
const native = await vi.importActual<typeof import('node:child_process')>('node:child_process');
let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-process-close-')));
});
afterEach(async () => {
  vi.mocked(spawn).mockReset();
  vi.mocked(spawn).mockImplementation(native.spawn);
  await rm(workspace, { recursive: true, force: true });
});

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it.skipIf(process.platform === 'win32').each([true, false])(
  'requires a managed workload to acknowledge the launch grant (%s)',
  async (acknowledge) => {
    const state = { kind: 'active', mechanism: 'seatbelt', version: 'fixture' } as const;
    const publish = vi.fn(() => Promise.resolve());
    const verify = vi.fn(() => Promise.resolve(true));
    const outcomeUnverified = vi.fn();
    const capability = createNodeProcessCapability({
      workspaceDir: workspace,
      confinement: {
        detect: () => Promise.resolve(state),
        peek: () => state,
        startFailed: vi.fn(),
        outcomeUnverified,
        close: () => Promise.resolve(),
        wrap: (launch) =>
          Promise.resolve({
            ...launch,
            mechanism: 'seatbelt',
            managedMacosReceipt: true,
            managedSingleProcess: true,
            verifyManagedWorkload: verify,
            publish,
            args: [
              '-e',
              `
            const { closeSync, createReadStream, writeSync } = require('node:fs');
            writeSync(3, 'relavium-ready\\n');
            closeSync(3);
            writeSync(4, 'R\\n');
            (async () => {
              let grant = '';
              for await (const chunk of createReadStream(null, { fd: 5 })) grant += chunk;
              if (grant !== 'G' || !${String(acknowledge)}) process.exit(125);
              writeSync(4, 'A\\n');
              closeSync(4);
            })().catch(() => process.exit(125));
          `,
            ],
          }),
      },
    });
    const command = await capability.prepareCommand?.(process.execPath, ['-e', ''], {}, {});
    if (command === undefined) throw new Error('Expected the prepared command.');
    const result = command.dispatch(undefined, { kind: 'require' });
    if (acknowledge) {
      await expect(result).resolves.toMatchObject({ exitCode: 0 });
      expect(publish).toHaveBeenCalledOnce();
    } else {
      await expect(result).rejects.toMatchObject({ code: 'unverified' });
      expect(publish).not.toHaveBeenCalled();
      expect(outcomeUnverified).toHaveBeenCalledOnce();
    }
    expect(verify).toHaveBeenCalledOnce();
  },
);

function captureChild(): {
  readonly ready: Promise<void>;
  readonly closed: Promise<void>;
  readonly child: () => ChildProcess;
  readonly isClosed: () => boolean;
} {
  const ready = deferred();
  const closed = deferred();
  let child: ChildProcess | undefined;
  let isClosed = false;
  vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
    child = native.spawn(command, args, options);
    child.stdout?.once('data', () => ready.resolve());
    child.once('close', () => {
      isClosed = true;
      closed.resolve();
    });
    return child;
  });
  return {
    ready: ready.promise,
    closed: closed.promise,
    child: () => {
      if (child === undefined) throw new Error('native child was not started');
      return child;
    },
    isClosed: () => isClosed,
  };
}

async function stopAndJoin(capture: ReturnType<typeof captureChild>): Promise<void> {
  if (!capture.isClosed()) capture.child().kill('SIGKILL');
  await capture.closed;
}

function start(signal?: AbortSignal): Promise<unknown> {
  return createNodeProcessCapability({ workspaceDir: workspace }).spawn(
    process.execPath,
    ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 30000)'],
    {},
    {},
    signal,
  );
}

describe('native child resource lifetime after an error (ADR-0103)', () => {
  it.skipIf(process.platform === 'win32')(
    'keeps a verified managed exit when cancellation arrives before close',
    async () => {
      const cancelled = new AbortController();
      vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
        const child = native.spawn(command, args, options);
        child.once('exit', () => cancelled.abort());
        return child;
      });
      const active = {
        kind: 'active' as const,
        mechanism: 'seatbelt' as const,
        version: 'fixture',
      };
      const publish = vi.fn<() => Promise<void>>(() => Promise.resolve());
      const progress: ManagedCommandProgress[] = [];
      const host = createNodeProcessCapability({
        workspaceDir: workspace,
        confinement: {
          peek: () => active,
          detect: () => Promise.resolve(active),
          wrap: (command) =>
            Promise.resolve({
              ...command,
              mechanism: 'seatbelt',
              managedMacosReceipt: true,
              publish,
            }),
          startFailed: () => undefined,
          close: () => Promise.resolve(),
        },
      });
      const prepared = await host.prepareCommand?.(
        process.execPath,
        [
          '-e',
          'require("node:fs").writeSync(3, "relavium-ready\\n"); process.stdout.write("verified");',
        ],
        {},
        {},
      );
      if (prepared === undefined) throw new Error('Expected the prepared managed fixture.');
      await expect(
        prepared.dispatch(cancelled.signal, {
          kind: 'require',
          recordManagedProgress: (receipt) => {
            progress.push(receipt);
            return Promise.resolve();
          },
        }),
      ).rejects.toMatchObject({
        code: 'unverified',
        recoverable: false,
        output: 'stdout:\nverified',
      });
      expect(progress.at(-1)).toMatchObject({
        exitCode: 0,
        confirmedWrites: 0,
        publication: 'refused',
        cleanup: 'released',
      });
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it('validates the prepared executable after acquiring the native reservation', async () => {
    const real = nativeProcessesForInvocation(createCliInvocation());
    if (real === undefined) throw new Error('explicit invocation missing');
    const path = join(workspace, 'fixture');
    await writeFile(path, 'fixture contents');
    const nativeProcesses: NativeProcessController = {
      ...real,
      reserve: async (kind) => {
        const reservation = await real.reserve(kind);
        await writeFile(path, 'replacement fixture contents');
        return reservation;
      },
    };
    const capability = createNodeProcessCapability({ workspaceDir: workspace, nativeProcesses });
    const command = await capability.prepareCommand?.(path, [], {}, {});
    if (command === undefined) throw new Error('Expected the prepared fixture');
    await expect(command.dispatch()).rejects.toBeInstanceOf(ProcessDeniedError);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('rejects only after the actual native child and stdio close', async () => {
    const capture = captureChild();
    const call = start().catch((error: unknown) => error);
    try {
      await capture.ready;
      // Inject a native API fault on a REAL running child. No fake child, close event or timer ACK.
      capture.child().emit('error', new Error('synthetic native fault'));
      const error = await call;
      expect(error).toBeInstanceOf(ProcessCapabilityError);
      expect(capture.isClosed()).toBe(true);
    } finally {
      await stopAndJoin(capture);
    }
  });

  it('keeps cancellation precedence and joins close when an error also arrives', async () => {
    const capture = captureChild();
    const controller = new AbortController();
    const call = start(controller.signal).catch((error: unknown) => error);
    try {
      await capture.ready;
      controller.abort();
      capture.child().emit('error', new Error('synthetic native fault'));
      const error = await call;
      expect(error).toBeInstanceOf(ProcessCapabilityError);
      expect(error).toMatchObject({ message: 'the command was aborted' });
      expect(capture.isClosed()).toBe(true);
    } finally {
      await stopAndJoin(capture);
    }
  });

  it('joins the actual failed-spawn close and preserves the fixed failure reason', async () => {
    let closed = false;
    vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
      const child = native.spawn(command, args, options);
      child.once('close', () => {
        closed = true;
      });
      return child;
    });
    const error: unknown = await createNodeProcessCapability({ workspaceDir: workspace })
      .spawn(join(workspace, 'absent-executable'), [], {}, {})
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    expect(error).toMatchObject({
      code: 'start_failed',
      message: 'the command could not be started',
    });
    expect(closed).toBe(true);
  });

  it.each(['throws', 'closes'] as const)(
    'reports an approved toolchain release that never spawned when native startup %s',
    async (failure) => {
      const state = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' } as const;
      const capability = createNodeProcessCapability({
        workspaceDir: workspace,
        confinement: {
          detect: () => Promise.resolve(state),
          peek: () => state,
          wrap: () => Promise.reject(new LinuxToolchainUnavailableError('Fixture runtime.')),
          startFailed: vi.fn(),
          close: () => Promise.resolve(),
        },
      });
      const command = await capability.prepareCommand?.(process.execPath, ['-e', ''], {}, {});
      if (command === undefined) throw new Error('Expected prepared command.');
      let closed = false;
      vi.mocked(spawn).mockImplementationOnce((_command, args, options) => {
        if (failure === 'throws') throw new Error('Native spawn refused.');
        const child = native.spawn(join(workspace, 'absent-executable'), args, options);
        child.once('close', () => {
          closed = true;
        });
        return child;
      });
      await expect(
        command.dispatch(undefined, {
          kind: 'require',
          offerToolchainRelease: () => Promise.resolve('approve'),
        }),
      ).rejects.toMatchObject({ reason: 'confinement_release_preparation_failed' });
      expect(closed).toBe(failure === 'closes');
      expect(spawn).toHaveBeenCalledOnce();
    },
  );

  it.each(['approve', 'reject', 'no-offer'] as const)(
    'does not spawn a stale confined tool and preserves its release policy: %s',
    async (answer) => {
      const state = { kind: 'active', mechanism: 'seatbelt', version: 'fixture' } as const;
      const cleanup = vi.fn(() => Promise.resolve());
      const outcomeUnverified = vi.fn();
      const offer = vi.fn(() =>
        Promise.resolve<'approve' | 'reject'>(answer === 'approve' ? 'approve' : 'reject'),
      );
      const beforeRelease = vi.fn();
      const onConfined = vi.fn();
      const capability = createNodeProcessCapability({
        workspaceDir: workspace,
        confinement: {
          detect: () => Promise.resolve(state),
          peek: () => state,
          wrap: (command) =>
            Promise.resolve({
              ...command,
              mechanism: 'seatbelt',
              args: ['-e', 'process.stdout.write("stale")'],
              recheck: () => {
                throw new ConfinementToolchainUnavailableError('Stale fixture.');
              },
              cleanup,
            }),
          outcomeUnverified,
          startFailed: vi.fn(),
          close: () => Promise.resolve(),
        },
      });
      const command = await capability.prepareCommand?.(
        process.execPath,
        ['-e', 'process.stdout.write("original")'],
        {},
        {},
      );
      if (command === undefined) throw new Error('Expected prepared command.');
      const result = command.dispatch(undefined, {
        kind: 'require',
        ...(answer === 'no-offer' ? {} : { offerToolchainRelease: offer }),
        beforeRelease,
        onConfined,
      });
      if (answer === 'approve') await expect(result).resolves.toMatchObject({ stdout: 'original' });
      else
        await expect(result).rejects.toMatchObject({
          reason: answer === 'reject' ? 'confinement_release_declined' : 'confinement_start_failed',
        });
      expect(offer).toHaveBeenCalledTimes(answer === 'no-offer' ? 0 : 1);
      expect(beforeRelease).toHaveBeenCalledTimes(answer === 'approve' ? 1 : 0);
      expect(spawn).toHaveBeenCalledTimes(answer === 'approve' ? 1 : 0);
      expect(cleanup).toHaveBeenCalledOnce();
      expect(outcomeUnverified).not.toHaveBeenCalled();
      expect(onConfined).not.toHaveBeenCalled();
    },
  );

  it.each(['developer-tool preparation', 'input verification'] as const)(
    'joins macOS %s at the command deadline',
    async (stage) => {
      const state = { kind: 'active', mechanism: 'seatbelt', version: 'fixture' } as const;
      const cleanup = vi.fn(() => Promise.resolve());
      const free = vi.fn();
      const wait = async (signal: AbortSignalLike | undefined) => {
        if (signal === undefined) throw new Error('Expected a bounded preparation signal.');
        if (!signal.aborted)
          await new Promise<void>((resolve) => signal.addEventListener('abort', resolve));
        free();
      };
      const capability = createNodeProcessCapability({
        workspaceDir: workspace,
        confinement: {
          detect: () => Promise.resolve(state),
          peek: () => state,
          wrap: async (command, signal) => {
            if (stage === 'developer-tool preparation') await wait(signal);
            return {
              ...command,
              mechanism: 'seatbelt',
              ...(stage === 'input verification' ? { verifyInputsBeforeSpawn: wait } : {}),
              cleanup,
            };
          },
          startFailed: vi.fn(),
          close: () => Promise.resolve(),
        },
      });
      const command = await capability.prepareCommand?.(
        process.execPath,
        ['-e', ''],
        {},
        { timeoutMs: 300 },
      );
      if (command === undefined) throw new Error('Expected prepared command.');
      await expect(command.dispatch(undefined, { kind: 'require' })).rejects.toMatchObject({
        reason: 'confinement_start_failed',
      });
      expect(free).toHaveBeenCalledOnce();
      expect(cleanup).toHaveBeenCalledOnce();
      expect(spawn).not.toHaveBeenCalled();
    },
  );

  it.skipIf(process.platform === 'win32').each([
    { proof: 'refused', answer: 'approve' },
    { proof: 'refused', answer: 'reject' },
    { proof: 'workspace', answer: 'approve' },
    { proof: 'workspace', answer: 'reject' },
    { proof: 'ready', answer: 'approve' },
    { proof: '', answer: 'approve' },
  ] as const)('interprets the private startup proof $proof with answer $answer', async (test) => {
    const state = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' } as const;
    const publish = vi.fn(() => Promise.resolve());
    const outcomeUnverified = vi.fn();
    const capability = createNodeProcessCapability({
      workspaceDir: workspace,
      confinement: {
        detect: () => Promise.resolve(state),
        peek: () => state,
        wrap: (command) =>
          Promise.resolve({
            ...command,
            mechanism: 'bubblewrap',
            verifiesRuntimeBeforeExec: true,
            publish,
            args: [
              '-e',
              `const fs = require('node:fs');
               fs.writeSync(3, JSON.stringify({'child-pid': process.pid}) + '\\n{"exit-code":125}\\n');
               fs.writeSync(4, process.argv[1]);
               process.exitCode = 125;`,
              test.proof,
            ],
          }),
        outcomeUnverified,
        startFailed: vi.fn(),
        close: () => Promise.resolve(),
      },
    });
    const command = await capability.prepareCommand?.(process.execPath, ['-e', ''], {}, {});
    if (command === undefined) throw new Error('Expected prepared command.');
    const offerToolchainRelease = vi.fn(() => Promise.resolve(test.answer));
    const beforeRelease = vi.fn();
    const onConfined = vi.fn();
    const run = command.dispatch(undefined, {
      kind: 'require',
      offerToolchainRelease,
      beforeRelease,
      onConfined,
    });
    const refused = test.proof === 'refused' || test.proof === 'workspace';
    if (refused && test.answer === 'reject')
      await expect(run).rejects.toMatchObject({ reason: 'confinement_release_declined' });
    else if (test.proof === '') {
      // The proof never arrived: the command ran, so what it did is unknown. The model is told so (ADR-0174 §3.6), and the
      // registry settles the journal row `ambiguous`; it is no longer a fatal denial.
      await expect(run).rejects.toBeInstanceOf(ToolCommandStoppedError);
      await expect(run).rejects.toMatchObject({ code: 'unverified', output: '' });
    } else await expect(run).resolves.toMatchObject({ exitCode: test.proof === 'ready' ? 125 : 0 });

    expect(onConfined).toHaveBeenCalledTimes(test.proof === 'ready' ? 1 : 0);
    expect(publish).toHaveBeenCalledTimes(test.proof === 'ready' ? 1 : 0);
    expect(outcomeUnverified).toHaveBeenCalledTimes(test.proof === '' ? 1 : 0);
    expect(offerToolchainRelease).toHaveBeenCalledTimes(refused ? 1 : 0);
    if (test.proof === 'workspace') expect(offerToolchainRelease).toHaveBeenCalledWith('workspace');
    expect(beforeRelease).toHaveBeenCalledTimes(refused && test.answer === 'approve' ? 1 : 0);
  });

  describe.skipIf(process.platform === 'win32')(
    'a confined command whose outcome cannot be proven is returned to the model, not denied (ADR-0174 §3.6)',
    () => {
      const state = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' } as const;
      async function confinedFixture(script: string) {
        const outcomeUnverified = vi.fn();
        const startFailed = vi.fn();
        const capability = createNodeProcessCapability({
          workspaceDir: workspace,
          confinement: {
            detect: () => Promise.resolve(state),
            peek: () => state,
            wrap: (command) =>
              // The prepared command's own `recheck` is async and the host does not await a launch's; a real provider's is
              // synchronous, so the fixture's is too (a floating one would outlive the workspace the test removes).
              Promise.resolve({
                ...command,
                mechanism: 'bubblewrap',
                recheck: () => undefined,
                args: ['-e', script],
              }),
            outcomeUnverified,
            startFailed,
            close: () => Promise.resolve(),
          },
        });
        const command = await capability.prepareCommand?.(process.execPath, ['-e', ''], {}, {});
        if (command === undefined) throw new Error('Expected prepared command.');
        return { command, outcomeUnverified, startFailed };
      }

      it('a receipt that names another exit code than the one the process had: unverified, with nothing the process wrote', async () => {
        const { command, outcomeUnverified, startFailed } = await confinedFixture(
          `const fs = require('node:fs');
           process.stdout.write('built');
           fs.writeSync(3, JSON.stringify({'child-pid': process.pid}) + '\\n{"exit-code":7}\\n');
           process.exitCode = 0;`,
        );
        const run = command.dispatch(undefined, { kind: 'require' });
        await expect(run).rejects.toBeInstanceOf(ToolCommandStoppedError);
        await expect(run).rejects.toMatchObject({ code: 'unverified', output: '' });
        expect(outcomeUnverified).toHaveBeenCalledOnce();
        expect(startFailed).not.toHaveBeenCalled();
      });

      it('control: a receipt that matches the exit code is a result, never an unverified stop', async () => {
        const { command, outcomeUnverified } = await confinedFixture(
          `const fs = require('node:fs');
           process.stdout.write('built');
           fs.writeSync(3, JSON.stringify({'child-pid': process.pid}) + '\\n{"exit-code":0}\\n');`,
        );
        await expect(command.dispatch(undefined, { kind: 'require' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'built',
        });
        expect(outcomeUnverified).not.toHaveBeenCalled();
      });

      it('a child that failed after it had started: unverified (the provider is told the start failed)', async () => {
        const { command, outcomeUnverified, startFailed } = await confinedFixture(
          `setTimeout(() => {}, 10000)`,
        );
        // Armed after the fixture is prepared, so only the command's own launch consumes it.
        vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
          const child = native.spawn(command, args, options);
          child.once('spawn', () => child.emit('error', new Error('fixture fault')));
          return child;
        });
        const run = command.dispatch(undefined, { kind: 'require' });
        await expect(run).rejects.toBeInstanceOf(ToolCommandStoppedError);
        await expect(run).rejects.toMatchObject({ code: 'unverified' });
        expect(startFailed).toHaveBeenCalledOnce();
        expect(outcomeUnverified).not.toHaveBeenCalled();
      });
    },
  );

  // The child's own `close` event cannot pin the owner join: the capability's handler only runs after it, so
  // a publication that skipped `reservation.whenClosed` would still see a closed child (and, on POSIX with
  // no helper, an already-retired owner). Each publication branch of `runChild` is therefore tested by
  // gating the reservation's join itself and observing when the result reaches the caller.
  const longLived = ['-e', 'setInterval(() => {}, 30000)'];
  const branches = [
    {
      name: 'failed-spawn',
      command: () => join(workspace, 'absent-executable'),
      args: [] as string[],
      expected: { code: 'start_failed' },
    },
    {
      name: 'natural-exit',
      command: () => process.execPath,
      args: ['-e', ''],
      expected: { exitCode: 0 },
    },
    {
      name: 'abort',
      command: () => process.execPath,
      args: longLived,
      abort: true,
      expected: { message: 'the command was aborted' },
    },
    {
      name: 'timeout',
      command: () => process.execPath,
      args: longLived,
      timeoutMs: 300,
      expected: { code: 'timed_out', limitSeconds: 1 },
    },
  ] as const;

  it.each(branches)(
    'withholds the $name result until the owner reservation joins close',
    async (branch) => {
      const real = nativeProcessesForInvocation(createCliInvocation());
      if (real === undefined) throw new Error('explicit invocation missing');
      const gate = deferred();
      const gated: NativeProcessController = {
        ...real,
        reserve: async (kind) => ({ ...(await real.reserve(kind)), whenClosed: gate.promise }),
      };
      const spawned = deferred();
      let closed = false;
      let started: ChildProcess | undefined;
      vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
        const child = native.spawn(command, args, options);
        started = child;
        child.once('close', () => {
          closed = true;
        });
        spawned.resolve();
        return child;
      });
      const controller = new AbortController();
      let settled = false;
      const call = createNodeProcessCapability({ workspaceDir: workspace, nativeProcesses: gated })
        .spawn(
          branch.command(),
          [...branch.args],
          {},
          'timeoutMs' in branch ? { timeoutMs: branch.timeoutMs } : {},
          controller.signal,
        )
        .then(
          (value: unknown) => value,
          (cause: unknown) => cause,
        )
        .finally(() => {
          settled = true;
        });
      try {
        if ('abort' in branch) {
          await spawned.promise;
          controller.abort();
        }
        await vi.waitFor(() => expect(closed).toBe(true), { timeout: 30_000 });
        // Hold the gate for a fixed margin, not one macrotask: a publication that is merely late (a timer
        // or a retried step) must be caught too, and a single turn let a 20 ms-late one through.
        await new Promise<void>((resolve) => setTimeout(resolve, 100));
        expect(settled, `PROCESS_OWNER_CLOSE_JOIN_${branch.name}`).toBe(false);
        gate.resolve();
        expect(await call).toMatchObject(branch.expected);
      } finally {
        // A failing case must not leave the long-lived child (or a pending call) behind.
        gate.resolve();
        controller.abort();
        if (started !== undefined && started.exitCode === null && started.signalCode === null)
          started.kill('SIGKILL');
        await call;
      }
    },
  );
});
