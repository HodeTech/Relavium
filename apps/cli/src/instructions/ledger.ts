import { randomBytes } from 'node:crypto';
import type { BigIntStats } from 'node:fs';

import { incident } from '../diagnostics/source.js';
import type { TextFinding } from '@relavium/shared';

import {
  collectInstructionBaselines,
  MAX_INSTRUCTION_BASELINES,
  publishInstructionBaseline,
  readInstructionBaseline,
  removeCorruptInstructionBaseline,
} from './baselines.js';
import type { InstructionSource } from './discover.js';
import {
  compareInstructionTimes,
  foldInstructionLedger,
  frameInstructionRecord,
  instructionLedgerKey,
  INSTRUCTION_WITHDRAWAL_BYTES,
  MAX_INSTRUCTION_LEDGER_BYTES,
  type FoldedInstructionLedger,
  type InstructionApproval,
  type InstructionLedgerKey,
  type InstructionLedgerRecord,
  type SavedInstructionConsent,
} from './ledger-records.js';
import { withOwnedStateClaim } from './owned-state-claim.js';
import {
  appendStateFile,
  instructionStateDirectory,
  readStateFile,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
  type StateFile,
} from './owned-state.js';

const LEDGER_FILE = 'instruction-consent.ndjson';
const CLAIM_FILE = 'instruction-consent.lock';
const EMPTY_FOLD: FoldedInstructionLedger = {
  byKey: new Map(),
  usedIds: new Set(),
  withdrawableCount: 0,
};

export type InstructionLedgerRead =
  | { readonly kind: 'ready'; readonly state: FoldedInstructionLedger; readonly bytes: number }
  | { readonly kind: 'unavailable' };

export type RecordInstructionResult = 'saved' | 'full' | 'unavailable' | 'stale';
export type WithdrawInstructionResult = 'withdrawn' | 'unconfirmed';
type ApprovalChange =
  | RecordInstructionResult
  | readonly RecordInstructionResult[]
  | WithdrawInstructionResult;

function observeChange(result: ApprovalChange): void {
  const outcomes: readonly (RecordInstructionResult | WithdrawInstructionResult)[] =
    typeof result === 'string' ? [result] : result;
  if (outcomes.some((item) => item === 'unavailable' || item === 'unconfirmed'))
    incident('instruction_approval_unconfirmed');
  else if (outcomes.some((item) => item === 'full')) incident('instruction_approvals_full');
}

interface AutomaticAcceptance {
  readonly source: InstructionSource;
  readonly baselineId: string;
  readonly changed: number;
}

interface InstructionLedgerMemo {
  readonly path: string;
  readonly stat: BigIntStats;
  readonly read: InstructionLedgerRead;
}

// One bounded entry for the operator's usually shared store, independent of session lifetime.
let lastLedgerRead: InstructionLedgerMemo | undefined;

function readFold(file: StateFile): InstructionLedgerMemo {
  if (lastLedgerRead?.path === file.path && sameStateFileSnapshot(file.stat, lastLedgerRead.stat))
    return lastLedgerRead;
  const { bytes, stat } = readStateFile(file, MAX_INSTRUCTION_LEDGER_BYTES);
  const state = foldInstructionLedger(bytes);
  const read: InstructionLedgerRead =
    state === undefined ? { kind: 'unavailable' } : { kind: 'ready', state, bytes: bytes.length };
  lastLedgerRead = { path: file.path, stat, read };
  return lastLedgerRead;
}

type FindingCounts = NonNullable<InstructionApproval['san']>;

function findingGroup(finding: TextFinding): keyof FindingCounts {
  if (finding.kind === 'tag_removed') return 'tag';
  if (finding.kind !== 'invisible_escaped') return 'control';
  const cp = finding.codePoint;
  if (
    cp === 0x061c ||
    cp === 0x200e ||
    cp === 0x200f ||
    (cp !== undefined && ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)))
  )
    return 'bidi';
  if (cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x2060 || cp === 0xfeff)
    return 'zero_width';
  return 'format';
}

export function instructionFindingCounts(findings: readonly TextFinding[]): FindingCounts {
  const counts: FindingCounts = {};
  for (const finding of findings) {
    const key = findingGroup(finding);
    counts[key] = (counts[key] ?? 0) + finding.count;
  }
  return counts;
}

export function sourceConsentKey(
  source: Pick<InstructionSource, 'rootKey' | 'ledgerPath'>,
): InstructionLedgerKey {
  return { root: source.rootKey, path: source.ledgerPath };
}

export function savedInstructionConsent(
  ledger: InstructionLedgerRead,
  source: Pick<InstructionSource, 'rootKey' | 'ledgerPath'>,
): SavedInstructionConsent | undefined {
  return ledger.kind === 'ready'
    ? ledger.state.byKey.get(instructionLedgerKey(sourceConsentKey(source)))
    : undefined;
}

