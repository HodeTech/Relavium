import { homedir } from 'node:os';

import { sanitizeModelBoundText } from '@relavium/shared';

import type { WorkRoot } from '../config/work-root.js';
import type { InstructionBudget } from '../instructions/budget.js';
import {
  InstructionLoader,
  measureInstructions,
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
import { SkillTouches } from '../skills/touch.js';

interface InstructionSessionOptions {
  readonly cwd: string;
  readonly home: string | undefined;
  readonly now: () => number;
  readonly option: InstructionsOption;
  readonly context: ChatRequestContext;
  readonly retainedContext?: ChatRequestContext | undefined;
  readonly signal: AbortSignal;
  readonly onFault: () => void;
}

type ContextFit = ReturnType<ChatRequestContext['fitInstructions']>;
const retainedLoaders = new WeakMap<ChatRequestContext, InstructionLoader>();
const touchBySnapshot = new WeakMap<InstructionSnapshot, SkillTouches>();

/** Per-surface custody of a loader and its current model projection. The loader itself can be reseated. */
export function createInstructionSession(opts: InstructionSessionOptions) {
  const { option, context, signal } = opts;
  const previous =
    opts.retainedContext === undefined ? undefined : retainedLoaders.get(opts.retainedContext);
  const retained =
    option.mode === 'off' || previous?.current()?.off !== undefined ? undefined : previous;
  const loader = new InstructionLoader(opts.cwd, opts.home ?? homedir(), opts.now, retained);
  retainedLoaders.set(context, loader);
  let window: number | undefined;
  let initial: Promise<boolean> | undefined;
  let reloading: Promise<void> | undefined;
  let fit: ContextFit | undefined;
  let suppressRetainedNotices = retained?.current() !== undefined;
  let notifiedSnapshot: InstructionSnapshot | undefined;
  let projectedSnapshot = retained?.current();
  const notifiedSheds = new Set<number>();
  if (option.mode === 'off') context.fitInstructions(undefined, undefined);

  function project(snapshot: InstructionSnapshot): void {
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
      .catch(() => {
        if (signal.aborted) return false;
        // A missing consent UI or an unexpected loader fault does not publish any instruction content.
        fit = context.fitInstructions(undefined, window);
        opts.onFault();
        return true;
      });
    return initial;
  }

  return {
    option,
    loader,
    activeSources: () => context.skills?.projection() ?? [],
    readNestedForReport: (path: string): InstructionSource | undefined => {
      const root = loader.current()?.root;
      return root === undefined || option.mode === 'off'
        ? undefined
        : readNestedInstruction(root, opts.home ?? homedir(), path, option.config.extraFiles);
    },
    touchFile: async (canonical: string, sameTurn: boolean, callerSignal?: AbortSignal) => {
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
      return touches.touch(
        actor,
        canonical,
        sameTurn,
        active,
        (sources) => loader.admitTouched(sources, option, active),
        (paths) => loader.observeAdditionalPaths(paths),
      );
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
        .approveCurrent(source, option, confirm, active)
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
    withdraw: (source: InstructionSubject): boolean => {
      const belongs = (item: InstructionSubject) =>
        item.rootKey === source.rootKey &&
        item.ledgerPath === source.ledgerPath &&
        item.layer === source.layer;
      const active =
        context.skills
          ?.projection()
          .some(
            (item) => belongs(item) || item.included.some(({ subject }) => belongs(subject)),
          ) === true;
      if (signal.aborted || !loader.withdraw(source, option, active)) return false;
      const next = loader.current();
      if (next !== undefined) project(next);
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
        'Instruction approvals could not be read: ~/.relavium/instruction-consent.ndjson. Every instruction file will ask again. Delete the file or move it aside to start a new log.',
      ];
    case 'full':
      return ['Instruction approval could not be remembered: the approval log is full.'];
    case 'unavailable':
      return [
        'Instruction approval could not be remembered: the approval log could not be written.',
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
