import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { installerEnvironment, managedStage } from './installer.js';
import { editPreferences, readPreferences, withInstallClaim } from './preferences.js';

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-update-')));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

it('limits npm to the reviewed transport and script-policy inputs', () => {
  const env = installerEnvironment(
    {
      PATH: ['.', home, ''].join(delimiter),
      HTTPS_PROXY: 'proxy',
      'npm_config_ignore-scripts': 'true',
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
  expect(() => readPreferences(home)).toThrow('preferences');
});
