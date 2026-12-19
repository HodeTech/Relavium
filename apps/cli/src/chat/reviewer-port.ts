/**
 * The reviewer's port ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 3, 7, 8, 10 and 11): the one object `chat-mode.ts` asks, and the host side that answers it.
 *
 * Everything a decision rests on is computed here from plain values and the pure modules of `@relavium/core`: the gate, the frame, the request
 * parameters, the parser and the post-verdict check. The model is only ever a source of two closed words; every failure is the ordinary card.
 * Nothing here reads a tool result, the agent's words or repository text, and the verdict reaches no one but the hook that asked.
 */
import { incident } from '../diagnostics/source.js';
import {
  CommitmentDurabilityError,
  buildReviewerFrame,
  isLedgerDurabilityError,
  postVerdictHolds,
  readReviewerResponse,
  reviewerGate,
  type AuxiliaryRequestInput,
  type AuxiliaryRequestResult,
  type ReviewerTokenSource,
} from '@relavium/core';
import {
  REVIEWER_BOUNDS,
  type AbortSignalLike,
  type ChatMode,
  type ReviewerSettings,
  type ReviewerSkip,
} from '@relavium/shared';

import type { CommandProject, CommandStop } from './command-classifier.js';
import { commandReviewFacts } from './command-review-facts.js';
import type { ReviewerModelResult } from './reviewer-model.js';
import type { ReviewerState } from './reviewer-state.js';

/** What the hook knows about the command it is deciding, as plain values. */
export interface ReviewerQuestion {
  readonly argv: readonly string[];
  /** `request.preview.command`: the command as the card shows it. */
  readonly preview: string;
  /** Whether that preview is the whole command, unmasked (the host compares it with the argv it quotes). */
  readonly previewIsWhole: boolean;
  readonly executableTrusted: boolean;
  readonly cwd: string;
  readonly project: CommandProject;
  readonly facts: ReviewerCommandFacts;
}

/** The classification the gate reads: computed by the classifier and read again after the verdict. */
export interface ReviewerCommandFacts {
  readonly stop: CommandStop | undefined;
  readonly protectedPath: boolean;
  readonly instructionPath: boolean;
}

/** What is read again when a verdict arrives. */
export interface ReviewerLive {
  readonly chatMode: () => ChatMode;
  readonly acceptanceCurrent: () => boolean;
  /** The argv object of the request now: the one that was judged, or not. */
  readonly argv: () => readonly string[];
  readonly facts: () => ReviewerCommandFacts;
}

/** The verdict of a consultation, closed. `not_approved` carries what the decision row records. */
export type ReviewerOutcome =
  | { readonly kind: 'skip'; readonly reason: ReviewerSkip }
  | { readonly kind: 'approve'; readonly settle?: (used: boolean) => void }
  | { readonly kind: 'not_approved'; readonly record: 'abstain' | 'timeout' | 'error' }
  | { readonly kind: 'cancelled' };

/** A shadow call running beside the card. */
export interface ShadowHandle {
  /** The verdict if the call finished before the person answered; nothing otherwise. */
  readonly peek: () => 'shadow_approve' | 'shadow_abstain' | undefined;
  /** The person answered: the call is aborted and whatever it would have said is dropped. */
  readonly cancel: () => void;
}

export interface ReviewerPort {
  /** What the operator set: `on` acts, `shadow` only records. */
  readonly mode: 'on' | 'shadow';
  /** `on`: decide whether this command may run without a card. */
  readonly consult: (
    question: ReviewerQuestion,
    live: ReviewerLive,
    signal: AbortSignalLike | undefined,
  ) => Promise<ReviewerOutcome>;
  /** `shadow`: start the call beside the card, or `undefined` when the gate says no. */
  readonly shadow: (
    question: ReviewerQuestion,
    live: ReviewerLive,
    signal: AbortSignalLike | undefined,
  ) => ShadowHandle | undefined;
  /** A person rejected a card; `argv` is the command's when it was a command card. */
  readonly personRejected: (argv: readonly string[] | undefined) => void;
}

