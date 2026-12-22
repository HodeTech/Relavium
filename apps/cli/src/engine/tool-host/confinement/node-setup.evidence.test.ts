import { nodeEgressDeps } from '@relavium/db';
import { createReadStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile, readFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { createNativeProcessController } from '../../../process/native-process-owner.js';
import { createNodeFsCapability } from '../fs.js';
import { createNodeProcessCapability } from '../process.js';
import { createCurrentProjectConfinement } from './macos-current-project.js';
import { nodeRelease } from './node-artifact.js';
import { withdrawnNodeDigests } from './node-distribution.js';
import { checkRuntimeReceipt, claimRuntimeUse } from './node-install.js';
import { createNodeSetup } from './node-setup.js';
import { createSessionConfinement } from './provider.js';

// Explicit acceptance only. Requires a supported Mac and consent for nodejs.org.
it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_NODE_DOWNLOAD_EVIDENCE'] !== '1')(
  'installs an approved private Node, reuses it offline, dispatches one isolated test, resets and removes it',
  async () => {
    const fixture = process.env['RELAVIUM_NODE_ARCHIVE_FIXTURE'];
    if (fixture) {
      vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['93.184.216.34']);
      vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(() => {
        const body = createReadStream(fixture);
        return Promise.resolve({
          status: 200,
          location: undefined,
          body,
          dispose: () => body.destroy(),
        });
      });
    }
    const temp = await realpath(await mkdtemp(join(tmpdir(), 'relavium-node-evidence-')));
    const home = join(temp, 'home');
    const workspace = join(temp, 'project');
    await mkdir(home, { mode: 0o700 });
    await mkdir(workspace, { mode: 0o700 });
    const nativeProcesses = createNativeProcessController();
    const service = createSessionConfinement({
      workspace,
      home,
      currentProject: true,
      nodeTestOptIn: true,
      nativeProcesses,
      managedFs: () =>
        createNodeFsCapability({
          workspaceDir: workspace,
          operatorHomeDir: home,
          tier: 'sandboxed',
          readOnly: false,
        }),
    });
    const signal = AbortSignal.timeout(145_000);
    try {
      execFileSync('/usr/bin/git', ['init', '-q', workspace]);
      await writeFile(
        join(workspace, 'fixture.test.mjs'),
        "import {test} from 'node:test';test('setup',()=>{});",
      );
      await service.detect();
      const project = createCurrentProjectConfinement(home, workspace);
      const initial = project.status();
      expect(initial.kind).toBe('off');
      const setup = createNodeSetup(service);
      const scan = await setup.scan(signal);
      expect(['signature', 'architecture', 'version', 'file']).toContain(scan.issue?.kind);
      expect(scan.incomplete).toBe(false);
      const offer = scan.download;
      if (!offer)
        throw new Error('Requires the reported configuration with no suitable local copy.');
      expect(offer.architecture).toBe(process.arch);
      expect(offer.url).toContain('-darwin-' + process.arch + '.tar.gz');
      const progress = vi.fn();
      const choice = await setup.acquire(offer, signal, progress);
      expect(choice.privateCopy).toBe(true);
      expect(progress).toHaveBeenCalledWith('Verifying download');
      expect(project.status()).toEqual(initial);
      const actual = process.execPath;
      try {
        process.execPath = choice.path;
        expect(await service.refresh?.()).toMatchObject({
          reason: 'current-project-runtime-required',
          nodeIssue: { kind: 'selection' },
        });
        const discovered = await createNodeSetup(service).scan(signal);
        expect(discovered.removable).toBeUndefined();
        expect(discovered.choices[0]).toMatchObject({ current: false, privateCopy: true });
      } finally {
        process.execPath = actual;
      }
      const reopened = createNodeSetup(service);
      const second = await reopened.scan(signal);
      expect(second.download).toBeUndefined();
      const selected = second.removable;
      if (!selected) throw new Error('Expected the verified installation.');
      const release = claimRuntimeUse(home, selected.path);
      try {
        await expect(reopened.remove(selected, signal)).rejects.toMatchObject({ reason: 'busy' });
      } finally {
        release();
      }
      expect(await reopened.save(selected, signal)).toBe('saved');
      const saved = project.status();
      if (saved.kind !== 'off') throw new Error('A runtime cannot grant access.');
      expect(saved.runtime).toBe(choice.path);
      await project.save(saved, true, choice.path, () => {});
      expect(await service.refresh?.()).toMatchObject({ kind: 'active', currentProject: true });
      const host = createNodeProcessCapability({
        workspaceDir: workspace,
        nativeProcesses,
        confinement: service,
      });
      const command = await host.prepareCommand?.(
        'node',
        ['--test', '--experimental-test-isolation=none', 'fixture.test.mjs'],
        {},
        {},
      );
      if (!command) throw new Error('Expected a prepared command.');
      const result = await command.dispatch(AbortSignal.timeout(45_000), { kind: 'require' });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('Result from a private snapshot');
      const before = project.status();
      if (before.kind !== 'granted') throw new Error('Expected a grant.');
      await project.save(before, true, choice.path, () => {});
      expect(project.status()).toEqual(before);
      await project.save(before, false, undefined, () => {});
      expect(project.requiresConfinement()).toBe(true);
      const another = join(temp, 'other');
      await mkdir(join(another, '.git'), { recursive: true, mode: 0o700 });
      const other = createCurrentProjectConfinement(home, another);
      const off = other.status();
      if (off.kind !== 'off') throw new Error('Expected another project.');
      await other.save(off, false, choice.path, () => {});
      const last = (await setup.scan(signal)).removable;
      if (!last) throw new Error('Expected an installed copy.');
      await expect(setup.remove(last, signal)).rejects.toMatchObject({ reason: 'busy' });
      const referenced = other.status();
      if (referenced.kind !== 'off') throw new Error('Expected saved path only.');
      const probe = service.nodeSetup;
      if (!probe) throw new Error('Missing probe.');
      const check = vi.spyOn(probe, 'check');
      const withdrawal = vi
        .spyOn(withdrawnNodeDigests, 'has')
        .mockImplementation((digest) => digest === nodeRelease().members[1].sha256);
      try {
        await expect(checkRuntimeReceipt(home, choice.path)).rejects.toMatchObject({
          reason: 'withdrawn',
        });
        const afterWithdrawal = await setup.scan(signal);
        expect(afterWithdrawal.download).toBeUndefined();
        expect(afterWithdrawal.choices.some((item) => item.privateCopy)).toBe(false);
        const remove = afterWithdrawal.removable;
        if (!remove?.withdrawn) throw new Error('Missing removal after withdrawal');
        await expect(setup.save(remove, signal)).rejects.toMatchObject({ reason: 'stale' });
        await expect(setup.remove(remove, signal)).rejects.toMatchObject({ reason: 'busy' });
        await other.save(referenced, false, undefined, () => {});
        await setup.remove(remove, signal);
        expect(check.mock.calls.some(([path]) => path === choice.path)).toBe(false);
      } finally {
        withdrawal.mockRestore();
        check.mockRestore();
      }
      await expect(readFile(choice.path)).rejects.toMatchObject({ code: 'ENOENT' });
      await mkdir(join(choice.path, '..'), { mode: 0o700 });
      await writeFile(choice.path, 'replacement');
      await chmod(choice.path, 0o500);
      await expect(checkRuntimeReceipt(home, choice.path)).rejects.toThrow();
    } finally {
      vi.restoreAllMocks();
      await service.close();
      await rm(temp, { recursive: true, force: true });
    }
  },
  150_000,
);
