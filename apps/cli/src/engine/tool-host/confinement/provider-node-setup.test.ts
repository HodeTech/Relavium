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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativeProcessController } from '../../../process/native-process-owner.js';
import { nodeInstallRoot } from './node-artifact.js';
import { loadNativeMetadataProtocol } from '../fs-native-metadata.js';
import { createCurrentProjectConfinement, observeChatProject } from './macos-current-project.js';
import * as local from './node-local.js';
import { createSessionConfinement, type SessionConfinement } from './provider.js';
import { confinementDetail } from './state.js';

const qualified =
  process.platform === 'darwin' &&
  (process.arch === 'arm64' || process.arch === 'x64') &&
  Number.parseInt(
    execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }),
    10,
  ) >= 15;

it('keeps both confinement switches on tool or model changes within the same chat only', () => {
  const opened = observeChatProject('/checkout', 'one', {
    confinement: 'auto',
    nodeTestConfinement: true,
  });
  opened.observation.granted = true;
  const changed = { confinement: 'off' as const, nodeTestConfinement: false };
  const rebuilt = observeChatProject('/checkout', 'one', changed, opened.observation);
  expect(rebuilt.observation).toBe(opened.observation);
  expect(rebuilt.preferences).toEqual({ confinement: 'auto', nodeTestConfinement: true });
  expect(observeChatProject('/checkout', 'two', changed, rebuilt.observation)).toMatchObject({
    preferences: changed,
    observation: { granted: false },
  });
  expect(observeChatProject('/other', 'one', changed, rebuilt.observation).preferences).toEqual(
    changed,
  );
});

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
    expect(setup?.profile()?.home).toBe(home);
    expect(setup?.profile()?.versions[0]).toBe('22.24.0');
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
    await service.close();
    service = createSessionConfinement({
      workspace,
      home,
      currentProject: true,
      commandIsolation: 'isolated',
    });
    await service.detect();
    const first = service.refresh?.();
    expect(service.refresh?.()).toBe(first);
    service.outcomeUnverified?.();
    expect(await first).toMatchObject({
      kind: 'unavailable',
      reason: 'start-failed',
      commandIsolation: 'isolated',
    });
    expect(await service.refresh?.()).toMatchObject({
      kind: 'unavailable',
      reason: 'start-failed',
    });
    expect(service.nodeSetup?.profile()).toBeUndefined();
  });

  it('retains an unverified outcome across same-chat host replacements, not new chats', async () => {
    await service.close();
    const observation = observeChatProject(workspace, 'one', {}).observation;
    const build = () =>
      createSessionConfinement({
        workspace,
        home,
        currentProject: true,
        currentProjectObservation: observation,
      });
    service = build();
    service.outcomeUnverified?.();
    await service.close();
    service = build();
    expect(await service.detect()).toMatchObject({ reason: 'start-failed' });
    expect(await service.refresh?.()).toMatchObject({ reason: 'start-failed' });
    await service.close();
    service = createSessionConfinement({
      workspace,
      home,
      currentProject: true,
      currentProjectObservation: observeChatProject(workspace, 'two', {}, observation).observation,
    });
    expect(await service.detect()).not.toMatchObject({ reason: 'start-failed' });
  });
  it('keeps an uncertain Git launch stopped only in the affected chat', async () => {
    await service.close();
    const open = observeChatProject(workspace, 'one', {}).observation;
    const build = (id: string) =>
      createSessionConfinement({
        workspace,
        home,
        currentProject: true,
        currentProjectObservation: observeChatProject(workspace, id, {}, open).observation,
      });
    service = build('one');
    service.gitRead?.outcomeUnverified?.();
    await service.close();
    service = build('one');
    expect(service.gitRead?.peek()).toMatchObject({ reason: 'start-failed' });
    await service.detect();
    expect(service.nodeSetup?.profile()).toBeDefined();
    await service.close();
    service = build('two');
    expect(service.gitRead?.peek()).toBeUndefined();
  });

  it('does not publish an outdated refusal when a selection changes mid-check', async () => {
    await service.detect();
    const other = createCurrentProjectConfinement(home, workspace);
    const initial = other.status();
    if (initial.kind !== 'off') throw new Error('Unexpected grant');
    await writeFile(path, 'fixture', { mode: 0o700 });
    const original = local.localNodePath;
    const route = vi.spyOn(local, 'localNodePath').mockImplementationOnce(async (...args) => {
      await other.save(initial, true, path, () => {});
      return original(...args);
    });
    try {
      expect(await service.refresh?.()).toMatchObject({ reason: 'current-project-grant-changed' });
      expect(await service.detect()).toMatchObject({ reason: 'node-test-opt-in' });
    } finally {
      route.mockRestore();
    }
  });
  it('waits for the previous candidate to retire before starting another check', async () => {
    await service.detect();
    const probe = service.nodeSetup;
    if (!probe) throw new Error('Missing setup');
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = local.localNodePath;
    const route = vi.spyOn(local, 'localNodePath').mockImplementationOnce(async (...args) => {
      await pending;
      return original(...args);
    });
    try {
      const cancel = new AbortController();
      const first = probe.check(path, cancel.signal);
      await vi.waitFor(() => expect(route).toHaveBeenCalledOnce());
      cancel.abort();
      expect(await first).toEqual({ kind: 'unknown' });
      const next = probe.check(path, new AbortController().signal);
      await new Promise((resolve) => setImmediate(resolve));
      expect(route).toHaveBeenCalledOnce();
      release?.();
      expect(await next).toEqual({ kind: 'file' });
      expect(route).toHaveBeenCalledTimes(2);
    } finally {
      release?.();
      route.mockRestore();
    }
  });

  it('retains the grant and offers recovery for a saved private target of the other CPU', async () => {
    await service.close();
    service = createSessionConfinement({
      workspace,
      home,
      currentProject: true,
      nodeTestOptIn: true,
    });
    await service.detect();
    const project = service.currentProject;
    const before = project?.status();
    if (!project || before?.kind !== 'off') throw new Error('Missing project');
    const other = join(nodeInstallRoot(home), '22.24.0', process.arch === 'x64' ? 'arm64' : 'x64');
    await mkdir(other, { recursive: true, mode: 0o700 });
    const target = join(other, 'node');
    await writeFile(target, 'other architecture', { mode: 0o500 });
    await project.save(before, true, target, () => {});
    expect(await service.refresh?.()).toMatchObject({
      kind: 'unavailable',
      reason: 'current-project-runtime-required',
      currentProjectRequired: true,
      nodeIssue: { kind: 'architecture' },
    });
    expect(project.status()).toMatchObject({ kind: 'granted', runtime: target });
    expect(service.nodeSetup?.profile()).toBeDefined();
  });

  it.skipIf(process.env['RELAVIUM_CURRENT_PROJECT_EVIDENCE'] !== '1')(
    'retries a read-only self-check, refuses missing Git and stops after a launch failure',
    async () => {
      await service.close();
      const owner = createNativeProcessController();
      const native = { ...owner };
      service = createSessionConfinement({
        workspace,
        home,
        currentProject: true,
        nativeProcesses: native,
      });
      await service.detect();
      const signal = new AbortController().signal;
      const probe = service.nodeSetup;
      const git = service.gitRead;
      if (!probe?.prepareDownload || !git) throw new Error('Expected Git preflight');
      vi.stubEnv('PATH', workspace);
      try {
        expect(await probe.prepareDownload(signal)).toBe('git-missing');
      } finally {
        vi.unstubAllEnvs();
      }
      const reserve = vi
        .spyOn(native, 'reserve')
        .mockImplementationOnce(owner.reserve)
        .mockRejectedValueOnce(new Error('Temporary failure'));
      try {
        expect(await git.detect()).toMatchObject({ reason: 'probe-failed' });
        expect(await git.detect()).toMatchObject({ kind: 'active' });
        vi.stubEnv('TMPDIR', join(root, 'missing-scratch'));
        try {
          expect(await probe.prepareDownload(signal)).toBeUndefined();
        } finally {
          vi.unstubAllEnvs();
        }
        const first = await probe.prepareDownload(signal);
        if (typeof first !== 'function') throw new Error('Expected a fresh check');
        expect(first()).toBe(true);
        vi.stubEnv('PATH', workspace);
        try {
          expect(first()).toBe(false);
          expect(await probe.prepareDownload(signal)).toBe('git-missing');
        } finally {
          vi.unstubAllEnvs();
        }
        expect(first()).toBe(false);
        const ready = await probe.prepareDownload(signal);
        if (typeof ready !== 'function') throw new Error('Expected available Git');
        expect(ready()).toBe(true);
        git.startFailed();
        expect(ready()).toBe(false);
        expect(await probe.prepareDownload(signal)).toBe('git-stopped');
        expect(await git.detect()).toMatchObject({ reason: 'start-failed' });
      } finally {
        reserve.mockRestore();
      }
    },
    15_000,
  );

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

  it('rereads a changed selection and withdrawal without dropping a stop in an open chat', async () => {
    await service.detect();
    const other = createCurrentProjectConfinement(home, workspace);
    const initial = other.status();
    if (initial.kind !== 'off') throw new Error('Unexpected project');
    await writeFile(path, 'fixture', { mode: 0o700 });
    await other.save(initial, false, path, () => {});
    await rm(path);
    expect(await service.detect()).toMatchObject({
      reason: 'current-project-runtime-required',
      nodeIssue: { kind: 'file' },
    });
    const missing = other.status();
    if (missing.kind !== 'off') throw new Error('Unexpected grant');
    await writeFile(path, 'fixture', { mode: 0o700 });
    await other.save(missing, false, undefined, () => {});
    const cleared = other.status();
    if (cleared.kind !== 'off') throw new Error('Unexpected grant');
    await other.save(cleared, true, path, () => {});
    expect(await service.detect()).toMatchObject({
      reason: 'node-test-opt-in',
      currentProjectRequired: true,
    });
    const granted = other.status();
    if (granted.kind !== 'granted') throw new Error('Expected grant');
    await other.save(granted, false, path, () => {});
    expect(await service.detect()).toMatchObject({
      reason: 'current-project-grant-required',
      currentProjectRequired: true,
    });
    expect(service.currentProject?.requiresConfinement()).toBe(true);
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
        expect(service.nodeSetup?.profile()?.home).toBe(home);
        expect(service.nodeSetup?.profile()?.versions[0]).toBe('22.24.0');
        expect(route).toHaveBeenCalledTimes(2);
      } finally {
        release?.();
        route.mockRestore();
      }
    },
    12_000,
  );

  const incompatible = process.env['RELAVIUM_OTHER_MAC_NODE'];
  it.skipIf(process.env['RELAVIUM_CURRENT_PROJECT_EVIDENCE'] !== '1' || !incompatible)(
    'recognizes a signed build for the other architecture without trying to launch it',
    async () => {
      if (!incompatible) throw new Error('Expected a signed fixture');
      await service.detect();
      await copyFile(incompatible, path);
      await chmod(path, 0o500);
      expect(await service.nodeSetup?.check(path, new AbortController().signal)).toEqual({
        kind: 'architecture',
      });
    },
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
