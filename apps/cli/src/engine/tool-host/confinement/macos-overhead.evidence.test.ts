import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';

import { createNodeProcessCapability } from '../process.js';
import { createSessionConfinement } from './provider.js';

vi.mock('node:child_process', { spy: true });
const native = await vi.importActual<typeof import('node:child_process')>('node:child_process');

const targets = [
  { name: 'true', executable: '/usr/bin/true', args: [], warmups: 20, pairs: 200 },
  { name: 'node', executable: process.execPath, args: ['-e', '0'], warmups: 20, pairs: 200 },
  { name: 'stock-git', executable: '/usr/bin/git', args: ['--version'], warmups: 10, pairs: 40 },
] as const;

function distribution(values: readonly number[]) {
  const sorted = values.toSorted((left, right) => left - right);
  const percentile = (rank: number) => sorted[Math.ceil(sorted.length * rank) - 1];
  return {
    samples: sorted.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    maxMs: percentile(1),
  };
}

const timingMode = process.env['RELAVIUM_CONFINEMENT_TIMING'];
const fresh = timingMode === 'fresh';

it.skipIf(process.platform !== 'darwin' || (timingMode !== '1' && !fresh))(
  'records Seatbelt child and dispatch overhead',
  async () => {
    const build = execFileSync('/usr/bin/sw_vers', ['-buildVersion'], {
      encoding: 'utf8',
      timeout: 5_000,
    }).trim();
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-overhead-')));
    const workspace = join(root, 'workspace');
    const home = join(root, 'home');
    const confinement = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
    const signal = AbortSignal.timeout(150_000);
    const rows = [];
    let initialDetectionMs: number | undefined;
    let firstConfinedSpawnMs: number | undefined;
    let complete = false;
    try {
      await Promise.all([mkdir(workspace), mkdir(home)]);
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      vi.stubEnv('TMPDIR', root);
      if (fresh) {
        await delay(5_000, undefined, { signal });
        let sawSeatbelt = false;
        vi.mocked(spawn).mockImplementation((executable, args, options) => {
          if (executable !== '/usr/bin/sandbox-exec' || sawSeatbelt)
            return native.spawn(executable, args, options);
          sawSeatbelt = true;
          const started = process.hrtime.bigint();
          const child = native.spawn(executable, args, options);
          child.once('close', () => {
            firstConfinedSpawnMs = Number(process.hrtime.bigint() - started) / 1e6;
          });
          return child;
        });
      }
      const detectionStart = performance.now();
      const state = await confinement.detect();
      initialDetectionMs = performance.now() - detectionStart;
      expect(state).toMatchObject({ kind: 'active', mechanism: 'seatbelt' });
      if (fresh && firstConfinedSpawnMs === undefined)
        throw new Error('The first confined detection child did not close.');
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement });
      for (const target of targets) {
        const expectedExecutable = await realpath(target.executable);
        let stdout: string | undefined;
        const sample = async (kind: 'release' | 'require') => {
          signal.throwIfAborted();
          const command = await host.prepareCommand?.(
            target.executable,
            [...target.args],
            {},
            { timeoutMs: 5_000 },
            signal,
          );
          if (command === undefined) throw new Error('Expected a prepared timing command.');
          const observedSpawn = vi.mocked(spawn);
          let childCount = 0;
          let childMs: number | undefined;
          let launch: { executable: string; args: readonly string[] } | undefined;
          observedSpawn.mockClear();
          observedSpawn.mockImplementation((executable, args, options) => {
            // The process host sets both options for workload launches. Provider probes
            // (including developer tool selection for Git) remain in dispatch timing.
            if (options?.shell !== false || options.windowsHide !== true)
              return native.spawn(executable, args, options);
            childCount += 1;
            launch = { executable, args: args ?? [] };
            const started = process.hrtime.bigint();
            const child = native.spawn(executable, args, options);
            child.once('close', () => {
              childMs = Number(process.hrtime.bigint() - started) / 1e6;
            });
            return child;
          });
          const start = performance.now();
          const result = await command.dispatch(signal, { kind });
          const dispatchMs = performance.now() - start;
          expect(childCount, `${target.name}/${kind} workload children`).toBe(1);
          if (childMs === undefined || launch === undefined)
            throw new Error('The measured child did not close.');
          if (kind === 'release') {
            expect(launch).toEqual({ executable: expectedExecutable, args: target.args });
          } else {
            expect(launch.executable).toBe('/usr/bin/sandbox-exec');
            const [marker, payload, ...payloadArgs] = launch.args.slice(-target.args.length - 2);
            expect(marker).toBe('relavium');
            expect(payloadArgs).toEqual(target.args);
            if (target.name === 'stock-git') {
              // The production Git path stages a checked image of the selected Xcode Git.
              expect(payload?.startsWith(`${root}/`)).toBe(true);
              expect(basename(payload ?? '')).toBe('git');
            } else expect(payload).toBe(expectedExecutable);
          }
          expect(result, `${target.name}/${kind}`).toMatchObject({
            exitCode: 0,
            stderr: '',
          });
          if (target.name === 'stock-git') expect(result.stdout).toMatch(/^git version /u);
          else expect(result.stdout).toBe('');
          stdout ??= result.stdout;
          expect(result.stdout).toBe(stdout);
          return { dispatchMs, childMs };
        };
        const firstConfined = await sample('require');
        if (fresh) {
          rows.push({
            target: target.name,
            firstDispatchMs: firstConfined.dispatchMs,
            firstChildMs: firstConfined.childMs,
          });
          break;
        }
        const dispatchDifferences = [];
        const childDifferences = [];
        for (let index = 0; index < target.warmups + target.pairs; index += 1) {
          const directFirst = index % 2 === 0;
          const first = await sample(directFirst ? 'release' : 'require');
          const second = await sample(directFirst ? 'require' : 'release');
          if (index >= target.warmups) {
            const direct = directFirst ? first : second;
            const confined = directFirst ? second : first;
            dispatchDifferences.push(confined.dispatchMs - direct.dispatchMs);
            childDifferences.push(confined.childMs - direct.childMs);
          }
        }
        rows.push({
          target: target.name,
          ...(target.name === 'stock-git'
            ? { comparison: 'stock launcher vs checked Xcode image', version: stdout }
            : {}),
          warmups: target.warmups,
          firstDispatchMs: firstConfined.dispatchMs,
          firstChildMs: firstConfined.childMs,
          addedWarm: distribution(dispatchDifferences),
          addedWarmChild: distribution(childDifferences),
        });
      }
      complete = true;
    } finally {
      vi.mocked(spawn).mockReset();
      const report = {
        kind: fresh ? 'fresh-seatbelt' : 'warm-seatbelt-dispatch',
        interval: 'prepared dispatch through result',
        childInterval: 'native spawn call through child and stdio close',
        build,
        kernel: release(),
        arch: process.arch,
        node: process.version,
        initialDetectionMs,
        firstConfinedSpawnMs,
        complete,
        rows,
      };
      console.info(JSON.stringify(report));
      const path = process.env['RELAVIUM_CONFINEMENT_TIMING_REPORT'];
      try {
        if (path !== undefined)
          await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
      } finally {
        try {
          await confinement.close();
        } finally {
          vi.unstubAllEnvs();
          await rm(root, { recursive: true, force: true });
        }
      }
    }
  },
  165_000,
);
