import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createNodeProcessCapability } from '../process.js';
import { createSessionConfinement, type SessionConfinement } from './provider.js';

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
    await rm(root, { recursive: true, force: true });
  }
});

describe('session confinement admission', () => {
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
    expect(startFailed).toHaveBeenCalledTimes(1);
    await expect(prepared.dispatch(undefined, { kind: 'release' })).resolves.toMatchObject({
      exitCode: 0,
    });
    await expect(readFile(marker, 'utf8')).resolves.toBe('fixture');
  });

  it.skipIf(process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
    'verifies the real candidate or the expected unsupported runner state',
    async () => {
      const mechanism = process.platform === 'darwin' ? 'seatbelt' : 'bubblewrap';
      const nested = join(workspace, 'feature', 'AGENTS.md');
      const extra = join(workspace, 'guide.md');
      await mkdir(join(workspace, 'feature'));
      await Promise.all([writeFile(nested, 'fixture'), writeFile(extra, 'fixture')]);
      const qualified = new Set<typeof mechanism>([mechanism]);
      provider = createSessionConfinement(
        {
          workspace,
          home,
          discoveredInstructionPaths: () => [nested],
          extraInstructionPaths: ['guide.md'],
        },
        qualified,
      );
      if (process.env['RELAVIUM_CONFINEMENT_EXPECTED'] === 'userns-denied') {
        await expect(provider.detect()).resolves.toEqual({
          kind: 'unavailable',
          reason: 'userns-denied',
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
          nested,
          extra,
        ],
        {},
        {},
      );
      if (prepared === undefined) throw new Error('Expected prepared command.');
      await expect(prepared.dispatch(undefined, { kind: 'require' })).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'fixture',
      });
      await expect(readFile(nested, 'utf8')).resolves.toBe('fixture');
      await expect(readFile(extra, 'utf8')).resolves.toBe('fixture');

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
