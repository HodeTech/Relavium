import { homedir } from 'node:os';

import { sanitizeModelBoundText } from '@relavium/shared';

import { classified } from '../diagnostics/source.js';
import type { WorkRoot } from '../config/work-root.js';
import type { InstructionBudget } from '../instructions/budget.js';
import {
  InstructionLoader,
  measureInstructions,
  type DeferredAdmission,
  type InstructionConsentDelegate,
  type InstructionNoticeFact,
  type InstructionSnapshot,
} from '../instructions/loader.js';
import {
  readNestedInstruction,
  type InstructionSource,
  type InstructionSubject,
} from '../instructions/discover.js';
import type { InstructionsOption } from '../instructions/options.js';
import { formatLineChanges } from '../render/notation.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { scrubConsentText } from '../render/tui/run-card-model.js';
import type { ChatRequestContext } from './request-context-port.js';
import { SkillTouches, type TouchActivation } from '../skills/touch.js';

interface InstructionSessionOptions {
  readonly cwd: string;
  readonly home: string | undefined;
  readonly now: () => number;
  readonly option: InstructionsOption;
  readonly context: ChatRequestContext;
  readonly retainedContext?: ChatRequestContext | undefined;
  readonly signal: AbortSignal;
  readonly onFault: () => void;
  readonly onAdditionalNotice?: (fact: InstructionNoticeFact) => void;
}

type ContextFit = ReturnType<ChatRequestContext['fitInstructions']>;
const retainedLoaders = new WeakMap<ChatRequestContext, InstructionLoader>();
const touchBySnapshot = new WeakMap<InstructionSnapshot, SkillTouches>();
/** The most touched files whose nested instruction sources wait for an offer after the turn (ADR-0174 §3.6); more are dropped. */
const MAX_DEFERRED_OFFERS = 16;

/** A nested source (or include) that needs approval and was not waited for: whether the offer after the turn will include it. */
export interface DeferredSource {
  readonly path: string;
  readonly queued: boolean;
}

/** What a touch of a file found: how many sources did not fit, how many stayed out, which became active, and which wait for approval. */
interface TouchOutcome {
  readonly limited: number;
  readonly skipped: number;
  readonly activated: readonly TouchActivation[];
  /** The nested sources that need the person's approval and were not waited for (`auto` only), each named once per turn. */
  readonly deferred: readonly DeferredSource[];
}

/**
 * The notice for a nested instruction source that `auto` did not wait for: it is offered once the turn is over (ADR-0174 §3.6). One more
 * than the offer's cap is not queued, and the notice says how to be asked.
 */
export function nestedDeferredNotice(path: string, queued = true): string {
  return queued
    ? `Not loaded: ${safePath(path)} needs your approval. It will be offered after this turn.`
    : `Not loaded: ${safePath(path)} needs your approval. It will not be offered after this turn: read a file in its folder again to be asked.`;
}

/** The retraction of {@link nestedDeferredNotice}'s promise: the turn that named the sources did not finish, so nothing is offered. */
export const NESTED_NOT_OFFERED_NOTICE =
  'Instruction sources named in this turn will not be offered: the turn did not finish. Read a file in their folder again to be asked.';

/** What the offer after a turn made of the sources and includes it left unasked. */
export interface DeferredOffer {
  /** Sources that became active, from the next turn. */
  readonly activated: readonly TouchActivation[];
  /** What the person should be told besides: sources that did not fit, or an approved include a full context could not take. */
  readonly notices: readonly string[];
}

