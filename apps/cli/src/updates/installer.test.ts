import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as state from '../instructions/owned-state.js';
import { installerEnvironment, managedStage, stageRelease } from './installer.js';
import {
  editNativePreferences,
  editPreferences,
  readNativePreferences,
  readPreferences,
  withInstallClaim,
} from './preferences.js';

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-update-')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

it('limits npm to the reviewed transport and script-policy inputs', () => {
  const env = installerEnvironment(
    {
      PATH: ['.', home, ''].join(delimiter),
      HTTPS_PROXY: 'proxy',
      'npm_config_ignore-scripts': 'true',
      'npm_config_allow-scripts': '',
      npm_config_userconfig: './policy',
      SSL_CERT_FILE: './root.crt',
      NPM_TOKEN: 'secret',
      NPM_CONFIG_REGISTRY: 'custom',
      NODE_OPTIONS: 'option',
      NODE_PATH: 'relative',
      NPM_CONFIG_CAFILE: 'config',
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
    },
    join(home, 'node'),
    home,
    home,
    { version: '0.2.0', integrity: 'fixture' },
  );
  expect(env).toMatchObject({ HTTPS_PROXY: 'proxy', npm_config_ignore_scripts: 'true' });
  expect(env['npm_config_allow_scripts']).toBe('');
  expect(env['npm_config_userconfig']).toBe(join(process.cwd(), 'policy'));
  expect(env['SSL_CERT_FILE']).toBe(join(process.cwd(), 'root.crt'));
  expect(env['PATH']?.split(delimiter)).toEqual([home, home]);
  for (const name of [
    'NPM_TOKEN',
    'NPM_CONFIG_REGISTRY',
    'NODE_OPTIONS',
    'NODE_PATH',
    'NPM_CONFIG_CAFILE',
    'NODE_TLS_REJECT_UNAUTHORIZED',
  ])
    expect(env[name]).toBeUndefined();
});
it.skipIf(process.platform === 'win32')('recognizes only the active website stage', () => {
  const bin = join(home, '.local', 'bin');
  mkdirSync(bin, { recursive: true });
  const stage = join(home, '.local', 'share', 'relavium-cli', 'install-a1b2c3');
  const entry = join(stage, 'node_modules', 'relavium', 'dist', 'index.js');
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, '.relavium-install'), '0.2.0\n');
  expect(managedStage(entry, home, false)).toBeUndefined();
  symlinkSync(join(stage, 'relavium.mjs'), join(bin, 'relavium'));
  expect(managedStage(entry, home, false)).toBe(stage);
  expect(managedStage(join(home, 'dist', 'index.js'), home, false)).toBeUndefined();
});
it('compares the Windows launcher with its own recorded copy', () => {
  const stage = join(home, 'npm', 'relavium-cli', 'install-a1b2c3');
  const entry = join(stage, 'node_modules', 'relavium', 'dist', 'index.js');
  mkdirSync(stage, { recursive: true });
  const cmd = String.raw`"%~dp0relavium-cli\install-a1b2c3\relavium.mjs"`;
  writeFileSync(join(stage, '.relavium-install'), cmd);
  writeFileSync(join(home, 'npm', 'relavium.cmd'), cmd);
  expect(managedStage(entry, home, true, home)).toBe(stage);
  writeFileSync(join(home, 'npm', 'relavium.cmd'), 'other');
  expect(managedStage(entry, home, true, home)).toBeUndefined();
});
it('persists preferences across owners and fails closed on unreadable state', async () => {
  expect(readPreferences(home)).toEqual({ mode: 'manual' });
  editPreferences(() => ({ mode: 'notify' }), home);
  expect(readPreferences(home).mode).toBe('notify');
  await withInstallClaim(async () => {
    await expect(withInstallClaim(() => Promise.resolve(1), home)).rejects.toThrow('busy');
    editPreferences(() => ({ mode: 'manual' }), home);
  }, home);
  writeFileSync(join(home, '.relavium', 'cli-updates.json'), '{"mode":"auto"}');
  expect(() => readPreferences(home)).toThrow('invalid-preferences');
});

