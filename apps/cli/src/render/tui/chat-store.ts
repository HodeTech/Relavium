import {
  plainTextRefusal,
  ASK_USER_BOUNDS,
  type AskUserAnswer,
  type AskUserRequest,
  type SessionStreamHandleEvent,
  type ToolApprovalRequest,
  type ToolApprovalLiveContext,
  type ToolLiveEvent,
  type ToolPreview,
  type ToolRoundCheckpoint,
  type ToolRoundLimitDecision,
} from '@relavium/core';

import { createPickEnterLock, PICK_ENTER_LOCKOUT_MS } from './attachments.js';
import {
  createReviewDocument,
  maskedReviewTarget,
  networkReviewDocument,
  workflowReviewDocument,
  reviewBytes,
  type ReviewPage,
} from './tool-review-projection.js';
import {
  approvalKeyRefusal,
  APPROVAL_CONFIRM_MAX_MS,
  APPROVAL_CONFIRM_MIN_MS,
  initialToolReview,
  isAffirmativeReviewKey,
  isAlwaysConfirmKey,
  isTypingIntoReview,
  acknowledgeToolReview,
  reduceToolReviewKey,
  resolveApprovalGuard,
  type ApprovalGuard,
  type ApprovalRefusal,
  type ReviewKeyAction,
  type ToolReviewState,
} from './tool-review-model.js';
import { CARD_ENTER_NOTE, CARD_LOCKOUT_NOTE, CARD_TYPEAHEAD_NOTE } from './tool-review-card.js';
import {
  createChordHistory,
  createLockDisplay,
  type ChordHistory,
  type ChordKey,
  type LockDisplay,
} from './chord-guard.js';
import { detailRows, groupToolCalls, NO_EXPANDED_GROUPS, type DetailRow } from './tool-fold.js';
import { attemptClipboardWrite, maskedCopyNotice, type ClipboardWriter } from '../clipboard.js';
import { addReceipt, seedMeter, type Meter, type UsageRow } from '../usage-summary.js';
import { TurnUsage } from './turn-usage.js';
import type { LiveSources } from '../../web/live-sources.js';
import type { ToolDisplay } from './tool-display.js';
import {
  initialQuestionCard,
  pasteIntoQuestion,
  QUESTION_SETTLE_MS,
  reduceQuestionKey,
  type QuestionCardState,
} from './question-card-model.js';
import { questionTranscriptText } from './question-card-record.js';
import { reduceCheckpointKey, type CheckpointCardState } from './checkpoint-card.js';
import { questionCurrent } from '../../chat/question-lifetime.js';
import type { InstructionConsentHost } from '../../chat/ask-user-port.js';
import {
  openInstructionCard,
  reduceInstructionKey,
  type InstructionCardFrame,
  type InstructionCardState,
} from './instruction-consent-card.js';
import type { CommandCardFacts } from '../../chat/command-facts.js';
import { ReviewerState } from '../../chat/reviewer-state.js';
import { rowVerb } from '../../chat/command-row-verbs.js';
import type { ChatKey } from './chat-input.js';
import { isInterruptKey } from './interrupt-keymap.js';
import {
  COALESCED_QUEUE_OPEN,
  coalescedQueueAction,
  plainQueueKey,
  queuePrefixKey,
} from './queue-controls.js';
import {
  EMPTY_QUEUE,
  isQueueReleasing,
  pauseQueue,
  removeQueuedHead,
  settleQueueTurn,
  startQueueWork,
  stopAndContinueQueue,
  type QueueControls,
  type QueueState,
  type QueuedMessage,
} from './type-ahead-queue.js';
import type { LaunchObservation, NestedProgress } from '../../delegation/port.js';
import { appendNestedProgress, createLaunchSummary } from './launch-summary.js';

import {
  REVIEWER_BOUNDS,
  type AbortSignalLike,
  type Memory,
  type ReasoningEffort,
} from '@relavium/shared';
import { MarkdownStream } from '../markdown/index.js';
import { TerminalStream } from '../terminal-stream.js';

import {
  DEFAULT_CHAT_MODE,
  type ApprovalAnswer,
  type ApprovalPresentation,
  type ApprovalPrompt,
  type ChatMode,
} from '../../chat/chat-mode.js';
import {
  formatSessionFooter,
  PRIVATE_INSTALL_FAILURE,
  hasUnconfirmedProviderOutcome,
  stoppedTurnFields,
} from './chat-projection.js';
import {
  redactSourceExcerpt,
  sanitizeUntrustedInline,
  sanitizeInline,
  stripTerminalControls,
} from '../sanitize.js';
import { withGlyphForm } from './glyphs.js';
import { ScreenStream, screenText } from './screen-text.js';
import {
  appendNotice,
  appendUserMessage,
  appendWarning,
  afterBusy,
  approvalClosed,
  approvalOpened,
  checkpointStopped,
  initialSessionViewState,
  reduceSessionEvent,
  commandOutcome,
  reduceToolLiveEvent,
  type SessionViewSeed,
  type SessionViewState,
  type NoticeHeading,
  type TranscriptBound,
  type TurnStage,
  type WarningLifetime,
} from './session-view-model.js';

/**
 * The `ink` chat REPL's external store (workstream **2.M**) — the session counterpart of `run-store.ts`
 * (2.E). **ink-free**, so its full behavior (event reduction, the throttle decision, snapshot stability) is
 * unit-tested without mounting React. The thin chat renderer wires this store to `ink`'s render loop; the
 * `ChatApp` component projects it via `useSyncExternalStore`.
 *
 * Throttle model (mirrors run-store): lifecycle events (`session:*`) and a user message flush a repaint
 * immediately (they feel instant); the high-frequency in-turn events (`agent:token` / `agent:tool_*` /
 * `cost:updated`) only mark the store **dirty** and are coalesced into the next `tick()` (the frame loop) —
 * so a fast-streaming turn never floods React, yet **no event is dropped** (each is reduced; only the repaint
 * rate is capped).
 */

/**
 * What the model is told when its command was too large for the approval card to show (no command content). It is the host's own
 * limit, not the person's decision, so it travels as a `mode` refusal with this fixed label and not as the person's words.
 */
export const UNSHOWABLE_COMMAND_REASON =
  'this command is too large for the approval card to show; run it as smaller commands';

/** What the model is told when its command reached the card with a preview that held nothing to show (the host's own limit, not a decision). */
export const EMPTY_COMMAND_REASON =
  'this command came with nothing the approval card can show, so it was not run; use the standard command tool';

/** Whether a preview has no target, no row and no diff: a card built from it would show a title and offer an answer over nothing. */
function previewHoldsNothing(preview: ToolPreview | undefined): boolean {
  return (
    preview === undefined ||
    ((preview.target ?? '').trim() === '' &&
      preview.fields.every((field) => field.name.trim() === '' && field.value.trim() === '') &&
      preview.diff === undefined)
  );
}

/** A pending per-tool approval the REPL renders as the docked approval card (ADR-0057, EA3/EA5; ADR-0129): `Ctrl+Y` allow,
 *  `Ctrl+G` allow for the session, `Ctrl+N` deny, `Ctrl+R` deny with a
 *  reason (a reject carrying WHY, via the `ToolApprovalDecision.reject.reason` seam), and `Esc`/`Ctrl+C`, which reject and stop
 *  the turn (ADR-0115 §2; `Esc` on the full view only steps back to the card, ADR-0137 §4). */
export interface PendingApproval {
  readonly request: ToolApprovalRequest;
  readonly live?: ToolApprovalLiveContext;
  /** Whether an "always" answer will be remembered (accept-edits) — the prompt greys it out when false. */
  readonly cacheable: boolean;
  /** A command's standing, directory, warnings and the answers its card offers (ADR-0118 §1); absent for any other call. */
  readonly facts?: CommandCardFacts;
  readonly why?: ApprovalPresentation['why'];
}

/** The immutable snapshot the ink component reads each frame (a stable reference between flushes). */
import type { ResultChips } from '../../delegation/report-selection.js';
export interface ChatStoreSnapshot {
  readonly chatTitle?: { readonly value: string; readonly clipped: boolean } | undefined;
  readonly resultChips?: ResultChips | undefined;
  readonly queue: QueueState;
  readonly queueControls: QueueControls | undefined;
  readonly markdown: Pick<
    MarkdownStream,
    'tail' | 'plainTail' | 'sourceTail' | 'elided' | 'viewportTail' | 'viewportSourceClipped'
  >;
  readonly readStream: ReturnType<MarkdownStream['reader']>;
  readonly displaySuspended: boolean;
  readonly state: SessionViewState;
  /** The active chat mode (ADR-0057) — REPL-set (Shift+Tab / `/mode`), shown in the footer. */
  readonly mode: ChatMode;
  /**
   * The session's active reasoning-effort tier ([ADR-0066](../../../../../docs/decisions/0066-normalized-reasoning-effort-control.md))
   * — the effective `session-override → agent` tier, shown in the footer (parity with `mode`) and read by the
   * `/models` effort sub-list + `/effort`. Present only when the bound model is reasoning-capable (a non-reasoning
   * model has no controllable tier), so the footer never shows an inert effort. `undefined` ⇒ no tier / not capable.
   */
  readonly reasoningEffort: ReasoningEffort | undefined;
  readonly effortTiers?: readonly ReasoningEffort[] | undefined;
  /** Whether the collapsible "thinking" panel is EXPANDED (2.5.H) — a session-scoped UI toggle (default collapsed),
   *  flipped by `/thinking` + `Ctrl+T`. Independent of whether the turn actually streamed reasoning (the panel is
   *  only rendered when `state.liveReasoning` is non-empty); this is purely the show/hide preference. */
  readonly reasoningVisible: boolean;
  /**
   * The delegated-agents panel's own display state (Phase 2.6.N): whether the dock is expanded and which row is
   * selected. A UI-only toggle — the workers themselves are read live from the delegation host. The dock is shown
   * whenever a worker exists; `open` only says how much of it is drawn, so a worker that starts while the panel is
   * collapsed still makes the dock appear without a keypress.
   */
  readonly agentsPanel: { readonly open: boolean; readonly selected: number };
  /** The in-flight approval prompt, if a governed tool dispatch is awaiting the user's decision. */
  readonly approval: PendingApproval | undefined;
  readonly review: ToolReviewState | undefined;
  /**
   * The first `Ctrl+G` of the session-wide grant was pressed and the card waits for ENTER (PR #99 corrective sitting G1, security
   * sitting H1). Derived at each flush from the review it was asked on and the clock, so a resize, a screen change or a new
   * card — a new review object — or five seconds ends it without any bookkeeping at those places.
   */
  readonly alwaysConfirm: boolean;
  /**
   * The open `ask_user` card ([ADR-0132](../../../../../docs/decisions/0132-the-model-can-ask-the-user-a-structured-question.md)), if the
   * model asked the person a question. A NEW object on every change, so the measured-frame acknowledgement can tell one frame
   * of it from the next by identity.
   */
  readonly question: QuestionCardState | undefined;
  /**
   * Identity of the FRAME the question card is showing — a fresh object when the card opens, when it moves to its next question,
   * and when the terminal is resized or resumed from suspend. The measured-frame acknowledgement is keyed on it, so each of
   * those needs its own proof that the frame was flushed, and a blocked card recovers when the terminal grows.
   */
  readonly questionFrame: object | undefined;
  /**
   * The open continue-checkpoint card ([ADR-0136](../../../../../docs/decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md)
   * §4), if the turn has used its interval of tool rounds and is waiting for the person. Host-authored fixed text and numbers only.
   */
  readonly checkpoint: CheckpointCardState | undefined;
  readonly instructionConsent?: InstructionCardState;
  readonly instructionFrame?: object;
  /** Identity of the frame the checkpoint card is showing: fresh when it opens and when the terminal is resized or resumed. */
  readonly checkpointFrame: object | undefined;
  readonly expandedGroups?: ReadonlySet<string>;
  readonly toolDisplays: ReadonlyMap<string, ToolDisplay>;
  readonly tick: number;
  readonly color: boolean;
}

/** The read surface `ChatApp` subscribes to via `useSyncExternalStore`. */
export interface ChatStore {
  subscribe: (onStoreChange: () => void) => () => void;
  getSnapshot: () => ChatStoreSnapshot;
}

/** The store plus the control surface the renderer's frame loop + REPL drive. */
export interface ChatStoreController extends ChatStore {
  readonly showReports?: (value: ResultChips | undefined) => void;
  updateQueue: (update: (queue: QueueState) => QueueState) => void;
  beginComposerStop: (canContinue: boolean, repeat: boolean) => boolean;
  pauseQueueForStop: () => void;
  noteQueueOverlayEscape: () => void;
  consumeHeldQueueInput: (input: string, key: ChordKey) => boolean;
  handleQueueInput: (
    input: string,
    key: ChordKey,
    composerOwnsInput: () => boolean,
    onRemoved: () => void,
    renameAllowed?: () => boolean,
  ) => boolean;
  bindQueueFrame: (
    head: QueuedMessage,
    controls: QueueControls | undefined,
    visible: () => boolean,
  ) => () => void;
  invalidateQueueFrame: () => void;
  approvalConfirmationUntil: () => number | undefined;
  bindSources?: (sources: LiveSources) => void;
  setAttentionBell: (enabled: boolean) => void;
  attentionBellEnabled: () => boolean;
  observeLaunch: (callId: string, launch: LaunchObservation) => boolean;
  observeNested: (event: NestedProgress) => boolean;
  launchAttention: (workerId: string) => void;
  applyToolLiveEvent: (event: ToolLiveEvent) => void;
  /**
   * The reviewer's memory of this chat (ADR-0158 section 11). It rides the store because the store is what a `/models` reseat carries to
   * the next session (`reviewerState.adopt`); `/clear`, a resume and a new process build a new store and so a new one.
   */
  readonly reviewerState: ReviewerState;
  adoptReviewer: (from: Pick<ChatStoreController, 'reviewerState' | 'getSnapshot'>) => void;
  /** A command ran without a card because the reviewer approved it: its row says so (`· reviewed`). */
  markReviewed: (callId: string) => void;
  /** A retired writer clears its transient queue without a user edit. */
  readonly isSealed: () => boolean;
  sealToolPreviews: () => void;
  toggleToolGroup: (id: string) => void;
  openDetails: (callId?: string) => void;
  closeDetails: () => void;
  invalidateToolReview: (reason?: 'overlay') => void;
  /**
   * The key history the store's guards read (the previous key, the last foreign key, the last resolution): the one given in
   * {@link ChatStoreOptions.history}, or its own. A popup host of the same terminal host stamps it too (ADR-0148 §2: one key history per host).
   */
  readonly keyHistory: ChordHistory;
  /**
   * What the cards DRAW of the answer lockout (ADR-0145 §3, unit 6's `(wait)` rule, unit 8): whether an approval's or the checkpoint's
   * affirmative chords are held by the lockout now, with one timer at the instant it opens. A display value beside the snapshot, never a field of
   * it: its change re-renders the card's host and makes no new frame. Only the lockout is drawn (the dwell, the quiet gap and the typing window
   * follow from the person's own keys and are short).
   */
  readonly answerLock: LockDisplay;
  bindReviewVisibility: (visible: (() => boolean) | undefined) => void;
  bindReviewClipboard: (copy: ClipboardWriter | undefined) => void;
  acknowledgeReviewFrame: (review: ToolReviewState, page: ReviewPage | undefined) => void;
  /**
   * The single keyboard owner of every card. `'abort'`: a card was settled as a stop and the surface must now abort the turn (an
   * approval was already rejected, ADR-0115 §2). `'stop-answered'`: a `Ctrl+C` answered a checkpoint with "stop" (the engine ends
   * the turn itself), so the surface starts the interrupt window and aborts nothing. `'handled'`: the key was consumed.
   * `undefined`: no card took it.
   */
  handleReviewInput: (
    input: string,
    key: ChordKey,
  ) => 'abort' | 'stop-answered' | 'handled' | undefined;

