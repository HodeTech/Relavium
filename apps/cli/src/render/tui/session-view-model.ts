import { replyProgress } from './chat-recovery.js';
import { replyNotice } from '../../chat/reply-state.js';
import { dropOrphanPrefix } from './screen-text.js';
import { QUEUE_NOTICE } from './type-ahead-queue.js';
import { SessionToolNameSchema } from '@relavium/shared';
import type { TurnReceipt } from '../../chat/persister.js';
import type { ChatMode } from '../../chat/chat-mode.js';
import type { TurnComponents, TurnEvent } from './turn-usage.js';
import type { Meter } from '../usage-summary.js';
import type { RunWorkflowResult, SessionStreamHandleEvent, ToolLiveEvent } from '@relavium/core';
import { contextWindowForModel } from '@relavium/llm';
import {
  isUsageCoverageComplete,
  type Memory,
  type SessionStopReason,
  type UsageCoverage,
} from '@relavium/shared';
import { formatManagedCommandAttention } from './managed-command-attention.js';

/**
 * The pure, framework-free view model for the `relavium chat` ink REPL (workstream **2.M**) — the session
 * counterpart of {@link reduceRunEvent} (2.E). It reduces the disjoint `session:*` stream (plus the reused
 * in-turn `agent:*` / `cost:updated` bodies) into an immutable {@link SessionViewState} the ink `ChatApp`
 * merely projects, so all the logic (the transcript, the in-flight token/tool buffers, per-turn summaries,
 * cost accumulation, `sequenceNumber` gap detection) is unit-tested here with no TTY and no React.
 *
 * The user's typed text is NOT carried by any event, so the REPL feeds it in via {@link appendUserMessage}
 * (the synthetic `user` transcript entry), exactly as it feeds it to the persister via `beginUserTurn`; the
 * assistant side is reduced from the stream. The LIVE render region is BOUNDED (the token buffer + the
 * in-flight tool-call list) so a high-token-rate turn stays cheap; the completed `transcript`, by contrast, is
 * append-only and UNBOUNDED because ink `<Static>` requires it (see {@link appendTranscript}). Events are
 * never dropped.
 */

/** The REPL-level session status shown in the prompt/footer. */
export type SessionViewStatus = 'idle' | 'running' | 'ended';

/** A tool call annotated in the in-flight turn — `resolved` once its `agent:tool_result` is observed. */
export interface ToolCallView {
  /** A stable per-call render key (derived from the originating event's `sequenceNumber`); two calls to the
   *  same tool in one turn stay distinct, so the view never keys list items by their array index. */
  readonly id: string;
  readonly toolId: string;
  readonly resolved: boolean;
  readonly commandExecution?: Extract<ToolLiveEvent, { phase: 'completed' }>['commandExecution'];
  readonly writeOutcome?: Extract<ToolLiveEvent, { phase: 'completed' }>['writeOutcome'];
  readonly launch?: 'accepted' | 'refused';
  /** Actual result outcome; absent only on older view seeds without that fact. */
  readonly success?: boolean;
  readonly outcome?: 'success' | 'failure' | 'denied' | 'unknown';
  /** In-memory outcome facts outlive the 64 detailed previews. No addresses, source IDs or result text. */
  readonly undoUncovered?: import('./tool-display.js').ToolDisplay['undoUncovered'];
  readonly reviewed?: true;
  readonly workflowStatus?: RunWorkflowResult['status'];
  readonly workflowCause?: Extract<ToolLiveEvent, { phase: 'completed' }>['workflowCause'];
  readonly webLimit?: 'search' | 'page';
  readonly searchSkipped?: true;
  readonly pageExcerpt?: true;
  readonly networkNotSent?: true;
  readonly guidedSearch?: import('../../web/live-sources.js').GuidedSearchStatus;
  readonly keyedSearch?: import('../../web/live-sources.js').KeyedSearchStatus;
}

/**
 * A turn's recorded input classes, summed from its `cost:updated` events: the net input, the tokens read from the
 * provider's cache and the tokens written to it. The footer shows the cache share of their sum (`formatCacheShare`), the
 * rule `/cost` applies to a whole session ("% of recorded input from cache"). The turn summary's own `tokensUsed.input`
 * is net of cache, so it cannot show this by itself.
 */
export interface TurnCacheUsage {
  readonly input: number;
  readonly read: number;
  readonly written: number;
}

const NO_TURN_CACHE_USAGE: TurnCacheUsage = Object.freeze({ input: 0, read: 0, written: 0 });

export interface TurnStage {
  readonly activity: boolean;
  readonly receipt: Readonly<TurnReceipt>;
  readonly mode: ChatMode;
}

export interface StopDetails {
  readonly activity: boolean;
  readonly mode: ChatMode;
  readonly earlier: boolean | undefined;
  readonly history: () => 'saved' | 'not-kept' | 'unconfirmed' | 'unavailable';
  readonly retained: boolean;
  readonly records: number;
  readonly calls: string;
}

// The Home can observe the terminal before the synchronous transaction.
// Sample only on explicit inspection. This closure holds a private receipt
// and the expected stamp, never the event, request, or session owner.
function historyReader(
  receipt: Readonly<TurnReceipt>,
  sessionId: string,
  sequenceNumber: number,
  retained: boolean,
): StopDetails['history'] {
  return () => {
    if (receipt.earlier === undefined) return 'unavailable';
    if (
      receipt.sessionId !== sessionId ||
      receipt.sequenceNumber !== sequenceNumber ||
      receipt.saved !== retained
    )
      return 'unconfirmed';
    return retained ? 'saved' : 'not-kept';
  };
}

function stoppedTurn(
  event: TurnCompletedEvent,
  stage: TurnStage,
  live: readonly ToolCallView[],
): StopDetails {
  const { receipt, mode } = stage;
  const retained = event.interruption !== undefined;
  const history = historyReader(receipt, event.sessionId, event.sequenceNumber, retained);
  // The engine's terminal pairs can exceed the live tail. Reduce immediately,
  // keeping neither arguments, questions, results nor live dispatch identities.
  const pairs = event.toolHistory;
  const counts = new Map<string, number>();
  let omitted = 0;
  const add = (name: string) => {
    if (
      (!counts.has(name) && counts.size >= 12) ||
      !SessionToolNameSchema.safeParse(name).success
    ) {
      omitted++;
      return;
    }
    counts.set(name, (counts.get(name) ?? 0) + 1);
  };
  if (pairs) for (const { call } of pairs) add(call.name);
  else for (const call of live) add(call.toolId);
  const labels = [...counts].map(([name, count]) => name + ' x' + count);
  if (omitted) labels.push(omitted + ' calls omitted');
  const callsLabel = () => {
    if (labels.length === 0) return 'No call records available.';
    return (pairs ? 'Recorded calls' : 'Recent calls only') + '  ' + labels.join(', ');
  };
  return {
    mode,
    activity: stage.activity,
    earlier: receipt.earlier,
    history,
    retained,
    records: pairs?.length ?? 0,
    calls: callsLabel(),
  };
}

