import { execFile as launch } from 'node:child_process';
import { chmod, mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

import {
  claimMacosProjectDirectory,
  type MacosProjectDirectoryLease,
} from '../fs-native-metadata.js';

const execFile = promisify(launch);
const loader = fileURLToPath(
  new URL('../../../../native/fs-metadata/runtime/loader.cjs', import.meta.url),
);

async function claimFromAnotherProcess(directory: string): Promise<string> {
  const { stdout } = await execFile(
    process.execPath,
    [
      '--eval',
      'const addon = require(process.argv[1]).loadFsMetadataAddon(); addon.claimMacosProjectDirectory(process.argv[2]).then((lease) => console.log(addon.releaseMacosProjectDirectory(lease) ? "claimed" : "release-failed"), () => console.log("refused"));',
      loader,
      directory,
    ],
    { timeout: 5_000, maxBuffer: 4096, cwd: directory, env: { PATH: '/usr/bin:/bin' } },
  );
  return stdout.trim();
}

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_MACOS_PROJECT_VOLUME'] !== '1')(
  'holds one native directory claim, joins its release, and refuses changed paths and permissions',
  async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'relavium-project-lease-'));
    const directory = join(root, 'project');
    const saved = join(root, 'saved');
    const alias = join(root, 'alias');
    const handles: MacosProjectDirectoryLease[] = [];
    const claim = async (): Promise<MacosProjectDirectoryLease> => {
      const handle = await claimMacosProjectDirectory(directory);
      if (handle === undefined) throw new Error('The managed macOS adapter was not available.');
      handles.push(handle);
      return handle;
    };
    try {
      await mkdir(directory, { mode: 0o700 });
      const first = await claim();
      expect(await first.recheck()).toBe(true);
      await expect(claim()).rejects.toThrow('project custody is unavailable');
      expect(await claimFromAnotherProcess(directory)).toBe('refused');
      const checking = first.recheck();
      const releasing = first.release();
      expect(await checking).toBe(false);
      await releasing;
      expect(await first.recheck()).toBe(false);
      expect(await claimFromAnotherProcess(directory)).toBe('claimed');

      const second = await claim();
      await chmod(directory, 0o750);
      expect(await second.recheck()).toBe(false);
      await chmod(directory, 0o700);
      expect(await second.recheck()).toBe(false);
      await second.release();

      const third = await claim();
      await rename(directory, saved);
      await mkdir(directory, { mode: 0o700 });
      expect(await third.recheck()).toBe(false);
      await symlink(saved, alias);
      await expect(claimMacosProjectDirectory(alias)).rejects.toThrow(
        'project custody is unavailable',
      );
    } finally {
      await Promise.all(handles.map((handle) => handle.release()));
      await rm(root, { recursive: true, force: true });
    }
  },
);
