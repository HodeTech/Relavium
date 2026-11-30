import { setImmediate as waitForImmediate } from 'node:timers/promises';

import { parseSkillHeader } from '@relavium/core';
import { estimateTextTokens } from '@relavium/llm';

import { resolveWorkRoot, type WorkRoot } from '../config/work-root.js';
import { settleSkillsScan, type SkillsInventory } from '../skills/inventory.js';
import { scanSkills, type SkillsScan } from '../skills/scan.js';
import { budgetInstructions, type InstructionBudget } from './budget.js';
import {
  discoverInstructions,
  type DiscoveredInstructionPath,
  type InstructionSkipReason,
  type InstructionSource,
  type SkippedInstruction,
} from './discover.js';
import {
  InstructionLedger,
  savedInstructionConsent,
  sourceConsentKey,
  type InstructionLedgerRead,
  type RecordInstructionResult,
} from './ledger.js';
import { instructionLedgerKey } from './ledger-records.js';
import { diffInstructionLines, type InstructionLineDiff } from './line-diff.js';
import type { InstructionsOption } from './options.js';
import { evaluateInstruction, type InstructionVerdict } from './risk.js';
import { decodeInstructionBytes, decodeInstructionText } from './text.js';

type AskVerdict = Extract<InstructionVerdict, { kind: 'needs_consent' }>;
type LoadedVerdict = Exclude<InstructionVerdict, { kind: 'skipped' | 'needs_consent' }>;

export interface InstructionQuestion {
  readonly source: InstructionSource;
  readonly verdict: AskVerdict;
  readonly tokensRead?: number;
}

export interface InstructionConsentRequest {
  readonly questions: readonly InstructionQuestion[];
  readonly purpose: 'load' | 'approve_current';
  readonly ledgerUnreadable: boolean;
}

export type InstructionConsentDelegate = (
  request: InstructionConsentRequest,
  signal: AbortSignal,
) => Promise<'approve' | 'skip'>;

type PreviewRead = (budget: InstructionBudget, root: WorkRoot) => ReadonlySet<number>;

export type InstructionEntry =
  | {
      readonly status: 'loaded';
      readonly source: InstructionSource;
      readonly verdict: LoadedVerdict;
    }
  | {
      readonly status: 'skipped';
      readonly source: InstructionSource | SkippedInstruction;
      readonly reason: InstructionSkipReason;
    };

export type InstructionNoticeFact =
  | {
      readonly kind:
        | 'trust_flag'
        | 'no_project'
        | 'global_changed'
        | 'unreadable'
        | 'full'
        | 'unavailable';
    }
  | {
      readonly kind: 'auto_accepted';
      readonly changes: readonly { path: string; added: number; removed: number }[];
    }
  | { readonly kind: 'headless_skip'; readonly paths: readonly string[] }
  | { readonly kind: 'declined'; readonly count: number }
  | { readonly kind: 'global_skills_changed'; readonly count: number }
  | { readonly kind: 'cut'; readonly paths: readonly string[] };

export interface InstructionSnapshot {
  readonly root: WorkRoot | undefined;
  readonly off: Extract<InstructionsOption, { mode: 'off' }>['reason'] | undefined;
  readonly entries: readonly InstructionEntry[];
  readonly skills?: SkillsInventory;
  readonly paths: readonly DiscoveredInstructionPath[];
  readonly notices: readonly InstructionNoticeFact[];
  readonly budget: InstructionBudget | undefined;
  readonly chainCut: boolean;
  readonly ledger: InstructionLedgerRead | undefined;
  readonly consent: 'none' | 'ledger' | 'trust_flag' | 'declined';
}

const MAX_PROCESS_SKIPS = 2_048;
const processSkips = new Map<string, string>();

function sourceVersion(source: InstructionSource): string {
  return `${instructionLedgerKey(sourceConsentKey(source))}\0${source.realDigest}\0${source.sha256}`;
}

function skipForProcess(source: InstructionSource): void {
  processSkips.set(sourceVersion(source), source.rootKey);
  if (processSkips.size > MAX_PROCESS_SKIPS) {
    const oldest = processSkips.keys().next().value;
    if (oldest !== undefined) processSkips.delete(oldest);
  }
}

