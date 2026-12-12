/**
 * What the reviewer remembers about one chat ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 3, 4, 7 and 11): the person's typed words, the calls made, the breaker, the argv a person denied and what happened in the turn.
 *
 * It lives in the chat's mode control, so a `/models` reseat keeps it; `/clear`, a resume and a new process build a new one, and the typed
 * window after a resume is empty (the reviewer then skips until the person types). Plain values and counters, no clock and no I/O.
 *
 * The turn is the one the person's own message began. Every submission begins one, eligible or not, so that a message the reviewer cannot be
 * shown (a paste, a recalled history entry, a skill's expansion) still ends the words before it: a later message that withdrew a request must
 * never be invisible while an earlier one still counts.
 */
import { selectTypedWindow, type TypedSubmission } from '@relavium/core';
import { REVIEWER_BOUNDS } from '@relavium/shared';

import { eligibleNoteSegments, type SubmittedNoteSource } from '../notes/quote-sources.js';

/** The submissions kept: the window shows at most {@link REVIEWER_BOUNDS.messages}, and older words are spent by the next rejection or approval anyway. */
const KEPT_SUBMISSIONS = 16;
/** Pause consultations for the rest of the chat when this many distinct denials are retained. */
const KEPT_DENIED = 256;

/**
 * The words of a submission the reviewer may be shown, or `undefined` when it must not be: the draft was not eligible typed evidence (a paste
 * over the bound, a recalled history entry, a lossy chunk), or it carries an `@` file marker or a `!` line, whose expansion is a frame and not
 * the person's words. A message is dropped whole, never trimmed to the part that is left, because the part left can mean something else.
 */
export function typedReviewerText(source: SubmittedNoteSource | undefined): string | undefined {
  if (source === undefined || source.reviewerEligible === false || source.text.trim() === '')
    return undefined;
  const segments = eligibleNoteSegments(source);
  return segments.length === 1 && segments[0] === source.text ? source.text : undefined;
}

/** How one consultation ended, for the breaker and the tally. */
export type ReviewerCallEnd =
  | 'approve'
  | 'abstain'
  | 'timeout'
  | 'error'
  | 'shadow_approve'
  | 'shadow_abstain'
  | 'shadow_failure';

/** What `/cost` and `/permissions` say about this chat's reviewer. In memory only: nothing is stored and nothing carries content. */
export interface ReviewerTally {
  readonly calls: number;
  readonly approvals: number;
  readonly abstentions: number;
  readonly failures: number;
  readonly shadowApprovals: number;
  readonly shadowAbstentions: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

interface TurnState {
  approvals: number;
  rejected: boolean;
  abstained: boolean;
  /** The words up to here are spent when the turn ends: the reviewer approved a command in it. */
  spendAfter: number | undefined;
}

const freshTurn = (): TurnState => ({
  approvals: 0,
  rejected: false,
  abstained: false,
  spendAfter: undefined,
});

export class ReviewerState {
  #submissions: TypedSubmission[] = [];
  #seq = 0;
  #spentThrough = 0;
  #turn: TurnState = freshTurn();
  #turnNumber = 0;
  #denied = new Set<string>();
  #inFlight = false;
  #failuresInARow = 0;
  #tripped = false;
  #firstApprovalSeen = false;
  #firstFailureSeen = false;
  #announcedUnqualified: boolean | undefined;
  #tally = {
    calls: 0,
    approvals: 0,
    abstentions: 0,
    failures: 0,
    shadowApprovals: 0,
    shadowAbstentions: 0,
    inputTokens: 0,
    outputTokens: 0,
  };

