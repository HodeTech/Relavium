import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeEgressDeps } from '@relavium/db';
import { preparePermissionState } from '../fs-native-metadata.js';
import { createCurrentProjectConfinement, withRuntimeBarrier } from './macos-current-project.js';
import { localNodePath, NodeSetupError } from './node-local.js';
import { createNodeSetup, nodeSetupFailure } from './node-setup.js';
import type { NodeCheck, NodeRuntimeProbe } from './state.js';

const version = '22.23.1';
const signal = new AbortController().signal;
describe.skipIf(process.platform === 'win32')('local Node choice and project revision', () => {
  let tmp: string;
  let root: string;
  let home: string;
  let candidate: string;
  let project: ReturnType<typeof createCurrentProjectConfinement>;
  let probe: NodeRuntimeProbe;
  let setup: ReturnType<typeof createNodeSetup>;
  beforeEach(async () => {
    await preparePermissionState();
    tmp = await realpath(await mkdtemp(join(tmpdir(), 'relavium-choice-')));
    home = join(tmp, 'user');
    root = join(tmp, 'project');
    candidate = join(home, '.nvm', 'versions', 'node', 'v' + version, 'bin', 'node');
    await mkdir(dirname(candidate), { recursive: true, mode: 0o700 });
    await mkdir(join(root, '.git'), { recursive: true, mode: 0o700 });
    await writeFile(candidate, 'fixture', { mode: 0o700 });
    project = createCurrentProjectConfinement(home, root);
    probe = {
      profile: () => ({ home, versions: [version] }),
      check: vi.fn(
        (path: string): Promise<NodeCheck> =>
          Promise.resolve(
            path.startsWith(home + '/') ? { kind: 'verified', version } : { kind: 'signature' },
          ),
      ),
    };
    setup = createNodeSetup({
      nodeSetup: probe,
      currentProject: project,
      peek: () => undefined,
      detect: () => Promise.resolve({ kind: 'off' }),
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(tmp, { recursive: true, force: true });
  });
  it('checks the finite list, deduplicates saved and discovered paths, and does not change access', async () => {
    const network = vi.spyOn(nodeEgressDeps, 'openConnection');
    const initial = project.status();
    const scan = await setup.scan(signal);
    expect(scan.choices).toEqual([
      expect.objectContaining({ path: candidate, source: 'nvm', current: false }),
    ]);
    expect(scan.download).toBeUndefined();
    expect(project.status()).toEqual(initial);
    const selected = scan.choices[0];
    if (!selected) throw new Error('Missing choice');
    await expect(setup.save({ ...selected }, signal)).rejects.toMatchObject({ reason: 'stale' });
    await expect(setup.save(selected, signal)).resolves.toBe('saved');
    const after = project.status();
    if (after.kind !== 'off') throw new Error('Saved selection must preserve off.');
    expect(after.runtime).toBe(candidate);
    const next = await setup.scan(signal);
    expect(next.choices).toHaveLength(1);
    const current = next.choices[0];
    if (!current) throw new Error('Missing current choice');
    expect(current.current).toBe(true);
    expect(await setup.save(current, signal)).toBe('unchanged');
    await project.save(after, false, candidate, () => {});
    expect(project.status()).toEqual(after);
    expect(network).not.toHaveBeenCalled();
  });
  it('does not preserve an answer across scans, a replacement or a change of project access', async () => {
    await setup.scan(signal);
    const first = await setup.check(candidate, signal);
    await setup.scan(signal);
    await expect(setup.save(first, signal)).rejects.toMatchObject({ reason: 'stale' });
    const next = await setup.check(candidate, signal);
    await rename(candidate, candidate + '.previous');
    await writeFile(candidate, 'new', { mode: 0o700 });
    await expect(setup.save(next, signal)).rejects.toMatchObject({ reason: 'stale' });
    const check = await setup.check(candidate, signal);
    const seen = project.status();
    if (seen.kind !== 'off') throw new Error('Unexpected access');
    await project.save(seen, true, undefined, () => {});
    await expect(setup.save(check, signal)).rejects.toMatchObject({ reason: 'stale' });
    expect(project.status()).toMatchObject({ kind: 'granted' });
    expect(project.status()).not.toHaveProperty('runtime');
    const granted = await setup.scan(signal);
    expect(granted.granted).toBe(true);
    await setup.save(await setup.check(candidate, signal), signal);
    expect(project.status()).toMatchObject({ kind: 'granted', runtime: candidate });
    expect(() => withRuntimeBarrier(home, (checkUnused) => checkUnused(candidate))).toThrow();
  });
  it('keeps ambiguous checks incomplete and accepts no stale or cancelled input', async () => {
    vi.spyOn(probe, 'check').mockResolvedValue({ kind: 'unknown' });
    const scan = await setup.scan(signal);
    expect(scan.incomplete).toBe(true);
    expect(scan.incompleteSource).toBeTruthy();
    expect(scan.download).toBeUndefined();
    await expect(setup.check(candidate, signal)).rejects.toMatchObject({ reason: 'unknown' });
    await expect(setup.scan(AbortSignal.abort())).rejects.toThrow();
    await expect(setup.check(candidate, signal)).rejects.toMatchObject({ reason: 'stale' });
    expect(nodeSetupFailure(new Error(candidate))).not.toContain(home);
    expect(nodeSetupFailure(new NodeSetupError('space'))).toContain('space');
  });
  it('offers a unique local completion and never follows links into a checkout or private directory', async () => {
    await setup.scan(signal);
    await expect(setup.complete(candidate.slice(0, -2), signal)).resolves.toBe(candidate);
    await mkdir(join(dirname(candidate), 'node-old'));
    expect(await setup.complete(candidate.slice(0, -2), signal)).toBeUndefined();
    const alias = join(home, 'alias');
    await symlink(root, alias);
    await writeFile(join(root, 'node'), 'project', { mode: 0o700 });
    for (const path of [
      join(root, 'node'),
      join(alias, 'node'),
      join(home, '.relavium/node'),
      join(home, 'Library/Messages/node'),
      join(home, '.ssh/node'),
      '/Volumes/other/node',
      './node',
      home + '/../node',
    ]) {
      await expect(localNodePath(home, root, path)).rejects.toMatchObject({ reason: 'file' });
    }
    await expect(setup.complete(alias + '/', signal)).rejects.toMatchObject({ reason: 'file' });
    await chmod(candidate, 0o600);
    await expect(setup.check(candidate, signal)).rejects.toMatchObject({ reason: 'file' });
    await chmod(candidate, 0o700);
    await link(candidate, candidate + '.other');
    await expect(setup.check(candidate, signal)).rejects.toMatchObject({ reason: 'file' });
  });
  it('refuses to clear unknown project references and keeps reset idempotent', async () => {
    const initial = project.status();
    if (initial.kind !== 'off') throw new Error('Unexpected access');
    await project.save(initial, true, undefined, () => {});
    const current = project.status();
    if (current.kind !== 'granted') throw new Error('Missing grant');
    await project.save(current, true, undefined, () => {});
    expect(project.status()).toEqual(current);
    withRuntimeBarrier(home, (checkUnused) => checkUnused(candidate));
    await writeFile(
      join(home, '.relavium', 'confinement-grants', 'f'.repeat(64) + '.json'),
      'invalid',
      { mode: 0o600 },
    );
    expect(() => withRuntimeBarrier(home, (checkUnused) => checkUnused(candidate))).toThrow();
  });
});
