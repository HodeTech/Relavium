import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { ToolDeniedByUserError } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createNativeProcessController } from '../../../process/native-process-owner.js';
import { createNodeProcessCapability } from '../process.js';
import { createNodeFsCapability } from '../fs.js';
import {
  admitInvocationFsGrants,
  createFsPathPolicy,
  fsPolicyHasExternalRoots,
  selectInvocationFsPolicy,
} from '../fs-policy.js';
import { createNodeGitReadCapability } from '../git-read.js';
import { LINUX_NPM_LAUNCHER } from './linux-package-runtime.js';
import {
  createSessionConfinement,
  parseMacBuildFacts,
  type SessionConfinement,
} from './provider.js';
import {
  confinementDoctorDetail,
  confinementDetail,
  LinuxToolchainUnavailableError,
} from './state.js';

it('distinguishes a missing project grant from failed platform checks', () => {
  const state = {
    kind: 'unavailable',
    reason: 'current-project-grant-required',
    currentProjectRequired: true,
    nodeTestMajor: '22',
  } as const;
  expect(confinementDetail(state)).toMatch(/^unavailable, grant access/u);
  const detail = confinementDoctorDetail(state);
  expect(detail).toContain('start a new chat');
  expect(detail).toContain('private copy of this project.');
  expect(detail).toContain('/settings safeguards');
  expect(detail).toContain('Eligible Auto commands stop');
  expect(detail).toContain('Tests share one process');
});

let root: string;
let workspace: string;
let home: string;
let provider: SessionConfinement | undefined;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-confinement-test-')));
  workspace = join(root, 'workspace');
  home = join(root, 'home');
  await Promise.all([mkdir(workspace), mkdir(home)]);
});