/** The per-turn summary shown after a completed assistant turn. */
export interface TurnSummary {
  readonly advice?: import('./chat-recovery.js').TurnAdvice;
  readonly responseLimit?: import('@relavium/shared').SessionInterruption['responseLimit'];
  readonly earlier?: ReturnType<typeof replyProgress>;
  readonly recovery?: StopDetails;
  readonly toolStop?: TurnCompletedEvent['toolStop'];
  readonly incomplete?: TurnComponents;
  readonly memoryPolicy?: Readonly<Memory>;
  /** Observed tool-call events; absent legacy summaries use a cautious remedy. */
  readonly toolsRan?: boolean;
  /** Denied calls excluding known skips when live rows do not account for every denial. */
  readonly deniedCalls?: number;
  // The SESSION stop-reason superset — the five LLM `StopReason`s plus `'aborted'` (the EA7 mid-turn abort,
  // ADR-0057); a `session:turn_completed` can carry `'aborted'`, so this mirrors the event field exactly.
  readonly stopReason: SessionStopReason;
  readonly tokensUsed: { readonly input: number; readonly output: number };
  /** Set only when the turn's calls recorded cache tokens (a read or a write); absent otherwise, and on a resumed transcript. */
  readonly cache?: TurnCacheUsage;
  readonly durationMs?: number;
  /** Milliseconds of {@link durationMs} the turn spent waiting for the person (an open approval card). The footer
   *  shows the active time and this wait separately, so a turn that waited on a card is not read as a slow one. */
  readonly waitedMs?: number;
  /** The model that produced the turn's tokens (completion or per-attempt cost event). Set
   *  ONLY when it differs from the session's bound `model` — i.e. a within-turn failover attributed the output to
   *  a fallback model — so a plain turn's summary is unchanged (the footer already shows the bound model). */
  readonly model?: string;
  /**
   * The tools whose calls failed in this turn, with how many times ([ADR-0131](../../../../docs/decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md) §3).
   * Built from the live tool rows the transcript already holds — no new event or history field, no argument or
   * result text. The projection sanitizes and bounds the names before it shows any.
   */
  readonly failedTools?: readonly { readonly toolId: string; readonly count: number }[];
  /** A skipped Web call observed in a turn stopped at a correction limit. */
  readonly exhaustedWeb?: 'search' | 'page';
  /**
   * Set when the turn ended with `turn_limit` right after the person answered its continue checkpoint "stop": the tool
   * rounds it had used. The projection then says the person stopped at a checkpoint instead of "reached a limit"
   * (ADR-0136 §2). Live view only; a resumed transcript has no such field and says the general sentence.
   */
  readonly stoppedAtCheckpoint?: number;
  /** The engine refused admission at the session-wide turn cap. */
  readonly sessionTurnCap?: number;
  /** The closed error-taxonomy code (safe to display) — the projection renders this, not the message. */
  readonly errorCode?: string;
  /** Classified diagnostic text. The projection limits display to vetted families and treats tool_denied
   *  as mixed host/user text requiring bounded untrusted rendering. Unknown tool/model context is not echoed. */
  readonly errorMessage?: string;
}

export interface LaunchCounts {
  readonly count: number;
  readonly attention: number;
  readonly grantsOnly?: true;
}

export type NoticeHeading =
  | string
  | Readonly<{ summary: string; compact: string }>
  | Readonly<{ informational: true }>
  | Readonly<{ agentActivity: true }>;

/** One rendered transcript entry — a user line, a completed assistant turn, or a command-output notice. */
export type TranscriptEntry =
  | { readonly role: 'user'; readonly text: string }
  | { readonly role: 'assistant'; readonly text: string; readonly summary?: TurnSummary }
  | {
      readonly role: 'notice';
      readonly text: string;
      /** Live completion without model text. Preserve the same accounting as a text reply. */
      readonly turn?: TurnSummary;
      readonly launches?: LaunchCounts;
      /** A host-authored delegation receipt. This never represents a model reply. */
      readonly agentActivity?: true;
      readonly nested?: {
        readonly started: number;
        readonly completed: number;
        readonly followUps: number;
      };
      /** Only host-authored informational records. The original stays available to inline and copy. */
      readonly disclosure?: {
        readonly id: string;
        readonly summary: string;
        readonly compact?: string;
        /** Context restrictions remain visible even when the history receipt is folded. */
        readonly warning?: string;
        readonly expanded?: boolean;
        readonly mouse?: boolean;
      };
      readonly retainedBoundary?: true;
      /** Opt in at the source. An unclassified receipt may carry a required warning or acknowledgement. */
      readonly informational?: true;
      /**
       * Set only by a host that builds the notice's own sentence and knows which glyph of the speaker marker's set it leads its LOGICAL lines with: the
       * question record's `›` (the core refuses it in model text) and the model-switch notice's `⇄`. A row that begins a logical line of such a notice
       * keeps that one glyph; every other glyph of the set is blanked from the notice, as it is from a notice that sets nothing (ADR-0145 §6).
       */
      readonly hostLead?: 'yourTurn' | 'modelSwitch';
    }
  | {
      readonly role: 'tools';
      readonly text: '';
      readonly calls: readonly ToolCallView[];
      readonly omitted?: number;
      /** View-only disclosure, never persisted or added to the session store. */
      readonly group?: {
        readonly id: string;
        readonly expanded: boolean;
        readonly routine?: true;
        readonly workflows?: {
          readonly summary: string;
          readonly outcome: 'failure' | 'denied' | 'unknown' | 'success';
          readonly accepted: boolean;
        };
      };
      readonly summary?: never;
    };

