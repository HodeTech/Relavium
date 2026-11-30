import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import {
  discoverInstructions,
  GLOBAL_INSTRUCTION_PATH,
  GLOBAL_INSTRUCTION_ROOT,
} from './discover.js';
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

  it('retains the approved baseline across drift and rejects a stale re-acceptance after withdrawal', () => {
    const writer = new InstructionLedger(home, () => Date.parse(AT));
    const reader = new InstructionLedger(home);
    const original = source();
    expect(writer.approve([original], 'sheet')).toBe('saved');
    const baseline = savedInstructionConsent(reader.read(), original)?.baseline;
    if (baseline === undefined) throw new Error('Missing baseline');
    writeFileSync(join(project, 'AGENTS.md'), 'Run the checks.\n');
    const changed = source();
    expect(writer.autoAccept(changed, baseline.id, 1)).toBe('saved');
    expect(savedInstructionConsent(reader.read(), changed)).toMatchObject({
      baseline: { id: baseline.id },
      autoAcceptances: [{ sha256: changed.sha256 }],
    });
    expect(writer.withdraw(sourceConsentKey(changed))).toBe('withdrawn');
    expect(writer.autoAccept(changed, baseline.id, 1)).toBe('stale');
    expect(savedInstructionConsent(reader.read(), changed)).toBeUndefined();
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

  it('preserves tombstone space even when a new notice would otherwise fit', () => {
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
    expect(store.recordNotice(payload)).toBe('full');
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
