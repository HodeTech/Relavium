import { chmodSync, linkSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createNodeFsCapability } from '../engine/tool-host/fs.js';
import { createMentionReader } from '../render/tui/mention.js';

vi.mock('../../native/fs-metadata/runtime/loader.cjs', () => ({
  loadFsMetadataAddon: () => {
    throw new Error('missing component');
  },
}));
it.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'preserves ordinary reads but refuses unverified private and linked candidates without the native component',
  async () => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'unavailable-'));
    try {
      for (const name of ['read.txt', 'local.txt', 'linked.txt']) {
        const file = join(home, name);
        writeFileSync(file, 'fixture');
        chmodSync(file, name === 'local.txt' ? 0o600 : 0o644);
      }
      linkSync(join(home, 'linked.txt'), join(home, 'second.txt'));
      const fs = createNodeFsCapability({
        operatorHomeDir: home,
        tier: 'full',
        workspaceDir: home,
        readOnly: true,
      });
      expect((await fs.readFile('read.txt', {})).content).toBe('fixture');
      const mentions = createMentionReader(fs);
      const names = (await mentions.list('')).map((e) => e.path);
      expect(names).toContain('read.txt');
      for (const name of ['local.txt', 'linked.txt', 'second.txt']) {
        await expect(fs.readFile(name, {})).rejects.toThrow('Cannot check file privacy');
        expect(names).not.toContain(name);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