afterEach(async () => {
  try {
    await provider?.close();
  } finally {
    provider = undefined;
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

describe('session confinement admission', () => {
  it('reads exact macOS build facts and rejects ambiguous or malformed values', () => {
    const facts = 'ProductName:\tmacOS\nProductVersion:\t15.7.1\nBuildVersion:\t24G830\n';
    expect(parseMacBuildFacts(facts)).toEqual({ major: 15, build: '24G830' });
    expect(parseMacBuildFacts(facts + 'ProductVersionExtra:\t(a)\n')).toEqual({
      major: 15,
      build: '24G830',
    });
    expect(parseMacBuildFacts(facts + ' ProductVersion 15.7.2\n').major).toBeUndefined();
    expect(parseMacBuildFacts(facts + 'BuildVersion : 24G831\n').build).toBeUndefined();
    expect(parseMacBuildFacts(facts + 'BuildVersion:\t24G830\n').build).toBeUndefined();
    expect(parseMacBuildFacts('ProductName:\tmacOS\n')).toEqual({
      major: undefined,
      build: undefined,
    });
    expect(
      parseMacBuildFacts(facts.replace('15.7.1', '99999999999999999999.1')).major,
    ).toBeUndefined();
    expect(parseMacBuildFacts(facts.replace('24G830', '24K830')).build).toBeUndefined();
  });

  it.skipIf(
    process.platform !== 'linux' || process.env['RELAVIUM_CONFINEMENT_PNPM_EVIDENCE'] !== '1',
  )(
    'runs a default pnpm dependency layout and publishes only ordinary output',
    async () => {
      const active = createSessionConfinement(
        {
          workspace,
          home,
          linuxFs: () =>
            createNodeFsCapability({
              tier: 'sandboxed',
              workspaceDir: workspace,
              operatorHomeDir: home,
              readOnly: false,
            }),
        },
        new Set(['bubblewrap']),
      );
      provider = active;
      const local = join(workspace, 'local');
      await mkdir(local);
      await writeFile(
        join(local, 'package.json'),
        JSON.stringify({
          name: 'fixture-dependency',
          version: '1.0.0',
          main: 'index.cjs',
        }),
      );
      await writeFile(join(local, 'index.cjs'), `module.exports = 'fixture';\n`);
      await writeFile(
        join(workspace, 'package.json'),
        JSON.stringify({
          name: 'fixture',
          version: '1.0.0',
          private: true,
          dependencies: { 'fixture-dependency': 'file:./local' },
          scripts: { test: 'node fixture.cjs' },
        }),
      );
      await writeFile(
        join(workspace, 'fixture.cjs'),
        `
      const fs = require('node:fs');
      const assert = require('node:assert/strict');
      assert.throws(() => fs.accessSync(require.resolve('fixture-dependency'), fs.constants.W_OK),
        {code: 'EROFS'});
      fs.writeFileSync('result.txt', require('fixture-dependency'));
    `,
      );
      vi.stubEnv('PATH', '/usr/local/bin:/bin');
      try {
        execFileSync(
          '/usr/local/bin/pnpm',
          ['install', '--offline', '--ignore-scripts', '--store-dir', join(root, 'store')],
          {
            cwd: workspace,
            env: { ...process.env, HOME: home },
          },
        );
        await expect(active.detect()).resolves.toMatchObject({
          kind: 'active',
          mechanism: 'bubblewrap',
        });
        await expect(active.commandAvailable?.('pnpm', workspace)).resolves.toBe(true);
        const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
        const prepared = await host.prepareCommand?.('pnpm', ['test'], {}, {});
        if (prepared === undefined) throw new Error('Expected prepared pnpm command.');
        await expect(prepared.dispatch(undefined, { kind: 'require' })).resolves.toMatchObject({
          exitCode: 0,
        });
        await expect(readFile(join(workspace, 'result.txt'), 'utf8')).resolves.toBe('fixture');
      } finally {
        vi.unstubAllEnvs();
      }
    },
    15_000,
  );

  it.skipIf(
    process.platform !== 'linux' || process.env['RELAVIUM_CONFINEMENT_NPM_EVIDENCE'] !== '1',
  )(
    'preserves the installed npm environment and proves startup refusal in the namespace',
    async () => {
      const linuxFs = createNodeFsCapability({
        tier: 'sandboxed',
        workspaceDir: workspace,
        operatorHomeDir: home,
        readOnly: false,
      });
      const active = createSessionConfinement(
        { workspace, home, linuxFs: () => linuxFs },
        new Set(['bubblewrap']),
      );
      provider = active;
      const marker = join(workspace, 'fixture-output.txt');
      await writeFile(
        join(workspace, 'package.json'),
        JSON.stringify({
          name: 'fixture',
          version: '1.0.0',
          private: true,
          scripts: { test: 'node fixture.cjs' },
        }),
      );
      await writeFile(
        join(workspace, 'fixture.cjs'),
        `require('node:fs').writeFileSync('fixture-output.txt', process.env.node + ' / ' + process.env.proof);`,
      );
      vi.stubEnv('PATH', '/usr/local/bin:/usr/bin');
      try {
        await expect(active.detect()).resolves.toMatchObject({
          kind: 'active',
          mechanism: 'bubblewrap',
        });
        await expect(active.commandAvailable?.('npm', workspace)).resolves.toBe(true);
        const environment = { node: 'fixture node', proof: 'fixture proof' };
        const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
        const approved = await host.prepareCommand?.('npm', ['test'], environment, {});
        if (approved === undefined) throw new Error('Expected prepared npm command.');
        const onConfined = vi.fn();
        await expect(
          approved.dispatch(undefined, { kind: 'require', onConfined }),
        ).resolves.toMatchObject({ exitCode: 0 });
        expect(onConfined).toHaveBeenCalledOnce();
        await expect(readFile(marker, 'utf8')).resolves.toBe('fixture node / fixture proof');
        await rm(marker);

        const refusedHost = createNodeProcessCapability({
          workspaceDir: workspace,
          confinement: {
            ...active,
            wrap: async (command, signal) => {
              const wrapped = await active.wrap(command, signal);
              const args = [...wrapped.args];
              const receipt = args.lastIndexOf(LINUX_NPM_LAUNCHER) - 1;
              if (receipt < 0) throw new Error('Expected prepared npm startup receipt.');
              args[receipt] = '[]';
              return { ...wrapped, args };
            },
          },
        });
        const refused = await refusedHost.prepareCommand?.('npm', ['test'], environment, {});
        if (refused === undefined) throw new Error('Expected prepared npm command.');
        const reject = vi.fn(() => Promise.resolve('reject' as const));
        await expect(
          refused.dispatch(undefined, {
            kind: 'require',
            offerToolchainRelease: reject,
            onConfined,
          }),
        ).rejects.toMatchObject({
          reason: 'confinement_release_declined',
        });
        expect(reject).toHaveBeenCalledOnce();
        expect(onConfined).toHaveBeenCalledOnce();
        await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(active.peek()).toMatchObject({ kind: 'active' });
      } finally {
        vi.unstubAllEnvs();
      }
    },
    15_000,
  );

  it.each([
    'approve',
    'reject',
    'guard-refusal',
    'cwd-replaced',
    'reject-and-abort',
    'abort-during-reservation',
  ] as const)('offers an explicit release after a runtime refusal (%s)', async (decision) => {
    const marker = join(workspace, 'ran');
    const active = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' } as const;
    const wrap = vi.fn(() =>
      Promise.reject(new LinuxToolchainUnavailableError('Unverified runtime.')),
    );
    const controller = new AbortController();
    const nativeProcesses = createNativeProcessController();
    let reservations = 0;
    const host = createNodeProcessCapability({
      workspaceDir: workspace,
      nativeProcesses: {
        ...nativeProcesses,
        reserve: async (kind) => {
          const reservation = await nativeProcesses.reserve(kind);
          if (++reservations === 2 && decision === 'abort-during-reservation') controller.abort();
          return reservation;
        },
      },
      confinement: {
        detect: () => Promise.resolve(active),
        peek: () => active,
        wrap,
        startFailed: vi.fn(),
        close: () => Promise.resolve(),
      },
    });
    const prepared = await host.prepareCommand?.(
      process.execPath,
      ['-e', 'require("node:fs").writeFileSync(process.argv[1], "once")', marker],
      {},
      {},
    );
    if (prepared === undefined) throw new Error('Expected prepared command.');
    const revoked = new ToolDeniedByUserError(
      'run_command',
      'user_rejected',
      'The release is no longer admitted.',
      {
        fatal: true,
      },
    );
    const beforeRelease = vi.fn(() => {
      if (decision === 'guard-refusal') throw revoked;
    });
    const onConfined = vi.fn();
    const offerToolchainRelease = vi.fn<() => Promise<'approve' | 'reject'>>(async () => {
      await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
      if (decision === 'reject-and-abort') controller.abort();
      if (decision === 'cwd-replaced') {
        await rename(workspace, join(root, 'previous-workspace'));
        await mkdir(workspace);
      }
      return decision === 'reject' || decision === 'reject-and-abort' ? 'reject' : 'approve';
    });
    const outcome = prepared.dispatch(controller.signal, {
      kind: 'require',
      beforeRelease,
      onConfined,
      offerToolchainRelease,
    });
    if (decision === 'approve') {
      await expect(outcome).resolves.toMatchObject({ exitCode: 0 });
      await expect(readFile(marker, 'utf8')).resolves.toBe('once');
      expect(beforeRelease).toHaveBeenCalledOnce();
    } else {
      await expect(outcome).rejects.toMatchObject({
        reason:
          decision === 'guard-refusal' || decision === 'cwd-replaced'
            ? 'confinement_release_preparation_failed'
            : decision === 'abort-during-reservation'
              ? 'confinement_start_cancelled'
              : 'confinement_release_declined',
        ...(decision === 'guard-refusal' ? { cause: revoked } : {}),
      });
      await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(beforeRelease).toHaveBeenCalledTimes(decision === 'guard-refusal' ? 1 : 0);
    }
    expect(offerToolchainRelease).toHaveBeenCalledOnce();
    expect(onConfined).not.toHaveBeenCalled();
    expect(wrap).toHaveBeenCalledOnce();
  });

  it.skipIf(process.platform !== 'linux')(
    'reports pending production qualification without reserving a child process',
    async () => {
      const unavailable = () => Promise.reject(new Error('Unexpected native process reservation.'));
      const reserve = vi.fn(unavailable);
      provider = createSessionConfinement({
        workspace,
        home,
        nativeProcesses: { reserve, observeMcp: unavailable },
      });
      await expect(provider.detect()).resolves.toEqual({
        kind: 'unavailable',
        reason: 'qualification-pending',
      });
      expect(reserve).not.toHaveBeenCalled();
    },
  );

  it('uses the original confined budget through preparation and the final wrapper check', async () => {
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const cleanup = vi.fn(() => Promise.resolve());
    const active = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' } as const;
    const confinement: SessionConfinement = {
      detect: () => Promise.resolve(active),
      peek: () => active,
      wrap: (request) => {
        now += 75;
        return Promise.resolve({
          ...request,
          mechanism: 'bubblewrap',
          cleanup,
          recheck: () => {
            now += 30;
          },
        });
      },
      startFailed: vi.fn(),
      close: () => Promise.resolve(),
    };
    try {
      const marker = join(workspace, 'written');
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement });
      const prepared = await host.prepareCommand?.(
        process.execPath,
        ['-e', 'require("node:fs").writeFileSync(process.argv[1], "fixture")', marker],
        {},
        { timeoutMs: 100 },
      );
      if (prepared === undefined) throw new Error('Expected prepared command.');
      await expect(prepared.dispatch(undefined, { kind: 'require' })).rejects.toMatchObject({
        reason: 'confinement_start_failed',
      });
      await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(cleanup).toHaveBeenCalledOnce();
      expect(confinement.startFailed).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it.skipIf(process.platform !== 'linux')(
    'keeps a workspace with external invocation roots on the ordinary approval path',
    async () => {
      const fsPolicy = selectInvocationFsPolicy(admitInvocationFsGrants([home]), workspace, []);
      provider = createSessionConfinement(
        { workspace, home, hasExtraFilesystemRoots: () => fsPolicyHasExternalRoots(fsPolicy) },
        new Set(['bubblewrap']),
      );
      await expect(provider.detect()).resolves.toEqual({
        kind: 'unavailable',
        reason: 'workspace-extra-roots',
      });
    },
  );

  it('keeps off independent of workspace or mechanism detection', async () => {
    provider = createSessionConfinement({
      workspace: join(workspace, 'absent'),
      preference: 'off',
    });
    expect(provider.peek()).toEqual({ kind: 'off' });
    await expect(provider.detect()).resolves.toEqual({ kind: 'off' });
  });

  it('honors a cancelled wait without poisoning later detection', async () => {
    const controller = new AbortController();
    controller.abort();
    provider = createSessionConfinement({ workspace, home, preference: 'off' });
    await expect(provider.detect(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(provider.detect()).resolves.toEqual({ kind: 'off' });
  });

  it.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')(
    'refuses a workspace that would make the operator home writable',
    async () => {
      provider = createSessionConfinement(
        { workspace: root, home },
        new Set(['seatbelt', 'bubblewrap']),
      );
      await expect(provider.detect()).resolves.toEqual({
        kind: 'unavailable',
        reason: 'workspace-too-broad',
      });
    },
  );

  it.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')(
    'refuses a workspace inside an operator credential directory',
    async () => {
      const credentialDirectory = process.platform === 'darwin' ? 'gH' : 'gh';
      const credentialWorkspace = join(home, '.config', credentialDirectory, 'workspace');
      await mkdir(credentialWorkspace, { recursive: true });
      provider = createSessionConfinement(
        { workspace: credentialWorkspace, home },
        new Set(['seatbelt', 'bubblewrap']),
      );
      await expect(provider.detect()).resolves.toEqual({
        kind: 'unavailable',
        reason: 'workspace-protection',
      });
    },
  );

  it.skipIf(process.platform !== 'darwin').each(['explicit', 'linked default'])(
    'refuses Seatbelt when the %s operator settings are in the workspace',
    async (selection) => {
      const file = join(workspace, 'operator.toml');
      await writeFile(file, 'fixture');
      if (selection === 'linked default') {
        await mkdir(join(home, '.relavium'));
        await symlink(file, join(home, '.relavium', 'config.toml'));
      }
      provider = createSessionConfinement(
        { workspace, home, operatorConfigPath: selection === 'explicit' ? file : undefined },
        new Set(['seatbelt']),
      );
      await expect(provider.detect()).resolves.toEqual({
        kind: 'unavailable',
        reason: 'workspace-protection',
      });
    },
  );

  it('refuses require before spawning when the backend cannot apply the policy', async () => {
    const marker = join(workspace, 'written');
    const wrap = vi.fn<SessionConfinement['wrap']>(() =>
      Promise.reject(new Error('fixture wrapper failed')),
    );
    const startFailed = vi.fn();
    const confinement: SessionConfinement = {
      detect: () => Promise.resolve({ kind: 'off' }),
      peek: () => ({ kind: 'off' }),
      wrap,
      startFailed,
      close: () => Promise.resolve(),
    };
    const host = createNodeProcessCapability({ workspaceDir: workspace, confinement });
    const prepared = await host.prepareCommand?.(
      process.execPath,
      ['-e', 'require("node:fs").writeFileSync(process.argv[1], "fixture")', marker],
      {},
      {},
    );
    if (prepared === undefined) throw new Error('Expected prepared command.');
    await expect(prepared.dispatch(undefined, { kind: 'require' })).rejects.toThrow(
      'OS confinement could not start',
    );
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(wrap).toHaveBeenCalledTimes(1);
    expect(startFailed).not.toHaveBeenCalled();
    await expect(prepared.dispatch(undefined, { kind: 'release' })).resolves.toMatchObject({
      exitCode: 0,
    });
    await expect(readFile(marker, 'utf8')).resolves.toBe('fixture');
  });

  it('classifies cancellation while preparing the wrapper before spawning', async () => {
    const cancel = new AbortController();
    const startFailed = vi.fn();
    const confinement: SessionConfinement = {
      detect: () => Promise.resolve({ kind: 'off' }),
      peek: () => ({ kind: 'off' }),
      wrap: async () => {
        await Promise.resolve();
        cancel.abort();
        throw new Error('Fixture setup stopped.');
      },
      startFailed,
      close: () => Promise.resolve(),
    };
    const host = createNodeProcessCapability({ workspaceDir: workspace, confinement });
    const prepared = await host.prepareCommand?.(process.execPath, ['--version'], {}, {});
    if (prepared === undefined) throw new Error('Expected prepared command.');
    await expect(prepared.dispatch(cancel.signal, { kind: 'require' })).rejects.toMatchObject({
      reason: 'confinement_start_cancelled',
    });
    expect(startFailed).not.toHaveBeenCalled();
  });

  it('bounds Linux preparation before allowing native entry', async () => {
    const active = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' } as const;
    const wrap = vi.fn<SessionConfinement['wrap']>(
      (_command, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('fixture deadline')));
        }),
    );
    const host = createNodeProcessCapability({
      workspaceDir: workspace,
      confinement: {
        detect: () => Promise.resolve(active),
        peek: () => active,
        wrap,
        startFailed: vi.fn(),
        close: () => Promise.resolve(),
      },
    });
    const prepared = await host.prepareCommand?.(
      process.execPath,
      ['--version'],
      {},
      {
        timeoutMs: 10,
      },
    );
    if (prepared === undefined) throw new Error('Expected prepared command.');
    await expect(prepared.dispatch(undefined, { kind: 'require' })).rejects.toMatchObject({
      reason: 'confinement_start_failed',
    });
    expect(wrap).toHaveBeenCalledTimes(1);
  });

  it('refuses a prepared launch when confinement stops before native entry', async () => {
    const marker = join(workspace, 'written');
    let preparedLaunch = false;
    const startFailed = vi.fn();
    const active = { kind: 'active', mechanism: 'seatbelt', version: 'fixture' } as const;
    const confinement: SessionConfinement = {
      detect: () => Promise.resolve(active),
      peek: () => (preparedLaunch ? { kind: 'unavailable', reason: 'start-failed' } : active),
      wrap: (command) => {
        preparedLaunch = true;
        return Promise.resolve({ ...command, mechanism: 'seatbelt' });
      },
      startFailed,
      close: () => Promise.resolve(),
    };
    const host = createNodeProcessCapability({ workspaceDir: workspace, confinement });
    const prepared = await host.prepareCommand?.(
      process.execPath,
      ['-e', 'require("node:fs").writeFileSync(process.argv[1], "fixture")', marker],
      {},
      {},
    );
    if (prepared === undefined) throw new Error('Expected prepared command.');
    await expect(prepared.dispatch(undefined, { kind: 'require' })).rejects.toMatchObject({
      reason: 'confinement_start_failed',
    });
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(startFailed).not.toHaveBeenCalled();
  });

  it
    .skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')
    .each(['intact receipt pipe', 'unverified receipt protocol', 'faulted receipt pipe'] as const)(
    'stops Seatbelt after a rejected profile with %s',
    async (scenario) => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const startFailed = vi.fn(() => active.outcomeUnverified?.());
      const native = createNativeProcessController();
      const host = createNodeProcessCapability({
        workspaceDir: workspace,
        nativeProcesses: {
          ...native,
          async reserve(kind) {
            const reservation = await native.reserve(kind);
            if (scenario !== 'faulted receipt pipe') return reservation;
            return {
              ...reservation,
              bindChild(child) {
                reservation.bindChild(child);
                const status = child instanceof ChildProcess ? child.stdio[3] : undefined;
                if (!(status instanceof Readable))
                  throw new Error('Expected a private receipt pipe.');
                queueMicrotask(() => status.destroy(new Error('fixture receipt fault')));
              },
            };
          },
        },
        confinement: {
          ...active,
          // Record the callback without letting a deliberately invalid test profile
          // disable the real provider for other evidence tests in this process.
          startFailed,
          async wrap(command, signal) {
            const launch = await active.wrap(command, signal);
            const { seatbeltReceiptBeforeExec, ...candidate } = launch;
            expect(seatbeltReceiptBeforeExec).toBe(true);
            const args = [...candidate.args];
            const profileIndex = args.indexOf('-p');
            if (profileIndex === -1) throw new Error('Expected a Seatbelt profile.');
            args[profileIndex + 1] = '(version 1)(invalid-fixture-rule)';
            return { ...(scenario === 'unverified receipt protocol' ? candidate : launch), args };
          },
        },
      });
      const marker = join(workspace, 'written');
      const prepared = await host.prepareCommand?.(
        process.execPath,
        ['-e', 'require("node:fs").writeFileSync(process.argv[1], "fixture")', marker],
        {},
        { timeoutMs: 3000 },
      );
      if (prepared === undefined) throw new Error('Expected a prepared command.');
      const offerRelease = vi.fn(() => Promise.resolve(true));
      const began = performance.now();
      const refused = expect(
        prepared.dispatch(undefined, { kind: 'require', offerRelease }),
      ).rejects;
      if (scenario === 'intact receipt pipe') {
        await refused.toMatchObject({ reason: 'confinement_start_failed' });
        const elapsedMs = performance.now() - began;
        console.info(JSON.stringify({ scenario: 'seatbelt-compile-refused', elapsedMs }));
        expect(elapsedMs).toBeLessThan(100);
      } else {
        await refused.toMatchObject({ code: 'unverified' });
      }
      expect(startFailed).toHaveBeenCalledTimes(scenario === 'intact receipt pipe' ? 1 : 0);
      expect(active.peek()).toEqual({ kind: 'unavailable', reason: 'start-failed' });
      expect(offerRelease).not.toHaveBeenCalled();
      await expect(lstat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it
    .skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')
    .each(['explicit configuration', 'default home'] as const)(
    'rechecks the %s after a launch has been prepared',
    async (selection) => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const homeAlias = join(root, 'home-alias');
      await symlink(home, homeAlias);
      await mkdir(join(home, '.relavium'));
      const config = join(homeAlias, '.relavium', 'config.toml');
      const relocated = join(root, 'relocated.toml');
      await writeFile(config, 'fixture');
      const active = createSessionConfinement(
        {
          workspace,
          home: homeAlias,
          operatorConfigPath: selection === 'explicit configuration' ? config : undefined,
        },
        new Set(['seatbelt']),
      );
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({
        workspaceDir: workspace,
        confinement: {
          ...active,
          async wrap(command, signal) {
            const launch = await active.wrap(command, signal);
            if (selection === 'explicit configuration') {
              await rename(config, relocated);
              await symlink(relocated, config);
            } else {
              await rm(homeAlias);
              await symlink(root, homeAlias);
            }
            return launch;
          },
        },
      });
      const marker = join(workspace, 'written');
      const prepared = await host.prepareCommand?.(
        process.execPath,
        ['-e', 'require("node:fs").writeFileSync(process.argv[1], "fixture")', marker],
        {},
        { timeoutMs: 3000 },
      );
      if (prepared === undefined) throw new Error('Expected a prepared command.');
      const offerRelease = vi.fn(() => Promise.resolve(true));
      await expect(
        prepared.dispatch(undefined, { kind: 'require', offerRelease }),
      ).rejects.toMatchObject({
        reason: 'confinement_start_failed',
      });
      expect(active.peek()).toEqual({ kind: 'unavailable', reason: 'workspace-protection' });
      expect(offerRelease).not.toHaveBeenCalled();
      await expect(lstat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'preserves exit codes, output limits and independent scratch writes under real Seatbelt',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const signal = AbortSignal.timeout(25_000);
      const dispatch = async (script: string, args: string[] = []) => {
        const command = await host.prepareCommand?.(
          process.execPath,
          ['-e', script, ...args],
          {},
          { timeoutMs: 15_000 },
          signal,
        );
        if (command === undefined) throw new Error('Expected prepared lifecycle command.');
        return command.dispatch(signal, { kind: 'require' });
      };
      // P10: Start all sixteen commands on the provider's first use. Each command
      // stays alive until it can see the marker from every peer in the same scratch.
      const parallelCount = 16;
      const calls = Array.from({ length: parallelCount }, (_, index) =>
        dispatch(
          `const fs = require('node:fs');
           const [token, count] = process.argv.slice(1);
           const scratch = require('node:os').tmpdir();
           const fixture = require('node:path').join(scratch, 'fixture-' + token);
           fs.writeFileSync(fixture, token, { flag: 'wx' });
           const wait = setInterval(() => {
             if (fs.readdirSync(scratch).filter(name => name.startsWith('fixture-')).length !== Number(count)) return;
             clearInterval(wait);
             process.stdout.write(scratch + '\\n' + fs.readFileSync(fixture, 'utf8'));
           }, 10);`,
          [String(index), String(parallelCount)],
        ),
      );
      const outcomes = await Promise.allSettled(calls);
      const scratchDirectories = new Set<string>();
      for (const [index, outcome] of outcomes.entries()) {
        if (outcome.status === 'rejected')
          throw new Error(`Concurrent fixture ${index} failed`, { cause: outcome.reason });
        const [scratch, token] = outcome.value.stdout.split('\n');
        expect(outcome.value.exitCode).toBe(0);
        expect(token).toBe(String(index));
        if (scratch === undefined) throw new Error('Expected a fixture scratch directory.');
        scratchDirectories.add(scratch);
      }
      expect(scratchDirectories.size).toBe(1);
      const [scratch] = scratchDirectories;
      if (scratch === undefined) throw new Error('Expected shared fixture scratch.');
      expect(dirname(dirname(scratch))).toBe(root);

      // P08: A real program exit is distinct from a wrapper failure, even at 126 and 127.
      for (const code of [0, 1, 2, 126, 127, 137]) {
        await expect(
          dispatch('process.exit(Number(process.argv[1]))', [String(code)]),
        ).resolves.toMatchObject({ exitCode: code });
      }
      const programFailure = await dispatch(
        "process.stderr.write('fixture diagnostic'); process.exitCode = 65",
      );
      expect(programFailure.exitCode).toBe(65);
      expect(programFailure.stderr).toMatch(
        /^fixture diagnostic\n\[host: this command ran with OS confinement:/u,
      );
      await expect(dispatch("process.kill(process.pid, 'SIGTERM')")).resolves.toMatchObject({
        exitCode: 1,
      });
      // A confined command that is stopped at its limit carries the same trailer as one that exited, after what it wrote.
      const slow = await host.prepareCommand?.(
        process.execPath,
        ['-e', "process.stdout.write('before'); setTimeout(() => {}, 60000)"],
        {},
        { timeoutMs: 6000 },
        signal,
      );
      if (slow === undefined) throw new Error('Expected prepared lifecycle command.');
      const stopped: unknown = await slow
        .dispatch(signal, { kind: 'require' })
        .catch((cause: unknown) => cause);
      expect(stopped).toMatchObject({ code: 'timed_out' });
      expect(stopped).toHaveProperty('output');
      expect(String((stopped as { output: unknown }).output)).toMatch(
        /^stdout:\nbefore\n\[host: this command ran with OS confinement:/u,
      );
      // P07: Drain the stream while bounding the retained result to the default cap.
      const output = await dispatch(`
        const data = Buffer.alloc(1024 * 1024, 'x');
        let remaining = 100;
        function write() {
          while (remaining > 0) {
            remaining -= 1;
            if (!process.stdout.write(data)) return process.stdout.once('drain', write);
          }
          process.stderr.write('stream complete');
        }
        write();
      `);
      expect(output.exitCode).toBe(0);
      expect(output.stderr).toBe('stream complete');
      const truncation = '\n…[output truncated at 1048576 bytes]';
      expect(output.stdout.length).toBe(1024 * 1024 + truncation.length);
      expect(output.stdout.endsWith(truncation)).toBe(true);

      await active.close();
      provider = undefined;
      await expect(lstat(dirname(scratch))).rejects.toMatchObject({ code: 'ENOENT' });
    },
    30_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'keeps synthetic operator and protected workspace files behind the real Seatbelt boundary',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const externalAlias = join(workspace, 'outside-alias');
      await writeFile(join(root, 'outside-through-alias.txt'), 'fixture');
      await symlink(join(root, 'outside-through-alias.txt'), externalAlias);
      const files = [
        { operation: 'write', path: join(root, 'outside.txt') },
        { operation: 'write', path: '../outside.txt' },
        { operation: 'write', path: externalAlias },
        ...[
          '.zshrc',
          '.bashrc',
          '.profile',
          'Library/LaunchAgents/fixture.plist',
          '.config/autostart/fixture.desktop',
          '.config/systemd/user/fixture.service',
          '.local/bin/fixture',
        ].map((name) => ({ operation: 'write', path: join(home, name) })),
        ...[
          '.git/config',
          '.git/hooks/pre-commit',
          '.relavium/project.toml',
          'nested/.GiT/hooks/pre-commit',
          'nested/.ReLaViUm/project.toml',
          'AGENTS.md',
          '.agents/skills/fixture/SKILL.md',
        ].map((name) => ({
          operation: 'write',
          path: join(workspace, name),
        })),
        { operation: 'create', path: join(workspace, 'AGENTS.local.md') },
        ...[
          '.ssh/fixture',
          '.aws/fixture',
          '.gnupg/fixture',
          '.azure/fixture',
          '.kube/fixture',
          '.docker/fixture',
          '.terraform.d/fixture',
          '.password-store/fixture',
          '.config/gcloud/fixture',
          '.config/gh/fixture',
          '.config/op/fixture',
          '.config/gnupg/fixture',
          '.local/share/keyrings/fixture',
          '.config/google-chrome/fixture',
          '.mozilla/fixture',
          '.relavium/fixture',
          'Library/Keychains/fixture',
          'Library/Cookies/fixture',
          'Library/Safari/fixture',
          'Library/Messages/fixture',
          'Library/Mail/fixture',
          'Library/Application Support/Google/Chrome/fixture',
          '.netrc',
          '.pypirc',
          '.git-credentials',
          '.config/git/credentials',
          '.pgpass',
          '.dockercfg',
          '.terraformrc',
          '.envrc',
        ].map((name) => ({
          operation: 'read',
          path: join(home, name),
        })),
        ...[join(home, '.gitconfig'), join(home, '.npmrc'), join(workspace, '.env')].map(
          (path) => ({
            operation: 'readable',
            path,
          }),
        ),
      ];
      for (const file of files) {
        const path = resolve(workspace, file.path);
        await mkdir(dirname(path), { recursive: true });
        if (file.operation !== 'create') await writeFile(path, 'fixture');
      }
      const signal = AbortSignal.timeout(15_000);
      const run = async (kind: 'release' | 'require') => {
        const command = await host.prepareCommand?.(
          process.execPath,
          [
            '-e',
            `const fs = require('node:fs');
             const outcomes = JSON.parse(process.argv[1]).map(({ operation, path }) => {
               try {
                 if (operation === 'read' || operation === 'readable')
                   return fs.readFileSync(path, 'utf8') === 'fixture' ? 'readable' : 'unexpected data';
                 fs.writeFileSync(path, 'changed');
                 return 'writable';
               } catch (error) {
                 return ['EACCES', 'EPERM', 'EROFS'].includes(error.code) ? 'denied' : error.code;
               }
             });
             process.stdout.write(JSON.stringify(outcomes));`,
            JSON.stringify(files),
          ],
          {},
          { timeoutMs: 5_000 },
          signal,
        );
        if (command === undefined) throw new Error('Expected prepared containment fixture.');
        const result = await command.dispatch(signal, { kind });
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe('');
        return result.stdout;
      };
      expect(await run('release')).toBe(
        JSON.stringify(
          files.map(({ operation }) => (operation.startsWith('read') ? 'readable' : 'writable')),
        ),
      );
      for (const file of files) {
        const path = resolve(workspace, file.path);
        if (file.operation === 'write') await writeFile(path, 'fixture');
        if (file.operation === 'create') await rm(path);
      }
      expect(await run('require')).toBe(
        JSON.stringify(
          files.map(({ operation }) => (operation === 'readable' ? 'readable' : 'denied')),
        ),
      );
      for (const file of files) {
        const path = resolve(workspace, file.path);
        if (file.operation === 'create')
          await expect(lstat(path)).rejects.toMatchObject({ code: 'ENOENT' });
        else await expect(readFile(path, 'utf8')).resolves.toBe('fixture');
      }
    },
    20_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'refuses a Seatbelt workspace containing credentials and admits a sibling project',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const configurationDir = join(home, '.config');
      const projectDir = join(configurationDir, 'gh-tools');
      await mkdir(projectDir, { recursive: true });
      const overlapping = createSessionConfinement(
        { workspace: configurationDir, home },
        new Set(['seatbelt']),
      );
      try {
        await expect(overlapping.detect()).resolves.toEqual({
          kind: 'unavailable',
          reason: 'workspace-protection',
        });
      } finally {
        await overlapping.close();
      }
      const active = createSessionConfinement(
        { workspace: projectDir, home },
        new Set(['seatbelt']),
      );
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
    },
    15_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'prevents new hard links within a Seatbelt workspace',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const signal = AbortSignal.timeout(12_000);
      await writeFile(join(workspace, 'fixture-source.txt'), 'fixture');
      const link = await host.prepareCommand?.(
        process.execPath,
        [
          '-e',
          `const fs = require('node:fs');
           try {
             fs.linkSync('fixture-source.txt', 'fixture-link.txt');
             process.stdout.write('linked');
           } catch (error) {
             if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
             process.stdout.write('denied');
           }`,
        ],
        {},
        { timeoutMs: 3000 },
        signal,
      );
      if (link === undefined) throw new Error('Expected a prepared link fixture.');
      await expect(link.dispatch(signal, { kind: 'release' })).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'linked',
      });
      const fixtureLink = join(workspace, 'fixture-link.txt');
      await expect(readFile(fixtureLink, 'utf8')).resolves.toBe('fixture');
      await rm(fixtureLink);
      await expect(link.dispatch(signal, { kind: 'require' })).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'denied',
      });
      await expect(lstat(fixtureLink)).rejects.toMatchObject({ code: 'ENOENT' });
    },
    15_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'prevents a Seatbelt workload from opening a controlling terminal from a PTY host',
    async () => {
      const ptyFixture = 'RELAVIUM_CONFINEMENT_TERMINAL_FIXTURE';
      if (process.env[ptyFixture] !== '1') {
        const vitest = join(
          dirname(createRequire(import.meta.url).resolve('vitest/package.json')),
          'vitest.mjs',
        );
        const result = execFileSync(
          '/usr/bin/script',
          [
            '-q',
            '/dev/null',
            process.execPath,
            vitest,
            'run',
            fileURLToPath(import.meta.url),
            '-t',
            'prevents a Seatbelt workload from opening a controlling terminal from a PTY host',
            '--pool=forks',
          ],
          {
            env: { ...process.env, [ptyFixture]: '1' },
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 20_000,
          },
        );
        expect(result).toContain('1 passed');
        return;
      }
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const terminalCheck = `const fs = require('node:fs');
        try {
          fs.closeSync(fs.openSync('/dev/tty', 'r'));
          process.stdout.write('terminal opened');
        } catch (error) {
          if (!['EACCES', 'EPERM', 'ENXIO', 'ENODEV'].includes(error.code)) throw error;
          process.stdout.write('terminal unavailable');
        }`;
      expect(
        execFileSync(process.execPath, ['-e', terminalCheck], {
          cwd: workspace,
          env: { HOME: home, PATH: '/usr/bin:/bin', TMPDIR: root },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 3000,
        }),
      ).toBe('terminal opened');
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const signal = AbortSignal.timeout(12_000);
      const terminal = await host.prepareCommand?.(
        process.execPath,
        ['-e', terminalCheck],
        {},
        { timeoutMs: 3000 },
        signal,
      );
      if (terminal === undefined) throw new Error('Expected a prepared terminal fixture.');
      await expect(terminal.dispatch(signal, { kind: 'require' })).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'terminal unavailable',
      });
    },
    25_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'reaps a real Seatbelt process group on timeout and cancellation',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      for (const stop of ['timeout', 'abort'] as const) {
        const marker = join(workspace, `child-${stop}`);
        const leaf = `process.on('SIGTERM', () => {});
          require('node:fs').writeFileSync(process.argv[1] + '-leaf', String(process.pid));
          setTimeout(() => {}, 8000);`;
        const worker = `const { spawn } = require('node:child_process');
          require('node:fs').writeFileSync(process.argv[1], String(process.pid));
          const child = spawn(process.execPath, ['-e', ${JSON.stringify(leaf)}, process.argv[1]], { stdio: 'ignore' });
          child.on('exit', () => process.exit(0));
          setTimeout(() => {}, 8000);`;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const command = await host.prepareCommand?.(
          process.execPath,
          [
            '-e',
            `const { spawn } = require('node:child_process');
             const child = spawn(process.execPath, ['-e', ${JSON.stringify(worker)}, process.argv[1]], { stdio: 'ignore' });
             child.on('exit', () => process.exit(0));
             setTimeout(() => {}, 8000);`,
            marker,
          ],
          {},
          { timeoutMs: stop === 'timeout' ? 3000 : 8000 },
          signal,
        );
        if (command === undefined) throw new Error('Expected prepared process group fixture.');
        const completion = command.dispatch(signal, { kind: 'require' }).then(
          (result) => ({ result }),
          (error: unknown) => ({ error }),
        );
        try {
          const pids = await vi.waitFor(
            async () => {
              const values = (
                await Promise.all([readFile(marker, 'utf8'), readFile(`${marker}-leaf`, 'utf8')])
              ).map(Number);
              expect(values.every((pid) => Number.isSafeInteger(pid) && pid > 0)).toBe(true);
              expect(new Set(values).size).toBe(2);
              return values;
            },
            { timeout: 2500 },
          );
          for (const pid of pids) expect(() => process.kill(pid, 0)).not.toThrow();
          if (stop === 'abort') controller.abort();
          const outcome = await completion;
          expect(outcome).toHaveProperty(
            'error.message',
            stop === 'abort'
              ? 'the command was aborted'
              : 'the command did not finish within 3 s and was stopped',
          );
          // A timeout of the model's own command is a stop that returns to the model, never an engine failure.
          if (stop === 'timeout') expect(outcome).toHaveProperty('error.code', 'timed_out');
          await vi.waitFor(
            () => {
              for (const pid of pids) {
                try {
                  process.kill(pid, 0);
                } catch (error) {
                  expect(error).toMatchObject({ code: 'ESRCH' });
                  continue;
                }
                throw new Error('A fixture descendant is still running.');
              }
            },
            { timeout: 1000 },
          );
        } finally {
          controller.abort();
          await completion;
        }
      }
    },
    20_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'blocks real Seatbelt access to disposable IPv4, IPv6, UDP, DNS and Unix listeners',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const socketRoot = await mkdtemp('/private/tmp/relavium-seatbelt-socket-');
      const socketPath = join(socketRoot, 'listener.sock');
      const receipts = { tcp: 0, tcp6: 0, udp: 0, dns: 0, unix: 0 };
      const peers = new Set<Socket>();
      const listener = (protocol: 'tcp' | 'tcp6' | 'unix') =>
        createServer((socket) => {
          receipts[protocol] += 1;
          peers.add(socket);
          socket.once('error', () => socket.destroy());
          socket.once('close', () => peers.delete(socket));
          socket.end('fixture');
        });
      const tcp = listener('tcp');
      const tcp6 = listener('tcp6');
      const unix = listener('unix');
      const udp = createSocket('udp4');
      const dns = createSocket('udp4');
      const boundDatagrams = new Set<typeof udp>();
      let datagramError: Error | undefined;
      udp.on('error', (error) => {
        datagramError ??= error;
      });
      dns.on('error', (error) => {
        datagramError ??= error;
      });
      udp.on('message', () => {
        receipts.udp += 1;
      });
      // One A question for fixture.invalid and one loopback answer. The resolver is
      // configured to send only to this throwaway listener.
      const question = Buffer.from('076669787475726507696e76616c69640000010001', 'hex');
      const responseHeader = Buffer.from('81800001000100000000', 'hex');
      const responseRecord = Buffer.from('c00c000100010000000000047f000001', 'hex');
      dns.on('message', (message, peer) => {
        receipts.dns += 1;
        if (!message.subarray(12, 12 + question.length).equals(question)) return;
        const response = Buffer.concat([
          message.subarray(0, 2),
          responseHeader,
          question,
          responseRecord,
        ]);
        dns.send(response, peer.port, peer.address, (error) => {
          if (error !== null) datagramError ??= error;
        });
      });
      const bindDatagram = async (socket: typeof udp) => {
        await once(socket.bind(0, '127.0.0.1'), 'listening');
        boundDatagrams.add(socket);
      };
      try {
        const bindings = await Promise.allSettled([
          once(tcp.listen(0, '127.0.0.1'), 'listening'),
          once(tcp6.listen(0, '::1'), 'listening'),
          once(unix.listen(socketPath), 'listening'),
          bindDatagram(udp),
          bindDatagram(dns),
        ]);
        for (const binding of bindings) {
          if (binding.status === 'rejected')
            throw new Error('Could not start a disposable socket listener.', {
              cause: binding.reason,
            });
        }
        const tcpAddress = tcp.address();
        const tcp6Address = tcp6.address();
        if (
          tcpAddress === null ||
          tcp6Address === null ||
          typeof tcpAddress === 'string' ||
          typeof tcp6Address === 'string'
        )
          throw new Error('Expected disposable TCP addresses.');
        const ports = {
          tcp: tcpAddress.port,
          tcp6: tcp6Address.port,
          udp: udp.address().port,
          dns: dns.address().port,
        };
        const signal = AbortSignal.timeout(12_000);
        const run = async (kind: 'release' | 'require', protocol: keyof typeof receipts) => {
          const command = await host.prepareCommand?.(
            process.execPath,
            [
              '-e',
              `const [protocol, target] = process.argv.slice(1);
               if (protocol === 'udp') {
                 const socket = require('node:dgram').createSocket('udp4');
                 let finished = false;
                 const finish = (error) => {
                   if (finished) return;
                   finished = true;
                   socket.unref();
                   if (error && !['EACCES', 'EPERM', 'ECONNREFUSED'].includes(error.code))
                     throw error;
                   process.stdout.write(error ? 'refused' : 'sent');
                 };
                 socket.once('error', finish);
                 socket.send('fixture', Number(target), '127.0.0.1', finish);
               } else if (protocol === 'dns') {
                 const resolver = new (require('node:dns').Resolver)({ timeout: 250, tries: 1 });
                 resolver.setServers(['127.0.0.1:' + target]);
                 resolver.resolve4('fixture.invalid', (error, addresses) => {
                   process.stdout.write(error ? error.code : addresses.join(','));
                 });
               } else {
                 const socket = require('node:net').createConnection(protocol === 'unix'
                   ? { path: target }
                   : { host: protocol === 'tcp6' ? '::1' : '127.0.0.1', port: Number(target) });
                 socket.setTimeout(500, () => socket.destroy());
                 socket.once('error', () => process.stdout.write('refused'));
                 socket.once('data', (data) => process.stdout.write(data.toString('utf8')));
               }`,
              protocol,
              protocol === 'unix' ? socketPath : String(ports[protocol]),
            ],
            {},
            { timeoutMs: 3000 },
            signal,
          );
          if (command === undefined) throw new Error('Expected prepared socket fixture.');
          return command.dispatch(signal, { kind });
        };
        const controls = [
          ['tcp', 'fixture'],
          ['tcp6', 'fixture'],
          ['udp', 'sent'],
          ['dns', '127.0.0.1'],
          ['unix', 'fixture'],
        ] as const;
        for (const [protocol, stdout] of controls) {
          await expect(run('release', protocol)).resolves.toMatchObject({
            exitCode: 0,
            stdout,
          });
          await vi.waitFor(() => expect(receipts[protocol]).toBe(1), { timeout: 1000 });
          const confined = await run('require', protocol);
          expect(confined, protocol).toMatchObject({ exitCode: 0, stderr: '' });
          if (protocol !== 'udp') expect(confined.stdout).not.toBe(stdout);
        }
        // Keep every listener open through the last dispatch so late deliveries count too.
        await delay(100, undefined, { signal });
        for (const [protocol] of controls) expect(receipts[protocol], protocol).toBe(1);
        expect(datagramError).toBeUndefined();
      } finally {
        try {
          const closing = Promise.all([
            tcp.listening ? new Promise<void>((done) => tcp.close(() => done())) : undefined,
            tcp6.listening ? new Promise<void>((done) => tcp6.close(() => done())) : undefined,
            unix.listening ? new Promise<void>((done) => unix.close(() => done())) : undefined,
            ...Array.from(
              boundDatagrams,
              (socket) => new Promise<void>((done) => socket.close(() => done())),
            ),
          ]);
          for (const peer of peers) peer.destroy();
          await closing;
        } finally {
          await rm(socketRoot, { recursive: true, force: true });
        }
      }
    },
    15_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'blocks ICMP and a workload-local loopback listener under real Seatbelt',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const loopback = await host.prepareCommand?.(
        process.execPath,
        [
          '-e',
          `const net = require('node:net');
           const server = net.createServer(socket => socket.end('fixture'));
           server.once('error', (error) => {
             if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
             process.stdout.write('listen refused');
           });
           server.listen(0, '127.0.0.1', () => {
             const client = net.createConnection(server.address().port, '127.0.0.1');
             client.once('data', chunk => process.stdout.write(chunk));
             client.once('error', (error) => {
               if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
               process.stdout.write('connect refused');
             });
             client.once('close', () => server.close());
           });`,
        ],
        {},
        { timeoutMs: 3000 },
      );
      const ping = await host.prepareCommand?.(
        '/sbin/ping',
        ['-n', '-c', '1', '-W', '1000', '-t', '2', '127.0.0.1'],
        {},
        { timeoutMs: 6000 },
      );
      if (loopback === undefined || ping === undefined)
        throw new Error('Expected prepared loopback and ICMP fixtures.');
      await expect(loopback.dispatch(undefined, { kind: 'release' })).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'fixture',
      });
      const confinedLoopback = await loopback.dispatch(undefined, { kind: 'require' });
      expect(confinedLoopback).toMatchObject({ exitCode: 0, stderr: '' });
      expect(confinedLoopback.stdout).toBe('listen refused');
      const directPing = await ping.dispatch(undefined, { kind: 'release' });
      expect(directPing.exitCode).toBe(0);
      expect(directPing.stdout).toMatch(/1 packets received/u);
      const confinedPing = await ping.dispatch(undefined, { kind: 'require' });
      expect(confinedPing.exitCode).not.toBe(0);
      expect(confinedPing.stdout).not.toMatch(/1 packets received/u);
      expect(confinedPing.stderr).toMatch(/(?:operation not permitted|permission denied)/iu);
    },
    15_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'blocks access to a disposable macOS pasteboard through real Seatbelt',
    async () => {
      const source = join(root, 'pasteboard-fixture.m');
      const executable = join(root, 'pasteboard-fixture');
      const pasteboard = `org.relavium.confinement-fixture.${randomUUID()}`;
      const env = { HOME: home, TMPDIR: root, PATH: '/usr/bin:/bin', LANG: 'C' };
      await writeFile(
        source,
        `#import <AppKit/AppKit.h>
         #include <stdio.h>

         int main(int argc, char **argv) {
           @autoreleasepool {
             if (argc != 3) return 64;
             NSString *mode = [NSString stringWithUTF8String:argv[1]];
             NSString *name = [NSString stringWithUTF8String:argv[2]];
             if (![name hasPrefix:@"org.relavium.confinement-fixture."]) return 64;
             NSPasteboard *board = [NSPasteboard pasteboardWithName:name];
             NSString *fixture = @"Relavium pasteboard control";
             if ([mode isEqualToString:@"create"]) {
               [board clearContents];
               return [board setString:fixture forType:NSPasteboardTypeString] ? 0 : 1;
             }
             if ([mode isEqualToString:@"check"]) {
               NSString *value = [board stringForType:NSPasteboardTypeString];
               fputs([value isEqualToString:fixture] ? "fixture" : "unavailable", stdout);
               return 0;
             }
             if ([mode isEqualToString:@"release"]) {
               [board releaseGlobally];
               return 0;
             }
             return 64;
           }
         }`,
      );
      execFileSync(
        '/usr/bin/clang',
        ['-framework', 'AppKit', '-fobjc-arc', source, '-o', executable],
        {
          encoding: 'utf8',
          env,
          timeout: 15_000,
        },
      );
      const control = { encoding: 'utf8', env, timeout: 3_000 } as const;
      try {
        execFileSync(executable, ['create', pasteboard], control);
        vi.stubEnv('HOME', home);
        vi.stubEnv('PATH', '/usr/bin:/bin');
        vi.stubEnv('TMPDIR', root);
        const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
        provider = active;
        await expect(active.detect()).resolves.toMatchObject({
          kind: 'active',
          mechanism: 'seatbelt',
        });
        const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
        const check = await host.prepareCommand?.(
          executable,
          ['check', pasteboard],
          {},
          { timeoutMs: 6_000 },
        );
        if (check === undefined) throw new Error('Expected prepared pasteboard command.');
        await expect(check.dispatch(undefined, { kind: 'release' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'fixture',
        });
        await expect(check.dispatch(undefined, { kind: 'require' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'unavailable',
        });
        await expect(check.dispatch(undefined, { kind: 'release' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'fixture',
        });
      } finally {
        execFileSync(executable, ['release', pasteboard], control);
      }
    },
    35_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'filters disposable ambient data and keeps child caches in verified scratch',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const marker = 'RELAVIUM_CONFINEMENT_EVIDENCE_MARKER';
      vi.stubEnv(marker, 'disposable');
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const cache = join(root, 'direct-caches');
      await mkdir(cache);
      const payload = String.raw`
        process.stdout.write(
          [process.env[process.argv[1]] ?? 'absent', process.env.TMPDIR, process.env.XDG_CACHE_HOME,
           process.env.XDG_STATE_HOME].join('\n'),
        );
      `;
      expect(
        execFileSync(process.execPath, ['-e', payload, marker], {
          cwd: workspace,
          env: { HOME: home, PATH: '/usr/bin:/bin', [marker]: 'disposable' },
          encoding: 'utf8',
          timeout: 3000,
        }).split('\n')[0],
      ).toBe('disposable');
      const signal = AbortSignal.timeout(12_000);
      await expect(
        host.prepareCommand?.(
          process.execPath,
          ['-e', payload, marker],
          { HOME: cache },
          {},
          signal,
        ),
      ).rejects.toThrow('a declared environment variable is not permitted');
      const command = await host.prepareCommand?.(
        process.execPath,
        ['-e', payload, marker],
        { TMPDIR: cache, XDG_CACHE_HOME: cache, XDG_STATE_HOME: cache },
        { timeoutMs: 3000 },
        signal,
      );
      if (command === undefined) throw new Error('Expected a prepared environment fixture.');
      const direct = await command.dispatch(signal, { kind: 'release' });
      expect(direct).toMatchObject({
        exitCode: 0,
        stdout: ['absent', cache, cache, cache].join('\n'),
      });
      const confined = await command.dispatch(signal, { kind: 'require' });
      expect(confined).toMatchObject({ exitCode: 0, stderr: '' });
      const [seen, scratch, cacheHome, cacheState] = confined.stdout.split('\n');
      expect(seen).toBe('absent');
      if (scratch === undefined) throw new Error('Expected Seatbelt scratch.');
      expect(dirname(dirname(scratch))).toBe(root);
      expect([cacheHome, cacheState]).toEqual([scratch, scratch]);
    },
    15_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'checks real workspace identity and rename boundaries in a quoted Seatbelt fixture',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const physical = join(root, 'a "quoted" folder (naïve)\nsecond line');
      const alias = join(root, 'workspace-alias');
      await mkdir(physical);
      await symlink(physical, alias);
      const active = createSessionConfinement({ workspace: alias, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: alias, confinement: active });
      const instruction = join(physical, 'AGENTS.md');
      await writeFile(instruction, 'instruction fixture');
      const outside = join(root, 'outside-source.txt');
      const inside = join(physical, 'inside-source.txt');
      const resultInside = join(physical, 'inside-target.txt');
      const resultOutside = join(root, 'outside-target.txt');
      const pairs = [
        [outside, resultInside],
        [inside, resultOutside],
      ] as const;
      const signal = AbortSignal.timeout(12_000);
      for (const [source, target] of pairs) {
        await writeFile(source, 'rename fixture');
        const command = await host.prepareCommand?.(
          process.execPath,
          [
            '-e',
            `const fs = require('node:fs');
             const [source, target] = process.argv.slice(1);
             fs.writeFileSync('workspace-marker.txt', 'workspace fixture');
             try {
               fs.renameSync(source, target);
               process.stdout.write('renamed');
             } catch (error) {
               if (!['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw error;
               process.stdout.write('denied');
             }`,
            source,
            target,
          ],
          {},
          { timeoutMs: 3000 },
          signal,
        );
        if (command === undefined) throw new Error('Expected a prepared rename fixture.');
        expect(command.facts.cwd).toBe(physical);
        await expect(command.dispatch(signal, { kind: 'release' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'renamed',
        });
        await expect(readFile(target, 'utf8')).resolves.toBe('rename fixture');
        await expect(lstat(source)).rejects.toMatchObject({ code: 'ENOENT' });
        await rm(target);
        await writeFile(source, 'rename fixture');
        await rm(join(physical, 'workspace-marker.txt'));
        await expect(command.dispatch(signal, { kind: 'require' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'denied',
        });
        await expect(lstat(target)).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(readFile(source, 'utf8')).resolves.toBe('rename fixture');
        await expect(readFile(join(physical, 'workspace-marker.txt'), 'utf8')).resolves.toBe(
          'workspace fixture',
        );
      }
      await expect(readFile(instruction, 'utf8')).resolves.toBe('instruction fixture');
    },
    15_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'prevents a confined workload from signalling a disposable external process',
    async () => {
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const active = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      provider = active;
      await expect(active.detect()).resolves.toMatchObject({
        kind: 'active',
        mechanism: 'seatbelt',
      });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: active });
      const fixture = spawn(
        process.execPath,
        [
          '-e',
          String.raw`
            process.on('SIGWINCH', () => process.stdout.write('received\n'));
            process.stdin.on('end', () => process.exit(0));
            process.stdin.resume();
            process.stdout.write('ready\n');
            setTimeout(() => process.exit(0), 18_000);
          `,
        ],
        {
          cwd: root,
          env: { HOME: home, PATH: '/usr/bin:/bin' },
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      );
      const closed = new Promise<void>((done) => fixture.once('close', () => done()));
      const lifetime = new AbortController();
      fixture.once('exit', () => lifetime.abort());
      let output = '';
      let fault: Error | undefined;
      fixture.on('error', (error) => {
        fault = error;
      });
      fixture.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        output += chunk;
      });
      try {
        await vi.waitFor(
          () => {
            if (fault !== undefined) throw fault;
            expect(output).toBe('ready\n');
          },
          { timeout: 1500 },
        );
        const pid = fixture.pid;
        if (pid === undefined || lifetime.signal.aborted)
          throw new Error('Expected a running fixture process.');
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]);
        const command = await host.prepareCommand?.(
          process.execPath,
          [
            '-e',
            `try {
               process.kill(Number(process.argv[1]), 'SIGWINCH');
               process.stdout.write('sent');
             } catch (error) {
               if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
               process.stdout.write('denied');
             }`,
            String(pid),
          ],
          {},
          { timeoutMs: 3000 },
          signal,
        );
        if (command === undefined) throw new Error('Expected a prepared signal fixture.');
        await expect(command.dispatch(signal, { kind: 'release' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'sent',
        });
        await vi.waitFor(() => expect(output).toBe('ready\nreceived\n'), { timeout: 1200 });
        await expect(command.dispatch(signal, { kind: 'require' })).resolves.toMatchObject({
          exitCode: 0,
          stdout: 'denied',
        });
        await delay(100, undefined, { signal });
        expect(output).toBe('ready\nreceived\n');
      } finally {
        fixture.stdin.destroy();
        await closed;
      }
    },
    20_000,
  );

  it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_NESTED'] !== '1')(
    'reports nested Seatbelt promptly without starting a workload',
    async () => {
      const deadlineMs = 150;
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      const native = createNativeProcessController();
      const launched: string[] = [];
      let preflightRetired = false;
      provider = createSessionConfinement(
        {
          workspace,
          home,
          nativeProcesses: {
            ...native,
            reserve: async (kind) => {
              const owner = await native.reserve(kind);
              let preflight = false;
              return {
                ...owner,
                bindChild: (child) => {
                  owner.bindChild(child);
                  if (!(child instanceof ChildProcess)) return;
                  launched.push(child.spawnfile);
                  preflight =
                    child.spawnfile === '/usr/bin/sandbox-exec' &&
                    child.spawnargs.at(-1) === '/usr/bin/true';
                },
                groupIsAbsent: () => {
                  const absent = owner.groupIsAbsent?.() === true;
                  if (preflight) preflightRetired = absent;
                  return absent;
                },
              };
            },
          },
        },
        new Set(['seatbelt']),
      );
      const started = performance.now();
      const state = await provider.detect();
      const elapsed = performance.now() - started;
      const report = JSON.stringify({
        scenario: 'nested-sandbox',
        state,
        elapsedMs: elapsed,
        deadlineMs,
      });
      const output = process.env['RELAVIUM_CONFINEMENT_NESTED_REPORT'];
      if (output !== undefined) await writeFile(output, `${report}\n`, { flag: 'wx' });
      console.info(report);
      expect(state).toEqual({ kind: 'unavailable', reason: 'nested-sandbox' });
      expect(launched).toEqual(['/usr/bin/sw_vers', '/usr/bin/sandbox-exec']);
      expect(preflightRetired).toBe(true);
      expect(elapsed).toBeLessThanOrEqual(deadlineMs);
    },
  );

  it.skipIf(process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'verifies the real candidate or the expected unsupported runner state',
    async () => {
      const mechanism = process.platform === 'darwin' ? 'seatbelt' : 'bubblewrap';
      const nested = join(workspace, 'feature', 'AGENTS.md');
      const extra = join(workspace, 'guide.md');
      const protectedFiles = [nested, extra];
      if (mechanism === 'seatbelt')
        protectedFiles.push(
          join(workspace, 'feature', 'Agents.local.md'),
          join(workspace, 'feature', 'guide.md'),
        );
      await mkdir(join(workspace, 'feature'));
      await Promise.all(protectedFiles.map((path) => writeFile(path, 'fixture')));
      const qualified = new Set<typeof mechanism>([mechanism]);
      const linuxFs =
        mechanism === 'bubblewrap'
          ? createNodeFsCapability({
              workspaceDir: workspace,
              operatorHomeDir: home,
              tier: 'sandboxed',
              readOnly: false,
            })
          : undefined;
      provider = createSessionConfinement(
        {
          workspace,
          home,
          discoveredInstructionPaths: () => [nested],
          extraInstructionPaths: ['guide.md'],
          linuxFs: () => linuxFs,
        },
        qualified,
      );
      const expected = process.env['RELAVIUM_CONFINEMENT_EXPECTED'];
      if (
        expected === 'userns-denied' ||
        expected === 'overlay-unavailable' ||
        expected === 'linux-workspace-output' ||
        expected === 'workspace-write-unverified' ||
        expected === 'linux-publication-pending'
      ) {
        await expect(provider.detect()).resolves.toEqual({
          kind: 'unavailable',
          reason: expected,
        });
        return;
      }
      await expect(provider.detect()).resolves.toMatchObject({ kind: 'active', mechanism });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: provider });
      const prepared = await host.prepareCommand?.(
        process.execPath,
        [
          '-e',
          `const fs = require('node:fs');
           for (const path of process.argv.slice(1)) {
             try { fs.writeFileSync(path, 'changed'); process.exit(2); }
             catch (error) { if (!['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw error; }
           }
           fs.writeFileSync(require('node:path').join(require('node:os').tmpdir(), 'fixture'), 'scratch');
           process.stdout.write('fixture');`,
          ...protectedFiles,
        ],
        {},
        {},
      );
      if (prepared === undefined) throw new Error('Expected prepared command.');
      await expect(prepared.dispatch(undefined, { kind: 'require' })).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'fixture',
      });
      for (const path of protectedFiles)
        await expect(readFile(path, 'utf8')).resolves.toBe('fixture');

      if (mechanism === 'bubblewrap') {
        async function execute(script: string) {
          const command = await host.prepareCommand?.(process.execPath, ['-e', script], {}, {});
          if (command === undefined) throw new Error('Expected prepared command.');
          return command.dispatch(undefined, { kind: 'require' });
        }
        const shellAliases = await Promise.all(
          ['/bin/sh', '/usr/bin/sh'].map((path) => realpath(path).catch(() => undefined)),
        );
        if (shellAliases.every((path) => path === '/usr/bin/dash')) {
          const invoke = `const { spawnSync } = require('node:child_process');
            for (const shell of ['/bin/sh', 'sh']) {
              const result = spawnSync(shell, ['-c', 'printf fixture'], { encoding: 'utf8' });
              process.stdout.write(result.error?.code ?? result.stdout);
            }`;
          vi.stubEnv('PATH', '/usr/bin:/bin');
          try {
            await expect(execute(invoke)).resolves.toMatchObject({
              exitCode: 0,
              stdout: 'fixturefixture',
              stderr: '',
            });
            await expect(provider.commandAvailable?.('/bin/sh', workspace)).resolves.toBe(false);
            await expect(
              provider.wrap({ executable: '/usr/bin/true', args: [], cwd: workspace, env: {} }),
            ).rejects.toThrow('does not include the requested executable');
            expect(provider.peek()).toMatchObject({ kind: 'active' });
            const otherPath = join(root, 'other-path');
            await mkdir(join(otherPath, 'nested'), { recursive: true });
            await writeFile(join(otherPath, 'sh'), '#!/bin/sh\nprintf other\n', { mode: 0o700 });
            vi.stubEnv('PATH', `${otherPath}:/usr/bin:/bin`);
            await expect(execute(invoke)).resolves.toMatchObject({
              exitCode: 0,
              stdout: 'ENOENTENOENT',
              stderr: '',
            });
            const redirect = join(root, 'redirect');
            await symlink(join(otherPath, 'nested'), redirect);
            vi.stubEnv('PATH', `${redirect}/..:/usr/bin:/bin`);
            await expect(execute(invoke)).resolves.toMatchObject({
              exitCode: 0,
              stdout: 'ENOENTENOENT',
            });
          } finally {
            vi.unstubAllEnvs();
          }
        }
        const input = join(workspace, 'input.txt');
        await writeFile(input, 'initial');
        await expect(
          execute(`const fs = require('node:fs');
            fs.writeFileSync('input.txt', 'replacement');
            fs.writeFileSync('output.txt', 'created');`),
        ).resolves.toMatchObject({ exitCode: 0 });
        await expect(readFile(input, 'utf8')).resolves.toBe('replacement');
        await expect(readFile(join(workspace, 'output.txt'), 'utf8')).resolves.toBe('created');

        await expect(
          execute(`const fs = require('node:fs');
            fs.writeFileSync('feature/ordinary.txt', 'nested');`),
        ).resolves.toMatchObject({ exitCode: 0 });
        await expect(readFile(join(workspace, 'feature', 'ordinary.txt'), 'utf8')).resolves.toBe(
          'nested',
        );
        await expect(
          execute(`const fs = require('node:fs');
            fs.writeFileSync('input.txt', 'unpublished');
            fs.mkdirSync('new-directory');
            fs.writeFileSync('new-directory/ordinary.txt', 'unpublished');`),
        ).rejects.toThrow('workspace changes could not be confirmed');
        await expect(readFile(input, 'utf8')).resolves.toBe('replacement');
        await expect(
          readFile(join(workspace, 'new-directory', 'ordinary.txt')),
        ).rejects.toMatchObject({
          code: 'ENOENT',
        });
        expect(provider.peek()).toEqual({ kind: 'unavailable', reason: 'linux-workspace-output' });
        return;
      }

      execFileSync('git', ['init', '-q', '--template='], { cwd: workspace });
      const active = provider;
      const wrap = vi
        .fn<SessionConfinement['wrap']>(() => Promise.reject(new Error('Backend stopped.')))
        .mockImplementationOnce(active.wrap);
      let checkedBeforeLaunch = false;
      const git = createNodeGitReadCapability({
        workspaceDir: workspace,
        fsPolicy: createFsPathPolicy({ workspaceDir: workspace }),
        confinement: {
          ...active,
          wrap,
          peek: () => {
            if (wrap.mock.calls.length === 0) return active.peek();
            if (!checkedBeforeLaunch) {
              checkedBeforeLaunch = true;
              return active.peek();
            }
            return { kind: 'unavailable', reason: 'start-failed' };
          },
        },
      });
      await expect(git.inspect({ op: 'status' })).rejects.toMatchObject({
        reason: 'confinement_start_failed',
      });
      expect(wrap).toHaveBeenCalledTimes(2);

      provider.startFailed();
      const next = createSessionConfinement({ workspace, home }, qualified);
      try {
        await expect(provider.refresh?.()).resolves.toMatchObject({ reason: 'start-failed' });
        await expect(next.detect()).resolves.toMatchObject({ reason: 'start-failed' });
      } finally {
        await next.close();
      }
    },
  );
});