  /** Bind the frozen instance policy before the session receives input. */
  setMemoryPolicy: (memory: Readonly<Memory> | undefined) => void;
  /** Bind actual endpoint capacity; undefined deliberately clears a catalog alias. */
  setChatTokenCap?: (cap: number | 'unverified' | undefined) => void;
  setContextWindow?: (window: number | undefined) => void;
  /** One private conversation receipt, policy at submission and the actual inspection route. */
  stageTurnDetails: (receipt: TurnStage['receipt'], mode: ChatMode, activity?: boolean) => void;
  /** Stage the next accounting event. A forwarded request belongs to a worker or inline call. */
  stageUsage: (snapshot: { readonly rows: readonly UsageRow[] }, forwarded?: boolean) => void;
  apply: (event: SessionStreamHandleEvent) => void;
  /** Bind the current session's authority for a cap already reached on restore or during a turn. */
  bindTurnAdvice?: (read: () => import('./chat-recovery.js').TurnAdvice) => void;
  bindSessionTurnCap: (readReachedCap: () => number | undefined) => void;
  /** Add the user's typed text as a transcript entry (REPL submit) — flushes immediately. */
  appendUser: (text: string) => void;
  /** Observe a queued request before its events are rendered. */
  observeQueuedTurn: (observe: () => void) => () => void;
  /**
   * Surface a one-line note in the ⚠ warnings channel — sanitized, flushes. By default (`turn`) it answers a gesture the person made (an attachment cut
   * to fit, a refused mention or command) and is consumed when the next message is sent; `session` is for a fact about the session itself that a
   * message does not change (an MCP tool the build skipped), which stays on the lead row until the chat ends ({@link WarningLifetime}).
   */
  note: (message: string, lifetime?: WarningLifetime) => void;
  clearBusyHint: () => void;
  /** Append command output (e.g. `/workflows`, `/cost`) as a notice transcript entry — control sequences
   *  stripped (newlines kept for multi-line output), flushes immediately. `hostLead` names the one glyph of the speaker marker's set that the
   *  host's own sentence leads its logical lines with (the model-switch notice's `⇄`); every other glyph of the set is blanked from the rows.
   *  Only host-owned informational receipts may opt in to a compact display. Leave actionable output unmarked. */
  notice: (text: string, hostLead?: 'yourTurn' | 'modelSwitch', summary?: NoticeHeading) => void;
  /**
   * The frame loop: advance the spinner tick and repaint when there is coalesced (dirty) state, when a turn is in flight and not blocked on the
   * person, or while the confirmation of a wider grant is shown. A card that waits is not repainted by it (ADR-0147 §2).
   */
  tick: (animate?: boolean) => void;
  /** Force a repaint (used on finalize to paint the last frame). */
  flush: () => void;
  /** The persistent one-line session summary (model · cost · turns) for after-unmount output (Step-5 teardown). */
  summaryText: () => string;
  /** Set the active chat mode (Shift+Tab / `/mode`) — updates the footer; the caller also re-applies the turn
   *  policy via `applyChatMode`. Flushes immediately (a mode switch feels instant). */
  bindWorkerCommand: (open: (raw: string) => void) => void;
  workerCommand: (raw: string) => boolean;
  bindRenameChat: (open: (raw: string) => void) => void;
  renameChat: (raw: string) => boolean;
  bindTitleInput?: (interrupt: () => void) => void;
  noteTitleInput?: () => void;
  /** Consult the live editor at every automatic title admission, including a
   * queued turn that started after the last drafting key. Never retain its text. */
  bindTitleIdle?: (read: () => boolean) => () => void;
  titleInputIdle?: () => boolean;
  setChatTitle: (value: string, clipped?: boolean) => void;
  setMode: (mode: ChatMode) => void;
  /** Set the active reasoning-effort tier for the footer + the `/models`/`/effort` reads (ADR-0066) — `undefined`
   *  clears it (a non-reasoning model / no tier). The caller also pushes the session override via
   *  `AgentSession.setReasoningEffort`. Flushes immediately (an effort switch feels instant). */
  setReasoningEffort: (
    effort: ReasoningEffort | undefined,
    tiers?: readonly ReasoningEffort[],
  ) => void;
  /** Toggle the collapsible "thinking" panel's visibility (2.5.H — `/thinking` / `Ctrl+T`); flushes immediately (a
   *  toggle feels instant). A pure UI-view flip — no session/engine effect. */
  toggleReasoning: () => void;
  /** Open, close or move the delegated-agents dock (Phase 2.6.N). `count` clamps the selected row and closes an empty
   *  dock; the panel never starts, steers or stops work — the host does that from the selected snapshot. */
  setAgentsPanel: (open: boolean, selected: number, count: number) => void;
  /** Idempotent command-finally fallback; every admitted compaction also has an engine terminal. */
  clearCompacting: () => void;
  /**
   * The {@link ApprovalPrompt} the mode controller injects: publish a pending approval (flush → the REPL
   * renders the prompt) and RESOLVE when the input handler calls {@link answerApproval}. Honors the abort
   * signal — an abort while pending REJECTS with the signal's reason so the dispatch routes to the engine's
   * cancel path (not a denial). At most ONE approval is pending at a time (the turn blocks on it).
   */
  requestApproval: ApprovalPrompt;
  /** Answer the in-flight approval (the input handler's `Ctrl+Y`/`Ctrl+G`/`Ctrl+N` decision) — a no-op if none is pending. */
  answerApproval: (answer: ApprovalAnswer) => void;
  /**
   * The `ask_user` delegate the session is given on an interactive driver (ADR-0132): publish the question card and RESOLVE with
   * the person's answer or a skip. Honors the abort signal — a stop while pending REJECTS with an `AbortError` so the call is
   * recorded cancelled, never resolved as a skip — and so does a sealed store. At most one overlay is pending at a time.
   */
  requestQuestion: (request: AskUserRequest, signal?: AbortSignalLike) => Promise<AskUserAnswer>;
  /** Insert a bracketed paste into the open question's own-answer field; `true` when a question is open (the paste is consumed). */
  pasteIntoQuestion: (text: string, ineligible?: boolean) => boolean;
  /**
   * A paste reached the chat: it is typing, so it is a foreign key for the guards (a `Ctrl+Y` or `Ctrl+G` within the next second and a half is
   * not an answer), exactly as a typed key is when no card owns it. The paste itself goes wherever the host sends it.
   */
  noteForeignInput: (input?: string, key?: ChordKey) => void;
  /** An Enter spent on the composer or picker cannot repeat into a question that opens next. */
  noteClaimedEnter: () => void;
  /** Bind whether the question card's exact frame has been acknowledged visible (the host component owns the measurement). */
  bindQuestionVisibility: (
    visible: (() => boolean) | undefined,
    reviewPages?: () => number,
  ) => void;
  /**
   * The checkpoint hook the session is given on an interactive driver (ADR-0136 §2): publish the checkpoint card and RESOLVE with
   * the person's answer. Honors the abort signal: an abort while open REJECTS with an `AbortError`, and so does a sealed store. The
   * engine ends the turn as a cancellation when its own signal is aborted, and otherwise as a classified `turn_limit` stop (it fails
   * closed either way). At most one overlay is pending at a time, in both directions.
   */
  requestCheckpoint: (
    info: ToolRoundCheckpoint,
    signal?: AbortSignalLike,
  ) => Promise<ToolRoundLimitDecision>;
  /** Bind whether the checkpoint card's exact frame has been acknowledged visible (the host component owns the measurement). */
  bindCheckpointVisibility: (visible: (() => boolean) | undefined) => void;
  /** The host flushed the checkpoint card's exact `frame`: from now the dwell before `Ctrl+Y` counts. A stale frame is ignored. */
  acknowledgeCheckpointFrame: (frame: object) => void;
  requestInstructionConsent: InstructionConsentHost['requestInstructionConsent'];
  bindInstructionVisibility: (visible: (() => boolean) | undefined) => void;
  acknowledgeInstructionFrame: (frame: object, content: InstructionCardFrame) => void;
  /**
   * The host's report that the open question's frame is on screen: the settle before a choosing key counts runs from here (ADR-0132 §3).
   * A frame that is not the current one (a stale acknowledgement) is ignored.
   */
  acknowledgeQuestionFrame: (frame: object) => void;
}

/**
 * The high-frequency in-turn events whose repaints are coalesced to the next frame (a fast-streaming or
 * tool-heavy turn emits these in bursts). The `session:*` lifecycle events are NOT here — they repaint
 * immediately so a turn boundary / cancel feels instant.
 */
const HIGH_FREQUENCY_EVENTS: ReadonlySet<SessionStreamHandleEvent['type']> = new Set([
  'agent:token',
  'agent:reasoning', // EA6 (2.5.H) — a per-reasoning_delta firehose like agent:token; coalesce its repaints
  'agent:tool_call',
  'agent:tool_result',
  'cost:updated',
]);

/** What a caller may tune. Production passes nothing: only a test isolates one guard or switches both off. */
export interface ChatStoreOptions {
  /**
   * What an affirmative approval key must clear (default: the product's real numbers; a layer left out keeps its real value,
   * `0` — or `confirmAlways: false` — switches one off).
   */
  readonly approvalGuard?: ApprovalGuard;
  /**
   * The terminal host's ONE key history (`createChordHistory`), shared with its popup host and, on the Home, its chord cards
   * ([ADR-0148](../../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §2): a key typed into a popup
   * or answered on another card is seen by this store's guards. Absent ⇒ the store keeps one of its own.
   */
  readonly history?: ChordHistory;
  /** The one-shot timer the answer lock's display opens on (`setTimeout`-shaped, returning its cancel); default an unref'd `setTimeout`. */
  readonly lockSchedule?: ((callback: () => void, ms: number) => () => void) | undefined;
}

/** An unref'd one-shot timer: the answer lock's opening never keeps the process alive. */
const unrefTimeout = (callback: () => void, ms: number): (() => void) => {
  const timer = setTimeout(callback, ms);
  timer.unref();
  return () => {
    clearTimeout(timer);
  };
};

/**
 * @param transcriptBound the RENDERER-injected bound on the text a completed turn bakes into the transcript
 *   (ADR-0068 Decision (c)). `FULLSCREEN_TRANSCRIPT_BOUND` in the alt-screen viewport, `INLINE_TRANSCRIPT_BOUND`
 *   otherwise. REQUIRED, and its type is CLOSED ({@link TranscriptBound}) — deliberately, since 2.6.C: it used to
 *   default to the inline bound, which meant a full-screen caller who forgot the argument silently lost the carried
 *   transcript and rendered a blank viewport, with no type error (F1, from the caller's side). Forgetting it — or
 *   inventing a third bound — is now a compile error. Do not restore a default.
 */
