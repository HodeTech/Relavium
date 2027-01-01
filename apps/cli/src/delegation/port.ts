import {
  DEFAULT_TOOL_RESULT_LIMITS,
  unwrapUntrusted,
  type AskUserRequest,
  type AskUserQuestionAnswer,
  type ToolDispatchOutcome,
  type ToolRegistry,
} from '@relavium/core';
import type { WorkMandate } from '../chat/work-mandate.js';
import type { WorkTarget } from './report-selection.js';
import { parseSessionToolCallId } from '@relavium/shared';
import type {
  DelegatedAgentSummary,
  DelegationControl,
  ModelInquiry,
  DelegationLaunch,
  DelegationResult,
  DelegationSaveDestination,
  DelegationSaveResult,
  EphemeralAgentSpec,
} from '@relavium/shared';

export interface QuestionOwner {
  readonly id: string;
  readonly revision: number;
  readonly current: () => boolean;
  readonly skip?: () => void;
}

export interface RelayCard {
  readonly owner: QuestionOwner;
  readonly answers: readonly AskUserQuestionAnswer[];
}

// Only the current dispatch can take the answer. It never travels with model
// arguments, live events, tool receipts or the stored representation.
type DispatchContext = Parameters<ToolRegistry['dispatch']>[1];
const relayCards = new WeakMap<DispatchContext, RelayCard>();
export function withRelayCard(ctx: DispatchContext, card: RelayCard): DispatchContext {
  const dispatch = { ...ctx };
  relayCards.set(dispatch, {
    ...card,
    owner: { ...card.owner, current: () => !ctx.signal?.aborted && card.owner.current() },
  });
  return dispatch;
}

/** Lives only for one dispatch. Pass no callbacks or receipt identifiers into model data. */
export interface PendingToolRead {
  readonly reviewed?: WorkTarget;
  readonly observed?: ReturnType<NonNullable<DelegationDelegates['observe']>>;
  readonly recipientSessionId: string;
  readonly card?: RelayCard;
  readonly discovery?: (key: string) => void;
  readonly question?: (id: string, revision: number) => void;
  readonly contributing?: (id: string, revision: number) => void;
  readonly current?: () => boolean;
  readonly maxLines: number;
  readonly modelTurn?: object;
  readonly signal?: import('@relavium/shared').AbortSignalLike | undefined;
  readonly stage: (item: DelegationResult, consume: () => void) => void;
}

/**
 * The stable seam between a chat session and the delegation host that is built just after it.
 *
 * The session's `SessionDeps` are fixed at construction, but the host needs the built session's effective
 * tool grant, workspace and store. The port is created first (with the delegates the session captures) and
 * bound once the host exists — the same ordering the ask-user port uses. A call before the bind is a host
 * fault, never a silent no-op: a background action cannot start before the surface is wired.
 */
export interface DelegationDelegates {
  readonly observe?: () => ((id: string) => number | undefined) & { all?: () => boolean };
  readonly questionOwner?: (
    request: AskUserRequest,
    recipientSessionId: string,
    watch?: (retired: AbortSignal) => void,
  ) => QuestionOwner | undefined;
  readonly invokeAgent: (
    nodeId: string,
    input: unknown,
    callId?: string,
  ) => Promise<DelegationLaunch>;
  readonly listAgents: () => Promise<readonly DelegatedAgentSummary[]>;
  readonly delegateTask: (spec: EphemeralAgentSpec, callId?: string) => Promise<DelegationLaunch>;
  readonly freshTask?: (target: WorkTarget, callId?: string) => Promise<DelegationLaunch>;
  readonly delegationLookup?: (
    view: 'contexts' | 'models',
    page: number,
    inquiry?: ModelInquiry,
    read?: PendingToolRead,
  ) => Promise<unknown>;
  readonly delegationStatus: (
    ids: readonly string[] | undefined,
    waitMs: number | undefined,
    read?: PendingToolRead,
  ) => Promise<readonly DelegationResult[]>;
  readonly delegationControl: (
    control: DelegationControl,
    read?: PendingToolRead,
  ) => Promise<DelegationResult>;
  readonly saveAgent: (
    id: string,
    destination: DelegationSaveDestination,
  ) => Promise<DelegationSaveResult>;
}

/**
 * The host surface the port and its readers need. It is deliberately structural, so a test can bind a small
 * fake instead of constructing the whole `DelegationHost` (the class satisfies it).
 */
