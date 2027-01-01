import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type { McpServerRef } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { GLOBAL_ARTIFACTS_REMEDY_TUI } from '../authoring/global-artifacts.js';
import type { ProviderResolver } from '../engine/providers.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { NOTE_DEFAULTS } from '@relavium/shared';
import { ChatNotes } from '../notes/port.js';
import { checkConfig } from './doctor.js';
import { assembleDoctorProbes } from './doctor-host.js';

const resolver: ProviderResolver = {
  resolveProvider: () => undefined,
  keyFor: () => {
    throw new Error('no key');
  },
};
const ref = (id: string): McpServerRef => ({ id });

describe('assembleDoctorProbes', () => {
  it('only exposes typed setup evidence to the TUI, preserving the text and machine check', async () => {
    const state = {
      kind: 'unavailable',
      reason: 'node-launch-unverified',
      nodeIssue: { kind: 'signature', version: '24.16.0' },
    } as const;
    const confinement = {
      peek: () => state,
      detect: vi.fn(() => Promise.resolve(state)),
      refresh: vi.fn(() => Promise.resolve(state)),
    };
    const inputs = { resolver, cwd: '/tmp/project', confinement };
    const shell = assembleDoctorProbes({ ...inputs, noticeSurface: 'shell' });
    const popup = assembleDoctorProbes({ ...inputs, noticeSurface: 'tui' });
    expect(shell.interactiveConfinement).toBeUndefined();
    expect(popup.interactiveConfinement).toBe(confinement);
    expect(await shell.confinement?.(false)).toEqual({
      id: 'confinement',
      status: 'warn',
      label: 'Confinement',
      detail:
        'unavailable, the selected Node runtime could not be verified. Review the signed runtime in /settings',
    });
    expect(confinement.detect).not.toHaveBeenCalled();
    expect(confinement.refresh).not.toHaveBeenCalled();
  });

  it('reports portable tool capability separately from the grant in an open chat', () => {
    const modelDeployment = {
      provider: 'example-relay',
      model: 'Model',
      route: 'default',
      routeKey: 'a'.repeat(64),
    };
    const adapter = {
      id: modelDeployment.provider,
      supports: { ...CHAT_TEXT_CAPABILITY_FLAGS, streaming: true, tools: true },
      generate: vi.fn(),
      stream: vi.fn(),
    };
    const resolveProvider = vi.fn(() => adapter);
    const { modelConnection } = assembleDoctorProbes({
      noticeSurface: 'tui',
      cwd: '/tmp/work',
      modelDeployment,
      boundToolSupport: false,
      resolver: {
        ...resolver,
        resolveProvider,
        inspectModelTools: () => true,
        inspectModelEffort: () => [],
      },
    });
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(modelConnection?.()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'tools',
          status: 'warn',
          detail: 'Catalog verified · apply in /models',
        }),
        expect.objectContaining({ label: 'reasoning effort', detail: 'provider default' }),
      ]),
    );
    expect(resolveProvider).toHaveBeenCalledWith('example-relay', 'Model', modelDeployment);
  });

  it('reports unsafe Notes indexes and scopes while retaining counts from readable notes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-doctor-notes-'));
    try {
      const workspace = join(root, 'workspace');
      const home = join(root, 'home');
      mkdirSync(workspace);
      mkdirSync(home, { mode: 0o700 });
      const notes = new ChatNotes(home, workspace, NOTE_DEFAULTS, false, false);
      expect(notes.remember('project', 'Temporary project sentence.')).toContain('Note saved');
      expect(notes.remember('global', 'Temporary global sentence.')).toContain('Note saved');
      const global = join(home, '.relavium/notes-v1/global');
      const index = join(global, 'index.md');
      rmSync(index);
      mkdirSync(index);
      const { notes: probe } = assembleDoctorProbes({
        noticeSurface: 'tui',
        cwd: workspace,
        operatorHomeDir: home,
        resolver,
      });
      const badIndex = await probe?.();
      expect(badIndex).toMatchObject({ status: 'warn' });
      expect(badIndex?.detail).toContain('1 project · 1 global');
      expect(badIndex?.detail).toContain('global index could not be rebuilt safely');
      rmSync(global, { recursive: true });
      writeFileSync(global, 'not a Notes directory', { mode: 0o600 });
      const badScope = await probe?.();
      expect(badScope).toMatchObject({ status: 'warn' });
      expect(badScope?.detail).toContain('1 project · 0 global');
      expect(badScope?.detail).toContain('global scope could not be read safely');
      expect(badScope?.detail).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('forwards the private home to ordinary filesystem reads without a native write profile', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-doctor-fs-'));
    try {
      const workspace = join(root, 'workspace');
      const home = join(root, 'home');
      mkdirSync(workspace);
      mkdirSync(home, { mode: 0o700 });
      writeFileSync(join(workspace, 'notes.txt'), 'doctor read control');
      const probes = assembleDoctorProbes({
        noticeSurface: 'tui',
        cwd: workspace,
        operatorHomeDir: home,
        resolver,
      });
      const fs = probes.toolHost?.fs;
      if (fs === undefined) throw new Error('Doctor did not expose its filesystem capability.');
      expect((await fs.readFile('notes.txt', {})).content).toBe('doctor read control');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('names a broken config file from `~` or the project in the report, never by its absolute path (RUNCORE-3)', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-doctor-config-'));
    try {
      const workspace = join(root, 'workspace');
      const home = join(root, 'home');
      mkdirSync(workspace);
      mkdirSync(join(home, '.relavium'), { recursive: true });
      const configPath = join(home, '.relavium', 'config.toml');
      writeFileSync(configPath, 'not = [valid');
      const probes = assembleDoctorProbes({
        noticeSurface: 'tui',
        cwd: workspace,
        configPath,
        operatorHomeDir: home,
        resolver,
      });
      const check = checkConfig(probes.config);
      expect(check.status).toBe('fail');
      expect(check.detail.startsWith(`~${sep}.relavium${sep}config.toml: is not valid TOML`)).toBe(
        true,
      );
      expect(check.detail).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('looks for global artifacts and loads the config in the home it was handed, not the OS home', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-doctor-home-'));
    try {
      const workspace = join(root, 'workspace');
      const home = join(root, 'home');
      mkdirSync(workspace);
      mkdirSync(join(home, '.relavium', 'workflows'), { recursive: true });
      // The marker lives only in the handed home: a probe that asked the OS for the home would see nothing.
      writeFileSync(join(home, '.relavium', 'workflows', 'stray.relavium.yaml'), 'x');
      writeFileSync(join(home, '.relavium', 'config.toml'), 'not = [valid');
      const probes = assembleDoctorProbes({
        noticeSurface: 'tui',
        cwd: workspace,
        operatorHomeDir: home,
        resolver,
      });
      // `/doctor` is read in the TUI, so its remedy is the Home's `/import`, never the shell's `relavium import` (OD-20).
      expect(probes.globalArtifacts?.()).toBe(GLOBAL_ARTIFACTS_REMEDY_TUI);
      expect(GLOBAL_ARTIFACTS_REMEDY_TUI).toContain('/import');
      expect(GLOBAL_ARTIFACTS_REMEDY_TUI).not.toContain('relavium import');
      const check = checkConfig(probes.config);
      expect(check.status, 'the handed home`s own config was the one read').toBe('fail');
      expect(check.detail).toContain('is not valid TOML');
      // And with no marker in the handed home, there is nothing to report: the real home is not consulted.
      rmSync(join(home, '.relavium', 'workflows', 'stray.relavium.yaml'));
      expect(probes.globalArtifacts?.()).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('describes the current assignment wiring without tool names from a catalog', () => {
    let wired = ['unknown-from-file'];
    const probes = assembleDoctorProbes({
      noticeSurface: 'tui',
      cwd: '/tmp/x',
      resolver,
      wiredTools: () => wired,
    });
    expect(probes.assignments?.().detail).toContain('Work directly within scope');
    expect(probes.assignments?.().detail).not.toContain('unknown-from-file');
    wired = ['invoke_agent', 'ask_user'];
    expect(probes.assignments?.().detail).toContain('Catalog workers only');
    expect(probes.assignments?.().detail).toContain('No question relay');
    wired = ['invoke_agent', 'delegation_control'];
    expect(probes.assignments?.().detail).toContain('No question relay');
    wired = ['invoke_agent', 'ask_user', 'delegation_control'];
    expect(probes.assignments?.().detail).toContain('Relay available where granted');
    expect(probes.assignments?.().detail).toContain('operator-reviewed authoring');
  });

  it('probes quick reachability asynchronously, independently from the text report', async () => {
    const token = {};
    const get = vi.fn(() => null);
    const read = vi.fn<NonNullable<KeychainStore['display']>['read']>().mockResolvedValue('absent');
    const keychain: KeychainStore = {
      get,
      set: vi.fn(),
      delete: vi.fn(() => false),
      display: { generation: () => token, read },
    };
    const probes = assembleDoctorProbes({
      noticeSurface: 'tui',
      cwd: '/tmp/x',
      resolver,
      keychain,
    });
    expect(read).not.toHaveBeenCalled();
    const signal = new AbortController().signal;
    expect(await probes.quickKeychain?.(signal)).toBe(true);
    read.mockResolvedValueOnce('unavailable');
    expect(await probes.quickKeychain?.(signal)).toBe(false);
    expect(read.mock.calls.map(([id]) => id)).toEqual([
      'doctor:reachability-probe',
      'doctor:reachability-probe',
    ]);
    expect(get).not.toHaveBeenCalled();
    probes.keychain();
    expect(get).toHaveBeenCalledOnce();
  });

  it('builds every probe as a CLOSURE — no keychain read / config load / connect at construction', () => {
    const keychain: KeychainStore = {
      get: vi.fn(() => null),
      set: vi.fn(),
      delete: vi.fn(() => false),
    };
    const probes = assembleDoctorProbes({
      noticeSurface: 'tui',
      cwd: '/tmp/x',
      resolver,
      keychain,
      agentMcpServers: [ref('fs')],
    });
    // Assembling touched nothing — a regression here would read the keychain on every chat/Home start.
    expect(keychain.get).not.toHaveBeenCalled();
    // The read happens only when the probe RUNS.
    probes.keychain();
    expect(keychain.get).toHaveBeenCalledOnce();
  });

  it('the --deep MCP tier REPORTS the session status (read-only) — it never connects/spawns', async () => {
    // No startMcpClient / opener is injected or reachable: the tier is a pure function of the bound agent's
    // declared servers + the manager-skipped tools. A live session means all declared servers are connected.
    const probes = assembleDoctorProbes({
      noticeSurface: 'tui',
      cwd: '/tmp/x',
      resolver,
      agentMcpServers: [ref('fs'), ref('github')],
      mcpSkipped: [{ server: 'fs', name: 'danger', reason: 'not in allowlist' }],
    });
    const checks = await probes.deepMcp?.();
    expect(checks).toEqual([
      { id: 'mcp:fs', label: 'fs', status: 'ok', detail: 'connected' },
      { id: 'mcp:github', label: 'github', status: 'ok', detail: 'connected' },
      {
        id: 'mcp:skip:fs:danger',
        label: 'fs/danger',
        status: 'warn',
        detail: 'tool skipped — not in allowlist',
      },
    ]);
  });

  it('uses current local renderer facts without running another probe', () => {
    let reduced = false;
    const renderer = assembleDoctorProbes({
      noticeSurface: 'tui',
      cwd: '/tmp/x',
      resolver,
      display: {
        snapshot: () => ({
          mode: 'alt',
          mouse: false,
          copyOnSelect: false,
          palette: 'terminal',
          plainGlyphs: true,
          reduceMotion: reduced,
        }),
      },
    }).renderer;
    expect(renderer?.().detail).toContain('Full screen, terminal, animated progress');
    reduced = true;
    expect(renderer?.().detail).toContain('still progress');
    expect(renderer?.().detail).toContain(
      '--no-alt-screen for native scrollback and screen readers',
    );
  });

  it('reports "none configured" when the bound agent declares no MCP servers (the Home default agent)', async () => {
    const probes = assembleDoctorProbes({ noticeSurface: 'tui', cwd: '/tmp/x', resolver });
    expect(await probes.deepMcp?.()).toEqual([
      { id: 'mcp', label: 'MCP servers', status: 'ok', detail: 'none configured' },
    ]);
  });
});