export function createChatStore(
  color: boolean,
  seed: SessionViewSeed | undefined,
  transcriptBound: TranscriptBound,
  options?: ChatStoreOptions,
): ChatStoreController {
  const listeners = new Set<() => void>();
  const reviewerState = new ReviewerState();
  const markdown = new MarkdownStream();
  const terminal = new TerminalStream();
  // The screen's filter runs on the stream BEFORE the live tail is laid out (MVP-11 unit 9, review round 3, R3S-1): a rewrite can change a row's
  // width, so the tail must be laid out from the text as it is drawn. Chunk-safe: it holds back what a later chunk could still change.
  const screen = new ScreenStream();
  let state = initialSessionViewState(seed, transcriptBound);
  const launches = createLaunchSummary();
  const refusalReasons = new Map<string, string>();
  let recorded: Meter | undefined;
  const turnUsage = new TurnUsage();
  let stage: TurnStage | undefined;
  let forwarded = false;
  let reports: ResultChips | undefined;
  let queue = EMPTY_QUEUE;
  let turnAdvice: (() => import('./chat-recovery.js').TurnAdvice) | undefined;
  let readReachedCap: (() => number | undefined) | undefined;
  let turnStopRequested = false;
  let managedCommandNeedsAttention = false;
  let observeQueuedTurn: (() => void) | undefined;
  let queueControls: QueueControls | undefined;
  let queueFrame:
    | {
        readonly head: QueuedMessage;
        readonly controls: QueueControls | undefined;
        readonly visible: () => boolean;
      }
    | undefined;
  const claimedQueueEscape = createPickEnterLock();
  const claimedQueueInput = createPickEnterLock();
  let reportedQueueEscapeClaimed = false;
  let reportedQueueInterruptClaimed = false;
  const reportedQueueLetters = new Set<'q' | 'd' | 'r'>();
  const claimedQueueLetters = new Set<string>();
  let claimedQueueLetterIsStale = false;
  const claimQueueEscape = (at: number): void => {
    reportedQueueEscapeClaimed = true;
    claimedQueueEscape.chosen(at);
  };
  const claimQueueLetter = (kind: QueueControls['kind'], stale = false): void => {
    const letter = kind === 'prefix' ? 'q' : 'd';
    claimedQueueLetters.clear();
    if (!stale || kind === 'remove' || queueControls?.head) claimedQueueLetters.add(letter);
    if (stale && queueControls?.kind === 'prefix' && queueControls.rename)
      claimedQueueLetters.add('r');
    claimedQueueLetterIsStale = stale;
    if (!stale) reportedQueueLetters.add(letter);
    claimedQueueInput.chosen(performance.now());
  };
  const claimedEnter = createPickEnterLock();
  const sheetEnter = createPickEnterLock();
  let reportedSheetEnter = false;
  let chatTitle: ChatStoreSnapshot['chatTitle'];
  let workerRequest: ((raw: string) => void) | undefined;
  let rename: ((raw: string) => void) | undefined;
  let mode: ChatMode = DEFAULT_CHAT_MODE;
  let reasoningEffort: ReasoningEffort | undefined;
  let effortTiers: readonly ReasoningEffort[] | undefined;
  let reasoningVisible = false; // the "thinking" panel is collapsed by default (2.5.H); `/thinking` / Ctrl+T flips it
  // The delegated-agents dock (Phase 2.6.N): a collapsed one-line status by default; `Down` on an empty composer
  // expands it. `selected` is clamped to the live worker list on every key, because workers settle and leave.
  let agentsPanel: { readonly open: boolean; readonly selected: number } = {
    open: false,
    selected: 0,
  };
  let approval: PendingApproval | undefined;
  // The resolver for the in-flight approval promise (set while `approval` is published; cleared on settle).
  let settleApproval: ((answer: ApprovalAnswer) => void) | undefined;
  // Cancels the in-flight approval the way an abort does (ADR-0132 §4's rule for a sealed store): the call is recorded cancelled,
  // never told the person declined. Set and cleared with `settleApproval`.
  let cancelPendingApproval: (() => void) | undefined;
  // The open `ask_user` card and the settle pair of its pending promise (ADR-0132).
  let question: QuestionCardState | undefined;
  let questionTypingUntil = Number.NEGATIVE_INFINITY;
  // Ink can report an unmarked CSI-u repeat as a press. No release
  // reaches this store, so neither press nor an absent event proves one.
  // A new frame's settle alone is shorter than the first repeat delay.
  // Keep the key across requests, but only show feedback on the affected card.
  let lastChoice: { key: string; at: number } | undefined;
  let questionChoiceHeld = false;
  function observeQuestionChoice(input: string, key: ChordKey, now: number): boolean {
    if (!question && !lastChoice) return false;
    const choiceKey = () => {
      if (key.return) return 'Enter';
      if (key.ctrl && input === 's') return 'Ctrl+S';
      if (!question?.field && /^[1-4]$/u.test(input)) return input;
      return undefined;
    };
    const choice = choiceKey();
    if (!choice || key.eventType === 'release') {
      lastChoice = undefined;
      return false;
    }
    const same = lastChoice?.key === choice;
    const held =
      key.eventType === 'repeat' ||
      (lastChoice?.key === choice && now - lastChoice.at < PICK_ENTER_LOCKOUT_MS);
    // A repeat between two requests extends the same hold, even when
    // another surface consumes it. Don't start a new one off the card.
    lastChoice = question || (same && held) ? { key: choice, at: now } : undefined;
    return held;
  }
  let pendingQuestion:
    | {
        readonly current: () => boolean;
        readonly resolve: (answer: AskUserAnswer) => void;
        readonly reject: (reason: Error) => void;
      }
    | undefined;
  let questionVisible: (() => boolean) | undefined;
  let questionReviewPages: (() => number) | undefined;
  let questionFrame: object | undefined;
  // When the current question frame was minted, on the MONOTONIC clock like every other guard: a wall clock stepped back would refuse every
  // choosing key for as long as it was stepped, one stepped forward would skip the settle (ADR-0147 §2; unit 8 fix wave, S-5).
  let questionFrameAt = 0;
  // When the host acknowledged the current frame as flushed, on the same clock; unset until it does. The settle counts from there, as the
  // checkpoint card's dwell does, so a slow flush leaves the person the whole time to read; a host that never reports one is judged from
  // the mint (a test's stub of the visibility).
  let questionShownAt: number | undefined;
  const mintQuestionFrame = (): void => {
    questionFrame = {};
    questionFrameAt = performance.now();
    questionShownAt = undefined;
  };
  // A choosing key counts only once the frame is flushed AND has been on screen long enough to read (QUESTION_SETTLE_MS).
  const questionAcceptsKeys = (): boolean =>
    questionVisible?.() === true &&
    performance.now() - (questionShownAt ?? questionFrameAt) >= QUESTION_SETTLE_MS;
  const questionTypingPending = (now: number): boolean => now < questionTypingUntil;
  // The open continue-checkpoint card and the settle pair of its pending promise (ADR-0136).
  let checkpoint: CheckpointCardState | undefined;
  let pendingCheckpoint:
    | {
        readonly resolve: (answer: ToolRoundLimitDecision) => void;
        readonly reject: (reason: Error) => void;
      }
    | undefined;
  let checkpointVisible: (() => boolean) | undefined;
  let checkpointFrame: object | undefined;
  // When the checkpoint's current frame was acknowledged (monotonic), `undefined` while it has not been: `Ctrl+Y` waits for it.
  let checkpointShownAt: number | undefined;
  let instructionConsent: InstructionCardState | undefined;
  let instructionFrame: object | undefined;
  let instructionShownAt: number | undefined;
  let instructionVisible: (() => boolean) | undefined;
  let instructionFrameContent: InstructionCardFrame | undefined;
  let pendingInstruction:
    | {
        readonly resolve: (answer: 'approve' | 'skip') => void;
        readonly reject: (error: Error) => void;
      }
    | undefined;
  const resetInstructionFrame = (): void => {
    instructionFrame = {};
    instructionShownAt = undefined;
    instructionFrameContent = undefined;
  };
  let review: ToolReviewState | undefined;
  let markApprovalShown: (() => void) | undefined;
  // What makes an affirmative approval key a DELIBERATE one (PR #99 security sitting E1 and the corrective sitting G1): the
  // review whose frame was acknowledged last and when, when the previous key of any kind arrived, when the last FOREIGN key
  // (one the card has no use for) arrived, and when a card was last resolved by a key. See `approvalKeyRefusal`. Every one
  // of these times is on the MONOTONIC clock (`performance.now()`): the wall clock can be stepped by NTP or by hand, which
  // would silence every answer (a step back) or let a key through the dwell (a step forward) — G3.
  const approvalGuard = resolveApprovalGuard(options?.approvalGuard);
  let acknowledgedReview: ToolReviewState | undefined;
  let acknowledgedAt = 0;
  // The host's ONE key history (ADR-0148 §2): the previous key, the last foreign key and the last resolution, shared with the popup host and,
  // on the Home, with the chord cards, so a key typed into a popup is seen by the guards of a card that opens next. Its own when none is given.
  const keyHistory: ChordHistory = options?.history ?? createChordHistory();
  // The session-wide grant is a two-step answer: the review the first `Ctrl+G` was pressed on and when. ENTER confirms it.
  // The card offers a session or kind grant on `Ctrl+G`.
  let alwaysAsk:
    | {
        readonly review: ToolReviewState;
        readonly at: number;
        readonly scope: 'always' | 'kind';
      }
    | undefined;
  let attentionBell = true;
  // Whether this card has already shown its one refusal note.
  let refusalNoted = false;
  // When the inspection popup (the full view) last stepped back to the card, on the monotonic clock (ADR-0148 §7): an `Esc` that arrives
  // inside the settle after it is a mashed key, not a decision, and is ignored instead of rejecting the call and stopping the turn. It only
  // ever suppresses a rejection; `Ctrl+C` still stops, and an approval keeps every guard of its own. Reset when the card settles.
  let steppedBackAt = Number.NEGATIVE_INFINITY;
  const noteStepBack = (previous: ToolReviewState, next: ToolReviewState, now: number): void => {
    if (previous.kind === 'approval' && previous.screen !== 'card' && next.screen === 'card')
      steppedBackAt = now;
  };
  const mashedEscape = (key: ChatKey, now: number): boolean =>
    key.escape === true &&
    review?.kind === 'approval' &&
    review.screen === 'card' &&
    now - steppedBackAt < approvalGuard.settleMs;
  const alwaysAsked = (now: number): boolean =>
    alwaysAsk !== undefined &&
    alwaysAsk.review === review &&
    now - alwaysAsk.at <= APPROVAL_CONFIRM_MAX_MS;
  // A card is open and the turn waits for the person (ADR-0147 §2): the store's tick has nothing of its own to repaint then.
  const waitingOnPerson = (): boolean =>
    approval !== undefined ||
    question !== undefined ||
    checkpoint !== undefined ||
    instructionConsent !== undefined;
  // The frame last flushed still asks the confirmation of a wider grant, which lapses with time: the tick repaints until it is gone.
  const confirmationShown = (): boolean => snapshot.alwaysConfirm;
  let toolDisplays = new Map<string, ToolDisplay>();
  let expandedGroups = NO_EXPANDED_GROUPS;
  const listCalls = () => detailRows(state.transcript, expandedGroups, toolDisplays);
  const toggleToolGroup = (id: string) => {
    if (
      sealed ||
      waitingOnPerson() ||
      (review && !(review.kind === 'details' && review.screen === 'list'))
    )
      return;
    // A narrow pointer view can collapse notes that always fit above the keyboard floor.
    const groups = groupToolCalls(state.transcript, expandedGroups, toolDisplays, 'narrowMouse');
    const active = new Set<string>();
    for (const row of groups) {
      if (row.role === 'tools' && row.group) active.add(row.group.id);
      if (row.role === 'notice' && row.disclosure) active.add(row.disclosure.id);
    }
    if (!active.has(id)) return;
    const next = new Set([...expandedGroups].filter((k) => active.has(k)));
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expandedGroups = next;
    if (review) {
      const rows = listCalls();
      const selected = rows.findIndex((item) => item.group?.id === id);
      review = {
        ...review,
        selected: Math.max(0, selected),
        callId: rows[selected]?.callId,
        stop: undefined,
      };
      reviewPage = undefined;
    }
    flush();
  };
  let sources: LiveSources | undefined;
  let unbindSources: (() => void) | undefined;
  let sealed = false;
  let titleIdle: (() => boolean) | undefined;
  let titleInput: (() => void) | undefined;
  let reviewVisible: (() => boolean) | undefined;
  let reviewClipboard: ClipboardWriter | undefined;
  let reviewPage: ReviewPage | undefined;
  // A read-only inspection must never cover a newly arrived decision card.
  const dismissDetails = (): boolean => {
    if (review?.kind !== 'details') return false;
    review = undefined;
    acknowledgedReview = undefined;
    reviewPage = undefined;
    return true;
  };
  // In Auto the next read can finish while an earlier call is being
  // inspected. Rebuild only read-only details. Keep the same line when
  // its field is unchanged, and require a new paint before copying.
  const refreshDetails = (completed?: string) => {
    if (review?.kind !== 'details' || review.screen !== 'full' || !review.callId) return;
    const selected = toolDisplays.get(review.callId);
    if (!selected) {
      dismissDetails();
      return;
    }
    const document = detailsDocument(selected, sources);
    const expired = selected.hadSources && !sources?.display(review.callId);
    const before = review.document;
    // Newly inserted evidence precedes the in-flight preview. Start a
    // pending forward search above it, even if the old line survives.
    const anchor =
      review.searching || completed === review.callId
        ? undefined
        : before?.lines[review.cursor.line];
    const line = anchor
      ? document.lines.findIndex(
          (item) =>
            item.label === anchor.label &&
            item.start === anchor.start &&
            item.end === anchor.end &&
            document.fields[item.field]?.text === before?.fields[anchor.field]?.text,
        )
      : -1;
    review = {
      ...initialToolReview('details', selected.callId, document),
      ...(line < 0 ? {} : { cursor: { line, offset: review.cursor.offset } }),
      // Text already being typed must never turn into navigation or copy
      // shortcuts on refresh. Enter searches the new document.
      searching: review.searching,
      query: expired ? (review.searching ? '' : undefined) : review.query,
      selected: review.selected,
      detailsOrigin: review.detailsOrigin,
    };
    acknowledgedReview = undefined;
    reviewPage = undefined;
  };
  let tickCount = 0;
  let dirty = false;
  let snapshot: ChatStoreSnapshot = {
    queue,
    queueControls,
    markdown,
    readStream: markdown.reader(),
    displaySuspended: false,
    state,
    mode,
    reasoningEffort,
    effortTiers,
    reasoningVisible,
    agentsPanel,
    approval,
    review,
    alwaysConfirm: false,
    question,
    questionFrame,
    checkpoint,
    checkpointFrame,
    toolDisplays,
    tick: tickCount,
    color,
  };

  // The lockout as the cards draw it: from the last answer, while an approval or the checkpoint is open (the question card has no lockout layer).
  const answerLock = createLockDisplay({
    now: () => performance.now(),
    schedule: options?.lockSchedule ?? unrefTimeout,
    until: () =>
      (approval !== undefined || checkpoint !== undefined || instructionConsent !== undefined) &&
      approvalGuard.lockoutMs > 0
        ? keyHistory.lastResolvedAt + approvalGuard.lockoutMs
        : Number.NEGATIVE_INFINITY,
  });

  const flush = (): void => {
    answerLock.sync(); // a card opened or closed: the lock is read again (a listener hears only a change)
    if (state.sessionTurnCap !== undefined || (queue.continueAfterStop && waitingOnPerson()))
      queue = pauseQueue(queue);
    if (
      queueControls !== undefined &&
      (queueControls.head !== queue.items[0] ||
        (queueControls.kind === 'prefix' &&
          queueControls.rename &&
          (state.status === 'running' || state.compacting)) ||
        queue.release !== undefined ||
        queue.opening !== undefined ||
        waitingOnPerson() ||
        review !== undefined)
    ) {
      claimQueueLetter(queueControls.kind, true);
      queueControls = undefined;
    }
    if (isQueueReleasing(snapshot.queue) && !isQueueReleasing(queue))
      state = { ...state, warnings: afterBusy(state) };
    const heldQuestion = () => {
      if (question !== undefined && questionChoiceHeld)
        return { ...question, heldChoice: true } as const;
      if (question !== undefined && questionTypingPending(performance.now()))
        return { ...question, hint: 'Typed keys are ignored for a moment' } as const;
      return question;
    };
    snapshot = {
      chatTitle,
      resultChips: reports,
      queue,
      queueControls,
      state,
      mode,
      reasoningEffort,
      effortTiers,
      reasoningVisible,
      agentsPanel,
      approval,
      review,
      alwaysConfirm: alwaysAsked(performance.now()),
      question: heldQuestion(),
      questionFrame,
      checkpoint,
      checkpointFrame,
      ...(instructionConsent === undefined || instructionFrame === undefined
        ? {}
        : { instructionConsent, instructionFrame }),
      toolDisplays,
      expandedGroups,
      tick: tickCount,
      color,
      markdown,
      readStream: markdown.reader(),
      displaySuspended: terminal.overflowed,
    };
    for (const listener of listeners) {
      listener();
    }
    dirty = false;
  };

  const canOpenCommand = () =>
    !sealed &&
    !waitingOnPerson() &&
    !review &&
    !state.compacting &&
    state.status !== 'running' &&
    !queue.opening &&
    !queue.release;
  const canRename = () => rename !== undefined && canOpenCommand();
  const renameChat = (raw: string) => {
    if (!canRename()) return false;
    rename?.(raw);
    return true;
  };
  const invalidateQueueFrame = (): void => {
    if (queueControls === undefined) return;
    claimQueueLetter(queueControls.kind, true);
    queueControls = undefined;
    queueFrame = undefined;
    flush();
  };

  const closeInstructionCard = () => {
    const previous = pendingInstruction;
    pendingInstruction = undefined;
    instructionConsent = undefined;
    instructionFrame = undefined;
    instructionShownAt = undefined;
    instructionFrameContent = undefined;
    state = { ...approvalClosed(state, Date.now()), instructionsPending: false };
    flush();
    return previous;
  };

  const copyReviewPage = (): void => {
    if (review === undefined) return;
    const expected = review;
    const document = review.document;
    if (document === undefined || reviewClipboard === undefined) {
      review = { ...review, message: 'Clipboard unavailable.' };
      flush();
      return;
    }
    if (reviewPage?.valid !== true) {
      review = { ...review, message: 'Review page unavailable — wait for a flushed frame.' };
      flush();
      return;
    }
    const masked = reviewPage.maskedRows.join('\n');
    void attemptClipboardWrite(reviewClipboard, masked).then((outcome) => {
      if (review !== expected || sealed) return;
      review = { ...review, message: maskedCopyNotice(outcome) };
      flush();
    });
  };

  // A running call can become a non-leading member of a collapsed group
  // while the list or preview is open. Reveal that call without publishing
  // an intermediate selection, and never substitute another member.
  const revealListCall = (rows: readonly DetailRow[], callId: string): number => {
    const selected = rows.findIndex((row) => row.callId === callId);
    if (selected >= 0 || !toolDisplays.has(callId)) return selected;
    for (const entry of groupToolCalls(state.transcript, expandedGroups, toolDisplays)) {
      if (entry.role !== 'tools' || !entry.group || entry.group.expanded) continue;
      if (!entry.calls.some((call) => call.id === callId)) continue;
      expandedGroups = new Set(expandedGroups).add(entry.group.id);
      return listCalls().findIndex((row) => row.callId === callId);
    }
    return -1;
  };

  const reconcileListSelection = (): void => {
    if (review?.screen !== 'list') return;
    const rows = listCalls();
    const previous = review.callId;
    if (previous !== undefined || review.stop) {
      const stop = review.stop;
      const selected =
        previous === undefined
          ? rows.findIndex((row) => row.stop === stop)
          : revealListCall(rows, previous);
      if (selected < 0) {
        dismissDetails();
        return;
      }
      review = { ...review, selected };
    } else {
      const before = detailRows(snapshot.state.transcript, expandedGroups, snapshot.toolDisplays)[
        review.selected
      ];
      const group = before?.group;
      const selected =
        group && !group.expanded ? rows.findIndex((row) => row.group?.id === group.id) : -1;
      const index =
        selected < 0 ? Math.max(0, Math.min(rows.length - 1, review.selected)) : selected;
      review = { ...review, callId: rows[index]?.callId, stop: rows[index]?.stop, selected: index };
    }
    reviewPage = undefined;
  };

  const retainToolDisplays = (): void => {
    // Current consent/contents are pinned; list selection follows stable identity through eviction.
    const pinnedCallId = review?.screen === 'list' ? undefined : review?.callId;
    let bytes =
      (pinnedCallId === undefined ? 0 : toolDisplays.get(pinnedCallId)?.document?.sourceBytes) ?? 0;
    for (const [id, value] of [...toolDisplays].reverse()) {
      if (id === pinnedCallId) continue;
      const cost = value.document?.sourceBytes ?? 0;
      if (bytes + cost > 32 * 1024 * 1024) {
        const summary = { ...value };
        delete summary.document;
        toolDisplays.set(id, summary);
      } else bytes += cost;
    }
    // A command the reviewer let run keeps its `· reviewed` mark after the window of 64 (it ran without a card: the row must keep saying so), as a
    // summary without its document. These are bounded too, by the most calls a chat's reviewer may make (`REVIEWER_BOUNDS.maxCalls.max`).
    const ids = [...toolDisplays.keys()];
    const pinnedOutside = pinnedCallId !== undefined && ids.indexOf(pinnedCallId) < ids.length - 64;
    const window = new Set(ids.slice(Math.max(0, ids.length - (pinnedOutside ? 63 : 64))));
    for (const id of ids) {
      if (window.has(id) || id === pinnedCallId) continue;
      const value = toolDisplays.get(id);
      if (value?.reviewed === true) {
        const summary = { ...value };
        delete summary.document;
        toolDisplays.set(id, summary);
      } else {
        toolDisplays.delete(id);
        if (value?.hadSources) sources?.discard(id);
      }
    }
    const reviewedKept = [...toolDisplays].filter(
      ([id, value]) => value.reviewed === true && id !== pinnedCallId,
    );
    for (const [id] of reviewedKept.slice(
      0,
      Math.max(0, reviewedKept.length - REVIEWER_BOUNDS.maxCalls.max),
    ))
      toolDisplays.delete(id);
    reconcileListSelection();
  };

  const transitionReviewState = (
    previous: ToolReviewState,
    next: ToolReviewState,
    calls: readonly DetailRow[],
  ): ToolReviewState | undefined => {
    if (next.screen !== 'list') return next;
    if (previous.screen === 'list')
      return { ...next, callId: calls[next.selected]?.callId, stop: calls[next.selected]?.stop };
    if (previous.stop) {
      const selected = calls.findIndex((row) => row.stop === previous.stop);
      return selected < 0 ? undefined : { ...next, selected, stop: previous.stop };
    }
    const callId = previous.callId;
    if (callId === undefined) return undefined;
    const selected = revealListCall(calls, callId);
    return selected < 0 ? undefined : { ...next, callId, selected };
  };

  /** Settle the open question with the person's answer (or a skip) and leave a record of it in the transcript. */
  const settleQuestionWith = (answer: AskUserAnswer): void => {
    const open = question;
    const settling = pendingQuestion;
    if (open === undefined || settling === undefined) return;
    // Checking a descendant's deadline can synchronously dismiss the
    // card. A stale key still belongs to this frame and is consumed.
    const current = settling.current();
    if (settling !== pendingQuestion) return;
    if (!current) {
      question = undefined;
      questionFrame = undefined;
      pendingQuestion = undefined;
      state = approvalClosed(state, Date.now());
      settling.reject(abortError());
      flush();
      return;
    }
    question = undefined;
    questionFrame = undefined;
    pendingQuestion = undefined;
    state = approvalClosed(state, Date.now()); // the person's wait is not the turn's work
    // The transcript entry is built from the answer the card already holds — never from an event (ADR-0132 §6).
    state = appendNotice(
      state,
      stripTerminalControls(
        withGlyphForm(!color, () => questionTranscriptText(open.request, answer)),
      ),
      'yourTurn', // the record's own rows lead with the host's `›`, which the core refuses in a model's question
    );
    settling.resolve(answer);
    flush();
  };

  /** Close the checkpoint card; the person's wait is not the turn's work. */
  const clearCheckpoint = (): void => {
    checkpoint = undefined;
    checkpointFrame = undefined;
    checkpointShownAt = undefined;
    pendingCheckpoint = undefined;
    state = approvalClosed(state, Date.now());
  };
  /** Settle the open checkpoint with the person's answer: it goes to the engine's hook and nowhere else (no event, no history field). */
  const settleCheckpointWith = (answer: ToolRoundLimitDecision): void => {
    const settling = pendingCheckpoint;
    if (checkpoint === undefined || settling === undefined) return;
    const rounds = checkpoint.rounds;
    clearCheckpoint();
    // Remember a "stop" for the turn's summary line: the engine ends the turn with `turn_limit`, and the view says who stopped it. It is also the
    // person's word on what came before it, as an `Esc` at any card is: the words typed earlier are spent (ADR-0158 section 3).
    if (answer === 'stop') {
      state = checkpointStopped(state, rounds);
      reviewerState.personSpoke();
    }
    settling.resolve(answer);
    flush();
  };

  // Every input owner, including a popup, can precede a private review.
  // Keep the stamp on the shared history across host replacements.
  const observeAllowChord = (
    now: number,
    input?: string,
    key?: ChordKey,
    reviewing = false,
  ): void => {
    if (input !== 'y' || key?.ctrl !== true || key.meta === true) return;
    const previous = keyHistory.lastAllowChordAt;
    keyHistory.lastAllowChordAt = now;
    if (review?.document?.wholeRequest !== true || approvalGuard.lockoutMs === 0) return;
    // Only the owner of an actual grant decision can compare against the
    // previous press. Every other consumer starts the wait immediately,
    // including search, denial text, popup input and reported repeats.
    const stamp = reviewing && isAffirmativeReviewKey(review, input, key) ? previous : now;
    if (stamp !== undefined && stamp > keyHistory.lastResolvedAt) {
      keyHistory.lastResolvedAt = stamp;
      answerLock.sync();
    }
  };
  const consumeHeldQueueInput = (
    input: string,
    key: ChordKey,
    now = performance.now(),
    reviewing = false,
  ): boolean => {
    observeAllowChord(now, input, key, reviewing);
    if (key.escape !== true || key.eventType === 'press') claimedQueueEscape.typed();
    if (key.escape === true && key.eventType === 'press') reportedQueueEscapeClaimed = false;
    const heldEscape =
      key.escape === true &&
      (claimedQueueEscape.holds(now) || (key.eventType === 'repeat' && reportedQueueEscapeClaimed));
    // Reported repeats keep their originating owner even across other keystrokes. The terminal's
    // release reports are already filtered, so a fresh press is the next gesture for that key.
    const reportedLetter =
      key.eventType !== undefined &&
      (input === 'q' || input === 'd' || input === 'r') &&
      plainQueueKey(key)
        ? input
        : undefined;
    const first = input.at(0);
    const heldQueueLetter =
      first !== undefined &&
      claimedQueueLetters.has(first) &&
      (key.eventType !== 'press' || claimedQueueLetterIsStale) &&
      input === first.repeat(input.length) &&
      plainQueueKey(key) &&
      claimedQueueInput.holds(now);
    if (reportedLetter !== undefined && key.eventType === 'press') {
      if (heldQueueLetter) reportedQueueLetters.add(reportedLetter);
      else reportedQueueLetters.delete(reportedLetter);
      claimedQueueLetterIsStale = false;
    }
    if (!heldQueueLetter) {
      claimedQueueLetters.clear();
      claimedQueueInput.typed();
    }
    const claimedInterrupt = reportedQueueInterruptClaimed && isInterruptKey(input, key);
    if (claimedInterrupt && key.eventType === 'press') reportedQueueInterruptClaimed = false;
    if (
      heldEscape ||
      heldQueueLetter ||
      (claimedInterrupt && key.eventType === 'repeat') ||
      (key.eventType === 'repeat' &&
        reportedLetter !== undefined &&
        reportedQueueLetters.has(reportedLetter))
    ) {
      keyHistory.previousKeyAt = now;
      keyHistory.lastForeignKeyAt = now;
      return true;
    }
    return false;
  };

  return {
    showReports: (next) => {
      if (sealed || reports === next) return;
      reports = next;
      flush();
    },
    updateQueue: (update) => {
      if (sealed) return;
      const next = update(queue);
      if (next === queue) return;
      queue = next;
      flush();
    },
    beginComposerStop: (canContinue, repeat) => {
      const now = performance.now();
      if (repeat || claimedQueueEscape.holds(now) || turnStopRequested) return false;
      turnStopRequested = state.status === 'running';
      const next =
        canContinue &&
        state.status === 'running' &&
        queue.opening === undefined &&
        !state.compacting &&
        !waitingOnPerson() &&
        review === undefined
          ? stopAndContinueQueue(queue)
          : pauseQueue(queue);
      if (next !== queue) {
        if (next.continueAfterStop) claimQueueEscape(now);
        queue = next;
        flush();
      }
      return true;
    },
    pauseQueueForStop: () => {
      turnStopRequested = state.status === 'running';
      const paused = pauseQueue(queue);
      if (paused !== queue) {
        queue = paused;
        flush();
      }
    },
    noteQueueOverlayEscape: () => {
      if (queue.items.length > 0) claimQueueEscape(performance.now());
    },
    consumeHeldQueueInput,
    handleQueueInput: (input, key, composerOwnsInput, onRemoved, renameAllowed = () => true) => {
      const controls = queueControls;
      const open = input === COALESCED_QUEUE_OPEN;
      const renameNow = input === '\x18r';
      const bundled = coalescedQueueAction(input) || input.startsWith('\x18r');
      if (controls === undefined && !open && !bundled && !queuePrefixKey(input, key)) return false;
      if (!composerOwnsInput() || waitingOnPerson() || review !== undefined) return false;
      const launchRename = () => {
        queueControls = undefined;
        claimedQueueLetters.clear();
        claimedQueueLetters.add('r');
        claimedQueueLetterIsStale = false;
        reportedQueueLetters.add('r');
        claimedQueueInput.chosen(performance.now());
        flush();
        if (renameAllowed()) renameChat('/rename');
      };
      if (bundled) {
        const handleBundled = () => {
          if (
            renameNow &&
            plainQueueKey(key) &&
            !key.return &&
            key.eventType !== 'repeat' &&
            key.eventType !== 'release' &&
            controls === undefined &&
            renameAllowed() &&
            canRename()
          )
            launchRename();
          return true;
        };
        return handleBundled();
      }
      const head =
        queue.release === undefined && queue.opening === undefined ? queue.items[0] : undefined;
      const frameMatches =
        head !== undefined && queueFrame?.head === head && queueFrame.controls === controls;
      const plain = plainQueueKey(key);
      const press = key.eventType !== 'repeat' && key.eventType !== 'release';
      if (controls === undefined) {
        const showQueueControls = () => {
          const editing = !open && renameAllowed() && canRename();
          if (press && (frameMatches || editing)) {
            if (open && plain) reportedQueueLetters.add('q');
            queueControls =
              open && plain && head
                ? { kind: 'remove', head }
                : { kind: 'prefix', head, ...(editing ? { rename: true } : {}) };
            flush();
          }
          return true;
        };
        return showQueueControls();
      }
      const routeQueueControls = () => {
        if (key.eventType === 'press' && plain && (input === 'q' || input === 'd'))
          reportedQueueLetters.add(input);
        const interrupt = isInterruptKey(input, key);
        if (key.escape === true || key.return === true || interrupt) {
          if (key.return === true) claimedEnter.chosen(performance.now());
          if (key.escape === true) claimQueueEscape(performance.now());
          if (interrupt) reportedQueueInterruptClaimed = true;
          queueControls = undefined;
          flush();
        } else if (
          plain &&
          press &&
          controls.kind === 'prefix' &&
          controls.rename &&
          input === 'r'
        ) {
          launchRename();
        } else if (
          plain &&
          press &&
          controls.kind === 'prefix' &&
          input === 'q' &&
          controls.head &&
          frameMatches
        ) {
          claimQueueLetter('prefix');
          queueControls = { kind: 'remove', head: controls.head };
          flush();
        } else if (
          plain &&
          press &&
          controls.kind === 'remove' &&
          input === 'd' &&
          frameMatches &&
          queueFrame?.visible() === true
        ) {
          queueControls = undefined;
          claimQueueLetter('remove');
          queue = removeQueuedHead(queue, controls.head);
          flush();
          onRemoved();
        }
        return true;
      };
      return routeQueueControls();
    },
    bindQueueFrame: (head, controls, visible) => {
      const frame = { head, controls, visible };
      queueFrame = frame;
      return () => {
        if (queueFrame !== frame) return;
        if (controls !== undefined && queueControls === controls) invalidateQueueFrame();
        else queueFrame = undefined;
      };
    },
    invalidateQueueFrame,
    keyHistory,
    answerLock,
    reviewerState,
    adoptReviewer(from) {
      reviewerState.adopt(from.reviewerState);
      // An inline reseat keeps the reviewer policy but its transcript starts here.
      // Summary-only displays without their rows would sort after the newest call.
      if (state.viewBoundary !== undefined) return;
      const next = new Map(toolDisplays);
      for (const [id, display] of from.getSnapshot().toolDisplays) {
        if (display.reviewed !== true) continue;
        const { callId, toolId, outcome } = display;
        next.set(id, { callId, toolId, outcome, ...next.get(id), reviewed: true });
      }
      toolDisplays = next;
      retainToolDisplays();
      flush();
    },
    markReviewed: (callId) => {
      if (sealed) return;
      const previous = toolDisplays.get(callId);
      toolDisplays = new Map(toolDisplays).set(
        callId,
        previous === undefined
          ? { callId, toolId: 'run_command', outcome: 'running', reviewed: true }
          : { ...previous, reviewed: true },
      );
      retainToolDisplays();
      flush();
    },
    observeNested: (event) => {
      if (sealed) return false;
      state = appendNestedProgress(state, event);
      reconcileListSelection();
      flush();
      return true;
    },
    observeLaunch: (callId, launch) => {
      if (sealed) return false;
      const next = launches.observe(state, callId, launch);
      if (next === state) return false;
      state = next;
      if (launch.status === 'refused')
        refusalReasons.set(callId, boundedDisplayText(redactSourceExcerpt(launch.reason), 500));
      flush();
      return true;
    },
    launchAttention: (workerId) => {
      if (sealed) return;
      const next = launches.attention(state, workerId);
      if (next !== state) {
        state = next;
        flush();
      }
    },
    applyToolLiveEvent: (event) => {
      if (sealed) return;
      const observation = event.phase === 'completed' ? sources?.display(event.callId) : undefined;
      state = reduceToolLiveEvent(
        state,
        event,
        observation,
        toolDisplays.get(event.callId)?.reviewed === true,
      );
      if (event.phase === 'started') {
        markdown.reset();
        terminal.reset();
        screen.reset();
      }
      const refusal = refusalReasons.get(event.callId);
      toolDisplays = new Map(toolDisplays).set(
        event.callId,
        // A read-only turn refuses a governed call, so no card ever shows its preview: do not project it.
        updateToolDisplay(
          toolDisplays.get(event.callId),
          event.phase === 'completed' && event.outcome === 'success' && refusal !== undefined
            ? { ...event, summary: refusal }
            : event,
          mode !== 'plan',
          observation,
        ),
      );
      if (event.phase === 'completed') refusalReasons.delete(event.callId);
      retainToolDisplays();
      if (
        event.phase === 'completed' &&
        review?.kind === 'details' &&
        review.screen === 'full' &&
        review.callId &&
        (event.callId === review.callId || sources?.related(review.callId, event.callId))
      )
        refreshDetails(event.callId);
      flush();
    },
    bindSources(next) {
      if (sealed || sources === next) return;
      sources?.clear();
      unbindSources?.();
      sources = next;
      unbindSources = next.onExpiry((expired) => {
        if (review?.kind === 'details' && review.callId && expired.has(review.callId)) {
          refreshDetails();
          flush();
        }
      });
    },
    isSealed: () => sealed,
    sealToolPreviews: () => {
      unbindSources?.();
      unbindSources = undefined;
      sources?.clear();
      sources = undefined;
      if (sealed) return;
      sealed = true;
      stage = undefined;
      queue = EMPTY_QUEUE;
      toolDisplays = new Map();
      review = undefined;
      acknowledgedReview = undefined;
      reviewPage = undefined;
      // A sealed store is a teardown, and the person never decided: an approval still open is CANCELLED, as a question and a
      // checkpoint are below, not rejected. (A rejection would be recorded as "the user declined" when the seal and the abort land
      // in one stack, ADR-0115 §2.)
      cancelPendingApproval?.();
      // A question still open when the store seals is a CANCEL, never a skip (ADR-0132 §4): the call must be recorded
      // cancelled and the turn left to its own ending, not told the person declined.
      if (pendingQuestion !== undefined) {
        const rejecting = pendingQuestion;
        question = undefined;
        questionFrame = undefined;
        pendingQuestion = undefined;
        state = approvalClosed(state, Date.now());
        rejecting.reject(abortError());
      }
      // The same for a checkpoint: a store sealed under an open card is a cancellation of the turn, not an answer.
      if (pendingCheckpoint !== undefined) {
        const rejecting = pendingCheckpoint;
        clearCheckpoint();
        rejecting.reject(abortError());
      }
      if (pendingInstruction !== undefined) closeInstructionCard()?.reject(abortError());
      flush();
    },
    toggleToolGroup,
    openDetails: (callId) => {
      if (
        !sealed &&
        approval === undefined &&
        question === undefined &&
        checkpoint === undefined &&
        instructionConsent === undefined
      ) {
        if (callId !== undefined) {
          const selected = toolDisplays.get(callId);
          if (selected !== undefined) {
            review = {
              ...initialToolReview('details', selected.callId, detailsDocument(selected, sources)),
              detailsOrigin: 'transcript',
              selected: Math.max(0, [...toolDisplays.keys()].indexOf(selected.callId)),
            };
            flush();
          }
          return;
        }
        // Open on the newest call or stopped turn.
        const rows = listCalls();
        review = {
          ...initialToolReview('details', rows.at(-1)?.callId),
          stop: rows.at(-1)?.stop,
          selected: Math.max(0, rows.length - 1),
        };
        flush();
      }
    },
    closeDetails: () => {
      if (dismissDetails()) flush();
    },
    invalidateToolReview: (reason) => {
      invalidateQueueFrame();
      // A resize or a resume from suspend: the open question's frame must be measured and flushed again.
      if (question !== undefined) {
        if (reason !== 'overlay' && question.reviewPage) question = { ...question, reviewPage: 0 };
        mintQuestionFrame();
        flush();
      }
      // The checkpoint too: the frame is minted anew and its dwell starts over, so a card the person has not seen since the
      // resize cannot be continued by a key already in flight.
      if (checkpoint !== undefined) {
        checkpointFrame = {};
        checkpointShownAt = undefined;
        flush();
      }
      if (instructionConsent !== undefined) {
        instructionConsent = { ...instructionConsent, inspected: new Set(), page: 0 };
        resetInstructionFrame();
        flush();
      }
      if (review !== undefined) {
        review = { ...review, reveal: false, inspected: [] };
        reviewPage = undefined;
        flush();
      }
    },
    bindReviewVisibility: (visible) => {
      reviewVisible = visible;
    },
    bindReviewClipboard: (copy) => {
      reviewClipboard = copy;
    },
    acknowledgeReviewFrame: (expected, page) => {
      if (review !== expected) return;
      const shown = markApprovalShown;
      markApprovalShown = undefined;
      shown?.();
      // The host acknowledges the same review again on every re-render (its wait clock's second, a flush for coalesced state, the lapsing
      // confirmation's tick); only a DIFFERENT review — a new card, a resize, a screen change, any state change — is a new frame the person
      // must be given time to read, so only that restarts the dwell.
      if (acknowledgedReview !== expected) {
        acknowledgedReview = expected;
        acknowledgedAt = performance.now();
      }
      reviewPage = page;
      if (page === undefined) return;
      const updated = acknowledgeToolReview(review, page);
      if (updated !== review) {
        review = updated;
        flush();
      }
    },
    handleReviewInput: (input, key) => {
      observeQueuedTurn?.();
      // The input route includes keys the composer takes or drops and keys a card swallows.
      const now = performance.now();
      const repeatedChoice = observeQuestionChoice(input, key, now);
      if (consumeHeldQueueInput(input, key, now, true)) return 'handled';
      // Enter can still be down when Esc or an asynchronous settlement
      // closes the sheet. Keep its repeats off the composer without
      // delaying another Enter within the sheet (e.g. the next question).
      if (waitingOnPerson() || review !== undefined) {
        if (key.return) {
          sheetEnter.chosen(now);
          reportedSheetEnter = true;
        }
      } else if (
        key.return &&
        ((key.eventType === 'repeat' && reportedSheetEnter) ||
          (key.eventType === undefined && sheetEnter.holds(now)))
      ) {
        keyHistory.previousKeyAt = now;
        keyHistory.lastForeignKeyAt = now;
        return 'handled';
      } else {
        sheetEnter.typed();
        if (key.return && key.eventType === 'press') reportedSheetEnter = false;
      }
      const heldEnter = key.return === true && claimedEnter.holds(now);
      if (key.return !== true) claimedEnter.typed();
      const previousKeyAt = keyHistory.previousKeyAt;
      keyHistory.previousKeyAt = now;
      if (instructionConsent !== undefined) {
        const action = reduceInstructionKey(
          instructionConsent,
          instructionFrameContent,
          input,
          key,
        );
        if (action.kind === 'skip' || action.kind === 'interrupt') {
          if (action.kind === 'interrupt') queue = pauseQueue(queue);
          keyHistory.lastResolvedAt = now;
          closeInstructionCard()?.resolve('skip');
          return action.kind === 'interrupt' ? 'stop-answered' : 'handled';
        }
        if (action.kind === 'approve') {
          const refusal = approvalKeyRefusal(approvalGuard, {
            now,
            shownAt: instructionShownAt,
            previousKeyAt,
            lastForeignKeyAt: keyHistory.lastForeignKeyAt,
            lastResolvedAt: keyHistory.lastResolvedAt,
          });
          if (
            refusal === undefined &&
            instructionVisible?.() === true &&
            instructionFrameContent !== undefined &&
            instructionFrameContent.required.every(
              (id) => instructionConsent?.inspected.has(id) === true,
            )
          ) {
            keyHistory.lastResolvedAt = now;
            if (instructionConsent.request.modelReview) {
              const state = instructionConsent.models;
              if (!state?.confirming || !state.selected.length) return 'handled';
              instructionConsent.request.modelReview.decision(
                state.selected,
                state.scope,
                state.effort,
              );
            }
            closeInstructionCard()?.resolve('approve');
          } else if (
            approvalGuard.lockoutMs > 0 &&
            now - keyHistory.lastResolvedAt < approvalGuard.lockoutMs
          ) {
            keyHistory.lastResolvedAt = now;
            answerLock.sync();
          }
          return 'handled';
        }
        if (action.kind === 'navigate') {
          const model = action.next.models;
          const prepare = action.next.request.modelReview?.prepare;
          if (
            prepare &&
            model?.confirming &&
            !instructionConsent.models?.confirming &&
            model.scope !== 'discover'
          ) {
            // Verify exactly the checked rows before painting any approval
            // page. A late observation cannot unlock a replacement card.
            const pending = { ...model, verifying: true, confirming: false, failed: false };
            instructionConsent = { ...action.next, models: pending };
            resetInstructionFrame();
            flush();
            const complete = (ready: boolean) => {
              if (sealed || instructionConsent?.models !== pending) return;
              instructionConsent = {
                ...instructionConsent,
                models: { ...model, confirming: ready, failed: !ready },
                page: 0,
                inspected: new Set(),
              };
              resetInstructionFrame();
              flush();
            };
            void prepare(model.selected).then(complete, () => complete(false));
            return 'handled';
          }
          instructionConsent = action.next;
          resetInstructionFrame();
          flush();
        } else {
          keyHistory.lastForeignKeyAt = now;
          if (
            action.kind === 'copy' &&
            instructionVisible?.() === true &&
            instructionFrameContent?.review?.valid === true &&
            reviewClipboard !== undefined
          ) {
            const expected = instructionFrame;
            const masked = instructionFrameContent.review.maskedRows.join('\n');
            void attemptClipboardWrite(reviewClipboard, masked).then((outcome) => {
              if (
                sealed ||
                expected !== instructionFrame ||
                instructionConsent?.textReview === undefined
              )
                return;
              instructionConsent = {
                ...instructionConsent,
                textReview: {
                  ...instructionConsent.textReview,
                  message: maskedCopyNotice(outcome),
                },
              };
              resetInstructionFrame();
              flush();
            });
          }
        }
        return 'handled';
      }
      // An open question card owns the keyboard (ADR-0132 §3): the stop keys abort the turn, a choosing key is applied only
      // once the card's exact frame has been acknowledged visible, and every other key is consumed.
      if (question !== undefined) {
        const waiting = questionTypingPending(now);
        const heldChoice = repeatedChoice || heldEnter;
        const feedbackChanged = questionChoiceHeld !== heldChoice;
        questionChoiceHeld = heldChoice;
        const action = reduceQuestionKey(
          question,
          input,
          key,
          !heldChoice && !waiting && questionAcceptsKeys(),
          questionReviewPages?.(),
        );
        // Everything the question card takes — the characters of an own answer, the Enter that submits it, a choosing key, a
        // key typed before its frame settled — is a person at the keyboard, and the governed call the model made right after
        // the question opens its card a few milliseconds later: a key typed into the question is not an answer to THAT card
        // (PR #99 security sitting H3). Only the stop keys are exempt: they leave the turn, they do not type.
        if (action.kind !== 'stop') keyHistory.lastForeignKeyAt = now;
        const waitEnded = !waiting && questionTypingUntil !== Number.NEGATIVE_INFINITY;
        if (waiting && action.kind === 'none') {
          questionTypingUntil = now + approvalGuard.typeaheadMs;
        } else if (waitEnded) {
          questionTypingUntil = Number.NEGATIVE_INFINITY;
        }
        if (action.kind === 'none' && (feedbackChanged || waitEnded)) flush();
        switch (action.kind) {
          case 'stop': {
            reviewerState.personSpoke();
            const paused = pauseQueue(queue);
            if (queue !== paused) {
              queue = paused;
              flush();
            }
            return 'abort';
          }
          case 'state':
            // The next question is a new frame the person has not seen: it needs its own acknowledgement and settle time.
            if (
              action.state.index !== question.index ||
              action.state.skipFocused !== question.skipFocused ||
              action.state.reviewPage !== question.reviewPage
            )
              mintQuestionFrame();
            question = action.state;
            flush();
            break;
          case 'submit':
            // The key that answered the question is held, double-tapped or repeated onto the card that follows it: a
            // key-resolved question starts the same lockout a key-resolved card does.
            keyHistory.lastResolvedAt = now;
            settleQuestionWith(action.answer);
            break;
          case 'skip':
            keyHistory.lastResolvedAt = now;
            settleQuestionWith({ kind: 'skipped' });
            break;
          case 'none':
            break;
        }
        return 'handled';
      }
      // An open checkpoint card owns the keyboard (ADR-0136 §4). A stop is an answer to the engine's hook, never delayed and never
      // an abort; `Ctrl+Y` spends, so it clears the same guards an approval's affirmative key does; every other key is typing at a
      // card, which is a foreign key.
      if (checkpoint !== undefined) {
        const action = reduceCheckpointKey(input, key);
        if (action.kind === 'stop' || action.kind === 'interrupt') {
          queue = pauseQueue(queue);
          keyHistory.lastResolvedAt = now;
          settleCheckpointWith('stop');
          return action.kind === 'interrupt' ? 'stop-answered' : 'handled';
        }
        if (action.kind === 'continue') {
          const refusal = approvalKeyRefusal(approvalGuard, {
            now,
            shownAt: checkpointShownAt,
            previousKeyAt,
            lastForeignKeyAt: keyHistory.lastForeignKeyAt,
            lastResolvedAt: keyHistory.lastResolvedAt,
          });
          // It also has to be on screen right now: custody lost (Ctrl-Z, a closed output) makes the frame unseen again.
          if (refusal === undefined && checkpointVisible?.() === true) {
            keyHistory.lastResolvedAt = now;
            settleCheckpointWith('continue');
            return 'handled';
          }
          // A held key goes on being held: an affirmative key inside the lockout restarts it, as at an approval card.
          if (
            approvalGuard.lockoutMs > 0 &&
            now - keyHistory.lastResolvedAt < approvalGuard.lockoutMs
          )
            keyHistory.lastResolvedAt = now;
          return 'handled';
        }
        keyHistory.lastForeignKeyAt = now;
        return 'handled';
      }
      if (review === undefined) {
        // No card exists: the composer owns this key and drops it while a turn runs. That is a person typing the next
        // instruction — a foreign key, evidence that a `Ctrl+Y` or `Ctrl+G` in the next second and a half is not an answer (G1).
        keyHistory.lastForeignKeyAt = now;
        return undefined;
      }
      const calls: readonly DetailRow[] =
        review.kind === 'details' ? listCalls() : [...toolDisplays.values()];
      const cacheable = approval?.cacheable === true;
      const visible = reviewVisible?.() === true;
      const action = reduceToolReviewKey(
        review,
        input,
        key,
        visible,
        reviewPage,
        cacheable,
        calls.length,
      );
      // What the guard compares THIS key against is what happened before it.
      const priorForeignKeyAt = keyHistory.lastForeignKeyAt;
      // The session-wide grant's question — raised by a first `Ctrl+G` that passed every guard — is answered by ENTER and by no
      // other key (PR #99 security sitting H1: a second `a` was typing or a held key whatever the gap between them; the chord keeps that rule). It must
      // be on the same review, no older than the window and no younger than the minimum, and the card must still accept an
      // `Ctrl+G` and the Enter must clear the guard as an answer. Nothing else may have arrived since the `Ctrl+G`: any other key —
      // an early Enter and another `Ctrl+G` included — has already ended the question (below).
      const asked = alwaysAsk !== undefined && alwaysAsked(now) ? alwaysAsk : undefined;
      const mayConfirm =
        asked !== undefined &&
        isAlwaysConfirmKey(review, key, input) &&
        acknowledgedReview === review &&
        now - acknowledgedAt >= APPROVAL_CONFIRM_MIN_MS;
      const grant = mayConfirm
        ? reduceToolReviewKey(
            review,
            'g',
            { ctrl: true },
            visible,
            reviewPage,
            cacheable,
            calls.length,
          )
        : undefined;
      const confirmed =
        grant?.kind === 'approve' &&
        grant.scope === asked?.scope &&
        approvalKeyRefusal(approvalGuard, {
          now,
          shownAt: acknowledgedReview === review ? acknowledgedAt : undefined,
          previousKeyAt,
          lastForeignKeyAt: priorForeignKeyAt,
          lastResolvedAt: keyHistory.lastResolvedAt,
        }) === undefined;
      if (
        !confirmed &&
        action.kind !== 'abort' &&
        // Text typed into the reason box or the search query is typing whatever the key is — and so is the Enter that
        // submits it; a stray key the card has no use for is too (PR #99 security sitting H3).
        (isTypingIntoReview(review) ||
          // A key that only took a stale note down moved nothing: it is still a key the card has no use for, so typing.
          ((action.kind === 'none' || noteOnly(review, action)) &&
            !isAffirmativeReviewKey(review, input, key) &&
            // A key the card would act on once its frame is visible is the person using the card, not typing at it.
            (visible ||
              noteOnly(review, action) ||
              reduceToolReviewKey(review, input, key, true, reviewPage, cacheable, calls.length)
                .kind === 'none')))
      )
        keyHistory.lastForeignKeyAt = now;
      // A held key goes on being held: an affirmative key that arrives inside the lockout restarts it, so the key must be
      // RELEASED for the whole window before the next card can be answered (PR #99 security sitting H2: a slow auto-repeat
      // used to slip past the window that counted from the resolving key only). Not only a refused answer: a repeat that lands
      // on a frame not yet acknowledged is no answer either, and it must not let the window run out.
      const affirmative = isAffirmativeReviewKey(review, input, key);
      // Untagged CSI-u repeats can arrive as 'press'. Treat every refused
      // private review grant as the start of a hold, even before a frame is painted.
      const privateGrant = review.document?.wholeRequest === true && affirmative;
      const restartLock = (): void => {
        keyHistory.lastResolvedAt = now;
        answerLock.sync();
      };
      if (
        affirmative &&
        approvalGuard.lockoutMs > 0 &&
        ((privateGrant && action.kind !== 'approve') ||
          now - keyHistory.lastResolvedAt < approvalGuard.lockoutMs)
      )
        restartLock();
      // The question ends at the next key that is not its confirming Enter — typing, a held `Ctrl+G`, an early Enter, anything.
      // A repeated wider-grant chord cancels its own question. Require a
      // full release interval before a slow third press can open it again.
      if (
        approvalGuard.lockoutMs > 0 &&
        input === 'g' &&
        key.ctrl &&
        !key.meta &&
        (key.eventType === 'repeat' || (alwaysAsk !== undefined && affirmative))
      )
        restartLock();
      if (!confirmed && alwaysAsk !== undefined) {
        alwaysAsk = undefined;
        // An Enter outside its window is the likeliest silent failure (it follows the chord by a moment): say nothing was granted.
        if (key.return === true && review !== undefined && action.kind !== 'abort') {
          review = { ...review, message: CARD_ENTER_NOTE };
          reviewPage = undefined;
        }
        if (action.kind !== 'abort') flush();
      }
      if (confirmed) {
        keyHistory.lastResolvedAt = now;
        settleApproval?.({ outcome: 'approve', scope: asked.scope });
        flush();
        return 'handled';
      }
      // Tell the person why a key was not counted — once per card, and only for a refusal that needs words.
      const refuse = (refusal: ApprovalRefusal): void => {
        if (refusal === 'dwell' || refusalNoted || review === undefined) return;
        refusalNoted = true;
        const refusalMessage = () => {
          if (refusal === 'lockout') {
            if (privateGrant)
              return 'Release the keys and wait for (wait) to clear before approving.';
            return CARD_LOCKOUT_NOTE;
          }
          return CARD_TYPEAHEAD_NOTE;
        };
        review = {
          ...review,
          message: refusalMessage(),
        };
        reviewPage = undefined;
        flush();
      };
      switch (action.kind) {
        case 'state': {
          // A note a move has taken down may be needed again: the refusal is explained once per card, not once ever.
          if (review.message !== '' && action.state.message === '') refusalNoted = false;
          noteStepBack(review, action.state, now);
          review = transitionReviewState(review, action.state, calls);
          reviewPage = undefined;
          flush();
          break;
        }
        case 'abort':
          // An `Esc` mashed right after the one that stepped back from the full view: nothing is rejected and the turn goes on.
          if (mashedEscape(key, now)) return 'handled';
          queue = pauseQueue(queue);
          // Reject FIRST (ADR-0115 §2): the pending call is settled as a rejection by the person — recorded as rejected, which is
          // true, and never as "cancelled, state unknown" — BEFORE the surface signals the abort. The settle resolves the hook's
          // promise and drops the store's own abort listener, so the abort that follows cannot turn it into a cancellation; the
          // turn then stops at its next boundary without another model call. A bare `Esc` and a `Ctrl+C` take the same path.
          if (settleApproval !== undefined) {
            keyHistory.lastResolvedAt = now;
            settleApproval({ outcome: 'reject' });
            flush();
          }
          return 'abort';
        case 'deny':
          keyHistory.lastResolvedAt = now;
          settleApproval?.(
            denialAnswer(
              action.reason,
              review.facts !== undefined && review.document?.valid === false,
            ),
          );
          flush();
          break;
        case 'approve': {
          // A `Ctrl+G` that arrives while the question is open is the key that CANCELS it (above): it neither grants nor
          // asks again, so a held or repeated chord never keeps a confirmation alive for an Enter to land on.
          if (asked !== undefined && action.scope !== 'once') break;
          // A key that is not a deliberate answer changes nothing and is consumed (never composer text).
          const refusal = approvalKeyRefusal(approvalGuard, {
            now,
            shownAt: acknowledgedReview === review ? acknowledgedAt : undefined,
            previousKeyAt,
            lastForeignKeyAt: priorForeignKeyAt,
            lastResolvedAt: keyHistory.lastResolvedAt,
          });
          if (refusal !== undefined) {
            if (privateGrant && approvalGuard.lockoutMs > 0) restartLock();
            refuse(refusal);
            break;
          }
          if (action.scope !== 'once' && approvalGuard.confirmAlways) {
            // A grant that outlasts this call (the session-wide one) takes two presses: this one only
            // asks; ENTER, no other key between, grants.
            // The next frame discloses the scope. Only its own flush can
            // start the minimum reading time. Expiry still runs from Ctrl+G.
            review = { ...review, message: '' };
            reviewPage = undefined;
            refusalNoted = false;
            alwaysAsk = { review, at: now, scope: action.scope };
            flush();
            break;
          }
          keyHistory.lastResolvedAt = now;
          settleApproval?.({ outcome: 'approve', scope: action.scope });
          flush();
          break;
        }
        case 'close':
          review = undefined;
          acknowledgedReview = undefined;
          reviewPage = undefined;
          flush();
          break;
        case 'toggle-group': {
          const group = calls[review.selected]?.group;
          if (group) toggleToolGroup(group.id);
          break;
        }
        case 'select': {
          const stop = review.stop;
          if (
            review.kind === 'details' &&
            stop?.recovery &&
            calls[review.selected]?.stop === stop
          ) {
            const document = createReviewDocument({
              kind: 'operation',
              fields: stoppedTurnFields(stop, stop.recovery),
            });
            review = { ...initialToolReview('details', undefined, document), stop };
            flush();
            break;
          }
          const selected =
            review.callId === undefined ? undefined : toolDisplays.get(review.callId);
          if (selected !== undefined) {
            review = initialToolReview(
              'details',
              selected.callId,
              detailsDocument(selected, sources),
            );
            flush();
          }
          break;
        }
        case 'copy':
          copyReviewPage();
          break;
        case 'none':
          break;
      }
      return 'handled';
    },
    setMemoryPolicy: (memory) => {
      const rest = { ...state };
      delete rest.memoryPolicy;
      state = memory === undefined ? rest : { ...rest, memoryPolicy: Object.freeze({ ...memory }) };
      flush();
    },
    setChatTokenCap: (cap) => {
      const limit = cap === 0 ? undefined : cap;
      if (state.chatTokenCap === limit) return;
      const next = { ...state };
      delete next.chatTokenCap;
      state = limit === undefined ? next : { ...next, chatTokenCap: limit };
      flush();
    },
    setContextWindow: (window) => {
      const rest = { ...state };
      delete rest.contextWindowTokens;
      state = {
        ...rest,
        contextWindowResolved: true,
        ...(window === undefined ? {} : { contextWindowTokens: window }),
      };
      flush();
    },
    subscribe: (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    },
    getSnapshot: () => snapshot,
    bindTurnAdvice: (read) => {
      turnAdvice = read;
    },
    bindSessionTurnCap: (read) => {
      readReachedCap = read;
      const cap = read();
      if (cap === undefined) return;
      state = { ...state, sessionTurnCap: cap };
      flush();
    },
    stageTurnDetails: (receipt, mode, activity = false) => {
      if (!sealed) stage = { receipt, mode, activity };
    },
    stageUsage: ({ rows }, otherOwner = false) => {
      forwarded = otherOwner;
      // No independent repaint or attempt count here. The next accounting
      // event publishes this durable snapshot and its coverage together.
      recorded = seedMeter(rows);
    },
    apply: (event) => {
      observeQueuedTurn?.();
      const fresh =
        state.lastSequenceNumber === undefined || event.sequenceNumber > state.lastSequenceNumber;
      if (
        fresh &&
        (event.type === 'session:turn_completed' ||
          event.type === 'session:cancelled' ||
          event.type === 'session:turn_started')
      ) {
        state = launches.finish(state);
        refusalReasons.clear();
      }
      const projected = fresh
        ? turnUsage.project(event, !forwarded && state.status === 'running' && !state.compacting)
        : event;
      const next = reduceSessionEvent(
        state,
        event.type === 'session:turn_completed'
          ? {
              ...projected,
              ...(stage ? { stage } : {}),
              advice: fresh && event.error ? turnAdvice?.() : undefined,
            }
          : projected,
      );
      if (fresh && (event.type === 'session:turn_completed' || event.type === 'session:cancelled'))
        stage = undefined;
      if (event.type === 'cost:usage_pending') forwarded = false;
      if (fresh) {
        if (event.type === 'session:turn_started') {
          turnStopRequested = false;
          managedCommandNeedsAttention = false;
          queue = startQueueWork(queue);
        }
        if (event.type === 'agent:tool_result' && event.managedCommandAttention !== undefined) {
          managedCommandNeedsAttention = true;
          queue = pauseQueue(queue);
        }
        if (event.type === 'session:turn_completed') {
          turnStopRequested = false;
          queue = settleQueueTurn(
            queue,
            !managedCommandNeedsAttention &&
              event.deliveryUncertain !== true &&
              event.stopReason === 'stop' &&
              event.error === undefined &&
              event.interruption === undefined,
            !managedCommandNeedsAttention &&
              event.deliveryUncertain !== true &&
              state.status === 'running' &&
              event.stopReason === 'aborted' &&
              event.error === undefined &&
              (event.interruption === undefined || event.interruption.reason === 'aborted'),
          );
        }
        if (
          event.type === 'session:compaction_failed' ||
          event.type === 'session:compaction_budget_refused'
        )
          queue = pauseQueue(queue);
        if (event.type === 'session:cancelled') queue = EMPTY_QUEUE;
        if (event.type === 'agent:token')
          markdown.append(screen.append(terminal.append(event.token)));
        else if (
          event.type === 'agent:tool_call' ||
          event.type === 'session:turn_started' ||
          event.type === 'session:turn_completed' ||
          event.type === 'session:cancelled'
        ) {
          markdown.reset();
          terminal.reset();
          screen.reset();
        }
      }
      if (fresh) {
        const meterUpdate = () => {
          if (recorded && event.cumulativeCostMicrocents !== undefined) return { meter: recorded };
          if (event.type === 'cost:updated')
            return { meter: addReceipt(state.meter ?? seedMeter([]), event) };
          return {};
        };
        state = {
          ...next,
          ...meterUpdate(),
          ...('usageCoverage' in event && event.usageCoverage !== undefined
            ? { usageCoverage: event.usageCoverage }
            : {}),
          ...(event.cumulativeCostMicrocents === undefined
            ? {}
            : { cumulativeCostMicrocents: event.cumulativeCostMicrocents }),
          unpricedCalls:
            event.cumulativeUnpricedCalls ??
            (state.unpricedCalls ?? 0) +
              (event.type === 'cost:updated' && event.priced === false ? 1 : 0),
        };
      } else state = next;
      if (
        fresh &&
        event.type === 'session:compaction_failed' &&
        event.deliveryUncertain === true &&
        (event.reason === 'auto-threshold' || event.reason === 'manual')
      )
        state = appendNotice(
          state,
          'The summary request may have run. Check provider usage before sending again.',
        );
      if (fresh && event.type === 'session:turn_completed') {
        if (event.deliveryUncertain === true) {
          // The finalized turn already owns recovery advice for an uncertain provider response.
          if (queue.items.length > 0)
            state = appendNotice(
              state,
              (hasUnconfirmedProviderOutcome(event.error?.code, event.error?.message)
                ? ''
                : 'The request may have run. ') +
                'Waiting messages are paused. Check usage and the selected model before sending.',
            );
          else if (!hasUnconfirmedProviderOutcome(event.error?.code, event.error?.message))
            state = appendNotice(
              state,
              'The request may have run. Check provider usage before sending it again.',
            );
        }
        const cap = readReachedCap?.();
        if (cap !== undefined) state = { ...state, sessionTurnCap: cap };
      }
      if (HIGH_FREQUENCY_EVENTS.has(event.type)) {
        dirty = true; // coalesced to the next frame — no flood, no drop
      } else {
        flush(); // session lifecycle transitions repaint immediately
      }
    },
    appendUser: (text) => {
      state = appendUserMessage(state, text);
      flush();
    },
    observeQueuedTurn: (observe) => {
      observeQueuedTurn = observe;
      return () => {
        if (observeQueuedTurn === observe) observeQueuedTurn = undefined;
      };
    },
    clearBusyHint: () => {
      if (sealed) return;
      const warnings = afterBusy(state);
      if (warnings === state.warnings) return;
      state = { ...state, warnings };
      flush();
    },
    note: (message, lifetime) => {
      // sanitized — a config-derived note can't inject ANSI — and through the screen's filter, as every drawn row of text that is not the host's own
      state = appendWarning(state, screenText(sanitizeInline(message)), lifetime);
      flush();
    },
    notice: (text, hostLead, summary) => {
      // Strip control sequences (keep intended newlines) — command output can't inject ANSI/OSC into the view.
      const noticeHeading = () => {
        if (summary === undefined || (typeof summary === 'object' && !('summary' in summary)))
          return summary;
        if (typeof summary === 'string') return sanitizeInline(summary);
        return {
          summary: sanitizeInline(summary.summary),
          compact: sanitizeInline(summary.compact),
        };
      };
      state = appendNotice(state, stripTerminalControls(text), hostLead, noticeHeading());
      flush();
    },
    tick: (animate = true) => {
      // Cosmetic motion never owns delivery, release or a time-limited choice.
      observeQueuedTurn?.();
      if (animate) tickCount += 1;
      const expired = confirmationShown() && !alwaysAsked(performance.now());
      if (dirty || expired || (animate && state.status === 'running' && !waitingOnPerson())) {
        flush();
      }
    },
    flush,
    summaryText: () => formatSessionFooter(state),
    bindWorkerCommand: (open) => {
      workerRequest = open;
    },
    workerCommand: (raw) => {
      if (!workerRequest || !canOpenCommand()) return false;
      workerRequest(raw);
      return true;
    },
    bindRenameChat: (open) => {
      rename = open;
    },
    renameChat,
    bindTitleInput: (interrupt) => {
      titleInput = interrupt;
    },
    noteTitleInput: () => titleInput?.(),
    bindTitleIdle: (read) => {
      titleIdle = read;
      return () => {
        if (titleIdle === read) titleIdle = undefined;
      };
    },
    titleInputIdle: () => titleIdle?.() === true,
    setChatTitle: (value, clipped = false) => {
      if (chatTitle?.value === value && chatTitle.clipped === clipped) return;
      chatTitle = { value, clipped };
      flush();
    },
    setMode: (next) => {
      mode = next;
      flush();
    },
    setReasoningEffort: (next, tiers) => {
      effortTiers = tiers;
      reasoningEffort = next;
      flush();
    },
    toggleReasoning: () => {
      reasoningVisible = !reasoningVisible;
      flush();
    },
    setAgentsPanel: (open, selected, count) => {
      const next =
        count <= 0
          ? { open: false, selected: 0 }
          : { open, selected: Math.max(0, Math.min(Math.trunc(selected), count - 1)) };
      if (next.open === agentsPanel.open && next.selected === agentsPanel.selected) return;
      agentsPanel = next;
      flush();
    },
    clearCompacting: () => {
      if (!state.compacting) return; // idempotent — only repaint if the moment was actually latched
      state = { ...state, compacting: false };
      flush();
    },
    approvalConfirmationUntil: () =>
      alwaysAsk !== undefined && alwaysAsked(performance.now())
        ? alwaysAsk.at + APPROVAL_CONFIRM_MAX_MS
        : undefined,
    setAttentionBell: (enabled) => {
      attentionBell = enabled;
    },
    attentionBellEnabled: () => attentionBell,
    requestApproval: (request, cacheable, signal, live, facts, presentation) =>
      new Promise<ApprovalAnswer>((resolve, reject) => {
        // One overlay at a time, in BOTH directions: an approval under an open question card would be unreachable, because the
        // card consumes every key. (Tool calls dispatch sequentially, so this is unreachable today; the guard keeps it so.)
        if (
          sealed ||
          settleApproval !== undefined ||
          pendingQuestion !== undefined ||
          pendingInstruction !== undefined ||
          pendingCheckpoint !== undefined
        ) {
          reject(abortError());
          return;
        }
        // Honor an already-aborted turn: reject with an AbortError so the dispatch routes to cancel, not deny.
        if (signal?.aborted === true) {
          reject(abortError());
          return;
        }
        // A command card is built from the command's own preview. Without one, or with one that holds nothing (no target, no row, no
        // diff), there is nothing to show, and a card that shows nothing must not offer an answer: the person would approve an argv
        // they cannot see (the built-in `run_command` always publishes rows; a hand-built tool might not). Refused in fixed words.
        if (
          (request.toolId === 'http_request' || request.toolId === 'web_search') &&
          live?.privateReview === undefined
        ) {
          resolve({
            outcome: 'reject',
            denialClass: 'mode',
            reason: 'The full network request is unavailable for review.',
          });
          return;
        }
        const workflow =
          request.toolId === 'author_workflow' && live?.preview.kind !== 'saved-result';
        if (workflow && !live?.privateReview) {
          resolve({
            outcome: 'reject',
            denialClass: 'mode',
            reason: 'The workflow is unavailable for review.',
          });
          return;
        }
        const reviewDocument = () => {
          if (live?.privateReview === undefined) return undefined;
          if (workflow) return workflowReviewDocument(live.privateReview);
          return networkReviewDocument(live.privateReview);
        };
        const disclosure = reviewDocument();
        if (
          disclosure !== undefined &&
          (!disclosure.valid || disclosure.masks.length !== 0 || !disclosure.preview.target)
        ) {
          resolve({
            outcome: 'reject',
            denialClass: 'mode',
            reason: workflow
              ? 'The workflow cannot be reviewed safely.'
              : 'The network request cannot be reviewed safely.',
          });
          return;
        }
        if (facts !== undefined && previewHoldsNothing(live?.preview)) {
          resolve({ outcome: 'reject', denialClass: 'mode', reason: EMPTY_COMMAND_REASON });
          return;
        }
        const clear = (): void => {
          approval = undefined;
          markApprovalShown = undefined;
          review = undefined;
          acknowledgedReview = undefined;
          reviewPage = undefined;
          alwaysAsk = undefined;
          settleApproval = undefined;
          cancelPendingApproval = undefined;
          // The settle after a step back belongs to the card that stepped back: the next card's first `Esc` is a decision (S-4).
          steppedBackAt = Number.NEGATIVE_INFINITY;
          state = approvalClosed(state, Date.now()); // the person's wait is not the turn's work
          signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = (): void => {
          // Invalidation can be followed immediately by another review. Legacy
          // terminals do not distinguish a held key from a second press.
          if (disclosure !== undefined) keyHistory.lastResolvedAt = performance.now();
          // An abort while the prompt is pending is a CANCEL, not a denial — reject with an AbortError; the
          // registry's confirmDispatch re-throws an abort (cancel precedence: ctx.signal.aborted OR an
          // `AbortError`-named cause) rather than denying.
          clear();
          reject(abortError());
          flush();
        };
        settleApproval = (answer) => {
          clear();
          resolve(answer);
        };
        cancelPendingApproval = onAbort;
        const installApproval = () => {
          approval = {
            request,
            cacheable: disclosure === undefined && cacheable,
            ...(live === undefined ? {} : { live: { callId: live.callId, preview: live.preview } }),
            ...(facts === undefined ? {} : { facts }),
            ...(presentation === undefined ? {} : { why: presentation.why }),
          };
        };
        installApproval();
        alwaysAsk = undefined;
        // A first repeat can arrive after the ordinary typing window.
        if (disclosure && keyHistory.lastAllowChordAt !== undefined)
          keyHistory.lastResolvedAt = Math.max(
            keyHistory.lastResolvedAt,
            keyHistory.lastAllowChordAt,
          );
        refusalNoted = false; // a card of its own gets its own note
        state = approvalOpened(state, Date.now());
        const fallback = {
          kind: 'operation',
          fields: [],
        } satisfies ToolPreview;
        review = initialToolReview(
          'approval',
          live?.callId,
          disclosure ??
            createReviewDocument(live?.preview ?? fallback, {
              requireAllMasks: facts !== undefined,
            }),
          facts,
        );
        signal?.addEventListener('abort', onAbort);
        markApprovalShown = presentation?.onShown;
        flush(); // render the approval card
      }),
    answerApproval: (answer) => {
      // A no-op if nothing is pending (a stray keypress); else settle the in-flight promise + repaint.
      if (settleApproval === undefined) return;
      settleApproval(answer);
      flush();
    },
    requestQuestion: (request, signal) =>
      new Promise<AskUserAnswer>((resolve, reject) => {
        // One overlay at a time, and never on a sealed store or an already-stopped turn: those are CANCELS.
        if (
          sealed ||
          settleApproval !== undefined ||
          pendingQuestion !== undefined ||
          pendingInstruction !== undefined ||
          pendingCheckpoint !== undefined
        ) {
          reject(abortError());
          return;
        }
        if (signal?.aborted === true) {
          reject(abortError());
          return;
        }
        // Defence in depth: the engine hands over only a validated request, so this is unreachable through the session. A
        // request that is not plain text would be drawn in the product's own chrome, so it is refused as a host fault.
        const fault = unshowableRequest(request);
        if (fault !== undefined) {
          reject(new Error(fault));
          return;
        }
        const onAbort = (): void => {
          if (pendingQuestion === undefined) return;
          question = undefined;
          questionFrame = undefined;
          pendingQuestion = undefined;
          state = approvalClosed(state, Date.now());
          reject(abortError());
          flush();
        };
        signal?.addEventListener('abort', onAbort);
        pendingQuestion = {
          current: () => questionCurrent(signal),
          resolve: (answer) => {
            signal?.removeEventListener('abort', onAbort);
            // The person answered or skipped a question: whatever they typed before it may no longer be what they want (ADR-0158 section 3).
            reviewerState.personSpoke();
            resolve(answer);
          },
          reject: (reason) => {
            signal?.removeEventListener('abort', onAbort);
            reject(reason);
          },
        };
        dismissDetails();
        questionChoiceHeld = false;
        question = initialQuestionCard(request);
        questionTypingUntil = keyHistory.lastForeignKeyAt + approvalGuard.typeaheadMs;
        mintQuestionFrame();
        state = approvalOpened(state, Date.now());
        flush();
      }),
    noteForeignInput: (input, key) => {
      titleInput?.();
      const now = performance.now();
      observeAllowChord(now, input, key);
      if (!waitingOnPerson() && review === undefined && !key?.return) sheetEnter.typed();
      claimedQueueEscape.typed();
      claimedQueueLetters.clear();
      claimedQueueInput.typed();
      keyHistory.previousKeyAt = now;
      keyHistory.lastForeignKeyAt = now;
      if (alwaysAsk !== undefined) {
        alwaysAsk = undefined;
        flush();
      }
      if (question !== undefined && questionTypingPending(now)) {
        questionTypingUntil = now + approvalGuard.typeaheadMs;
      }
    },
    noteClaimedEnter: () => claimedEnter.chosen(performance.now()),
    pasteIntoQuestion: (text, ineligible) => {
      claimedEnter.typed();
      if (question === undefined) return false;
      const next = pasteIntoQuestion(
        question,
        text,
        !questionTypingPending(performance.now()) && questionAcceptsKeys(),
        ineligible,
      );
      if (next !== question) {
        lastChoice = undefined;
        questionChoiceHeld = false;
        question = next;
        flush();
      }
      return true;
    },
    bindQuestionVisibility: (visible, pages) => {
      questionVisible = visible;
      questionReviewPages = pages;
    },
    requestCheckpoint: (info, signal) =>
      new Promise<ToolRoundLimitDecision>((resolve, reject) => {
        // One overlay at a time, and never on a sealed store or an already-stopped turn: those are CANCELS.
        if (
          sealed ||
          settleApproval !== undefined ||
          pendingQuestion !== undefined ||
          pendingInstruction !== undefined ||
          pendingCheckpoint !== undefined
        ) {
          reject(abortError());
          return;
        }
        if (signal?.aborted === true) {
          reject(abortError());
          return;
        }
        const onAbort = (): void => {
          if (pendingCheckpoint === undefined) return;
          clearCheckpoint();
          reject(abortError());
          flush();
        };
        signal?.addEventListener('abort', onAbort);
        pendingCheckpoint = {
          resolve: (answer) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(answer);
          },
          reject: (reason) => {
            signal?.removeEventListener('abort', onAbort);
            reject(reason);
          },
        };
        const opened = Date.now();
        // The turn's working time so far, the person's own waits excluded (as the busy line counts it).
        const elapsedMs =
          state.turnStartedAtMs === undefined
            ? 0
            : Math.max(0, opened - state.turnStartedAtMs - state.approvalWaitMs);
        dismissDetails();
        checkpoint = { rounds: info.rounds, interval: info.interval, elapsedMs };
        checkpointFrame = {};
        checkpointShownAt = undefined;
        state = approvalOpened(state, opened);
        flush();
      }),
    bindCheckpointVisibility: (visible) => {
      checkpointVisible = visible;
    },
    acknowledgeCheckpointFrame: (frame) => {
      if (checkpoint === undefined || frame !== checkpointFrame || checkpointShownAt !== undefined)
        return;
      checkpointShownAt = performance.now();
    },
    requestInstructionConsent: (request, signal) =>
      new Promise<'approve' | 'skip'>((resolve, reject) => {
        if (sealed || signal.aborted || waitingOnPerson()) {
          reject(abortError());
          return;
        }
        const abort = (): void => {
          closeInstructionCard()?.reject(abortError());
        };
        signal.addEventListener('abort', abort, { once: true });
        pendingInstruction = {
          resolve: (answer) => {
            signal.removeEventListener('abort', abort);
            // A person's answer at a card is their last word, an approval or a skip alike.
            reviewerState.personSpoke();
            resolve(answer);
          },
          reject: (cause) => {
            signal.removeEventListener('abort', abort);
            reject(cause);
          },
        };
        dismissDetails();
        instructionConsent = openInstructionCard(request);
        resetInstructionFrame();
        state = { ...approvalOpened(state, Date.now()), instructionsPending: true };
        flush();
      }),
    bindInstructionVisibility: (visible) => {
      instructionVisible = visible;
    },
    acknowledgeInstructionFrame: (frame, content) => {
      if (frame !== instructionFrame || instructionConsent === undefined) return;
      instructionShownAt ??= performance.now();
      instructionFrameContent = content;
      if (content.disclosed !== undefined && !instructionConsent.inspected.has(content.disclosed)) {
        instructionConsent = {
          ...instructionConsent,
          inspected: new Set([...instructionConsent.inspected, content.disclosed]),
        };
        flush();
      }
    },
    acknowledgeQuestionFrame: (frame) => {
      if (question === undefined || frame !== questionFrame || questionShownAt !== undefined)
        return;
      questionShownAt = performance.now();
    },
  };
}