export function measureInstructions(
  snapshot: InstructionSnapshot | undefined,
  shed: ReadonlySet<number>,
) {
  const parts = snapshot?.budget?.parts ?? [];
  let tokens = 0;
  let truncated = shed.size + (snapshot?.budget?.omitted.length ?? 0);
  const kept = new Set<InstructionSource>();
  for (const [index, part] of parts.entries()) {
    if (shed.has(index)) continue;
    tokens += part.textTokens;
    if (part.cut) truncated += 1;
    kept.add(part.source);
  }
  return {
    tokens,
    truncated,
    sources: kept.size,
    skipped: snapshot?.entries.filter((entry) => entry.status === 'skipped').length ?? 0,
    autoAccepted:
      snapshot?.entries.filter(
        (entry) =>
          entry.status === 'loaded' &&
          entry.verdict.kind === 'auto_accepted' &&
          kept.has(entry.source),
      ).length ?? 0,
    consent: snapshot?.consent ?? 'none',
  } as const;
}

function planBudget(
  entries: readonly InstructionEntry[],
  config: Extract<InstructionsOption, { config: unknown }>['config'],
  onDemand?: ReadonlySet<InstructionSource>,
) {
  return budgetInstructions(
    entries.flatMap((entry) =>
      entry.status === 'loaded' && onDemand?.has(entry.source) !== true ? [entry.source] : [],
    ),
    config,
  );
}

function scanSources(scan: SkillsScan | undefined): InstructionSource[] {
  return [...(scan?.skills ?? []), ...(scan?.rules ?? [])].flatMap((entry) =>
    entry.status === 'checked' ? [entry.source] : [],
  );
}

/** This instance holds a checked snapshot, including across a model reseat. A view supplies each new prompt. */
export class InstructionLoader {
  private readonly estimates: Map<string, number>;
  private readonly pendingWithdrawals: Set<string>;
  private snapshot: InstructionSnapshot | undefined;
  private flight: Promise<InstructionSnapshot> | undefined;
  private readonly ledger: InstructionLedger;
  private readonly cwd: string;
  private readonly home: string;
  private readonly now: () => number;

  constructor(cwd: string, home: string, now: () => number, retained?: InstructionLoader) {
    this.cwd = cwd;
    this.home = home;
    this.now = now;
    this.snapshot = retained?.snapshot;
    this.estimates = new Map(retained?.estimates);
    this.pendingWithdrawals = new Set(retained?.pendingWithdrawals);
    this.ledger = new InstructionLedger(home, now);
  }

  current(): InstructionSnapshot | undefined {
    return this.snapshot;
  }

  /** No filesystem work runs synchronously on the first-paint or render call path. */
  load(
    option: InstructionsOption,
    signal: AbortSignal,
    reload = false,
    previewRead?: PreviewRead,
  ): Promise<InstructionSnapshot> {
    if (!reload && this.snapshot !== undefined) return Promise.resolve(this.snapshot);
    if (this.flight !== undefined) return this.flight;
    const flight = this.loadOnce(option, signal, reload, previewRead)
      .then((snapshot) => {
        signal.throwIfAborted();
        this.snapshot = snapshot;
        return snapshot;
      })
      .finally(() => {
        this.flight = undefined;
      });
    this.flight = flight;
    return flight;
  }

