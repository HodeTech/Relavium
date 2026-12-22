import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import {
  discoverInstructions,
  GLOBAL_INSTRUCTION_PATH,
  GLOBAL_INSTRUCTION_ROOT,
} from './discover.js';
import { MAX_INSTRUCTION_BASELINES } from './baselines.js';
import { MAX_INSTRUCTION_BYTES } from '../permissions/instruction-file-state.js';
import {
  foldInstructionLedger,
  frameInstructionRecord,
  INSTRUCTION_WITHDRAWAL_BYTES,
  MAX_INSTRUCTION_LEDGER_BYTES,
  type InstructionApproval,
  type InstructionLedgerRecord,
} from './ledger-records.js';
import { InstructionLedger, savedInstructionConsent, sourceConsentKey } from './ledger.js';

const BASE = 'a'.repeat(64);
const CHANGED = 'b'.repeat(64);
const TARGET = 'c'.repeat(64);
const ROOT = 'd'.repeat(64);
const AT = '2026-11-30T14:00:00.000Z';

function frame(record: InstructionLedgerRecord): Uint8Array {
  const bytes = frameInstructionRecord(record);
  if (bytes === undefined) throw new Error('Invalid instruction ledger fixture');
  return bytes;
}

function approval(overrides: Partial<InstructionApproval> = {}): InstructionApproval {
  return {
    v: 1,
    kind: 'approved',
    how: 'sheet',
    id: 'c-00000001',
    ts: AT,
    layer: 'project',
    root: ROOT,
    path: 'AGENTS.md',
    sha256: BASE,
    bytes: 64,
    real: TARGET,
    ...overrides,
  };
}

describe('foldInstructionLedger', () => {
  it('withdraws a record before or after it appears and keeps its ID taken', () => {
    const grant = approval();
    const revoke = frame({ v: 1, kind: 'revoke', ts: AT, revoked: grant.id });
    const state = foldInstructionLedger(Buffer.concat([revoke, frame(grant), frame(grant)]));
    expect(state?.byKey.size).toBe(0);
    expect(state?.usedIds.has(grant.id)).toBe(true);
    expect(state?.withdrawableCount).toBe(0);
  });

  it('invalidates the whole ledger on a torn, invalid UTF-8 or conflicting frame', () => {
    const grant = approval();
    const valid = frame(grant);
    expect(foldInstructionLedger(valid)?.withdrawableCount).toBe(1);
    expect(foldInstructionLedger(valid.subarray(0, -1))).toBeUndefined();
    expect(foldInstructionLedger(Buffer.concat([valid, Buffer.from('\n{"v":1')]))).toBeUndefined();
    expect(
      foldInstructionLedger(Buffer.concat([valid, Buffer.from('\n{"v":1,"kind":"unknown"}\n')])),
    ).toBeUndefined();
    expect(
      foldInstructionLedger(Buffer.concat([valid, Buffer.from([0x0a, 0xc0, 0x0a])])),
    ).toBeUndefined();
    expect(
      foldInstructionLedger(Buffer.concat([valid, frame(approval({ sha256: CHANGED }))])),
    ).toBeUndefined();
    expect(frameInstructionRecord(approval({ layer: 'global' }))).toBeUndefined();
  });

  it('uses chronological timestamps and prevents a prior auto acceptance from reappearing at a repeated baseline', () => {
    const first = approval({ ts: '2026-11-30T14:00:00.1Z' });
    const second = approval({ id: 'c-00000003', ts: '2026-11-30T14:00:00.200000001Z' });
    const accepted = frame({
      v: 1,
      id: 'c-00000002',
      ts: '2026-11-30T14:00:00.20Z',
      kind: 'auto_accept',
      base: first.sha256,
      drift: 1,
      layer: first.layer,
      root: first.root,
      path: first.path,
      sha256: CHANGED,
      bytes: 65,
      real: first.real,
    });
    const state = foldInstructionLedger(
      Buffer.concat([frame(first), accepted, frame(second), accepted]),
    );
    expect(state?.byKey.get(`${ROOT}/AGENTS.md`)).toMatchObject({
      baseline: { id: second.id },
      autoAcceptances: [],
      withdrawableIds: [first.id, 'c-00000002', second.id],
    });
    expect(state?.withdrawableCount).toBe(3);
  });
});