/** Why a request cannot be shown faithfully, or `undefined` when every model-authored string is plain text within its bound. */
function unshowableRequest(request: AskUserRequest): string | undefined {
  if (request.questions.length < 1 || request.questions.length > ASK_USER_BOUNDS.questionsPerCall)
    return 'the question request is empty or too long';
  for (const question of request.questions) {
    const strings: readonly (readonly [string, number])[] = [
      [question.header, ASK_USER_BOUNDS.headerBytes],
      [question.question, ASK_USER_BOUNDS.questionBytes],
      ...question.options.flatMap((option): readonly (readonly [string, number])[] => [
        [option.label, ASK_USER_BOUNDS.labelBytes],
        [option.description, ASK_USER_BOUNDS.descriptionBytes],
      ]),
    ];
    if (question.options.length < 2 || question.options.length > ASK_USER_BOUNDS.optionsPerQuestion)
      return 'a question has the wrong number of options';
    for (const [text, bound] of strings)
      if (plainTextRefusal(text, bound) !== undefined)
        return 'the question is not plain text within its bounds';
  }
  return undefined;
}

/** An `AbortError`-named error so a pending-approval rejection is classified as a CANCEL by the registry's
 *  `isAbort` (which also accepts `cause.name === 'AbortError'`), never as a denial. */