  /**
   * A user turn begins with these messages (one per queued message that was released with it). A `string` is a message the reviewer may be shown;
   * `undefined` is one it may not, which spends every earlier word.
   */
  beginTurn(messages: readonly (string | undefined)[]): void {
    const pending = this.#turn.spendAfter;
    if (pending !== undefined) this.#spentThrough = Math.max(this.#spentThrough, pending);
    this.#turn = freshTurn();
    this.#turnNumber += 1;
    for (const text of messages) {
      this.#seq += 1;
      if (text === undefined) {
        this.#spentThrough = this.#seq;
        continue;
      }
      this.#submissions.push({ seq: this.#seq, text });
      if (this.#submissions.length > KEPT_SUBMISSIONS) this.#submissions.shift();
    }
  }

  /**
   * Take over what `from` remembers, for a `/models` reseat that continues the same conversation under a new model (ADR-0158 section 11): the
   * typed words, the spent mark, the turn, the denied argv, the call count, the breaker and the tally all continue. A call in flight does not:
   * the session that made it is gone, so the slot is free. `/clear`, a resume and a new process never call this.
   */
  adopt(from: ReviewerState): void {
    if (from === this) return;
    this.#submissions = [...from.#submissions];
    this.#seq = from.#seq;
    this.#spentThrough = from.#spentThrough;
    this.#turn = { ...from.#turn };
    this.#turnNumber = from.#turnNumber;
    this.#denied = new Set(from.#denied);
    this.#inFlight = false;
    this.#failuresInARow = from.#failuresInARow;
    this.#tripped = from.#tripped;
    this.#firstApprovalSeen = from.#firstApprovalSeen;
    this.#firstFailureSeen = from.#firstFailureSeen;
    this.#announcedUnqualified = from.#announcedUnqualified;
    this.#tally = { ...from.#tally };
  }

  /** The person's words the next call may be shown, oldest first, cut and sanitised ({@link selectTypedWindow}). */
  window(): readonly string[] {
    return selectTypedWindow(this.#submissions, this.#spentThrough);
  }

  /** A person rejected a card (`Ctrl+N`, `Ctrl+R`, `Esc`, `Ctrl+C`): the words are spent, the turn is closed to the reviewer and a command's argv is remembered as denied. */
  personRejected(argv: readonly string[] | undefined): void {
    this.#spentThrough = this.#seq;
    this.#turn.rejected = true;
    if (argv === undefined || this.#denied.size >= KEPT_DENIED) return;
    this.#denied.add(JSON.stringify(argv));
  }

  /**
   * The person answered a card that is not an approval (an `ask_user` question, an instruction-file consent): their earlier words are spent, because
   * the answer is not in the window (ADR-0158 section 4 keeps it out) and may have withdrawn them. The turn stays open to the reviewer, which then
   * has no words to judge until the person types again.
   */
  personSpoke(): void {
    this.#spentThrough = this.#seq;
  }

  argvDenied(argv: readonly string[]): boolean {
    return this.#denied.size >= KEPT_DENIED || this.#denied.has(JSON.stringify(argv));
  }

  get turnNumber(): number {
    return this.#turnNumber;
  }
  get turnRejected(): boolean {
    return this.#turn.rejected;
  }
  get turnAbstained(): boolean {
    return this.#turn.abstained;
  }
  get turnApprovals(): number {
    return this.#turn.approvals;
  }
  get breakerTripped(): boolean {
    return this.#tripped;
  }
  get inFlight(): boolean {
    return this.#inFlight;
  }
  /** Whether the chat's calls have reached `cap` (`on` and `shadow` calls both count). */
  capReached(cap: number): boolean {
    return this.#tally.calls >= cap;
  }
  tally(): ReviewerTally {
    return { ...this.#tally };
  }

  /** Once per chat, and again when a model switch changes reviewer eligibility. */
  announceStart(unqualified = false): boolean {
    if (this.#announcedUnqualified === unqualified) return false;
    this.#announcedUnqualified = unqualified;
    return true;
  }

  /** A call is about to be made. Returns `false` when one is already in flight (never two at once). */
  beginCall(): boolean {
    if (this.#inFlight) return false;
    this.#inFlight = true;
    this.#tally.calls += 1;
    return true;
  }

  /** The call ended with no outcome to count (cancelled by the person or the turn, or a fault that propagates): the slot is free, the call stays counted. */
  releaseCall(): void {
    this.#inFlight = false;
  }

  /** The call was refused before any request left (a budget refusal): it is not a call. */
  refundCall(): void {
    this.#inFlight = false;
    this.#tally.calls = Math.max(0, this.#tally.calls - 1);
  }

  /** Tokens a completed call spent, for the tally. */
  addUsage(input: number, output: number): void {
    this.#tally.inputTokens += Math.max(0, input);
    this.#tally.outputTokens += Math.max(0, output);
  }

  /**
   * A call ended. Three consecutive `timeout` or `error` outcomes trip the breaker for the chat (ADR-0158 section 7); any verdict resets the
   * count. Returns the one-time facts the host announces: the first approval, the first failure and the breaker.
   */
  endCall(
    end: ReviewerCallEnd,
    turnNumber = this.#turnNumber,
  ): {
    readonly firstApproval: boolean;
    readonly firstFailure: boolean;
    readonly tripped: boolean;
  } {
    this.#inFlight = false;
    let firstApproval = false;
    let firstFailure = false;
    let tripped = false;
    switch (end) {
      case 'approve':
        this.#tally.approvals += 1;
        this.#turn.approvals += 1;
        this.#turn.spendAfter = this.#seq;
        this.#failuresInARow = 0;
        firstApproval = !this.#firstApprovalSeen;
        this.#firstApprovalSeen = true;
        break;
      case 'abstain':
        this.#tally.abstentions += 1;
        this.#turn.abstained = true;
        this.#failuresInARow = 0;
        break;
      case 'shadow_approve':
        this.#tally.shadowApprovals += 1;
        if (turnNumber === this.#turnNumber) this.#turn.approvals += 1;
        this.#failuresInARow = 0;
        break;
      case 'shadow_abstain':
        this.#tally.shadowAbstentions += 1;
        if (turnNumber === this.#turnNumber) this.#turn.abstained = true;
        this.#failuresInARow = 0;
        break;
      case 'timeout':
      case 'error':
      case 'shadow_failure':
        this.#tally.failures += 1;
        if (turnNumber === this.#turnNumber) this.#turn.abstained = true;
        firstFailure = !this.#firstFailureSeen;
        this.#firstFailureSeen = true;
        this.#failuresInARow += 1;
        if (!this.#tripped && this.#failuresInARow >= REVIEWER_BOUNDS.breaker) {
          this.#tripped = true;
          tripped = true;
        }
        break;
    }
    return { firstApproval, firstFailure, tripped };
  }
}
