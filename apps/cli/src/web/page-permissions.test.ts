import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { vi, it, describe, expect, beforeEach, afterEach } from 'vitest';
import { captureIo } from '../test-support.js';
import { scriptedResolver } from '../chat/test-support.js';
import { driveHome } from '../home/drive-home.js';
import { chatCommand } from '../commands/chat.js';
import { loadChatConfig } from '../config/load.js';
import { loadInitialChatConfig } from '../chat/chat-http.js';
import * as configWrites from '../config/write.js';
import { globalConfigPath, withMcpOperatorClaim } from '../config/write.js';
import { createOperatorSettingsPort } from '../popups/operator-settings-port.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { pageLaunch, effectivePages } from './page-permissions.js';
import { offlineWebEgress } from './offline-egress.test-support.js';

describe.skipIf(process.platform === 'win32')('page access across invocations', () => {
  let home: string, cwd: string;
  const current = () => true;
  const recipients = { proof: 'b'.repeat(64), labels: ['Test model'], current };
  const host = 'docs.example';
  const address = 'https://docs.example/topic';
  const save = (hosts: string[]) =>
    writeFileSync(
      globalConfigPath(home),
      '[chat_http]\nallowed_domains = ' + JSON.stringify(hosts) + '\n',
      { mode: 0o600 },
    );
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'page-hosts-'));
    mkdirSync(join(home, '.relavium'), { mode: 0o700 });
    cwd = join(home, 'app');
    mkdirSync(cwd);
    save([host, 'other.example']);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  async function start(dir = cwd, installed?: boolean) {
    const initial = loadChatConfig({ home, cwd: dir });
    const runtime = createStartingModeRuntime(
      initial,
      true,
      undefined,
      await pageLaunch(initial, true),
    );
    const http = runtime.refreshHttp(dir).http;
    const web = createOperatorSettingsPort(
      runtime,
      dir,
      { configPath: undefined },
      () => {},
      undefined,
      {
        network: {
          ...(installed === undefined
            ? {}
            : {
                networkTool: () => installed,
                chat: () => ({
                  mode: 'ask',
                  toolModel: true,
                  inRegistry: installed,
                  autoAccepted: false,
                }),
              }),
          profiles: {
            current,
            enabled: () => false,
            pages: { current, egress: offlineWebEgress() },
          },
          recipients: () => recipients,
          tty: { isTTY: true },
        },
      },
    ).web;
    const pages = web?.pages;
    if (!web || !pages) throw new Error('Missing settings.');
    const effective = (proof = recipients.proof) =>
      effectivePages({ home, cwd: dir }, http, { ...recipients, proof });
    return {
      web,
      pages,
      effective,
      allow: (port = 443) => pages().prepare(host, port, false)(),
      permits: (url = address) => !!effective()?.permits(url),
    };
  }
  recordingCase(
    'records failed confirmed domain withdrawal and leaves stale choices quiet',
    async () => {
      const anchor = await import('../mcp/attachment-anchor.js');
      const { McpAuthorityDatabaseError } = await import('@relavium/db');
      const a = await start();
      await verifyRecording(['storage_failed'], () => {
        const stale = a.pages().prepare(host, 443, false);
        a.allow();
        expect(stale).toThrow();
        const withdraw = a.pages().prepare(host, 443, true);
        const fail = vi.spyOn(anchor, 'publishMcpAttachmentAnchor').mockImplementationOnce(() => {
          throw new McpAuthorityDatabaseError('unavailable');
        });
        try {
          expect(withdraw).toThrow();
          expect(fail).toHaveBeenCalledOnce();
        } finally {
          fail.mockRestore();
        }
        expect(a.permits()).toBe(true);
        a.pages().prepare(host, 443, true)();
        expect(a.permits()).toBe(false);
      });
    },
  );
  it('limits each project, origin, recipient and outstanding review', async () => {
    const a = await start(),
      b = await start();
    const stale = b.pages().prepare(host, 443, false);
    expect(a.permits()).toBe(false);
    a.allow();
    expect(b.permits()).toBe(true);
    expect(stale).toThrow();
    expect(b.permits('https://docs.example:8443/')).toBe(false);
    expect(b.permits('https://other.example/')).toBe(false);
    expect(b.effective('a'.repeat(64))).toBeUndefined();
    a.allow(8443);
    expect(b.permits('https://docs.example:8443/')).toBe(true);
    const elsewhere = join(home, 'other');
    mkdirSync(elsewhere);
    const c = await start(elsewhere);
    expect(c.permits()).toBe(false);
    c.allow();
    b.pages().prepare(host, 443, true)();
    expect(a.permits()).toBe(false);
    expect(c.permits()).toBe(true);
  });
  it.each(['managed', 'startup', 'refresh'])(
    'retires %s removal even in an older terminal after re-selection',
    async (action) => {
      const a = await start(),
        b = await start();
      a.allow();
      expect(b.permits()).toBe(true);
      if (action === 'managed') b.web.prepare('remove', [host]).publish();
      else {
        save([]);
        if (action === 'startup') await start();
        else b.web.refresh();
      }
      expect(a.permits()).toBe(false);
      b.web.prepare('add', [host]).publish();
      expect(a.permits()).toBe(false);
      b.allow();
      expect(a.permits()).toBe(false);
      expect(b.permits()).toBe(false);
      expect((await start()).permits()).toBe(true);
    },
  );
  it.each(['replace', 'unrelated', 'generation'])(
    'keeps choices when a pending global removal is stale after %s',
    async (reason) => {
      const a = await start(),
        b = await start();
      a.allow();
      const stale = a.web.prepare('remove', [host]);
      if (reason === 'replace') {
        b.web.prepare('remove', [host]).publish();
        b.web.prepare('add', [host]).publish();
      } else if (reason === 'unrelated') b.web.prepare('add', ['extra.example']).publish();
      else {
        // A restrictive change can survive an interruption before file publication.
        const { preparePageRetirement } = await import('./page-permissions.js');
        const retire = preparePageRetirement(home, [host]);
        withMcpOperatorClaim(home, (verify) => retire(verify));
      }
      const newer = await start();
      if (reason !== 'unrelated') newer.allow();
      expect(newer.permits()).toBe(true);
      expect(() => stale.publish()).toThrow(configWrites.ConfigRevisionChangedError);
      expect(newer.permits()).toBe(true);
      expect((await start()).permits()).toBe(true);
    },
  );
  it('retries a blocked removal before permitting a re-added domain', async () => {
    const a = await start(),
      b = await start();
    a.allow();
    save([]);
    withMcpOperatorClaim(home, () => {
      expect(() => b.web.refresh()).toThrow(/page permissions/u);
      expect(b.permits()).toBe(false);
      save([host]);
      expect(() => b.web.refresh()).toThrow(/page permissions/u);
    });
    expect(b.web.refresh().effective).toEqual([]);
    expect(a.permits()).toBe(false);
    expect((await start()).permits()).toBe(false);
  });
  it.each([true, false])(
    'preserves a fresh decision made before a blocked window retries (removal %s)',
    async (removed) => {
      const a = await start();
      a.allow();
      const name = removed ? host : 'fresh.example';
      if (removed) save([]);
      withMcpOperatorClaim(home, () => {
        expect(() => a.web.refresh()).toThrow(/page permissions/u);
      });
      save([host, 'fresh.example']);
      const b = await start();
      b.pages().prepare(name, 443, false)();
      const url = 'https://' + name + '/';
      expect(b.permits(url)).toBe(true);
      a.web.refresh();
      expect(b.permits(url)).toBe(true);
      expect(a.permits(url)).toBe(false);
      expect((await start()).permits(url)).toBe(true);
    },
  );
  it.each([true, false])(
    'keeps a newer window’s grant across delayed first reconciliation (enabled %s)',
    async (enabled) => {
      const initial = loadChatConfig({ home, cwd });
      save([host, 'fresh.example']);
      const newer = await start();
      newer.pages().prepare('fresh.example', 443, false)();
      const url = 'https://fresh.example/';
      expect(newer.permits(url)).toBe(true);
      const pages = await pageLaunch(initial, enabled);
      expect(pages?.pending()).toBe(false);
      expect(newer.permits(url)).toBe(true);
      const older = createStartingModeRuntime(initial, true, undefined, pages);
      const http = older.refreshHttp(cwd).http;
      expect(http.permits(url)).toBe(false);
      expect(effectivePages({ home, cwd }, http, recipients)?.permits(url)).toBeFalsy();
      expect((await start()).permits(url)).toBe(true);
    },
  );
  it('preserves a newer choice if an older first snapshot also hits a busy claim', async () => {
    const initial = loadChatConfig({ home, cwd });
    save([host, 'fresh.example']);
    const newer = await start();
    newer.pages().prepare('fresh.example', 443, false)();
    const waiting = withMcpOperatorClaim(home, () => pageLaunch(initial, true));
    expect((await waiting)?.pending()).toBe(false);
    expect(newer.permits('https://fresh.example/')).toBe(true);
  });
  it('rereads the current global list after a blocked startup snapshot', async () => {
    const b = await start();
    const snapshot = loadChatConfig({ home, cwd });
    const claim = vi.spyOn(configWrites, 'withMcpOperatorClaim').mockImplementationOnce(() => {
      throw new configWrites.ConfigRevisionChangedError(globalConfigPath(home));
    });
    try {
      const waiting = pageLaunch(snapshot, false);
      expect(claim).toHaveBeenCalledOnce();
      save([host, 'fresh.example']);
      const c = await start();
      c.pages().prepare('fresh.example', 443, false)();
      const next = await waiting;
      expect(next?.pending()).toBe(false);
      expect(c.permits('https://fresh.example/')).toBe(true);
      expect(b.permits('https://fresh.example/')).toBe(false);
    } finally {
      claim.mockRestore();
    }
  });
  it('retires a verified global removal even if project loading fails', async () => {
    const a = await start();
    a.allow();
    const folder = join(cwd, '.relavium');
    mkdirSync(folder);
    const project = join(folder, 'project.toml');
    writeFileSync(project, '[invalid');
    save([]);
    await expect(async () => loadInitialChatConfig({ home, cwd })).rejects.toThrow();
    rmSync(folder, { recursive: true });
    save([host]);
    expect(a.permits()).toBe(false);
    expect((await start()).permits()).toBe(false);
  });
  it('retains a removal across failed startup while the operator claim stays busy', async () => {
    const a = await start();
    a.allow();
    const folder = join(cwd, '.relavium');
    mkdirSync(folder);
    writeFileSync(join(folder, 'project.toml'), '[invalid');
    save([]);
    const claim = vi.spyOn(configWrites, 'withMcpOperatorClaim').mockImplementation(() => {
      throw new configWrites.ConfigRevisionChangedError(globalConfigPath(home));
    });
    try {
      await expect(async () => loadInitialChatConfig({ home, cwd })).rejects.toThrow(
        /removed domains/u,
      );
      expect(claim.mock.calls.length).toBeGreaterThan(1);
    } finally {
      claim.mockRestore();
    }
    rmSync(folder, { recursive: true });
    save([host]);
    expect(a.permits()).toBe(false);
    const b = await start();
    expect(b.permits()).toBe(false);
    b.allow();
    expect(b.permits()).toBe(true);
    expect(a.permits()).toBe(false);
  });
  it.each(['home', 'chat'])(
    'completes retirement before %s can refuse a later startup check',
    async (surface) => {
      const a = await start();
      a.allow();
      save([]);
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      const folder = join(cwd, '.relavium');
      mkdirSync(folder);
      const deps = {
        io: { ...captureIo().io, stdinIsTty: true, stdoutIsTty: true },
        global: {
          cwd,
          configPath: undefined,
          json: false,
          color: false,
          verbosity: 'normal' as const,
        },
        providers: scriptedResolver([]),
        openSessionStore: () => {
          throw new Error('Unexpected session');
        },
      };
      try {
        if (surface === 'home') {
          writeFileSync(
            join(folder, 'project.toml'),
            '[chat]\nextra_roots = [' + JSON.stringify(home) + ']\n',
          );
          await expect(driveHome({ ...deps, homeDir: home })).rejects.toThrow(/filesystem roots/u);
        } else {
          await expect(chatCommand({ agent: undefined, model: ' ' }, deps)).rejects.toThrow(
            /exact model ID/u,
          );
        }
      } finally {
        vi.unstubAllEnvs();
        rmSync(folder, { recursive: true });
      }
      save([host]);
      expect(a.permits()).toBe(false);
      expect((await start()).permits()).toBe(false);
    },
  );
  it('reports an interrupted global retirement and keeps all affected sites off', async () => {
    const a = await start();
    a.allow();
    a.pages().prepare('other.example', 443, false)();
    const edit = a.web.prepare('remove', [host]);
    const anchor = await import('../mcp/attachment-anchor.js');
    const publish = anchor.publishMcpAttachmentAnchor;
    const interrupted = vi
      .spyOn(anchor, 'publishMcpAttachmentAnchor')
      .mockImplementationOnce((...args) => {
        publish(...args);
        throw new Error('Interrupted before append');
      });
    try {
      expect(() => edit.publish()).toThrow(/page choices/i);
      expect(interrupted).toHaveBeenCalledOnce();
    } finally {
      interrupted.mockRestore();
    }
    expect(a.web.refresh().saved).toEqual([host, 'other.example']);
    expect(a.permits()).toBe(false);
    expect(a.permits('https://other.example/')).toBe(false);
    const b = await start();
    expect(b.permits()).toBe(false);
    expect(b.permits('https://other.example/')).toBe(false);
  });
  it('repairs only a readable mismatched index and requires new project review', async () => {
    const a = await start(),
      b = await start();
    a.allow();
    const anchor = await import('../mcp/attachment-anchor.js');
    const publish = anchor.publishMcpAttachmentAnchor;
    const interrupted = vi
      .spyOn(anchor, 'publishMcpAttachmentAnchor')
      .mockImplementationOnce((...args) => {
        publish(...args);
        throw new Error('Interrupted before append');
      });
    try {
      save([host]);
      expect(() => b.web.refresh()).toThrow(/page permissions/u);
      expect(interrupted).toHaveBeenCalledOnce();
    } finally {
      interrupted.mockRestore();
    }
    expect(b.web.refresh().saved).toEqual([host]);
    expect(b.permits()).toBe(false);
    expect(a.permits()).toBe(false);
    const c = await start();
    expect(c.permits()).toBe(false);
    c.allow();
    expect(c.permits()).toBe(true);
    expect(a.permits()).toBe(false);
  });
  it.each(['default', 'explicit', 'alternate'])(
    'observes withdrawals from a %s window opened before the journal exists',
    async (source) => {
      const configPath =
        source === 'default'
          ? undefined
          : source === 'explicit'
            ? globalConfigPath(home)
            : join(home, 'other.toml');
      if (source === 'alternate' && configPath) writeFileSync(configPath, '', { mode: 0o600 });
      const startState = loadInitialChatConfig({ home, cwd, configPath });
      expect(startState).not.toBeInstanceOf(Promise);
      const { loaded, pages } = await startState;
      const runtime = createStartingModeRuntime(loaded, true, undefined, pages);
      const web = createOperatorSettingsPort(runtime, cwd, { configPath }, () => {}).web;
      if (!web) throw new Error('Missing domain editor');
      await web.ready();
      expect(web.pagesVisible?.()).toBeFalsy();
      const b = await start();
      b.allow();
      expect(b.permits()).toBe(true);
      expect(web.pagesVisible?.()).toBe(source === 'default' ? true : undefined);
      if (source === 'default') {
        expect(web.pages?.().canSelect).toBe(false);
        expect(web.pages?.().destinations.find((d) => d.name === host)?.selected).toBe(true);
      }
      save([]);
      expect(web.refresh().saved).toEqual([]);
      save([host]);
      expect(b.permits()).toBe(source === 'alternate');
      expect((await start()).permits()).toBe(source === 'alternate');
      expect(web.pagesVisible?.()).toBeFalsy();
    },
  );
  it('keeps verified choices available for withdrawal when the profile is absent', async () => {
    const a = await start();
    a.allow();
    const initial = loadChatConfig({ home, cwd });
    const runtime = createStartingModeRuntime(
      initial,
      true,
      undefined,
      await pageLaunch(initial, false),
    );
    const settings = createOperatorSettingsPort(
      runtime,
      cwd,
      { configPath: undefined },
      () => {},
    ).web?.pages?.();
    expect(settings?.canSelect).toBe(false);
    if (!settings) throw new Error('Missing withdrawal');
    expect(() => settings.prepare(host, 8443, false)).toThrow();
    settings.prepare(host, 443, true)();
    expect(a.permits()).toBe(false);
    expect(runtime.refreshHttp(cwd).http.domains()).toContain(host);
  });
  it('requires a tool refresh when registration is paused', async () => {
    const a = await start(cwd, false);
    a.allow();
    expect(a.pages().destinations[0]?.status).toBe('Refresh tools');
    expect((await start(cwd, true)).pages().destinations[0]?.status).toBe('Selected · This chat');
  });
  it('suspends on read failure without treating it as permanent removal', async () => {
    const a = await start(),
      b = await start();
    a.allow();
    writeFileSync(globalConfigPath(home), '[invalid');
    expect(() => b.web.refresh()).toThrow();
    expect(b.permits()).toBe(false);
    expect(a.permits()).toBe(true);
    save([host]);
    b.web.refresh();
    expect(b.permits()).toBe(true);
  });
});