function abortError(): Error {
  const err = new Error('the approval was aborted');
  err.name = 'AbortError';
  return err;
}

/** Whether a `state` action changes nothing but the note: every other field of the review is the very same value. */
function noteOnly(before: ToolReviewState, action: ReviewKeyAction): boolean {
  if (action.kind !== 'state' || action.state.message === before.message) return false;
  const was = fieldsOf(before);
  const now = fieldsOf(action.state);
  if (was.size !== now.size) return false;
  for (const [name, value] of was) {
    if (name !== 'message' && now.get(name) !== value) return false;
  }
  return true;
}

/** The own fields of a review state by name, typed `unknown` at this one boundary (no cast: `Object.entries` hands back `any`). */
function fieldsOf(state: ToolReviewState): ReadonlyMap<string, unknown> {
  const fields = new Map<string, unknown>();
  for (const [name, value] of Object.entries(state)) fields.set(name, value);
  return fields;
}

/** The answer a denial settles the approval with: the person's reason, else the fixed words for a command too large to show, else none. */
function denialAnswer(reason: string | undefined, unshowableCommand: boolean): ApprovalAnswer {
  if (reason !== undefined) return { outcome: 'reject', reason };
  // A command too large for the card is told so, in fixed words (never the command), so it does not retry the same line.
  if (unshowableCommand)
    return { outcome: 'reject', denialClass: 'mode', reason: UNSHOWABLE_COMMAND_REASON };
  return { outcome: 'reject' };
}

