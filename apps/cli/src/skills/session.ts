import {
  buildSkillCatalog,
  SKILL_UNAVAILABLE,
  type SkillCatalog,
  type SkillSessionPort,
  type SkillToolTurn,
  type ToolDelegateName,
} from '@relavium/core';
import type {
  createActiveContextStore,
  SessionActiveContextCommit,
  SessionActiveContextItem,
} from '@relavium/db';
import { SKILL_BOUNDS, sanitizeModelBoundText } from '@relavium/shared';

import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import type { InstructionSource, InstructionSubject } from '../instructions/discover.js';
import type { IncludeParent } from '../instructions/includes.js';
import type { InstructionLoader } from '../instructions/loader.js';

import {
  activeBody,
  activeKey,
  activeSource,
  sameActiveVersion,
  type ActiveBody,
  type ActiveSource,
} from './active.js';
import {
  listSkillFiles,
  loadRuleBody,
  loadSkillBody,
  readSkillHelper,
  type CheckedRuleEntry,
  type CheckedSkillEntry,
} from './files.js';
import type { BuiltinSkillEntry, SkillsInventory } from './inventory.js';

import { classified } from '../diagnostics/source.js';

type ActiveStore = ReturnType<typeof createActiveContextStore>;

/** Keep the original failure identity across the loader and the interactive host. */
function persistIdle(store: ActiveStore, update: SessionActiveContextCommit): void {
  try {
    store.commitIdle(update);
  } catch (cause) {
    throw classified('persistence_failed', cause);
  }
}
type ActivateResult = 'active' | 'already_active' | 'not_approved' | 'unavailable' | 'limit';
type CheckedEntry = CheckedSkillEntry | BuiltinSkillEntry | CheckedRuleEntry;
type ActiveIncludeProjector = (
  source: IncludeParent,
  body: string,
  skill?: CheckedSkillEntry,
) => ReturnType<InstructionLoader['projectActiveIncludes']>;
/** Whether two builds of one source include the same files (by version), in the same order. */
function sameIncludes(a: ActiveBody, b: ActiveBody): boolean {
  return (
    a.included.length === b.included.length &&
    a.included.every(
      (item, index) =>
        item.sha256 === b.included[index]?.sha256 &&
        item.realDigest === b.included[index]?.realDigest,
    )
  );
}

interface StagedBody {
  readonly body: ActiveBody;
  readonly sameTurn: boolean;
}

/** Holds checked bodies only in the current session. The database sees just the version rows. */
export class ChatSkills implements SkillSessionPort {
  #inventory: SkillsInventory | undefined;
  #skills = new Map<string, CheckedSkillEntry | BuiltinSkillEntry>();
  #sources = new Map<string, CheckedEntry>();
  #rows: readonly SessionActiveContextItem[] = [];
  #bodies = new Map<string, ActiveBody>();
  #projection: readonly ActiveBody[] = [];
  #stage: Map<string, StagedBody> | undefined;
  #required: ActiveBody | undefined;
  #store: ActiveStore | undefined;
  #hydrated = false;
  #catalog: { window: number | undefined; value: SkillCatalog } | undefined;
  #changed: string[] = [];
  #toolNotices: string[] = [];
  #restoreNested: ((item: SessionActiveContextItem) => InstructionSource | undefined) | undefined;
  #includeProjection: ActiveIncludeProjector | undefined;

  readonly sessionId: string;
  readonly #config: Pick<ResolvedInstructionsConfig, 'maxFileTokens' | 'maxTokens'>;
  readonly #catalogTokens: number;
  readonly #frame: (body: ActiveBody) => string;

  constructor(
    sessionId: string,
    config: Pick<ResolvedInstructionsConfig, 'maxFileTokens' | 'maxTokens'>,
    catalogTokens: number,
    frame: (body: ActiveBody) => string,
  ) {
    this.sessionId = sessionId;
    this.#config = config;
    this.#catalogTokens = catalogTokens;
    this.#frame = frame;
  }

  get inventory(): SkillsInventory | undefined {
    return this.#inventory;
  }

