import { lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { macosAttachmentIdentity } from './macos-managed-attachment.js';
import {
  withMacosManagedProjectOutcome,
  withMacosManagedProjectRecord,
  type MacosManagedProjectRecord,
} from './macos-managed-project-record.js';

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_MACOS_PROJECT_VOLUME'] !== '1')(
  'publishes and reopens only the enrolled project identity under its directory claim',
  async () => {
    const home = await mkdtemp(join(await realpath(tmpdir()), 'relavium-project-record-'));
    let prior: MacosManagedProjectRecord | undefined;
    try {
      const mount = join(home, 'mount');
      await mkdir(mount, { mode: 0o700 });
      const fixed = {
        source: '/disposable/source',
        revision: '1'.repeat(40),
        imageIdentity: '1:2:3',
        volumeUuid: 'd89a035a-02d7-4ea0-b266-818f3651973d',
        mount: {
          path: mount,
          parentIdentity: macosAttachmentIdentity(await lstat(home, { bigint: true })),
          directoryIdentity: macosAttachmentIdentity(await lstat(mount, { bigint: true })),
        },
      };
      await expect(
        withMacosManagedProjectRecord(home, 'demo', false, () => Promise.resolve(true)),
      ).resolves.toBeUndefined();
      const directory = await withMacosManagedProjectRecord(home, 'demo', true, async (record) => {
        prior = record;
        expect(await record.read()).toBeUndefined();
        await expect(
          record.enroll({ ...fixed, mount: { ...fixed.mount, directoryIdentity: '1:2:3' } }),
        ).rejects.toThrow('mount route is unavailable');
        const nestedParent = join(home, ...Array.from({ length: 32 }, () => 'nested'));
        const nested = join(nestedParent, 'mount');
        await mkdir(nested, { mode: 0o700, recursive: true });
        await expect(
          record.enroll({
            ...fixed,
            mount: {
              path: nested,
              parentIdentity: macosAttachmentIdentity(await lstat(nestedParent, { bigint: true })),
              directoryIdentity: macosAttachmentIdentity(await lstat(nested, { bigint: true })),
            },
          }),
        ).rejects.toThrow('mount route is unavailable');
        expect(await record.read()).toBeUndefined();
        const route = await record.openMountRoute?.(fixed.mount);
        if (route === undefined) throw new Error('Mount route custody unavailable');
        try {
          await expect(
            withMacosManagedProjectRecord(home, 'another', true, (other) => other.enroll(fixed)),
          ).rejects.toThrow('mount route is unavailable');
          expect(await route.recheck('unmounted')).toBe(true);
        } finally {
          route.release();
        }
        await record.enroll(fixed);
        await expect(record.enroll(fixed)).rejects.toThrow('enrollment is unavailable');
        expect(await record.read()).toMatchObject(fixed);
        return record.directory;
      });
      expect(directory).toBeDefined();
      if (directory === undefined || prior === undefined)
        throw new Error('Project record unavailable');
      await expect(prior.read()).rejects.toThrow('enrollment is unavailable');
      const saved = await withMacosManagedProjectRecord(home, 'demo', false, (record) =>
        record.read(),
      );
      expect(saved).toMatchObject(fixed);
      const outcome = await withMacosManagedProjectOutcome(home, 'demo', false, async (record) => {
        const value = await record.read();
        record.holdAttachment(() => Promise.reject(new Error('fixture release unresolved')));
        return value;
      });
      expect(outcome).toEqual({ value: saved, attachmentReleased: false, leaseReleased: true });
      await rename(directory, directory + '-old');
      await mkdir(directory, { mode: 0o700 });
      await writeFile(join(directory, 'enrollment.json'), JSON.stringify(saved), { mode: 0o600 });
      await expect(
        withMacosManagedProjectRecord(home, 'demo', false, (record) => record.read()),
      ).rejects.toThrow('enrollment is unavailable');
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);
