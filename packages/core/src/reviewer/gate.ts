/**
 * When the reviewer is consulted ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 3).
 *
 * A pure function over plain values the host computed: no I/O, no clock, no model. Every condition of the ADR is one named row below, checked in
 * the ADR's order, and each has a closed {@link ReviewerSkip} value; a skip is never a failure and never an approval, the card shows its stop
 * code. The conditions are checked again AFTER the verdict by {@link postVerdictHolds}, so a change between the question and the answer turns an
 * approval into the ordinary card.
 */
import type { ChatMode, ReviewerMode, ReviewerSkip } from '@relavium/shared';

import { isFitToJudge, type FitInput } from './fit.js';

/** The hard stop of a command as the host's classifier computed it. `undefined` is no stop at all. */
export type ClassifiedStop = 'privilege' | 'remote' | 'outside' | 'discard';

export interface ReviewerGateInput {
  // Condition 1: the setting, and whether the reviewer can run.
  readonly mode: ReviewerMode;
  /** The model is valid (ADR-0158 section 9) and its key is present. */
  readonly ready: boolean;
  readonly breakerTripped: boolean;
  /** The chat's call count has reached its cap (`on` and `shadow` calls both count). */
  readonly capReached: boolean;
  // Condition 2: the mode in force and who can answer.
  readonly chatMode: ChatMode;
  readonly acceptanceCurrent: boolean;
  readonly personCanAnswer: boolean;
  // Condition 3: exactly one reviewable hard stop, and it is the card's top-ranked code.
  readonly stop: ClassifiedStop | undefined;
  readonly protectedPath: boolean;
  readonly instructionPath: boolean;
  /** How many distinct hard stops the command line matches, wrappers read through. */
  readonly matchedStops: number;
  /** A command the ADR never puts to the reviewer: the machine-wide effects, the removal of the project root or above, `git push --mirror`. */
  readonly carveOut: boolean;
  // Conditions 4 and 5: the command is fit and the person typed something.
  readonly fit: Omit<FitInput, 'stop'>;
  /** A message the person typed ahead is queued behind this turn. */
  readonly typedAheadQueued: boolean;
  // Condition 6: the person's last word wins.
  readonly argvDenied: boolean;
  readonly turnRejected: boolean;
  readonly turnAbstained: boolean;
  /** Commands the reviewer approved in this turn. */
  readonly turnApprovals: number;
  /** The most it may approve in one turn. */
  readonly approvalsPerTurn: number;
  // Condition 7: the session's budget admits the call.
  readonly budgetAdmits: boolean;
}

export type ReviewerGateResult =
  | { readonly kind: 'consult'; readonly stop: 'remote' | 'outside' | 'discard' }
  | { readonly kind: 'skip'; readonly reason: ReviewerSkip };

const skip = (reason: ReviewerSkip): ReviewerGateResult => ({ kind: 'skip', reason });

/** Decide whether to consult the reviewer. Total: any input is `consult` or one closed skip. */
export function reviewerGate(input: ReviewerGateInput): ReviewerGateResult {
  // 1. The reviewer is on or in shadow, and ready.
  if (input.mode === 'off') return skip('off');
  if (!input.ready) return skip('not_ready');
  if (input.breakerTripped) return skip('breaker');
  if (input.capReached) return skip('cap');
  // 2. `auto`, accepted, and a person can answer.
  if (input.chatMode !== 'auto') return skip('not_auto');
  if (!input.acceptanceCurrent) return skip('not_accepted');
  if (!input.personCanAnswer) return skip('no_person');
  // 3. Exactly one reviewable stop, the card's top code.
  const stop = input.stop;
  if (stop === undefined || stop === 'privilege' || input.protectedPath || input.instructionPath)
    return skip('not_reviewable');
  if (input.carveOut) return skip('carve_out');
  if (input.matchedStops !== 1) return skip('multiple_stops');
  // 4. Fit to be judged, by the host's grammar.
  if (!isFitToJudge({ ...input.fit, stop }).fit) return skip('not_fit');
  // 5. Words to judge against, and none queued behind this turn.
  if (input.fit.window.length === 0) return skip('no_typed_words');
  if (input.typedAheadQueued) return skip('typed_ahead');
  // 6. The person's last word wins.
  if (input.argvDenied) return skip('argv_denied');
  if (input.turnRejected) return skip('turn_rejected');
  if (input.turnAbstained) return skip('turn_abstained');
  if (input.turnApprovals >= input.approvalsPerTurn) return skip('turn_cap');
  // 7. The budget.
  if (!input.budgetAdmits) return skip('budget');
  return { kind: 'consult', stop };
}

/** What the host reads again when the verdict arrives. */
export interface PostVerdictFacts {
  readonly chatMode: ChatMode;
  readonly acceptanceCurrent: boolean;
  /** The argv object the hook is deciding now. */
  readonly argv: readonly string[];
  readonly aborted: boolean;
  /** Condition 3 still holds for this argv (the stop, the carve-outs, the protected path, the instruction path). */
  readonly stillReviewable: boolean;
  readonly argvDenied: boolean;
  readonly turnRejected: boolean;
  readonly turnAbstained: boolean;
  readonly turnApprovals: number;
  readonly approvalsPerTurn: number;
  /** The call's timeout or cancellation fired before the verdict arrived. */
  readonly callEnded: boolean;
  /** A message the person typed ahead is queued behind this turn NOW: the call took seconds, and the person may have written "wait" meanwhile. */
  readonly typedAheadQueued: boolean;
  /** The typed words the reviewer would be shown now are the ones it was shown (a window that changed during the call was not judged). */
  readonly windowUnchanged: boolean;
}

/**
 * Whether an approval may stand: the mode is still `auto`, the acceptance is still current, the argv object is the one judged, the turn was not
 * aborted, the call did not time out, conditions 3 and 6 still hold, and the person has typed nothing ahead and spent no words since the question
 * (condition 5 is read again: a verdict is only as good as the words it was given). `judged` is the argv object sent to the reviewer: identity, not
 * equality, so a rebuilt argv is a different command.
 */
export function postVerdictHolds(now: PostVerdictFacts, judged: readonly string[]): boolean {
  return (
    now.chatMode === 'auto' &&
    now.acceptanceCurrent &&
    now.argv === judged &&
    !now.aborted &&
    !now.callEnded &&
    now.stillReviewable &&
    !now.argvDenied &&
    !now.turnRejected &&
    !now.turnAbstained &&
    now.turnApprovals < now.approvalsPerTurn &&
    !now.typedAheadQueued &&
    now.windowUnchanged
  );
}