export interface DelegationHostHandle {
  readonly operator?: import('./worker-activity.js').WorkerActivity;
  readonly delegates: DelegationDelegates;
  readonly list: () => readonly import('@relavium/shared').DelegationSnapshot[];
  readonly result: (id: string) => DelegationResult;
  /** Operator-only chat flow; never the model-facing `delegation_status` result. */
  readonly transcript: (
    id: string,
  ) => readonly import('@relavium/shared').DelegationTranscriptEntry[];
  readonly resultWasRead: (id: string) => boolean;
  readonly stop: (id: string) => boolean;
  readonly close: () => Promise<void>;
}

export interface DelegationPort {
  readonly delegates: DelegationDelegates;
  /** Attach the host for this session. Idempotent; the last bind wins. */
  bind(host: DelegationHostHandle | undefined): void;
  /** The live host, or `undefined` before bind / after the session closes. */
  host(): DelegationHostHandle | undefined;
}

export function createDelegationPort(): DelegationPort {
  let host: DelegationHostHandle | undefined;
  let generation = 0;
  const hostOrThrow = (): DelegationHostHandle => {
    if (host === undefined) throw new Error('delegation is not ready for this chat');
    return host;
  };
  const boundRead = (read?: PendingToolRead): PendingToolRead | undefined => {
    if (!read) return;
    const bound = generation;
    return { ...read, current: () => bound === generation };
  };
  return {
    delegates: {
      observe: () => {
        const bound = generation;
        const snapshot = host?.delegates.observe?.();
        return Object.assign((id: string) => (bound === generation ? snapshot?.(id) : undefined), {
          all: () => bound === generation && snapshot?.all?.() === true,
        });
      },
      questionOwner: (request, recipient, watch) => {
        const bound = generation;
        const match = host?.delegates.questionOwner?.(request, recipient, watch);
        if (!match) return;
        const current = () => generation === bound && match.current();
        return {
          ...match,
          current,
          skip: () => {
            if (current()) match.skip?.();
          },
        };
      },
      invokeAgent: (nodeId, input, callId) =>
        hostOrThrow().delegates.invokeAgent(nodeId, input, callId),
      listAgents: () => hostOrThrow().delegates.listAgents(),
      freshTask: async (target, callId) =>
        hostOrThrow().delegates.freshTask?.(target, callId) ?? {
          status: 'refused',
          reason: 'This assignment is unavailable.',
        },
      delegateTask: (spec, callId) => hostOrThrow().delegates.delegateTask(spec, callId),
      delegationLookup: async (view, page, inquiry, read) =>
        hostOrThrow().delegates.delegationLookup?.(view, page, inquiry, boundRead(read)) ?? {
          status: 'refused',
          reason: 'Lookup unavailable.',
        },
      delegationStatus: (ids, waitMs, read) =>
        hostOrThrow().delegates.delegationStatus(ids, waitMs, boundRead(read)),
      delegationControl: (control, read) =>
        hostOrThrow().delegates.delegationControl(control, boundRead(read)),
      saveAgent: (id, destination) => hostOrThrow().delegates.saveAgent(id, destination),
    },
    bind: (next) => {
      if (host !== next) generation++;
      host = next;
    },
    host: () => host,
  };
}

/** Only bind the engine's own live identity, and never supply a delegate
 * the dispatch context did not already have. The port belongs to one session. */
export function launchDispatch(
  tool: string,
  ctx: Parameters<ToolRegistry['dispatch']>[1],
  delegates: DelegationDelegates | undefined,
) {
  const callId = ctx.effectAttempt?.toolCallId;
  if (!delegates || !ctx.onToolLiveEvent || !callId || !parseSessionToolCallId(callId)) return {};
  if (tool === 'delegate_task' && ctx.delegateTask === delegates.delegateTask)
    return { delegateTask: (spec: EphemeralAgentSpec) => delegates.delegateTask(spec, callId) };
  if (tool === 'invoke_agent' && ctx.invokeAgent === delegates.invokeAgent)
    return {
      invokeAgent: (nodeId: string, input: unknown) => delegates.invokeAgent(nodeId, input, callId),
    };
  return {};
}

// Only lifecycle receipts from a nested host. Never fold arbitrary progress text.
export type NestedProgress =
  | {
      readonly parent: string;
      readonly name: string;
      readonly status: 'started' | 'completed' | 'followUp';
    }
  | { readonly parent: string; readonly status: 'refused'; readonly atCapacity: boolean };

export type LaunchObservation =
  | { readonly status: 'accepted'; readonly workerId: string; readonly omitted: boolean }
  | { readonly status: 'refused'; readonly reason: string };