/** Per-surface custody of a loader and its current model projection. The loader itself can be reseated. */
export function createInstructionSession(opts: InstructionSessionOptions) {
  const { option, context, signal } = opts;
  const previous =
    opts.retainedContext === undefined ? undefined : retainedLoaders.get(opts.retainedContext);
  const retained =
    option.mode === 'off' || previous?.current()?.off !== undefined ? undefined : previous;
  const loader = new InstructionLoader(
    opts.cwd,
    opts.home ?? homedir(),
    opts.now,
    retained,
    opts.onAdditionalNotice,
  );
  retainedLoaders.set(context, loader);
  let window: number | undefined;
  let initial: Promise<boolean> | undefined;
  let reloading: Promise<void> | undefined;
  let fit: ContextFit | undefined;
  let suppressRetainedNotices = retained?.current() !== undefined;
  let notifiedSnapshot: InstructionSnapshot | undefined;
  let projectedSnapshot = retained?.current();
  const notifiedSheds = new Set<number>();
  // `auto` acts on its own, so a nested source that needs approval does not stall the turn: it is left out, named in a notice, and offered
  // after the turn (ADR-0174 §3.6). The chat sets this before each turn from the mode it is in.
  let deferNested: () => boolean = () => false;
  const deferredTouches = new Set<string>();
  const deferredIncludes = new Map<string, InstructionSource>();
  // A source is named once in the turn, however many files in its folder the model touches.
  const named = new Set<string>();
  if (option.mode === 'off') context.fitInstructions(undefined, undefined);

  function project(snapshot: InstructionSnapshot, withdrawn?: InstructionSubject): void {
    context.skills?.setInventory(
      snapshot.skills,
      (item) => {
        if (
          snapshot.root === undefined ||
          option.mode === 'off' ||
          item.rootKey !== snapshot.root.key
        )
          return undefined;
        let path: string;
        try {
          path = decodeURIComponent(item.relPath);
        } catch {
          return undefined;
        }
        const source = readNestedInstruction(
          snapshot.root,
          opts.home ?? homedir(),
          path,
          option.config.extraFiles,
          (witness) => loader.observeAdditionalPaths([witness]),
        );
        return source !== undefined && loader.canRestoreAdditional(source, option)
          ? source
          : undefined;
      },
      (source, body, skill) => loader.projectActiveIncludes(source, body, option, skill),
      projectedSnapshot !== snapshot,
      withdrawn,
    );
    projectedSnapshot = snapshot;
    fit = context.fitInstructions(snapshot.budget, window, snapshot.root);
  }

  function resolve(snapshot: InstructionSnapshot): void {
    signal.throwIfAborted();
    project(snapshot);
  }

  function previewRead(budget: InstructionBudget, root: WorkRoot): ReadonlySet<number> {
    if (window === undefined) return new Set();
    return context.fork().fitInstructions(budget, window, root).shed;
  }

  function prepare(): Promise<boolean> {
    initial ??= loader
      .load(option, signal, false, previewRead)
      .then((snapshot) => {
        resolve(snapshot);
        return true;
      })
      .catch((cause: unknown) => {
        if (signal.aborted) return false;
        classified('configuration_invalid', cause);
        // A missing consent UI or an unexpected loader fault does not publish any instruction content.
        fit = context.fitInstructions(undefined, window);
        opts.onFault();
        return true;
      });
    return initial;
  }

  const deferredOffers = (): number => deferredTouches.size + deferredIncludes.size;

  async function touchSources(
    canonical: string,
    sameTurn: boolean,
    callerSignal: AbortSignal | undefined,
    defer: boolean,
  ): Promise<TouchOutcome | undefined> {
    const current = loader.current();
    const actor = context.skills;
    if (
      current?.root === undefined ||
      actor === undefined ||
      option.mode === 'off' ||
      signal.aborted
    )
      return undefined;
    const active = callerSignal === undefined ? signal : AbortSignal.any([signal, callerSignal]);
    let touches = touchBySnapshot.get(current);
    if (touches === undefined) {
      touches = new SkillTouches(current.root, opts.home ?? homedir(), option.config.extraFiles);
      touchBySnapshot.set(current, touches);
    }
    const deferred: DeferredAdmission = { sources: [], includes: [] };
    const result = await touches.touch(
      actor,
      canonical,
      sameTurn,
      active,
      (sources) => loader.admitTouched(sources, option, active, defer ? deferred : undefined),
      (paths) => loader.observeAdditionalPaths(paths),
    );
    const sourcesQueued =
      deferred.sources.length > 0 &&
      (deferredTouches.has(canonical) || deferredOffers() < MAX_DEFERRED_OFFERS);
    if (sourcesQueued) deferredTouches.add(canonical);
    const left: DeferredSource[] = deferred.sources.map(({ path }) => ({
      path,
      queued: sourcesQueued,
    }));
    for (const include of deferred.includes) {
      const key = `${include.path}\0${include.sha256}`;
      const queued = deferredIncludes.has(key) || deferredOffers() < MAX_DEFERRED_OFFERS;
      if (queued) deferredIncludes.set(key, include);
      left.push({ path: include.path, queued });
    }
    const fresh = left.filter(({ path }) => !named.has(path));
    for (const { path } of fresh) named.add(path);
    return { ...result, deferred: fresh };
  }

  function readNestedForReport(path: string): InstructionSource | undefined {
    const root = loader.current()?.root;
    return root === undefined || option.mode === 'off'
      ? undefined
      : readNestedInstruction(root, opts.home ?? homedir(), path, option.config.extraFiles);
  }
  return {
    option,
    loader,
    activeSources: () => context.skills?.projection() ?? [],
    readNestedForReport,
    touchFile: (
      canonical: string,
      sameTurn: boolean,
      callerSignal?: AbortSignal,
    ): Promise<TouchOutcome | undefined> =>
      touchSources(
        canonical,
        sameTurn,
        callerSignal,
        option.mode === 'interactive' && deferNested(),
      ),
    /** Whether a nested source that needs approval is left for after the turn (`auto`) or asked about where it stands. */
    setDeferNested: (when: () => boolean): void => {
      deferNested = when;
    },
    /** Offer what a turn left unasked, one sheet per touched file, and say which sources became active (from the next turn). */
    offerDeferred: async (callerSignal?: AbortSignal): Promise<DeferredOffer> => {
      const paths = [...deferredTouches];
      const includes = [...deferredIncludes.values()];
      deferredTouches.clear();
      deferredIncludes.clear();
      named.clear();
      const activated: TouchActivation[] = [];
      const notices: string[] = [];
      for (const path of paths) {
        if (signal.aborted || callerSignal?.aborted === true) return { activated, notices };
        const outcome = await touchSources(path, false, callerSignal, false);
        activated.push(...(outcome?.activated ?? []));
        if (outcome !== undefined && outcome.limited > 0)
          notices.push(
            `${outcome.limited} workspace context sources did not fit the activation limits.`,
          );
      }
      if (includes.length > 0 && !signal.aborted && callerSignal?.aborted !== true) {
        const active =
          callerSignal === undefined ? signal : AbortSignal.any([signal, callerSignal]);
        const admitted = await loader.admitIncludes(includes, option, active);
        // An include is projected when its source's body is built, and a source that includes it is already active without it: an
        // approved include takes effect by building every active nested source again, from the next turn (any number of them may
        // include the same file, and a source that is not active stays as it is).
        if (admitted.size > 0) {
          const refresh = context.skills?.refreshNested();
          for (const path of refresh?.refreshed ?? [])
            activated.push({ kind: 'instructions', path });
          for (const path of refresh?.limited ?? [])
            notices.push(
              `Active context is full: ${safePath(path)} keeps its earlier text, without the include you approved · /context`,
            );
        }
      }
      return { activated, notices };
    },
    /** Forget what a turn left unasked (the turn was stopped: its offers do not outlive it). */
    dropDeferred: (): boolean => {
      const dropped = deferredOffers() > 0;
      deferredTouches.clear();
      deferredIncludes.clear();
      named.clear();
      return dropped;
    },
    get environmentBody() {
      return context.environmentBody;
    },
    canCapture: () => fit !== undefined && reloading === undefined && !signal.aborted,
    ready: async (): Promise<boolean> => {
      if (reloading !== undefined) await reloading;
      if (signal.aborted) return false;
      const prepared = await prepare();
      return prepared && !signal.aborted;
    },
    bindWindow: (tokens: number | undefined) => {
      if (tokens === window) return false;
      window = tokens;
      if (option.mode === 'off') {
        fit = context.fitInstructions(undefined, window);
        return true;
      }
      const snapshot = loader.current();
      if (fit === undefined || snapshot === undefined) return false;
      project(snapshot);
      return true;
    },
    facts: () => ({
      instructions: measureInstructions(
        fit === undefined ? undefined : loader.current(),
        fit?.shed ?? new Set(),
      ),
      rules: measureInstructions(
        fit === undefined ? undefined : loader.current(),
        fit?.shed ?? new Set(),
        true,
      ),
      environmentTokens: context.environmentTokens,
      totalTokens: fit?.totalTokens ?? context.environmentTokens,
      skills: context.skillFacts(),
    }),
    claimNotices: (): readonly InstructionNoticeFact[] => {
      const current = loader.current();
      let facts: readonly InstructionNoticeFact[] = [];
      if (current !== notifiedSnapshot) {
        notifiedSnapshot = current;
        notifiedSheds.clear();
        facts = suppressRetainedNotices ? [] : (current?.notices ?? []);
        suppressRetainedNotices = false;
      }
      const shed = fit?.shed;
      if (shed === undefined || shed.size === 0 || current?.budget === undefined) return facts;
      const paths = current.budget.parts.flatMap(({ source }, index) => {
        if (!shed.has(index) || notifiedSheds.has(index)) return [];
        notifiedSheds.add(index);
        return [source.path];
      });
      if (paths.length === 0) return facts;
      const cuts = facts.find((fact) => fact.kind === 'cut');
      return [
        ...facts.filter((fact) => fact.kind !== 'cut'),
        { kind: 'cut', paths: [...new Set([...(cuts?.paths ?? []), ...paths])] },
      ];
    },
    reload: (beforeConsent?: () => void): Promise<void> => {
      const reloadOption: InstructionsOption =
        option.mode === 'interactive' && beforeConsent !== undefined
          ? {
              ...option,
              confirm: (request, active) => {
                beforeConsent();
                return option.confirm(request, active);
              },
            }
          : option;
      reloading ??= prepare()
        .then(async (active) => {
          if (active && !signal.aborted)
            resolve(await loader.load(reloadOption, signal, true, previewRead));
        })
        .catch((cause: unknown) => {
          if (!signal.aborted) throw cause;
        })
        .finally(() => {
          reloading = undefined;
        });
      return reloading;
    },
    approveCurrent: async (
      source: InstructionSource,
      confirm: InstructionConsentDelegate,
      callerSignal: AbortSignal,
    ) => {
      const active = AbortSignal.any([signal, callerSignal]);
      const result = await loader
        .approveCurrent(source, option, confirm, active, () =>
          (context.skills?.projection() ?? []).flatMap((item) => {
            if (item.kind !== 'nested_instruction') return [];
            const nested = readNestedForReport(item.path);
            return nested === undefined ? [] : [nested];
          }),
        )
        .catch((cause: unknown) => {
          if (active.aborted) return 'skipped' as const;
          throw cause;
        });
      const next = loader.current();
      if (result === 'saved' && next !== undefined) project(next);
      return result;
    },
    approveSkillSource: async (
      path: string,
      confirm: InstructionConsentDelegate,
      callerSignal: AbortSignal,
    ) => {
      const active = AbortSignal.any([signal, callerSignal]);
      const result = await loader.approveSkillSource(path, option, confirm, active);
      const snapshot = loader.current();
      if (result === 'saved' && snapshot !== undefined) project(snapshot);
      return result;
    },
    withdraw: (source: InstructionSubject, reviewed: readonly string[]): WithdrawalOutcome => {
      const belongs = (item: InstructionSubject) =>
        item.rootKey === source.rootKey && item.ledgerPath === source.ledgerPath;
      const active =
        context.skills
          ?.projection()
          .some(
            (item) => belongs(item) || item.included.some(({ subject }) => belongs(subject)),
          ) === true;
      if (signal.aborted) return false;
      const result = loader.withdraw(source, option, active, reviewed);
      if (result !== true) return result;
      const next = loader.current();
      try {
        if (next !== undefined) project(next, source);
      } catch {
        // The ledger withdrawal was already verified. Never reuse an earlier
        // projection if the active-context store could not settle the update.
        fit = context.fitInstructions(undefined, window);
        return 'refresh_failed';
      }
      return true;
    },
    wasShed: (source: InstructionSource): boolean =>
      loader
        .current()
        ?.budget?.parts.some(
          (part, index) => part.source === source && fit?.shed.has(index) === true,
        ) ?? false,
  };
}