it('distinguishes contention and removes the owned temp file on a failed append', () => {
  editPreferences(() => ({ mode: 'notify' }), home);
  editPreferences((before) => {
    expect(() => editPreferences(() => ({ mode: 'manual' }), home)).toThrow('busy');
    return before;
  }, home);
  const original = state.appendStateFile;
  vi.spyOn(state, 'appendStateFile').mockImplementation((file, stat, chunks) => {
    if (file.path.endsWith('.tmp')) throw new Error('simulated disk failure');
    return original(file, stat, chunks);
  });
  expect(() => editPreferences(() => ({ mode: 'manual' }), home)).toThrow('preferences');
  expect(readdirSync(join(home, '.relavium')).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  expect(readPreferences(home).mode).toBe('notify');
});

it('persists the optional native revision separately from npm failures', () => {
  editNativePreferences(() => ({ mode: 'manual', revision: 1 }), home);
  editPreferences(() => ({ mode: 'notify', failure: 'network' }), home);
  expect(readNativePreferences(home)).toEqual({ mode: 'manual', revision: 1 });
  expect(readPreferences(home)).toEqual({ mode: 'notify', failure: 'network' });
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    writeFileSync(
      join(home, '.relavium', 'cli-native-updates.json'),
      JSON.stringify({ mode: 'automatic', revision }),
    );
    expect(() => readNativePreferences(home)).toThrow('invalid-preferences');
  }
});

describe('website installer IPC with a real Node child', () => {
  const release = { version: '0.2.1', integrity: 'fixture' };
  const program = (action: string) => {
    vi.stubEnv('SUDO_USER', undefined);
    vi.stubEnv('NPM_TOKEN', 'private');
    vi.stubGlobal(
      process.platform === 'win32' ? '__RELAVIUM_INSTALL_WINDOWS__' : '__RELAVIUM_INSTALL_UNIX__',
      [
        "const fs = require('node:fs')",
        'const write = (file, text) => fs.writeFileSync(file, text)',
        'if (process.env.NPM_TOKEN) process.exit(2)',
        "process.once('disconnect', () => { write('disconnected', 'yes'); process.exit(0) })",
        "process.once('message', value => { write('reply', value); process.disconnect() })",
        "write('request', process.env.RELAVIUM_UPDATE_REQUEST)",
        action,
      ].join('\n'),
    );
  };
  const read = (name: string) => readFileSync(join(home, name), 'utf8');
  it('sends activate only on ready with fresh authority and unchanged ownership', async () => {
    program("process.send('ready')");
    const authorized = vi.fn(() => true);
    await stageRelease(release, undefined, authorized, () => home);
    expect(authorized).toHaveBeenCalledTimes(2);
    expect(JSON.parse(read('request'))).toEqual({ ...release, stage: home });
    expect(read('reply')).toBe('activate');
  });
  it.each(['mode', 'stage', 'unreadable', 'unexpected'])(
    'disconnects without activation after %s changes',
    async (reason) => {
      program(reason === 'unexpected' ? "process.send('wrong')" : "process.send('ready')");
      const locate = vi
        .fn(() => (reason === 'stage' ? join(home, 'other') : home))
        .mockReturnValueOnce(home);
      const authorized = vi
        .fn(() => {
          if (reason === 'unreadable') throw new Error('no permission');
          return reason !== 'mode';
        })
        .mockReturnValueOnce(true);
      await expect(stageRelease(release, undefined, authorized, locate)).rejects.toThrow('changed');
      expect(read('disconnected')).toBe('yes');
      expect(existsSync(join(home, 'reply'))).toBe(false);
    },
  );
  it('rejects zero exit without ready and refuses aborted or elevated launches', async () => {
    program('process.exit(0)');
    const run = (signal?: AbortSignal) =>
      stageRelease(
        release,
        signal,
        () => true,
        () => home,
      );
    await expect(run(AbortSignal.abort())).rejects.toThrow('cancelled');
    vi.stubEnv('SUDO_USER', 'other');
    await expect(run()).rejects.toThrow('changed');
    expect(existsSync(join(home, 'request'))).toBe(false);
    vi.stubEnv('SUDO_USER', undefined);
    await expect(run()).rejects.toThrow('installer');
  });
  it.each(['abort', 'timeout'])('waits for the child to exit after %s', async (reason) => {
    program('');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const controller = new AbortController();
    const result = expect(
      stageRelease(
        release,
        controller.signal,
        () => true,
        () => home,
      ),
    ).rejects.toThrow(reason === 'abort' ? 'cancelled' : 'installer');
    await vi.waitFor(() => expect(existsSync(join(home, 'request'))).toBe(true));
    if (reason === 'abort') controller.abort();
    else await vi.advanceTimersByTimeAsync(600_000);
    await result;
    expect(read('disconnected')).toBe('yes');
    expect(existsSync(join(home, 'reply'))).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
