import { createHash } from 'node:crypto';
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
import * as install from './node-install.js';
import { nodeInstallRoot } from './node-artifact.js';
import * as distribution from './node-distribution.js';
import * as paths from './node-local.js';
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
    vi.spyOn(distribution, 'hostNodeRelease').mockReturnValue(
      distribution.nodeDistribution('darwin', 'arm64'),
    );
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
  it('resumes interrupted discovery with fresh choices and no repeated completed checks', async () => {
    const next = join(home, '.volta', 'tools', 'image', 'node', version, 'bin', 'node');
    await mkdir(dirname(next), { recursive: true, mode: 0o700 });
    await writeFile(next, 'fixture', { mode: 0o700 });
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    const checked: string[] = [];
    let finish: (() => void) | undefined;
    vi.mocked(probe.check).mockImplementation(async (path) => {
      if (!path.startsWith(home + '/')) return { kind: 'signature' };
      checked.push(path);
      if (path === next && !deadline.signal.aborted) {
        deadline.abort();
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return { kind: 'verified', version };
    });
    const partial = await setup.scan(signal);
    expect(partial).toMatchObject({ incomplete: true, more: true, incompleteSource: 'Volta' });
    expect(partial.download).toBeUndefined();
    const original = partial.choices[0];
    if (!original) throw new Error('Expected the first verified choice');
    finish?.();
    const complete = await setup.scan(signal);
    expect(complete.incomplete).toBe(false);
    expect(complete.choices.map((choice) => choice.path)).toEqual([candidate, next]);
    expect(checked).toEqual([candidate, next, next]);
    await expect(setup.save(original, signal)).rejects.toMatchObject({ reason: 'stale' });
  });

  it('requires selection when the launching executable was replaced by a different approved version', async () => {
    vi.spyOn(paths, 'localNodePath').mockImplementation((_home, _root, path) =>
      path === process.execPath
        ? Promise.resolve(path)
        : Promise.reject(new NodeSetupError('file')),
    );
    const changed = version === String(process.versions.node) ? '22.24.0' : version;
    vi.spyOn(probe, 'profile').mockReturnValue({ home, versions: [version, '22.24.0'] });
    vi.mocked(probe.check).mockResolvedValue({ kind: 'verified', version: changed });
    const result = await setup.scan(signal);
    expect(result.choices).toEqual([
      expect.objectContaining({ path: process.execPath, current: false, version: changed }),
    ]);
  });

  it.each(['arm64', 'x64'])(
    'keeps a saved private target of the other CPU out of %s choices and removal',
    async (cpu) => {
      vi.mocked(distribution.hostNodeRelease).mockReturnValue(
        distribution.nodeDistribution('darwin', cpu),
      );
      const other = join(nodeInstallRoot(home), '22.24.0', cpu === 'x64' ? 'arm64' : 'x64');
      await mkdir(other, { recursive: true, mode: 0o700 });
      const target = join(other, 'node');
      await writeFile(target, 'fixture', { mode: 0o500 });
      const before = project.status();
      if (before.kind !== 'off') throw new Error('Missing project');
      await project.save(before, true, target, () => {});
      const scan = await setup.scan(signal);
      expect(scan.issue).toEqual({ kind: 'architecture' });
      expect(scan.choices.map((item) => item.path)).not.toContain(target);
      expect(scan.removable).toBeUndefined();
      expect(scan.incomplete).toBe(false);
      await expect(setup.check(target, signal)).rejects.toMatchObject({ reason: 'architecture' });
      expect(vi.mocked(probe.check).mock.calls.some(([file]) => file === target)).toBe(false);
    },
  );

  function setupWithoutLocalNode() {
    vi.spyOn(install, 'directoryTransition').mockResolvedValue(() => true);
    vi.spyOn(probe, 'profile').mockReturnValue({ home, versions: ['22.24.0'] });
    vi.mocked(probe.check).mockResolvedValue({ kind: 'architecture' });
    const prepareDownload = vi
      .fn<NonNullable<NodeRuntimeProbe['prepareDownload']>>()
      .mockResolvedValue(undefined);
    setup = createNodeSetup({
      nodeSetup: { ...probe, prepareDownload },
      currentProject: project,
      peek: () => undefined,
      detect: () => Promise.resolve({ kind: 'off' }),
    });
    return prepareDownload;
  }

  it('resumes a Git check interrupted by the shared scan budget without repeating the local scan', async () => {
    const prepareDownload = setupWithoutLocalNode();
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    prepareDownload.mockImplementationOnce(() => {
      deadline.abort();
      return Promise.resolve(undefined);
    });
    const partial = await setup.scan(signal);
    expect(partial).toMatchObject({
      incomplete: true,
      more: true,
      incompleteSource: 'Git isolation',
    });
    expect(partial.download).toBeUndefined();
    expect(partial.gitIssue).toBeUndefined();
    vi.mocked(probe.check).mockClear();
    prepareDownload.mockResolvedValue(() => true);
    const resumed = await setup.scan(signal);
    expect(resumed.incomplete).toBe(false);
    expect(resumed.download).toBeDefined();
    expect(probe.check).not.toHaveBeenCalled();
  });

  it('explains a missing Git installation and checks again after review before connecting', async () => {
    const network = vi.spyOn(nodeEgressDeps, 'openConnection');
    const prepareDownload = setupWithoutLocalNode();
    prepareDownload.mockResolvedValueOnce('git-missing');
    const blocked = await setup.scan(signal);
    expect(blocked.gitIssue).toContain('Install Git');
    expect(blocked.download).toBeUndefined();
    prepareDownload.mockResolvedValueOnce(() => true);
    const { download } = await setup.scan(signal);
    if (!download) throw new Error('Expected a reviewed offer');
    prepareDownload.mockResolvedValueOnce('git-missing');
    await expect(setup.acquire(download, signal, vi.fn())).rejects.toMatchObject({
      reason: 'git-missing',
    });
    expect(network).not.toHaveBeenCalled();
  });

  it('requires a fresh isolated Git check before publishing a verified download', async () => {
    const prepareDownload = setupWithoutLocalNode();
    prepareDownload
      .mockResolvedValueOnce(() => true)
      .mockResolvedValueOnce(() => true)
      .mockResolvedValueOnce('git-stopped');
    const { download } = await setup.scan(signal);
    if (!download) throw new Error('Expected a reviewed offer');
    vi.mocked(probe.check).mockResolvedValueOnce({ kind: 'verified', version: download.version });
    const publish = vi.fn();
    vi.spyOn(install, 'installRuntime').mockImplementationOnce(
      async (_home, _root, _offer, _signal, { eligible, verify }) => {
        expect(eligible()).toBe(true);
        await verify(candidate);
        publish();
      },
    );
    await expect(setup.acquire(download, signal, vi.fn())).rejects.toMatchObject({
      reason: 'git-stopped',
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it('refuses a stale preflight before connecting', async () => {
    const network = vi.spyOn(nodeEgressDeps, 'openConnection');
    const prepareDownload = setupWithoutLocalNode();
    const blocked = await setup.scan(signal);
    expect(blocked.download).toBeUndefined();
    expect(blocked.gitIssue).toContain('Git');
    let ready = true;
    prepareDownload.mockResolvedValue(() => ready);
    const { download } = await setup.scan(signal);
    if (!download) throw new Error('Expected a reviewed offer');
    ready = false;
    await expect(setup.acquire(download, signal, vi.fn())).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(network).not.toHaveBeenCalled();
  });

  it('refuses manual selection of a withdrawn executable outside private storage before probing it', async () => {
    await setup.scan(signal);
    vi.mocked(probe.check).mockClear();
    const digest = createHash('sha256').update('fixture').digest('hex');
    vi.spyOn(distribution.withdrawnNodeDigests, 'size', 'get').mockReturnValue(1);
    vi.spyOn(distribution.withdrawnNodeDigests, 'has').mockImplementation(
      (value) => value === digest,
    );
    await expect(setup.check(candidate, signal)).rejects.toMatchObject({ reason: 'withdrawn' });
    expect(probe.check).not.toHaveBeenCalled();
    expect(project.status()).not.toHaveProperty('runtime');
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
    const staged = join(
      home,
      '.relavium',
      'confinement-grants',
      '12345678-1234-4123-8123-1234567890ab.tmp',
    );
    await writeFile(staged, 'partial', { mode: 0o600 });
    withRuntimeBarrier(home, (checkUnused) => checkUnused(candidate));
    await chmod(staged, 0o644);
    expect(() => withRuntimeBarrier(home, (checkUnused) => checkUnused(candidate))).toThrow();
    await rm(staged);
    await writeFile(
      join(home, '.relavium', 'confinement-grants', 'f'.repeat(64) + '.json'),
      'invalid',
      { mode: 0o600 },
    );
    expect(() => withRuntimeBarrier(home, (checkUnused) => checkUnused(candidate))).toThrow();
  });
});