function sourceRecord(source: InstructionSource, id: string, ts: string) {
  const san = instructionFindingCounts(source.model.findings);
  return {
    v: 1,
    id,
    ts,
    layer: source.layer,
    root: source.rootKey,
    path: source.ledgerPath,
    sha256: source.sha256,
    bytes: source.bytes.length,
    real: source.realDigest,
    ...(source.model.findings.length === 0 ? {} : { san }),
  } as const;
}

function newId(used: Set<string>): string {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const id = `c-${randomBytes(4).toString('hex')}`;
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
  throw new Error('An instruction approval ID could not be allocated.');
}

function collectReferenced(state: FoldedInstructionLedger): Set<string> {
  const hashes = new Set<string>();
  for (const { approvals } of state.byKey.values()) {
    for (const { sha256 } of approvals) hashes.add(sha256);
  }
  return hashes;
}

function prepareFrames(
  ledgerSize: bigint,
  records: readonly InstructionLedgerRecord[],
  outstanding: number,
): Uint8Array[] | 'full' | 'unavailable' {
  const frames: Uint8Array[] = [];
  let size = Number(ledgerSize) + outstanding * INSTRUCTION_WITHDRAWAL_BYTES;
  for (const line of records) {
    const frame = frameInstructionRecord(line);
    if (frame === undefined) return 'unavailable';
    frames.push(frame);
    size += frame.length;
  }
  if (size > MAX_INSTRUCTION_LEDGER_BYTES) return 'full';
  return frames;
}

function appendFrames(
  file: StateFile,
  stat: BigIntStats,
  records: readonly InstructionLedgerRecord[],
  outstanding: number,
): RecordInstructionResult {
  if (records.length === 0) return 'saved';
  const frames = prepareFrames(stat.size, records, outstanding);
  if (typeof frames === 'string') return frames;
  appendStateFile(file, stat, frames);
  return 'saved';
}

/** Only the caller that can answer consent creates a writer. Plain/headless callers use read(). */
export class InstructionLedger {
  private lastCollectionCheck = -Infinity;
  private readonly home: string;
  private readonly now: () => number;

  constructor(home: string, now: () => number = Date.now) {
    this.home = home;
    this.now = now;
  }

  // A loaded snapshot and its open reviews can recheck the same log.
  // Only a healthy read starts a new observation window.
  private unreadable = false;
  read(): InstructionLedgerRead {
    const result = this.readLog();
    if (result.kind === 'unavailable' && !this.unreadable)
      incident('instruction_approvals_unreadable');
    this.unreadable = result.kind === 'unavailable';
    return result;
  }

  private readLog(): InstructionLedgerRead {
    try {
      const folder = instructionStateDirectory(this.home, false);
      const read =
        folder === undefined
          ? undefined
          : withStateFile(folder, LEDGER_FILE, 'read', (file) => readFold(file).read);
      return read ?? { kind: 'ready', state: EMPTY_FOLD, bytes: 0 };
    } catch {
      return { kind: 'unavailable' };
    }
  }

  /** Comparison only. The exact headless shortcut never opens a baseline. */
  readBaseline(sha256: string, touch = true): Uint8Array | undefined {
    try {
      const folder = instructionStateDirectory(this.home, false);
      if (folder === undefined) return undefined;
      let corrupt = false;
      const bytes = readInstructionBaseline(folder, sha256, touch ? this.now() : undefined, () => {
        corrupt = true;
      });
      if (touch && corrupt)
        this.write(undefined, (file) => removeCorruptInstructionBaseline(file.folder, sha256));
      return bytes;
    } catch {
      return undefined;
    }
  }

  private write<T>(
    failure: T,
    run: (file: StateFile, stat: BigIntStats, state: FoldedInstructionLedger) => T,
  ): T {
    try {
      const folder = instructionStateDirectory(this.home, true);
      if (folder === undefined) return failure;
      return withOwnedStateClaim(
        folder,
        CLAIM_FILE,
        () =>
          withStateFile(folder, LEDGER_FILE, 'append', (file) => {
            // A previous writer may have created the ledger and stopped before syncing its name.
            syncStateDirectory(folder);
            const { read, stat } = readFold(file);
            if (read.kind !== 'ready') return failure;
            const { state } = read;
            const now = this.now();
            if (now - this.lastCollectionCheck >= 86_400_000) {
              this.lastCollectionCheck = now;
              try {
                collectInstructionBaselines(file.folder, collectReferenced(state), now);
              } catch {
                // Optional maintenance may fail without interrupting a consent decision.
              }
            }
            return run(file, stat, state);
          }) ?? failure,
      );
    } catch {
      return failure;
    }
  }

  // One physical write may serve a batch of automatic acceptances.
  // Ignore stale comparisons and keep cache maintenance outside this path.
  private change<T extends ApprovalChange>(
    failure: T,
    run: (file: StateFile, stat: BigIntStats, state: FoldedInstructionLedger) => T,
  ): T {
    const result = this.write(failure, run);
    observeChange(result);
    return result;
  }