/** The registry returns the original value intact or a preview string. Match only the actual
 * returned objects. Both the string and a partial or waiting row still restrict the next request. */
export function delegationDispatch(
  call: Parameters<ToolRegistry['dispatch']>[0],
  ctx: Parameters<ToolRegistry['dispatch']>[1],
  delegates: DelegationDelegates | undefined,
  recipientSessionId: string,
  mandate?: WorkMandate,
) {
  if (!delegates) return;
  const status =
    call.name === 'delegation_status' && ctx.delegationStatus === delegates.delegationStatus;
  const control =
    call.name === 'delegation_control' && ctx.delegationControl === delegates.delegationControl;
  const launch =
    (call.name === 'delegate_task' && ctx.delegateTask === delegates.delegateTask) ||
    (call.name === 'invoke_agent' && ctx.invokeAgent === delegates.invokeAgent);
  if (!status && !control && !launch) return;
  const contributions: import('../chat/evidence-grants.js').Contribution[] = [];
  const pending = new Map<unknown, () => void>();
  const card = control ? relayCards.get(ctx) : undefined;
  if (card) relayCards.delete(ctx);
  const read: PendingToolRead = {
    ...(card ? { card } : {}),
    ...(mandate?.observed ? { observed: mandate.observed } : {}),
    recipientSessionId,
    signal: ctx.signal,
    ...(mandate?.user ? { modelTurn: mandate.turn } : {}),
    discovery: (id) => contributions.push({ id, revision: 1, source: 'model-discovery' }),
    question: (id, revision) => contributions.push({ id, revision, source: 'worker-question' }),
    contributing: (id, revision) => contributions.push({ id, revision, source: 'worker-tool' }),
    maxLines: (ctx.limits ?? DEFAULT_TOOL_RESULT_LIMITS).maxLines,
    stage: (item, consume) => pending.set(item, consume),
  };
  const unavailable = {
    status: 'refused',
    reason: 'This reviewed assignment is no longer current.',
  } as const;
  const dispatchContext = (): Partial<DelegationDelegates> => {
    if (mandate?.targeted && control)
      return {
        delegationControl: async () => {
          const target = mandate.take();
          if (target?.intent !== 'continue') return unavailable;
          const result = await delegates.delegationControl(
            {
              action: 'send',
              id: target.id,
              message: target.instruction,
              assignmentRevision: target.revision,
            },
            { ...read, reviewed: target },
          );
          if (result.status === 'ok') mandate.accept(target);
          return result;
        },
      };
    if (mandate?.targeted && launch)
      return {
        delegateTask: async (spec) => {
          if (spec.single_read) return unavailable;
          const target = mandate.take();
          if (!target || target.intent === 'continue' || !delegates.freshTask) return unavailable;
          const result = await delegates.freshTask(target, ctx.effectAttempt?.toolCallId);
          if (result.status === 'accepted') mandate.accept(target);
          return result;
        },
      };
    if (status)
      return {
        delegationStatus: (ids, waitMs) => delegates.delegationStatus(ids, waitMs, read),
        ...(delegates.delegationLookup && ctx.delegationLookup === delegates.delegationLookup
          ? {
              delegationLookup: (
                view: 'contexts' | 'models',
                page: number,
                inquiry?: ModelInquiry,
              ) =>
                delegates.delegationLookup?.(view, page, inquiry, read) ??
                Promise.resolve(undefined),
            }
          : {}),
      };
    return control
      ? { delegationControl: (input) => delegates.delegationControl(input, read) }
      : launchDispatch(call.name, ctx, delegates);
  };
  const context = dispatchContext();
  return {
    context,
    contributions,
    returned(outcome: ToolDispatchOutcome, protect: () => void) {
      const part = unwrapUntrusted(outcome.toolResult);
      // No worker or payload crossed the boundary on a fresh, empty status read.
      if (
        !(
          status &&
          !outcome.truncated &&
          !part.isError &&
          outcome.events.result.success &&
          Array.isArray(part.result) &&
          part.result.length === 0
        )
      )
        protect();
      if (
        launch ||
        ctx.signal?.aborted ||
        outcome.replayed ||
        outcome.truncated ||
        !outcome.events.result.success ||
        part.isError ||
        part.toolCallId !== call.id ||
        outcome.events.result.toolId !== call.name ||
        outcome.events.call.toolId !== call.name
      )
        return;
      if (status && Array.isArray(part.result)) {
        for (const item of part.result) pending.get(item)?.();
      } else if (control) pending.get(part.result)?.();
    },
  };
}