export interface SessionViewState {
  /** A same-terminal inline rebuild deliberately starts a new view. */
  readonly viewBoundary?: string;
  readonly memoryPolicy?: Readonly<Memory>;
  readonly agentRef?: string;
  readonly model?: string;
  readonly status: SessionViewStatus;
  /** Whether an admitted context compaction is in flight: `session:compacting` opens the labelled
   *  "Summarizing…" moment and `compacted` / `compaction_failed` closes it. Turn/session lifecycle
   *  terminals and the host's `clearCompacting` also reset defensively after a command/observer fault. */
  readonly compacting: boolean;
  /** The completed conversation (user lines + completed assistant turns) — append-only and UNBOUNDED by design:
   *  ink `<Static>` tracks already-printed items by the array's length delta, so trimming the head would freeze
   *  its cursor at the cap and silently stop rendering entries past it (see {@link appendTranscript}). */
  readonly transcript: readonly TranscriptEntry[];
  /** The in-flight assistant text — reset per turn AND on each tool call, so it holds the active segment.
   *  Bounded to {@link MAX_LIVE_TOKEN_CHARS} because it is what the LIVE REGION paints on every frame. */
  readonly liveTokens: string;
  /** The SAME active segment, bounded instead by {@link transcriptBound} — the text `reduceTurnCompleted` bakes into
   *  the transcript entry. Separate from {@link liveTokens} because the two answer different questions: how much text
   *  can we afford to re-wrap at 30fps (a few thousand chars), versus how much of the model's answer the user is
   *  allowed to keep (all of it, in the full-screen renderer). 2.6.F Step 6g, ADR-0068 Decision (c). */
  readonly turnText: string;
  /** Whether {@link turnText}'s head was elided to stay within {@link transcriptBound}. */
  readonly turnTextTruncated: boolean;
  /**
   * The RENDERER-INJECTED bound on the transcript bake, per ADR-0068's Decision (c): "the full-screen renderer
   * supplies an effectively-unbounded transcript that its viewport manages, while the inline fallback keeps a
   * trailing-tail bound (it has no viewport)". It lives on the state so `reduceSessionEvent` stays a pure
   * `(state, event)` function — the store sets it once, at construction.
   */
  readonly transcriptBound: TranscriptBound;
  readonly inlineLaunches?: LaunchCounts | undefined;
  /** Whether the head of `liveTokens` has been elided to stay within {@link MAX_LIVE_TOKEN_CHARS}. The render shows
   *  a leading elision marker so the scroll-out is VISIBLE, not a silent loss (2.5.H). Reset with `liveTokens`. */
  readonly liveTokensTruncated: boolean;
  /** The in-flight turn's streamed reasoning ("thinking") text (EA6, 2.5.H) — the collapsible panel's content.
   *  Unlike `liveTokens`, it is reset only per TURN (started / completed / cancelled), NOT on a tool call, so the
   *  panel accumulates the whole turn's thinking across tool rounds. `''` when the model streamed no reasoning. */
  readonly liveReasoning: string;
  /** Whether the head of `liveReasoning` has been elided to stay within {@link MAX_LIVE_TOKEN_CHARS} — the panel
   *  shows a leading elision marker (parity with `liveTokensTruncated`). Reset with `liveReasoning`. */
  readonly liveReasoningTruncated: boolean;
  /** The in-flight turn's tool calls (annotations), in first-seen order. */
  readonly liveToolCalls: readonly ToolCallView[];
  /** Turn-local, independent of the bounded live call list. */
  readonly fileActionDenied?: boolean;
  readonly liveObserver?: boolean;
  /** The session-wide running cost, authoritatively stamped onto every `cost:updated`. */
  readonly cumulativeCostMicrocents: number;
  /** Last effective limit on saved input and output. Observed usage has a different basis. */
  readonly chatTokenCap?: number | 'unverified';
  readonly meter?: Meter;
  readonly usageCoverage?: UsageCoverage;
  readonly unpricedCalls?: number;
  /** The model that produced the IN-FLIGHT turn's tokens, captured from the accurate per-attempt
   *  `cost:updated.model` (EA2, 2.5.H) — the completed turn's summary is attributed to it when it differs from the
   *  bound `model` (a within-turn failover). Required-nullable (like `turnStartedAtMs`) so it resets to `undefined`
   *  between turns under exactOptionalPropertyTypes. */
  readonly activeTurnModel: string | undefined;
  /** The IN-FLIGHT turn's recorded input classes, summed from its `cost:updated` events; zeroed at every turn boundary. */
  readonly turnCacheUsage: TurnCacheUsage;
  /**
   * The chat-mode turn counter — incremented on **every** `session:turn_completed` (success, failure, OR
   * an EA7 `aborted` turn). This is a monotonic UI display count, distinct from the engine's hard-cap
   * `#turnCount` (which counts only provider-engaged turns); a footer counter wants every attempted turn.
   */
  readonly turnCount: number;
  /** Set after the session-wide admission gate refuses a turn. */
  readonly sessionTurnCap?: number;
  /** The wall-clock (ms) of the in-flight turn's `session:turn_started`, for the completed-turn duration
   *  (required-nullable, not optional, so it can be reset to `undefined` between turns under
   *  exactOptionalPropertyTypes — mirrors run-view-model's `activeModel`). */
  readonly turnStartedAtMs: number | undefined;
  /**
   * Milliseconds the in-flight turn has spent WAITING FOR THE PERSON — the time an approval card was open
   * ([ADR-0129](../../../../docs/decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md)). A
   * turn that waits on a card is not "slow": its elapsed time and its footer duration exclude this wait and the
   * wait is shown on its own. Display state only; zero between turns.
   */
  readonly approvalWaitMs: number;
  /** Wall-clock (ms) a card opened and is still open, else `undefined`. */
  readonly approvalSinceMs: number | undefined;
  /**
   * The tool rounds the in-flight turn had used when the person answered its continue checkpoint "stop"
   * ([ADR-0136](../../../../docs/decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) §2), else
   * `undefined`. Display state only: it lets the live failure line and its hint say the person stopped, instead of
   * "reached a limit". It is never persisted, so a resumed transcript says the general `turn_limit` sentence.
   */
  readonly checkpointStopRounds: number | undefined;
  /** The LAST completed turn's input tokens (ADR-0062 §7) — the numerator of the footer context-fullness
   *  indicator. `undefined` until the first turn completes (a resumed session carries no per-turn seed). */
  readonly lastInputTokens?: number;
  /** The shipping host's authoritative bound-provider window. An unknown/custom endpoint has no
   *  fullness denominator, even when its model id aliases the catalog. Legacy store-only callers
   *  can still seed from the catalog until the host binds the actual endpoint. */
  readonly contextWindowTokens?: number;
  /** Bound by the shipping host; prevents a catalog lookup from replacing unknown service capacity. */
  readonly contextWindowResolved?: boolean;
  readonly notesInbox?: number | undefined;
  readonly instructionUsage?: {
    readonly sources: number;
    readonly tokens: number;
    readonly partial: boolean;
  };
  readonly instructionsPending?: boolean;
  /** The last observed `sequenceNumber`, for gap detection. */
  readonly lastSequenceNumber?: number;
  /** Set once a `sequenceNumber` gap/anomaly is observed (the live stream is no-drop, so a gap is a defect). */
  readonly gapDetected: boolean;
  /**
   * The ⚠ warnings the lead row of the prompt block shows, newest last, at most {@link MAX_WARNINGS}. A warning has one of two lifetimes
   * ({@link WarningLifetime}): by default it is about what the person has just done (an attachment cut to fit, a mention that could not be
   * read) and is CONSUMED when the next message is sent ({@link appendUserMessage}), and one that is about the session itself stays.
   */
  readonly warnings: readonly string[];
  /** The warnings of {@link warnings} that outlive the next message: a session-level fact, such as an event gap, never an answer to a gesture. */
  readonly stickyWarnings: readonly string[];
}

/** Trailing assistant token chars kept in the live region (older text scrolls out). A RENDER budget, not a content
 *  one: this buffer is re-wrapped every frame. */
export const MAX_LIVE_TOKEN_CHARS = 4000;

/**
 * The transcript bake bound for the INLINE renderer — the historical behaviour, kept byte-identical. It has no
 * viewport, so a completed entry goes straight to ink `<Static>` and the terminal's own scrollback.
 *
 * Spelled as its OWN literal, not as `MAX_LIVE_TOKEN_CHARS`. The two are numerically equal today and that is a
 * coincidence, not a relationship: `MAX_LIVE_TOKEN_CHARS` is a per-frame RENDER budget for the live token region,
 * while this is a durable BAKE bound on a completed transcript entry. Aliasing them welded a render budget to a
 * renderer identity — so a future tweak to the live-region budget would have silently changed what an INLINE
 * transcript bound *is*, and `MAX_LIVE_TOKEN_CHARS` itself would type-check as a {@link TranscriptBound}. A test
 * pins their current equality, so the byte-identical inline behaviour cannot drift unnoticed either.
 */
export const INLINE_TRANSCRIPT_BOUND = 4000;

/**
 * The transcript bake bound for the FULL-SCREEN renderer: effectively none. Its viewport windows the transcript, so a
 * long answer costs a wrap (cached per entry) rather than a frame.
 *
 * This is the defect ADR-0068 was chartered to fix. Until 2.6.F Step 6g the bound was a CONSTANT (4000) and a 10 000-
 * character answer landed in the transcript as 4 001 characters — its first 6 000 unscrollable, unselectable, and
 * uncopyable, surviving only in SQLite. The Step-4b-3 amendment's "caps-lift" was a name collision: it delivered the
 * per-entry wrap CACHE, not this.
 */
export const FULLSCREEN_TRANSCRIPT_BOUND = 9_007_199_254_740_991; // === Number.MAX_SAFE_INTEGER (pinned by a test)

/**
 * The renderer-injected transcript bake bound — a CLOSED union, not a bare `number` (2.6.C).
 *
 * (The full-screen value is written as a LITERAL rather than `Number.MAX_SAFE_INTEGER`, which `lib.d.ts` types as a
 * plain `number` — using it would widen the union straight back to `number` and quietly un-close the type. A test
 * pins the literal to `Number.MAX_SAFE_INTEGER` so it cannot drift.)
 *
 * It used to be `number` with a silent `= INLINE_TRANSCRIPT_BOUND` default at three layers, which left the F1 hole
 * open from the other side: a full-screen caller that forgot the argument got no type error, no runtime error, and a
 * silently dropped transcript — a blank alt screen with a green build. Closing the type (and dropping the defaults)
 * turns that into a compile error, and makes an out-of-domain bound unrepresentable rather than something the gate
 * has to defensively degrade.
 */