  private async loadOnce(
    option: InstructionsOption,
    signal: AbortSignal,
    reload: boolean,
    previewRead: PreviewRead | undefined,
  ): Promise<InstructionSnapshot> {
    if (option.mode === 'off')
      return {
        root: undefined,
        off: option.reason,
        entries: [],
        paths: [],
        notices: [],
        budget: undefined,
        chainCut: false,
        ledger: undefined,
        consent: 'none',
      };
    await waitForImmediate(undefined, { signal });
    const root = resolveWorkRoot(this.cwd, this.home);
    if (reload) {
      for (const [version, key] of processSkips) if (key === root.key) processSkips.delete(version);
    }
    const files = discoverInstructions(root, this.home, option.config, this.estimates);
    const skillScan = option.skills?.enabled === true ? scanSkills(root, this.home) : undefined;
    const sources = [...files.files, ...scanSources(skillScan)];
    const skillHeaders = new Map(
      (skillScan?.skills ?? []).flatMap((entry) =>
        entry.status === 'checked' ? [[entry.source, entry.header] as const] : [],
      ),
    );
    const onDemand = new Set([
      ...skillHeaders.keys(),
      ...(skillScan?.rules ?? []).flatMap((entry) =>
        entry.status === 'checked' && entry.header.mode !== 'always' ? [entry.source] : [],
      ),
    ]);
    const hasSources = sources.some(({ kind }) => kind === 'source');
    let ledger = option.mode === 'trust_flag' || !hasSources ? undefined : this.ledger.read();
    const notices: InstructionNoticeFact[] = [];
    const warnings = new Set<'full' | 'unavailable'>();
    if (ledger?.kind === 'unavailable') notices.push({ kind: 'unreadable' });
    if (root.via === 'none') notices.push({ kind: 'no_project' });
    if (option.mode === 'trust_flag') notices.push({ kind: 'trust_flag' });
    const slots: Array<InstructionEntry | InstructionQuestion> = [];
    const questions: InstructionQuestion[] = [];
    const autoAccepted: Array<{ path: string; added: number; removed: number }> = [];
    const headlessSkips: string[] = [];
    let ledgerWritten = false;
    let globalSkillsChanged = 0;
    const evaluated = sources.map((source) => {
      signal.throwIfAborted();
      if (source.kind === 'skipped') return { source, verdict: undefined, saved: undefined };
      const saved = ledger === undefined ? undefined : savedInstructionConsent(ledger, source);
      const header = skillHeaders.get(source);
      return {
        source,
        saved,
        verdict: evaluateInstruction(source, {
          mode: option.mode,
          config: option.config,
          saved,
          now: this.now(),
          readBaseline: (hash) => this.ledger.readBaseline(hash),
          ...(header === undefined
            ? {}
            : {
                catalogDescription: {
                  current: header.description,
                  readPrior: (bytes: Uint8Array) => {
                    const raw = decodeInstructionBytes(bytes);
                    if (raw === undefined) return undefined;
                    const parsed = parseSkillHeader(raw, header.name);
                    return parsed.ok ? parsed.description : undefined;
                  },
                },
              }),
        }),
      };
    });
    const automatic =
      option.mode === 'interactive'
        ? evaluated.flatMap(({ source, verdict }) =>
            source.kind === 'source' &&
            verdict?.kind === 'auto_accepted' &&
            verdict.diff?.kind === 'known'
              ? [{ source, baselineId: verdict.baselineId, changed: verdict.changed }]
              : [],
          )
        : [];
    const recordedAutomatic = this.ledger.autoAccept(automatic);
    if (recordedAutomatic.some((result) => result !== 'saved')) ledger = this.ledger.read();
    let nextAutomatic = 0;
    for (const { source, saved, verdict: evaluatedVerdict } of evaluated) {
      signal.throwIfAborted();
      if (source.kind === 'skipped') {
        slots.push({ status: 'skipped', source, reason: source.reason });
        continue;
      }
      let verdict = evaluatedVerdict;
      if (verdict === undefined) continue;
      if (
        option.mode === 'interactive' &&
        verdict.kind === 'notify_only' &&
        saved?.lastNotice?.sha256 !== source.sha256
      ) {
        if (saved?.lastNotice !== undefined) {
          if (skillHeaders.has(source)) globalSkillsChanged++;
          else notices.push({ kind: 'global_changed' });
        }
        const recorded = this.ledger.recordNotice(source);
        if (recorded === 'saved') ledgerWritten = true;
        if (recorded === 'full' || recorded === 'unavailable') warnings.add(recorded);
      }
      if (
        option.mode === 'interactive' &&
        verdict.kind === 'auto_accepted' &&
        verdict.diff?.kind === 'known'
      ) {
        const recorded = recordedAutomatic[nextAutomatic++] ?? 'unavailable';
        if (recorded === 'saved') ledgerWritten = true;
        if (recorded === 'full' || recorded === 'unavailable') warnings.add(recorded);
        if (
          recorded === 'stale' ||
          (recorded !== 'saved' &&
            (ledger === undefined ||
              savedInstructionConsent(ledger, source)?.baseline?.id !== verdict.baselineId))
        )
          verdict = { kind: 'needs_consent', reasons: ['new'] };
        else if (verdict.diff.kind === 'known')
          autoAccepted.push({
            path: source.path,
            added: verdict.diff.added.length,
            removed: verdict.diff.removed.length,
          });
      }
      if (verdict.kind === 'skipped') {
        slots.push({ status: 'skipped', source, reason: verdict.reason });
        headlessSkips.push(source.path);
      } else if (verdict.kind === 'needs_consent') {
        if (processSkips.has(sourceVersion(source)))
          slots.push({ status: 'skipped', source, reason: 'by_choice' });
        else {
          const question = { source, verdict };
          questions.push(question);
          slots.push(question);
        }
      } else slots.push({ status: 'loaded', source, verdict });
    }

    const ifApproved =
      questions.length === 0
        ? undefined
        : planBudget(
            slots.map((slot) =>
              'status' in slot
                ? slot
                : { status: 'loaded', source: slot.source, verdict: { kind: 'approved' } },
            ),
            option.config,
            onDemand,
          );
    const shed = ifApproved === undefined ? undefined : previewRead?.(ifApproved, root);
    const anticipated = new Map(
      ifApproved?.parts.map((part, index) => [
        part.source,
        shed?.has(index) === true ? 0 : part.bodyTokens,
      ]),
    );
    const choice =
      questions.length === 0 || option.mode !== 'interactive'
        ? 'skip'
        : await option.confirm(
            {
              questions: questions.map((question) => {
                const header = skillHeaders.get(question.source);
                return {
                  ...question,
                  tokensRead:
                    anticipated.get(question.source) ??
                    (header === undefined ? 0 : estimateTextTokens(header.description)),
                };
              }),
              purpose: 'load',
              ledgerUnreadable: ledger?.kind === 'unavailable',
            },
            signal,
          );
    signal.throwIfAborted();
    if (choice === 'approve') {
      const recorded = this.ledger.approve(
        questions.map(({ source }) => source),
        'sheet',
      );
      if (recorded === 'saved') ledgerWritten = true;
      if (recorded === 'full' || recorded === 'unavailable') warnings.add(recorded);
    }
    const entries = slots.map((slot): InstructionEntry => {
      if ('status' in slot) return slot;
      if (choice === 'approve')
        return { status: 'loaded', source: slot.source, verdict: { kind: 'approved' } };
      skipForProcess(slot.source);
      return { status: 'skipped', source: slot.source, reason: 'by_choice' };
    });
    const declined = entries.filter(
      (entry) => entry.status === 'skipped' && entry.reason === 'by_choice',
    ).length;
    const budget =
      choice === 'approve' && ifApproved !== undefined
        ? ifApproved
        : planBudget(entries, option.config, onDemand);
    const cut = [
      ...budget.parts.filter((part) => part.cut).map(({ source }) => source.path),
      ...budget.omitted.map(({ path }) => path),
    ];
    if (autoAccepted.length !== 0) notices.push({ kind: 'auto_accepted', changes: autoAccepted });
    if (globalSkillsChanged !== 0)
      notices.push({ kind: 'global_skills_changed', count: globalSkillsChanged });
    if (declined !== 0) notices.push({ kind: 'declined', count: declined });
    if (headlessSkips.length !== 0) notices.push({ kind: 'headless_skip', paths: headlessSkips });
    if (cut.length !== 0) notices.push({ kind: 'cut', paths: cut });
    for (const kind of warnings) notices.push({ kind });
    return {
      root,
      off: undefined,
      entries: entries.filter(
        (entry) => entry.source.kind !== 'source' || !onDemand.has(entry.source),
      ),
      ...(skillScan === undefined
        ? {}
        : {
            skills: settleSkillsScan(
              skillScan,
              new Set(
                entries.flatMap((entry) => (entry.status === 'loaded' ? [entry.source] : [])),
              ),
            ),
          }),
      paths: files.paths,
      chainCut: files.chainCut,
      budget,
      notices,
      ledger: ledgerWritten ? this.ledger.read() : ledger,
      consent:
        option.mode === 'trust_flag'
          ? 'trust_flag'
          : declined !== 0 || headlessSkips.length !== 0
            ? 'declined'
            : entries.some(
                  (entry) => entry.status === 'loaded' && entry.verdict.kind !== 'notify_only',
                )
              ? 'ledger'
              : 'none',
    };
  }

