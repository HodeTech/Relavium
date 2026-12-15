import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError } from '../config/errors.js';
import { loadChatConfig } from '../config/load.js';
import { ChatHttpInvocation, loadInitialChatConfig } from './chat-http.js';

describe('one chat HTTP authority per invocation', () => {
  let home: string;
  let cwd: string;
  let configPath: string;
  const save = (...domains: string[]) =>
    writeFileSync(configPath, '[chat_http]\nallowed_domains = ' + JSON.stringify(domains));
  const initial = () => loadChatConfig({ cwd, home, configPath });
  const start = () => new ChatHttpInvocation(initial());
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'chat-domains-'));
    cwd = join(home, 'project');
    mkdirSync(cwd);
    configPath = join(home, 'operator.toml');
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  it('invalidates pending guidance on reads, suspension and withdrawal until the view closes', () => {
    save('a.example');
    const owner = start();
    const changes: boolean[] = [];
    const stop = owner.observe(() => changes.push(owner.suspended()));
    save('a.example', 'next.example');
    expect(owner.begin(cwd).ignoredAddition).toBe(true);
    writeFileSync(configPath, 'broken [');
    expect(() => owner.begin(cwd)).toThrow(ConfigError);
    save('a.example');
    owner.begin(cwd);
    owner.withdraw(['a.example']);
    stop();
    owner.begin(cwd);
    expect(changes).toEqual([false, true, false, false]);
  });

  it('owns the ceiling, narrows synchronously even on failed replacement and fences stale publication', () => {
    save('A.example.', 'b.example');
    const loaded = initial();
    const owner = new ChatHttpInvocation(loaded);
    loaded.globalConfig?.chat_http?.allowed_domains?.push('c.example');
    const old = owner.begin(cwd);
    expect(old.http.domains()).toEqual(['a.example', 'b.example']);
    expect(old.http.permits('https://a.example:8443')).toBe(true);
    save('b.example', 'c.example');
    const pending = owner.begin(cwd);
    expect(pending.ignoredAddition).toBe(true);
    expect(old.http.domains()).toEqual(['b.example']);
    expect(old.http.permits('https://a.example')).toBe(false);
    expect(old.http.permits('https://sub.b.example')).toBe(false);
    expect(old.current()).toBe(false);
    expect(pending.current()).toBe(true);
    save('c.example');
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(join(cwd, '.relavium', 'project.toml'), 'malformed [');
    expect(() => owner.begin(cwd)).toThrow(ConfigError);
    expect(pending.current()).toBe(false);
    expect(pending.http.domains()).toEqual([]);
    expect(pending.http.suspended()).toBe(false);
    rmSync(join(cwd, '.relavium', 'project.toml'));
    save('b.example');
    expect(owner.begin(cwd).http.domains()).toEqual([]);
    expect(start().begin(cwd).http.domains()).toEqual(['b.example']);
  });
  it.each([
    ['[instructions]\nmax_file_tokens = -42', 'instructions.max_file_tokens: must be >= 200'],
    ['[instructions]\nprivate_key = "private text"', 'check the setting names'],
    ['private_text [', 'invalid TOML'],
    [
      '[[mcp_servers]]\nname="private"\ntransport="stdio"\ncommand="demo"\nconnect_timeout_ms=0',
      'mcp_servers.0.connect_timeout_ms: must be > 0',
    ],
    [
      '[[mcp_servers]]\nname="private"\ntransport="stdio"\ncommand="demo"\nconnect_timeout_ms=999999999',
      'mcp_servers.0.connect_timeout_ms: must be <= 600000',
    ],
    [
      '[[mcp_servers]]\nname="private"\ntransport="stdio"\ncommand="demo"\n[mcp_servers.env]\nprivate_name=4',
      'check the setting names',
    ],
  ])(
    'retains only operator-safe repair details before and after startup (%s)',
    (invalid, reason) => {
      save('a.example');
      const owner = start();
      const first = owner.begin(cwd);
      writeFileSync(configPath, invalid);
      for (const read of [initial, () => owner.begin(cwd)]) {
        try {
          read();
          expect.fail('invalid config must stop the build');
        } catch (error) {
          if (!(error instanceof ConfigError)) throw error;
          expect(error.message).toContain(reason);
          expect(error.message).not.toContain(home);
          expect(error.message).not.toMatch(/private|-42/);
          expect(error.filePath).toBe('');
          expect(error.cause).toBeUndefined();
        }
      }
      expect(first.http.suspended()).toBe(true);
      expect(first.http.permits('https://a.example')).toBe(false);
    },
  );

  it('locates the invalid domain without exposing its value', () => {
    mkdirSync(join(home, '.relavium'));
    writeFileSync(
      join(home, '.relavium', 'config.toml'),
      '[chat_http]\nallowed_domains=["docs.example","sensitive.invalid/path"]',
    );
    const load = () => loadChatConfig({ cwd, home });
    expect(load).toThrow(join('~', '.relavium', 'config.toml'));
    expect(load).toThrow('[chat_http].allowed_domains[1]');
    expect(load).not.toThrow('sensitive');
  });
  it('identifies the standard file without an HTTP suspension claim on initial failure', () => {
    mkdirSync(join(home, '.relavium'));
    writeFileSync(join(home, '.relavium', 'config.toml'), '[preferences]\nmax_turns = -1');
    const load = () => loadInitialChatConfig({ cwd, home });
    expect(load).toThrow(join('~', '.relavium', 'config.toml'));
    expect(load).toThrow('preferences.max_turns');
    expect(load).not.toThrow('suspended');
  });

  it('explains a global config that exceeds the size limit or is not a regular file', () => {
    writeFileSync(configPath, ' '.repeat(256 * 1024 + 1));
    expect(initial).toThrow('262144-byte config size limit');
    rmSync(configPath);
    mkdirSync(configPath);
    expect(initial).toThrow('not a regular file');
  });

  it('suspends on loss or invalid content and can recover only the last accepted set', () => {
    save('a.example', 'b.example');
    const owner = start();
    save('b.example');
    const first = owner.begin(cwd);
    for (const change of [
      () => rmSync(configPath),
      () => writeFileSync(configPath, 'broken-private ['),
      () => save('bad.internal'),
    ]) {
      change();
      try {
        owner.begin(cwd);
        expect.fail('failed reads must stop the build');
      } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        expect(error.filePath).toBe('');
        expect(error.message).not.toContain(home);
        expect(error.message).not.toContain('broken-private');
        expect(error.message).toContain('global');
        if (existsSync(configPath))
          expect(error.message).toContain('Chat HTTP access is suspended.');
      }
      expect(first.http.suspended()).toBe(true);
      expect(first.http.permits('https://b.example')).toBe(false);
      save('a.example', 'b.example');
      const next = owner.begin(cwd);
      expect(next.ignoredAddition).toBe(true);
      expect(first.http.domains()).toEqual(['b.example']);
      expect(first.http.permits('https://b.example')).toBe(true);
    }
    save();
    expect(owner.begin(cwd).ignoredAddition).toBe(false);
    save('b.example');
    expect(owner.begin(cwd).http.domains()).toEqual([]);
  });
  it('keeps an initially absent policy closed even after creation and detects later disappearance', () => {
    const owner = start();
    expect(owner.begin(cwd).http.domains()).toEqual([]);
    save('a.example');
    expect(owner.begin(home).ignoredAddition).toBe(true);
    rmSync(configPath);
    expect(() => owner.begin(cwd)).toThrow(ConfigError);
  });
  it.skipIf(process.platform === 'win32')(
    'follows intentional links, rejects dangling selections and dangling ancestors',
    () => {
      save('a.example', 'b.example');
      const file = join(home, 'one.toml');
      renameSync(configPath, file);
      symlinkSync(file, configPath);
      const owner = start();
      const first = owner.begin(cwd);
      rmSync(file);
      expect(initial).toThrow(ConfigError);
      expect(() => owner.begin(cwd)).toThrow(ConfigError);
      expect(first.http.suspended()).toBe(true);
      rmSync(configPath);
      writeFileSync(file, '[chat_http]\nallowed_domains=["b.example"]');
      symlinkSync(file, configPath);
      expect(owner.begin(cwd).http.domains()).toEqual(['b.example']);
      rmSync(configPath);
      symlinkSync(join(home, 'missing'), configPath);
      configPath = join(configPath, 'nested', 'config.toml');
      expect(initial).toThrow(ConfigError);
    },
  );
});
