import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ToolApprovalDecision } from '@relavium/core';

import { createNativeProcessController } from '../../../process/native-process-owner.js';
import { createNodeFsCapability } from '../fs.js';
import { createFsPathPolicy } from '../fs-policy.js';
import { createNodeGitReadCapability } from '../git-read.js';
import { preparePermissionState } from '../fs-native-metadata.js';
import { createNodeProcessCapability } from '../process.js';
import { createCurrentProjectConfinement } from './macos-current-project.js';
import { createSessionConfinement } from './provider.js';

type CommandDisposition = NonNullable<
  Extract<ToolApprovalDecision, { outcome: 'approve' }>['commandDisposition']
>;
const candidate =
  process.platform === 'darwin' && process.env['RELAVIUM_CURRENT_PROJECT_EVIDENCE'] === '1';
const proof = process.env['RELAVIUM_CURRENT_PROJECT_NODE'];
const actualProject = process.env['RELAVIUM_CURRENT_PROJECT_ROOT'];

describe.skipIf(!candidate)('current-project confinement', () => {
  it('keeps an unsigned selected runtime unavailable at readiness', async () => {
    const temporary = await realpath(await mkdtemp(join(tmpdir(), 'relavium-node-readiness-')));
    const home = join(temporary, 'home');
    const root = join(temporary, 'work');
    const runtime = join(temporary, 'node');
    const confinement = createSessionConfinement({
      currentProject: true,
      home,
      workspace: root,
      nodeTestOptIn: true,
    });
    try {
      await mkdir(home, { mode: 0o700 });
      await mkdir(join(root, '.git'), { recursive: true, mode: 0o700 });
      await writeFile(runtime, 'unsigned runtime fixture', { mode: 0o700 });
      await preparePermissionState();
      const store = createCurrentProjectConfinement(home, root);
      const observed = store.status();
      if (observed.kind !== 'off') throw new Error('Expected an ungranted project.');
      await store.save(observed, true, store.resolveRuntime(runtime), () => undefined);
      await expect(confinement.detect()).resolves.toMatchObject({
        kind: 'unavailable',
        reason: 'node-launch-unverified',
        currentProjectRequired: true,
      });
    } finally {
      await confinement.close();
      await rm(temporary, { recursive: true, force: true });
    }
  });

  it('reads ordinary working-tree edits, publishes checked files and observes grant withdrawal', async () => {
    const temporary = await realpath(await mkdtemp(join(tmpdir(), 'relavium-current-project-')));
    const home = join(temporary, 'home');
    const root = join(temporary, 'work');
    const originalRoot = join(temporary, 'work-original');
    const observation = { sessionId: 'fixture', root, granted: false };
    await mkdir(home, { mode: 0o700 });
    await mkdir(root, { mode: 0o700 });
    const nativeProcesses = createNativeProcessController();
    const capability = createNodeFsCapability({
      workspaceDir: root,
      operatorHomeDir: home,
      tier: 'sandboxed',
      readOnly: false,
    });
    const confinement = createSessionConfinement({
      currentProject: true,
      currentProjectObservation: observation,
      home,
      workspace: root,
      managedFs: () => capability,
      nativeProcesses,
      nodeTestOptIn: true,
    });
    const store = createCurrentProjectConfinement(home, root);
    const withdraw = createCurrentProjectConfinement(home, root);
    const processHost = createNodeProcessCapability({
      workspaceDir: root,
      confinement,
      nativeProcesses,
    });
    let closed = false;
    try {
      execFileSync('/usr/bin/git', ['init', '-q', root]);
      await writeFile(join(root, 'fixture-input.txt'), 'staged value');
      execFileSync('/usr/bin/git', ['-C', root, 'add', 'fixture-input.txt']);
      await writeFile(join(root, 'fixture-input.txt'), 'edited value');
      await writeFile(join(root, '.env'), 'fixture secret');
      await mkdir(join(root, 'Nested', '.MOZILLA'), { recursive: true });
      await writeFile(join(root, 'Nested', '.MOZILLA', 'private.txt'), 'credential fixture');
      await writeFile(
        join(root, 'fixture.test.mjs'),
        `
        import { equal } from 'node:assert/strict';
        import { existsSync, readFileSync, writeFileSync } from 'node:fs';
        equal(readFileSync('fixture-input.txt', 'utf8'), 'edited value');
        equal(existsSync('.env'), false);
        equal(existsSync('Nested/.MOZILLA/private.txt'), false);
        writeFileSync('fixture-result.txt', 'confirmed');
        writeFileSync('second-result.txt', 'second');
      `,
      );
      await preparePermissionState();
      const initial = store.status();
      expect(initial).toMatchObject({ kind: 'off' });
      if (initial.kind === 'unavailable') throw new Error('The fixture grant is unavailable.');
      await rename(root, originalRoot);
      await mkdir(root, { mode: 0o700 });
      execFileSync('/usr/bin/git', ['init', '-q', root]);
      await expect(store.save(initial, true, undefined, () => undefined)).rejects.toThrow(
        'project changed',
      );
      await rm(root, { recursive: true });
      await rename(originalRoot, root);
      await store.save(
        initial,
        true,
        proof === undefined ? undefined : store.resolveRuntime(proof),
        () => undefined,
      );
      const readinessStarted = performance.now();
      const active = await confinement.detect();
      const readinessMs = performance.now() - readinessStarted;
      expect(active).toMatchObject({ kind: 'active', currentProject: true });
      if (active.kind !== 'active')
        throw new Error('The current-project candidate is unavailable.');
      const gitConfinement = confinement.gitRead;
      if (gitConfinement === undefined) throw new Error('Typed Git confinement is unavailable.');
      const wrapRead = vi.fn(gitConfinement.wrap);
      const git = createNodeGitReadCapability({
        workspaceDir: root,
        fsPolicy: createFsPathPolicy({ workspaceDir: root }),
        nativeProcesses,
        confinement: { ...confinement, gitRead: { ...gitConfinement, wrap: wrapRead } },
      });
      expect(await git.availability?.()).toBe('ready');
      const status = await git.inspect({ op: 'status' });
      expect(status).toMatchObject({ exitCode: 0, stderr: '' });
      expect(status.stdout).toContain('fixture-input.txt');
      expect(status.stdout).not.toContain('.env');
      expect(wrapRead.mock.calls.some(([command]) => command.args.includes('status'))).toBe(true);
      const flag =
        proof?.includes('v24.') === true
          ? '--test-isolation=none'
          : '--experimental-test-isolation=none';
      const dispatch = async (
        recordManagedProgress?: Extract<
          CommandDisposition,
          { kind: 'require' }
        >['recordManagedProgress'],
      ) => {
        const command = await processHost.prepareCommand?.(
          'node',
          ['--test', flag, 'fixture.test.mjs'],
          {},
          {},
        );
        if (command === undefined) throw new Error('The fixture command was not prepared.');
        const started = performance.now();
        const result = await command.dispatch(AbortSignal.timeout(45_000), {
          kind: 'require',
          ...(recordManagedProgress === undefined ? {} : { recordManagedProgress }),
        });
        return { result, elapsed: performance.now() - started };
      };
      const cold = await dispatch();
      const warm = await dispatch();
      expect(cold.result.exitCode).toBe(0);
      expect(cold.result.stdout).toContain('Result from a private snapshot');
      expect(warm.result.exitCode).toBe(0);
      expect(await readFile(join(root, 'fixture-result.txt'), 'utf8')).toBe('confirmed');
      console.log(JSON.stringify({ readinessMs, coldMs: cold.elapsed, warmMs: warm.elapsed }));
      let replaced = false;
      await expect(
        dispatch(async () => {
          if (replaced) return;
          replaced = true;
          await rename(root, originalRoot);
          await mkdir(root, { mode: 0o700 });
        }),
      ).rejects.toMatchObject({ code: 'unverified', managedProgress: { cleanup: 'released' } });
      await rm(root, { recursive: true });
      await rename(originalRoot, root);
      let changed = false;
      await expect(
        dispatch(async () => {
          if (changed) return;
          changed = true;
          await writeFile(join(root, 'fixture-input.txt'), 'new source version');
        }),
      ).rejects.toMatchObject({
        code: 'unverified',
        managedProgress: { publication: 'refused', confirmedWrites: 0 },
      });
      await writeFile(join(root, 'fixture-input.txt'), 'edited value');
      await unlink(join(root, 'fixture-result.txt'));
      await unlink(join(root, 'second-result.txt'));
      let withdrawn = false;
      await expect(
        dispatch(async (progress) => {
          if (withdrawn || progress.confirmedWrites !== 1 || progress.pendingWrite) return;
          const granted = withdraw.status();
          if (granted.kind !== 'granted') throw new Error('The fixture grant is missing.');
          withdrawn = true;
          await withdraw.save(granted, false, granted.runtime, () => undefined);
        }),
      ).rejects.toMatchObject({
        code: 'unverified',
        managedProgress: { publication: 'refused', confirmedWrites: 1, pendingWrite: false },
      });
      expect(withdrawn).toBe(true);
      expect(await readFile(join(root, 'fixture-result.txt'), 'utf8')).toBe('confirmed');
      await expect(readFile(join(root, 'second-result.txt'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(createCurrentProjectConfinement(home, root, observation).requiresConfinement()).toBe(
        true,
      );
      expect(createCurrentProjectConfinement(home, root).requiresConfinement()).toBe(false);
      expect(confinement.peek()).toMatchObject({
        kind: 'unavailable',
        reason: 'current-project-grant-changed',
      });
      await expect(dispatch()).rejects.toThrow();
      await confinement.close();
      closed = true;
      const runtimeDirectory = join(temporary, 'removed-runtime');
      await mkdir(runtimeDirectory);
      const removable = join(runtimeDirectory, 'node');
      await writeFile(removable, 'fixture for path validation only');
      const beforeRemoval = store.status();
      if (beforeRemoval.kind === 'unavailable')
        throw new Error('The fixture settings were not readable.');
      await store.save(beforeRemoval, true, removable, () => undefined);
      const reviewedWithdrawal = store.status();
      if (reviewedWithdrawal.kind !== 'granted') throw new Error('The fixture grant is missing.');
      await unlink(removable);
      await store.save(reviewedWithdrawal, false, removable, () => undefined);
      expect(store.status().kind).toBe('off');
      await rename(root, originalRoot);
      await mkdir(root, { mode: 0o700 });
      execFileSync('/usr/bin/git', ['init', '-q', root]);
      const replacement = store.status();
      expect(replacement).toMatchObject({ kind: 'off', replaced: true });
      if (replacement.kind !== 'off')
        throw new Error('The replacement fixture was not reviewable.');
      await store.save(replacement, true, undefined, () => undefined);
      expect(store.status().kind).toBe('granted');
    } finally {
      if (!closed) await confinement.close();
      await rm(temporary, { recursive: true, force: true });
    }
  }, 120_000);

  it.skipIf(actualProject === undefined)(
    'runs the opt-in profile on the normal checkout without a candidate override',
    async () => {
      if (actualProject === undefined) throw new Error('The target checkout is missing.');
      const root = await realpath(actualProject);
      const home = await realpath(
        await mkdtemp(join(tmpdir(), 'relavium-current-project-evidence-')),
      );
      const nativeProcesses = createNativeProcessController();
      const store = createCurrentProjectConfinement(home, root);
      const confinement = createSessionConfinement({
        currentProject: true,
        nodeTestOptIn: true,
        workspace: root,
        home,
        nativeProcesses,
        managedFs: () =>
          createNodeFsCapability({
            workspaceDir: root,
            operatorHomeDir: home,
            tier: 'sandboxed',
            readOnly: false,
          }),
      });
      try {
        await preparePermissionState();
        const status = store.status();
        if (status.kind === 'unavailable') throw new Error('The project could not be inspected.');
        const runtime = proof === undefined ? undefined : store.resolveRuntime(proof);
        if (runtime !== undefined) await store.save(status, false, runtime, () => undefined);
        expect(await confinement.detect()).toMatchObject({
          kind: 'unavailable',
          reason: 'current-project-grant-required',
        });
        const reviewed = store.status();
        if (reviewed.kind !== 'off') throw new Error('The fixture project needs a grant review.');
        await store.save(reviewed, true, runtime, () => undefined);
        const disabled = createSessionConfinement({
          currentProject: true,
          workspace: root,
          home,
          nativeProcesses,
        });
        try {
          expect(await disabled.detect()).toMatchObject({
            kind: 'unavailable',
            reason: 'node-test-opt-in',
          });
        } finally {
          await disabled.close();
        }
        const statusStarted = performance.now();
        expect(await confinement.detect()).toMatchObject({ kind: 'active', currentProject: true });
        const readinessMs = performance.now() - statusStarted;
        const preparationMs: number[] = [];
        const commandMs: number[] = [];
        const processHost = createNodeProcessCapability({
          workspaceDir: root,
          nativeProcesses,
          confinement: {
            ...confinement,
            async wrap(...args) {
              const started = performance.now();
              const launch = await confinement.wrap(...args);
              return {
                ...launch,
                async verifyInputsBeforeSpawn(...inputs) {
                  await launch.verifyInputsBeforeSpawn?.(...inputs);
                  preparationMs.push(performance.now() - started);
                },
              };
            },
          },
        });
        for (let run = 0; run < 4; run += 1) {
          const command = await processHost.prepareCommand?.(
            'node',
            [
              '--test',
              '--experimental-test-isolation=none',
              'tools/usage-coverage-controls/outcome.test.mjs',
            ],
            {},
            {},
          );
          if (command === undefined) throw new Error('The example command could not be prepared.');
          const start = performance.now();
          const result = await command.dispatch(AbortSignal.timeout(45_000), { kind: 'require' });
          commandMs.push(performance.now() - start);
          expect(result.exitCode).toBe(0);
          expect(result.stdout).toContain('Result from a private snapshot');
        }
        console.log(JSON.stringify({ readinessMs, preparationMs, commandMs }));
      } finally {
        await confinement.close();
        await rm(home, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
