import { ROLE_COLOUR } from './display-colours.js';
import { exitRow as renderExit } from './legend-row.js';
/**
 * The Home's human-gate card
 * ([ADR-0139](../../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3, §4): what a run parked at a human gate
 * shows, and the only keys that answer it. Pure apart from the answer it hands to the run host: no ink, no clock of its own (both are
 * injected), nothing here reads a database.
 *
 * - **Explicit decisions.** `Ctrl+Y` approves and `Ctrl+N` rejects, and only when the gate's own type accepts that decision
 *   (`decisionsForGateType`, carried on each gate): an `input` gate takes a typed value or a rejection, so `Ctrl+Y` there answers
 *   nothing. Enter opens the input field. A fresh guarded Enter sends its text. `Esc` and `Ctrl+C` decide
 *   nothing either: they leave the card pending (`Esc` is the run view's key, `Ctrl+C` its interrupt ladder's) and neither can reject,
 *   because a rejection continues the run (the author routes on it).
 * - **The guards of the other native cards.** An affirmative chord passes dwell, quiet gap, typeahead and lockout (`createChordGuard`)
 *   and counts only while this exact frame is painted and measured (`painted`). So does a human gate's rejection, which continues the
 *   run. A fresh budget abort needs no dwell. The dwell restarts for every new frame: a different gate under the cursor, a re-read of the
 *   gates, an answer that moved the cursor. The lockout is the Home's one (`history`), shared with the consent card, and it runs from the
 *   card's appearance too (as a native chord card's does): a key held from the `Enter` that opened the card never answers it, and a
 *   deliberate `Ctrl+Y` counts from about two seconds after it appeared.
 * - **A cursor over the open gates.** With more than one, `↑`/`↓` move it and an answer applies to the gate under it only.
 * - **A budget gate is the same card with other words.** `Ctrl+Y` approves exactly the frozen allowance the log recorded (its structured
 *   field, never a figure read from text) and `Ctrl+N` aborts; an allowance that cannot be approved (unpriced, unrepresentable, legacy)
 *   accepts the abort only, so `Ctrl+Y` there answers nothing. The answer goes through the same guard, and the host re-checks the price
 *   before it claims the gate, leaving a moved price pending and abortable.
 * - **One answer in flight.** While an answer is out the card takes no other. A gate that is answered leaves the card at once, whatever
 *   the host says, so no key can answer it twice; what the host says (the leg started, the run's durable state, a refusal) is shown
 *   as the outcome. An overdue gate is the same: its deadline passing changes the words, never the keys.
 * - **Author text is behind a gutter.** A gate's message can interpolate model output. Each of its rows is drawn behind the host's
 *   `│ ` gutter, host glyphs and answer-chord tokens are removed from it, and it passes the untrusted-text floor, so nothing in it
 *   can look like the card's own rows or keys (ADR-0132's forged-legend rule).
 */

import type { GateDecision } from '@relavium/shared';

import {
  budgetApprovalDecision,
  budgetPromptDetails,
  resumeCommandBase,
} from '../../gate/budget.js';
import { approvalDecision, rejectionDecision, inputDecision } from '../../gate/decision.js';
import {
  isBudgetGate,
  type RunBudgetGate,
  type RunCardGate,
  type RunGate,
} from '../../home/run-gates.js';
import type { HostedLaunch, HostedResumeRequest, RunHost } from '../../home/run-host.js';
import { CliError } from '../../process/errors.js';
import { INVISIBLE_CHARS } from '../invisible-chars.js';
import { sanitizeInline, sanitizeUntrustedInline } from '../sanitize.js';

import { isBareEnter } from './chat-input.js';
import {
  chordOf,
  createChordGuard,
  createLockDisplay,
  reduceChordKey,
  type ChordHistory,
  type ChordKey,
  type ChordStamp,
  type LockDisplay,
} from './chord-guard.js';
import type { StatusColor } from './format.js';
import { editGateInput, openGateInput, type GateInput } from './gate-input.js';
import {
  blankHostGlyphs,
  glyph,
  plainFormInForce,
  toneOf,
  type StatusGlyphRole,
} from './glyphs.js';
import { formatUsdExact } from '../notation.js';
import { deadlinePassed, expiryLabel } from './home-deadline.js';
import { homeFitsTerminal, tooSmallMessage } from './home-floor.js';
import {
  exitKey,
  inertLegendText,
  keyToken,
  type LegendRender,
  type LegendExit,
  legendSeparator,
  waitMark,
  type LegendItem,
} from './legend.js';
import type { NativePromptFlow } from './native-prompt-channel.js';
import type { ApprovalGuard } from './tool-review-model.js';
import { screenText } from './screen-text.js';
import { clipLine, sheetRule } from './sheet-frame.js';
import { displayWidth, spaceBlankCells, wrapText } from './viewport.js';

// ---------------------------------------------------------------------------------------------------------------------
// The controller.
// ---------------------------------------------------------------------------------------------------------------------

/** Where the card is. */
export type RunCardPhase =
  /** Waiting for a chord, or for the person to leave. */
  | 'open'
  /** An answer is out: no other is taken until the host replies. */
  | 'answering'
  | 'submitted'
  | 'unverified'
  | 'finished'
  /** The host started the leg that carries the answer. */
  | 'answered'
  /** The host found nothing to answer: the gate was decided, or the run ended, and the notice says which. */
  | 'settled'
  /** No gate is open. */
  | 'empty';

/** One state of the card, as the view and the tests read it. Replaced, never mutated: its identity is the frame's. */
export interface RunCardSnapshot {
  readonly runId: string;
  /**
   * The workflow the run belongs to, by its slug (what the Home's row named it), when the host knows it: the waiting card's title names it, as
   * the frame `sheet-gate-home-80x24` draws it. Repository text: drawn sanitised. Constant for the card's life.
   */
  readonly workflow?: string | undefined;
  /** The gates still open, in the order the log raised them (a run's human gates, then its budget gates). */
  readonly gates: readonly RunCardGate[];
  /** Which of them the next chord answers. */
  readonly cursor: number;
  readonly phase: RunCardPhase;
  readonly field?: GateInput | undefined;
  readonly messagePage?: number | undefined;
  /** The host's words for the last answer (an outcome or a refusal), or `undefined`. Plain text: the projection cleans it. */
  readonly notice: string | undefined;
  /** The notice is a refusal or the result could not be verified. */
  readonly refused: boolean;
}

/** What one key did, for the host that routed it. Nothing here is the answer itself: that goes to `resume`. */
export type RunCardKeyOutcome =
  /** The key meant nothing to the card: it is typing, a paste, `Esc`, `Ctrl+C` or a chord the gate does not accept. */
  | { readonly kind: 'ignored' }
  /** The cursor moved. */
  | { readonly kind: 'moved' }
  /** A chord that a guard layer (or an unpainted frame) refused: an approval, or a human gate's rejection. The gate is untouched. */
  | { readonly kind: 'refused' }
  /** An answer was sent for this gate. */
  | { readonly kind: 'answered'; readonly gateId: string; readonly decision: GateDecision };

type RereadReason = 'paused' | 'refused' | 'settled' | 'uncertain';

export interface RunCardDeps {
  readonly announcementKey?: (gate: RunCardGate) => object;
  /** Deadline comparison only. The quiet interval and lockout use the monotonic clock. */
  readonly wallClock?: () => number;
  /** Refresh after the host releases its lease. Undefined means unreadable. */
  readonly reread?: (reason: RereadReason) => readonly RunCardGate[] | undefined;
  readonly runId: string;
  /** The run's workflow by its slug, for the title (see {@link RunCardSnapshot.workflow}). */
  readonly workflow?: string | undefined;
  readonly gates: readonly RunCardGate[];
  /** Answer one gate: the run host's `resume`, with the native flow around it (see {@link createGateResumer}). */
  readonly resume: (request: Omit<HostedResumeRequest, 'secrets'>) => Promise<HostedLaunch>;
  /** The monotonic clock the guard runs on (default `performance.now`). */
  readonly now?: () => number;
  /** The guard's numbers (default the product's own); `0` switches a layer off. */
  readonly guard?: ApprovalGuard | undefined;
  /**
   * The Home's one chord history (`createChordHistory`), shared with the MCP consent card and the exit guard: an answer on this card
   * stamps the same lockout the next card reads, so a key held down through an answer cannot answer what the answer opens. Default:
   * this card's own (a card that stands alone).
   */
  readonly history?: ChordHistory | undefined;
  /**
   * Whether this exact snapshot is on screen right now, measured and flushed at 80×24. The default is `false`: a host that has not
   * said so can never approve anything.
   */
  readonly painted?: (snapshot: RunCardSnapshot, requireUnlocked?: boolean) => boolean;
  /** The one-shot timer the lock's display opens on (`setTimeout`-shaped, returning its cancel); default an unref'd `setTimeout`. */
  readonly schedule?: ((callback: () => void, ms: number) => () => void) | undefined;
}