/**
 * What a tool row shows as its target: the preview's, except a command's, which is its program, the one word of its first argument when that is
 * an entry of the closed verb table (`git commit`), and how many arguments it had (the arguments themselves may hold a credential, and the row
 * stays in the transcript; `/details` and the card show them).
 */
function rowTarget(event: Extract<ToolLiveEvent, { phase: 'preview' }>): string | undefined {
  const command = event.toolId === 'run_command';
  const raw = (command ? event.preview.fields[0]?.value : undefined) ?? event.preview.target;
  if (raw === undefined) return undefined;
  const program = maskedReviewTarget(
    raw,
    command ? event.preview.fields.map((field) => field.value) : undefined,
  );
  const count = event.preview.fields.length - 1;
  if (!command || count <= 0) return program;
  const noun = count === 1 ? 'argument' : 'arguments';
  // The one word the row may add is a table entry, never the model's text (`command-row-verbs.ts`): `git commit (3 arguments)`.
  const verb = rowVerb(program, event.preview.fields[1]?.value);
  return `${verb === undefined ? program : `${program} ${verb}`} (${String(count)} ${noun})`;
}

function boundedDisplayText(source: string, limit: number): string {
  const text = sanitizeUntrustedInline(source);
  if (text.length <= limit) return text;
  const unit = text.charCodeAt(limit - 1);
  const end = unit >= 0xd800 && unit <= 0xdbff ? limit - 1 : limit;
  return `${text.slice(0, end)} … (${reviewBytes(text.slice(end))} display bytes omitted)`;
}

