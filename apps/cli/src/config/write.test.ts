import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GlobalConfigSchema, type GlobalConfig } from '@relavium/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';

import { ConfigError } from './errors.js';
import { loadConfigFile, MAX_CONFIG_BYTES } from './load.js';
import { RetainedConfigRecoveryError } from './recovery.js';
import {
  globalConfigPath,
  prepareDefaultChatMode,
  prepareChatModeHintShown,
  prepareFirstRunSetupSkipped,
  prepareKeychainUnavailableAcknowledged,
  prepareGlobalPreferences,
  prepareOperatorSetting,
  preparePreferenceRestore,
  prepareStandardEnvKeyConsent,
  prepareTurnLimitPreferences,
  writeFileAtomic,
  writeGlobalDefaultModel,
  writeGlobalPreferences,
} from './write.js';

/** Read the global config back through the SAME validating loader the rest of the CLI uses. */
function readBack(home: string): GlobalConfig | undefined {
  return loadConfigFile<GlobalConfig>(globalConfigPath(home), GlobalConfigSchema);
}

describe('writeGlobalDefaultModel', () => {
  let home: string;
  beforeAll(preparePermissionState);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-write-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('refuses a prepared write after another writer changes the existing config', () => {
    writeGlobalDefaultModel('before', home);
    const pending = prepareGlobalPreferences({ reasoningEffort: 'high' }, home);
    writeGlobalDefaultModel('winner', home);
    expect(() => pending.publish()).toThrow('changed before writing');
    expect(readBack(home)?.preferences).toEqual({ default_model: 'winner' });
  });

  it('rejects a modified staging file and preserves the original config', () => {
    const path = join(home, 'operator.toml');
    writeFileSync(path, '[preferences]\nmouse = false\n');
    expect(() =>
      writeFileAtomic(home, path, '[preferences]\nmouse = true\n', () => {
        const entry = readdirSync(home).find((name) => name.endsWith('.tmp'));
        if (entry === undefined) throw new Error('Missing staged config');
        writeFileSync(join(home, entry), '[preferences]\nmouse = 13\n');
      }),
    ).toThrow('changed before writing');
    expect(readFileSync(path, 'utf8')).toContain('mouse = false');
  });

  it('refuses a same-length edit at final admission', () => {
    writeGlobalDefaultModel('first', home);
    const pending = prepareGlobalPreferences({ reasoningEffort: 'high' }, home);
    let assertions = 0;
    expect(() =>
      pending.publish(() => {
        if (++assertions === 2) {
          const target = globalConfigPath(home);
          writeFileSync(target, readFileSync(target, 'utf8').replace('first', 'other'));
        }
      }),
    ).toThrow('changed before writing');
    expect(readBack(home)?.preferences).toEqual({ default_model: 'other' });
  });

  it('refuses a file created after preparation admitted an absent target', () => {
    const target = join(home, 'operator.toml');
    const pending = prepareGlobalPreferences({ reasoningEffort: 'high' }, home, target);
    const winner = '[preferences]\nmouse = false\n';
    writeFileSync(target, winner);
    expect(() => pending.publish()).toThrow('changed before writing');
    expect(readFileSync(target, 'utf8')).toBe(winner);
  });

  it.each(['removed', 'replaced'] as const)('refuses when the admitted target was %s', (action) => {
    const target = join(home, 'operator.toml');
    const text = '[preferences]\nmouse = false\n';
    writeFileSync(target, text);
    const pending = prepareGlobalPreferences({ reasoningEffort: 'high' }, home, target);
    if (action === 'removed') rmSync(target);
    else {
      const replacement = join(home, 'replacement.toml');
      writeFileSync(replacement, text);
      renameSync(replacement, target);
    }
    expect(() => pending.publish()).toThrow('changed before writing');
    if (action === 'removed') expect(existsSync(target)).toBe(false);
    else expect(readFileSync(target, 'utf8')).toBe(text);
  });

  it.skipIf(process.platform === 'win32')('refuses a target replaced by a symlink', () => {
    const target = join(home, 'operator.toml');
    const other = join(home, 'other.toml');
    const text = '[preferences]\nmouse = false\n';
    writeFileSync(target, text);
    writeFileSync(other, text);
    const pending = prepareGlobalPreferences({ reasoningEffort: 'high' }, home, target);
    rmSync(target);
    symlinkSync(other, target);
    expect(() => pending.publish()).toThrow('symbolic link');
    expect(readFileSync(other, 'utf8')).toBe(text);
  });

  it.each(['ask', 'malformed'] as const)(
    'observes %s when a retained writer detects a conflict before rename',
    (replacement) => {
      const target = join(home, 'operator.toml');
      const observer = { observed: vi.fn(), failed: vi.fn() };
      writeFileSync(target, '[preferences]\ndefault_mode = "auto"\n');
      const pending = prepareGlobalPreferences({ reasoningEffort: 'high' }, home, target, observer);
      let admissions = 0;
      expect(() =>
        pending.publish(() => {
          if (++admissions === 2)
            writeFileSync(
              target,
              replacement === 'ask' ? '[preferences]\ndefault_mode = "ask"\n' : '[invalid',
            );
        }),
      ).toThrow('changed before writing');
      if (replacement === 'ask') {
        expect(observer.observed.mock.calls, 'W2_STARTUP_WRITER_REVISION_OBSERVATION').toEqual([
          ['auto'],
          ['ask'],
        ]);
        expect(observer.failed).not.toHaveBeenCalled();
      } else
        expect(observer.failed, 'W2_STARTUP_WRITER_REVISION_OBSERVATION').toHaveBeenCalledOnce();
      expect(readdirSync(home)).toEqual(['operator.toml']);
    },
  );

  it('refuses to publish a config whose UTF-8 bytes would exceed the loader limit', () => {
    const configPath = join(home, 'operator.toml');
    const skeleton = '[preferences]\ndefault_model = ""\n';
    const remaining = MAX_CONFIG_BYTES - Buffer.byteLength(skeleton);
    const model = 'é'.repeat(Math.floor(remaining / 2)) + 'a'.repeat(remaining % 2);
    const original = skeleton.replace('""', `"${model}"`);
    writeFileSync(configPath, original, { mode: 0o600 });
    expect(Buffer.byteLength(original)).toBe(MAX_CONFIG_BYTES);
    expect(loadConfigFile(configPath, GlobalConfigSchema)?.preferences?.default_model).toBe(model);
    expect(() =>
      prepareOperatorSetting('preferences.mouse', false, { cwd: home, home, configPath }),
    ).toThrow('would exceed the');
    expect(readFileSync(configPath, 'utf8')).toBe(original);
    expect(readdirSync(home)).toEqual(['operator.toml']);
  });

  it('sets and clears individual limit preferences atomically in --config', () => {
    const configPath = join(home, 'operator.toml');
    const observer = { observed: vi.fn(), failed: vi.fn() };
    const options = { cwd: home, home, configPath, observer };
    writeFileSync(configPath, '[preferences]\ntheme = "dark"\nmax_turns = 75\n');
    const prepared = prepareTurnLimitPreferences(
      { max_turns: null, max_tool_turns: 24, checkpoint_tool_turns: 8 },
      options,
    );
    expect(prepared.rewriteNeeded).toBe(true);
    expect(observer.observed).toHaveBeenCalledExactlyOnceWith('ask');
    expect(readFileSync(configPath, 'utf8')).toContain('max_turns = 75');
    prepared.publish();
    expect(loadConfigFile(configPath, GlobalConfigSchema)?.preferences).toEqual({
      theme: 'dark',
      max_tool_turns: 24,
      checkpoint_tool_turns: 8,
    });
    expect(existsSync(globalConfigPath(home))).toBe(false);
    writeFileSync(configPath, '[preferences\n');
    expect(() => prepareTurnLimitPreferences({ max_turns: 20 }, options)).toThrow(ConfigError);
    expect(observer.failed).toHaveBeenCalledOnce();
  });

  it('refuses a limit save that would invalidate the current repository', () => {
    const cwd = join(home, 'project');
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[chat]\nmax_turns = 50\n');
    writeGlobalDefaultModel('local-default', home);
    const original = readFileSync(globalConfigPath(home), 'utf8');
    expect(() => prepareTurnLimitPreferences({ max_turns: 49 }, { cwd, home })).toThrow(
      'above this machine',
    );
    expect(() => prepareTurnLimitPreferences({ max_tool_turns: 0 }, { cwd, home })).toThrow(
      'must be an integer from 1 to 256',
    );
    expect(readFileSync(globalConfigPath(home), 'utf8')).toBe(original);
  });

  it('refuses an explicit operator target that is also a discovered repository layer', () => {
    const cwd = join(home, 'project');
    const dir = join(cwd, '.relavium');
    mkdirSync(dir, { recursive: true });
    const configPath = join(dir, 'project.toml');
    writeFileSync(configPath, '# valid for both schemas\n');
    expect(() =>
      prepareOperatorSetting('preferences.mouse', false, { cwd, home, configPath }),
    ).toThrow('Discovered repository layers are read-only.');
    expect(() =>
      prepareGlobalPreferences({ defaultModel: 'operator' }, home, configPath, undefined, cwd),
    ).toThrow('Discovered repository layers are read-only.');
    expect(() => prepareDefaultChatMode('plan', home, configPath, undefined, cwd)).toThrow(
      'Discovered repository layers are read-only.',
    );
    const automaticWrites = [
      () => prepareChatModeHintShown(home, configPath, undefined, cwd),
      () => prepareFirstRunSetupSkipped(home, configPath, undefined, cwd),
      () => prepareStandardEnvKeyConsent('anthropic', home, configPath, undefined, cwd),
      () => prepareKeychainUnavailableAcknowledged(true, home, configPath, undefined, cwd),
      () =>
        prepareGlobalPreferences({ defaultModel: 'm' }, home, configPath, undefined, [home, cwd]),
    ];
    for (const prepare of automaticWrites)
      expect(prepare).toThrow('Discovered repository layers are read-only.');
    expect(readFileSync(configPath, 'utf8')).toBe('# valid for both schemas\n');
  });

  it.each(['PROJECT.toml', 'Workspace.toml.'])(
    'reserves missing repository layer alias %s',
    (name) => {
      const cwd = join(home, 'project');
      const dir = join(cwd, '.relavium');
      mkdirSync(dir, { recursive: true });
      const configPath = join(dir, name);
      expect(() =>
        prepareOperatorSetting('preferences.mouse', false, { cwd, home, configPath }),
      ).toThrow('Discovered repository layers are read-only.');
      expect(readdirSync(dir)).toEqual([]);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'protects a layer discovered from the canonical side of a working-directory alias',
    () => {
      const workspace = join(home, 'workspace');
      const cwd = join(home, 'launcher', 'entry');
      mkdirSync(join(workspace, '.relavium'), { recursive: true });
      mkdirSync(join(workspace, 'child'));
      mkdirSync(join(home, 'launcher', '.relavium'), { recursive: true });
      symlinkSync(join(workspace, 'child'), cwd);
      const configPath = join(workspace, '.relavium', 'project.toml');
      expect(() =>
        prepareOperatorSetting('preferences.mouse', false, { cwd, home, configPath }),
      ).toThrow('Discovered repository layers are read-only.');
      expect(existsSync(configPath)).toBe(false);
    },
  );

  it('rechecks the repository constraints after a preference was prepared', () => {
    const cwd = join(home, 'project');
    const dir = join(cwd, '.relavium');
    mkdirSync(dir, { recursive: true });
    const pending = prepareOperatorSetting('preferences.max_turns', 30, { cwd, home });
    writeFileSync(join(dir, 'workspace.toml'), '[chat]\nmax_turns = 60\n');
    expect(() => pending.publish()).toThrow('above this machine');
    expect(readBack(home)).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'restores only editable preferences and preserves the exact input in protected operator storage',
    () => {
      const configPath = join(home, 'operator.toml');
      const original =
        '# Keep my comment\r\n[preferences]\r\nmax_turns = 40\r\nmouse = false\r\ndefault_mode = "ask"\r\n' +
        'default_model = "keep-me"\r\n[instructions]\r\nenabled = false\r\nextra_files = ["guide.md"]\r\n';
      writeFileSync(configPath, original);
      const prepared = preparePreferenceRestore({ cwd: home, home, configPath });
      expect(prepared.removals.map(({ row }) => row.name)).toEqual([
        'max_turns',
        'mouse',
        'enabled',
      ]);
      expect(readdirSync(home)).toEqual(['operator.toml']);
      const { recoveryPath } = prepared.publish();
      expect(recoveryPath).toBeDefined();
      if (recoveryPath === undefined) throw new Error('Expected a recovery copy');
      expect(readFileSync(recoveryPath, 'utf8')).toBe(original);
      if (process.platform !== 'win32') expect(statSync(recoveryPath).mode & 0o777).toBe(0o600);
      expect(loadConfigFile(configPath, GlobalConfigSchema)).toEqual({
        preferences: { default_mode: 'ask', default_model: 'keep-me' },
        instructions: { extra_files: ['guide.md'] },
      });
      const noChange = preparePreferenceRestore({ cwd: home, home, configPath });
      expect(noChange.removals).toEqual([]);
      expect(noChange.publish().recoveryPath).toBeUndefined();
      expect(readdirSync(join(home, '.relavium', 'settings-recovery'))).toHaveLength(1);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'rechecks the file after creating the recovery copy and retains the original bytes',
    () => {
      const target = join(home, 'operator.toml');
      const original = '[preferences]\nmax_turns = 40\n';
      const edited = '[preferences]\nmax_turns = 50\n';
      writeFileSync(target, original);
      const prepared = preparePreferenceRestore({ cwd: home, home, configPath: target });
      const recovery = join(home, '.relavium', 'settings-recovery');
      expect(() =>
        prepared.publish(() => {
          if (existsSync(recovery)) writeFileSync(target, edited);
        }),
      ).toThrow(RetainedConfigRecoveryError);
      expect(readFileSync(target, 'utf8')).toBe(edited);
      const copies = readdirSync(recovery);
      expect(copies).toHaveLength(1);
      expect(readFileSync(join(recovery, copies[0] ?? ''), 'utf8')).toBe(original);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'refuses the reset when the private recovery directory is unusable',
    () => {
      const target = join(home, 'operator.toml');
      mkdirSync(join(home, '.relavium'));
      const blocker = join(home, '.relavium', 'settings-recovery');
      writeFileSync(blocker, 'keep');
      const original = '[preferences]\nmouse = false\n';
      writeFileSync(target, original);
      const prepared = preparePreferenceRestore({ cwd: home, home, configPath: target });
      expect(() => prepared.publish()).toThrow('Could not verify a private recovery copy');
      expect(readFileSync(target, 'utf8')).toBe(original);
      expect(readFileSync(blocker, 'utf8')).toBe('keep');
      expect(readdirSync(home).sort()).toEqual(['.relavium', 'operator.toml']);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'refuses to publish after the admitted recovery copy goes missing',
    () => {
      const configPath = join(home, 'operator.toml');
      const original = '[preferences]\nmouse = false\n';
      writeFileSync(configPath, original);
      const recovery = join(home, '.relavium', 'settings-recovery');
      const prepared = preparePreferenceRestore({ cwd: home, home, configPath });
      expect(() =>
        prepared.publish(() => {
          if (!existsSync(recovery)) return;
          for (const file of readdirSync(recovery)) rmSync(join(recovery, file));
        }),
      ).toThrow('Could not verify a private recovery copy');
      expect(readFileSync(configPath, 'utf8')).toBe(original);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'binds the effective repository cap to the reviewed result',
    () => {
      const cwd = join(home, 'project');
      const configPath = join(home, 'operator.toml');
      mkdirSync(join(cwd, '.relavium'), { recursive: true });
      const workspace = join(cwd, '.relavium', 'workspace.toml');
      writeFileSync(workspace, '[chat]\nmax_turns = 10\n');
      writeFileSync(configPath, '[preferences]\nmax_turns = 20\n');
      const prepared = preparePreferenceRestore({ cwd, home, configPath });
      expect(prepared.removals).toMatchObject([
        { previous: 20, effective: 10, source: 'Workspace' },
      ]);
      writeFileSync(workspace, '[chat]\nmax_turns = 11\n');
      expect(() => prepared.publish()).toThrow('Repository settings changed');
      expect(readFileSync(configPath, 'utf8')).toContain('max_turns = 20');
      expect(existsSync(join(home, '.relavium', 'settings-recovery'))).toBe(false);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'refuses a read-only file even when its directory is writable',
    () => {
      const configPath = join(home, 'operator.toml');
      const original = '[preferences]\nmouse = false\n';
      writeFileSync(configPath, original);
      chmodSync(configPath, 0o400);
      expect(() => preparePreferenceRestore({ cwd: home, home, configPath })).toThrow(
        'No preferences were reset',
      );
      expect(readFileSync(configPath, 'utf8')).toBe(original);
      expect(readdirSync(home)).toEqual(['operator.toml']);
    },
  );

  it.skipIf(process.platform !== 'darwin')(
    'refuses recovery storage that could grant access through an inherited ACL',
    () => {
      const configPath = join(home, 'operator.toml');
      const original = '[preferences]\nmouse = false\n';
      writeFileSync(configPath, original);
      const directory = join(home, '.relavium', 'settings-recovery');
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      execFileSync('/bin/chmod', [
        '+a',
        'everyone allow read,execute,file_inherit,directory_inherit',
        directory,
      ]);
      const prepared = preparePreferenceRestore({ cwd: home, home, configPath });
      expect(() => prepared.publish()).toThrow('Could not verify a private recovery copy');
      expect(readFileSync(configPath, 'utf8')).toBe(original);
      expect(readdirSync(directory)).toEqual([]);
    },
  );

  it('reports repository observations without treating a refused proposal as a read fault', () => {
    const cwd = join(home, 'project');
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    const project = join(cwd, '.relavium', 'project.toml');
    const observer = { observed: vi.fn(), failed: vi.fn() };
    const options = { cwd, home, observer };
    prepareDefaultChatMode('auto', home).publish();
    writeFileSync(project, '[chat]\ndefault_mode = "ask"\nmax_turns = 50\n');
    expect(() => prepareTurnLimitPreferences({ max_turns: 49 }, options)).toThrow(
      'above this machine',
    );
    expect(observer.observed.mock.calls).toEqual([['auto'], ['ask']]);
    expect(observer.failed).not.toHaveBeenCalled();
    writeFileSync(project, '[chat\n');
    expect(() => prepareTurnLimitPreferences({ max_turns: 50 }, options)).toThrow(ConfigError);
    expect(observer.failed).toHaveBeenCalledOnce();
  });

  it('creates ~/.relavium/config.toml with [preferences].default_model on a fresh home (round-trip)', () => {
    writeGlobalDefaultModel('claude-sonnet-4-6', home);
    expect(readBack(home)).toEqual({ preferences: { default_model: 'claude-sonnet-4-6' } });
  });

  it('persists [preferences].default_provider alongside default_model, round-tripping both (ADR-0059)', () => {
    // The provider is persisted at pick time so the next chat over an id the prefix cannot place still resolves.
    writeGlobalPreferences({ defaultModel: 'chat-latest', defaultProvider: 'openai' }, home);
    expect(readBack(home)).toEqual({
      preferences: { default_model: 'chat-latest', default_provider: 'openai' },
    });
  });

  it('preserves every other config key (update_channel, theme, mcp_servers) — merges only default_model', () => {
    // Seed an existing, valid global config carrying unrelated keys the write must NOT drop.
    mkdirSync(globalDir(home), { recursive: true });
    writeFileSync(
      globalConfigPath(home),
      [
        'update_channel = "beta"',
        '[preferences]',
        'theme = "dark"',
        '[[mcp_servers]]',
        'name = "fs"',
        'transport = "stdio"',
        'command = "some-cmd"',
        '',
      ].join('\n'),
    );

    writeGlobalDefaultModel('gpt-4o', home);

    expect(readBack(home)).toEqual({
      update_channel: 'beta',
      preferences: { theme: 'dark', default_model: 'gpt-4o' },
      mcp_servers: [{ name: 'fs', transport: 'stdio', command: 'some-cmd' }],
    });
  });

  it('writes to an explicit targetPath (the --config override), leaving ~/.relavium untouched', () => {
    const explicit = join(home, 'custom-config.toml');
    writeGlobalDefaultModel('gpt-4o', home, explicit);
    // The explicit file received the write (round-trips)...
    expect(loadConfigFile<GlobalConfig>(explicit, GlobalConfigSchema)).toEqual({
      preferences: { default_model: 'gpt-4o' },
    });
    // ...and the canonical ~/.relavium/config.toml was NOT created (the write targeted the override file only).
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('preserves keys and writes 0600 when targeting an explicit --config path', () => {
    const explicit = join(home, 'custom.toml');
    writeFileSync(explicit, 'update_channel = "beta"\n[preferences]\ntheme = "dark"\n');
    writeGlobalDefaultModel('m', home, explicit);
    expect(loadConfigFile<GlobalConfig>(explicit, GlobalConfigSchema)).toEqual({
      update_channel: 'beta',
      preferences: { theme: 'dark', default_model: 'm' },
    });
    if (process.platform !== 'win32') {
      expect(statSync(explicit).mode & 0o777).toBe(0o600); // atomic-write owner-only mode holds for either target
    }
  });

  it('overwrites an existing default_model in place (last write wins)', () => {
    writeGlobalDefaultModel('first-model', home);
    writeGlobalDefaultModel('second-model', home);
    expect(readBack(home)?.preferences?.default_model).toBe('second-model');
  });

  it('emits only schema keys — a secret could never be written (no api_key field exists to set)', () => {
    writeGlobalDefaultModel('a-model', home);
    const text = readFileSync(globalConfigPath(home), 'utf8');
    // Structural guarantee (the typed setter): the emitted TOML mentions only the model, no key-ish token.
    expect(text).toContain('default_model');
    expect(text).toContain('a-model');
    expect(text.toLowerCase()).not.toContain('api_key');
    expect(text.toLowerCase()).not.toContain('secret');
    // And it re-parses cleanly (strict schema) — no stray key slipped in.
    expect(() => readBack(home)).not.toThrow();
  });

  it('writes the file 0600 inside the 0700 directory (owner-only at rest)', () => {
    if (process.platform === 'win32') return; // POSIX mode bits do not apply on Windows
    writeGlobalDefaultModel('a-model', home);
    expect(statSync(globalConfigPath(home)).mode & 0o777).toBe(0o600);
    expect(statSync(globalDir(home)).mode & 0o777).toBe(0o700);
  });

  it('leaves no temp file behind after a successful write (the temp is renamed, not orphaned)', () => {
    writeGlobalDefaultModel('a-model', home);
    const leftovers = readdirSync(globalDir(home)).filter((name) => name.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
  });

  it('cleans up the temp file (the catch path) when the atomic rename fails', () => {
    const dir = globalDir(home);
    mkdirSync(dir, { recursive: true });
    // Force the rename to fail deterministically: renameSync(tempFile, target) where `target` is a DIRECTORY ⇒
    // EISDIR. This exercises writeFileAtomic's catch path (temp created + fsync'd, THEN rename throws) — proving
    // the temp is unlinked (delete the `unlinkSync(tmp)` in write.ts and this test fails on an orphaned .tmp).
    const target = join(dir, 'config.toml');
    mkdirSync(target, { recursive: true });
    expect(() => writeFileAtomic(dir, target, 'update_channel = "stable"\n')).toThrow(ConfigError);
    const leftovers = readdirSync(dir).filter((name) => name.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
  });

  it('round-trips the tricky mcp_servers shapes (args array + env sub-table + a second network server) untouched', () => {
    // The round-trip risk lives in the nested shapes (args arrays, env sub-tables) — not the flat command case.
    // Seed them, write only default_model, and assert the whole config survives the serialize→reparse cycle.
    mkdirSync(globalDir(home), { recursive: true });
    writeFileSync(
      globalConfigPath(home),
      [
        '[preferences]',
        'theme = "light"',
        '[[mcp_servers]]',
        'name = "fs"',
        'transport = "stdio"',
        'command = "npx server-filesystem"',
        'args = ["--root", "/tmp"]',
        '[mcp_servers.env]',
        'TOKEN = "{{secrets.gh}}"',
        '[[mcp_servers]]',
        'name = "web"',
        'transport = "http"',
        'url = "https://example.com/mcp"',
        '',
      ].join('\n'),
    );

    writeGlobalDefaultModel('a-model', home);

    expect(readBack(home)).toEqual({
      preferences: { theme: 'light', default_model: 'a-model' },
      mcp_servers: [
        {
          name: 'fs',
          transport: 'stdio',
          command: 'npx server-filesystem',
          args: ['--root', '/tmp'],
          env: { TOKEN: '{{secrets.gh}}' },
        },
        { name: 'web', transport: 'http', url: 'https://example.com/mcp' },
      ],
    });
  });

  it('refuses to write (throws, never creates the file) when the model serializes to non-round-tripping TOML', () => {
    // A lone UTF-16 surrogate is a valid JS string (so it passes schema validation) but stringifies to an
    // invalid TOML escape that parseToml rejects. The round-trip self-check (ADR-0063 §3) must catch it BEFORE
    // the atomic rename, so config.toml is never created. This is the exact guarantee the hardening added —
    // WITHOUT this test, silently dropping the verifyRoundTrips() call would still pass the whole suite.
    let thrown: unknown;
    try {
      writeGlobalDefaultModel('sentinel:\uD800:model', home);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    if (thrown instanceof ConfigError) {
      expect(thrown.message).not.toContain('sentinel:'); // value-free message (no echoed model value)
    }
    // The atomic contract: a rejected write leaves no target and no orphan temp.
    expect(existsSync(globalConfigPath(home))).toBe(false);
    expect(
      existsSync(globalDir(home))
        ? readdirSync(globalDir(home)).filter((name) => name.endsWith('.tmp'))
        : [],
    ).toEqual([]);
  });

  it('throws a ConfigError rather than clobbering a malformed existing config', () => {
    mkdirSync(globalDir(home), { recursive: true });
    const target = globalConfigPath(home);
    writeFileSync(target, 'this is = = not valid toml');
    let thrown: unknown;
    try {
      writeGlobalDefaultModel('a-model', home);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    // The user's broken file is untouched — we refuse to overwrite it.
    expect(readFileSync(target, 'utf8')).toBe('this is = = not valid toml');
  });

  it('never echoes the model value or a config value in a schema-error message (hygiene)', () => {
    // An existing config with a stray key makes the LOAD (via loadConfigFile) throw; assert the message is value-free.
    mkdirSync(globalDir(home), { recursive: true });
    writeFileSync(globalConfigPath(home), 'stray_key' + ' = "leak-me-please"\n');
    let thrown: unknown;
    try {
      writeGlobalDefaultModel('the-new-model', home);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    if (thrown instanceof ConfigError) {
      expect(thrown.message).not.toContain('leak-me-please');
      expect(thrown.message).not.toContain('the-new-model');
    }
  });
});

describe('writeGlobalPreferences (ADR-0066 §6 — the /models effort sub-step write)', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-write-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('writes [preferences].reasoning_effort alone (round-trip)', () => {
    writeGlobalPreferences({ reasoningEffort: 'high' }, home);
    expect(readBack(home)).toEqual({ preferences: { reasoning_effort: 'high' } });
  });

  it('writes default_model AND reasoning_effort together in one atomic write', () => {
    writeGlobalPreferences({ defaultModel: 'deepseek-v4-flash', reasoningEffort: 'max' }, home);
    expect(readBack(home)).toEqual({
      preferences: { default_model: 'deepseek-v4-flash', reasoning_effort: 'max' },
    });
  });

  it('a model-only write PRESERVES an existing reasoning_effort (partial merge — an absent field is unchanged)', () => {
    // Seed a prior effort default, then write only the model — the effort must survive (the ADR-0066 §6 partial-merge
    // guarantee, so setting a model in the picker never silently clears the user's effort preference).
    writeGlobalPreferences({ reasoningEffort: 'low' }, home);
    writeGlobalPreferences({ defaultModel: 'gpt-4o' }, home);
    expect(readBack(home)).toEqual({
      preferences: { reasoning_effort: 'low', default_model: 'gpt-4o' },
    });
  });

  it('an invalid tier is rejected by the schema round-trip (value-free ConfigError), file untouched', () => {
    // The typed setter only accepts a `ReasoningEffort`, but a cast-through would fail the strict re-validation
    // rather than reach disk — pin that the schema is the guard (ADR-0063 §3), not the caller's discipline.
    expect(() => writeGlobalPreferences({ reasoningEffort: 'ludicrous' as never }, home)).toThrow(
      ConfigError,
    );
    expect(existsSync(globalConfigPath(home))).toBe(false); // nothing written on a rejected value
  });
});

describe('globalConfigPath', () => {
  it('is ~/.relavium/config.toml under the given home', () => {
    const home = '/some/home';
    expect(globalConfigPath(home)).toBe(join(home, '.relavium', 'config.toml'));
  });
});

/** `~/.relavium` — local mirror of the path helper so tests don't reach into paths.ts internals. */
function globalDir(home: string): string {
  return join(home, '.relavium');
}