  setInventory(
    inventory: SkillsInventory | undefined,
    restoreNested?: (item: SessionActiveContextItem) => InstructionSource | undefined,
    projectIncludes?: ActiveIncludeProjector,
    revalidate = false,
    withdrawn?: InstructionSubject,
  ): void {
    this.#restoreNested = restoreNested;
    this.#includeProjection = projectIncludes;
    if (inventory === this.#inventory) {
      if (inventory !== undefined && revalidate) this.#restoreSafely(withdrawn);
      return;
    }
    this.#inventory = inventory;
    this.#catalog = undefined;
    this.#skills = new Map();
    this.#sources = new Map();
    for (const entry of inventory?.skills ?? []) {
      if ('manifest' in entry) {
        this.#skills.set(entry.name, entry);
        this.#sources.set(activeKey(activeSource(entry)), entry);
      }
    }
    for (const entry of inventory?.builtins ?? []) {
      this.#skills.set(entry.name, entry);
      this.#sources.set(activeKey(activeSource(entry)), entry);
    }
    for (const entry of inventory?.rules ?? []) {
      if ('file' in entry) this.#sources.set(activeKey(activeSource(entry)), entry);
    }
    this.#restoreSafely(withdrawn);
  }

  bindStore(store: ActiveStore): void {
    this.#store = store;
    if (!this.#hydrated) this.#restoreSafely();
  }

  #restoreSafely(withdrawn?: InstructionSubject): void {
    try {
      this.#restore(withdrawn);
    } catch (cause) {
      this.#hydrated = false;
      this.#inventory = undefined;
      this.#skills.clear();
      this.#sources.clear();
      this.#restoreNested = undefined;
      this.#bodies.clear();
      this.#catalog = undefined;
      this.#stage = undefined;
      this.#required = undefined;
      this.#refreshProjection();
      throw cause;
    }
  }

  #restore(withdrawn?: InstructionSubject): void {
    const store = this.#store;
    if (store === undefined || this.#inventory === undefined) return;
    const expected = this.#hydrated ? this.#rows : store.load(this.sessionId);
    const next: SessionActiveContextItem[] = [];
    const bodies = new Map<string, ActiveBody>();
    const dropped: string[] = [];
    let tokens = 0;
    for (const item of expected) {
      const key = activeKey(item);
      if (item.state === 'suppressed') {
        next.push(item);
        continue;
      }
      const entry = this.#sources.get(key);
      const restoredBody = () => {
        if (item.kind === 'nested_instruction') return this.#readNested(item);
        return entry !== undefined && sameActiveVersion(item, entry)
          ? this.#read(entry)
          : undefined;
      };
      const body = restoredBody();
      if (body === undefined || tokens + body.totalTokens > this.#config.maxTokens) {
        // Deliberate withdrawal has its own result. Only unexpected drops
        // should tell the operator that a source changed on disk.
        if (withdrawn?.rootKey !== item.rootKey || withdrawn.ledgerPath !== item.relPath)
          dropped.push(entry === undefined ? item.relPath : activeSource(entry).label);
        continue;
      }
      tokens += body.totalTokens;
      next.push(item);
      bodies.set(key, body);
    }
    if (next.length !== expected.length)
      persistIdle(store, { sessionId: this.sessionId, expected, next });
    this.#rows = next;
    this.#bodies = bodies;
    this.#hydrated = true;
    this.#refreshProjection();
    this.#changed.push(...dropped);
  }

  claimChanged(): readonly string[] {
    return this.#changed.splice(0);
  }

  claimToolNotices(): readonly string[] {
    return this.#toolNotices.splice(0);
  }