export type TranscriptBound = typeof INLINE_TRANSCRIPT_BOUND | typeof FULLSCREEN_TRANSCRIPT_BOUND;
/** Tool-call annotations kept in the in-flight turn. */
export const MAX_LIVE_TOOL_CALLS = 16;
/** Recent warnings kept for display. */
export const MAX_WARNINGS = 6;

/**
 * Optional header seed for a RESUMED session (2.N): a resumed `AgentSession` lands directly at idle and never
 * re-emits `session:started`, so the view header (the bound agent/model) and the carried-over running totals
 * (prior cost + completed-turn count) would otherwise show empty/zero until the first new turn. The command
 * seeds them from the reconstructed state so the footer reflects the continuing session from the first frame.
 * A fresh session passes no seed and is identical to before.
 *
 * `transcript` (2.6.C) carries the RENDERED conversation across a `/models` reseat ([ADR-0059]). It is **required**
 * — deliberately, so a construction site that forgets it is a COMPILE error rather than a silently blank screen
 * (the F1 bug this fixes was exactly a silently blank screen). A caller with nothing to carry passes `[]`.
 *
 * The entries are VIEW-ONLY, and must stay that way: they are the already-sanitized render projection
 * ({@link TranscriptEntry} — a closed union of `{role, text}` plus a `TurnSummary` of stopReason/tokens/duration/
 * model/vetted error code). They carry no API key and no ADR-0030 reasoning signature, and **nothing serializes
 * them** — not the ADR-0026 export, not `--json`, not a crash dump. Do not persist, export, or log this array.
 */
export interface SessionViewSeed {
  /** A new session restoration prints its bounded prefix once, including inline. Reseats never set this. */
  readonly initialRestore?: true;
  readonly reseatReason?: 'model switch' | 'tool refresh' | 'session recovery';
  readonly agentRef?: string;
  readonly model?: string;
  readonly cumulativeCostMicrocents?: number;
  readonly meter?: Meter;
  readonly usageCoverage?: UsageCoverage;
  readonly unpricedCalls?: number;
  readonly turnCount?: number;
  readonly transcript: readonly TranscriptEntry[];
}

/**
 * Does a store built with this bound honour {@link SessionViewSeed.transcript}? (2.6.C — the ONE gate.)
 *
 * Only the FULL-SCREEN renderer may seed a carried transcript. The inline renderer must NOT: it re-mounts ink per
 * session (`driveInk` unmounts/mounts around a standalone reseat), which resets `<Static>`'s internal `index` to 0 —
 * so a seeded store would RE-PRINT the entire conversation on top of the copy the terminal's scrollback already
 * holds. The user would see the conversation twice. Inline needs no carry anyway: its lines were already printed
 * and physically survive the store swap. The alt screen is the opposite — its viewport windows the store's
 * in-memory transcript and the alt buffer has no native scrollback, so dropping the array blanks the screen.
 *
 * The gate lives HERE, at the single point where the seed is consumed, rather than being threaded through the five
 * `createChatStore` call sites — one missed site would silently double-print. `transcriptBound` is the renderer-injected discriminator we
 * already have (ADR-0068 Decision (c)), and it is a CLOSED type ({@link TranscriptBound}) with no default — so
 * "the caller forgot the bound" and "the caller invented a third bound" are both compile errors, not silent
 * inline degradations.
 */
export function carriesSeedTranscript(transcriptBound: TranscriptBound): boolean {
  return transcriptBound === FULLSCREEN_TRANSCRIPT_BOUND;
}

/**
 * The render/store agreement invariant (2.6.C). "Am I the alt screen?" is derived TWICE, independently: the RENDER
 * layer from whether a viewport is mounted, the STORE layer from {@link TranscriptBound}. Correctness depends on them
 * never disagreeing, and BOTH directions corrupt:
 *
 *   • inline render + FULL-SCREEN store — a seeded store re-prints the whole conversation through ink `<Static>`, on
 *     top of the copy the terminal's scrollback already holds: a silently DOUBLED screen.
 *   • full-screen render + INLINE store — the carried transcript is silently DROPPED and the viewport blanks (F1
 *     itself, re-armed), and every completed turn bakes at the 4000-char inline bound inside a viewport that could
 *     hold the whole answer (ADR-0068 (c)).
 *
 * Throws on divergence — and it is called from the COMPOSITION ROOTS, never from inside a component. A render-time
 * throw is worthless here: ink builds its React root with no-op error callbacks, so a throw from a component is
 * SWALLOWED — React tears the tree down, the frame goes empty, and the suite stays green on a dead tree. (Probed.)
 * The real call sites are `driveInk` (before `render()`), `driveHome`'s store construction, and the mounted-test
 * harnesses — all ordinary code, where a divergence propagates and fails loudly.
 */
export function assertRenderStoreAgree(
  fullScreenRender: boolean,
  transcriptBound: TranscriptBound,
): void {
  if (fullScreenRender === carriesSeedTranscript(transcriptBound)) return;
  throw new Error(
    `ChatView: the render discriminator and the seed-transcript gate have diverged — the renderer is ` +
      `${fullScreenRender ? 'FULL-SCREEN' : 'inline'} but the store is bound ` +
      `${carriesSeedTranscript(transcriptBound) ? 'FULL-SCREEN' : 'INLINE'}. Either the conversation double-prints ` +
      `through <Static>, or the carried transcript is silently dropped and the alt screen blanks (the F1 bug).`,
  );
}

/**
 * Build the opening {@link SessionViewState} for a chat store — from a `seed` (a resume, or the reseat of
 * [ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)) or, with no seed, from nothing.
 *
 * `transcriptBound` is the load-bearing argument, and it is why this takes a closed {@link TranscriptBound} rather
 * than a `number`. It decides **both** how far the transcript may grow *and* — via {@link carriesSeedTranscript} —
 * whether `seed.transcript` is adopted at all:
 *
 *   • **Inline** renderer: ink's `<Static>` owns the scrollback, having already printed the conversation to the real
 *     terminal. Adopting the seed here would print it a SECOND time, so the transcript starts empty by design.
 *   • **Full-screen** renderer: the alt buffer has no scrollback behind it, so this store *is* the scrollback. Drop
 *     the seed and the reseat opens on a blank screen with nothing but the switch marker — the F1 bug.
 *
 * The two are exact opposites, which is why neither this function nor {@link createChatStore} may default the bound:
 * a wrong default is silent in one direction and destroys the conversation in the other. Composition roots assert
 * the pairing with {@link assertRenderStoreAgree}.
 */
export function initialSessionViewState(
  seed: SessionViewSeed | undefined,
  transcriptBound: TranscriptBound,
): SessionViewState {
  // A resumed session (2.N) seeds the model but never re-emits session:started, so derive the context window here
  // too (ADR-0062 §7) — else a resumed session would show no fullness indicator until the (unrelated) next start.
  const seedWindow = seed?.model === undefined ? undefined : contextWindowForModel(seed.model);
  return {
    // agentRef/model are required-optional under exactOptionalPropertyTypes: spread the key in only when set.
    ...(seed?.agentRef === undefined ? {} : { agentRef: seed.agentRef }),
    ...(seed?.model === undefined ? {} : { model: seed.model }),
    ...(seedWindow === undefined ? {} : { contextWindowTokens: seedWindow }),
    status: 'idle',
    compacting: false,
    transcript:
      carriesSeedTranscript(transcriptBound) || seed?.initialRestore === true
        ? (seed?.transcript ?? [])
        : [],
    ...(!carriesSeedTranscript(transcriptBound) &&
    seed?.initialRestore !== true &&
    seed?.reseatReason !== undefined
      ? {
          viewBoundary: `This view starts at the ${seed.reseatReason}. Earlier messages are in terminal scrollback if retained.`,
        }
      : {}),
    transcriptBound,
    liveTokens: '',
    liveTokensTruncated: false,
    turnText: '',
    turnTextTruncated: false,
    liveReasoning: '',
    liveReasoningTruncated: false,
    liveToolCalls: [],
    fileActionDenied: false,
    cumulativeCostMicrocents: seed?.cumulativeCostMicrocents ?? 0,
    ...(seed?.meter === undefined ? {} : { meter: seed.meter }),
    ...(seed?.usageCoverage === undefined ? {} : { usageCoverage: seed.usageCoverage }),
    ...(seed?.unpricedCalls === undefined ? {} : { unpricedCalls: seed.unpricedCalls }),
    activeTurnModel: undefined,
    turnCacheUsage: NO_TURN_CACHE_USAGE,
    turnCount: seed?.turnCount ?? 0,
    turnStartedAtMs: undefined,
    approvalWaitMs: 0,
    approvalSinceMs: undefined,
    checkpointStopRounds: undefined,
    gapDetected: false,
    warnings: [],
    stickyWarnings: [],
  };
}