/** The four closed notices and the start-of-chat one: fixed words, never a command, a verdict's text or anything a model wrote. */
export const REVIEWER_NOTICES = {
  startOn:
    "Reviewer is on: a separate model request may approve eligible remote changes, deletions outside the project or discarded local work you asked for. It reads your last messages and that command through your session's provider, and can be wrong · /permissions",
  startShadow:
    "Reviewer is in shadow: a separate model request reviews eligible stops (your last messages and the command go to your session's provider) and only records what it would do. It approves nothing · /permissions",
  firstApproval:
    'A command is running without asking because the reviewer approved it. The reviewer can be wrong · /permissions',
  firstFailure: 'The reviewer could not decide, so you were asked. Nothing was approved · /doctor',
  firstFailureShadow: 'The reviewer could not decide in shadow. Nothing depended on it · /doctor',
  breaker: 'The reviewer is paused for this chat after three failures in a row · /doctor',
} as const;

export interface ReviewerHost {
  readonly settings: ReviewerSettings;
  /** The model check of the moment (run at build and on every reseat). */
  readonly model: () => ReviewerModelResult;
  /** The session now: a reseat changes it. */
  readonly session: () => {
    readonly runAuxiliaryRequest: (input: AuxiliaryRequestInput) => Promise<AuxiliaryRequestResult>;
  };
  readonly state: ReviewerState;
  readonly personCanAnswer: () => boolean;
  /** A message the person typed ahead is queued behind this turn. */
  readonly typedAheadQueued: () => boolean;
  /** The person's home folder, to expand a typed `~`; `undefined` when unknown. */
  readonly home: string | undefined;
  /** 128 random bits as 32 lower-case hexadecimal characters, from the platform's CSPRNG. */
  readonly token: ReviewerTokenSource;
  readonly notify: (text: string) => void;
}

type CallEnd =
  | {
      readonly kind: 'verdict';
      readonly verdict: 'approve' | 'abstain';
    }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'error' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'budget' };

interface Call {
  readonly done: Promise<CallEnd>;
  readonly abort: () => void;
}

/** Whether two windows of typed words are the same words in the same order. */
const sameWords = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((word, index) => word === b[index]);

/** The one fault that is not a reviewer failure: a realized-cost write that did not become durable (ADR-0074). Everything else is a failed call. */
const isLedgerFault = (error: unknown): boolean =>
  isLedgerDurabilityError(error) || error instanceof CommitmentDurabilityError;

