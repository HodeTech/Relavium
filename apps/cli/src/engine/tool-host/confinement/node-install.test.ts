import * as distribution from './node-distribution.js';
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCurrentProjectConfinement } from './macos-current-project.js';
import * as artifacts from './node-artifact.js';
import {
  destinationAvailable,
  installRuntime,
  removeRuntime,
  checkRuntimeReceipt,
} from './node-install.js';
import { NodeSetupError } from './node-local.js';
import type { NodeDownload } from './node-setup.js';
import { preparePermissionState } from '../fs-native-metadata.js';

describe.skipIf(process.platform === 'win32')('private install failures stay local', () => {
  let base: string;
  let home: string;
  let project: string;
  let offer: NodeDownload;
  let signal: AbortController;
  const progress = vi.fn();
  const probe = vi.fn(() => Promise.resolve());
  const transfer = () =>
    installRuntime(home, project, offer, signal.signal, {
      progress,
      eligible: () => true,
      verify: probe,
    });
  const entries = () => readdir(dirname(dirname(offer.path)));
  beforeEach(async () => {
    vi.spyOn(distribution, 'hostNodeRelease').mockReturnValue(
      distribution.nodeDistribution('darwin', 'arm64'),
    );
    vi.clearAllMocks();
    await preparePermissionState();
    signal = new AbortController();
    base = await realpath(await mkdtemp(join(tmpdir(), 'relavium-test-install-')));
    home = join(base, 'home');
    project = join(base, 'project');
    await mkdir(home, { mode: 0o700 });
    const current = artifacts.releaseOffer(home, ['22.24.0']);
    if (!current) throw new Error('Fixture release missing');
    offer = current;
    vi.spyOn(artifacts, 'downloadNodeArchive').mockResolvedValue(Buffer.of(0));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(base, { force: true, recursive: true });
  });
  it('refuses redirects to another location before transfer', async () => {
    await mkdir(project, { mode: 0o700 });
    await symlink(project, join(home, 'Library'));
    expect(() => destinationAvailable(home, project)).toThrow();
    await expect(transfer()).rejects.toMatchObject({ reason: 'storage' });
    expect(artifacts.downloadNodeArchive).not.toHaveBeenCalled();
    expect(await readdir(project)).toEqual([]);
  });
  it('preserves a concurrent installation and never probes or removes it', async () => {
    vi.mocked(artifacts.downloadNodeArchive).mockImplementation(async () => {
      await mkdir(dirname(offer.path), { mode: 0o700 });
      await writeFile(offer.path, 'foreign');
      return Buffer.of(0);
    });
    await expect(transfer()).rejects.toMatchObject({ reason: 'retained' });
    expect(await readdir(dirname(offer.path))).toEqual(['node']);
    expect(probe).not.toHaveBeenCalled();
    await expect(checkRuntimeReceipt(home, offer.path)).rejects.toThrow();
    await expect(removeRuntime(home, offer.path, 'foreign', signal.signal)).rejects.toThrow();
    await expect(
      removeRuntime(home, join(base, 'node'), 'foreign', signal.signal),
    ).rejects.toThrow();
    expect(await readdir(dirname(offer.path))).toEqual(['node']);
  });
  it.each(['space', 'cancel', 'integrity'])(
    'removes only owned partial files on %s',
    async (reason) => {
      vi.spyOn(artifacts, 'extractNodeMembers').mockImplementation(async (_data, cancel, write) => {
        await write('LICENSE', Buffer.from('partial'));
        if (reason === 'space') throw Object.assign(new Error('local failure'), { code: 'ENOSPC' });
        if (reason === 'cancel') signal.abort();
        cancel.throwIfAborted();
        throw new NodeSetupError('integrity');
      });
      const result = transfer();
      if (reason === 'cancel') await expect(result).rejects.toThrow();
      else await expect(result).rejects.toMatchObject({ reason });
      expect(await entries()).toEqual([]);
      expect(probe).not.toHaveBeenCalled();
    },
  );
  it.each(['unrelated', 'receipt.json'])(
    'keeps unexpected %s files even with a reserved name',
    async (name) => {
      vi.spyOn(artifacts, 'extractNodeMembers').mockImplementation(async () => {
        const [stage] = await entries();
        if (!stage) throw new Error('Missing stage');
        await writeFile(join(dirname(dirname(offer.path)), stage, name), 'keep');
        throw new NodeSetupError('integrity');
      });
      await expect(transfer()).rejects.toMatchObject({ reason: 'cleanup' });
      const [remaining] = await entries();
      if (!remaining) throw new Error('Unexpected file removed');
      expect(await readdir(join(dirname(dirname(offer.path)), remaining))).toEqual([name]);
    },
  );
  it('reports a missing copy still selected by another project before transferring', async () => {
    const second = join(base, 'second');
    await mkdir(join(second, '.git'), { mode: 0o700, recursive: true });
    const other = createCurrentProjectConfinement(home, second);
    const initial = other.status();
    if (initial.kind !== 'off') throw new Error('Expected an unused project');
    await mkdir(dirname(offer.path), { mode: 0o700, recursive: true });
    await writeFile(offer.path, 'fixture', { mode: 0o500 });
    await other.save(initial, false, offer.path, () => {});
    await rm(dirname(offer.path), { recursive: true });
    await expect(transfer()).rejects.toMatchObject({ reason: 'referenced' });
    expect(artifacts.downloadNodeArchive).not.toHaveBeenCalled();
  });
  it('rejects a different architecture or changed size before transfer', async () => {
    for (const change of [
      { architecture: 'x64' },
      { bytes: 1 },
      { diskBytes: 2 },
      { url: 'https://example.org' },
    ]) {
      await expect(
        installRuntime(home, project, { ...offer, ...change }, signal.signal, {
          progress,
          eligible: () => true,
          verify: probe,
        }),
      ).rejects.toMatchObject({ reason: 'unavailable' });
    }
    expect(artifacts.downloadNodeArchive).not.toHaveBeenCalled();
  });
  it('rechecks eligibility on connection admission', async () => {
    let current = true;
    vi.mocked(artifacts.downloadNodeArchive).mockImplementation(
      (_signal, _progress, _deps, lifetime) => {
        current = false;
        lifetime?.assertAdmitting?.();
        return Promise.resolve(Buffer.of(0));
      },
    );
    await expect(
      installRuntime(home, project, offer, signal.signal, {
        progress,
        eligible: () => current,
        verify: probe,
      }),
    ).rejects.toMatchObject({ reason: 'unavailable' });
    expect(progress).not.toHaveBeenCalled();
  });
  it('stops an ineligible offer before any connection', async () => {
    await expect(
      installRuntime(home, project, offer, signal.signal, {
        progress,
        eligible: () => false,
        verify: probe,
      }),
    ).rejects.toMatchObject({ reason: 'unavailable' });
    expect(artifacts.downloadNodeArchive).not.toHaveBeenCalled();
  });
});