/** Append `item`, keeping only the trailing `max` entries. */
function pushBounded<T>(arr: readonly T[], item: T, max: number): T[] {
  const next = [...arr, item];
  return next.length > max ? next.slice(next.length - max) : next;
}

const liveGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Append streamed text to a bounded live buffer, keeping only the trailing `max` chars and reporting whether the
 * head was elided — so the render can show a VISIBLE elision marker instead of the old silent head-drop (2.5.H).
 * Shared by the `agent:token` (answer) and `agent:reasoning` (thinking) buffers.
 */
function appendBounded(
  buffer: string,
  text: string,
  max: number,
): { readonly text: string; readonly truncated: boolean } {
  const next = buffer + text;
  if (next.length <= max) return { text: next, truncated: false };
  let start = next.length - max;
  // Two adjacent printable ASCII characters always have a boundary. A
  // non-ASCII neighbour may join the suffix to a discarded cluster.
  if (!/^[ -~]{2}$/u.test(next.slice(start - 1, start + 1))) {
    const cluster = liveGraphemes.segment(next).containing(start);
    if (cluster && cluster.index < start) start = cluster.index + cluster.segment.length;
  }
  return { text: dropOrphanPrefix(next.slice(start)), truncated: true };
}

/**
 * Append a completed transcript entry. Unbounded + append-only BY DESIGN: ink `<Static>` (chat-ink.tsx) tracks
 * already-printed items by the array's length delta, so trimming the head would freeze its cursor at the cap
 * and silently stop printing every entry past it. The entries are small ({role, text, summary}); a single
 * local chat session's transcript fits comfortably in memory.
 */
function appendTranscript(
  transcript: readonly TranscriptEntry[],
  entry: TranscriptEntry,
): readonly TranscriptEntry[] {
  return [...transcript, entry];
}

/**
 * Add the user's typed text as a `user` transcript entry — the REPL calls this immediately before
 * `sendMessage` (the same point it calls the persister's `beginUserTurn`), since no event carries it.
 */
export function appendUserMessage(state: SessionViewState, text: string): SessionViewState {
  return {
    ...state,
    transcript: appendTranscript(state.transcript, { role: 'user', text }),
    // Sending a message is the next prompt a warning about the last gesture was waiting for (OB7-L1): it stops being drawn on the lead row, which
    // showed `⚠ @bigfile.txt: truncated to fit…` over every later turn until the chat ended. A session-level warning stays.
    warnings: state.warnings.filter((warning) => state.stickyWarnings.includes(warning)),
  };
}

/**
 * How long a warning of the lead row lives (OB7-L1): `turn`, the default, until the next message is sent (a warning about an attachment, a refused
 * mention, a command's refusal: each answers a gesture the person made before that message), or `session`, until the chat ends or the bounded list
 * pushes it out (a fact about the session itself, which a later message does not change: an event gap, an MCP tool the build skipped).
 */
export type WarningLifetime = 'turn' | 'session';

export function afterBusy(state: SessionViewState) {
  if (!state.warnings.includes(QUEUE_NOTICE['not-plain'])) return state.warnings;
  return state.warnings.filter((line) => line !== QUEUE_NOTICE['not-plain']);
}

/** Append a UI note to the bounded warnings channel (e.g. an MCP-skipped notice). The caller sanitizes the text. */
export function appendWarning(
  state: SessionViewState,
  message: string,
  lifetime: WarningLifetime = 'turn',
): SessionViewState {
  const previous = message === QUEUE_NOTICE['not-plain'] ? afterBusy(state) : state.warnings;
  return {
    ...state,
    warnings: pushBounded(previous, message, MAX_WARNINGS),
    ...(lifetime === 'session'
      ? { stickyWarnings: pushBounded(state.stickyWarnings, message, MAX_WARNINGS) }
      : {}),
  };
}

/**
 * Append a command-output NOTICE (e.g. `/workflows`, `/cost`) as a transcript entry — it scrolls into the
 * conversation history via ink `<Static>` like a system line, rendered distinctly from a user/assistant turn.
 * The stored text MUST already be sanitized: {@link ChatStoreController.notice} applies `stripTerminalControls`
 * (keeping newlines for multi-line output) before delegating here; a direct caller must do the same.
 * (Unbounded + append-only, like every transcript entry — see {@link appendTranscript}.)
 */
export function appendNotice(
  state: SessionViewState,
  text: string,
  hostLead?: 'yourTurn' | 'modelSwitch',
  heading?: NoticeHeading,
): SessionViewState {
  const noticeLabel = () => {
    if (typeof heading === 'string') return { summary: heading };
    if (heading && 'summary' in heading) return heading;
    return undefined;
  };
  const label = noticeLabel();
  // The full-screen transcript is append-only, including across model switches.
  // Inline scrollback cannot be expanded, so it always gets the original notice.
  const fold =
    label !== undefined &&
    label.summary !== '' &&
    hostLead === undefined &&
    carriesSeedTranscript(state.transcriptBound);
  return {
    ...state,
    transcript: appendTranscript(state.transcript, {
      role: 'notice',
      text,
      ...(hostLead === undefined ? {} : { hostLead }),
      ...(typeof heading === 'object' && 'agentActivity' in heading
        ? { agentActivity: true as const }
        : {}),
      ...(typeof heading === 'object' && 'informational' in heading
        ? { informational: true as const }
        : {}),
      ...(fold ? { disclosure: { id: `live:note:${state.transcript.length}`, ...label } } : {}),
    }),
  };
}

/**
 * The warning lists after an event gap or an out-of-order event: an event gap is a fact about the session (a defect in what it has observed), not an
 * answer to a gesture, so it is `session`-level and outlives the next message ({@link WarningLifetime}).
 */
function gapWarnings(
  state: SessionViewState,
  warning: string,
): Pick<SessionViewState, 'warnings' | 'stickyWarnings'> {
  return {
    warnings: pushBounded(state.warnings, warning, MAX_WARNINGS),
    stickyWarnings: pushBounded(state.stickyWarnings, warning, MAX_WARNINGS),
  };
}

interface SeqDecision {
  readonly apply: boolean;
  readonly lastSequenceNumber: number;
  readonly gapDetected: boolean;
  readonly warning?: string;
}

/**
 * Track the monotonic per-session `sequenceNumber` and flag an anomaly (mirrors 2.E's `trackSeq`): a forward
 * gap (`seq > last + 1`, missed events) applies the genuine event but warns; a backward/duplicate (`seq <=
 * last`) is a defect — warn and DON'T apply (re-applying would double a token or let a stale terminal land).
 */
function trackSeq(last: number | undefined, seq: number): SeqDecision {
  if (last !== undefined && seq > last + 1) {
    return {
      apply: true,
      lastSequenceNumber: seq,
      gapDetected: true,
      warning: `event gap: #${last} → #${seq} (some events were not observed)`,
    };
  }
  if (last !== undefined && seq <= last) {
    return {
      apply: false,
      lastSequenceNumber: last,
      gapDetected: true,
      warning: `event out of order: #${seq} after #${last} (ignored)`,
    };
  }
  return { apply: true, lastSequenceNumber: seq, gapDetected: false };
}

