import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';

import { createNodeProcessCapability } from '../process.js';
import { createSessionConfinement } from './provider.js';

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

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_TIMING'] !== '1')(
  'records interleaved warm Seatbelt dispatch overhead',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-overhead-')));
    const workspace = join(root, 'workspace');
    const home = join(root, 'home');
    const confinement = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
    const signal = AbortSignal.timeout(150_000);
    const rows = [];
    let initialDetectionMs: number | undefined;
    let complete = false;
    try {
      await Promise.all([mkdir(workspace), mkdir(home)]);
      const detectionStart = performance.now();
      const state = await confinement.detect();
      initialDetectionMs = performance.now() - detectionStart;
      expect(state).toMatchObject({ kind: 'active', mechanism: 'seatbelt' });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement });
      for (const target of targets) {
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
          const start = performance.now();
          const result = await command.dispatch(signal, { kind });
          const elapsed = performance.now() - start;
          expect(result, `${target.name}/${kind}`).toMatchObject({
            exitCode: 0,
            stderr: '',
          });
          if (target.name === 'stock-git') expect(result.stdout).toMatch(/^git version /u);
          else expect(result.stdout).toBe('');
          stdout ??= result.stdout;
          expect(result.stdout).toBe(stdout);
          return elapsed;
        };
        const firstDispatchMs = await sample('require');
        const differences = [];
        for (let index = 0; index < target.warmups + target.pairs; index += 1) {
          const directFirst = index % 2 === 0;
          const first = await sample(directFirst ? 'release' : 'require');
          const second = await sample(directFirst ? 'require' : 'release');
          if (index >= target.warmups)
            differences.push(directFirst ? second - first : first - second);
        }
        rows.push({
          target: target.name,
          warmups: target.warmups,
          firstDispatchMs,
          addedWarm: distribution(differences),
        });
      }
      complete = true;
    } finally {
      const report = {
        kind: 'warm-seatbelt-dispatch',
        interval: 'prepared dispatch through result',
        kernel: release(),
        arch: process.arch,
        node: process.version,
        initialDetectionMs,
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
          await rm(root, { recursive: true, force: true });
        }
      }
    }
  },
  165_000,
);