/**
 * @param withDocument whether a preview event is projected into a review document now. Projecting scans every
 *   field for secrets (260 ms per MiB of diff), so it is skipped for a call nothing will ask the person about; the
 *   display keeps its target and stats, and its details say the preview was not retained.
 */
function updateToolDisplay(
  previous: ToolDisplay | undefined,
  event: ToolLiveEvent,
  withDocument: boolean,
  observation: ReturnType<LiveSources['display']>,
): ToolDisplay {
  let next: ToolDisplay = previous ?? {
    callId: event.callId,
    toolId: event.toolId,
    outcome: 'running',
  };
  if (event.phase === 'preview') {
    // A command's arguments are masked as the engine's event preview masks them (ADR-0118 §1): what the card hides, its details hide.
    const document = withDocument
      ? createReviewDocument(event.preview, { command: event.toolId === 'run_command' })
      : undefined;
    const target = rowTarget(event);
    if (event.preview.kind === 'saved-result' || document === undefined) {
      const delivery = { ...next };
      delete delivery.document;
      if (event.preview.kind === 'saved-result') delete delivery.stats;
      next = delivery;
    }
    return {
      ...next,
      // A command's row names the PROGRAM only, as it always did: its arguments can carry a credential, and the card (which gates
      // secret-shaped spans behind a reveal) is where they are shown. The details view reads them from the retained document.
      ...(target === undefined ? {} : { target: boundedDisplayText(target, 512) }),
      ...(event.preview.diff === undefined ? {} : { stats: event.preview.diff.stats }),
      ...(document === undefined ? {} : { document }),
    };
  }
  if (event.phase === 'completed') {
    const completionSummary = () => {
      const command = event.commandExecution;
      if (!command) {
        if (
          event.summary === undefined ||
          (event.outcome === 'success' && observation?.guidedSearch === 'Server text')
        )
          return {};
        return { summary: boundedDisplayText(event.summary, 2048) };
      }
      if (command.route === 'blocked') {
        if (command.privateInstallFailed) return { summary: PRIVATE_INSTALL_FAILURE };
        return {
          summary: command.inspection
            ? 'Not started. Check the program installation and working directory.'
            : 'Not started. Review Command isolation in /settings safeguards.',
        };
      }
      let location = 'Local · files and network may be accessible.';
      if (command.route === 'isolated')
        location = command.offline ? offlineSummary(command.offline) : 'Isolated · network off.';
      const extra =
        event.summary && (event.outcome === 'success' || event.outcome === 'failure')
          ? '\n' + boundedDisplayText(event.summary, 1900)
          : '';
      return { summary: location + ' Exit ' + String(command.exitCode) + '.' + extra };
    };
    return {
      ...next,
      outcome: commandOutcome(event),
      ...(event.networkNotSent ? { networkNotSent: true as const } : {}),
      ...(event.searchSkipped ? { searchSkipped: true as const } : {}),
      ...(observation?.hadSources ? { hadSources: true as const } : {}),
      ...(observation?.expiredSummary ? { expiredSummary: observation.expiredSummary } : {}),
      ...(observation?.target ? { target: observation.target } : {}),
      // The typed search observation already supplies a readable Outcome in /details.
      // Do not repeat the network journal's technical label above it.
      ...completionSummary(),
      ...(event.undoUncovered === undefined ? {} : { undoUncovered: event.undoUncovered }),
    };
  }
  return next;
}
function offlineSummary(receipt: {
  review: number;
  omitted: boolean;
  setupMs: number;
  workMs: number;
  cleanupMs: number;
}) {
  return (
    'Isolated Linux · private loopback only · temporary files removed. Setup ' +
    String(receipt.setupMs) +
    ' ms · execution ' +
    String(receipt.workMs) +
    ' ms · cleanup ' +
    String(receipt.cleanupMs) +
    ' ms.' +
    (receipt.review
      ? ' Review ' + String(receipt.review) + ' files in /settings safeguards.'
      : '') +
    (receipt.omitted ? ' Some outputs were skipped.' : '')
  );
}
function detailsDocument(selected: ToolDisplay, sources?: LiveSources) {
  const retained = sources?.details(selected.callId) ?? [];
  const missingSources = () => {
    if (selected.networkNotSent) return 'Request not sent.';
    if (selected.hadSources)
      return (
        (selected.expiredSummary ? selected.expiredSummary + ' ' : '') +
        'Source details expired or unavailable. No request repeated.'
      );
    if (
      selected.outcome !== 'running' &&
      (selected.toolId === 'web_search' || selected.toolId === 'http_request')
    ) {
      if (selected.outcome === 'denied') return 'Request denied. No sources retained.';
      return 'No live sources retained. No request repeated.';
    }
    return undefined;
  };
  const unavailable = missingSources();
  const evidence = retained.length
    ? retained
    : unavailable
      ? [{ name: 'Sources', value: unavailable }]
      : [];
  const preview = selected.document?.valid === true ? selected.document.preview : undefined;
  // Nothing to add to what the call already retained: it is the same document, not a second projection of it.
  // (An invalid one retains no preview, and its details are rebuilt from the empty one it carries.)
  if (!evidence.length && selected.document?.valid === true && selected.summary === undefined)
    return selected.document;
  const combined = createReviewDocument(
    {
      ...(preview ?? { kind: 'operation', fields: [] }),
      fields: [
        ...(selected.summary === undefined
          ? []
          : [{ name: 'Result summary', value: selected.summary }]),
        ...evidence,
        ...(preview?.fields ?? []),
        ...(preview === undefined
          ? [{ name: 'Preview unavailable', value: 'Not retained for this call.' }]
          : []),
      ],
    },
    { command: selected.toolId === 'run_command', evidence: retained },
  );
  if (!combined.valid && evidence.length)
    return createReviewDocument({
      kind: 'operation',
      fields: [
        {
          name: 'Sources',
          value: retained.length
            ? 'Live details unavailable. No request repeated.'
            : (unavailable ?? 'No live sources retained.'),
        },
      ],
    });
  return !combined.valid && selected.document?.valid === true ? selected.document : combined;
}