  /** The report can inspect disk without granting, withdrawing, or replacing a loaded snapshot. */
  diskSources(option: InstructionsOption): ReadonlyMap<string, InstructionSource> {
    const root = this.snapshot?.root;
    if (option.mode === 'off' || root === undefined) return new Map();
    const discovered = discoverInstructions(root, this.home, option.config, this.estimates);
    const skills = option.skills?.enabled === true ? scanSources(scanSkills(root, this.home)) : [];
    return new Map(
      [...discovered.files, ...skills].flatMap((file) =>
        file.kind === 'source' ? [[file.path, file]] : [],
      ),
    );
  }

  changedOnDisk(source: InstructionSource, disk: ReadonlyMap<string, InstructionSource>): boolean {
    const candidate = disk.get(source.path);
    return candidate === undefined || sourceVersion(candidate) !== sourceVersion(source);
  }

  compareApproved(
    source: InstructionSource,
    digest: string,
    limit: number,
  ): InstructionLineDiff | undefined {
    const bytes = this.ledger.readBaseline(digest, false);
    const baseline = bytes === undefined ? undefined : decodeInstructionText(bytes);
    return baseline === undefined
      ? undefined
      : diffInstructionLines(baseline, source.normalizedText, limit);
  }

  async approveCurrent(
    source: InstructionSource,
    option: InstructionsOption,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
  ): Promise<RecordInstructionResult | 'skipped'> {
    const snapshot = this.snapshot;
    if (option.mode !== 'interactive' || snapshot === undefined || this.flight !== undefined)
      return 'stale';
    const entry = snapshot.entries.find((entry) => entry.source === source);
    if (
      entry?.status !== 'loaded' ||
      (entry.verdict.kind !== 'auto_accepted' && entry.verdict.kind !== 'notify_only')
    )
      return 'stale';
    if (this.changedOnDisk(source, this.diskSources(option))) return 'stale';
    const choice = await confirm(
      {
        questions: [
          {
            source,
            verdict: {
              kind: 'needs_consent',
              reasons: [],
              ...(entry.verdict.kind === 'auto_accepted' && entry.verdict.diff !== undefined
                ? { diff: entry.verdict.diff }
                : {}),
            },
          },
        ],
        purpose: 'approve_current',
        ledgerUnreadable: this.ledger.read().kind === 'unavailable',
      },
      signal,
    );
    signal.throwIfAborted();
    if (choice !== 'approve') return 'skipped';
    if (
      this.snapshot !== snapshot ||
      this.flight !== undefined ||
      this.changedOnDisk(source, this.diskSources(option))
    )
      return 'stale';
    const result = this.ledger.approve([source], 'trust_command');
    if (result === 'saved')
      this.snapshot = {
        ...snapshot,
        ledger: this.ledger.read(),
        entries: snapshot.entries.map((item) =>
          item === entry && source.layer !== 'global'
            ? { status: 'loaded', source, verdict: { kind: 'approved' } }
            : item,
        ),
      };
    return result;
  }

