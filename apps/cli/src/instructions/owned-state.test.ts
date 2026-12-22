import {
  existsSync,
  fstatSync,
  unlinkSync,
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

import { createInstructionSession } from '../chat/instruction-session.js';
import { createChatRequestContext } from '../chat/request-context-port.js';
import { resolveConfig } from '../config/resolve.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { withdrawalNotice } from '../popups/context-popup.js';
import { createContextPort } from '../popups/context-port.js';
import { discoverInstructions } from './discover.js';
import { prepareInstructionInit } from './init.js';
import { InstructionLedger } from './ledger.js';
import { instructionsOptionFor } from './options.js';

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

  it('leaves the /init outcome uncertain if approval was appended before a failed flush', () => {
    unlinkSync(join(cwd, 'AGENTS.md'));
    mkdirSync(join(cwd, '.git'));
    const records = join(state, 'instruction-consent.ndjson');
    const offer = prepareInstructionInit(cwd, home);
    beforeSync.mockImplementation((fd) => {
      if (existsSync(records) && descriptorIs(fd, records))
        throw new Error('Fixture ledger flush failed');
    });
    expect(offer?.publish(() => {})).toBe('unconfirmed');
    expect(new InstructionLedger(home).read()).toMatchObject({
      kind: 'ready',
      state: { withdrawableCount: 1 },
    });
  });

  it.each(['stale', 'sync failure'])('keeps withdrawal retryable after a %s', async (mode) => {
    const ledger = new InstructionLedger(home);
    const item = source();
    expect(ledger.approve([item], 'sheet')).toBe('saved');
    const session = createInstructionSession({
      cwd,
      home,
      now: Date.now,
      context: createChatRequestContext(cwd, Date.now, home),
      option: instructionsOptionFor(resolveConfig({}).instructions, {}, () =>
        Promise.resolve('skip'),
      ),
      signal: new AbortController().signal,
      onFault: () => {
        throw new Error('Fixture context could not load');
      },
    });
    const report = createContextPort(session);
    if (report === undefined) throw new Error('Missing context report');
    const reviewed = (await report.read()).rows[0];
    const held = reviewed?.entry.source;
    if (held?.kind !== 'source') throw new Error('Missing held source');
    if (mode === 'stale') {
      expect(ledger.approve([item], 'sheet')).toBe('saved');
      const outcome = report.withdraw(held, reviewed?.withdrawalIds ?? []);
      expect(outcome).toBe('stale');
      expect(withdrawalNotice(outcome)).toContain('Review the source again');
      const refreshed = (await report.read()).rows[0];
      expect(refreshed?.withdrawalPending).toBeUndefined();
      expect(refreshed?.withdrawalIds).toHaveLength(2);
      expect(report.withdraw(held, refreshed?.withdrawalIds ?? [])).toBe(true);
      expect(session.facts().instructions.sources).toBe(0);
      return;
    }
    const records = join(state, 'instruction-consent.ndjson');
    beforeSync.mockImplementation((fd) => {
      if (descriptorIs(fd, records)) throw new Error('Fixture ledger flush failed');
    });
    expect(report.withdraw(held, reviewed?.withdrawalIds ?? [])).toBe(false);
    expect(ledger.read()).toMatchObject({ kind: 'ready', state: { withdrawableCount: 0 } });
    expect((await report.read()).rows[0]).toMatchObject({
      withdrawalPending: true,
      mayWithdraw: true,
    });
    expect(report.withdraw(held, [])).toBe(false);
    beforeSync.mockReset();
    expect(report.withdraw(held, [])).toBe(true);
    expect((await report.read()).rows[0]).toMatchObject({
      mayWithdraw: false,
      entry: { status: 'skipped', reason: 'revoked' },
    });
    expect(session.facts().instructions.sources).toBe(0);
  });
});
