import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { preparePreferenceRestore } from './write.js';

it.skipIf(process.platform !== 'darwin')(
  'refuses recovery storage that could grant access through an inherited ACL',
  async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-recovery-macos-'));
    try {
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
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