describe('InstructionLedger', () => {
  let sandbox: string;
  let home: string;
  let state: string;
  let project: string;
  let path: string;

  beforeEach(() => {
    sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-instruction-ledger-')));
    home = join(sandbox, 'home');
    state = join(home, '.relavium');
    project = join(home, 'project');
    path = join(state, 'instruction-consent.ndjson');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'AGENTS.md'), 'Run the tests.\n');
  });

  afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

  function source(cwd = project) {
    const result = discoverInstructions(resolveWorkRoot(cwd, home), home, {
      loadGlobal: true,
      extraFiles: [],
    }).files[0];
    if (result?.kind !== 'source') throw new Error('Missing source');
    return result;
  }

  recordingCase(
    'observes one ledger outage until recovery and one failed change per writer call',
    async () => {
      const ledger = new InstructionLedger(home);
      const original = source();
      await verifyRecording(
        [
          'instruction_approvals_unreadable',
          'instruction_approval_unconfirmed',
          'instruction_approval_unconfirmed',
          'instruction_approvals_unreadable',
        ],
        () => {
          expect(ledger.read().kind).toBe('ready');
          mkdirSync(state, { mode: 0o700 });
          writeFileSync(path, '{PRIVATE_INCOMPLETE', { mode: 0o600 });
          expect(ledger.read().kind).toBe('unavailable');
          expect(ledger.read().kind).toBe('unavailable');
          expect(ledger.approve([original], 'sheet')).toBe('unavailable');
          expect(ledger.withdraw({ root: ROOT, path: 'AGENTS.md' })).toBe('unconfirmed');
          writeFileSync(path, '');
          expect(ledger.read().kind).toBe('ready');
          writeFileSync(path, '{PRIVATE_INCOMPLETE');
          expect(ledger.read().kind).toBe('unavailable');
        },
      );
    },
  );

  it('keeps absent reads passive and publishes baseline content before a saved approval', () => {
    const store = new InstructionLedger(home, () => Date.parse(AT));
    expect(store.read()).toMatchObject({ kind: 'ready', bytes: 0 });
    expect(existsSync(state)).toBe(false);
    const original = source();
    expect(store.approve([original], 'sheet')).toBe('saved');

    const otherProcessView = new InstructionLedger(home);
    const consent = savedInstructionConsent(otherProcessView.read(), original);
    expect(consent?.baseline).toMatchObject({
      sha256: original.sha256,
      real: original.realDigest,
      how: 'sheet',
    });
    expect(readFileSync(join(state, 'instruction-baselines-v1', original.sha256))).toEqual(
      original.bytes,
    );
    expect(otherProcessView.readBaseline(original.sha256)).toEqual(original.bytes);
    expect(readFileSync(join(state, 'instruction-consent.lock')).length).toBe(0);
  });

  it('will not withdraw a different set of approvals than the one reviewed', () => {
    const writer = new InstructionLedger(home);
    const other = new InstructionLedger(home);
    const original = source();
    expect(writer.approve([original], 'sheet')).toBe('saved');
    const ids = savedInstructionConsent(writer.read(), original)?.withdrawableIds;
    if (!ids?.length) throw new Error('Missing approval');
    expect(other.withdraw(sourceConsentKey(original))).toBe('withdrawn');
    expect(other.approve([original], 'sheet')).toBe('saved');
    const replacement = savedInstructionConsent(other.read(), original)?.withdrawableIds;
    expect(replacement).not.toEqual(ids);
    expect(writer.withdraw(sourceConsentKey(original), ids)).toBe('stale');
    expect(savedInstructionConsent(writer.read(), original)?.withdrawableIds).toEqual(replacement);
  });

  it('retains the approved baseline across drift and rejects a stale re-acceptance after withdrawal', () => {
    const writer = new InstructionLedger(home, () => Date.parse(AT));
    const reader = new InstructionLedger(home);
    const original = source();
    expect(writer.approve([original], 'sheet')).toBe('saved');
    const baseline = savedInstructionConsent(reader.read(), original)?.baseline;
    if (baseline === undefined) throw new Error('Missing baseline');
    writeFileSync(join(project, 'AGENTS.md'), 'Run the checks.\n');
    const changed = source();
    expect(writer.autoAccept([{ source: changed, baselineId: baseline.id, changed: 1 }])).toEqual([
      'saved',
    ]);
    expect(savedInstructionConsent(reader.read(), changed)).toMatchObject({
      baseline: { id: baseline.id },
      autoAcceptances: [{ sha256: changed.sha256 }],
    });
    expect(writer.withdraw(sourceConsentKey(changed))).toBe('withdrawn');
    expect(writer.autoAccept([{ source: changed, baselineId: baseline.id, changed: 1 }])).toEqual([
      'stale',
    ]);
    expect(savedInstructionConsent(reader.read(), changed)).toBeUndefined();
  });

  it('records a batch larger than the baseline cache while retaining its hard cap', () => {
    const store = new InstructionLedger(home, () => Date.parse(AT));
    const sources = Array.from({ length: MAX_INSTRUCTION_BASELINES + 1 }, (_, index) => {
      const directory = join(project, String(index));
      mkdirSync(directory);
      writeFileSync(join(directory, 'AGENTS.md'), 'Read test fixture ' + String(index));
      return source(directory);
    });
    let elapsed = 0;
    const time = vi.spyOn(performance, 'now').mockImplementation(() => (elapsed += 10));
    try {
      expect(store.approve(sources, 'sheet')).toBe('saved');
    } finally {
      time.mockRestore();
    }
    const read = store.read();
    expect(
      sources.every((item) => savedInstructionConsent(read, item)?.baseline !== undefined),
    ).toBe(true);
    const copies = readdirSync(join(state, 'instruction-baselines-v1'));
    expect(copies).toHaveLength(MAX_INSTRUCTION_BASELINES);
    expect(copies).toContain(sources.at(-1)?.sha256);
  });

  it('replaces an oversized private cache entry without reading its content', () => {
    const store = new InstructionLedger(home, () => Date.parse(AT));
    const item = source();
    expect(store.approve([item], 'sheet')).toBe('saved');
    const copy = join(state, 'instruction-baselines-v1', item.sha256);
    writeFileSync(copy, Buffer.alloc(MAX_INSTRUCTION_BYTES + 1, 0x61));
    expect(store.readBaseline(item.sha256, false)).toBeUndefined();
    expect(store.approve([item], 'trust_command')).toBe('saved');
    expect(store.readBaseline(item.sha256, false)).toEqual(item.bytes);
  });

  it('does not append through a refused claim or repair an incomplete ledger with a later append', () => {
    mkdirSync(state, { mode: 0o700 });
    const store = new InstructionLedger(home);
    const lockPath = join(state, 'instruction-consent.lock');
    writeFileSync(lockPath, '', { mode: 0o600 });
    const database = new Database(lockPath, { fileMustExist: true, timeout: 0 });
    try {
      database.exec('BEGIN EXCLUSIVE');
      expect(store.approve([source()], 'sheet')).toBe('unavailable');
      expect(existsSync(path)).toBe(false);
    } finally {
      database.close();
    }
    const torn = frame(approval()).subarray(0, -1);
    writeFileSync(path, torn, { mode: 0o600 });
    expect(store.read()).toEqual({ kind: 'unavailable' });
    expect(store.approve([source()], 'sheet')).toBe('unavailable');
    expect(readFileSync(path)).toEqual(Buffer.from(torn));
  });

  it('excludes a concurrent process under the same owner claim and admits a safe retry', async () => {
    mkdirSync(state, { mode: 0o700 });
    const lock = join(state, 'instruction-consent.lock');
    writeFileSync(lock, '', { mode: 0o600 });
    const processLock = spawn(process.execPath, [
      '-e',
      [
        "const Database = require('better-sqlite3')",
        'const lock = new Database(process.argv[1], { fileMustExist: true })',
        "lock.exec('BEGIN EXCLUSIVE')",
        'process.stdin.resume()',
        "process.stdout.write('ready\\n')",
        "process.stdin.on('end', () => lock.close())",
      ].join('\n'),
      lock,
    ]);
    const exited = once(processLock, 'exit');
    const ready = once(processLock.stdout, 'data');
    const ledger = new InstructionLedger(home);
    try {
      const reached = await Promise.race([
        ready.then(([data]) => Buffer.isBuffer(data) && data.toString() === 'ready\n'),
        exited.then(() => false),
      ]);
      expect(reached).toBe(true);
      expect(ledger.approve([source()], 'sheet')).toBe('unavailable');
      expect(existsSync(path)).toBe(false);
    } finally {
      processLock.stdin.end();
      await exited;
    }
    expect(ledger.approve([source()], 'sheet')).toBe('saved');
  });

  it('retains both appends when a concurrent writer releases the claim within the wait', async () => {
    mkdirSync(state, { mode: 0o700 });
    const lock = join(state, 'instruction-consent.lock');
    writeFileSync(lock, '', { mode: 0o600 });
    const first = frame({
      v: 1,
      kind: 'notify_only',
      ts: AT,
      id: 'c-00000009',
      layer: 'global',
      path: GLOBAL_INSTRUCTION_PATH,
      root: GLOBAL_INSTRUCTION_ROOT,
      sha256: BASE,
      bytes: 64,
      real: TARGET,
    });
    const second = source();
    const writer = spawn(process.execPath, [
      '-e',
      [
        "const fs = require('node:fs')",
        "const Database = require('better-sqlite3')",
        'const lock = new Database(process.argv[1], { fileMustExist: true })',
        "lock.exec('BEGIN EXCLUSIVE')",
        "fs.writeFileSync(process.argv[2], Buffer.from(process.argv[3], 'base64'), { mode: 0o600, flush: true })",
        "process.stdout.write('ready\\n')",
        'setTimeout(() => lock.close(), 30)',
      ].join('\n'),
      lock,
      path,
      Buffer.from(first).toString('base64'),
    ]);
    const exited = once(writer, 'exit');
    const ready = once(writer.stdout, 'data');
    const ledger = new InstructionLedger(home);
    try {
      expect(await Promise.race([ready.then(() => true), exited.then(() => false)])).toBe(true);
      expect(ledger.approve([second], 'sheet')).toBe('saved');
    } finally {
      await exited;
    }
    const final = ledger.read();
    if (final.kind !== 'ready') throw new Error('The concurrent appends were unreadable');
    expect(final.state.byKey.size).toBe(2);
    expect(
      final.state.byKey.get(GLOBAL_INSTRUCTION_ROOT + '/' + GLOBAL_INSTRUCTION_PATH),
    ).toMatchObject({
      lastNotice: { id: 'c-00000009' },
    });
    expect(savedInstructionConsent(final, second)?.baseline).toMatchObject({
      sha256: second.sha256,
    });
  });

  it('preserves tombstone space even when a new notice would otherwise fit', async () => {
    mkdirSync(state, { mode: 0o700 });
    const live = frame(approval());
    const globalFile = join(state, 'AGENTS.md');
    writeFileSync(globalFile, 'Prefer a clear summary.\n');
    const notice = frame({
      v: 1,
      kind: 'notify_only',
      ts: AT,
      id: 'c-00000009',
      layer: 'global',
      path: GLOBAL_INSTRUCTION_PATH,
      root: GLOBAL_INSTRUCTION_ROOT,
      sha256: BASE,
      bytes: 64,
      real: TARGET,
    });
    const total = MAX_INSTRUCTION_LEDGER_BYTES - notice.length;
    const repeats = Math.floor((total - live.length) / notice.length);
    const padding = total - live.length - repeats * notice.length;
    const padded = Buffer.concat([
      notice.subarray(0, -1),
      Buffer.alloc(padding, ' '),
      Buffer.from('\n'),
    ]);
    // Identical frames consume physical space and still denote one notice, as a replay would.
    writeFileSync(
      path,
      Buffer.concat([live, ...Array<Uint8Array>(repeats - 1).fill(notice), padded]),
      { mode: 0o600 },
    );
    expect(total + INSTRUCTION_WITHDRAWAL_BYTES).toBeLessThan(MAX_INSTRUCTION_LEDGER_BYTES);
    const store = new InstructionLedger(home, () => Date.parse(AT));
    const payload = source(home);
    const checkCapacity = () => {
      expect(store.recordNotice(payload)).toBe('full');
    };
    if (process.platform === 'darwin' || process.platform === 'linux')
      await verifyRecording(['instruction_approvals_full'], checkCapacity);
    else checkCapacity();
    // An older writer could consume the reserved bytes. Refuse before writing.
    const bytes = readFileSync(path);
    writeFileSync(path, Buffer.concat([bytes, notice]));
    const withdraw = () => {
      expect(store.withdraw({ root: ROOT, path: 'AGENTS.md' })).toBe('full');
    };
    if (process.platform === 'darwin' || process.platform === 'linux')
      await verifyRecording(['instruction_approvals_full'], withdraw);
    else withdraw();
    expect(readFileSync(path)).toHaveLength(MAX_INSTRUCTION_LEDGER_BYTES);
    writeFileSync(path, bytes);
    expect(store.withdraw({ root: ROOT, path: 'AGENTS.md' })).toBe('withdrawn');
    expect(store.read()).toMatchObject({ kind: 'ready', state: { withdrawableCount: 0 } });
  });

  it.skipIf(process.platform === 'win32')(
    'refuses an insecure ledger in a read-only operation',
    () => {
      mkdirSync(state, { mode: 0o700 });
      writeFileSync(path, frame(approval()), { mode: 0o600 });
      chmodSync(path, 0o666);
      expect(new InstructionLedger(home).read()).toEqual({ kind: 'unavailable' });
      expect(existsSync(join(state, 'instruction-consent.lock'))).toBe(false);
    },
  );
});