/** An unref'd one-shot timer: the lock display's opening never keeps the process alive. */
const unrefTimeout = (callback: () => void, ms: number): (() => void) => {
  const timer = setTimeout(callback, ms);
  timer.unref();
  return () => {
    clearTimeout(timer);
  };
};

export interface RunCard {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => RunCardSnapshot;
  /** One key from the host's one input owner. */
  readonly input: (input: string, key: ChordKey) => RunCardKeyOutcome;
  /** A bracketed paste: it answers nothing, and it counts as typing for the guard. */
  readonly paste: (text: string) => void;
  /** A key reached the host while this card's frame could not take it (not painted, or the terminal too small): typing, for the guard. */
  readonly unseenInput: (input?: string, key?: ChordKey) => void;
  /** The native prompt owns the input. Only share whether Ctrl+N may still be down. */
  readonly nativeDenial: (pressed: boolean) => void;
  /** The host measured and flushed this exact snapshot as a new frame: the dwell counts from here. */
  readonly shown: (snapshot: RunCardSnapshot) => void;
  /** The run's gates, read again: the cursor stays on its gate when that is still open. */
  readonly update: (gates: readonly RunCardGate[]) => void;
  /**
   * What the card DRAWS of its lockout (ADR-0145 §3, unit 6's `(wait)` rule): whether its guarded keys are held now, read from the one guard
   * that decides, with one timer at the instant it opens. A display value, never a field of the snapshot, so it changes no frame's identity.
   */
  readonly lock: LockDisplay;
  readonly dispose: () => void;
}

/** The host's words, through the untrusted-text floor: a refusal can quote a message the run core composed from stored text. */
function plain(message: string): string {
  return sanitizeUntrustedInline(message);
}

/**
 * The decision a chord means for a gate, or `undefined` when the gate does not accept it. A budget approval is built from the gate's own
 * structured allowance and from nothing else: with no priced amount there is nothing to approve, whatever `accepts` says.
 */
function decisionFor(chord: 'allow' | 'deny', gate: RunCardGate): GateDecision | undefined {
  const kind = chord === 'allow' ? 'approved' : 'rejected';
  if (!gate.accepts.includes(kind)) return undefined;
  if (kind === 'rejected') return rejectionDecision();
  if (!isBudgetGate(gate)) return approvalDecision();
  return gate.allowance.kind === 'amount'
    ? budgetApprovalDecision(gate.allowance.microcents)
    : undefined;
}

/** Where the cursor lands in `gates` after a re-read: on `gateId` when it is still there, else clamped. */
function cursorAfter(
  gates: readonly RunCardGate[],
  gateId: string | undefined,
  previous: number,
): number {
  const kept = gateId === undefined ? -1 : gates.findIndex((gate) => gate.gateId === gateId);
  return kept >= 0 ? kept : Math.max(0, Math.min(previous, gates.length - 1));
}

/** Two reads of one gate: the same id, node, deadline and what the card shows of it. */
function sameGate(a: RunCardGate, b: RunCardGate): boolean {
  if (
    a.runId !== b.runId ||
    a.accepts.length !== b.accepts.length ||
    a.accepts.some((kind) => !b.accepts.includes(kind)) ||
    a.gateId !== b.gateId ||
    a.nodeId !== b.nodeId ||
    a.expiresAt !== b.expiresAt
  )
    return false;
  if (isBudgetGate(a) || isBudgetGate(b))
    return (
      isBudgetGate(a) &&
      isBudgetGate(b) &&
      JSON.stringify(a.allowance) === JSON.stringify(b.allowance)
    );
  return (
    a.gateType === b.gateType && a.message === b.message && a.timeoutAction === b.timeoutAction
  );
}

/** Two reads of the same gates: a periodic re-read that found nothing new must not mint a new frame (and restart the dwell). */
function sameGates(a: readonly RunCardGate[], b: readonly RunCardGate[]): boolean {
  return (
    a.length === b.length &&
    a.every((gate, index) => {
      const other = b[index];
      return other !== undefined && sameGate(gate, other);
    })
  );
}

/**
 * What the card says once an answer started a leg, in words true of that answer (unit 8 fix wave 2, O2-7). A budget gate's abort fails the run
 * at the budget (`budget_exceeded`), whatever else waits, so it never says the run goes on. Otherwise the run continues in the background only
 * when this was the last open gate: with others still waiting, the card says how many, and not that the run is on its way. A human gate's
 * rejection continues the run on the route its workflow gives a rejection (the card's own fact row says so before the key).
 */
function answeredNotice(stillOpen: number, gate: RunCardGate, decision: GateDecision): string {
  const rejected = decision.decision === 'rejected';
  if (rejected && isBudgetGate(gate))
    return 'Aborted. The run stops at the budget and fails (budget_exceeded).';
  if (stillOpen > 0)
    return `1 of ${String(stillOpen + 1)} gates answered; ${String(stillOpen)} still ${stillOpen === 1 ? 'waits' : 'wait'}.`;
  return rejected
    ? 'Rejected. The run continues in the background on its rejection route.'
    : 'Answered. The run continues in the background.';
}

const SEND_FAILED: HostedLaunch = Object.freeze({
  kind: 'refused',
  reason: 'rejected',
  message: 'The answer could not be sent.',
});

// An inline announcement follows the same logical gate across fresh reads.
// The card and its guard continue to receive a distinct frame on every change.
const announcementKeys = new WeakMap<RunCardSnapshot, object>();
export function runCardAnnouncement(snapshot: RunCardSnapshot): object | undefined {
  return snapshot.phase === 'open' ? announcementKeys.get(snapshot) : undefined;
}

