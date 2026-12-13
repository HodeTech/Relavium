import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';

describe.skipIf(process.platform === 'win32')('MCP authority database', () => {
  it('compares revisions, retains restrictive decisions, and refuses a copied database', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-authority-'));
    const restored = mkdtempSync(join(tmpdir(), 'relavium-mcp-restored-'));
    const subject = {
      kind: 'destination' as const,
      subject: mcpDigest(['local', 'review']),
      schema: z.object({ endpoint: z.string() }).strict(),
    };
    try {
      expect(withLocalMcpAuthority(home, false, (store) => store.read(subject))).toBeUndefined();
      const decision = {
        state: 'approved' as const,
        payload: { endpoint: 'https://source.example' },
        recordedAt: 1,
      };
      expect(withLocalMcpAuthority(home, true, (store) => store.append(subject, 0, decision))).toBe(
        1,
      );
      expect(withLocalMcpAuthority(home, false, (store) => store.read(subject))).toEqual({
        revision: 1,
        ...decision,
      });
      expect(() =>
        withLocalMcpAuthority(home, true, (store) => store.append(subject, 0, decision)),
      ).toThrow('changed');
      expect(
        withLocalMcpAuthority(home, true, (store) =>
          store.append(subject, 1, { ...decision, state: 'withdrawn', recordedAt: 2 }),
        ),
      ).toBe(2);
      expect(withLocalMcpAuthority(home, false, (store) => store.read(subject))).toMatchObject({
        revision: 2,
        state: 'withdrawn',
      });
      mkdirSync(join(restored, '.relavium'), { mode: 0o700 });
      copyFileSync(
        join(home, '.relavium', 'mcp-authority.db'),
        join(restored, '.relavium', 'mcp-authority.db'),
      );
      expect(() => withLocalMcpAuthority(restored, false, (store) => store.read(subject))).toThrow(
        'repair',
      );
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(restored, { recursive: true, force: true });
    }
  });
});