/**
 * Reduce one fully-stamped {@link SessionStreamHandleEvent} into the next immutable {@link SessionViewState}.
 * Pure: no I/O, no mutation. A token reduce is shallow (only the live buffer changes) so a high token rate
 * stays cheap. An out-of-order/duplicate event records a warning but is not applied.
 */
export function reduceSessionEvent(
  state: SessionViewState,
  event: TurnEvent & { readonly stage?: TurnStage; readonly advice?: TurnSummary['advice'] },
): SessionViewState {
  const seq = trackSeq(state.lastSequenceNumber, event.sequenceNumber);
  const base: SessionViewState = {
    ...state,
    lastSequenceNumber: seq.lastSequenceNumber,
    gapDetected: state.gapDetected || seq.gapDetected,
    ...(seq.warning === undefined ? {} : gapWarnings(state, seq.warning)),
  };
  if (!seq.apply) {
    return base;
  }

  switch (event.type) {
    case 'session:started': {
      // Prefer the host's actual endpoint capacity, including an explicitly unknown window.
      const window =
        base.contextWindowResolved === true
          ? base.contextWindowTokens
          : contextWindowForModel(event.model);
      return {
        ...base,
        agentRef: event.agentRef,
        model: event.model,
        compacting: false,
        ...(window === undefined ? {} : { contextWindowTokens: window }),
      };
    }

    case 'session:context_loaded':
      return {
        ...base,
        ...(event.notes.inbox === 0 && base.notesInbox === undefined
          ? {}
          : { notesInbox: event.notes.inbox }),
        instructionUsage: {
          sources: event.instructions.sources,
          tokens: event.instructions.tokens,
          partial: event.instructions.skipped > 0 || event.instructions.truncated > 0,
        },
      };

    case 'session:turn_started':
      return {
        ...base,
        status: 'running',
        // A new turn is never mid-compaction; also reset defensively after a command/observer fault.
        compacting: false,
        liveTokens: '',
        liveTokensTruncated: false,
        turnText: '',
        turnTextTruncated: false,
        liveReasoning: '',
        liveReasoningTruncated: false,
        liveToolCalls: [],
        fileActionDenied: false,
        activeTurnModel: undefined,
        turnCacheUsage: NO_TURN_CACHE_USAGE,
        turnStartedAtMs: Date.parse(event.timestamp),
        approvalWaitMs: 0,
        approvalSinceMs: undefined,
        checkpointStopRounds: undefined,
      };

    case 'agent:reasoning': {
      // Accumulate the turn's thinking (EA6, 2.5.H). Unlike `liveTokens`, reasoning is NOT reset on a tool call, so
      // the collapsible panel shows the whole turn's reasoning across tool rounds — reset only at the turn boundary.
      const appended = appendBounded(base.liveReasoning, event.text, MAX_LIVE_TOKEN_CHARS);
      return {
        ...base,
        liveReasoning: appended.text,
        liveReasoningTruncated: base.liveReasoningTruncated || appended.truncated,
      };
    }

    case 'agent:token': {
      // TWO accumulators over the same tokens, with different budgets. `liveTokens` is what the live region repaints
      // every frame (cheap, bounded). `turnText` is what the transcript keeps (bounded only by what the RENDERER can
      // hold — unbounded in the full-screen viewport). Before 2.6.F Step 6g there was only the first, and the
      // transcript was baked from it: a long answer lost its head permanently.
      const appended = appendBounded(base.liveTokens, event.token, MAX_LIVE_TOKEN_CHARS);
      const kept = appendBounded(base.turnText, event.token, base.transcriptBound);
      return {
        ...base,
        liveTokens: appended.text,
        // Sticky within the segment: once the head scrolled out, the elision marker stays until the buffer resets.
        liveTokensTruncated: base.liveTokensTruncated || appended.truncated,
        turnText: kept.text,
        turnTextTruncated: base.turnTextTruncated || kept.truncated,
      };
    }

    case 'agent:tool_call':
      if (base.liveObserver === true) return base;
      // The final assistant text is the segment AFTER the last tool call (mirrors the engine's result.text
      // and the persister), so reset the live buffer here; the tool annotation marks the boundary.
      return {
        ...base,
        liveTokens: '',
        liveTokensTruncated: false,
        turnText: '',
        turnTextTruncated: false,
        liveToolCalls: pushBounded(
          base.liveToolCalls,
          { id: `tc-${event.sequenceNumber}`, toolId: event.toolId, resolved: false },
          MAX_LIVE_TOOL_CALLS,
        ),
      };

    case 'agent:tool_result': {
      const next =
        base.liveObserver === true
          ? base
          : {
              ...base,
              liveToolCalls: markResolved(base.liveToolCalls, event.toolId, event.success),
            };
      if (event.managedCommandAttention === undefined) return next;
      return appendNotice(
        next,
        formatManagedCommandAttention(
          event.managedCommandAttention.progress,
          event.managedCommandAttention.offline,
        ),
      );
    }

    case 'cost:updated':
      // Worker and late receipts count toward the cap, but belong to another answer.
      if (event.titlePurpose || event.delegated === true || event.outsideTurn)
        return { ...base, cumulativeCostMicrocents: event.cumulativeCostMicrocents };
      // Capture the accurate per-attempt model (EA2). The completed-turn summary attributes to this ONLY when it
      // differs from the bound model (a within-turn failover). We keep the LAST cost:updated of the turn: it is the
      // committed model that produced the final answer — relying on the engine emitting per-attempt cost:updated in
      // order, the last just before session:turn_completed. A multi-model tool-round turn collapses to that final
      // model (an accepted one-line-summary simplification, not per-round attribution).
      return {
        ...base,
        cumulativeCostMicrocents: event.cumulativeCostMicrocents,
        activeTurnModel: event.model,
        // One event per provider call, so the sum is the turn's recorded input. A sum past the safe integers is
        // shown as nothing (`formatCacheShare`), never as a rounded figure.
        turnCacheUsage: {
          input: base.turnCacheUsage.input + event.inputTokens,
          read: base.turnCacheUsage.read + (event.cacheReadTokens ?? 0),
          written: base.turnCacheUsage.written + (event.cacheWriteTokens ?? 0),
        },
      };

    case 'session:turn_completed':
      return reduceTurnCompleted(base, event, event.stage, event.advice);

    case 'session:cancelled':
      // The session's sole terminal — and the primary cancellation path arrives MID-turn, so clear the
      // in-flight buffers too, else the last rendered frame would show a dangling partial token/tool stream
      // for a turn that never completed.
      return {
        ...base,
        status: 'ended',
        warnings: afterBusy(base),
        compacting: false,
        liveTokens: '',
        liveTokensTruncated: false,
        turnText: '',
        turnTextTruncated: false,
        liveReasoning: '',
        liveReasoningTruncated: false,
        liveToolCalls: [],
        fileActionDenied: false,
        activeTurnModel: undefined,
        turnCacheUsage: NO_TURN_CACHE_USAGE,
        turnStartedAtMs: undefined,
        approvalWaitMs: 0,
        approvalSinceMs: undefined,
        checkpointStopRounds: undefined,
      };

    case 'session:compacting':
      return { ...base, compacting: true };

    case 'session:compaction_failed':
      return {
        ...(event.reason === 'manual'
          ? base
          : appendNotice(
              base,
              event.error.code === 'budget_exceeded'
                ? 'Compaction budget refused — the conversation is unchanged.'
                : 'Compaction did not complete — no summary was installed.',
            )),
        compacting: false,
      };

    case 'session:compaction_budget_refused':
      return appendNotice(
        base,
        'Compaction budget refused — the completed reply and conversation are unchanged.',
      );

    case 'session:compacted': {
      // The moment is over — clear `compacting`. A MANUAL /compact is noticed by the command itself (its full
      // summary + token deltas); the view surfaces only an AUTOMATIC compaction concisely, so an auto-compaction
      // mid-conversation is never a silent context swap (ADR-0062 §7). Numbers only ⇒ no sanitization needed.
      const incomplete =
        event.summaryUsageCoverage === undefined ||
        !isUsageCoverageComplete(event.summaryUsageCoverage);
      const compactionNotice = () => {
        if (event.reason !== 'manual')
          return appendNotice(
            base,
            `⟳ Context auto-compacted to fit the window — ~${grouped(event.tokensBefore)} → ` +
              `~${grouped(event.tokensAfter)} tokens (summary usage: ${grouped(event.tokensUsed.input)} in / ` +
              `${grouped(event.tokensUsed.output)} out${incomplete ? '; known observations, usage incomplete' : ''}).`,
            undefined,
            incomplete
              ? {
                  summary: 'Context auto-compacted · Usage incomplete',
                  compact: 'Compacted · Usage incomplete',
                }
              : `Context auto-compacted · ~${grouped(event.tokensAfter)} tokens`,
          );
        return base;
      };
      const noticed = compactionNotice();
      return { ...noticed, compacting: false };
    }

    case 'session:trimmed': {
      // The moment is over — clear `compacting`. A MANUAL /trim is noticed by the command itself; the view
      // surfaces only the AUTO-FALLBACK trim (the deterministic trim the engine degrades to when an
      // auto-compaction summariser failed), so that fallback is never silent (ADR-0062 §5).
      const noticed =
        event.reason === 'auto-fallback'
          ? appendNotice(
              base,
              `✂ Auto-compaction summary failed — trimmed ${event.droppedMessageCount} older message(s) instead ` +
                `(keeping the last ${event.keptMessageCount}).`,
            )
          : base;
      return { ...noticed, compacting: false };
    }

    default:
      // session:exported and any forward-compatible additions: no view change.
      return base;
  }
}