export function createRunCard(deps: RunCardDeps): RunCard {
  const now = deps.now ?? (() => performance.now());
  const guard = createChordGuard({ now, guard: deps.guard, history: deps.history });
  // The card's APPEARANCE counts as an answer just before the first key (MVP-11 unit 7, round 1; the native chord cards' rule, unit 6:
  // `createChordCardGuard`): the lockout runs from whichever came later, the last answer or the card's opening. A key pressed with the `Enter`
  // that opened the card and held was refused once (its frame was not painted yet) and started nothing, so its first auto-repeat passed the dwell
  // and the quiet gap; now every strict press inside the window is refused and restarts it, so a key held at any rate never answers, and a
  // deliberate one counts from about two seconds after the card appeared. A fresh budget abort is not strict.
  const wallClock = deps.wallClock ?? Date.now;
  let openedAt = now();
  let refreshed = false;
  let lastDenialAt: number | undefined;
  const fromOpening = (stamp: ChordStamp): ChordStamp => ({
    ...stamp,
    lastResolvedAt: Math.max(stamp.lastResolvedAt, openedAt),
  });
  const painted = deps.painted ?? (() => false);
  const focused = (): RunCardGate | undefined => snapshot.gates[snapshot.cursor];
  const onInputGate = (): boolean => {
    const gate = focused();
    return gate !== undefined && acceptsText(gate);
  };
  // The lockout as the legend draws it (`(wait)`): from whichever came later, the last answer or the card's appearance, as `fromOpening` decides.
  const lock = createLockDisplay({
    now,
    schedule: deps.schedule ?? unrefTimeout,
    until: () => {
      if (snapshot.phase === 'open')
        return Math.max(
          guard.lockedUntil(),
          guard.lockedUntil({ lastResolvedAt: openedAt }),
          onInputGate() ? guard.inputReadyAt() : Number.NEGATIVE_INFINITY,
        );
      return Number.NEGATIVE_INFINITY;
    },
  });
  const listeners = new Set<() => void>();
  let disposed = false;
  // What names the card for its whole life: every snapshot carries it.
  const identity = {
    runId: deps.runId,
    ...(deps.workflow === undefined ? {} : { workflow: deps.workflow }),
  };
  let snapshot: RunCardSnapshot = Object.freeze({
    ...identity,
    gates: deps.gates,
    cursor: 0,
    phase: deps.gates.length === 0 ? 'empty' : 'open',
    notice: undefined,
    refused: false,
  });
  let gateKeys: (object | undefined)[] = [];
  const rememberGate = () => {
    const gate = focused();
    if (!gate || snapshot.phase !== 'open') return;
    const key = (gateKeys[snapshot.cursor] ??= deps.announcementKey?.(gate) ?? {});
    announcementKeys.set(snapshot, key);
  };
  rememberGate();
  guard.begin();
  lock.sync(); // the card's appearance starts its lockout: the legend says `(wait)` until it opens

  const publish = (next: Omit<RunCardSnapshot, 'runId' | 'workflow'>): void => {
    if (snapshot.gates !== next.gates) {
      const prior = new Map(
        snapshot.gates.map((gate, i) => [gate.gateId, { gate, key: gateKeys[i] }]),
      );
      gateKeys = next.gates.map((gate) => {
        const match = prior.get(gate.gateId);
        return match && sameGate(match.gate, gate) ? match.key : undefined;
      });
    }
    snapshot = Object.freeze({ ...next, ...identity });
    rememberGate();
    lock.sync(); // a card that is no longer open holds no key
    for (const listener of listeners) listener();
  };

  const unverified = (notice: string): void => {
    publish({ gates: [], cursor: 0, phase: 'unverified', notice, refused: true });
  };

  function readCurrent(reason: RereadReason, fallback?: readonly RunCardGate[]) {
    try {
      const gates = deps.reread ? deps.reread(reason) : fallback;
      return gates?.every((gate) => gate.runId === deps.runId) ? gates : undefined;
    } catch {
      return undefined;
    }
  }

  const refresh = (
    reason: Exclude<RereadReason, 'uncertain'>,
    fallback: readonly RunCardGate[],
    message: string,
    previous?: RunCardGate,
    draft?: GateInput,
    draftPage?: number,
  ): void => {
    const current = readCurrent(reason, fallback);
    // A lagging read cannot reopen the resolved gate. An unavailable
    // read cannot attest that there are no other parallel gates.
    const gates =
      reason === 'settled' && previous && current !== undefined
        ? current.filter((gate) => !sameGate(gate, previous))
        : current;
    if (disposed) return;
    guard.begin();
    if (!gates) {
      unverified(
        reason === 'settled'
          ? plain(message) + ' Could not verify other gates. Check /workflows.'
          : 'Could not verify the gate. Check the run in /workflows.',
      );
      return;
    }
    const cursor = cursorAfter(gates, previous?.gateId, 0);
    // An unchanged parallel gate is still on the same card. Its new
    // frame has its own dwell, and shares the last answer's lockout.
    const next = gates[cursor];
    refreshed = true;
    // The host may have owned the keyboard during a long handoff.
    // Count a held rejection from when the next question appears.
    if (lastDenialAt !== undefined) lastDenialAt = now();
    if (next && (reason !== 'settled' || !fallback.some((gate) => sameGate(gate, next))))
      openedAt = now();
    const emptyState = () => {
      if (reason === 'refused') return 'unverified';
      if (reason === 'paused') return 'empty';
      return 'settled';
    };
    const empty = emptyState();
    publish({
      gates,
      cursor,
      ...(draft &&
      !draft.overdue &&
      previous &&
      next &&
      acceptsText(next) &&
      sameGate(next, previous) &&
      !deadlinePassed(next.expiresAt, wallClock())
        ? { field: draft, messagePage: draftPage }
        : {}),
      phase: gates.length ? 'open' : empty,
      notice:
        !gates.length && reason === 'paused'
          ? 'Run paused. Check /workflows for the next step.'
          : plain(message),
      refused: reason === 'refused',
    });
  };

  /** The host refused: nothing was answered, so the gate is open again where it was, with the host's words. */
  const reopen = (
    before: RunCardSnapshot,
    submittedFrame: RunCardSnapshot,
    gate: RunCardGate,
    message: string,
    unsubmitted: boolean,
  ): void => {
    // A re-read that landed meanwhile saw the gate still pending (the answer had not been recorded): keep what it read.
    const unchanged = snapshot === submittedFrame;
    // Never keep an uncertain submission or reconstruct text from a host message.
    const draft = unsubmitted && unchanged && deps.reread ? before.field : undefined;
    refresh(
      'refused',
      unchanged ? before.gates : snapshot.gates,
      message,
      gate,
      draft,
      before.messagePage,
    );
    if (snapshot.field) lock.sync();
  };

  /** The host took the answer: the leg started, or there was nothing to answer and the host says what the log holds. */
  const accepted = (
    launch: Exclude<HostedLaunch, { kind: 'refused' }>,
    gate: RunCardGate,
    decision: GateDecision,
  ): void => {
    const gates = snapshot.gates.filter((entry) => entry.gateId !== gate.gateId);
    guard.begin(); // whatever is under the cursor now is a new frame: its dwell starts when it is shown
    const base = { gates, cursor: cursorAfter(gates, undefined, 0), refused: false };
    if (launch.kind === 'settled') {
      // Nothing ran: the gate was decided, or the run ended, before this answer arrived. The gates that remain are still answerable.
      refresh('settled', gates, launch.message, gate);
      return;
    }
    const notice = acceptsText(gate)
      ? 'Response submitted. Checking run status.'
      : answeredNotice(gates.length, gate, decision);
    publish({ ...base, phase: acceptsText(gate) ? 'submitted' : 'answered', notice });
    if (!deps.reread) return;
    const started = snapshot;
    void launch.ended.then((end) => {
      if (disposed || snapshot !== started) return;
      if (end.runId !== deps.runId || end.retirement === 'retained') {
        unverified('Run ownership is uncertain. Check /workflows before retrying.');
        return;
      }
      const { disposition, headline } = end.terminal;
      if (disposition === 'taken_over' || disposition === 'uncertain' || end.fault !== undefined) {
        // Read again after a takeover, but never turn an uncertain outcome into another actionable prompt.
        const current = readCurrent('uncertain');
        if (disposed || snapshot !== started) return;
        const cause =
          disposition === 'taken_over'
            ? 'Run taken over by another process.'
            : 'Run outcome unverified.';
        unverified(
          cause +
            (current?.length
              ? ' Review pending gates in /workflows.'
              : ' Check /workflows before retrying.'),
        );
        return;
      }
      if (end.handedOff) {
        refresh('paused', [], 'Run paused. Review the current gate.');
        return;
      }
      publish({
        gates: [],
        cursor: 0,
        phase: disposition === 'settled' ? 'settled' : 'finished',
        notice: plain(headline),
        refused: false,
      });
    });
  };

  const send = (gate: RunCardGate, decision: GateDecision): void => {
    // The gate leaves the card the moment it is answered: from here no key can answer it a second time, whatever the host replies.
    const before = snapshot;
    publish({
      gates: before.gates.filter((entry) => entry.gateId !== gate.gateId),
      cursor: 0,
      phase: 'answering',
      notice: undefined,
      refused: false,
    });
    const submittedFrame = snapshot;
    let reply: Promise<HostedLaunch>;
    try {
      reply = deps.resume({
        runId: gate.runId,
        gate: gate.gateId,
        ...(acceptsText(gate) ? { reviewedGate: gate } : {}),
        kind: isBudgetGate(gate) ? 'budget' : 'human',
        decision,
      });
    } catch {
      reply = Promise.resolve(SEND_FAILED);
    }
    void reply
      .catch((): HostedLaunch => SEND_FAILED)
      .then((launch) => {
        if (disposed) return;
        if (launch.kind === 'refused')
          reopen(
            before,
            submittedFrame,
            gate,
            launch.message,
            launch.gateUnsubmitted === true && decision.decision === 'input_provided',
          );
        else accepted(launch, gate, decision);
      });
  };

  // Typing can relock both answers long after the opening lock has
  // expired. Even an ignored key or a failed paste restarts the wait.
  function foreign(stamp: ChordStamp): void {
    guard.foreign(stamp);
    if (onInputGate()) lock.sync();
  }
  function observeDenial(input: string, key: ChordKey, stamp: ChordStamp): boolean {
    // Ink also reports an untagged CSI-u repeat as a press.
    const previous = lastDenialAt;
    lastDenialAt = chordOf(input, key) === 'deny' ? stamp.now : undefined;
    return (
      lastDenialAt !== undefined &&
      previous !== undefined &&
      stamp.now < guard.lockedUntil({ lastResolvedAt: previous })
    );
  }
  function dropped(input: string, key: ChordKey, stamp: ChordStamp): void {
    foreign(stamp);
    if (onInputGate() && (key.return || chordOf(input, key) === 'deny')) refusedFieldAnswer(stamp);
  }
  // A legacy terminal does not label repeats. Even a press refused only
  // by the typing window can be held until after that window has ended.
  function refusedFieldAnswer(stamp: ChordStamp): RunCardKeyOutcome {
    guard.resolved(stamp);
    lock.sync();
    return { kind: 'refused' };
  }
  function edit(field: GateInput, input: string, key: ChordKey) {
    const next = editGateInput(field, input, key);
    if (next === field) return;
    guard.begin();
    publish({
      ...snapshot,
      field: next,
      notice: next.problem,
      refused: next.problem !== undefined,
    });
  }
  function expired(gate: RunCardGate): boolean {
    if (!snapshot.field || snapshot.field.overdue || !deadlinePassed(gate.expiresAt, wallClock()))
      return false;
    guard.begin();
    publish({
      ...snapshot,
      field: undefined,
      notice: 'Deadline passed. Review the gate again. No text sent.',
      refused: true,
    });
    return true;
  }

  const move = (delta: 1 | -1, stamp: ChordStamp): RunCardKeyOutcome => {
    foreign(stamp);
    const count = snapshot.gates.length;
    if (count < 2) return { kind: 'ignored' };
    guard.begin(); // a different gate under the cursor is a new frame
    publish({
      ...snapshot,
      cursor: (snapshot.cursor + delta + count) % count,
      field: undefined,
      messagePage: 0,
      notice: undefined,
      refused: false,
    });
    return { kind: 'moved' };
  };

  function moveMessage(gate: RunGate, key: ChordKey, stamp: ChordStamp): RunCardKeyOutcome {
    foreign(stamp);
    const page = snapshot.messagePage ?? 0;
    const last = Math.ceil(inputMessage(gate).length / RUN_CARD_MESSAGE_ROWS) - 1;
    const next = Math.max(0, Math.min(last, page + (key.pageUp ? -1 : 1)));
    if (next === page) return { kind: 'ignored' };
    guard.begin();
    publish({ ...snapshot, messagePage: next });
    return { kind: 'moved' };
  }

  function confirmField(gate: RunGate, stamp: ChordStamp): RunCardKeyOutcome {
    const field = snapshot.field;
    if (!field) {
      foreign(stamp);
      if (!painted(snapshot)) return { kind: 'refused' };
      openedAt = stamp.now;
      guard.begin();
      publish({
        ...snapshot,
        field: openGateInput(deadlinePassed(gate.expiresAt, wallClock())),
        notice: undefined,
        refused: false,
      });
      return { kind: 'moved' };
    }
    if (field.problem || !hasVisibleValue(field)) {
      foreign(stamp);
      publish({
        ...snapshot,
        notice: field.problem ?? 'Enter a non-empty text value.',
        refused: true,
      });
      return { kind: 'refused' };
    }
    if (guard.decide(fromOpening(stamp), 'allow', painted(snapshot, true), true) !== 'allow')
      return refusedFieldAnswer(stamp);
    const decision = inputDecision(field.editor.text);
    send(gate, decision);
    return { kind: 'answered', gateId: gate.gateId, decision };
  }

  function handleTextGate(
    gate: RunGate,
    input: string,
    key: ChordKey,
    stamp: ChordStamp,
  ): RunCardKeyOutcome | undefined {
    if ((key.pageDown || key.pageUp) && !key.meta && !key.ctrl) {
      return moveMessage(gate, key, stamp);
    }
    if (isBareEnter(input, key)) {
      return confirmField(gate, stamp);
    }
    if (snapshot.field && reduceChordKey(input, key) !== 'deny') {
      foreign(stamp);
      edit(snapshot.field, input, key);
      return { kind: 'ignored' };
    }
    return undefined;
  }

  function handleDecision(
    gate: RunCardGate,
    input: string,
    key: ChordKey,
    stamp: ChordStamp,
    heldDenial: boolean,
  ): RunCardKeyOutcome {
    const chord = reduceChordKey(input, key);
    const decision = chord === undefined ? undefined : decisionFor(chord, gate);
    if (chord === undefined || decision === undefined) {
      foreign(stamp);
      return { kind: 'ignored' };
    }
    // An automatic handoff can turn Reject into Abort under a held
    // Ctrl+N. Only a fresh press on the new frame may abort the run.
    const strict = chord === 'allow' || !isBudgetGate(gate);
    const visible = painted(snapshot, acceptsText(gate));
    if (!strict && refreshed && (!visible || heldDenial)) return { kind: 'refused' };
    // A refused press inside the lockout moves its end: the lock display's timer reads the end again when it fires, and holds on.
    if (guard.decide(fromOpening(stamp), chord, visible, strict) === undefined)
      return acceptsText(gate) ? refusedFieldAnswer(stamp) : { kind: 'refused' };
    send(gate, decision);
    return { kind: 'answered', gateId: gate.gateId, decision };
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    input: (input, key) => {
      const stamp = guard.stamp();
      const heldDenial = observeDenial(input, key, stamp);
      const gate = focused();
      if (disposed || snapshot.phase !== 'open' || gate?.runId !== deps.runId || expired(gate)) {
        dropped(input, key, stamp);
        return { kind: 'ignored' };
      }
      // `Esc` and `Ctrl+C` are the view's keys and decide nothing here.
      if (key.escape === true || (key.ctrl === true && input.toLowerCase() === 'c')) {
        foreign(stamp);
        return { kind: 'ignored' };
      }
      if (key.ctrl && (key.shift || key.hyper || key.super || key.meta)) {
        foreign(stamp);
        return { kind: 'ignored' };
      }
      if (acceptsText(gate)) {
        const result = handleTextGate(gate, input, key, stamp);
        if (result) return result;
      }
      if (key.upArrow === true && key.ctrl !== true && key.meta !== true) return move(-1, stamp);
      if (key.downArrow === true && key.ctrl !== true && key.meta !== true) return move(1, stamp);
      return handleDecision(gate, input, key, stamp, heldDenial);
    },
    paste: (text) => {
      lastDenialAt = undefined;
      foreign(guard.stamp());
      const gate = focused();
      if (!disposed && gate && snapshot.phase === 'open' && snapshot.field && !expired(gate))
        edit(snapshot.field, text, {});
    },
    nativeDenial: (pressed) => {
      lastDenialAt = pressed ? now() : undefined;
    },
    unseenInput: (input = '', key = {}) => {
      const stamp = guard.stamp();
      observeDenial(input, key, stamp);
      dropped(input, key, stamp);
    },
    shown: (frame) => {
      if (frame === snapshot && snapshot.phase === 'open') {
        guard.shown();
        if (onInputGate()) lock.sync();
      }
    },
    update: (gates) => {
      if (disposed) return;
      const under = focused()?.gateId;
      const cursor = cursorAfter(gates, under, snapshot.cursor);
      if (snapshot.phase === 'answering') {
        // The answer in flight settles the card; a re-read only refreshes what is still open.
        publish({ ...snapshot, gates, cursor });
        return;
      }
      if (gates.length === 0) {
        if (snapshot.phase === 'open')
          publish({
            ...snapshot,
            gates,
            cursor: 0,
            phase: 'empty',
            field: undefined,
            messagePage: 0,
          });
        return;
      }
      const previous = focused();
      const next = gates[cursor];
      if (previous) expired(previous);
      if (snapshot.phase === 'open' && sameGates(gates, snapshot.gates)) return;
      const same = snapshot.phase === 'open' && previous && next && sameGate(previous, next);
      guard.begin();
      const gateNotice = () => {
        if (same) return snapshot.notice;
        if (snapshot.field) return 'The gate changed. No text sent.';
        return undefined;
      };
      publish({
        gates,
        cursor,
        phase: 'open',
        field: same ? snapshot.field : undefined,
        messagePage: same ? snapshot.messagePage : 0,
        // What the last answer said belongs to the card it answered: it stays while the card stays open, and goes with a new one.
        notice: gateNotice(),
        refused: same ? snapshot.refused : snapshot.field !== undefined,
      });
    },
    lock,
    dispose: () => {
      disposed = true;
      snapshot = { ...snapshot, field: undefined };
      lock.dispose();
      listeners.clear();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer, with the native flow around it.
// ---------------------------------------------------------------------------------------------------------------------

type SlotFlow = Pick<NativePromptFlow, 'password'>;

/**
 * The values of a resumed run's masked slots, one native masked field per slot, in the order the run core names them. The value lives
 * in the prompt channel and in this call's result; nothing is kept. A field that is left (`Esc`, `Ctrl+C`) leaves the whole answer,
 * and the gate stays pending. `cancelled` is the sentence that says so: the gate path's default names its gate, and a caller with no
 * gate (the continue of a media park) passes its own.
 */
export function createSlotSecretPort(
  flow: SlotFlow,
  cancelled = 'The answer was cancelled. The gate is still pending.',
): (names: readonly string[]) => Promise<Readonly<Record<string, string>>> {
  return async (names) => {
    const out: Record<string, string> = {};
    Object.setPrototypeOf(out, null);
    for (const [index, name] of names.entries()) {
      const answer = await flow.password({
        message: `Secret input ${String(index + 1)} of ${String(names.length)}: ${name}`,
        validate: (value) => (value.trim() === '' ? 'A secret input cannot be blank.' : undefined),
        escape: 'cancel',
      });
      if (typeof answer !== 'string') throw new CliError('invalid_invocation', cancelled);
      out[name] = answer;
    }
    return out;
  };
}

/**
 * `RunHost.resume` with the native flow around it. A resumed leg may need the Home's own prompts while it prepares (a masked slot,
 * and the MCP consent card for a local program this machine holds no grant for), and the channel answers only while a flow is open, so
 * this opens one for exactly that long: from the answer to the leg's start, never for the leg itself.
 *
 * With another prompt already open the flow cannot begin: that is a refusal ("busy"), not a queue.
 */
export function createGateResumer(deps: {
  readonly host: Pick<RunHost, 'resume'>;
  readonly flow: Pick<NativePromptFlow, 'begin' | 'end' | 'busy' | 'password'>;
}): (request: Omit<HostedResumeRequest, 'secrets'>) => Promise<HostedLaunch> {
  return async (request) => {
    // The flow's own signal: an Esc or Ctrl+C while the answer is being prepared (a secret is asked, an MCP server connects) stops the leg
    // before it starts, and a leg that has started is never cancelled by a late abort (ADR-0139 §4).
    let signal: AbortSignal;
    try {
      signal = deps.flow.begin();
    } catch {
      return {
        kind: 'refused',
        reason: 'busy',
        message: 'Another prompt is open. Finish it, then answer the gate.',
      };
    }
    try {
      deps.flow.busy('Answering the gate…');
      return await deps.host.resume({
        ...request,
        signal,
        secrets: createSlotSecretPort(deps.flow),
      });
    } finally {
      // Closing the flow never changes the answer already sent: a leg that started is a started leg, and an `end` that rejects (a picker
      // that did not drain, a renderer that went away) must not turn it into "The answer could not be sent." The fault is discarded here:
      // the flow's own owner reports what it needs to, and this port has nowhere else to put it.
      try {
        await deps.flow.end();
      } catch {
        // discarded on purpose, see above
      }
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The projection.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The fewest rows of a gate's message block (the message, and the lines that say where the rest is when it was cut) the card keeps, whatever
 * else it shows. The block takes what the terminal leaves after the card's other rows ({@link messageRoom}), and never fewer than this.
 */
export const RUN_CARD_MESSAGE_ROWS = 4;
/** The most rows the message block takes at any terminal size: a longer message is cut, and the card says where to read the rest. */
export const RUN_CARD_MESSAGE_MAX_ROWS = 12;
/** How many gates the list shows at once. */
export const RUN_CARD_LIST_ROWS = 4;
/** The host's gutter: every row of author text starts with it, so column 0 belongs to the host. */
export const RUN_CARD_GUTTER = '│ ';

/** The card's states, each with a glyph and a word (colour only reinforces them). */
export type RunCardState =
  | 'waiting'
  | 'overdue'
  | 'answering'
  | 'answered'
  | 'decided'
  | 'submitted'
  | 'unverified'
  | 'finished'
  | 'not-answered'
  | 'none';

/** A state's glyph-table role, its own word (more exact than the table's) and its colour. */
interface Appearance {
  readonly role: StatusGlyphRole;
  readonly word: string;
  readonly tone: StatusColor;
}

export const RUN_CARD_APPEARANCE: Readonly<Record<RunCardState, Appearance>> = {
  waiting: { role: 'paused', word: 'waiting for you', tone: toneOf('paused') },
  // The word is the deadline's own (`expired`, as the work page's row and page 1 say it: `home-deadline.ts`); the state keeps its name.
  overdue: { role: 'warning', word: 'expired', tone: ROLE_COLOUR.failure },
  answering: { role: 'starting', word: 'answering', tone: toneOf('starting') },
  answered: { role: 'completed', word: 'answered', tone: toneOf('completed') },
  submitted: { role: 'starting', word: 'submitted', tone: toneOf('starting') },
  unverified: { role: 'warning', word: 'unverified', tone: ROLE_COLOUR.attention },
  finished: { role: 'ended', word: 'run ended', tone: toneOf('ended') },
  decided: { role: 'ended', word: 'already decided', tone: toneOf('ended') },
  'not-answered': { role: 'failed', word: 'not answered', tone: toneOf('failed') },
  none: { role: 'ended', word: 'no open gate', tone: toneOf('ended') },
};

export type RunCardRole =
  /** The sheet's heavy rule (ADR-0147 §1): what the card asks and, while it waits, how long it has. */
  | 'rule'
  | 'title'
  | 'author'
  | 'fact'
  /** The frozen allowance of a budget gate: the one figure the card is about. */
  | 'field'
  | 'amount'
  | 'warn'
  | 'note'
  | 'list'
  | 'cursor'
  | 'keys';

export interface RunCardRow {
  readonly text: string;
  readonly role: RunCardRole;
  readonly legend?: LegendRender;
}

export interface RunCardProjection {
  /** `false` below 80×24: only `tooSmall` and `keys` are shown, and no key answers. */
  readonly fits: boolean;
  readonly tooSmall: string | undefined;
  readonly state: RunCardState;
  readonly glyph: string;
  readonly word: string;
  readonly tone: StatusColor;
  readonly rows: readonly RunCardRow[];
  /** The gate under the cursor is overdue. */
  readonly overdue: boolean;
}

export interface RunCardProjectionInput {
  readonly columns: number;
  readonly rows: number;
  /** Wall-clock milliseconds, for the deadline: the only clock the projection reads. */
  readonly nowMs: number;
  /**
   * The sheet's wait clock as its host draws it (`waiting 1h 07m`, or inline `waiting since 09:05`): a display value of the host's, drawn in
   * the rule while the card waits and read by nothing else (ADR-0147 §2). Absent or empty: the rule has no clock.
   */
  readonly clock?: string | undefined;
  /**
   * The card's lockout holds its guarded keys now (`RunCard.lock`, a display value): `Ctrl+Y` and a human gate's `Ctrl+N` read dim with
   * `(wait)` (ADR-0145 §3) until it opens. Absent: free.
   */
  readonly locked?: boolean | undefined;
}

/** What the card's rule says while a gate waits for the person (ADR-0147 §1): fixed host text. */
export const RUN_CARD_RULE_LABEL = 'Waiting for you';
/** What it says once nothing waits any more (answering, answered, decided, no gate): the card is still the gate card. */
export const RUN_CARD_RULE_SETTLED = 'Run gate';

/** The card's heavy rule (ADR-0147 §1), as wide as the card's other rows: the clock only while the card waits for an answer. */
function ruleRow(snapshot: RunCardSnapshot, input: RunCardProjectionInput): RunCardRow {
  const open = snapshot.phase === 'open';
  return {
    role: 'rule',
    text: sheetRule(
      open ? RUN_CARD_RULE_LABEL : RUN_CARD_RULE_SETTLED,
      open ? (input.clock ?? '') : '',
      Math.max(1, Math.floor(input.columns) - 2),
    ).text,
  };
}

/**
 * The letters of `ctrl` and `control`, each with the Cyrillic and Greek letters that read as it (capital and small). They are
 * spelled into the chord word below and nowhere else, so ordinary Cyrillic or Greek prose is never rewritten or matched: only a word
 * whose every letter is the Latin letter or one of these can be a chord's word. Every letter here survives the NFKC fold (the text
 * is matched after it): one that folds into another letter is drawn as that letter and needs no entry.
 */
const CHORD_WORD_LOOKALIKES: Readonly<Record<'c' | 't' | 'r' | 'l' | 'o' | 'n', string>> = {
  // Cyrillic Es (the Greek lunate sigmas fold to Σ and ς before the match, and are drawn as those)
  c: '\u0421\u0441',
  // Cyrillic Te, Greek Tau
  t: '\u0422\u0442\u03A4\u03C4',
  // Cyrillic Ghe, Greek Rho
  r: '\u0413\u0433\u03A1\u03C1',
  // Cyrillic palochka and Ukrainian I, Greek capital Iota
  l: '\u04C0\u04CF\u0406\u0399',
  // Cyrillic O, Greek Omicron
  o: '\u041E\u043E\u039F\u03BF',
  // Cyrillic Pe, Greek Eta
  n: '\u043F\u03B7',
};

type ChordLetter = keyof typeof CHORD_WORD_LOOKALIKES;

/** The chord word's letters in order, each as the Latin letter or one of its lookalikes. */
function spell(...letters: readonly ChordLetter[]): string {
  return letters.map((letter) => `[${letter}${CHORD_WORD_LOOKALIKES[letter]}]`).join('');
}

/** `ctrl` or `control`. */
const CHORD_WORD = `(?:${spell('c', 't', 'r', 'l')}|${spell('c', 'o', 'n', 't', 'r', 'o', 'l')})`;

/** A plus, any dash or the minus sign: the forms of a chord a person writes, so spaces may stand around them (`Ctrl + Y`). */
const CHORD_JOINER = String.raw`[+\p{Pd}\u2212]`;
/**
 * A middle dot, a full stop, `/`, `:`, `_` or U+02C6: they end sentences and join words in ordinary prose (`control. I will`,
 * `control: a plan`), so no space may stand on either side of them (`Ctrl.Y`, not `Ctrl. Y`).
 */
const CHORD_PUNCTUATION = String.raw`[\u00B7./:_\u02C6]`;
/** The letter that ends a token: a letter or digit after it makes the token a word (`controlling`, `Ctrl+Yes`), not a chord. */
const CHORD_END = String.raw`(?![\p{L}\p{N}])`;

/**
 * An answer-chord token, matched on the FOLDED text (see {@link foldAuthorText}), so the four forms read the way a
 * person reads them:
 * - `ctrl`/`control` ({@link CHORD_WORD}: a lookalike letter of Cyrillic or Greek counts as the Latin one), then {@link CHORD_JOINER}
 *   (spaces allowed around it) or {@link CHORD_PUNCTUATION} (none allowed), then one letter of any script: `Ctrl+Y`, `control-n`,
 *   `Ctrl.Y`, `Ctrl·Y`, and Ctrl+ with a Cyrillic letter that looks like Y;
 * - `ctrl`/`control`, then only spaces, then y, n or one Cyrillic or Greek letter: `Ctrl Y`, and not `control a process`;
 * - the control sign U+2303 (the Mac key legend), then one letter;
 * - `^`, then one letter: `^Y` (not `100^2`, not `x^n`).
 * The word starts where no ASCII word character stands before it (`(?<!\w)`, because a lookalike letter is not one, so `\b` would not
 * see it start).
 */
const CHORD_TOKENS = new RegExp(
  [
    String.raw`(?<!\w)${CHORD_WORD}(?:\s*${CHORD_JOINER}\s*|${CHORD_PUNCTUATION})\p{L}${CHORD_END}`,
    String.raw`(?<!\w)${CHORD_WORD}\s+(?:[yn]|(?=\p{L})[\u0370-\u03FF\u0400-\u04FF])${CHORD_END}`,
    String.raw`\u2303\s*\p{L}${CHORD_END}`,
    String.raw`(?<![\w^])\^\p{L}${CHORD_END}`,
  ].join('|'),
  'giu',
);

/**
 * The text as a person reads it, so that a chord cannot be spelled past the match: compatibility forms folded
 * (fullwidth letters, the non-breaking hyphen, wide spaces) and the invisible code points removed.
 * Combining marks stay: removing them would damage real text in other scripts.
 */
function foldAuthorText(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE_CHARS, '');
}

/**
 * One line of author text, safe to put behind the gutter: untrusted-text floor, folded, the screen's filter (what a terminal draws wider than the
 * card measures, a skin tone on a letter or indicators that are not a flag, would wrap the card's row: MVP-11 unit 9, review round 2, S2-4), no
 * host glyph, no answer chord.
 */
export function authorLine(text: string): string {
  // Host glyphs and card-drawing characters, none of which an author's text may carry: the core's refusal set, the box-drawing block and
  // every glyph of the table, so a gate's message cannot draw a status, a marker or a rule of the host's own (ADR-0145 §5, "Host glyphs").
  return projectAuthorLine(sanitizeUntrustedInline(text));
}

/** Terminal/legend projection of rows whose individual output leaves were already redacted. */
export function authorLineFromMaskedOutput(text: string): string {
  return projectAuthorLine(sanitizeInline(text));
}

function projectAuthorLine(text: string): string {
  return blankHostGlyphs(screenText(foldAuthorText(text))).replace(CHORD_TOKENS, '[chord]');
}

/** The same author-text floor for review surfaces that also carry live keyboard legends. */
export function scrubConsentText(text: string): string {
  return inertLegendText(authorLine(text));
}

/** The author's message as rows of `width` columns, each one a row of author text, with nothing cut. */
function wrappedMessage(message: string, width: number): readonly string[] {
  return message
    .split('\n')
    .flatMap((line) => wrapText(authorLine(line), width))
    .map((line) => line.trimEnd())
    .filter((line) => line !== '');
}

/**
 * What the card says when it cut a message, in rows of host text: where the rest can be read. An approval is answered with what is on screen,
 * so a cut that said nothing would let the fifth line's instruction go unread. `relavium gate list <run id>` prints every pending message in
 * full. The command carries the run id only when the recorded ids are shell-inert (the rule of the resume hints); otherwise it is named
 * without one, and the title row has the id.
 */
function continuesRows(gate: RunGate, width: number): readonly RunCardRow[] {
  const inert = resumeCommandBase('human', gate.runId, gate.gateId) !== undefined;
  const lines = inert
    ? ['The message continues. To read all of it, run:', `  relavium gate list ${gate.runId}`]
    : [
        'The message continues. To read all of it, run relavium gate list',
        'with the id of this run.',
      ];
  return lines.map((text): RunCardRow => ({ role: 'fact', text: clipLine(text, width) }));
}

/**
 * How many rows the message block may take: what the terminal leaves after the card's `used` other rows and the one row no frame uses, never
 * fewer than {@link RUN_CARD_MESSAGE_ROWS} and never more than {@link RUN_CARD_MESSAGE_MAX_ROWS}.
 */
function messageRoom(terminalRows: number, used: number): number {
  const left = Math.floor(terminalRows) - 1 - used;
  return Math.min(RUN_CARD_MESSAGE_MAX_ROWS, Math.max(RUN_CARD_MESSAGE_ROWS, left));
}

/**
 * The author's message behind the gutter, in at most `room` rows. A message that does not fit is cut at a row that ends in `…`, and the
 * rows that remain say where to read the rest ({@link continuesRows}), so the card never shows a partial instruction as the whole one.
 */
function messageBlock(gate: RunGate, width: number, room: number): readonly RunCardRow[] {
  const gutter = RUN_CARD_GUTTER;
  const inner = Math.max(1, width - gutter.length);
  const all = wrappedMessage(gate.message, inner);
  const author = (text: string): RunCardRow => ({ role: 'author', text: `${gutter}${text}` });
  if (all.length <= room) return all.map(author);
  const rest = continuesRows(gate, width);
  const kept = all.slice(0, Math.max(1, room - rest.length));
  const last = kept.length - 1;
  kept[last] = clipLine(`${kept[last] ?? ''}…`, inner);
  return [...kept.map(author), ...rest];
}

function stateOf(
  snapshot: RunCardSnapshot,
  gate: RunCardGate | undefined,
  nowMs: number,
): RunCardState {
  switch (snapshot.phase) {
    case 'answering':
      return 'answering';
    case 'answered':
    case 'submitted':
    case 'unverified':
    case 'finished':
      return snapshot.phase;
    case 'settled':
      return 'decided';
    case 'empty':
      return 'none';
    case 'open':
      if (snapshot.refused) return 'not-answered';
      return gate !== undefined && deadlinePassed(gate.expiresAt, nowMs) ? 'overdue' : 'waiting';
  }
}

function policyWords(gate: RunGate): string {
  if (gate.timeoutAction === 'approve') return 'On timeout: the gate is approved.';
  if (gate.timeoutAction === 'reject') return 'On timeout: the run fails (run_timeout).';
  return 'No timeout policy was recorded for it.';
}

/**
 * The keys the open card offers, in the legend's grammar. Only what the gate accepts, and only host text; below the terminal minimum
 * (`fits` is false) only the way out, because no other key is live there.
 */
const separator = () => legendSeparator(plainFormInForce());
function keysFor(
  snapshot: RunCardSnapshot,
  gate: RunCardGate | undefined,
  fits: boolean,
  locked: boolean,
  width: number,
): LegendRender {
  const plain = plainFormInForce();
  const exitRow = (items: readonly LegendItem[], exit: LegendExit) =>
    renderExit(items, exit, plain);
  switch (snapshot.phase) {
    case 'answering':
      return exitRow(
        [{ text: plain ? 'Answering...' : 'Answering…' }],
        exitKey.leave('leaves the view'),
      );
    case 'answered':
    case 'submitted':
    case 'unverified':
    case 'finished':
    case 'settled':
    case 'empty':
      return exitRow([], exitKey.close());
    case 'open': {
      const openGateKeys = (): LegendRender => {
        const pending = exitKey.leave('leaves it pending');
        // Below the minimum the Home delivers no answer key and no cursor key (only its way out is live), so the line offers none.
        if (!fits)
          return exitRow(
            [],
            width < exitRow([], pending).text.length ? exitKey.leave('keep pending') : pending,
          );
        if (gate && acceptsText(gate)) {
          const valueKey = (): LegendItem => {
            if (!snapshot.field) return { keys: 'Enter', verb: 'type value' };
            if (snapshot.field.problem) return { text: 'Correct the value' };
            if (!hasVisibleValue(snapshot.field)) return { text: 'Type a value' };
            return { keys: 'Enter', verb: 'send value', ...waitMark(locked) };
          };
          const value: LegendItem = valueKey();
          const items = [value, ...answerItems(gate, locked)];
          const exit = pending;
          const choices =
            !snapshot.field && snapshot.gates.length > 1
              ? [{ keys: '↑/↓', verb: 'choose gate' }]
              : [];
          const full = exitRow([...choices, ...items], exit);
          return displayWidth(full.text) <= width ? full : exitRow(items, exit);
        }
        const items = answerItems(gate, locked);
        // `↑/↓ choose a gate` is the one item that gives way when the line does not fit (a `(wait)` makes it longer): the answers and the way
        // back are never the part a narrow line cuts (ADR-0145 §2, the fit rule unit 6 built).
        const choose: LegendItem[] =
          snapshot.gates.length > 1
            ? [{ keys: '↑/↓', verb: plain ? 'choose' : 'choose a gate' }]
            : [];
        const whole = exitRow([...choose, ...items], pending);
        return displayWidth(whole.text) <= width ? whole : exitRow(items, pending);
      };
      return openGateKeys();
    }
  }
}

/** The answer keys an open gate accepts, as the legend names them. */
function answerItems(gate: RunCardGate | undefined, locked: boolean): readonly LegendItem[] {
  const items: LegendItem[] = [];
  // A budget gate's `Ctrl+N` aborts the run's step at the budget; the allowance Ctrl+Y funds is the card's own row, not the legend's.
  const budget = gate !== undefined && isBudgetGate(gate);
  // The guarded keys say `(wait)` while the lockout holds them: an approval, and a human gate's rejection (a budget abort is never delayed).
  if (gate?.accepts.includes('approved') === true)
    items.push({ keys: 'Ctrl+Y', verb: 'Approve', role: 'ok', ...waitMark(locked) });
  if (gate?.accepts.includes('rejected') === true)
    items.push({
      keys: 'Ctrl+N',
      verb: budget ? 'Abort' : 'Reject',
      role: 'danger',
      ...waitMark(locked && !budget),
    });
  return items;
}

function gateKind(gate: RunCardGate): string {
  return isBudgetGate(gate) ? 'budget' : sanitizeInline(gate.gateType);
}

/**
 * What an expired gate adds beyond its deadline's words (the title's `expired` and the node row's, `expiryLabel`): what the engine does at the
 * deadline (a human gate's policy), and that the answer counts. No timestamp: how long ago it passed is not a fact the rows say.
 */
function overdueRows(gate: RunCardGate, width: number): readonly RunCardRow[] {
  const rows: RunCardRow[] = [];
  if (!isBudgetGate(gate)) rows.push({ role: 'warn', text: clipLine(policyWords(gate), width) });
  rows.push({
    role: 'fact',
    text: clipLine(
      'Your answer is still taken; if another process settled it first, this says so.',
      width,
    ),
  });
  return rows;
}

/** What a rejection of a human gate does, which the card says whatever the gate's type: the run continues, the workflow routes on it. */
const REJECTION_CONTINUES = 'Rejecting does not stop the run: the workflow routes on a rejection.';

/** `lines` as the card's own dim rows, each cut to the width. */
function factRows(lines: readonly string[], width: number): readonly RunCardRow[] {
  return lines.map((text): RunCardRow => ({ role: 'fact', text: clipLine(text, width) }));
}

// Preserve legitimate joiners and selectors in the raw payload. They
// cannot by themselves constitute a visible answer.
function hasVisibleValue(field: GateInput): boolean {
  // tmux draws an isolated Hangul vowel or tail in zero cells (DRAWN_EMPTY
  // in terminal-wrap.test-support). A real syllable retains its leading
  // consonant or composed block here. Do not alter previews or the answer.
  const visible = spaceBlankCells(field.editor.text)
    .replace(INVISIBLE_CHARS, '')
    .replace(/[\u1160-\u11ff\ud7b0-\ud7ff]/gu, '')
    .trim();
  return displayWidth(visible) > 0;
}

function acceptsText(gate: RunCardGate): gate is RunGate & { gateType: 'input' } {
  return (
    !isBudgetGate(gate) && gate.gateType === 'input' && gate.accepts.includes('input_provided')
  );
}

/** Page numbers survive a resize. Even at the supported minimum the gutter and each row fit. */
const inputPages = new WeakMap<RunGate, readonly string[]>();
function inputMessage(gate: RunGate): readonly string[] {
  const cached = inputPages.get(gate);
  if (cached) return cached;
  // Long identities share the message's bounded pager. The deadline
  // and timeout policy remain visible on every page.
  const node = scrubConsentText(gate.nodeId);
  const id = scrubConsentText(gate.gateId);
  const rows = [
    ...(displayWidth('node ' + node + ' · input gate') > 78 ? wrapText('Node ' + node, 76) : []),
    ...(displayWidth('Gate ' + id) > 78 ? wrapText('Gate ' + id, 76) : []),
    ...wrappedMessage(gate.message, 76),
  ];
  inputPages.set(gate, rows);
  return rows;
}
function inputRows(gate: RunGate, snapshot: RunCardSnapshot): RunCardRow[] {
  const message = inputMessage(gate);
  const page = snapshot.messagePage ?? 0;
  const pages = Math.ceil(message.length / RUN_CARD_MESSAGE_ROWS);
  const start = page * RUN_CARD_MESSAGE_ROWS;
  const rows = message
    .slice(start, start + RUN_CARD_MESSAGE_ROWS)
    .map((line): RunCardRow => ({ role: 'author', text: RUN_CARD_GUTTER + line }));
  if (pages > 1)
    rows.push({
      role: 'fact',
      text: `Message ${page + 1} of ${pages}${separator()}${keyToken('PgUp')}/${keyToken('PgDn')} read more`,
    });
  return rows;
}

function humanGateNotes(gate: RunGate, width: number, overdue: boolean): readonly RunCardRow[] {
  if (!acceptsText(gate)) return factRows([REJECTION_CONTINUES], width);
  const rows = factRows(
    [
      'Gate ' + scrubConsentText(gate.gateId),
      ...(gate.expiresAt
        ? [
            (overdue ? 'Deadline expired' : 'Deadline') +
              separator() +
              sanitizeInline(gate.expiresAt),
            policyWords(gate),
          ]
        : ['No deadline.']),
      REJECTION_CONTINUES,
    ],
    width,
  );
  return [...rows, { role: 'warn', text: 'Text is saved with this run. Do not enter secrets.' }];
}

/** How many excluded-candidate notices a budget card shows; the rest are counted. */
export const RUN_CARD_EXCLUDED_ROWS = 3;

/** The words for an allowance that cannot be approved. */
function abortOnlyWords(
  allowance: Exclude<RunBudgetGate['allowance'], { kind: 'amount' }>,
): string {
  if (allowance.kind === 'legacy')
    return 'This legacy budget gate has no budget allowance, so it can only be aborted here.';
  return allowance.reason === 'unpriced'
    ? 'This execution has no priced allowance, so it can only be aborted.'
    : 'This execution allowance cannot be represented safely, so it can only be aborted.';
}

/**
 * What a budget gate shows ([ADR-0097](../../../../../docs/decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md),
 * ADR-0139 §4): the frozen allowance from the gate's structured field and nothing else (no figure is read from a message, a node name or
 * an excluded notice), what approving it funds, the excluded candidates behind the gutter, and what aborting does. An allowance that
 * cannot be approved says so instead of showing an amount.
 */
function budgetRows(gate: RunBudgetGate, width: number): readonly RunCardRow[] {
  const allowance = gate.allowance;
  const rows: RunCardRow[] = [];
  if (allowance.kind === 'amount') {
    rows.push(
      {
        role: 'amount',
        // The exact USD of the recorded integer (ADR-0145 §8: display rounding never understates an amount being authorised). The
        // integer itself is not drawn: it stays in the structured field the answer is taken from.
        text: clipLine(`Budget allowance: ${formatUsdExact(allowance.microcents)}`, width),
      },
      {
        role: 'fact',
        text: clipLine('Approval funds this agent execution only, for exactly this amount.', width),
      },
    );
  } else {
    rows.push({ role: 'warn', text: clipLine(abortOnlyWords(allowance), width) });
  }
  const excluded = budgetPromptDetails(allowance);
  for (const line of excluded.slice(0, RUN_CARD_EXCLUDED_ROWS))
    rows.push({
      role: 'author',
      text: clipLine(`${RUN_CARD_GUTTER}${authorLine(line)}`, width),
    });
  if (excluded.length > RUN_CARD_EXCLUDED_ROWS)
    rows.push({
      role: 'fact',
      text: clipLine(
        `${RUN_CARD_GUTTER}… ${String(excluded.length - RUN_CARD_EXCLUDED_ROWS)} more excluded`,
        width,
      ),
    });
  rows.push({
    role: 'fact',
    text: clipLine('Aborting dispatches no agent and fails the run (budget_exceeded).', width),
  });
  return rows;
}

/**
 * What the title row names beside the glyph: while the card waits, the workflow, because the rule above it already says `Waiting for you` and the
 * clock `waiting 1h 07m` (the frame `sheet-gate-home-80x24`; unit 8 fix wave, S-11: the card said "waiting" three times); in every other state,
 * and where the host does not know the workflow, the state's word. The slug is stored text: it is drawn as author text ({@link authorLine}: no
 * host glyph, no answer chord, nothing invisible), as the Home's row draws it, and a slug the scrub leaves empty names nothing (S2-1).
 */
function titleName(state: RunCardState, snapshot: RunCardSnapshot, word: string): string {
  if (state !== 'waiting' || snapshot.workflow === undefined) return word;
  const name = authorLine(snapshot.workflow).replace(/\s+/gu, ' ').trim();
  return name === '' ? word : name;
}

/** The title row: the glyph, what it names (cut first, so the gate count and the run's id stay on the row), and where the run is. */
function titleText(mark: string, name: string, tail: string, width: number): string {
  const room = Math.max(TITLE_NAME_MIN, width - displayWidth(`${mark} `) - displayWidth(tail));
  return clipLine(`${mark} ${clipLine(name, room)}${tail}`, width);
}

/** The least a title keeps for what it names before the run's id is the part cut. */
const TITLE_NAME_MIN = 12;

/** The facts under the author's message: where the gate sits, its deadline, and what an answer does. */
function gateFacts(
  gate: RunCardGate,
  width: number,
  overdue: boolean,
  nowMs: number,
): readonly RunCardRow[] {
  // The input editor reserves a separate row for the full deadline, even for a long node ID.
  const deadline = acceptsText(gate) ? undefined : expiryLabel(gate.expiresAt, nowMs);
  const rows: RunCardRow[] = [
    {
      role: 'fact',
      text: clipLine(
        `node ${sanitizeInline(gate.nodeId)}${separator()}${gateKind(gate)} gate` +
          (deadline === undefined ? '' : `${separator()}${deadline}`),
        width,
      ),
    },
  ];
  if (overdue && !acceptsText(gate)) rows.push(...overdueRows(gate, width));
  rows.push(
    ...(isBudgetGate(gate)
      ? budgetRows(gate, width)
      : humanGateNotes(gate, width, deadlinePassed(gate.expiresAt, nowMs))),
  );
  return rows;
}

function listRows(snapshot: RunCardSnapshot, width: number): readonly RunCardRow[] {
  const count = snapshot.gates.length;
  if (count < 2) return [];
  const first = Math.max(
    0,
    Math.min(snapshot.cursor - Math.floor(RUN_CARD_LIST_ROWS / 2), count - RUN_CARD_LIST_ROWS),
  );
  const window = snapshot.gates.slice(first, first + RUN_CARD_LIST_ROWS);
  const rows: RunCardRow[] = window.map((gate, index): RunCardRow => {
    const at = first + index;
    const here = at === snapshot.cursor;
    return {
      role: here ? 'cursor' : 'list',
      text: clipLine(
        `${here ? glyph('selection') : ' '} ${sanitizeInline(gate.gateId)}${separator()}${gateKind(gate)}${separator()}node ${sanitizeInline(gate.nodeId)}`,
        width,
      ),
    };
  });
  if (count > window.length)
    rows.push({ role: 'list', text: clipLine(`  … ${String(count)} gates open`, width) });
  return rows;
}

/** The host's words for the last answer, wrapped, at most two rows. */
function noticeRows(snapshot: RunCardSnapshot, width: number): readonly RunCardRow[] {
  if (snapshot.notice === undefined) return [];
  return wrapText(sanitizeInline(snapshot.notice), width)
    .slice(0, 2)
    .map((text): RunCardRow => ({ role: 'note', text: clipLine(text, width) }));
}

/**
 * The card as the terminal shows it. Pure: the same snapshot, size and time are always the same rows. Below 80×24 it is the enlarge
 * line and the key line only, and the view takes no key as an answer.
 */
export function projectRunCard(
  snapshot: RunCardSnapshot,
  input: RunCardProjectionInput,
): RunCardProjection {
  const gate = snapshot.gates[snapshot.cursor];
  const fits = homeFitsTerminal(input.columns, input.rows);
  const state = stateOf(snapshot, gate, input.nowMs);
  const appearance = RUN_CARD_APPEARANCE[state];
  const { word, tone } = appearance;
  const mark = glyph(appearance.role);
  const overdue = state === 'overdue';
  const width = Math.max(1, Math.floor(input.columns) - 2);
  const keyRow = keysFor(snapshot, gate, fits, input.locked === true, width);
  const keys: RunCardRow = {
    role: 'keys',
    text: fits ? clipLine(keyRow.text, width) : clipLine(keyRow.text, input.columns, '...'),
    ...(fits ? { legend: keyRow } : {}),
  };
  if (!fits) {
    return {
      fits,
      tooSmall: tooSmallMessage(input.columns, input.rows),
      state,
      glyph: mark,
      word,
      tone,
      rows: [keys],
      overdue,
    };
  }
  const place =
    snapshot.gates.length > 1
      ? ` ${separator()} gate ${String(snapshot.cursor + 1)} of ${String(snapshot.gates.length)}`
      : '';
  const open = snapshot.phase === 'open' && gate !== undefined ? gate : undefined;
  // The facts, the list and the notice are counted before the message is: the message block takes what the terminal has left of them.
  const facts =
    open === undefined
      ? []
      : [
          ...gateFacts(open, width, overdue, input.nowMs),
          ...(snapshot.field ? [] : listRows(snapshot, width)),
        ];
  const notice = noticeRows(snapshot, width);
  // A budget gate has no author text: what it shows is the host's own words and the structured allowance.
  const gateMessage = () => {
    if (open === undefined || isBudgetGate(open)) return [];
    if (acceptsText(open)) return inputRows(open, snapshot);
    return messageBlock(open, width, messageRoom(input.rows, 3 + facts.length + notice.length));
  };
  const message = gateMessage();
  const title: RunCardRow = {
    role: 'title',
    text: titleText(
      mark,
      titleName(state, snapshot, word),
      `${place} ${separator()} run ${sanitizeInline(snapshot.runId)}`,
      width,
    ),
  };
  const rows: readonly RunCardRow[] = [
    ruleRow(snapshot, input),
    title,
    ...message,
    ...facts,
    ...(snapshot.field ? [{ role: 'field' as const, text: '' }] : []),
    ...notice,
    keys,
  ];
  return { fits, tooSmall: undefined, state, glyph: mark, word, tone, rows, overdue };
}
