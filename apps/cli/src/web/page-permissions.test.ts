import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, describe, expect, beforeEach, afterEach } from 'vitest';
import { loadChatConfig } from '../config/load.js';
import { globalConfigPath } from '../config/write.js';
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
  async function start(dir = cwd) {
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