  #read(entry: CheckedEntry): ActiveBody | undefined {
    const body = 'manifest' in entry ? loadSkillBody(entry) : loadRuleBody(entry);
    const source = activeSource(entry);
    const builtin = 'builtin' in entry;
    const includeEntry = 'manifest' in entry && !builtin ? entry : undefined;
    const projection =
      body === undefined || !body.includes('@include ') || builtin
        ? undefined
        : this.#includeProjection?.(
            {
              ...source,
              path: entry.path,
              layer: 'scope' in entry ? (entry.scope === 'global' ? 'global' : 'skill') : 'rule',
              depth: 0,
            },
            body,
            includeEntry,
          );
    return body === undefined
      ? undefined
      : activeBody(source, body, this.#config.maxFileTokens, projection);
  }

  #readNested(item: SessionActiveContextItem): ActiveBody | undefined {
    const source = this.#restoreNested?.(item);
    return source === undefined || !sameActiveVersion(item, source)
      ? undefined
      : this.#nestedBody(source);
  }

  #nestedBody(source: InstructionSource): ActiveBody {
    return activeBody(
      activeSource(source),
      source.normalizedText,
      this.#config.maxFileTokens,
      this.#includeProjection?.(source, source.normalizedText),
    );
  }

  catalog(window: number | undefined): SkillCatalog {
    if (this.#catalog !== undefined && this.#catalog.window === window) return this.#catalog.value;
    // Product-owned skills lead the catalog: its fitting drops from the END, so Relavium's own guidance survives
    // a tight budget while the project's nearest-first skills follow.
    const available = [...this.#skills.values()].filter((entry) => entry.status === 'available');
    const approved = [
      ...available.filter((entry) => 'builtin' in entry),
      ...available.filter((entry) => !('builtin' in entry)),
    ].map((entry) => entry.header);
    const value = buildSkillCatalog(approved, window, this.#catalogTokens);
    this.#catalog = { window, value };
    return value;
  }

  projection(): readonly ActiveBody[] {
    return this.#projection;
  }

  required(): ActiveBody | undefined {
    return this.#required;
  }

  #refreshProjection(): void {
    const staged = [...(this.#stage?.values() ?? [])].filter(({ sameTurn }) => sameTurn);
    const shown = new Map(this.#bodies);
    for (const { body } of staged) shown.set(activeKey(body), body);
    this.#projection = Object.freeze([...shown.values()]);
  }

  modelDelegates(): readonly ToolDelegateName[] {
    return ['useSkill', 'readSkillFile'];
  }

  hasModelTools(): boolean {
    for (const entry of this.#skills.values()) if (entry.status === 'available') return true;
    return false;
  }

  prepareTurn(): void {
    this.discardTurn();
    this.#stage = new Map();
  }

  discardTurn(): void {
    this.#required = undefined;
    if (this.#stage === undefined) return;
    const changed = [...this.#stage.values()].some(({ sameTurn }) => sameTurn);
    this.#stage = undefined;
    if (changed) this.#refreshProjection();
  }

  isActive(source: ActiveSource): boolean {
    const body = this.#bodies.get(activeKey(source));
    return body !== undefined && sameActiveVersion(body, source);
  }

  isActiveOrStaged(source: ActiveSource): boolean {
    const staged = this.#stage?.get(activeKey(source));
    return (
      (staged !== undefined && sameActiveVersion(staged.body, source)) || this.isActive(source)
    );
  }

  hasBody(kind: ActiveSource['kind'], relPath: string): boolean {
    const key = activeKey({ kind, relPath });
    return this.#stage?.has(key) === true || this.#bodies.has(key);
  }

  isSuppressed(source: ActiveSource): boolean {
    return this.#rows.some(
      (item) =>
        item.kind === source.kind &&
        item.relPath === source.relPath &&
        item.rootKey === source.rootKey &&
        item.state === 'suppressed',
    );
  }

  stageSkill(name: string, sameTurn: boolean): ActivateResult {
    const entry = this.#skills.get(name);
    if (entry === undefined) return 'unavailable';
    if (entry.status !== 'available') return 'not_approved';
    const body = this.#read(entry);
    return body === undefined ? 'unavailable' : this.#stageBody(body, sameTurn);
  }

  requireSkill(name: string): ActivateResult {
    const result = this.stageSkill(name, true);
    const entry = this.#skills.get(name);
    if (entry !== undefined && (result === 'active' || result === 'already_active')) {
      const key = activeKey(activeSource(entry));
      this.#required = this.#stage?.get(key)?.body ?? this.#bodies.get(key);
    }
    return result;
  }

  stageRule(entry: CheckedRuleEntry, sameTurn: boolean): ActivateResult {
    if (entry.header.mode === 'always') return 'unavailable';
    if (entry.status !== 'available') return 'not_approved';
    const body = this.#read(entry);
    return body === undefined ? 'unavailable' : this.#stageBody(body, sameTurn);
  }

  stageNested(source: InstructionSource, sameTurn: boolean): ActivateResult {
    return this.#stageBody(this.#nestedBody(source), sameTurn);
  }

  /**
   * Build every ACTIVE nested instruction source again and stage the ones whose includes have changed since, in place of the body
   * held (an include the person approved after the turn that left it out, ADR-0174 §3.6: it is projected when its source's body is
   * built, and any number of active sources may include the same file). A source that is not active is never activated by this, and
   * the same version with the same includes stays as it is. Returns the paths of the sources staged and of those that did not fit.
   */
  refreshNested(): { readonly refreshed: readonly string[]; readonly limited: readonly string[] } {
    const refreshed: string[] = [];
    const limited: string[] = [];
    for (const row of this.#rows) {
      if (row.kind !== 'nested_instruction' || row.state !== 'active') continue;
      const source = this.#restoreNested?.(row);
      if (source === undefined || !sameActiveVersion(row, source)) continue;
      const outcome = this.#stageBody(this.#nestedBody(source), false, true);
      if (outcome === 'active') refreshed.push(source.path);
      else if (outcome === 'limit') limited.push(source.path);
    }
    return { refreshed, limited };
  }

  #stageBody(body: ActiveBody, sameTurn: boolean, refresh = false): ActivateResult {
    const stage = this.#stage;
    if (stage === undefined || this.#store === undefined) return 'unavailable';
    const key = activeKey(body);
    const previous = stage.get(key)?.body ?? this.#bodies.get(key);
    if (
      previous !== undefined &&
      sameActiveVersion(previous, body) &&
      !(refresh && !sameIncludes(previous, body))
    )
      return 'already_active';
    const occupied = new Map(this.#bodies);
    for (const [stagedKey, item] of stage) occupied.set(stagedKey, item.body);
    occupied.set(key, body);
    const items = [...occupied.values()];
    if (
      items.length > SKILL_BOUNDS.activeItems ||
      items.filter(({ kind }) => kind === 'rule').length > SKILL_BOUNDS.activeRules ||
      items.reduce((total, item) => total + item.totalTokens, 0) > this.#config.maxTokens
    )
      return 'limit';
    stage.set(key, { body, sameTurn });
    if (sameTurn) this.#refreshProjection();
    return 'active';
  }

  pending(sequence: number): SessionActiveContextCommit | undefined {
    const stage = this.#stage;
    if (stage === undefined || stage.size === 0) return;
    const expected = this.#rows;
    const next = expected.filter((item) => !stage.has(activeKey(item)));
    let ordinal = next.reduce(
      (max, row) => (row.activatedSeq === sequence ? Math.max(max, row.activatedOrdinal + 1) : max),
      0,
    );
    for (const { body } of stage.values()) {
      next.push({
        kind: body.kind,
        relPath: body.relPath,
        rootKey: body.rootKey,
        sha256: body.sha256,
        realDigest: body.realDigest,
        state: 'active',
        activatedSeq: sequence,
        activatedOrdinal: ordinal++,
      });
    }
    return { sessionId: this.sessionId, expected, next };
  }

  acknowledge(update: SessionActiveContextCommit): void {
    const stage = this.#stage;
    if (stage === undefined) return;
    for (const [key, { body }] of stage) {
      this.#bodies.delete(key);
      this.#bodies.set(key, body);
    }
    this.#rows = update.next;
    this.#stage = undefined;
    this.#required = undefined;
    this.#refreshProjection();
  }

  commitIdle(sequence: number): void {
    const update = this.pending(sequence);
    if (update === undefined || this.#store === undefined) return;
    persistIdle(this.#store, update);
    this.acknowledge(update);
  }

  stopIdle(source: ActiveSource): boolean {
    const store = this.#store;
    const key = activeKey(source);
    const old = this.#bodies.get(key);
    if (store === undefined || old === undefined || this.#stage !== undefined) return false;
    const expected = this.#rows;
    const next = expected.flatMap((row): readonly SessionActiveContextItem[] => {
      if (activeKey(row) !== key) return [row];
      return row.kind === 'rule' ? [{ ...row, state: 'suppressed' }] : [];
    });
    persistIdle(store, { sessionId: this.sessionId, expected, next });
    this.#rows = next;
    this.#bodies.delete(key);
    this.#refreshProjection();
    return true;
  }

  beginTurn(): SkillToolTurn {
    if (!this.hasModelTools()) return {};
    let uses = 0;
    return {
      useSkill: (name, signal) => {
        if (++uses > SKILL_BOUNDS.usesPerTurn || name === null || signal?.aborted === true)
          return Promise.resolve(SKILL_UNAVAILABLE);
        const outcome = this.stageSkill(name, false);
        if (outcome === 'limit')
          this.#toolNotices.push(`Too many active items: ${name} not loaded · /skills`);
        if (outcome === 'active') this.#toolNotices.push(`skill ${name} loaded · /skills`);
        const entry = this.#skills.get(name);
        if (entry === undefined || (outcome !== 'active' && outcome !== 'already_active'))
          return Promise.resolve(SKILL_UNAVAILABLE);
        const key = activeKey(activeSource(entry));
        const body = this.#stage?.get(key)?.body ?? this.#bodies.get(key);
        if (body === undefined) return Promise.resolve(SKILL_UNAVAILABLE);
        const helpers = listSkillFiles(entry)
          .map(({ path }) => sanitizeModelBoundText(path, { singleLine: true }).text)
          .join(', ');
        return Promise.resolve(
          this.#frame(body) + 'Files in this skill folder: ' + (helpers || 'none'),
        );
      },
      readSkillFile: (name, path, signal) => {
        const entry = this.#skills.get(name);
        return Promise.resolve(
          entry === undefined || signal?.aborted === true
            ? SKILL_UNAVAILABLE
            : readSkillHelper(entry, path),
        );
      },
    };
  }
}