/** Group a token count with thousands separators for a readable notice (`14200` → `14,200`). */
function grouped(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** Mark the first unresolved tool call with `toolId` as resolved (a tool_result closes its annotation). */
function markResolved(
  calls: readonly ToolCallView[],
  toolId: string,
  success: boolean,
): readonly ToolCallView[] {
  let done = false;
  return calls.map((call) => {
    if (!done && call.toolId === toolId && !call.resolved) {
      done = true;
      return { ...call, resolved: true, success };
    }
    return call;
  });
}

type TurnCompletedEvent = Extract<SessionStreamHandleEvent, { type: 'session:turn_completed' }>;

/** An approval card opened: start the wait clock (idempotent while one is already open). */
export function approvalOpened(state: SessionViewState, nowMs: number): SessionViewState {
  return state.approvalSinceMs === undefined ? { ...state, approvalSinceMs: nowMs } : state;
}

/** The person answered the continue checkpoint "stop" after `rounds` tool rounds (ADR-0136 §2): remember it for the turn's summary. */
export function checkpointStopped(state: SessionViewState, rounds: number): SessionViewState {
  return { ...state, checkpointStopRounds: rounds };
}

/** The card closed (answered, aborted or sealed): fold the wait into the turn's total and stop the clock. */
export function approvalClosed(state: SessionViewState, nowMs: number): SessionViewState {
  if (state.approvalSinceMs === undefined) return state;
  const waited = Math.max(0, nowMs - state.approvalSinceMs);
  return {
    ...state,
    approvalWaitMs: state.approvalWaitMs + (Number.isFinite(waited) ? waited : 0),
    approvalSinceMs: undefined,
  };
}

/** Tools with at least one failed call this turn, in first-failure order and bounded in number. */
function failedToolCounts(
  calls: readonly ToolCallView[],
): readonly { readonly toolId: string; readonly count: number }[] {
  const counts = new Map<string, number>();
  for (const call of calls) {
    if (
      !call.resolved ||
      call.success !== false ||
      ((call.webLimit || call.searchSkipped) && call.outcome === 'denied')
    )
      continue;
    if (counts.has(call.toolId) || counts.size < 6)
      counts.set(call.toolId, (counts.get(call.toolId) ?? 0) + 1);
  }
  return [...counts].map(([toolId, count]) => ({ toolId, count }));
}

function reduceTurnCompleted(
  base: SessionViewState,
  event: TurnCompletedEvent & Pick<TurnSummary, 'incomplete'>,
  stage?: TurnStage,
  advice?: TurnSummary['advice'],
): SessionViewState {
  // The engine uses the same code for within-turn stops. Recognize its fixed admission
  // diagnostic precisely and project only the bounded number, never the diagnostic text.
  const capMatch =
    event.error?.code === 'turn_limit' && base.checkpointStopRounds === undefined
      ? /^session reached its hard cap of ([1-9]\d{0,2}|1000) turns$/u.exec(event.error.message)
      : null;
  const sessionTurnCap = capMatch === null ? undefined : Number(capMatch[1]);
  const turnMetadata = () => {
    // A finite, non-negative duration only — guard against a NaN from an unparseable timestamp so a NaN can
    // never reach `durationMs` (and `formatDuration`), keeping the `durationMs?: number` contract strict.
    const rawDuration =
      base.turnStartedAtMs === undefined
        ? Number.NaN
        : Date.parse(event.timestamp) - base.turnStartedAtMs;
    const durationMs = Number.isFinite(rawDuration) && rawDuration >= 0 ? rawDuration : undefined;
    // A completed turn identifies its producer even if incomplete usage
    // suppressed cost:updated. Older events fall back to the latest recorded call.
    const producer =
      event.error === undefined && event.stopReason !== 'aborted'
        ? (event.tokensUsed.model ?? base.activeTurnModel)
        : base.activeTurnModel;
    const attributedModel = producer !== base.model ? producer : undefined;
    return { durationMs, attributedModel };
  };
  const { durationMs, attributedModel } = turnMetadata();
  const toolHistory = () => {
    const failedTools = failedToolCounts(base.liveToolCalls);
    // A mandate may deny a batch before any live dispatch. Keep only counts.
    const denied =
      event.toolHistory?.reduce(
        (count, pair) => count + Number(pair.result.outcome === 'denied'),
        0,
      ) ?? 0;
    const visibleDenied = denied
      ? base.liveToolCalls.reduce((count, call) => count + Number(call.outcome === 'denied'), 0)
      : 0;
    const skipped =
      denied > visibleDenied
        ? base.liveToolCalls.filter(
            (call) => call.outcome === 'denied' && (call.searchSkipped || call.webLimit),
          ).length
        : 0;
    const lastCall = base.liveToolCalls.at(-1);
    const exhaustedWeb =
      event.error?.code === 'tool_failed' &&
      (event.toolStop?.limit === 'corrections_disabled' ||
        event.toolStop?.limit === 'correction_limit') &&
      event.toolStop.refusal === undefined &&
      lastCall?.outcome === 'denied'
        ? lastCall.webLimit
        : undefined;
    return { failedTools, denied, visibleDenied, skipped, exhaustedWeb };
  };
  const { failedTools, denied, visibleDenied, skipped, exhaustedWeb } = toolHistory();
  const turnSummary = (): TurnSummary => {
    const receipt = () => ({
      ...(base.turnCacheUsage.read > 0 || base.turnCacheUsage.written > 0
        ? { cache: base.turnCacheUsage }
        : {}),
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(attributedModel === undefined ? {} : { model: attributedModel }),
      ...(event.error?.code === 'turn_limit' && base.checkpointStopRounds !== undefined
        ? { stoppedAtCheckpoint: base.checkpointStopRounds }
        : {}),
      ...(sessionTurnCap === undefined ? {} : { sessionTurnCap }),
      ...(event.error === undefined
        ? {}
        : { errorCode: event.error.code, errorMessage: event.error.message }),
    });
    const summary: TurnSummary = {
      ...(event.interruption?.responseLimit && {
        responseLimit: event.interruption.responseLimit,
        earlier: replyProgress(event),
      }),
      ...(event.error && advice ? { advice } : {}),
      ...(stage && (event.error || event.stopReason === 'aborted')
        ? { recovery: stoppedTurn(event, stage, base.liveToolCalls) }
        : {}),
      ...(event.incomplete ? { incomplete: event.incomplete } : {}),
      ...(base.memoryPolicy === undefined ? {} : { memoryPolicy: base.memoryPolicy }),
      ...(denied > visibleDenied ? { deniedCalls: denied - skipped } : {}),
      toolsRan: base.liveToolCalls.length > 0 || (event.toolHistory?.length ?? 0) > 0,
      ...(failedTools.length === 0 ? {} : { failedTools }),
      ...(exhaustedWeb ? { exhaustedWeb } : {}),
      ...(event.toolStop && (event.error || event.stopReason === 'aborted')
        ? { toolStop: event.toolStop }
        : {}),
      ...(base.approvalWaitMs >= 1000 ? { waitedMs: base.approvalWaitMs } : {}),
      stopReason: event.stopReason,
      tokensUsed: { input: event.tokensUsed.input, output: event.tokensUsed.output },
      ...receipt(),
    };
    return summary;
  };
  const summary = turnSummary();
  // Bake from `turnText`, NOT `liveTokens`: the latter is the live region's 4000-char render budget, and baking from
  // it is what clipped every long answer before 2.6.F Step 6g. `turnText` carries the renderer's own bound — none, in
  // the full-screen viewport.
  const rawText = base.turnText;
  // Preserve the elision marker into the FINALIZED entry (2.5.H). A completed turn is rendered VERBATIM (ink
  // `<Static>` inline, the viewport in full-screen), so bake the marker in here — else a truncated answer would
  // silently lose its head the instant the turn completes. The durable session record (via the persister, from the
  // raw events) always keeps the FULL text; the marker says "this echo was shortened; see the record".
  const text = base.turnTextTruncated ? `…${rawText}` : rawText;
  const warning = event.error
    ? undefined
    : replyNotice(
        event.stopReason,
        base.turnTextTruncated || !!rawText.trim(),
        summary.toolsRan === true,
      );
  const completedTranscript = () => {
    if (warning && !rawText.trim() && !base.turnTextTruncated)
      return appendTranscript(base.transcript, { role: 'notice', text: warning, turn: summary });
    if (rawText.length > 0 || event.error !== undefined || event.stopReason === 'aborted') {
      const answered = appendTranscript(base.transcript, { role: 'assistant', text, summary });
      return warning ? appendTranscript(answered, { role: 'notice', text: warning }) : answered;
    }
    return base.transcript;
  };
  const transcript = completedTranscript();
  return {
    ...base,
    status: 'idle',
    // A completed turn is never mid-compaction (auto-compaction runs AFTER this event, re-setting `compacting`
    // via its own session:compacting); clear it so the flag never straddles a turn boundary.
    compacting: false,
    turnCount: base.turnCount + 1,
    warnings: afterBusy(base),
    ...(sessionTurnCap === undefined ? {} : { sessionTurnCap }),
    // Record the just-completed turn's input tokens (ADR-0062 §7) — the footer fullness numerator. SKIP a
    // ZERO-input turn: a pre-egress budget/hard-cap block or an Esc-abort emits `{input:0}` (EA2 carries real
    // usage only when a provider engaged), so `...base` keeps the last FAITHFUL value instead of flashing
    // "0% ctx" (an empty window) exactly when the window is actually full. A real turn (>0) overrides it.
    ...(event.tokensUsed.input > 0 ? { lastInputTokens: event.tokensUsed.input } : {}),
    liveTokens: '',
    liveTokensTruncated: false,
    turnText: '',
    turnTextTruncated: false,
    liveReasoning: '',
    liveReasoningTruncated: false,
    liveToolCalls: [],
    fileActionDenied: false,
    activeTurnModel: undefined,
    turnCacheUsage: NO_TURN_CACHE_USAGE,
    turnStartedAtMs: undefined,
    approvalWaitMs: 0,
    approvalSinceMs: undefined,
    checkpointStopRounds: undefined,
    transcript,
  };
}

/** In-process lifecycle is the sole source of engine-call correlation; public events have no call id. */
export function commandOutcome(event: Extract<ToolLiveEvent, { phase: 'completed' }>) {
  const execution = event.commandExecution;
  return event.outcome === 'success' &&
    execution &&
    execution.route !== 'blocked' &&
    execution.exitCode !== 0
    ? 'failure'
    : event.outcome;
}
export function reduceToolLiveEvent(
  state: SessionViewState,
  event: ToolLiveEvent,
  observation?: Pick<ToolCallView, 'pageExcerpt' | 'keyedSearch' | 'guidedSearch' | 'webLimit'>,
  reviewed = false,
): SessionViewState {
  if (event.phase === 'started') {
    const transcript =
      state.turnText.length === 0
        ? state.transcript
        : appendTranscript(state.transcript, {
            role: 'assistant',
            text: (state.turnTextTruncated ? '…' : '') + state.turnText,
          });
    return {
      ...state,
      liveObserver: true,
      transcript,
      turnText: '',
      turnTextTruncated: false,
      liveTokens: '',
      liveTokensTruncated: false,
      liveToolCalls: pushBounded(
        state.liveObserver === true ? state.liveToolCalls : [],
        { id: event.callId, toolId: event.toolId, resolved: false },
        MAX_LIVE_TOOL_CALLS,
      ),
    };
  }
  if (event.phase !== 'completed') return state;
  const call = state.liveToolCalls.find((entry) => entry.id === event.callId && !entry.resolved);
  if (call === undefined || call.resolved) return state;
  // Cancellation during approval or journal preparation precedes source collection.
  const keyedSearch =
    observation?.keyedSearch ??
    (event.networkNotSent && call.toolId === 'web_search' ? 'not-sent' : undefined);
  const webLimit = event.networkLimit ?? observation?.webLimit;
  const completed = {
    ...call,
    resolved: true,
    outcome: commandOutcome(event),
    ...(event.commandExecution ? { commandExecution: event.commandExecution } : {}),
    ...(event.writeOutcome ? { writeOutcome: event.writeOutcome } : {}),
    success: commandOutcome(event) === 'success',
    ...(event.undoUncovered ? { undoUncovered: event.undoUncovered } : {}),
    ...(reviewed ? { reviewed: true as const } : {}),
    ...(event.workflowStatus ? { workflowStatus: event.workflowStatus } : {}),
    ...(event.workflowCause ? { workflowCause: event.workflowCause } : {}),
    ...(webLimit ? { webLimit } : {}),
    ...(event.searchSkipped ? { searchSkipped: true as const } : {}),
    ...(observation?.pageExcerpt ? { pageExcerpt: true as const } : {}),
    ...(observation?.guidedSearch ? { guidedSearch: observation.guidedSearch } : {}),
    ...(keyedSearch ? { keyedSearch } : {}),
    ...(event.networkNotSent && !keyedSearch && event.outcome === 'failure'
      ? { networkNotSent: true as const }
      : {}),
  };
  return {
    ...state,
    fileActionDenied:
      state.fileActionDenied === true ||
      event.writeOutcome === 'declined' ||
      (event.outcome === 'denied' &&
        (call.toolId === 'make_directory' ||
          call.toolId === 'write_file' ||
          call.toolId === 'edit_file')),
    liveToolCalls: state.liveToolCalls.map((entry) => (entry === call ? completed : entry)),
    transcript:
      call.launch === 'accepted' && completed.success
        ? state.transcript
        : appendTranscript(state.transcript, { role: 'tools', text: '', calls: [completed] }),
  };
}