/** Build the port for a chat whose `[reviewer].mode` is `on` or `shadow`. */
export function createReviewerPort(host: ReviewerHost, mode: 'on' | 'shadow'): ReviewerPort {
  const { state, settings } = host;

  /**
   * The call's end, with a ceiling of its own. The engine entry aborts at `timeout_ms`, but a path that does not honour an abort (an adapter, a
   * ledger wait) would hold the card back. A call that outlives `timeout_ms` is a timeout whose late answer is dropped (ADR-0158 section 10).
   */
  const awaitEnd = async (call: Call, signal?: AbortSignalLike): Promise<CallEnd> => {
    let ceiling: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<CallEnd>((resolve) => {
      ceiling = setTimeout(() => {
        call.abort();
        resolve({ kind: 'timeout' });
      }, settings.timeoutMs);
    });
    let stop = () => undefined;
    const cancelled = new Promise<CallEnd>((resolve) => {
      stop = () => {
        call.abort();
        resolve({ kind: 'cancelled' });
        return undefined;
      };
      signal?.addEventListener('abort', stop);
      if (signal?.aborted === true) stop();
    });
    try {
      // The engine owns late accounting. The stopped turn can return while the adapter finishes.
      return await Promise.race([call.done, late, cancelled]);
    } finally {
      clearTimeout(ceiling);
      signal?.removeEventListener('abort', stop);
    }
  };

  const gate = (question: ReviewerQuestion, live: ReviewerLive) => {
    const reading = commandReviewFacts(
      question.argv,
      { ...question.project, cwd: question.cwd },
      host.home,
    );
    return reviewerGate({
      mode,
      ready: host.model().ok,
      breakerTripped: state.breakerTripped,
      capReached: state.capReached(settings.maxCalls),
      chatMode: live.chatMode(),
      acceptanceCurrent: live.acceptanceCurrent(),
      personCanAnswer: host.personCanAnswer(),
      stop: question.facts.stop,
      protectedPath: question.facts.protectedPath,
      instructionPath: question.facts.instructionPath,
      matchedStops: reading.matchedStops,
      carveOut: reading.carveOut,
      fit: {
        argv: question.argv,
        preview: question.preview,
        previewIsWhole: question.previewIsWhole,
        executableTrusted: question.executableTrusted,
        stopLayer: reading.stopLayer,
        removedOperands: reading.removedOperands,
        home: host.home,
        window: state.window(),
      },
      typedAheadQueued: host.typedAheadQueued(),
      argvDenied: state.argvDenied(question.argv),
      turnRejected: state.turnRejected,
      turnAbstained: state.turnAbstained,
      turnApprovals: state.turnApprovals,
      approvalsPerTurn: REVIEWER_BOUNDS.approvalsPerTurn,
      // The budget admits the call or refuses it inside the engine entry, before any request leaves; a refusal comes back as `budget`.
      budgetAdmits: true,
    });
  };

  /** Start the one call. Never throws before the request is made; a fault of the money ledger propagates from `done`. */
  const start = (
    user: string,
    token: string,
    blocks: readonly string[],
    external: AbortSignalLike | undefined,
  ): Call | 'not_ready' | 'busy' => {
    const model = host.model();
    if (!model.ok) return 'not_ready';
    if (!state.beginCall()) return 'busy';
    const controller = new AbortController();
    const deadline = performance.now() + settings.timeoutMs;
    let timedOut = false;
    const onExternalAbort = (): void => controller.abort();
    external?.addEventListener('abort', onExternalAbort);
    if (external?.aborted === true) controller.abort();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, settings.timeoutMs);
    const done = (async (): Promise<CallEnd> => {
      try {
        const result = await host.session().runAuxiliaryRequest({
          prompt: 'reviewer',
          user,
          model: model.model,
          maxOutputTokens: model.request.maxOutputTokens,
          ...(model.request.temperature === undefined
            ? {}
            : { temperature: model.request.temperature }),
          ...(model.request.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: model.request.reasoningEffort }),
          signal: controller.signal,
        });
        if ('usage' in result && result.usage !== undefined)
          state.addUsage(result.usage.input, result.usage.output);
        switch (result.kind) {
          case 'budget':
          case 'busy':
            return { kind: 'budget' };
          case 'failed':
            return timedOut ? { kind: 'timeout' } : { kind: 'error' };
          case 'cancelled':
            return timedOut ? { kind: 'timeout' } : { kind: 'cancelled' };
          case 'completed': {
            // A verdict that arrives after the timeout or the cancellation counts for nothing.
            if (timedOut) return { kind: 'timeout' };
            if (controller.signal.aborted) return { kind: 'cancelled' };
            const current = host.model();
            if (!current.ok || current.model !== model.model || current.provider !== model.provider)
              return { kind: 'error' };
            const read = readReviewerResponse(
              { stopReason: result.stopReason, content: result.content },
              token,
              blocks,
            );
            // A synchronous keychain or registry check can delay the timeout callback.
            if (performance.now() >= deadline) return { kind: 'timeout' };
            return read.kind === 'invalid'
              ? { kind: 'error' }
              : { kind: 'verdict', verdict: read.kind };
          }
        }
      } finally {
        clearTimeout(timer);
        external?.removeEventListener('abort', onExternalAbort);
      }
    })();
    return { done, abort: () => controller.abort() };
  };

  const frameFor = (question: ReviewerQuestion, stop: 'remote' | 'outside' | 'discard') =>
    buildReviewerFrame({ window: state.window(), command: question.preview, stop }, host.token);

  const announce = (
    ended: ReturnType<ReviewerState['endCall']>,
    { approval, shadow = false }: { readonly approval: boolean; readonly shadow?: boolean },
  ): void => {
    if (approval && ended.firstApproval) host.notify(REVIEWER_NOTICES.firstApproval);
    if (ended.tripped) host.notify(REVIEWER_NOTICES.breaker);
    // In shadow nobody was asked because of the failure, so it does not say so.
    else if (ended.firstFailure)
      host.notify(shadow ? REVIEWER_NOTICES.firstFailureShadow : REVIEWER_NOTICES.firstFailure);
  };

  const consult: ReviewerPort['consult'] = async (question, live, signal) => {
    const decision = gate(question, live);
    if (decision.kind === 'skip') return decision;
    const frame = frameFor(question, decision.stop);
    if (frame === undefined) return { kind: 'skip', reason: 'not_ready' };
    const shown = state.window();
    const call = start(frame.message, frame.token, frame.blocks, signal);
    if (typeof call === 'string') return { kind: 'skip', reason: call };
    let end: CallEnd;
    try {
      end = await awaitEnd(call, signal);
    } catch (error) {
      // A fault of the money ledger is not a reviewer failure: it propagates and the slot is freed. Any other exception is a failed call: the card.
      if (isLedgerFault(error)) {
        state.releaseCall();
        throw error;
      }
      end = { kind: 'error' };
    }
    if (end.kind === 'budget') {
      state.refundCall();
      if (signal?.aborted !== true) return { kind: 'skip', reason: 'budget' };
      return { kind: 'cancelled' };
    }
    // A provider can report failure while handling an abort. The person's stop takes precedence over that result.
    if (signal?.aborted === true || end.kind === 'cancelled') {
      state.releaseCall();
      return { kind: 'cancelled' };
    }
    if (end.kind === 'timeout' || end.kind === 'error') {
      incident('reviewer_failed');
      announce(state.endCall(end.kind), { approval: false });
      return { kind: 'not_approved', record: end.kind };
    }
    if (end.verdict === 'abstain') {
      state.endCall('abstain');
      return { kind: 'not_approved', record: 'abstain' };
    }
    // The verdict is an approval: it stands only if everything it rested on still holds (ADR-0158 section 3, after the verdict).
    const now = live.facts();
    const holds = postVerdictHolds(
      {
        chatMode: live.chatMode(),
        acceptanceCurrent: live.acceptanceCurrent(),
        argv: live.argv(),
        aborted: Boolean(signal?.aborted),
        stillReviewable: stillReviewable(question, now, host.home),
        argvDenied: state.argvDenied(question.argv),
        turnRejected: state.turnRejected,
        turnAbstained: state.turnAbstained,
        turnApprovals: state.turnApprovals,
        approvalsPerTurn: REVIEWER_BOUNDS.approvalsPerTurn,
        callEnded: false,
        typedAheadQueued: host.typedAheadQueued(),
        windowUnchanged: sameWords(state.window(), shown),
      },
      question.argv,
    );
    if (!holds) {
      state.endCall('abstain');
      return { kind: 'not_approved', record: 'abstain' };
    }
    let settled = false;
    return {
      kind: 'approve',
      settle(used) {
        if (settled) return;
        settled = true;
        announce(state.endCall(used ? 'approve' : 'abstain'), { approval: used });
      },
    };
  };

  const shadow: ReviewerPort['shadow'] = (question, live, signal) => {
    const decision = gate(question, live);
    if (decision.kind === 'skip') return undefined;
    const frame = frameFor(question, decision.stop);
    if (frame === undefined) return undefined;
    const call = start(frame.message, frame.token, frame.blocks, signal);
    if (typeof call === 'string') return undefined;
    let cancelled = false;
    let seen: 'shadow_approve' | 'shadow_abstain' | undefined;
    const turnNumber = state.turnNumber;
    void awaitEnd(call)
      .then((end) => {
        if (end.kind === 'budget') {
          state.refundCall();
          return;
        }
        if (cancelled || signal?.aborted === true || end.kind === 'cancelled') {
          state.releaseCall();
          return;
        }
        if (end.kind === 'timeout' || end.kind === 'error') {
          incident('reviewer_failed');
          announce(state.endCall('shadow_failure', turnNumber), { approval: false, shadow: true });
          return;
        }
        const verdict = end.verdict === 'approve' ? 'shadow_approve' : 'shadow_abstain';
        state.endCall(verdict, turnNumber);
        seen = verdict;
      })
      .catch((error: unknown) => {
        // A shadow call changes nothing; a ledger fault surfaces on the turn's own next request.
        if (cancelled || signal?.aborted === true || isLedgerFault(error)) state.releaseCall();
        else {
          incident('reviewer_failed');
          announce(state.endCall('shadow_failure', turnNumber), { approval: false, shadow: true });
        }
      });
    return {
      peek: () => seen,
      cancel: () => {
        cancelled = true;
        call.abort();
      },
    };
  };

  return {
    mode,
    consult,
    shadow,
    personRejected: (argv) => state.personRejected(argv),
  };
}

/** Condition 3 of the gate, read again after the verdict: the same stop, still reviewable, no protected path or instruction path, no carve-out. */
function stillReviewable(
  question: ReviewerQuestion,
  now: ReviewerCommandFacts,
  home: string | undefined,
): boolean {
  if (now.stop !== question.facts.stop) return false;
  if (now.stop === undefined || now.stop === 'privilege') return false;
  if (now.protectedPath || now.instructionPath) return false;
  const reading = commandReviewFacts(
    question.argv,
    { ...question.project, cwd: question.cwd },
    home,
  );
  return !reading.carveOut && reading.matchedStops === 1;
}
