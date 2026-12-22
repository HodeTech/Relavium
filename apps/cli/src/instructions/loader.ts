import { setImmediate as waitForImmediate } from 'node:timers/promises';

import { parseSkillHeader } from '@relavium/core';
import { estimateTextTokens } from '@relavium/llm';
import { SKILL_BOUNDS } from '@relavium/shared';

import { resolveWorkRoot, type WorkRoot } from '../config/work-root.js';
import {
  settleSkillsScan,
  settledRule,
  settledSkill,
  type SkillsInventory,
} from '../skills/inventory.js';
import { scanSkills, type SkillsScan } from '../skills/scan.js';
import { listSkillFiles, type CheckedSkillEntry } from '../skills/files.js';
import {
  discoverIncludes,
  includeIssueCount,
  includedSources,
  newIncludeBudget,
  projectIncludes,
  retainIncludedTree,
  type IncludeParent,
} from './includes.js';
import { budgetInstructions, type InstructionBudget } from './budget.js';
import {
  discoverInstructions,
  type DiscoveredInstructionPath,
  type InstructionSkipReason,
  type InstructionSource,
  type InstructionSubject,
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
type AutomaticVerdict = Extract<InstructionVerdict, { kind: 'auto_accepted' }>;
type LoadedVerdict = Exclude<InstructionVerdict, { kind: 'skipped' | 'needs_consent' }>;

export interface InstructionQuestion {
  readonly source: InstructionSource;
  readonly verdict: AskVerdict;
  readonly tokensRead?: number;
  readonly catalog?: {
    readonly description: string;
    readonly group: string;
    readonly shadowsGlobal: boolean;
  };
  readonly onDemand?: 'manual' | 'scoped';
  readonly files?: readonly { readonly path: string; readonly script: boolean }[];
}

export interface InstructionConsentRequest {
  /** Already eligible for this load, independent of the answer and before context limits. */
  readonly available?: {
    readonly owned: number;
    readonly approved: number;
    readonly autoAccepted: number;
  };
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
  readonly skillFolders?: readonly string[];
  /** Only the version and decision survive discovery. Read the matching
   * checked source again for review, without retaining the include body. */
  readonly automaticGuidance?: ReadonlyMap<string, AutomaticVerdict>;
  readonly approvedIncludes?: ReadonlySet<string>;
  readonly discoveredIncludes?: readonly IncludeVersion[];
  readonly staticIncludes?: StaticIncludes;
  readonly includeIssues?: number;
  readonly paths: readonly DiscoveredInstructionPath[];
  readonly notices: readonly InstructionNoticeFact[];
  readonly budget: InstructionBudget | undefined;
  readonly chainCut: boolean;
  readonly ledger: InstructionLedgerRead | undefined;
  readonly consent: 'none' | 'ledger' | 'trust_flag' | 'declined';
}

const MAX_PROCESS_SKIPS = 2_048;
const processSkips = new Map<string, string>();

type IncludeVersion = InstructionSubject & Pick<InstructionSource, 'sha256' | 'realDigest'>;
type StaticIncludes = ReadonlyMap<
  InstructionSource,
  NonNullable<ReturnType<typeof discoverIncludes>>
>;

function includeVersion(source: InstructionSource): IncludeVersion {
  const { path, layer, rootKey, ledgerPath, includedFrom, sha256, realDigest } = source;
  return {
    path,
    layer,
    rootKey,
    ledgerPath,
    sha256,
    realDigest,
    ...(includedFrom === undefined ? {} : { includedFrom }),
  };
}

function automaticMetadata({ changed, baselineId }: AutomaticVerdict): AutomaticVerdict {
  return { kind: 'auto_accepted', changed, baselineId };
}

function sourceVersion(source: IncludeVersion): string {
  return `${instructionLedgerKey(sourceConsentKey(source))}\0${source.realDigest}\0${source.sha256}`;
}

function includeBranch<T extends InstructionSubject>(
  sources: readonly T[],
  root: InstructionSubject,
): ReadonlySet<T> {
  const included = new Set<T>();
  const paths = new Set([root.path]);
  for (let depth = 0; depth <= SKILL_BOUNDS.includeDepth; depth++) {
    for (const source of sources) {
      if (
        source.rootKey === root.rootKey &&
        (source.includedFrom === undefined
          ? source.path === root.path
          : paths.has(source.includedFrom))
      ) {
        included.add(source);
        paths.add(source.path);
      }
    }
  }
  return included;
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
  rules = false,
) {
  const matches = (source: InstructionEntry['source']) =>
    (source.layer === 'rules' || source.layer === 'rule') === rules;
  const parts = snapshot?.budget?.parts ?? [];
  let tokens = 0;
  let truncated = snapshot?.budget?.omitted.filter(matches).length ?? 0;
  const kept = new Set<InstructionSource>();
  for (const [index, part] of parts.entries()) {
    if (!matches(part.source)) continue;
    if (shed.has(index)) {
      truncated++;
      continue;
    }
    tokens += part.textTokens;
    if (part.cut) truncated += 1;
    kept.add(part.source);
  }
  return {
    tokens,
    truncated,
    sources: kept.size,
    skipped: rules
      ? (snapshot?.skills?.rules.filter((entry) => entry.status !== 'available').length ?? 0)
      : (snapshot?.entries.filter((entry) => entry.status === 'skipped' && matches(entry.source))
          .length ?? 0),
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
/** What a touch left unasked (ADR-0174 §3.6): the nested sources that need approval, and the includes of those already approved. */
export interface DeferredAdmission {
  readonly sources: InstructionSource[];
  readonly includes: InstructionSource[];
}

export class InstructionLoader {
  private readonly estimates: Map<string, number>;
  private readonly pendingWithdrawals: Set<string>;
  private snapshot: InstructionSnapshot | undefined;
  private flight: Promise<InstructionSnapshot> | undefined;
  private readonly ledger: InstructionLedger;
  private readonly additionalAutomatic: Map<string, AutomaticVerdict>;
  private readonly additionalIncludes: Set<string>;
  private readonly additionalPaths: Map<string, DiscoveredInstructionPath>;
  private pathsLimited: boolean;
  private readonly cwd: string;
  private readonly home: string;
  private readonly now: () => number;

  private readonly additionalNotice: ((fact: InstructionNoticeFact) => void) | undefined;
  constructor(
    cwd: string,
    home: string,
    now: () => number,
    retained?: InstructionLoader,
    additionalNotice?: (fact: InstructionNoticeFact) => void,
  ) {
    this.additionalNotice = additionalNotice;
    this.cwd = cwd;
    this.home = home;
    this.now = now;
    this.snapshot = retained?.snapshot;
    this.estimates = new Map(retained?.estimates);
    this.pendingWithdrawals = new Set(retained?.pendingWithdrawals);
    this.additionalAutomatic = new Map(retained?.additionalAutomatic);
    this.additionalIncludes = new Set(retained?.additionalIncludes);
    this.additionalPaths = new Map(retained?.additionalPaths);
    this.pathsLimited = retained?.pathsLimited ?? false;
    this.ledger = new InstructionLedger(home, now);
  }

  current(): InstructionSnapshot | undefined {
    return this.snapshot;
  }

  observeAdditionalPaths(paths: readonly DiscoveredInstructionPath[]): void {
    for (const path of paths) {
      const key = path.absolutePath + '\0' + (path.realPath ?? '') + '\0' + (path.identity ?? '');
      if (this.additionalPaths.has(key)) continue;
      if (this.additionalPaths.size >= SKILL_BOUNDS.visitedNames) {
        this.pathsLimited = true;
        break;
      }
      this.additionalPaths.set(key, path);
    }
  }

  writeFloorDiscovery() {
    const snapshot = this.snapshot;
    return snapshot === undefined || this.additionalPaths.size === 0
      ? snapshot
      : {
          root: snapshot.root,
          paths: [...snapshot.paths, ...this.additionalPaths.values()],
          skillFolders: snapshot.skillFolders,
          pathsLimited: this.pathsLimited,
        };
  }

  /**
   * Additional checked project bytes use the same ledger and confirmation as the startup snapshot. With `deferred`, a source that needs the
   * person's approval is not asked about and not waited for: it is appended there and left out of the result (ADR-0174 §3.6, `auto`'s
   * nested instruction files), so the caller can offer it once the turn is over.
   */
  async admitAdditional(
    sources: readonly InstructionSource[],
    option: InstructionsOption,
    signal: AbortSignal,
    allowQuestion = true,
    deferred?: InstructionSource[],
  ): Promise<ReadonlySet<InstructionSource>> {
    if (sources.length === 0 || option.mode === 'off') return new Set();
    if (option.mode === 'trust_flag') return new Set(sources);
    const ledger = this.ledger.read();
    const { allowed, questions, automatic } = this.evaluateAdditional(
      sources,
      option,
      ledger,
      signal,
      allowQuestion,
    );
    for (const [id, decision] of automatic) this.rememberAutomatic(id, decision);
    if (option.mode !== 'interactive' || questions.length === 0) return allowed;
    if (deferred !== undefined) {
      for (const { source } of questions) deferred.push(source);
      return allowed;
    }
    if (ledger.kind === 'unavailable') this.additionalNotice?.({ kind: 'unreadable' });
    const choice = await option.confirm(
      { questions, purpose: 'load', ledgerUnreadable: ledger.kind === 'unavailable' },
      signal,
    );
    signal.throwIfAborted();
    if (choice === 'approve') {
      const approveSources = () => {
        const approved = questions.map(({ source }) => source);
        const recorded = this.ledger.approve(approved, 'sheet');
        if (recorded !== 'saved')
          this.additionalNotice?.({ kind: recorded === 'full' ? 'full' : 'unavailable' });
        for (const source of approved) allowed.add(source);
      };
      approveSources();
    } else for (const { source } of questions) skipForProcess(source);
    return allowed;
  }

  private evaluateAdditional(
    sources: readonly InstructionSource[],
    option: Extract<InstructionsOption, { readonly config: unknown }>,
    ledger: InstructionLedgerRead | undefined,
    signal: AbortSignal,
    allowQuestion = true,
  ) {
    const allowed = new Set<InstructionSource>();
    // projectIncludes copies a source to attach the model-bound text. Keep the
    // original decision by version so that projection cannot promote a change.
    const automatic = new Map<string, AutomaticVerdict>();
    let autoAccepted = 0;
    const questions: InstructionQuestion[] = [];
    for (const source of sources) {
      signal.throwIfAborted();
      if (option.mode === 'trust_flag') {
        allowed.add(source);
        continue;
      }
      if (this.pendingWithdrawals.has(instructionLedgerKey(sourceConsentKey(source)))) continue;
      if (option.mode === 'interactive' && processSkips.has(sourceVersion(source))) continue;
      let verdict = evaluateInstruction(source, {
        mode: option.mode,
        config: option.config,
        saved: ledger === undefined ? undefined : savedInstructionConsent(ledger, source),
        now: this.now(),
        readBaseline: (hash) => this.ledger.readBaseline(hash),
      });
      if (verdict.kind === 'auto_accepted' && verdict.diff?.kind === 'known') {
        const result = this.ledger.autoAccept([
          { source, baselineId: verdict.baselineId, changed: verdict.changed },
        ])[0];
        if (result !== 'saved') verdict = { kind: 'needs_consent', reasons: ['new'] };
      }
      if (verdict.kind === 'needs_consent') {
        if (allowQuestion)
          questions.push({
            source,
            verdict,
            tokensRead: Math.min(source.tokens, option.config.maxFileTokens),
          });
      } else if (verdict.kind !== 'skipped') {
        if (verdict.kind === 'auto_accepted') {
          automatic.set(sourceVersion(source), verdict);
          autoAccepted++;
        }
        allowed.add(source);
      }
    }
    return { allowed, questions, autoAccepted, automatic };
  }

  private rememberAutomatic(id: string, decision: AutomaticVerdict): void {
    this.additionalAutomatic.set(id, automaticMetadata(decision));
    if (this.additionalAutomatic.size > MAX_PROCESS_SKIPS) {
      const oldest = this.additionalAutomatic.keys().next().value;
      if (oldest !== undefined) this.additionalAutomatic.delete(oldest);
    }
  }

  canRestoreAdditional(source: InstructionSource, option: InstructionsOption): boolean {
    if (option.mode === 'off') return false;
    if (option.mode === 'trust_flag') return true;
    return this.hasCurrentApproval(source, option.mode, option.config, this.ledger.read());
  }

  private hasCurrentApproval(
    source: InstructionSource,
    mode: 'interactive' | 'headless',
    config: Extract<InstructionsOption, { readonly config: unknown }>['config'],
    ledger: InstructionLedgerRead,
  ): boolean {
    if (
      this.pendingWithdrawals.has(instructionLedgerKey(sourceConsentKey(source))) ||
      (mode === 'interactive' && processSkips.has(sourceVersion(source)))
    )
      return false;
    const verdict = evaluateInstruction(source, {
      mode,
      config,
      saved: savedInstructionConsent(ledger, source),
      now: this.now(),
      // Exact accepted drift reaches its verdict before any baseline read. A
      // restore does not acquire approval for new content or make a new grant.
      readBaseline: () => undefined,
    });
    if (verdict.kind === 'auto_accepted' && verdict.diff === undefined) {
      this.rememberAutomatic(sourceVersion(source), verdict);
      return true;
    }
    return verdict.kind === 'approved';
  }

  async admitTouched(
    sources: readonly InstructionSource[],
    option: InstructionsOption,
    signal: AbortSignal,
    deferred?: DeferredAdmission,
  ): Promise<ReadonlySet<InstructionSource>> {
    const allowed = await this.admitAdditional(sources, option, signal, true, deferred?.sources);
    const root = this.snapshot?.root;
    if (root === undefined || allowed.size === 0) return allowed;
    const budget = newIncludeBudget();
    const targets = [...allowed].flatMap((source) => {
      const tree = discoverIncludes(source, source.normalizedText, root, this.home, budget);
      return tree === undefined ? [] : includedSources(tree);
    });
    this.observeAdditionalPaths(budget.paths);
    const admitted = await this.admitAdditional(targets, option, signal, true, deferred?.includes);
    this.rememberIncludes(admitted);
    return allowed;
  }

  /** The includes an earlier touch left unasked (ADR-0174 §3.6), asked about now: an approved one is projected from the next request. */
  async admitIncludes(
    includes: readonly InstructionSource[],
    option: InstructionsOption,
    signal: AbortSignal,
  ): Promise<ReadonlySet<InstructionSource>> {
    const admitted = await this.admitAdditional(includes, option, signal);
    this.rememberIncludes(admitted);
    return admitted;
  }

  private rememberIncludes(admitted: ReadonlySet<InstructionSource>): void {
    for (const child of admitted) {
      this.additionalIncludes.add(sourceVersion(child));
      if (this.additionalIncludes.size > MAX_PROCESS_SKIPS) {
        const oldest = this.additionalIncludes.values().next().value;
        if (oldest !== undefined) this.additionalIncludes.delete(oldest);
      }
    }
  }

  projectActiveIncludes(
    parent: IncludeParent,
    body: string,
    option: InstructionsOption,
    skill?: CheckedSkillEntry,
  ) {
    const snapshot = this.snapshot;
    if (snapshot?.root === undefined || option.mode === 'off') return undefined;
    const budget = newIncludeBudget();
    const tree = discoverIncludes(parent, body, snapshot.root, this.home, budget, skill);
    this.observeAdditionalPaths(budget.paths);
    if (tree === undefined) return undefined;
    const ledger = option.mode === 'trust_flag' ? undefined : this.ledger.read();
    return projectIncludes(tree, (source) => {
      if (option.mode === 'trust_flag') return true;
      const key = instructionLedgerKey(sourceConsentKey(source));
      const version = sourceVersion(source);
      if (
        this.pendingWithdrawals.has(key) ||
        (option.mode === 'interactive' && processSkips.has(version))
      )
        return false;
      return (
        snapshot.approvedIncludes?.has(version) === true ||
        this.additionalIncludes.has(version) ||
        (ledger !== undefined &&
          this.hasCurrentApproval(source, option.mode, option.config, ledger))
      );
    });
  }

  private findIncludeTrees(
    sources: readonly InstructionSource[],
    scan: SkillsScan | undefined,
    root: WorkRoot,
    signal?: AbortSignal,
  ) {
    const budget = newIncludeBudget();
    const authored = new Map<InstructionSource, { offset: number; skill?: CheckedSkillEntry }>();
    for (const entry of scan?.skills ?? [])
      if (entry.status === 'checked')
        authored.set(entry.source, {
          offset: entry.header.bodyOffset,
          skill: settledSkill(entry, true),
        });
    for (const entry of scan?.rules ?? [])
      if (entry.status === 'checked')
        authored.set(entry.source, { offset: entry.header.bodyOffset });
    const trees = new Map<InstructionSource, NonNullable<ReturnType<typeof discoverIncludes>>>();
    for (const source of sources) {
      signal?.throwIfAborted();
      if (!source.normalizedText.includes('@include ')) continue;
      const shape = authored.get(source);
      const body =
        shape === undefined
          ? source.normalizedText
          : (decodeInstructionBytes(source.bytes)?.slice(shape.offset).replaceAll('\r\n', '\n') ??
            '');
      const tree = discoverIncludes(source, body, root, this.home, budget, shape?.skill);
      if (tree !== undefined) trees.set(source, tree);
    }
    if (signal !== undefined) this.observeAdditionalPaths(budget.paths);
    return trees;
  }

  private projectIncludeTrees(
    entries: readonly InstructionEntry[],
    trees: ReturnType<InstructionLoader['findIncludeTrees']>,
    allowed: ReadonlySet<InstructionSource>,
    automatic: ReadonlyMap<string, AutomaticVerdict>,
    option: InstructionsOption,
    onDemand: ReadonlySet<InstructionSource>,
  ) {
    if (trees.size === 0) return undefined;
    const staticIncludes = new Map<
      InstructionSource,
      NonNullable<ReturnType<typeof discoverIncludes>>
    >();
    const visible = entries.flatMap((entry): InstructionEntry[] => {
      if (entry.source.kind !== 'source') return [entry];
      if (onDemand.has(entry.source)) return [];
      const tree = trees.get(entry.source);
      if (tree === undefined || entry.status !== 'loaded') return [entry];
      const projected = projectIncludes(tree, (child) => allowed.has(child));
      staticIncludes.set(
        entry.source,
        retainIncludedTree(tree, (child) => allowed.has(child)),
      );
      return [
        { ...entry, source: { ...entry.source, model: projected.model, tokens: projected.tokens } },
        ...projected.children.map(
          (source): InstructionEntry => ({
            status: 'loaded',
            source,
            verdict: automatic.get(sourceVersion(source)) ?? {
              kind: option.mode === 'trust_flag' ? 'trusted_by_flag' : 'approved',
            },
          }),
        ),
      ];
    });
    const live = new Set(
      entries.flatMap((entry) => (entry.status === 'loaded' ? [entry.source] : [])),
    );
    const issues = [...trees].reduce(
      (total, [source, tree]) =>
        total + (live.has(source) ? includeIssueCount(tree, (child) => allowed.has(child)) : 0),
      0,
    );
    return { visible, approved: new Set([...allowed].map(sourceVersion)), issues, staticIncludes };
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
      this.additionalAutomatic.clear();
      this.additionalIncludes.clear();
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
    const ruleModes = new Map(
      (skillScan?.rules ?? []).flatMap((entry) =>
        entry.status === 'checked' ? [[entry.source, entry.header.mode] as const] : [],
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

    const trees =
      option.skills?.enabled === true
        ? this.findIncludeTrees(
            slots.flatMap((slot) =>
              !('status' in slot) || slot.status === 'loaded' ? [slot.source] : [],
            ),
            skillScan,
            root,
            signal,
          )
        : new Map<InstructionSource, NonNullable<ReturnType<typeof discoverIncludes>>>();
    const children = [...trees.values()].flatMap(includedSources);
    // A global file's includes inherit its root key. An explicit reload
    // revisits only the versions found in this discovery, leaving skips
    // for unrelated global includes and other projects alone. Each child
    // still requires the normal evaluation and consent.
    if (reload && option.mode === 'interactive') {
      for (const child of children) processSkips.delete(sourceVersion(child));
    }
    const included = this.evaluateAdditional(children, option, ledger, signal);
    questions.push(...included.questions);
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
    const available = {
      owned: 0,
      approved: included.allowed.size - included.autoAccepted,
      autoAccepted: included.autoAccepted,
    };
    for (const slot of slots) {
      if (!('status' in slot) || slot.status !== 'loaded') continue;
      if (slot.verdict.kind === 'notify_only') available.owned++;
      else if (slot.verdict.kind === 'auto_accepted') available.autoAccepted++;
      else available.approved++;
    }
    const choice =
      questions.length === 0 || option.mode !== 'interactive'
        ? 'skip'
        : await option.confirm(
            {
              available,
              questions: questions.map((question) => {
                const header = skillHeaders.get(question.source);
                const ruleMode = ruleModes.get(question.source);
                return {
                  ...question,
                  tokensRead:
                    anticipated.get(question.source) ??
                    question.tokensRead ??
                    (header === undefined
                      ? 0
                      : estimateTextTokens(`- ${header.name}: ${header.description}`)),
                  ...(header === undefined
                    ? {}
                    : {
                        catalog: {
                          description: header.description,
                          group: question.source.path.split('/').slice(0, -2).join('/'),
                          shadowsGlobal:
                            skillScan?.skills.some(
                              (item) =>
                                item.status === 'shadowed' &&
                                item.scope === 'global' &&
                                item.nearer === question.source.path,
                            ) === true,
                        },
                      }),
                  ...(ruleMode === 'manual' || ruleMode === 'scoped' ? { onDemand: ruleMode } : {}),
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
      for (const { source } of included.questions) included.allowed.add(source);
    } else {
      for (const { source } of included.questions) skipForProcess(source);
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
    const includes = this.projectIncludeTrees(
      entries,
      trees,
      included.allowed,
      included.automatic,
      option,
      onDemand,
    );
    if (option.mode === 'headless')
      headlessSkips.push(
        ...children.filter((source) => !included.allowed.has(source)).map(({ path }) => path),
      );
    const budget =
      includes !== undefined
        ? planBudget(includes.visible, option.config)
        : choice === 'approve' && ifApproved !== undefined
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
    const automaticGuidance = new Map<string, AutomaticVerdict>();
    for (const entry of entries) {
      if (
        entry.status === 'loaded' &&
        onDemand.has(entry.source) &&
        entry.verdict.kind === 'auto_accepted'
      )
        automaticGuidance.set(sourceVersion(entry.source), automaticMetadata(entry.verdict));
    }
    for (const [id, decision] of included.automatic)
      automaticGuidance.set(id, automaticMetadata(decision));
    return {
      root,
      off: undefined,
      ...(automaticGuidance.size === 0 ? {} : { automaticGuidance }),
      entries:
        includes?.visible ??
        entries.filter((entry) => entry.source.kind !== 'source' || !onDemand.has(entry.source)),
      ...(skillScan === undefined
        ? {}
        : {
            skillFolders: [
              ...new Set(
                skillScan.skills.flatMap((entry) =>
                  entry.status === 'checked' ? [entry.folder.path] : [],
                ),
              ),
            ],
            skills: settleSkillsScan(
              skillScan,
              new Set(
                entries.flatMap((entry) => (entry.status === 'loaded' ? [entry.source] : [])),
              ),
            ),
          }),
      ...(includes === undefined
        ? {}
        : {
            approvedIncludes: includes.approved,
            discoveredIncludes: children.map(includeVersion),
            staticIncludes: includes.staticIncludes,
            includeIssues: includes.issues,
          }),
      paths: [...files.paths, ...(skillScan?.paths ?? [])],
      chainCut: files.chainCut,
      budget,
      notices,
      ledger:
        ledgerWritten || (includes !== undefined && option.mode !== 'trust_flag')
          ? this.ledger.read()
          : ledger,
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
  diskSources(
    option: InstructionsOption,
    extra: readonly InstructionSource[] = [],
  ): ReadonlyMap<string, InstructionSource> {
    const root = this.snapshot?.root;
    if (option.mode === 'off' || root === undefined) return new Map();
    const discovered = discoverInstructions(root, this.home, option.config, this.estimates);
    const scan = option.skills?.enabled === true ? scanSkills(root, this.home) : undefined;
    const sources = [
      ...discovered.files.filter((file) => file.kind === 'source'),
      ...scanSources(scan),
      ...extra,
    ];
    const current = new Map(sources.map((file) => [file.path, file]));
    if (scan !== undefined) {
      const trees = this.findIncludeTrees(sources, scan, root);
      for (const source of [...trees.values()].flatMap(includedSources))
        if (!current.has(source.path)) current.set(source.path, source);
    }
    return current;
  }

  changedOnDisk(source: InstructionSource, disk: ReadonlyMap<string, InstructionSource>): boolean {
    const candidate = disk.get(source.path);
    return candidate === undefined || sourceVersion(candidate) !== sourceVersion(source);
  }

  async approveSkillSource(
    path: string,
    option: InstructionsOption,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
  ): Promise<RecordInstructionResult | 'skipped'> {
    const snapshot = this.snapshot;
    if (
      option.mode !== 'interactive' ||
      snapshot?.root === undefined ||
      snapshot.skills === undefined ||
      this.flight !== undefined
    )
      return 'stale';
    const root = snapshot.root;
    const current = () => {
      const scan = scanSkills(root, this.home);
      const entry = [...scan.skills, ...scan.rules].find(
        (entry) => entry.status === 'checked' && entry.path === path,
      );
      return { entry, scan };
    };
    signal.throwIfAborted();
    const { entry, scan } = current();
    if (entry?.status !== 'checked') return 'stale';
    const source = entry.source;
    const ledger = this.ledger.read();
    const trees = this.findIncludeTrees([source], scan, root, signal);
    const children = [...trees.values()].flatMap(includedSources);
    const included = this.evaluateAdditional(children, option, ledger, signal);
    const saved = savedInstructionConsent(ledger, source);
    const digest = saved?.baseline?.sha256;
    const diff = digest === undefined ? undefined : this.compareApproved(source, digest, 60);
    const disclosure =
      'manifest' in entry
        ? {
            catalog: {
              description: entry.header.description,
              group: entry.path.split('/').slice(0, -2).join('/'),
              shadowsGlobal: false,
            },
            files: listSkillFiles(settledSkill(entry, true)),
          }
        : entry.header.mode === 'always'
          ? {}
          : { onDemand: entry.header.mode };
    const choice = await confirm(
      {
        purpose: 'approve_current',
        ledgerUnreadable: ledger.kind === 'unavailable',
        questions: [
          {
            source,
            ...disclosure,
            verdict: {
              kind: 'needs_consent',
              reasons: [],
              ...(diff === undefined ? {} : { diff }),
            },
          },
          ...included.questions,
        ],
      },
      signal,
    );
    signal.throwIfAborted();
    if (choice !== 'approve') return 'skipped';
    if (this.snapshot !== snapshot || this.flight !== undefined) return 'stale';
    const { entry: next, scan: checked } = current();
    if (next?.status !== 'checked' || sourceVersion(next.source) !== sourceVersion(source))
      return 'stale';
    const result = this.ledger.approve(
      [source, ...included.questions.map((question) => question.source)],
      'trust_command',
    );
    if (result !== 'saved') return result;
    processSkips.delete(sourceVersion(source));
    for (const { source: child } of included.questions) included.allowed.add(child);
    const paths = checked.paths;
    const refreshed = new Set(paths.map(({ absolutePath }) => absolutePath));
    const skills: SkillsInventory = {
      ...snapshot.skills,
      skills: snapshot.skills.skills.map((item) =>
        item.path === path && 'name' in entry ? settledSkill(entry, true) : item,
      ),
      rules: snapshot.skills.rules.map((item) =>
        item.path === path && 'file' in entry ? settledRule(entry, true) : item,
      ),
    };
    const branch = includeBranch(
      snapshot.entries.flatMap(({ source: item }) => (item.kind === 'source' ? [item] : [])),
      source,
    );
    const retained = snapshot.entries.filter(
      ({ source: item }) => item.kind !== 'source' || !branch.has(item),
    );
    const admitted: readonly InstructionEntry[] =
      'file' in entry && entry.header.mode === 'always'
        ? [{ status: 'loaded', source, verdict: { kind: 'approved' } }]
        : [];
    const projected = this.projectIncludeTrees(
      admitted,
      trees,
      included.allowed,
      included.automatic,
      option,
      new Set(),
    );
    const entries = [...retained, ...(projected?.visible ?? admitted)];
    const previous = snapshot.discoveredIncludes ?? [];
    const priorBranch = includeBranch(previous, source);
    const staticIncludes = new Map(
      [...(snapshot.staticIncludes ?? [])].filter(
        ([parent]) => parent.rootKey !== source.rootKey || parent.path !== source.path,
      ),
    );
    for (const [parent, tree] of projected?.staticIncludes ?? []) staticIncludes.set(parent, tree);
    const automaticGuidance = new Map(snapshot.automaticGuidance);
    for (const child of priorBranch) automaticGuidance.delete(sourceVersion(child));
    automaticGuidance.delete(sourceVersion(source));
    for (const [id, decision] of included.automatic)
      automaticGuidance.set(id, automaticMetadata(decision));
    this.snapshot = {
      ...snapshot,
      automaticGuidance,
      skills,
      entries,
      staticIncludes,
      discoveredIncludes: [
        ...previous.filter((item) => !priorBranch.has(item)),
        ...children.map(includeVersion),
      ],
      approvedIncludes: new Set([
        ...(snapshot.approvedIncludes ?? []),
        ...[...included.allowed].map(sourceVersion),
      ]),
      paths: [...snapshot.paths.filter((old) => !refreshed.has(old.absolutePath)), ...paths],
      ...('folder' in next
        ? { skillFolders: [...new Set([...(snapshot.skillFolders ?? []), next.folder.path])] }
        : {}),
      budget: planBudget(entries, option.config),
      ledger: this.ledger.read(),
    };
    return result;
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

  /** Compare the held text to the approval the person is reviewing.
   * Another chat may have changed it since the load decision. */
  approvalComparison(
    source: InstructionSource,
    loaded: LoadedVerdict | undefined,
    consent: InstructionLedgerRead,
    limit: number,
  ) {
    const saved = savedInstructionConsent(consent, source);
    const baseline = saved?.baseline;
    const exact = saved?.approvals.findLast(
      (grant) => grant.sha256 === source.sha256 && grant.real === source.realDigest,
    );
    let diff: InstructionLineDiff | undefined;
    if (loaded?.kind === 'auto_accepted' && baseline && !exact) {
      const cached = loaded.baselineId === baseline.id ? loaded.diff : undefined;
      diff = cached ?? this.compareApproved(source, baseline.sha256, limit);
    }
    return { exact, baseline, diff };
  }

  automaticDecision(item: IncludeVersion): AutomaticVerdict | undefined {
    const version = sourceVersion(item);
    if (this.withdrawalPending(item) || processSkips.has(version)) return undefined;
    return this.snapshot?.automaticGuidance?.get(version) ?? this.additionalAutomatic.get(version);
  }

  async approveCurrent(
    source: InstructionSource,
    option: InstructionsOption,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
    nested: () => readonly InstructionSource[] = () => [],
  ): Promise<RecordInstructionResult | 'skipped'> {
    const snapshot = this.snapshot;
    if (option.mode !== 'interactive' || snapshot === undefined || this.flight !== undefined)
      return 'stale';
    const entry = snapshot.entries.find((entry) => entry.source === source);
    const verdict = entry?.status === 'loaded' ? entry.verdict : this.automaticDecision(source);
    if (verdict?.kind !== 'auto_accepted' && verdict?.kind !== 'notify_only') return 'stale';
    const checked = () => this.diskSources(option, nested()).get(source.path);
    const current = checked();
    if (
      !current ||
      sourceVersion(current) !== sourceVersion(source) ||
      this.withdrawalPending(source)
    )
      return 'stale';
    // A managed report row holds no authority over new bytes. Present and
    // save the source rediscovered by the loader for this exact version.
    if (!entry) source = current;
    const consent = this.ledger.read();
    const { diff } = this.approvalComparison(
      source,
      verdict,
      consent,
      option.config.silentDriftLines,
    );
    const choice = await confirm(
      {
        questions: [
          {
            source,
            verdict: {
              kind: 'needs_consent',
              reasons: [],
              ...(diff === undefined ? {} : { diff }),
            },
          },
        ],
        purpose: 'approve_current',
        ledgerUnreadable: consent.kind === 'unavailable',
      },
      signal,
    );
    signal.throwIfAborted();
    if (choice !== 'approve') return 'skipped';
    if (
      this.snapshot !== snapshot ||
      this.flight !== undefined ||
      this.withdrawalPending(source) ||
      this.changedOnDisk(source, this.diskSources(option, nested()))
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

  readConsent(): InstructionLedgerRead {
    return this.ledger.read();
  }

  isAdmittedInclude(item: IncludeVersion): boolean {
    const version = sourceVersion(item);
    return (
      this.snapshot?.approvedIncludes?.has(version) === true &&
      !processSkips.has(version) &&
      !this.withdrawalPending(item)
    );
  }

  withdraw(
    source: InstructionSubject,
    option: InstructionsOption,
    active = false,
    reviewed?: readonly string[],
  ): boolean | 'stale' | 'full' {
    const snapshot = this.snapshot;
    if (option.mode !== 'interactive' || snapshot === undefined || this.flight !== undefined)
      return false;
    const matches = (candidate: InstructionSubject) =>
      candidate.rootKey === source.rootKey && candidate.ledgerPath === source.ledgerPath;
    const removesContent = (candidate: InstructionSubject) =>
      matches(candidate) && (candidate.layer !== 'global' || candidate.includedFrom !== undefined);
    const onDemand = [...(snapshot.skills?.skills ?? []), ...(snapshot.skills?.rules ?? [])].find(
      (item) =>
        ('manifest' in item || 'file' in item) &&
        item.path === source.path &&
        item.rootKey === source.rootKey &&
        item.ledgerPath === source.ledgerPath,
    );
    if (
      !active &&
      onDemand === undefined &&
      snapshot.discoveredIncludes?.some(matches) !== true &&
      !snapshot.entries.some((entry) => entry.source.kind === 'source' && matches(entry.source))
    )
      return false;
    const result = this.ledger.withdraw(sourceConsentKey(source), reviewed);
    const ledger = this.ledger.read();
    const key = instructionLedgerKey(sourceConsentKey(source));
    if (result !== 'withdrawn') {
      // A pre-write refusal neither creates nor clears an earlier sync uncertainty.
      this.snapshot = { ...snapshot, ledger };
      if (result !== 'unconfirmed') return result;
      this.pendingWithdrawals.add(key);
      return false;
    }
    const clearWithdrawal = () => {
      this.pendingWithdrawals.delete(key);
      for (const version of this.additionalAutomatic.keys())
        if (version.startsWith(key + '\0')) this.additionalAutomatic.delete(version);
      for (const version of this.additionalIncludes)
        if (version.startsWith(key + '\0')) this.additionalIncludes.delete(version);
    };
    clearWithdrawal();
    const ownsContent =
      removesContent(source) || snapshot.discoveredIncludes?.some(removesContent) === true;
    let entries: InstructionEntry[] = snapshot.entries.map((entry) =>
      entry.source.kind === 'source' && removesContent(entry.source)
        ? { status: 'skipped', source: entry.source, reason: 'revoked' }
        : entry,
    );
    let staticIncludes = snapshot.staticIncludes;
    const rebuildIncludes = () => {
      if (!ownsContent || !staticIncludes?.size) return;
      const trees = new Map<InstructionSource, NonNullable<ReturnType<typeof discoverIncludes>>>();
      const loaded = new Map(
        entries.flatMap((entry) =>
          entry.status === 'loaded' && entry.source.includedFrom === undefined
            ? [[sourceVersion(entry.source), entry]]
            : [],
        ),
      );
      const allowed = new Set<InstructionSource>();
      const replaced = new Set<InstructionEntry>();
      const parents: InstructionEntry[] = [];
      for (const [parent, tree] of staticIncludes) {
        const entry = loaded.get(sourceVersion(parent));
        if (entry === undefined) continue;
        trees.set(parent, tree);
        replaced.add(entry);
        parents.push({ ...entry, source: parent });
        for (const child of includedSources(tree)) if (!removesContent(child)) allowed.add(child);
      }
      const automatic = new Map<string, AutomaticVerdict>();
      for (const entry of entries) {
        if (
          entry.status === 'loaded' &&
          entry.source.includedFrom !== undefined &&
          entry.verdict.kind === 'auto_accepted'
        )
          automatic.set(sourceVersion(entry.source), entry.verdict);
      }
      const projected = this.projectIncludeTrees(
        parents,
        trees,
        allowed,
        automatic,
        option,
        new Set(),
      );
      staticIncludes = projected?.staticIncludes ?? new Map();
      entries = [
        ...entries.filter(
          (entry) =>
            !replaced.has(entry) &&
            (entry.status !== 'loaded' || entry.source.includedFrom === undefined),
        ),
        ...(projected?.visible ?? parents),
      ];
    };
    rebuildIncludes();
    const publishWithdrawal = () => {
      const inventory = snapshot.skills;
      const skills =
        onDemand === undefined || inventory === undefined || source.layer === 'global'
          ? inventory
          : {
              ...inventory,
              skills: inventory.skills.map((entry) => {
                if ('builtin' in entry) return entry;
                return 'manifest' in entry && entry === onDemand
                  ? { ...entry, status: 'not_approved' as const }
                  : entry;
              }),
              rules: inventory.rules.map((entry) =>
                'file' in entry && entry === onDemand
                  ? { ...entry, status: 'not_approved' as const }
                  : entry,
              ),
            };
      this.snapshot = {
        ...snapshot,
        entries,
        automaticGuidance: new Map(
          [...(snapshot.automaticGuidance ?? [])].filter(
            ([version]) => !version.startsWith(key + '\0'),
          ),
        ),
        budget: planBudget(entries, option.config),
        ledger,
        notices: [],
        ...(skills === undefined ? {} : { skills }),
        ...(staticIncludes === undefined ? {} : { staticIncludes }),
        ...(snapshot.approvedIncludes === undefined
          ? {}
          : {
              approvedIncludes: new Set(
                [...snapshot.approvedIncludes].filter((version) => !version.startsWith(key + '\0')),
              ),
            }),
        consent: ownsContent ? 'declined' : snapshot.consent,
      };
    };
    publishWithdrawal();
    return true;
  }

  withdrawalPending(source: InstructionSubject): boolean {
    return this.pendingWithdrawals.has(instructionLedgerKey(sourceConsentKey(source)));
  }
}
