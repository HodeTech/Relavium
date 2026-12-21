import { execFileSync } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadNativeMetadataProtocol } from '../fs-native-metadata.js';
import * as local from './node-local.js';
import { createSessionConfinement, type SessionConfinement } from './provider.js';
import { confinementDetail } from './state.js';

const qualified =
  process.platform === 'darwin' &&
  process.arch === 'arm64' &&
  release() === '27.0.0' &&
  execFileSync('/usr/bin/sw_vers', ['-buildVersion'], { encoding: 'utf8' }).trim() === '26A434';

describe.skipIf(!qualified)('Node setup on the qualified current project profile', () => {
  let root: string;
  let home: string;
  let workspace: string;
  let path: string;
  let service: SessionConfinement;
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-node-setup-test-')));
    workspace = join(root, 'workspace');
    path = join(root, 'node');
    home = join(root, 'home');
    await mkdir(join(workspace, '.git'), { mode: 0o700, recursive: true });
    await mkdir(home, { mode: 0o700 });
    service = createSessionConfinement({ workspace, home, currentProject: true });
  });
  afterEach(async () => {
    try {
      await service.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('checks a synthetic image before opt-in or project access, without saving or granting', async () => {
    const setup = service.nodeSetup;
    expect(setup?.profile()).toBeUndefined();
    await service.detect();
    expect(setup?.profile()).toEqual({ home, versions: ['22.24.0', '22.23.1'] });
    const initial = service.currentProject?.status();
    expect(initial).toMatchObject({ kind: 'off' });
    await writeFile(path, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    const signal = new AbortController().signal;
    expect(await setup?.check(path, signal)).toEqual({ kind: 'signature' });
    expect(await setup?.check(path, AbortSignal.abort())).toEqual({ kind: 'unknown' });
    const projectFile = join(workspace, 'node');
    await rename(path, projectFile);
    await symlink(projectFile, path);
    expect(await setup?.check(path, signal)).toEqual({ kind: 'file' });
    expect(await setup?.check(projectFile, signal)).toEqual({ kind: 'file' });
    expect(await setup?.check(join(home, '.ssh', 'node'), signal)).toEqual({ kind: 'file' });
    expect(service.currentProject?.status()).toEqual(initial);
    expect(service.currentProject?.requiresConfinement()).toBe(false);
    await rename(workspace, join(root, 'old-workspace'));
    await mkdir(join(workspace, '.git'), { recursive: true, mode: 0o700 });
    expect(setup?.profile()).toBeUndefined();
  });

  it('keeps unknown and failed checks out of launch authority and preserves sticky stops', async () => {
    await service.detect();
    const first = service.refresh?.();
    expect(service.refresh?.()).toBe(first);
    service.outcomeUnverified?.();
    expect(await first).toMatchObject({ kind: 'unavailable', reason: 'start-failed' });
    expect(await service.refresh?.()).toMatchObject({
      kind: 'unavailable',
      reason: 'start-failed',
    });
    expect(service.nodeSetup?.profile()).toBeUndefined();
  });

  it('distinguishes a known publisher rejection and missing selection on refresh', async () => {
    await service.close();
    service = createSessionConfinement({
      workspace,
      home,
      currentProject: true,
      nodeTestOptIn: true,
    });
    await service.detect();
    const project = service.currentProject;
    const initial = project?.status();
    if (!project || initial?.kind !== 'off') throw new Error('Current project unavailable.');
    await copyFile('/usr/bin/true', path);
    await chmod(path, 0o500);
    await project.save(initial, true, path, () => undefined);
    const rejected = await service.refresh?.();
    expect(rejected).toMatchObject({
      kind: 'unavailable',
      reason: 'node-launch-unverified',
      nodeIssue: { kind: 'signature' },
      currentProjectRequired: true,
    });
    if (!rejected) throw new Error('Missing readiness.');
    expect(confinementDetail(rejected)).toContain(
      'the selected Node runtime could not be verified',
    );
    await rm(path);
    expect(await service.refresh?.()).toMatchObject({
      kind: 'unavailable',
      reason: 'current-project-runtime-required',
      nodeIssue: { kind: 'file' },
      currentProjectRequired: true,
    });
  });

  it('reports workspace blockers before investigating the launch runtime', async () => {
    await service.close();
    service = createSessionConfinement({
      workspace,
      home,
      currentProject: true,
      hasExtraFilesystemRoots: () => true,
    });
    const route = vi.spyOn(local, 'localNodePath');
    try {
      expect(await service.detect()).toMatchObject({
        kind: 'unavailable',
        reason: 'workspace-extra-roots',
      });
      expect(service.nodeSetup?.profile()).toBeUndefined();
      expect(route).not.toHaveBeenCalled();
    } finally {
      route.mockRestore();
    }
  });

  it.skipIf(process.env['RELAVIUM_CURRENT_PROJECT_EVIDENCE'] !== '1')(
    'joins a late inspection and retries unchanged project settings after a timeout',
    async () => {
      let release: (() => void) | undefined;
      const delayed = new Promise<void>((resolve) => {
        release = resolve;
      });
      const route = vi
        .spyOn(local, 'localNodePath')
        .mockImplementationOnce(async (_home, _project, selected) => {
          await delayed;
          return selected;
        });
      try {
        expect(await service.detect()).toMatchObject({
          kind: 'unavailable',
          reason: 'probe-failed',
        });
        expect(service.nodeSetup?.profile()).toBeUndefined();
        const retry = service.refresh?.();
        expect(service.refresh?.()).toBe(retry);
        release?.();
        expect(await retry).not.toMatchObject({ reason: 'probe-failed' });
        expect(service.nodeSetup?.profile()).toEqual({ home, versions: ['22.24.0', '22.23.1'] });
        expect(route).toHaveBeenCalledTimes(2);
      } finally {
        release?.();
        route.mockRestore();
      }
    },
    12_000,
  );

  const signed = process.env['RELAVIUM_CURRENT_PROJECT_NODE'];
  it.skipIf(process.env['RELAVIUM_CURRENT_PROJECT_EVIDENCE'] !== '1' || !signed)(
    'verifies a known signed runtime without a project grant and rejects changed route permissions',
    async () => {
      if (!signed) throw new Error('The evidence fixture must be provided.');
      await service.detect();
      const signal = new AbortController().signal;
      await copyFile(signed, path);
      await chmod(path, 0o500);
      const addon = await loadNativeMetadataProtocol();
      expect(await addon.checkMacosNodeRuntime?.(signed, path, 3_000)).toBe(true);
      const result = await service.nodeSetup?.check(path, signal);
      expect(result?.kind).toBe('verified');
      expect(['22.23.1', '22.24.0']).toContain(result?.version);
      const dir = join(root, 'runtime');
      await mkdir(dir, { mode: 0o700 });
      const moved = join(dir, 'node');
      await rename(path, moved);
      await chmod(dir, 0o770);
      await expect(addon.checkMacosNodeRuntime?.(signed, moved, 3_000)).rejects.toThrow();
      expect(await service.nodeSetup?.check(moved, signal)).toEqual({ kind: 'unknown' });
      expect(service.currentProject?.status()).toMatchObject({ kind: 'off' });
    },
  );
});