  withdraw(source: InstructionSource, option: InstructionsOption): boolean {
    const snapshot = this.snapshot;
    if (option.mode !== 'interactive' || snapshot === undefined || this.flight !== undefined)
      return false;
    if (!snapshot.entries.some((entry) => entry.source === source)) return false;
    const confirmed = this.ledger.withdraw(sourceConsentKey(source)) === 'withdrawn';
    const ledger = this.ledger.read();
    const key = instructionLedgerKey(sourceConsentKey(source));
    if (!confirmed) {
      this.pendingWithdrawals.add(key);
      this.snapshot = { ...snapshot, ledger };
      return false;
    }
    this.pendingWithdrawals.delete(key);
    const entries: InstructionEntry[] = snapshot.entries.map((entry) =>
      entry.source === source && source.layer !== 'global'
        ? { status: 'skipped', source, reason: 'revoked' }
        : entry,
    );
    this.snapshot = {
      ...snapshot,
      entries,
      budget: planBudget(entries, option.config),
      ledger,
      notices: [],
      consent: source.layer === 'global' ? snapshot.consent : 'declined',
    };
    return true;
  }

  withdrawalPending(source: InstructionSource): boolean {
    return this.pendingWithdrawals.has(instructionLedgerKey(sourceConsentKey(source)));
  }
}
