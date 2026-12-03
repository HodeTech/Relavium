import { chmod, mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import {
  claimMacosProjectDirectory,
  type MacosProjectDirectoryLease,
} from '../fs-native-metadata.js';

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
      const checking = first.recheck();
      const releasing = first.release();
      expect(await checking).toBe(false);
      await releasing;
      expect(await first.recheck()).toBe(false);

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
