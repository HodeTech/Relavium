import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import {
  OwnedStateBusyError,
  withOwnedAsyncClaim,
  withOwnedStateClaim,
} from './owned-state-claim.js';
import { instructionStateDirectory } from './owned-state.js';

it('excludes overlapping claims through asynchronous work and releases on rejection', async () => {
  const home = mkdtempSync(join(tmpdir(), 'relavium-claims-'));
  try {
    const folder = instructionStateDirectory(home, true);
    if (!folder) throw new Error('Missing test directory');
    const read = vi.fn(() => Promise.resolve('ok'));
    const failure = new Error('work failed');
    await expect(
      withOwnedAsyncClaim(folder, 'one.lock', async () => {
        expect(existsSync(join(folder.path, 'one.lock-journal'))).toBe(false);
        await Promise.resolve();
        await expect(withOwnedAsyncClaim(folder, 'one.lock', read)).rejects.toMatchObject({
          code: 'SQLITE_BUSY',
        });
        expect(() => withOwnedStateClaim(folder, 'one.lock', read)).toThrow(OwnedStateBusyError);
        expect(read).not.toHaveBeenCalled();
        await expect(withOwnedAsyncClaim(folder, 'two.lock', read)).resolves.toBe('ok');
        throw failure;
      }),
    ).rejects.toBe(failure);
    await expect(withOwnedAsyncClaim(folder, 'one.lock', read)).resolves.toBe('ok');
    expect(statSync(join(folder.path, 'one.lock')).size).toBe(0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