export type WithdrawalOutcome = boolean | 'refresh_failed' | 'stale' | 'full';

export type InstructionSession = ReturnType<typeof createInstructionSession>;

function safePath(path: string): string {
  const escaped = sanitizeModelBoundText(redactSourceExcerpt(path), { singleLine: true }).text;
  const chars = [...scrubConsentText(escaped)];
  return chars.length <= 120 ? chars.join('') : `${chars.slice(0, 119).join('')}…`;
}

export function instructionNotices(
  fact: InstructionNoticeFact,
  interactive: boolean,
): readonly string[] {
  const loaded = interactive ? ' See /context for loaded guidance.' : '';
  const tip = interactive ? ' · /context' : '';
  switch (fact.kind) {
    case 'trust_flag':
      return ['Instructions loaded without asking (--trust-instructions).'];
    case 'no_project':
      return [`Not a project folder: only your global files apply${tip}`];
    case 'global_changed':
      return [`Your global instructions changed since the last chat${tip}`];
    case 'global_skills_changed':
      return [
        `${fact.count} global ${fact.count === 1 ? 'skill' : 'skills'} changed since your last chat`,
      ];
    case 'unreadable':
      return [
        'Saved approvals could not be read from ~/.relavium/instruction-consent.ndjson. Keep the log and check access. Approval may be needed again.' +
          loaded,
      ];
    case 'full':
      return [
        'The instruction log is full. Current approvals still apply here. You may be asked again.' +
          loaded,
      ];
    case 'unavailable':
      return [
        'Could not update the instruction log. Current approvals still apply here. Check log permissions. You may be asked again.' +
          loaded,
      ];
    case 'declined':
      return [`Instructions not loaded: ${String(fact.count)} need your approval${tip}`];
    case 'headless_skip':
      return fact.paths.map(
        (path) =>
          `Instructions not loaded: ${safePath(path)} has no approval for its current content. --trust-instructions loads it for this run.`,
      );
    case 'auto_accepted':
      return fact.changes.length > 3
        ? [
            `Instructions changed since you approved them: ${String(fact.changes.length)} files${tip}`,
          ]
        : fact.changes.map(
            ({ path, added, removed }) =>
              `Instructions changed since you approved them: ${safePath(path)} ${formatLineChanges(added, removed)}${tip}`,
          );
    case 'cut':
      return [
        `Instructions cut to fit the budget: ${fact.paths.length === 1 ? safePath(fact.paths[0] ?? '') : `${String(fact.paths.length)} files`}${tip}`,
      ];
  }
}
