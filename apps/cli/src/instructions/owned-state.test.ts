import {
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { discoverInstructions } from './discover.js';
import { InstructionLedger } from './ledger.js';

const { beforeSync } = vi.hoisted(() => ({ beforeSync: vi.fn<(fd: number) => void>() }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    fsyncSync: (fd: number) => {
      beforeSync(fd);
      fs.fsyncSync(fd);
    },
  };
});

function descriptorIs(fd: number, path: string): boolean {
  const named = statSync(path, { bigint: true });
  const opened = fstatSync(fd, { bigint: true });
  return opened.dev === named.dev && opened.ino === named.ino;
}

describe.skipIf(process.platform === 'win32')('POSIX instruction publication barriers', () => {
  let temporary: string;
  let home: string;
  let state: string;
  let cwd: string;

  beforeEach(() => {
    temporary = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-instruction-fsync-')));
    home = join(temporary, 'operator');
    state = join(home, '.relavium');
    cwd = join(temporary, 'project');
    mkdirSync(home);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'AGENTS.md'), 'Use the fixture settings.\n');
    beforeSync.mockReset();
  });
  afterEach(() => rmSync(temporary, { recursive: true, force: true }));

  function source() {
    const read = discoverInstructions(resolveWorkRoot(cwd, home), home, {
      extraFiles: [],
      loadGlobal: false,
    }).files[0];
    if (read?.kind !== 'source') throw new Error('Missing fixture source');
    return read;
  }

  it('retries the home directory barrier before publishing into an observed state directory', () => {
    const ledger = new InstructionLedger(home);
    const item = source();
    const failHome = vi.fn((fd: number) => {
      if (descriptorIs(fd, home)) throw new Error('Fixture directory flush failed');
    });
    beforeSync.mockImplementation(failHome);
    expect(ledger.approve([item], 'sheet')).toBe('unavailable');
    expect(existsSync(state)).toBe(true);
    expect(existsSync(join(state, 'instruction-consent.ndjson'))).toBe(false);
    expect(ledger.approve([item], 'sheet')).toBe('unavailable');
    expect(failHome).toHaveBeenCalledTimes(2);
    beforeSync.mockReset();
    expect(ledger.approve([item], 'sheet')).toBe('saved');
  });

  it('retries the parent barrier for a previously published baseline before saving approval', () => {
    const ledger = new InstructionLedger(home);
    const item = source();
    const baseline = join(state, 'instruction-baselines-v1', item.sha256);
    const records = join(state, 'instruction-consent.ndjson');
    beforeSync.mockImplementation((fd) => {
      if (existsSync(baseline) && descriptorIs(fd, state))
        throw new Error('Fixture baseline parent flush failed');
    });
    expect(ledger.approve([item], 'sheet')).toBe('unavailable');
    expect(readFileSync(baseline)).toEqual(item.bytes);
    expect(readFileSync(records)).toHaveLength(0);
    beforeSync.mockReset();
    let baselineParentFlushed = false;
    beforeSync.mockImplementation((fd) => {
      if (descriptorIs(fd, state)) baselineParentFlushed = true;
      if (descriptorIs(fd, records)) expect(baselineParentFlushed).toBe(true);
    });
    expect(ledger.approve([item], 'sheet')).toBe('saved');
    expect(baselineParentFlushed).toBe(true);
  });
});
