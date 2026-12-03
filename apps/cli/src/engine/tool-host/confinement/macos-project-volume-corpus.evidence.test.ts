import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { TextDecoder } from 'node:util';
import { expect, it } from 'vitest';
import { z } from 'zod';

import { createNodeFsCapability } from '../fs.js';

const fixture = process.env['RELAVIUM_MACOS_CORPUS_PUBLICATION'];
const cases = [
  ['V02', 'out.txt'],
  ['V16', 'Cargo.lock'],
  ['V17', 'Cargo.lock'],
] as const;

const attachmentReport = z.object({
  images: z.array(
    z.object({
      'image-path': z.string(),
      'system-entities': z.array(
        z.object({ 'dev-entry': z.string(), 'mount-point': z.string().optional() }),
      ),
    }),
  ),
});
const mountReport = z.object({
  DeviceIdentifier: z.string().regex(/^disk\d+s\d+$/u),
  FilesystemType: z.literal('apfs'),
  VolumeUUID: z.string().uuid(),
});

function stamp(file: { dev: bigint; ino: bigint; birthtimeNs: bigint }): string {
  return `${file.dev}:${file.ino}:${file.birthtimeNs}`;
}

it.skipIf(process.platform !== 'darwin' || fixture === undefined)(
  'publishes the closed set of ordinary text outputs from a disposable managed workload cohort',
  async () => {
    if (fixture === undefined) throw new Error('A disposable fixture path is required.');
    const root = await realpath(fixture);
    // Keep this bridge confined to the explicitly prepared, private local prototype.
    expect(dirname(root)).toBe('/private/tmp');
    expect(basename(root)).toMatch(/^relavium-managed-corpus\.[A-Za-z0-9]+$/u);
    const owner = await lstat(root, { bigint: true });
    expect(owner.isDirectory()).toBe(true);
    expect(owner.uid).toBe(BigInt(process.getuid?.() ?? -1));
    expect(owner.mode & 0o777n).toBe(0o700n);
    const mount = join(root, 'mounted');
    const image = join(root, 'cohort.sparseimage');
    const imageHandle = await open(
      image,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const mounted = await lstat(mount, { bigint: true });
      expect(mounted.isDirectory()).toBe(true);
      expect(mounted.dev).not.toBe(owner.dev);
      const backing = await imageHandle.stat({ bigint: true });
      expect(backing.isFile() && backing.nlink === 1n).toBe(true);
      expect(backing.dev).toBe(owner.dev);
      expect(backing.uid).toBe(owner.uid);
      const run = (program: string, args: readonly string[], input?: string) =>
        execFileSync(program, args, {
          cwd: root,
          env: { LANG: 'C', PATH: '/usr/bin:/bin' },
          timeout: 8_000,
          maxBuffer: 131_072,
          encoding: 'utf8',
          input,
        });
      const decodePlist = (value: string): unknown =>
        JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', '-'], value));
      const volume = mountReport.parse(
        decodePlist(run('/usr/sbin/diskutil', ['info', '-plist', mount])),
      );
      const attached = attachmentReport.parse(
        decodePlist(run('/usr/bin/hdiutil', ['info', '-plist'])),
      );
      const ownerRows = attached.images
        .filter((entry) => entry['image-path'] === image)
        .flatMap((entry) => entry['system-entities'])
        .filter((entry) => entry['mount-point'] === mount);
      expect(ownerRows).toHaveLength(1);
      expect(ownerRows[0]?.['dev-entry']).toBe(`/dev/${volume.DeviceIdentifier}`);
      expect(stamp(await lstat(image, { bigint: true }))).toBe(stamp(backing));
      expect(`${mounted.dev}:${mounted.ino}:/dev/${volume.DeviceIdentifier}`).toBe(
        process.env['RELAVIUM_MACOS_CORPUS_MOUNT'],
      );

      const home = await mkdtemp(join(root, 'publication-home-'));
      const durations: Record<string, number> = {};
      const cancel = AbortSignal.timeout(15_000);
      for (const [id, name] of cases) {
        const parcel = join(mount, 'checked-publications', id);
        const checkout = join(parcel, 'checkout');
        const view = join(parcel, 'view');
        expect(await realpath(checkout)).toBe(checkout);
        expect(await realpath(view)).toBe(view);
        const originalRoot = await lstat(checkout, { bigint: true });
        const observedRoot = await lstat(view, { bigint: true });
        expect(originalRoot.isDirectory() && observedRoot.isDirectory()).toBe(true);
        expect(originalRoot.dev).toBe(mounted.dev);
        expect(observedRoot.dev).toBe(mounted.dev);

        const start = performance.now();
        const output = await open(
          join(view, name),
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        let data: Buffer;
        try {
          const file = await output.stat({ bigint: true });
          expect(file.isFile() && file.dev === mounted.dev && file.nlink === 1n).toBe(true);
          expect(file.size > 0n && file.size <= 64n * 1024n).toBe(true);
          const buffer = Buffer.alloc(Number(file.size) + 1);
          const { bytesRead } = await output.read(buffer, 0, buffer.length, 0);
          expect(BigInt(bytesRead)).toBe(file.size);
          data = buffer.subarray(0, bytesRead);
          const current = await output.stat({ bigint: true });
          expect(stamp(current)).toBe(stamp(file));
          expect([current.size, current.nlink, current.mtimeNs, current.ctimeNs]).toEqual([
            file.size,
            file.nlink,
            file.mtimeNs,
            file.ctimeNs,
          ]);
        } finally {
          await output.close();
        }
        const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
        expect(content.includes('\0')).toBe(false);
        const fs = createNodeFsCapability({
          tier: 'sandboxed',
          workspaceDir: checkout,
          operatorHomeDir: home,
          readOnly: false,
        });
        const target = join(checkout, name);
        const prepared = await fs.prepareWrite?.({ kind: 'write', path: target, content }, cancel);
        if (prepared === undefined) throw new Error('Checked file writer unavailable.');
        try {
          expect(prepared.before).toBeNull();
          expect(stamp(await lstat(mount, { bigint: true }))).toBe(stamp(mounted));
          expect(stamp(await lstat(image, { bigint: true }))).toBe(stamp(backing));
          expect(stamp(await lstat(checkout, { bigint: true }))).toBe(stamp(originalRoot));
          await prepared.execute(cancel);
        } finally {
          await prepared.release();
        }
        expect(await readFile(target)).toEqual(data);
        durations[id] = performance.now() - start;
      }
      console.log(`RELAVIUM_MACOS_CORPUS_PUBLISH_RESULT ${JSON.stringify(durations)}`);
    } finally {
      await imageHandle.close();
    }
  },
  25_000,
);