  approve(
    sources: readonly InstructionSource[],
    how: InstructionApproval['how'],
  ): RecordInstructionResult {
    return this.change<RecordInstructionResult>('unavailable', (file, stat, state) => {
      const used = new Set(state.usedIds);
      const now = new Date(this.now()).toISOString();
      const records: InstructionApproval[] = [];
      for (const source of sources) {
        const prior = state.byKey.get(instructionLedgerKey(sourceConsentKey(source)))?.baseline?.ts;
        const ts = prior !== undefined && compareInstructionTimes(prior, now) > 0 ? prior : now;
        records.push({ ...sourceRecord(source, newId(used), ts), kind: 'approved', how });
      }
      const frames = prepareFrames(stat.size, records, state.withdrawableCount + records.length);
      if (typeof frames === 'string') return frames;
      const referenced = collectReferenced(state);
      let before = stat;
      // Make each group durable before allowing its copies to be evicted by the next group.
      for (let start = 0; start < sources.length; start += MAX_INSTRUCTION_BASELINES) {
        const end = start + MAX_INSTRUCTION_BASELINES;
        const group = sources.slice(start, end);
        const keep = new Set(group.map(({ sha256 }) => sha256));
        for (const { sha256, bytes } of group) {
          if (!publishInstructionBaseline(file.folder, sha256, bytes, keep, referenced))
            return 'unavailable';
        }
        before = appendStateFile(file, before, frames.slice(start, end));
        for (const digest of keep) referenced.add(digest);
      }
      return 'saved';
    });
  }

  autoAccept(requests: readonly AutomaticAcceptance[]): readonly RecordInstructionResult[] {
    if (requests.length === 0) return [];
    const unavailable = requests.map((): RecordInstructionResult => 'unavailable');
    return this.change(unavailable, (file, stat, state) => {
      const outcomes = requests.map((): RecordInstructionResult => 'stale');
      const pending: number[] = [];
      const records: InstructionLedgerRecord[] = [];
      const used = new Set(state.usedIds);
      const now = new Date(this.now()).toISOString();
      for (const [index, { source, baselineId, changed }] of requests.entries()) {
        const consent = state.byKey.get(instructionLedgerKey(sourceConsentKey(source)));
        const baseline = consent?.baseline;
        if (baseline?.id !== baselineId || baseline.real !== source.realDigest) continue;
        const last = consent?.autoAcceptances.at(-1);
        if (last?.sha256 === source.sha256 && last.real === source.realDigest) {
          outcomes[index] = 'saved';
          continue;
        }
        const ts = compareInstructionTimes(baseline.ts, now) > 0 ? baseline.ts : now;
        pending.push(index);
        records.push({
          ...sourceRecord(source, newId(used), ts),
          kind: 'auto_accept',
          base: baseline.sha256,
          drift: changed,
        });
      }
      const result = appendFrames(file, stat, records, state.withdrawableCount + records.length);
      for (const index of pending) outcomes[index] = result;
      return outcomes;
    });
  }

  recordNotice(source: InstructionSource): RecordInstructionResult {
    return this.change<RecordInstructionResult>('unavailable', (file, stat, state) => {
      const consent = state.byKey.get(instructionLedgerKey(sourceConsentKey(source)));
      if (consent?.lastNotice?.sha256 === source.sha256) return 'saved';
      const now = new Date(this.now()).toISOString();
      const previous = consent?.lastNotice?.ts;
      const ts =
        previous !== undefined && compareInstructionTimes(previous, now) > 0 ? previous : now;
      return appendFrames(
        file,
        stat,
        [
          {
            ...sourceRecord(source, newId(new Set(state.usedIds)), ts),
            kind: 'notify_only',
          },
        ],
        state.withdrawableCount,
      );
    });
  }

  withdraw(key: InstructionLedgerKey, reviewed?: readonly string[]): WithdrawInstructionResult {
    const result = this.change<WithdrawInstructionResult | 'stale'>(
      'unconfirmed',
      (file, stat, state) => {
        const index = instructionLedgerKey(key);
        const ids = state.byKey.get(index)?.withdrawableIds ?? [];
        if (reviewed && (reviewed.length !== ids.length || ids.some((id, i) => id !== reviewed[i])))
          return 'stale';
        const now = new Date(this.now()).toISOString();
        const records = ids.map((revoked) => ({ v: 1, kind: 'revoke', ts: now, revoked }) as const);
        if (records.length === 0) {
          // A previous writer might have made all tombstones visible and failed their file flush.
          appendStateFile(file, stat, []);
        } else if (
          appendFrames(file, stat, records, state.withdrawableCount - records.length) !== 'saved'
        )
          return 'unconfirmed';
        const verified = foldInstructionLedger(
          readStateFile(file, MAX_INSTRUCTION_LEDGER_BYTES).bytes,
        );
        if (
          verified === undefined ||
          (verified.byKey.get(index)?.withdrawableIds.length ?? 0) !== 0
        )
          return 'unconfirmed';
        return 'withdrawn';
      },
    );
    return result === 'stale' ? 'unconfirmed' : result;
  }
}
