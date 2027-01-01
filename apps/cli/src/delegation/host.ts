import { SingleRead } from './single-read.js';
import { USAGE_HOLD } from '../render/usage-summary.js';
import { SiblingWaits, type WaitTarget, type WaitMember } from './sibling-wait.js';
import {
  changedReview,
  reviewLifetime,
  reviewDestinations,
  type OperatorRequest,
  type WorkerReview,
} from './operator-request.js';
import { directLaunchHeld } from './review-cost.js';
import { incident, classified } from '../diagnostics/source.js';
import { observeStream } from '../diagnostics/stream.js';
import { inspectRoutes, type WorkerChoices, type WorkerRoute } from './worker-choices.js';
import {
  observeDelivery,
  ReportHistory,
  watchReturn,
  returnWindow,
  type ReturnWatch,
} from './report-history.js';
import { questionCurrent } from '../chat/question-lifetime.js';
import { AgentRetention } from './agent-retention.js';
import { isDeepStrictEqual } from 'node:util';
import { redactSecretShapedText } from '@relavium/core';
import {
  DelegationResultSchema,
  DELEGABLE_READ_TOOLS,
  DELEGATION_CHILD_TOOLS,
  DELEGATION_DEFAULT_MAX_ACTIVE,
  DELEGATION_DEFAULT_MAX_DEPTH,
  DELEGATION_MAX_PENDING,
  DELEGATION_NOTE_MAX_CHARS,
  DELEGATION_RESULT_MAX_CHARS,
  DELEGATION_WORKER_TIMEOUT_MS,
  isDelegableReadTool,
  isUsageCoverageComplete,
  ownAnswerIssue,
  type Agent,
  type DelegatedAgentSummary,
  type DelegatedTaskInput,
  type DelegationControl,
  type ModelInquiry,
  type DelegationGrant,
  type DelegationLaunch,
  type DelegationReceipt,
  type DelegationResult,
  type DelegationSaveDestination,
  type DelegationSaveResult,
  type DelegationSnapshot,
  type DelegationSource,
  type DelegationStatus,
  type DelegationTranscriptEntry,
  type EphemeralAgentSpec,
  type ReasoningEffort,
  type SessionStopReason,
} from '@relavium/shared';
import type {
  AgentDefinition,
  AskUserAnswer,
  AskUserDelegate,
  AskUserRequest,
  AskUserQuestionAnswer,
  SessionStreamHandleEvent,
  SessionTurnPolicy,
} from '@relavium/core';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { ProviderResolver } from '../engine/providers.js';
import { reasoningFacts, type ReasoningFacts } from '../chat/effort-notice.js';
import { hasRelayTools } from '../chat/assignment-support.js';
import type { LiveEvidence } from '../chat/live-evidence.js';
import type { ChatMode } from '../chat/chat-mode.js';
import { CliError } from '../process/cli-error.js';
import { deliveryLabel, type WorkerDeliveryUpdate } from '../chat/session-activity.js';
import {
  relayMessage,
  returnsAllAnswers,
  RETURN_ALL_ANSWERS,
  workerBatch,
  returnOrigin,
  workerData,
  type Frame,
} from './delivery-batch.js';
import { WorkerProjection, type ActivityWorker, type WorkerActivity } from './worker-activity.js';
import { retireWorkerReferences } from './worker-references.js';
import { displayText } from './worker-assignment.js';
import { describeGrant, workerBoundaries } from './grant.js';
import {
  createDelegationPort,
  type DelegationDelegates,
  type LaunchObservation,
  type NestedProgress,
  type PendingToolRead,
} from './port.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import {
  buildEphemeralAgent,
  clampCatalogAgent,
  listDelegableAgents,
  normalizeDelegatedTask,
  renderDelegatedTask,
  renderFollowUp,
  resolveCatalogAgent,
  saveDelegatedDefinition,
  type SaveDefinitionResult,
} from './catalog.js';

/**
 * The slice of a built child session the delegation host consumes. A real `BuiltChatSession` satisfies it
 * structurally; a test supplies a tiny fake without constructing the whole chat host.
 */
export interface DelegatedChildSession {
  readonly bindWorkerUsage?: (
    workerId: string,
    assignment: () => number,
    parent?: import('@relavium/db').SessionChildOwner,
  ) => import('@relavium/db').SessionChildOwner | undefined;
  readonly workerConnection?: import('../providers/route-spending.js').WorkerConnection | undefined;
  readonly sessionId?: string;
  readonly liveEvidence?: LiveEvidence;
  readonly session: {
    readonly start: () => void;
    readonly sendMessage: (
      text: string,
      options?: undefined,
      evidence?: ReturnType<LiveEvidence['automatic']>,
    ) => Promise<void>;
    readonly lastRequestComposition?: () => unknown;
    readonly canContinueRecipient?: () => boolean;
    readonly captureRecipientCheck?: import('@relavium/core').AgentSession['captureRecipientCheck'];
    readonly conversationVisibility?: import('@relavium/core').AgentSession['conversationVisibility'];
    readonly retainedConversation?: import('@relavium/core').AgentSession['retainedConversation'];
    readonly completedTurnCount?: number;
    readonly turnLimits?: { readonly max_turns: number | undefined };
    readonly setTurnPolicy: (policy: SessionTurnPolicy) => void;
    readonly cancel: () => void;
  };
  readonly handle: {
    readonly subscribe: (listener: (event: SessionStreamHandleEvent) => void) => () => void;
  };
  readonly whenHostSafeToClose?: (() => Promise<void>) | undefined;
  readonly closeMcp?: (() => Promise<void>) | undefined;
  readonly closeOutputStore?: (() => Promise<void>) | undefined;
  /** The tools the built child actually offers (a real `BuiltChatSession` has this; a test fake may omit it). */
  readonly wiredTools?: readonly string[];
  readonly context?: { readonly modelDeployment?: ReviewedModelDeployment | undefined };
}

/** The child-session builder a host injects. It receives the already-clamped agent and must create a fresh session. */
export type DelegationSessionFactory = (
  agent: AgentDefinition,
  options: {
    readonly singleRead?: SingleRead;
    readonly maxCostMicrocents: number | undefined;
    readonly modelDeployment?: ReviewedModelDeployment;
    readonly onListenerError: (note: string) => void;
    /** The child's relay for `ask_user`; absent ⇒ the tool is not offered. */
    readonly askUser?: AskUserDelegate;
    /** The child's own delegation delegates; absent ⇒ it may not start workers. */
    readonly delegation?: import('./port.js').DelegationDelegates;
  },
) => Promise<DelegatedChildSession>;

export interface DelegationHostOptions {
  readonly choices?: WorkerChoices | undefined;
  readonly inheritedTask?: boolean;
  readonly inheritedLimit?: WorkerChoices['inheritedEffort'] | undefined;
  readonly inheritedRoute?: WorkerRoute | undefined;
  readonly ownerSessionId: string;
  readonly cwd: string;
  readonly projectConfigDir: string | undefined;
  readonly homeDir: string;
  readonly parentAgent: Agent;
  /** A live operator-selected effort for specialists that share the parent's route. */
  readonly parentReasoningEffort?: () => ReasoningEffort | undefined;
  readonly parentCurrent?: (inspect?: ReturnType<typeof inspectRoutes>) => boolean;
  readonly parentDeployment?: ReviewedModelDeployment | undefined;
  /** The tool ids the parent may actually offer this turn; every child grant is intersected with this. */
  readonly parentTools: readonly string[];
  /** The most workers this host may have live at once; `0` is unlimited, absent is the maintained default 20. */
  readonly maxActive?: number;
  /** The per-worker cost cap; absent/0 means the worker has no separate slice. */
  readonly childMaxCostMicrocents?: number;
  /** The per-worker token cap, checked before each turn after the first. Absent/0 ⇒ none. */
  readonly childMaxTotalTokens?: number;
  readonly parentMaxCostMicrocents: number | undefined;
  readonly parentCostWarn?: boolean;
  /** The root chat's realized spend now, read by the root's launch gate. */
  readonly parentCostMicrocents: () => number;
  readonly parentIncludesWorkers?: boolean;
  readonly usageStopped?: () => boolean;
  /** The current chat mode, used only to refuse a personal-library keep in plan mode. */
  readonly mode: () => ChatMode;
  readonly route: () => { readonly provider: Agent['provider']; readonly model: string };
  /** Required only for a personal-library save; a project save does not resolve a provider. */
  readonly providers?: ProviderResolver;
  readonly buildSession: DelegationSessionFactory;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly assertAdmitting: () => void;
  /** Called when one worker settles. The surface batches and delivers the result to the parent model. */
  readonly onSettled: (worker: DelegatedOutcome) => void;
  /** Every settled worker, delivered or stopped, for the session's bounded `/activity` history. */
  readonly onSettledActivity?: (
    worker: DelegatedOutcome & { readonly activity: ActivityWorker },
  ) => void;
  /** A complete tool return to the immediate parent. No provider dispatch or durable write implied. */
  readonly onDelivery?: (update: WorkerDeliveryUpdate) => void;
  readonly onToolRead?: (read: {
    readonly recipientSessionId: string;
    readonly workerId: string;
    readonly revision: number;
    readonly parentId?: string;
  }) => void;
  /** The owning renderer returns true only after matching its in-flight call. */
  readonly onLaunch?: (callId: string, launch: LaunchObservation) => boolean;
  readonly onNested?: (event: NestedProgress) => boolean;
  /** A short, secret-free notice for the live transcript. */
  readonly onProgress: (notice: string) => void;
  /** The parent's abort signal: every worker is stopped and closed when it fires. */
  readonly signal?: AbortSignal;
  /** A worker that has not settled in this long is failed and cancelled (default {@link DELEGATION_WORKER_TIMEOUT_MS}). */
  readonly workerTimeoutMs?: number;
  /**
   * A worker asked a question only a person can answer. The host relays it to the parent model, which asks the
   * person through its own `ask_user` and answers with `delegation_control {action:'answer'}`. Absent ⇒ the child
   * is not offered `ask_user`.
   */
  readonly onQuestion?: (question: DelegatedQuestion) => void;
  /** How long a worker waits for an answer before it continues as if the person skipped (default 10 minutes). */
  readonly questionTimeoutMs?: number;
  /** This host's depth: 0 for the chat, 1 for its workers, 2 for theirs. */
  readonly depth?: number;
  /** The deepest level allowed; a host at this depth grants no delegation tools. */
  readonly maxDepth?: number;
  /** The tree's shared live-worker counter; root hosts create one and pass it to nested hosts. */
  readonly tree?: DelegationTree;
  /** Called on any worker state change, so a nested host can wake the parent's drain wait. */
  readonly onStateChange?: () => void;
}

type DelegationAbortSignal = import('@relavium/shared').AbortSignalLike;

/** A question relayed from a child to the model that owns it. */
export interface DelegatedQuestion {
  readonly worker: DelegationSnapshot;
  readonly request: AskUserRequest;
}

/** The shared ceiling across a root chat and every nested host below it. */
export class DelegationTree {
  readonly retention = new AgentRetention();
  readonly reports = new ReportHistory(this.retention);
  #cleanup = 0;
  closing(owner: object, charge: number) {
    // An already-running agent can finish while every pin is owned.
    // Keep its resources charged and refuse admission until they join.
    if (this.retention.hold(owner, charge, () => {}))
      return () => {
        this.retention.take(owner);
      };
    this.#cleanup++;
    return () => {
      this.#cleanup--;
    };
  }
  get cleanupFull() {
    return this.#cleanup > 0;
  }
  #active = 0;
  #spendMicrocents = 0;
  readonly #maxActive: number;

  constructor(maxActive: number) {
    this.#maxActive = maxActive;
  }

  admit(): boolean {
    if (this.cleanupFull) return false;
    if (this.#maxActive > 0 && this.#active >= this.#maxActive) return false;
    this.#active += 1;
    return true;
  }

  release(): void {
    if (this.#active > 0) this.#active -= 1;
  }

  /** One worker's cumulative charge, folded once into the tree's shared spend. */
  recordSpend(deltaMicrocents: number): void {
    if (Number.isSafeInteger(deltaMicrocents) && deltaMicrocents > 0)
      this.#spendMicrocents += deltaMicrocents;
  }

  get active(): number {
    return this.#active;
  }

  /** Shared live limit only. No slot is reserved by observing it. */
  get freeSlots() {
    return this.#maxActive > 0 ? Math.max(0, this.#maxActive - this.#active) : 'uncapped';
  }

  get spendMicrocents(): number {
    return this.#spendMicrocents;
  }
}

/** The result of one settled worker, carrying its snapshot and the bounded text the parent may read. */
export interface DelegatedOutcome {
  /** Host-owned for this live return only. Never inferred from the result text. */
  readonly singleRead?: true;
  readonly revision?: number;
  readonly worker: DelegationSnapshot;
  readonly result: string | undefined;
  readonly truncated: boolean;
}

type TurnDisposition =
  | { readonly status: 'completed'; readonly result: string; readonly truncated: boolean }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'stopped' };

interface PendingQuestion {
  /** A second indistinguishable question retires existing display matches. */
  binding: AbortController;
  rejected: boolean;
  readonly current: () => boolean;
  readonly expires: number | undefined;
  readonly request: AskUserRequest;
  readonly resolve: (answer: AskUserAnswer) => void;
  readonly reject: (cause: Error) => void;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
  readonly cleanup: () => void;
}

interface ChildFrame {
  readonly delivery: DelegatedOutcome | DelegatedQuestion;
}

interface HandoffSource {
  readonly id: string;
  readonly revision: number;
}
// Catalog agents may use a different account from their parent without
// a WorkerRoute. Once released, keep only comparison capabilities.
function catalogSourceCurrent(worker: Worker) {
  if (worker.source !== 'catalog') return true;
  try {
    const built = worker.built;
    // Only dispatched occurrences are sources. The primary may still be
    // pending on its first request, or a fallback may be the sole author.
    return built
      ? built.session.canContinueRecipient?.() !== false
      : worker.sourceCurrent?.() !== false;
  } catch {
    return false;
  }
}

interface QueuedOperatorMessage {
  readonly until: number;
  readonly admitted: number;
  readonly expires: number;
  readonly current: () => boolean;
}

interface LaunchInput {
  readonly operatorCurrent?: () => boolean;
  readonly requestedEffort?: ReasoningEffort;
  readonly handoff?: HandoffSource;
  readonly callId: string | undefined;
  readonly agent: AgentDefinition;
  readonly source: DelegationSource;
  readonly name: string;
  readonly task: DelegatedTaskInput;
  readonly selection?: WorkerRoute;
  readonly isolated?: true;
  readonly singleRead?: SingleRead;
  readonly role?: string;
  readonly requested: readonly string[] | undefined;
  readonly omitted: readonly string[];
}

interface Worker {
  sourceCurrent?: () => boolean;
  readonly handoff?: HandoffSource;
  readonly disclosures: Set<string>;
  readonly access: object;
  readonly taskOnly: boolean;
  retained?: (inspect?: ReturnType<typeof inspectRoutes>) => boolean;
  approvedRevision?: number;
  releaseFacts?: () => void;
  unlinkFacts?: () => void;
  unlinkRenewal?: () => void;
  reviews?: Set<object>;
  tracked?: true;
  selection?: WorkerRoute;
  unlinkChoice?: () => void;
  finalAttempts?: readonly import('./worker-activity.js').WorkerAttempt[];
  revision: number;
  turns: number;
  readonly turnModels: (string | undefined)[];
  calls: number;
  successes: number;
  errors: number;
  readonly displayTask: string;
  readonly displayName: string;
  readonly requestedEffort?: ReasoningEffort;
  readonly effortSource: 'catalog' | 'inherited' | 'review' | 'choice' | 'default';
  readonly grant: DelegationGrant;
  readonly reducedGrant: boolean;
  wiredTools?: string[];
  readonly id: string;
  readonly name: string;
  readonly agentId: string;
  readonly source: DelegationSource;
  taskSummary: string;
  readonly agent: AgentDefinition;
  readonly depth: number;
  /** The model-authored role, kept as DATA for the first user message (never the child's system prompt). */
  readonly role?: string;
  readonly isolated?: true;
  readonly singleRead?: SingleRead;
  readonly startedAt: number;
  waitingMs: number;
  idleMs: number;
  waitingSince?: number;
  status: DelegationStatus;
  built?: DelegatedChildSession;
  usageOwner?: import('@relavium/db').SessionChildOwner;
  unsubscribe?: () => void;
  endedAt?: number;
  result?: string;
  /** Only present if the original could not be safely clipped for the operator. */
  displayResult?: string;
  truncated: boolean;
  error?: string;
  costMicrocents: number;
  unpriced: boolean;
  usageComplete: boolean;
  readonly turnTokens: { input: number; output: number };
  readonly receipts: { input: number; output: number };
  steeringTimer?: ReturnType<typeof setTimeout>;
  readonly pending: {
    text: string;
    summary: string;
    additional: boolean;
    operator?: QueuedOperatorMessage;
  }[];
  assistantText: string;
  lastTurn?: TurnDisposition;
  timeout: ReturnType<typeof setTimeout> | undefined;
  /** The wall clock left when the worker was paused for a question; resumed, never reset to full. */
  timeoutRemainingMs?: number;
  timeoutStartedAt?: number;
  timeoutElapsedUntil?: number;
  question: PendingQuestion | undefined;
  questionRevision: number;
  /** The destination a completed save used, so a later save of the same worker answers with the SAME pair. */
  saved?: { readonly destination: DelegationSaveDestination; readonly path: string };
  /** The nested host under this worker, present only while depth remains. */
  nested?: DelegationHost;
  /** True between this worker's completed turn and its descendant subtree settling; never a public terminal. */
  settling?: boolean;
  /** A stop asked for the tree slot only once the provider call actually ends. */
  releaseWhenRunEnds?: boolean;
  /** Frames from this worker's own workers, waiting to be delivered at its next turn boundary. */
  childFrames: ChildFrame[];
  childAttempt?: {
    retired?: boolean;
    cancelled?: boolean;
    uncertain: boolean;
    response: 'finished' | 'interrupted' | 'unknown';
  };
  /** Frames evicted from the bounded queue; reported to the lead as a readable loss notice. */
  childFramesDropped: number;
  /** The operator-only chat flow, bounded; never model-facing and never durable. */
  readonly transcript: DelegationTranscriptEntry[];
  /**
   * The assistant entry this turn is currently streaming into, if any. Tokens coalesce ONLY into this entry;
   * a new turn (or a tool round-trip inside one) starts a new assistant entry instead of appending to the
   * previous turn's text.
   */
  assistantEntry?: DelegationTranscriptEntry | undefined;
  childWake?: { readonly promise: Promise<void>; readonly resolve: () => void };
  turnRunning: boolean;
  /** The child's whole asynchronous lifecycle, so close can join a cancellation rather than orphan it. */
  run?: Promise<void>;
  /** The parent MODEL has already received this result through `delegation_status`/`_control`. */
  modelRead: boolean;
  /** An id survives a follow-up. Only the current question or result may still reach the parent. */
  deliveryReceipt?: WorkerDeliveryUpdate;
  resultExpires?: number;
  returnDeadline?: ReturnWatch;
  deliveryInFlight?: true;
  currentDelivery?: DelegatedOutcome | DelegatedQuestion;
  summarized?: boolean;
  reopened?: true;
  settledOnce: boolean;
  treeReleased: boolean;
  readonly waiters: Set<() => void>;
}

function notifySettlement(worker: Worker) {
  const waiters = [...worker.waiters];
  worker.waiters.clear();
  for (const notify of waiters) notify();
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** How many descendant frames one worker may hold before the oldest is dropped. */
const DELEGATION_MAX_CHILD_FRAMES = 8;

/** The operator-only chat flow is bounded in entries and per-entry text. */
const DELEGATION_TRANSCRIPT_MAX_ENTRIES = 200;
const DELEGATION_TRANSCRIPT_MAX_TEXT = 4_000;

function transcriptText(text: string, max = DELEGATION_TRANSCRIPT_MAX_TEXT): string {
  if (text.length <= max) return text;
  const end = /[\ud800-\udbff]/u.test(text.charAt(max - 2)) ? max - 2 : max - 1;
  return text.slice(0, end) + '…';
}

function transcriptInput(value: unknown): string {
  try {
    return transcriptText(displayText(JSON.stringify(value) ?? ''), 2_000);
  } catch {
    return '';
  }
}

// A provider can end an otherwise successful stream without completing
// the answer. Preserve the partial text through the ordinary failure path.
// Capture and delivery clipping are separate limits on the host's copies.
const incompleteReply = {
  length: 'The worker reached its output limit. Review the unfinished assignment in Activity.',
  content_filter:
    'The provider stopped the worker reply with a content filter. Treat the report as incomplete.',
  error: 'A provider error ended the worker reply. Check Activity for any partial report.',
  tool_use: 'The worker ended with a tool request. Check Activity for unfinished work.',
  stop: undefined,
  aborted: undefined,
} satisfies Record<SessionStopReason, string | undefined>;

function boundedResult(text: string): { result: string; truncated: boolean } {
  if (text.length <= DELEGATION_RESULT_MAX_CHARS) return { result: text, truncated: false };
  return {
    result: `${text.slice(0, DELEGATION_RESULT_MAX_CHARS - 1)}…`,
    truncated: true,
  };
}

function summaryOf(task: string): string {
  const oneLine = task.replace(/\s+/gu, ' ').trim();
  return oneLine.length <= 280 ? oneLine : `${oneLine.slice(0, 279)}…`;
}

// The discovery page may outlive the prompt that supplied a name or
// instruction. Return only fixed topic hints. Keep the original in Activity.
function topicHint(text: string, fallback: string): string {
  const words = text
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => !/[\\/]/u.test(word))
    .join(' ');
  if (/\b(test|tests|testing|coverage|testler)\b/u.test(words)) return 'Tests';
  if (/\b(db|database|storage|migration|sql|veritabanı)\b/u.test(words)) return 'Storage';
  if (/\b(security|permissions|privacy|güvenlik)\b/u.test(words)) return 'Permissions and security';
  if (/\b(docs|documentation|readme|belge)\b/u.test(words)) return 'Documentation';
  if (/\b(speed|performance|latency|memory|performans)\b/u.test(words)) return 'Performance';
  if (/\b(ui|ux|interface|accessibility|arayüz)\b/u.test(words)) return 'Interface';
  if (/\b(types|typecheck|typescript)\b/u.test(words)) return 'Types';
  if (/\b(review|reviewer|audit|incele)\b/u.test(words)) return 'Review';
  if (/\b(verify|check|validate|doğrula)\b/u.test(words)) return 'Verification';
  return fallback;
}

function capacityNote(slots: DelegationTree['freeSlots'] | undefined) {
  if (slots === undefined) return '';
  if (slots === 'uncapped') return ' No live worker cap.';
  return ' Free live slots now ' + String(slots) + ' (not reserved).';
}

function launchNote(
  source: DelegationSource,
  omitted: readonly string[],
  grant: DelegationGrant,
  selected: boolean,
  singleRead: boolean,
  slots: DelegationTree['freeSlots'] | undefined,
): string {
  const inherited =
    source === 'ephemeral'
      ? 'The specialist inherits your primary provider and model.'
      : 'The worker uses the catalog agent’s model.';
  const prefix = selected ? 'This assignment uses the selected model and connection.' : inherited;
  const capacity = capacityNote(slots);
  const summary =
    prefix +
    capacity +
    (singleRead
      ? ' Single read required. If allowed, issue remaining starts before reading reports or ending this turn. Automatic returns cannot launch.'
      : ' Results arrive automatically.');
  if (omitted.length === 0) return summary;
  const detail = summary + ' Omitted ' + omitted.join(', ') + '.';
  return grant.unknown === 0 && detail.length <= DELEGATION_NOTE_MAX_CHARS
    ? detail
    : summary +
        ' Omitted ' +
        String(omitted.length) +
        (omitted.length === 1 ? ' tool.' : ' tools.');
}

function isSettled(status: DelegationStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'stopped';
}

function isTerminated(worker: Worker): boolean {
  return worker.status === 'stopped' || worker.status === 'failed';
}

function isCompleted(worker: Worker): boolean {
  return worker.status === 'completed';
}

/** ADR-0233. Each worker receives its own attempt receipts, including paid failed
 * summaries and late settlements. Turns and successful compactions overlap those
 * receipts and provide a lower bound. Show the known counts but hold capped work
 * until the receipts cover them in both directions. */
function workerUsage(worker: Worker) {
  const { turnTokens, receipts } = worker;
  const input = Math.max(turnTokens.input, receipts.input);
  const output = Math.max(turnTokens.output, receipts.output);
  const complete =
    worker.usageComplete &&
    receipts.input >= turnTokens.input &&
    receipts.output >= turnTokens.output &&
    [turnTokens.input, turnTokens.output, receipts.input, receipts.output, input + output].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    );
  return { tokens: { input, output }, complete };
}

const treeFull =
  'The delegation tree has reached its live-worker ceiling. This request did not start.';

function refusal(reason: string): { readonly status: 'refused'; readonly reason: string } {
  return { status: 'refused', reason };
}

function expectedReason(cause: unknown): string | undefined {
  if (cause instanceof CliError) return cause.message;
  return undefined;
}

/**
 * The one chat-owned delegation host for Phase 2.6.N. It launches catalog agents and ephemeral,
 * read-clamped specialists as independent `AgentSession`s, keeps their state, delivers their results to
 * the parent at a safe boundary, and answers the six delegate tools.
 *
 * Safety boundaries in this increment:
 * - every child grant is the intersection of the parent's offered tools and the read-only floor, plus
 *   child delegation tools while depth remains and a relayed `ask_user` when the host wired one;
 * - a child has no approval hook, notes/skills/undo/MCP or output store, so it cannot widen authority;
 * - depth and the live-worker ceiling are shared across the tree (`DelegationTree`);
 * - the parent's own cap and an optional per-child cap bound spend; a launch is refused near the cap;
 * - child definitions are never persisted until an explicit, approval-gated `save_agent`.
 */
export class DelegationHost {
  readonly #options: DelegationHostOptions;
  readonly #workers = new Map<string, Worker>();
  readonly #onAbort = (): void => void this.close();
  #costNoticeShown = false;
  readonly #depth: number;
  readonly #maxDepth: number;
  readonly #tree: DelegationTree;
  get workflowSlots() {
    return this.#tree;
  }
  #closed = false;
  #projection: WorkerProjection;
  readonly #waits: SiblingWaits;
  readonly #rootOperator?: WorkerActivity;
  #preserveReports = false;
  #parentId?: string;
  // Local provenance only. Keep classification off the receipt sent to the model.
  readonly #noSlot = new WeakSet<DelegationLaunch>();
  #parentPath?: string;
  #usageParent: import('@relavium/db').SessionChildOwner | undefined;
  #recipientSessionId: string | undefined;
  #closing?: Promise<void>;

  /** Only the root chat has this host handle. Child sessions receive the direct delegates. */
  get operator(): WorkerActivity {
    return this.#rootOperator ?? this.#projection.operator;
  }

  constructor(options: DelegationHostOptions) {
    this.#options = options;
    this.#recipientSessionId = options.ownerSessionId;
    this.#depth = options.depth ?? 0;
    this.#maxDepth = options.maxDepth ?? DELEGATION_DEFAULT_MAX_DEPTH;
    this.#tree =
      options.tree ?? new DelegationTree(options.maxActive ?? DELEGATION_DEFAULT_MAX_ACTIVE);
    this.#projection = new WorkerProjection(this.#tree.reports);
    this.#waits = new SiblingWaits(
      () => this.#options.now(),
      (target) => this.#captureWait(target),
      (line) => this.#options.onProgress(line),
    );
    if (!this.#depth)
      this.#rootOperator = Object.freeze({
        ...this.#projection.operator,
        wait: this.#waits.controls,
      });
    options.signal?.addEventListener('abort', this.#onAbort, { once: true });
  }

  #canRelay(): boolean {
    const { onQuestion, parentTools } = this.#options;
    return !!onQuestion && hasRelayTools(parentTools);
  }

  /** The tools a worker at the next depth may hold: reads always; delegation when another level remains; ask relay if wired. */
  #childAllowedTools(): readonly string[] {
    const childDepth = this.#depth + 1;
    return [
      ...DELEGABLE_READ_TOOLS,
      ...(childDepth < this.#maxDepth ? DELEGATION_CHILD_TOOLS : []),
      ...(this.#canRelay() ? ['ask_user'] : []),
    ];
  }

  #nestedProgress(event: NestedProgress): boolean {
    try {
      return this.#options.onNested?.(event) === true;
    } catch {
      // Presentation is advisory. Keep the original progress path available.
      return false;
    }
  }

  #observeLaunch(callId: string | undefined, launch: LaunchObservation): boolean {
    if (this.#depth !== 0 || !callId) return false;
    try {
      return this.#options.onLaunch?.(callId, launch) === true;
    } catch {
      // Advisory only. Restore ordinary progress if the renderer could not record the launch.
      return false;
    }
  }

  get delegates(): DelegationDelegates {
    const observeRefusal = async (
      callId: string | undefined,
      result: Promise<DelegationLaunch>,
    ) => {
      const launch = await result;
      if (launch.status === 'refused') {
        if (this.#parentPath === undefined) this.#observeLaunch(callId, launch);
        else
          this.#nestedProgress({
            status: 'refused',
            parent: this.#parentPath,
            atCapacity: this.#noSlot.has(launch),
          });
      }
      return launch;
    };
    return {
      observe: () => {
        const snapshot = new Map([...this.#workers].map(([id, worker]) => [id, worker.revision]));
        const observed = (id: string) =>
          !this.#closed && this.#workers.get(id)?.revision === snapshot.get(id)
            ? snapshot.get(id)
            : undefined;
        return Object.assign(observed, {
          all: () =>
            !this.#closed &&
            snapshot.size === this.#workers.size &&
            [...snapshot.keys()].every((id) => observed(id) !== undefined),
        });
      },
      questionOwner: (request, recipient, watch) => {
        if (this.#closed || recipient !== this.#recipientSessionId) return;
        // A repeated question is ambiguous. Never let the model pick the
        // recipient after the person supplied the answer.
        const matches = [...this.#workers.values()].filter((worker) => {
          const pending = this.#pendingQuestion(worker);
          return pending && isDeepStrictEqual(pending.request, request);
        });
        // Observe all matches even when no individual owner can be chosen.
        // The card becomes obsolete on the first change to this set.
        for (const match of matches) {
          if (match.question) watch?.(match.question.binding.signal);
        }
        const [worker] = matches;
        if (!worker || matches.length !== 1) return;
        const { question, id, questionRevision: revision } = worker;
        if (!question || !this.#visible(worker)) return;
        const { binding } = question;
        const current = () =>
          !this.#closed &&
          this.#visible(worker) &&
          this.#pendingQuestion(worker) === question &&
          question.binding === binding &&
          worker.questionRevision === revision &&
          recipient === this.#recipientSessionId;
        return {
          id,
          revision,
          current,
          skip: () => {
            if (current()) this.#clearQuestion(worker, 'skipped');
          },
        };
      },
      invokeAgent: (nodeId, input, callId) =>
        observeRefusal(callId, this.invokeCatalog(nodeId, input, callId)),
      listAgents: () => this.listAgents(),
      freshTask: async (target, callId) => {
        const original = this.#workers.get(target.id);
        if (
          this.#closed ||
          this.#depth !== 0 ||
          !target.current() ||
          !original?.settledOnce ||
          original.status !== 'completed' ||
          original.revision !== target.revision ||
          target.intent === 'continue'
        )
          return refusal('Selected worker unavailable.');
        const independent = target.intent === 'independent';
        if (!independent && !target.handoff) return refusal('Review the report before starting.');
        return observeRefusal(
          callId,
          this.delegateTask(
            {
              name: independent ? 'Independent reviewer' : 'Reviewer with handoff',
              task: target.instruction,
              tools: [...DELEGABLE_READ_TOOLS],
              ...(!independent && target.handoff ? { context: target.handoff } : {}),
            },
            callId,
            independent,
            independent ? undefined : { id: target.id, revision: target.revision },
          ),
        );
      },
      delegateTask: (spec, callId) => observeRefusal(callId, this.delegateTask(spec, callId)),
      delegationLookup: (view, page, inquiry, read) => this.lookup(view, page, read, inquiry),
      delegationStatus: (ids, waitMs, read) => this.status(ids, waitMs, read),
      delegationControl: (control, read) => this.control(control, read),
      saveAgent: (id, destination) => this.save(id, destination),
    };
  }

  get directProgress() {
    let ongoing = 0;
    for (const worker of this.#workers.values()) {
      if (!worker.settledOnce) ongoing++;
    }
    return { registered: this.#workers.size, ongoing };
  }

  /** Direct workers in admission order. Descendants belong only to the operator projection. */
  list(): readonly DelegationSnapshot[] {
    return [...this.#workers.values()].map((worker) => this.#activitySnapshot(worker));
  }

  /** The bounded result text of one worker, or a refusal. An operator read never consumes the model's copy. */
  result(id: string): DelegationResult {
    const worker = this.#workers.get(id);
    if (worker === undefined) return refusal(`No delegated worker has id '${id}'.`);
    return this.#read(worker);
  }

  /** The operator-only chat flow of one worker; a copy, never the live list. `delegation_status` never carries it. */
  transcript(id: string): readonly DelegationTranscriptEntry[] {
    const worker = this.#workers.get(id);
    return worker === undefined ? [] : worker.transcript.map((entry) => ({ ...entry }));
  }

  /** Whether the parent model already received this worker's current result in a tool call. */
  resultWasRead(id: string): boolean {
    return this.#workers.get(id)?.modelRead === true;
  }

  #parentEvidence: LiveEvidence | undefined;
  #disclosures() {
    const parent = this.#parentEvidence;
    if (!parent || parent.work.targeted) return [];
    return parent.grants.disclosures(parent.current());
  }
  #shared(ids: Iterable<string>, route?: WorkerRoute, check: object = {}, access?: object) {
    for (const id of ids) {
      const allowed = route
        ? route.receivesFacts(id, check)
        : this.#options.choices?.allowsDiscovery(id, 'delegate', 'inherit', check, access);
      if (!allowed) return false;
    }
    return true;
  }
  #handoffCurrent(handoff: HandoffSource | undefined, inspect = inspectRoutes()) {
    // Sources point only to older direct assignments. Check the actual
    // local revisions, independent of the now-closed review and draft.
    let remaining = this.#workers.size;
    while (handoff) {
      if (remaining-- <= 0) return false;
      const source = this.#workers.get(handoff.id);
      if (
        source?.revision !== handoff.revision ||
        !source.settledOnce ||
        !this.#usableReport(source) ||
        source.taskOnly ||
        !catalogSourceCurrent(source) ||
        (!!source.selection && !inspect(source.selection)) ||
        !this.#shared(source.disclosures, source.selection, inspect, source.access)
      )
        return false;
      handoff = source.handoff;
    }
    return true;
  }
  #authorized(worker: Worker, inspect = inspectRoutes()) {
    return (
      catalogSourceCurrent(worker) &&
      this.#handoffCurrent(worker.handoff, inspect) &&
      (worker.approvedRevision === worker.revision
        ? worker.retained?.(inspect) === true
        : this.#shared(worker.disclosures, worker.selection, inspect, worker.access))
    );
  }
  #visible(worker: Worker | undefined, inspect = inspectRoutes()) {
    return (
      !!worker &&
      this.#options.parentCurrent?.(inspect) !== false &&
      !(worker.settledOnce && worker.taskOnly) &&
      this.#authorized(worker, inspect) &&
      (!worker.selection || inspect(worker.selection))
    );
  }

  bindEvidence(binding: LiveEvidence) {
    this.#parentEvidence = binding;
    const tools = this.#options.parentTools;
    if (!this.#depth && tools.includes('delegate_task') && tools.includes('delegation_status')) {
      binding.bindDirectReads((id, revision) => {
        const worker = this.#workers.get(id);
        return !!worker?.singleRead && worker.settledOnce && worker.revision === revision;
      });
    }
    binding.grants.bind((entry, purpose, target, check) => {
      const inspect = inspectRoutes(check);
      if (this.#closed || this.#options.parentCurrent?.(inspect) === false) return false;
      if (entry.source === 'model-discovery') {
        const discoveryAllowed = () => {
          if (purpose === 'continue' && target) {
            const receiver = this.#workers.get(target);
            return (
              !!receiver &&
              receiver.source !== 'catalog' &&
              !receiver.taskOnly &&
              this.#visible(receiver, inspect) &&
              this.#shared([entry.id], receiver.selection, check, receiver.access)
            );
          }
          return this.#options.choices?.allowsDiscovery(entry.id, purpose, target, check) === true;
        };
        return discoveryAllowed();
      }
      if (purpose === 'delegate') return false;
      const worker = this.#workers.get(entry.id);
      if (!worker && entry.id) return false;
      const route = worker?.selection;
      if (worker && !this.#authorized(worker, inspect)) return false;
      if (purpose === 'continue')
        return (
          !!worker &&
          this.#visible(worker, inspect) &&
          entry.id === target &&
          entry.source !== 'worker-question'
        );
      if (purpose === 'handoff') return false;
      if (!worker) return true;
      // Even on a standing route, a historical question cannot become a
      // fresh prompt on the next, independently delivered frame.
      if (!worker.taskOnly && entry.source !== 'worker-question') return !route || inspect(route);
      if (purpose === 'summary') return false;
      const taskAllowed = () => {
        const relayCurrent = () => {
          if (entry.source === 'worker-question' || entry.source === 'worker-tool') {
            for (const [source, relay] of this.#relays)
              if (
                relay.worker === worker &&
                (entry.source === 'worker-question'
                  ? source.worker.questionRevision
                  : relay.revision) === entry.revision &&
                this.#resolved(source, inspect)
              )
                return true;
          }
          return false;
        };
        if (relayCurrent()) return true;
        if (entry.source === 'worker-question')
          return (
            !!this.#pendingQuestion(worker) &&
            !!worker.question &&
            !!worker.currentDelivery &&
            'request' in worker.currentDelivery &&
            worker.currentDelivery.request === worker.question.request &&
            worker.questionRevision === entry.revision &&
            (!route || inspect(route))
          );
        if (worker.revision !== entry.revision) return false;
        if (entry.source === 'worker-tool')
          return !worker.settledOnce && (!route || inspect(route));
        return !!worker.currentDelivery && this.isDeliveryPending(worker.currentDelivery, inspect);
      };
      return taskAllowed();
    });
  }

  // A successful answer clears the inbox immediately. Keep the exact
  // question admitted only for the rest of its own automatic turn.
  readonly #relays = new Map<
    DelegatedQuestion,
    { worker: Worker; revision: number; resolved: boolean }
  >();
  trackDeliveries(sources: readonly (DelegatedOutcome | DelegatedQuestion)[]) {
    const check = {};
    for (const source of sources) {
      if (!('request' in source) || !this.isDeliveryPending(source, check)) continue;
      const worker = this.#workers.get(source.worker.id);
      if (worker) this.#relays.set(source, { worker, revision: worker.revision, resolved: false });
    }
    return {
      current: (projection: object = {}) =>
        sources.every(
          (source) =>
            this.isDeliveryPending(source, projection) ||
            ('request' in source && this.#resolved(source, inspectRoutes(projection))),
        ),
      end: () => {
        for (const source of sources) if ('request' in source) this.#relays.delete(source);
      },
    };
  }
  #resolved(source: DelegatedQuestion, inspect: ReturnType<typeof inspectRoutes>) {
    const relay = this.#relays.get(source);
    if (!relay?.resolved || this.#closed) return false;
    const { worker, revision } = relay;
    return (
      this.#workers.get(worker.id) === worker &&
      worker.revision === revision &&
      !isTerminated(worker) &&
      worker.selection?.returns(inspect) !== false &&
      this.#authorized(worker, inspect)
    );
  }
  /** Recheck the original callback object at the turn boundary, even if the worker reopened. */
  isDeliveryPending(delivery: DelegatedOutcome | DelegatedQuestion, check: object = {}): boolean {
    const inspect = inspectRoutes(check);
    const worker = this.#workers.get(delivery.worker.id);
    if (!worker || this.#closed) return false;
    if (
      this.#options.parentCurrent?.(inspect) === false ||
      !this.#authorized(worker, inspect) ||
      (worker.selection && !worker.selection.returns(inspect))
    ) {
      if (!('request' in delivery)) {
        if (worker.currentDelivery === delivery)
          this.recordDelivery(delivery, { state: worker.deliveryInFlight ? 'unknown' : 'dropped' });
        else this.#tree.reports.withdraw(delivery);
      }
      return false;
    }
    if (worker.currentDelivery !== delivery)
      return !('request' in delivery) && this.#tree.reports.pending(delivery, this.#options.now());
    if ('request' in delivery && !this.#pendingQuestion(worker)) return false;
    if (worker.returnDeadline && !worker.returnDeadline.current(this.#options.now())) {
      this.#expireReturn(worker);
      return false;
    }
    return true;
  }

  deliveryRevision(source: DelegatedOutcome | DelegatedQuestion, check?: object) {
    if (!this.isDeliveryPending(source, check)) return;
    if (!('request' in source) && source.revision !== undefined) return source.revision;
    return this.#workers.get(source.worker.id)?.revision;
  }

  /** A status read can suppress a queued result, never erase an invocation. */
  beginDelivery(source: DelegatedOutcome | DelegatedQuestion): void {
    if ('request' in source) return;
    const worker = this.#workers.get(source.worker.id);
    if (worker?.currentDelivery === source) {
      if (worker.returnDeadline && !worker.returnDeadline.current(this.#options.now())) {
        this.#expireReturn(worker);
        return;
      }
      worker.deliveryInFlight = true;
      this.#waits.changed(worker.id);
    } else if (worker) this.#tree.reports.begin(source, this.#options.now());
  }

  delivery(id: string, revision: number) {
    const worker = this.#workers.get(id);
    const label = this.operator.delivery?.(id, revision);
    if (this.#closed || worker?.revision !== revision || !worker.deliveryReceipt || !label)
      return undefined;
    return { label, state: worker.deliveryReceipt.state, toolRead: worker.modelRead };
  }

  #recordDelivery(
    worker: Worker,
    next?: Omit<WorkerDeliveryUpdate, 'id' | 'revision' | 'parentId' | 'toolRead'>,
  ): void {
    const { id, revision } = worker;
    // A terminal receipt can only gain evidence that this same revision
    // was also returned by a tool. A stale callback cannot change its state.
    const prior = worker.deliveryReceipt;
    if (next && prior && prior.state !== 'ready' && prior.state !== 'paused') return;
    const details = next ?? prior;
    if (!details) return;
    const update = {
      ...details,
      ...(worker.modelRead ? { toolRead: true as const } : {}),
      id,
      revision,
      ...(this.#parentId === undefined ? {} : { parentId: this.#parentId }),
    };
    const warning =
      details.state === 'paused' ||
      details.state === 'unknown' ||
      details.state === 'dropped' ||
      details.clipped === true ||
      details.response === 'interrupted' ||
      (details.frame === 'missing' && this.#parentId === undefined);
    worker.deliveryReceipt = update;
    this.#waits.changed(worker.id);
    if (!this.#projection.recordDelivery(id, revision, deliveryLabel(update), warning)) return;
    if (next) observeDelivery(details, this.#parentId === undefined);
    try {
      this.#options.onDelivery?.(update);
    } catch {
      this.#cleanupNotice('Worker delivery could not be recorded.');
    }
  }

  recordDelivery(
    source: DelegatedOutcome | DelegatedQuestion,
    details: Omit<WorkerDeliveryUpdate, 'id' | 'revision' | 'parentId'>,
  ): void {
    const worker = this.#workers.get(source.worker.id);
    if (!worker) return;
    if ('request' in source) {
      // A delayed overflow callback cannot retire a successor question.
      if (details.state === 'dropped' && worker.currentDelivery === source)
        this.#clearQuestion(worker, 'unavailable');
      return;
    }
    if (worker.currentDelivery !== source)
      return this.#tree.reports.record(source, details, this.#options.now(), this.#parentId);
    if (worker.returnDeadline && !worker.returnDeadline.current(this.#options.now()))
      details = { state: worker.deliveryInFlight ? 'unknown' : 'dropped' };
    delete worker.deliveryInFlight;
    const unsent = details.state === 'ready' || details.state === 'paused';
    if (!unsent || worker.modelRead) {
      this.#tree.retention.take(source);
      this.#cancelDeadline(worker);
      delete worker.currentDelivery;
    }
    this.#recordDelivery(worker, unsent && worker.modelRead ? { state: 'returned' } : details);
    if (!worker.currentDelivery) this.#park(worker);
  }

  /** Stop one worker without closing the host; an operator action, not a model authority. */
  stop(id: string): boolean {
    const worker = this.#workers.get(id);
    if (worker === undefined) return false;
    return this.#stop(worker);
  }

  close(): Promise<void> {
    // A stop and an ancestor closing the same subtree must join the same cancellation.
    return (this.#closing ??= this.#close());
  }

  async #close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#waits.close();
    this.#options.signal?.removeEventListener('abort', this.#onAbort);
    const runs: Promise<void>[] = [];
    const closeWorker = (worker: Worker) => {
      if (worker.timeout !== undefined) clearTimeout(worker.timeout);
      if (this.#preserveReports && worker.nested) worker.nested.#preserveReports = true;
      this.#stop(worker);
      const pending = worker.currentDelivery;
      if (pending && !('request' in pending)) {
        // An ancestor may close before the next batch drains. A frame
        // already handed to the recipient may have left the process.
        this.recordDelivery(pending, { state: worker.deliveryInFlight ? 'unknown' : 'dropped' });
      }
      if (worker.nested !== undefined) runs.push(worker.nested.close());
      if (worker.run !== undefined) runs.push(worker.run);
      if (this.#preserveReports) {
        this.#tree.reports.releaseReturns(worker.id);
        if (this.#usableReport(worker)) this.#archive(worker, false);
      } else this.#tree.reports.close(worker.id);
      this.#dispose(worker);
    };
    for (const worker of this.#workers.values()) closeWorker(worker);
    if (this.#parentId === undefined) {
      this.#tree.reports.clear();
      this.#projection.clear();
    }
    if (runs.length === 0) return;
    // Cancellation is cooperative; a provider stream that ignores its abort must not hold the parent's
    // teardown hostage. The grace bound mirrors the Home's hosted-leg close posture.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled(runs),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 3_000);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async listAgents(): Promise<readonly DelegatedAgentSummary[]> {
    await Promise.resolve();
    try {
      return listDelegableAgents({
        cwd: this.#options.cwd,
        projectConfigDir: this.#options.projectConfigDir,
        homeDir: this.#options.homeDir,
      });
    } catch {
      this.#options.onProgress('The agent catalog could not be read.');
      throw classified(
        'invocation_refused',
        new CliError('invalid_invocation', 'The agent catalog could not be read.'),
      );
    }
  }

  async #unknownAgent(nodeId: string) {
    const available = (await this.listAgents()).map((entry) => entry.id);
    const suffix = available.length > 12 ? '…' : '';
    return refusal(
      available.length === 0
        ? `No catalog agent has id '${nodeId}', and this project has no agents. Use delegate_task for a one-off specialist.`
        : `No catalog agent has id '${nodeId}'. Available: ${available.slice(0, 12).join(', ')}${suffix}.`,
    );
  }
  /** Capture a single operator action. Never resolve an existing worker by name. */
  reviewOperator(request: OperatorRequest, allowed: () => boolean): WorkerReview | string {
    const { kind, target, text } = request;
    const options = this.#options;
    const required = kind === 'spawn' ? 'invoke_agent' : 'delegation_control';
    if (this.#depth || !options.parentTools.includes(required) || !allowed() || this.#closed)
      return 'This chat cannot send that worker request.';
    if (redactSourceExcerpt(text) !== text || looksLikeProviderKey(text))
      return 'Remove sensitive text before sending a worker request.';
    const started = options.now();
    const mode = options.mode();
    const until = performance.now() + reviewLifetime;
    let consumed = false;
    const permitted = () => {
      try {
        return (
          !this.#closed &&
          options.mode() === mode &&
          options.parentTools.includes(required) &&
          allowed()
        );
      } catch {
        return false;
      }
    };
    const active = () => {
      const now = options.now();
      return (
        now >= started && now - started < reviewLifetime && permitted() && performance.now() < until
      );
    };
    const once = (current: () => boolean, run: () => Promise<string>) => async () => {
      if (consumed) return changedReview;
      consumed = true;
      if (!active() || !current()) return changedReview;
      return run();
    };
    if (kind === 'spawn') {
      const resolve = () => {
        try {
          return resolveCatalogAgent(target, options);
        } catch {
          return undefined;
        }
      };
      const original = resolve();
      if (!original) return 'Catalog agent not found or unavailable. Check /workflows.';
      const definition = structuredClone(original);
      const clamped = clampCatalogAgent(
        definition,
        options.parentTools,
        definition.fallback_chain?.length ? DELEGABLE_READ_TOOLS : this.#childAllowedTools(),
      );
      const destination = reviewDestinations(options, clamped.agent);
      if (!destination) return 'Worker connection unavailable. Check Models.';
      const current = () => destination.current() && isDeepStrictEqual(definition, resolve());
      const task = normalizeDelegatedTask(text);
      const input: LaunchInput = {
        source: 'catalog',
        name: clamped.agent.name ?? clamped.agent.id,
        agent: clamped.agent,
        ...(clamped.agent.reasoning_effort
          ? { requestedEffort: clamped.agent.reasoning_effort }
          : {}),
        callId: undefined,
        requested: definition.tools ?? [],
        omitted: clamped.omittedTools,
        task,
        operatorCurrent: () => active() && current(),
      };
      return {
        details: ['Start ' + target, ...destination.details, 'Task · ' + text],
        confirm: once(current, async () => {
          const launch = await this.#launch(input);
          return launch.status === 'accepted'
            ? 'Starting ' + launch.worker.id + ' · /activity'
            : launch.reason;
        }),
      };
    }
    const worker = this.#workers.get(target);
    if (!worker || !this.#visible(worker)) return 'Choose a live direct worker by ID in /activity.';
    const refusal =
      this.#followUpRefusal(worker, false) ?? this.#followUpMessage(worker, text, false);
    if (refusal) return refusal.reason;
    if (worker.pending.length) return 'Wait for pending follow-ups to settle.';
    const revision = worker.revision;
    const running = worker.turnRunning;
    const destination = reviewDestinations(options, worker.agent);
    if (!destination) return 'Worker connection unavailable. Check Models.';
    const current = () =>
      this.#workers.get(target) === worker &&
      worker.revision === revision &&
      this.#visible(worker) &&
      destination.current();
    return {
      details: [
        (running ? 'Queue for ' : 'Continue ') + target + ' · revision ' + String(revision),
        ...(worker.source === 'catalog'
          ? ['Catalog agent · ' + worker.agent.id]
          : ['One-off worker']),
        'The worker keeps its previous context.',
        ...destination.details,
        'Message · ' + text,
      ],
      confirm: once(
        () => current() && worker.turnRunning === running && worker.pending.length === 0,
        () => {
          const admitted = options.now();
          const hold = {
            current: () => permitted() && current(),
            until: performance.now() + reviewLifetime,
            expires: admitted + reviewLifetime,
            admitted,
          };
          const result = this.#queueFollowUp(
            worker,
            { id: target, action: 'send', message: text, assignmentRevision: revision },
            false,
            undefined,
            hold,
          );
          return Promise.resolve(
            result.status === 'refused'
              ? result.reason
              : (running ? 'Queued for ' : 'Sent to ') + target + ' · /activity',
          );
        },
      ),
    };
  }

  async invokeCatalog(nodeId: string, input: unknown, callId?: string): Promise<DelegationLaunch> {
    try {
      const agent = resolveCatalogAgent(nodeId, {
        cwd: this.#options.cwd,
        projectConfigDir: this.#options.projectConfigDir,
        homeDir: this.#options.homeDir,
      });
      if (agent === undefined) return await this.#unknownAgent(nodeId);
      const clamped = clampCatalogAgent(
        agent,
        this.#options.parentTools,
        agent.fallback_chain?.length ? DELEGABLE_READ_TOOLS : this.#childAllowedTools(),
      );
      const task = normalizeDelegatedTask(input);
      const inherited = this.#options.inheritedRoute;
      if (
        this.#depth > 0 &&
        (clamped.agent.provider !== this.#options.parentAgent.provider ||
          clamped.agent.model !== this.#options.parentAgent.model ||
          clamped.agent.fallback_chain?.length)
      )
        return refusal('A nested worker must keep its immediate parent model and connection.');
      if (
        inherited?.effort &&
        clamped.agent.reasoning_effort &&
        inherited.effort !== clamped.agent.reasoning_effort
      )
        return refusal(
          'The catalog effort conflicts with the reviewed route. Choose a compatible agent.',
        );
      return await this.#launch({
        ...(clamped.agent.reasoning_effort
          ? { requestedEffort: clamped.agent.reasoning_effort }
          : {}),
        ...(inherited ? { selection: inherited } : {}),
        callId,
        agent: inherited?.effort
          ? { ...clamped.agent, reasoning_effort: inherited.effort }
          : clamped.agent,
        source: 'catalog',
        name: clamped.agent.name ?? clamped.agent.id,
        task,
        requested: agent.tools ?? [],
        omitted: clamped.omittedTools,
      });
    } catch (cause) {
      const reason = expectedReason(cause);
      if (reason !== undefined) return refusal(reason);
      throw cause;
    }
  }

  #proposeWorker(spec: EphemeralAgentSpec) {
    const choice =
      spec.choice ??
      (this.#depth === 0 && this.#options.choices?.inheritedLimit('worker')
        ? { key: 'inherit' }
        : undefined);
    return choice && this.#depth === 0
      ? this.#options.choices?.admit(
          choice,
          'worker',
          spec.tools === undefined || spec.tools.length > 0,
          {},
        )
      : undefined;
  }
  #workerParent(selection: WorkerRoute | undefined) {
    const inherited = this.#options.parentReasoningEffort?.();
    const parent = { ...this.#options.parentAgent };
    if (selection) {
      parent.provider = selection.provider;
      parent.model = selection.model;
      delete parent.reasoning_effort;
    }
    const effort =
      selection?.effort ??
      (this.#depth > 0 || !selection || selection.scope === 'inherited' ? inherited : undefined);
    if (effort !== undefined) parent.reasoning_effort = effort;
    return parent;
  }
  async delegateTask(
    spec: EphemeralAgentSpec,
    callId?: string,
    isolated = false,
    handoff?: HandoffSource,
  ): Promise<DelegationLaunch> {
    let claim: WorkerRoute | undefined;
    try {
      const tool = spec.tools?.[0];
      if (
        spec.single_read &&
        (spec.tools?.length !== 1 ||
          !tool ||
          !isDelegableReadTool(tool) ||
          !this.#options.parentTools.includes(tool))
      )
        return refusal('Choose exactly one permitted read tool for a single-read assignment.');
      const proposed = this.#proposeWorker(spec);
      if (spec.choice && !proposed)
        return refusal('The current host does not offer model selection.');
      if (proposed && 'reason' in proposed) return refusal(proposed.reason);
      claim = proposed;
      const selection = proposed ?? this.#options.inheritedRoute;
      const parent = this.#workerParent(selection);
      const built = buildEphemeralAgent({
        spec,
        parent,
        parentTools: this.#options.parentTools,
        fallbackSlug: `worker-${this.#options.uuid().slice(0, 8)}`,
        allowedTools: this.#childAllowedTools(),
      });
      if (
        this.#depth > 0 &&
        spec.tools?.some((id) => isDelegableReadTool(id)) &&
        !built.agent.tools?.some((id) => isDelegableReadTool(id))
      )
        return refusal(
          'No requested read tool is available to this lead. No reader started. Report the missing grant. Do not retry or substitute a text-only worker.',
        );
      // Normalize through the same contract as invoke_agent, so `delegate_task` file references get the
      // absolute/`..`/home-alias and credential checks too.
      const task = normalizeDelegatedTask({
        task: spec.task,
        ...(spec.context === undefined ? {} : { context: spec.context }),
        ...(spec.files === undefined ? {} : { files: spec.files }),
      });
      const launch = await this.#launch({
        callId,
        agent: built.agent,
        ...(handoff ? { handoff } : {}),
        ...(selection ? { selection } : {}),
        ...(isolated || spec.single_read ? { isolated: true as const } : {}),
        ...(spec.single_read && tool ? { singleRead: new SingleRead(tool) } : {}),
        source: 'ephemeral',
        ...(spec.choice?.effort ? { requestedEffort: spec.choice.effort } : {}),
        name: built.agent.name ?? spec.name,
        task,
        ...(spec.role === undefined ? {} : { role: spec.role }),
        requested: spec.tools,
        omitted: built.omittedTools,
      });
      if (launch.status === 'accepted') claim = undefined;
      return launch;
    } catch (cause) {
      const reason = expectedReason(cause);
      if (reason !== undefined) return refusal(reason);
      throw cause;
    } finally {
      claim?.releaseClaim();
    }
  }

  #staleRead(read?: PendingToolRead): boolean {
    return (
      !!read &&
      (this.#closed ||
        read.signal?.aborted ||
        read.current?.() === false ||
        read.recipientSessionId !== this.#recipientSessionId)
    );
  }

  #notifyRead(worker: Worker, read: PendingToolRead, revision: number) {
    try {
      this.#options.onToolRead?.({
        recipientSessionId: read.recipientSessionId,
        workerId: worker.id,
        revision,
        ...(this.#parentId === undefined ? {} : { parentId: this.#parentId }),
      });
    } catch {
      this.#cleanupNotice('Worker tool delivery could not be recorded.');
    }
  }

  #usableReport(worker: Worker) {
    return worker.status === 'completed' && Boolean(worker.result?.trim());
  }

  #archive(worker: Worker, additional: boolean) {
    if (!this.#usableReport(worker)) return true;
    const now = this.#options.now();
    const outcome = this.#outcome(worker);
    const frame = {
      ...outcome,
      worker: {
        ...outcome.worker,
        status: 'completed' as const,
        resultAvailable: true,
        endedAt: worker.endedAt ?? now,
      },
    };
    const label = worker.deliveryReceipt ? deliveryLabel(worker.deliveryReceipt) : 'Earlier report';
    const deadline =
      worker.returnDeadline?.window.deadline ??
      Math.min(
        now + 5 * 60_000,
        (worker.timeoutStartedAt ?? now) + (worker.timeoutRemainingMs ?? 5 * 60_000),
      );
    const pending =
      worker.currentDelivery || !worker.settledOnce
        ? {
            deadline,
            additional,
            window: worker.returnDeadline?.window ?? this.#returnWindow(worker, now, deadline),
          }
        : undefined;
    return this.#tree.reports.archive(worker, frame, worker.revision, label, now, pending);
  }

  /** A local index, never a report read. The immediate parent sees no descendant roster. */
  #contextDescription(worker: Worker, done: boolean) {
    if (done) return this.#contextStatus(worker);
    return worker.settledOnce ? 'released' : 'busy';
  }
  #contextReports(worker: Worker) {
    const { id, revision } = worker;
    const reports = this.#tree.reports
      .summaries(id)
      .map((row) => ({ revision: row.revision, delivery: row.delivery }));
    if (worker.settledOnce && this.#usableReport(worker))
      reports.push({
        revision,
        delivery: worker.deliveryReceipt ? deliveryLabel(worker.deliveryReceipt) : 'Available',
      });
    return reports;
  }
  async lookup(
    view: 'contexts' | 'models',
    page: number,
    read?: PendingToolRead,
    inquiry?: ModelInquiry,
  ) {
    await Promise.resolve();
    if (this.#closed || this.#staleRead(read)) return refusal('Worker session unavailable.');
    if (view === 'models') {
      const browseModels = async () => {
        if (this.#depth !== 0 || !read?.modelTurn || !this.#options.choices)
          return refusal('Model choices unavailable.');
        const reply = await this.#options.choices.browse(
          inquiry ?? { purpose: 'worker', tools: true },
          page,
          read.modelTurn,
          read.signal,
        );
        if (this.#staleRead(read)) return refusal('Worker session unavailable.');
        if ('models' in reply)
          for (const item of reply.models)
            if (item.choice !== 'inherit') read.discovery?.(item.choice);
        return reply;
      };
      return browseModels();
    }
    if (!Number.isSafeInteger(page) || page < 1) return refusal('Choose a page starting at 1.');
    const start = (page - 1) * 8;
    const inspect = inspectRoutes();
    const visible = [...this.#workers.values()].filter((worker) => this.#visible(worker, inspect));
    const contexts = visible.slice(start, start + 8).map((worker) => {
      if (worker.selection || worker.handoff || worker.disclosures.size)
        read?.contributing?.(worker.id, worker.revision);
      const { id, revision, status, source } = worker;

      const reports = this.#contextReports(worker);
      const done = worker.settledOnce && status === 'completed';
      const reason = done ? this.#continuationRefusal(worker, inspect) : undefined;
      return {
        id,
        assignmentRevision: revision,
        role: topicHint(worker.displayName + ' ' + (worker.role ?? '').slice(0, 280), 'Specialist'),
        source,
        scope: 'this chat and project',
        task: topicHint(worker.displayTask, 'Project task'),
        lastJob: topicHint(worker.taskSummary, revision === 1 ? 'Initial task' : 'Follow-up'),
        ...(worker.successes
          ? { freshness: 'Historical. Re-read current inputs before relying on previous findings.' }
          : {}),
        status: worker.settling ? 'collecting' : status,
        context: this.#contextDescription(worker, done),
        ...(this.#pendingQuestion(worker) ? { questionRevision: worker.questionRevision } : {}),
        eligible: done && !reason,
        ...(reason ? { reason } : {}),
        reports,
      };
    });
    return {
      page,
      contexts,
      ...(start + contexts.length < visible.length ? { nextPage: page + 1 } : {}),
    };
  }

  /** A coordination read never stages an ordinary model tool result.
   * The current assignment's return window cannot be renewed by a read. */
  waitFor(targets: readonly WaitTarget[], ms: number, signal?: AbortSignal) {
    return this.#waits.begin(targets, ms, signal);
  }
  #captureWait({ id, revision: expected }: WaitTarget): (check: object) => WaitMember {
    const original = this.#workers.get(id);
    if (!original) return () => ({ id, state: 'missing' });
    const identity = new WeakRef(original);
    const revision = original.revision;
    const key = { id, revision: expected ?? revision };
    return (check) => {
      const worker = this.#workers.get(id);
      if (
        this.#closed ||
        !worker ||
        identity.deref() !== worker ||
        revision !== key.revision ||
        worker.revision !== revision
      )
        return { ...key, state: 'changed' };
      if (worker.settledOnce && (worker.status === 'failed' || worker.status === 'stopped'))
        return { ...key, state: worker.status };
      if (!this.#visible(worker, inspectRoutes(check))) return { ...key, state: 'withdrawn' };
      if (this.#pendingQuestion(worker))
        return { ...key, state: 'question', questionRevision: worker.questionRevision };
      if (!worker.settledOnce) return { ...key, state: 'running' };
      const now = this.#options.now();
      if (
        worker.resultExpires === undefined ||
        now >= worker.resultExpires ||
        now < (worker.endedAt ?? worker.startedAt)
      )
        return { ...key, state: 'expired' };
      const receipt = worker.deliveryReceipt;
      if (
        !receipt ||
        receipt.revision !== revision ||
        receipt.state === 'unknown' ||
        receipt.state === 'dropped' ||
        receipt.state === 'stopped' ||
        // Ephemeral parents explicitly record a temporary frame. At
        // the root only a saved frame establishes an acknowledged send.
        (receipt.state === 'sent' &&
          (receipt.response !== 'finished' ||
            (receipt.frame !== 'saved' &&
              !(this.#parentId !== undefined && receipt.frame === 'missing'))))
      )
        return { ...key, state: 'uncertain' };
      if (worker.deliveryInFlight) return { ...key, state: 'delivering' };
      const item = this.#read(worker, true);
      if (
        !this.#usableReport(worker) ||
        receipt.clipped ||
        item.status !== 'ok' ||
        item.truncated ||
        !item.result?.trim() ||
        item.worker.costComplete !== true
      )
        return { ...key, state: 'incomplete' };
      return { ...key, state: 'ready', result: item.result };
    };
  }

  async status(
    ids: readonly string[] | undefined,
    waitMs: number | undefined,
    read?: PendingToolRead,
  ): Promise<readonly DelegationResult[]> {
    if (this.#staleRead(read)) return [refusal('Worker session unavailable.')];
    if (ids === undefined && read?.observed && !read.observed.all?.())
      return [refusal('The assignment changed. Refresh delegation_status with view contexts.')];
    const inspect = inspectRoutes();
    // Keep gaps in their requested positions. Only the original assignment can
    // contribute, even when a later assignment uses the same worker id.
    const slots = (ids === undefined ? [...this.#workers.keys()] : [...new Set(ids)]).flatMap<
      { worker: Worker; revision: number } | { gap: DelegationResult }
    >((id) => {
      const worker = this.#workers.get(id);
      if (!worker || (read && !this.#visible(worker, inspect)))
        return ids === undefined ? [] : [{ gap: refusal('No matching worker is available.') }];
      if (read?.observed && read.observed(id) !== worker.revision)
        return [
          { gap: refusal('The assignment changed. Refresh delegation_status with view contexts.') },
        ];
      return [{ worker, revision: worker.revision }];
    });
    let after = inspect;
    if (waitMs !== undefined && waitMs > 0) {
      const pending = slots.flatMap((slot) =>
        'worker' in slot && !slot.worker.settledOnce ? [slot.worker] : [],
      );
      if (pending.length > 0) {
        const waitForWorkers = async () => {
          const waiting = new Set(pending);
          const signal = read?.signal;
          const done = deferred();
          let remaining = waiting.size;
          const notify = () => {
            if (--remaining === 0) done.resolve();
          };
          const timer = setTimeout(done.resolve, waitMs);
          timer.unref?.();
          try {
            for (const worker of waiting) worker.waiters.add(notify);
            signal?.addEventListener('abort', done.resolve);
            if (!signal?.aborted) await done.promise;
          } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', done.resolve);
            for (const worker of waiting) worker.waiters.delete(notify);
          }
        };
        await waitForWorkers();
        after = inspectRoutes();
      }
    }
    if (this.#staleRead(read)) return [refusal('Worker session unavailable.')];
    return slots.map((slot) => {
      if ('gap' in slot) return slot.gap;
      const { worker, revision } = slot;
      if (
        this.#workers.get(worker.id) !== worker ||
        worker.revision !== revision ||
        (read && !this.#visible(worker, after))
      )
        return refusal('The assignment changed. Check the current worker status.');
      return this.#read(worker, true, read, after);
    });
  }

  #previousReport(
    worker: Worker,
    control: DelegationControl,
    read?: PendingToolRead,
  ): DelegationResult {
    if (worker.taskOnly && worker.settledOnce) return refusal('This assignment has ended.');
    if (this.#closed) return refusal('This chat is closing.');
    const version = control.reportRevision;
    if (version === worker.revision && this.#usableReport(worker) && worker.settledOnce)
      return this.#read(worker, true, read);
    const prior = version !== undefined && this.#tree.reports.find(worker.id, version);
    if (!prior || !version) return refusal('Report unavailable. Refresh the contexts view.');
    read?.contributing?.(worker.id, version);
    const { frame } = prior;
    const { result, truncated } = frame;
    if (!result) return refusal('No report text available.');
    const lines = read && result.split(/\r\n|[\r\n\u2028\u2029]/u, read.maxLines + 1);
    const clipped = read && lines && lines.length > read.maxLines;
    const item: DelegationResult = {
      status: 'ok',
      worker: structuredClone(frame.worker),
      result: clipped ? lines.slice(0, read.maxLines).join('\n') : result,
      ...(truncated || clipped ? { truncated: true } : {}),
    };
    if (read && !item.truncated) {
      const sent = structuredClone(item);
      read.stage(item, () => {
        if (
          this.#staleRead(read) ||
          !isDeepStrictEqual(item, sent) ||
          !DelegationResultSchema.safeParse(item).success ||
          !this.#tree.reports.collect(worker.id, version, frame)
        )
          return;
        this.#updateActivity(worker);
        this.#notifyRead(worker, read, version);
      });
    }
    return item;
  }
  // A busy turn may delay timer delivery. Resolve the exact wait at
  // its elapsed deadline before matching or accepting a card.
  #pendingQuestion(worker: Worker) {
    const pending = worker.question;
    if (pending?.expires !== undefined && performance.now() >= pending.expires) {
      this.#clearQuestion(worker, 'timeout');
      return;
    }
    if (pending && !pending.current()) {
      if (worker.question === pending) this.#clearQuestion(worker, 'unavailable');
      return;
    }
    return pending;
  }

  #answer(worker: Worker, control: DelegationControl, read?: PendingToolRead): DelegationResult {
    const pending = this.#pendingQuestion(worker);
    if (pending === undefined) return refusal('This worker is not waiting on a question.');
    if (control.questionRevision !== worker.questionRevision)
      return refusal('The question changed. Check the current question before answering.');
    if (control.message === undefined) return refusal('An answer needs the person’s words.');
    const card = read?.card;
    if (
      !card &&
      (read !== undefined ||
        (control.message === RETURN_ALL_ANSWERS && returnsAllAnswers(pending.request)))
    )
      return refusal('Ask the person about this exact card before returning its answers.');
    if (
      card &&
      (control.message !== relayMessage(pending.request, card.answers) ||
        card.owner.id !== worker.id ||
        card.owner.revision !== worker.questionRevision ||
        !card.owner.current() ||
        card.answers.length !== pending.request.questions.length)
    )
      return refusal('The recorded answers are no longer current.');
    const values = card
      ? card.answers.flatMap(({ selected, other }) => [
          ...selected,
          ...(other === undefined ? [] : [other]),
        ])
      : [control.message];
    if (values.some((text) => ownAnswerIssue(text) !== undefined))
      return refusal('Use one line with up to 500 code points. The question is still open.');
    // The host owns a private copy made before ask_user masks the
    // model-facing answer. A relay must not undo that masking.
    if (
      values.some(
        (text) =>
          redactSecretShapedText(text) !== text ||
          redactSourceExcerpt(text) !== text ||
          looksLikeProviderKey(text),
      )
    )
      return refusal('The answer contains recognized credential-shaped text. Remove it and retry.');
    if (this.#pendingQuestion(worker) !== pending)
      return refusal('The recorded answers are no longer current.');
    this.#clearQuestion(worker, 'answered', values.join(', '), card?.answers);
    this.#options.onProgress(`Answer accepted for ${worker.name}.`);
    return this.#read(worker, true, read);
  }
  #followUpRefusal(worker: Worker, renewal: boolean) {
    if (this.#options.usageStopped?.()) return refusal(USAGE_HOLD);
    const limit = this.#liveEffort(worker)?.reason;
    if (limit) return refusal(limit);
    if (worker.taskOnly && !renewal)
      return refusal(
        'The permission covers one assignment. Review a new task before sending more work.',
      );
    if (worker.agent.fallback_chain?.length)
      return refusal(
        'This catalog agent has multiple routes. Start a new assignment without the earlier conversation.',
      );
    if (worker.isolated)
      return refusal(
        'This independent review cannot receive follow-ups. Submit a fresh, clean brief.',
      );
    if (this.#pendingQuestion(worker))
      return refusal(
        'This worker is waiting on an answer. Use delegation_control with action "answer" first.',
      );
    if (worker.status === 'starting')
      return refusal(
        'The worker is still starting; wait for its first turn before sending a follow-up.',
      );
    if (worker.status === 'stopped' || worker.status === 'failed')
      return refusal('The worker is no longer live; start a new worker instead.');
    if (worker.settling === true)
      return refusal(
        'The worker is still collecting the results of the workers it started. Wait for it to settle.',
      );
    return undefined;
  }
  #clearSteeringTimer(worker: Worker) {
    if (worker.steeringTimer !== undefined) clearTimeout(worker.steeringTimer);
    delete worker.steeringTimer;
  }
  #retireSteering(worker: Worker) {
    const index = worker.pending.findIndex((item) => item.operator !== undefined);
    const next = worker.pending[index]?.operator;
    if (!next) return;
    const now = this.#options.now();
    const expired =
      !Number.isFinite(now) ||
      now < next.admitted ||
      now >= next.expires ||
      performance.now() >= next.until;
    if (!expired && next.current()) return;
    this.#clearSteeringTimer(worker);
    worker.pending.splice(index, 1);
    this.#projection.assignments.retireOperator(worker.id, expired ? 'expired' : 'withdrawn');
    this.#options.onProgress(
      'Follow-up for ' + worker.id + (expired ? ' expired.' : ' cancelled after a change.'),
    );
    this.#updateActivity(worker);
  }
  #armSteering(worker: Worker, operator: QueuedOperatorMessage) {
    this.#clearSteeringTimer(worker);
    worker.steeringTimer = setTimeout(
      () => {
        if (!worker.pending.some((item) => item.operator === operator)) return;
        this.#retireSteering(worker);
        if (worker.pending.some((item) => item.operator === operator))
          this.#armSteering(worker, operator);
      },
      Math.max(
        1,
        Math.ceil(
          Math.min(operator.expires - this.#options.now(), operator.until - performance.now()),
        ),
      ),
    );
    worker.steeringTimer.unref?.();
  }
  #followUpMessage(worker: Worker, message: string, renewal: boolean) {
    this.#retireSteering(worker);
    if (worker.pending.some((item) => item.operator))
      return refusal('An operator follow-up is waiting. Check /activity.');
    if (worker.pending.length >= DELEGATION_MAX_PENDING)
      return refusal(
        `This worker already has ${DELEGATION_MAX_PENDING} follow-ups waiting; wait for a turn to finish or stop it.`,
      );
    if (redactSourceExcerpt(message) !== message || looksLikeProviderKey(message))
      return refusal(
        'The follow-up contains recognized credential-shaped text. Remove it and retry.',
      );
    // Do not retire an existing answer or claim another worker slot
    // until a follow-up can actually start. An in-flight turn can still
    // change its usage, so queued work is checked again at dispatch.
    if (renewal && (!worker.settledOnce || worker.status !== 'completed' || worker.turnRunning))
      return refusal('The reviewed agent is busy.');
    if (worker.status === 'completed' && !worker.turnRunning) {
      const reason = this.#continuationRefusal(worker, undefined, renewal);
      if (reason !== undefined) return refusal(reason);
    }
    // An idle, completed worker reopens for the follow-up: the same worker, lineage and spend are retained.
    // It re-enters the shared live-worker tree and gets a fresh wall clock before it runs again.
    if (/choice-[0-9a-f]{32}/iu.test(message))
      return refusal('Remove temporary model choice identifiers from the follow-up.');
    return undefined;
  }
  #renew(worker: Worker) {
    worker.approvedRevision = worker.revision + 1;
    if (this.#options.choices) {
      worker.unlinkRenewal = this.#options.choices.reviewReturn(
        'Assignment ' + String(worker.approvedRevision) + ' · ' + worker.displayName,
        [
          worker.selection?.recipient ?? this.#options.choices.recipient(),
          worker.agent.reasoning_effort ?? 'Default effort',
          worker.id,
          'One assignment and its return · up to five minutes after completion',
        ].join(' · '),
        () => this.#revoke(worker),
      );
      worker.unlinkFacts = this.#options.choices.watch((inspect) => {
        if (!worker.retained?.(inspect)) this.#revoke(worker);
      });
    }
  }
  #reopen(worker: Worker, followUp: { text: string; summary: string }) {
    this.#tree.retention.take(worker);
    worker.treeReleased = false;
    worker.releaseWhenRunEnds = false;
    worker.status = 'running';
    // Keep the last answer privately until this turn succeeds or fails.
    // An explicit stop can still show it as a previous result.
    if (worker.endedAt !== undefined)
      worker.idleMs += Math.max(0, this.#options.now() - worker.endedAt);
    delete worker.endedAt;
    delete worker.error;
    worker.modelRead = false;
    delete worker.resultExpires;
    this.#cancelDeadline(worker);
    delete worker.deliveryReceipt;
    delete worker.deliveryInFlight;
    delete worker.currentDelivery;
    worker.settledOnce = false;
    worker.reopened = true;
    this.#armTimeout(worker);
    worker.run = this.#observeRun(worker, this.#runTurn(worker, followUp.text, followUp.summary));
  }
  #mayShare(worker: Worker, facts: readonly string[]) {
    return (
      !(facts.length && worker.source === 'catalog') &&
      !this.#options.choices?.taskFacts(facts) &&
      this.#shared(facts, worker.selection)
    );
  }
  #queueFollowUp(
    worker: Worker,
    control: DelegationControl,
    renewal: boolean,
    read?: PendingToolRead,
    operator?: QueuedOperatorMessage,
  ): DelegationResult {
    const blocked = this.#followUpRefusal(worker, renewal);
    if (blocked) return blocked;
    if (control.message === undefined) return refusal('A follow-up needs a message.');
    const issue = this.#followUpMessage(worker, control.message, renewal);
    if (issue) return issue;
    const facts = this.#disclosures();
    if (!this.#mayShare(worker, facts))
      return refusal('Model sharing permission changed. Review again.');
    const reopening = worker.status === 'completed' && !worker.turnRunning;
    if (reopening && !this.#tree.admit()) {
      return refusal(treeFull);
    }
    const sender = operator ? 'operator' : 'agent';
    const followUp = {
      ...(operator ? { operator } : {}),
      text: renderFollowUp(control.message, sender),
      summary: summaryOf(this.#inert(displayText(control.message))),
      additional: control.deliverable === 'additional',
    };
    if (reopening && !this.#archive(worker, followUp.additional)) {
      this.#tree.release();
      return refusal('Report history is full. Collect pending reports before continuing.');
    }
    if (renewal) this.#renew(worker);
    for (const fact of facts) worker.disclosures.add(fact);
    if (!reopening) worker.pending.push(followUp);
    this.#projection.assignments.queue(worker.id, control.message, sender);
    if (operator && !reopening) this.#armSteering(worker, operator);
    this.#options.onProgress(
      `Follow-up queued for ${worker.name}${worker.turnRunning ? ' · it will be delivered at the next safe boundary' : ''}.`,
    );
    if (reopening) this.#reopen(worker, followUp);
    else this.#updateActivity(worker);
    return this.#read(worker, true, read);
  }
  async control(control: DelegationControl, read?: PendingToolRead): Promise<DelegationResult> {
    const worker = this.#workers.get(control.id);
    const revision = worker?.revision;
    await Promise.resolve();
    if (this.#staleRead(read)) return refusal('Worker session unavailable.');
    if (
      worker?.revision !== revision ||
      (control.assignmentRevision !== undefined && revision !== control.assignmentRevision)
    )
      return refusal('The assignment changed. Check the current worker status.');
    const review = read?.reviewed;
    const renewal =
      !!worker?.taskOnly &&
      review?.intent === 'continue' &&
      review.id === worker.id &&
      review.revision === worker.revision &&
      control.action === 'send' &&
      control.message === review.instruction &&
      review.current();
    if (worker === undefined || (read && !renewal && !this.#visible(worker)))
      return refusal(`No delegated worker has id '${control.id}'.`);
    if (control.action === 'report') return this.#previousReport(worker, control, read);
    if (control.action === 'stop') {
      if (isSettled(worker.status) && worker.settling !== true)
        return this.#read(worker, true, read);
      this.#stop(worker);
      return this.#read(worker, true, read);
    }
    if (this.#closed) return refusal('This chat is closing.');
    if (control.action === 'answer') return this.#answer(worker, control, read);
    return this.#queueFollowUp(worker, control, renewal, read);
  }

  async save(id: string, destination: DelegationSaveDestination): Promise<DelegationSaveResult> {
    await Promise.resolve();
    const worker = this.#workers.get(id);
    if (worker === undefined) return refusal(`No delegated worker has id '${id}'.`);
    if (worker.singleRead) return refusal('A single-read assignment cannot be saved for reuse.');
    if (worker.source !== 'ephemeral')
      return refusal('Only a one-off specialist can be saved; a catalog agent is already a file.');
    if (worker.status !== 'completed' || worker.settling === true)
      return refusal('Save a specialist after it has completed at least one turn.');
    if (worker.saved !== undefined) {
      // A save is one definition in one place. Asking for the other destination is a different write, not a
      // mislabelled copy of the first: answer with the destination actually used only when it is the same one.
      if (worker.saved.destination === destination)
        return { status: 'saved', destination, path: worker.saved.path };
      return refusal(
        `This specialist was already saved to the ${worker.saved.destination} (${worker.saved.path}); saving it again to the ${destination} is a separate request and is not done here.`,
      );
    }
    try {
      const saved: SaveDefinitionResult = saveDelegatedDefinition(worker.agent, {
        destination,
        cwd: this.#options.cwd,
        projectConfigDir: this.#options.projectConfigDir,
        homeDir: this.#options.homeDir,
        ownerSessionId: this.#options.ownerSessionId,
        mode: this.#options.mode,
        route: this.#options.route,
        ...(this.#options.providers === undefined ? {} : { providers: this.#options.providers }),
        assertAdmitting: this.#options.assertAdmitting,
      });
      if ('reason' in saved) return refusal(saved.reason);
      worker.saved = { destination, path: saved.path };
      return { status: 'saved', destination, path: saved.path };
    } catch (cause) {
      const reason = expectedReason(cause);
      return refusal(reason ?? 'The specialist could not be saved.');
    }
  }

  #launchReasoning(agent: AgentDefinition): ReasoningFacts | undefined {
    try {
      const nativeEndpoint = this.#options.providers?.endpointKind?.(agent.provider);
      if (nativeEndpoint) return reasoningFacts(agent.model, agent.provider, { nativeEndpoint });
    } catch {
      return { reasoning: 'unknown' };
    }
    return undefined;
  }

  #checkLaunch(input: LaunchInput, disclosures: Set<string>) {
    this.#options.assertAdmitting();
    if (input.operatorCurrent?.() === false) return refusal(changedReview);
    const effortHold = this.#liveEffort(input)?.reason;
    if (effortHold) return refusal(effortHold);
    if (
      this.#options.parentCurrent?.() === false ||
      !this.#handoffCurrent(input.handoff) ||
      (input.source === 'catalog' && disclosures.size > 0) ||
      !this.#shared(disclosures, input.selection) ||
      (input.selection && !input.selection.valid())
    )
      return refusal('Choice expired. Review models before launching.');
    if (this.#closed) return refusal('This chat is closing; no new worker can start.');
    if (this.#tree.cleanupFull)
      return refusal('Worker cleanup is at capacity. Wait for it to finish.');
    if (
      /choice-[0-9a-f]{32}/iu.test(
        JSON.stringify([input.task, input.role, input.name, input.agent.system_prompt]),
      )
    )
      return refusal('Remove temporary model choice identifiers from the worker brief.');
    for (const text of [input.task.task, input.task.context ?? '']) {
      if (redactSourceExcerpt(text) !== text || looksLikeProviderKey(text))
        return refusal('The task contains recognized credential-shaped text. Remove it and retry.');
    }
    return undefined;
  }
  /** A comparison borrows this exact root tree and the inherited route.
   * It has no discovery, model selection or temporary assignment grant. */
  releasePolicy() {
    if (!this.#options.parentTools.includes('read_file')) return;
    return this.#reviewPolicy(true);
  }

  comparisonPolicy() {
    return this.#reviewPolicy(false);
  }

  #reviewPolicy(tools: boolean) {
    const options = this.#options;
    if (
      this.#closed ||
      this.#depth ||
      this.#maxDepth < 1 ||
      this.#options.inheritedTask ||
      options.mode() !== 'ask' ||
      !options.parentTools.includes('delegate_task') ||
      options.parentAgent.fallback_chain?.length ||
      options.parentDeployment ||
      options.parentCurrent?.() === false ||
      options.signal?.aborted
    )
      return;
    options.assertAdmitting();
    const route = options.route();
    const effort = options.parentReasoningEffort?.() ?? options.parentAgent.reasoning_effort;
    if (options.choices?.inheritedEffort(effort)?.reason) return;
    return {
      ...route,
      effort,
      capture: () => {
        const choices = options.choices;
        if (!choices) return;
        const pin = choices.inheritedLimit('worker');
        const binding = choices.admit(
          { key: 'inherit', ...(effort ? { effort } : {}) },
          'worker',
          tools,
          {},
        );
        if (
          'reason' in binding ||
          binding.scope !== 'inherited' ||
          binding.deployment ||
          binding.model !== route.model ||
          binding.provider !== route.provider ||
          binding.effort !== effort
        )
          return;
        return () => {
          choices.observeMode();
          return choices.inheritedLimit('worker') === pin && binding.valid();
        };
      },
      sessionId: options.ownerSessionId,
      workers: options.maxActive ?? DELEGATION_DEFAULT_MAX_ACTIVE,
      workerCost: options.childMaxCostMicrocents ?? 0,
      workerTokens: options.childMaxTotalTokens ?? 0,
      rootCap: options.parentCostWarn ? 0 : (options.parentMaxCostMicrocents ?? 0),
      tree: this.#tree,
    };
  }

  #capacityRefusal(reason: string) {
    const result = refusal(reason);
    this.#noSlot.add(result);
    return result;
  }

  #reserveWorker() {
    if (this.#options.usageStopped?.()) return refusal(USAGE_HOLD);
    const maxActive = this.#options.maxActive ?? DELEGATION_DEFAULT_MAX_ACTIVE;
    if (maxActive > 0 && this.#tree.active >= maxActive)
      return this.#capacityRefusal(
        `This chat already has ${String(maxActive)} live worker${maxActive === 1 ? '' : 's'}. This request did not start.`,
      );
    const cap = this.#options.parentMaxCostMicrocents ?? 0;
    if (
      this.#depth === 0 &&
      cap > 0 &&
      directLaunchHeld(
        cap,
        this.#options.parentCostMicrocents() +
          (this.#options.parentIncludesWorkers === true ? 0 : this.#tree.spendMicrocents),
      )
    )
      return refusal('The chat budget is nearly spent; delegated work cannot start now.');
    // The worker builder validates the actual reviewed price and every
    // pre-egress cap. A provider identifier alone says nothing about price.
    if (!this.#tree.admit()) return this.#capacityRefusal(treeFull);
    return undefined;
  }
  #retainRoute(worker: Worker, input: LaunchInput, disclosures: Set<string>) {
    if (worker.taskOnly && this.#options.choices && !this.#depth) {
      const original = input.selection;
      worker.retained = this.#options.choices.retained(disclosures, original);
      // Keep the original route closed. Only this retained physical worker
      // can use the new, locally reviewed revision through its own return.
      if (original) {
        const approved = (inspect?: ReturnType<typeof inspectRoutes>) =>
          worker.approvedRevision === worker.revision && worker.retained?.(inspect) === true;
        worker.selection = {
          ...original,
          valid: () =>
            worker.approvedRevision === undefined
              ? original.valid()
              : !worker.settledOnce && approved(),
          inspect: (pages) =>
            worker.approvedRevision === undefined
              ? original.inspect(pages)
              : !worker.settledOnce && approved(inspectRoutes(pages)),
          returns: (check) =>
            worker.approvedRevision === undefined
              ? original.returns(check)
              : approved(inspectRoutes(check)),
        };
      }
    }
  }
  #registerWorker(worker: Worker, reasoning: ReasoningFacts | undefined) {
    const { id } = worker;
    if (
      !this.#projection.register(this.#operatorRow(worker), this.#parentId, {
        result: () => {
          const read = this.result(id);
          return read.status === 'ok' &&
            read.result !== undefined &&
            worker.displayResult !== undefined
            ? { ...read, result: worker.displayResult }
            : read;
        },
        launchEffort: () => ({
          source: worker.effortSource,
          ...(reasoning ? { reasoningFacts: reasoning } : {}),
          ...(worker.requestedEffort ? { requested: worker.requestedEffort } : {}),
        }),
        attempts: () => worker.built?.liveEvidence?.attempts ?? worker.finalAttempts ?? [],
        time: () => {
          const now = this.#options.now();
          const elapsedMs = Math.max(0, now - worker.startedAt);
          const waitingMs =
            worker.waitingMs +
            (worker.waitingSince === undefined ? 0 : Math.max(0, now - worker.waitingSince));
          const idle =
            worker.idleMs + (worker.endedAt === undefined ? 0 : Math.max(0, now - worker.endedAt));
          return { activeMs: Math.max(0, elapsedMs - waitingMs - idle), waitingMs, elapsedMs };
        },
        recipient: () =>
          worker.selection?.recipient ??
          this.#options.choices?.recipient({
            provider: worker.agent.provider,
            model: worker.agent.model,
            ...(worker.built?.context?.modelDeployment
              ? { deployment: worker.built.context.modelDeployment }
              : {}),
          }) ??
          [worker.agent.provider, worker.built?.context?.modelDeployment?.route, worker.agent.model]
            .filter(Boolean)
            .join(' · '),
        holdReview: () => this.#holdReview(worker),
        forgetScope: () => this.#forgetScope(worker),
        forget: () => {
          this.#releaseContext(worker);
          this.#updateActivity(worker);
        },
        shareRefusal: () =>
          this.#visible(worker)
            ? undefined
            : 'Report permission ended. Read locally or start an independent check.',
        continuationRefusal: () => {
          if (this.#closed) return 'Chat closed. Start a new worker.';
          if (worker.status === 'failed' || worker.status === 'stopped')
            return 'Worker ' + worker.status + '. Inspect the outcome before starting new work.';
          return worker.status === 'completed' && worker.settledOnce
            ? this.#continuationRefusal(worker, undefined, true)
            : 'Wait for this worker to finish.';
        },
        contextStatus: () =>
          worker.settledOnce && (worker.status === 'completed' || !worker.built)
            ? this.#contextStatus(worker)
            : undefined,
        transcript: () => this.transcript(id),
        canStop: () => !this.#closed && !worker.settledOnce && !isTerminated(worker),
        stop: () => this.stop(id),
      })
    ) {
      this.#tree.release();
      return refusal('The worker identity or parent is unavailable. No worker started.');
    }
    return undefined;
  }
  #effortSource(input: LaunchInput): Worker['effortSource'] {
    if (input.requestedEffort) return input.source === 'catalog' ? 'catalog' : 'choice';
    if (input.selection?.effort) return 'review';
    return input.agent.reasoning_effort ? 'inherited' : 'default';
  }
  #createWorker(input: LaunchInput, disclosures: Set<string>) {
    const id = `work-${this.#options.uuid()}`;
    const reasoning = input.selection?.reasoningFacts ?? this.#launchReasoning(input.agent);
    const selection = input.requested === undefined ? 'inherited' : 'requested';
    const grant = describeGrant({
      selection: input.source === 'catalog' ? 'catalog' : selection,
      requested: input.requested,
      admitted: input.agent.tools ?? [],
      depth: this.#depth + 1,
      maxDepth: input.singleRead ? this.#depth + 1 : this.#maxDepth,
      relayWired: !input.singleRead && !input.agent.fallback_chain?.length && this.#canRelay(),
      parent: this.#options.parentTools,
    });
    const worker: Worker = {
      disclosures,
      access: input.selection?.owner ?? {},
      taskOnly:
        !!this.#options.inheritedTask ||
        input.selection?.scope === 'task' ||
        !!this.#options.choices?.taskFacts(disclosures),
      ...(input.handoff ? { handoff: input.handoff } : {}),
      ...(input.selection ? { selection: input.selection } : {}),
      ...(input.isolated ? { isolated: true as const } : {}),
      ...(input.singleRead && { singleRead: input.singleRead }),
      reducedGrant: input.requested?.some((id) => !grant.granted.includes(id)) === true,
      revision: 1,
      turns: 0,
      turnModels: [],
      calls: 0,
      successes: 0,
      errors: 0,
      displayTask: summaryOf(this.#inert(displayText(input.task.task))),
      displayName: this.#inert(displayText(input.name)).slice(0, 64),
      ...(input.requestedEffort ? { requestedEffort: input.requestedEffort } : {}),
      effortSource: this.#effortSource(input),
      grant,
      id,
      name: this.#inert(input.name).slice(0, 64),
      agentId: this.#inert(input.agent.id).replaceAll('[model choice]', 'model-choice'),
      source: input.source,
      taskSummary: summaryOf(this.#inert(input.task.task)),
      agent: input.agent,
      depth: this.#depth + 1,
      ...(input.role === undefined ? {} : { role: input.role }),
      startedAt: this.#options.now(),
      waitingMs: 0,
      idleMs: 0,
      status: 'starting',
      costMicrocents: 0,
      unpriced: false,
      usageComplete: true,
      turnTokens: { input: 0, output: 0 },
      receipts: { input: 0, output: 0 },
      pending: [],
      assistantText: '',
      truncated: false,
      turnRunning: false,
      settling: false,
      releaseWhenRunEnds: false,
      timeout: undefined,
      question: undefined,
      questionRevision: 0,
      childFrames: [],
      childFramesDropped: 0,
      transcript: [],
      modelRead: false,
      settledOnce: false,
      treeReleased: false,
      waiters: new Set(),
    };
    return { worker, reasoning };
  }
  async #launch(input: LaunchInput): Promise<DelegationLaunch> {
    const disclosures = new Set(this.#disclosures());
    await Promise.resolve();
    const problem = this.#checkLaunch(input, disclosures) ?? this.#reserveWorker();
    if (problem) return problem;
    const { worker, reasoning } = this.#createWorker(input, disclosures);
    const { id, grant } = worker;
    this.#retainRoute(worker, input, disclosures);
    const blocked = this.#registerWorker(worker, reasoning);
    if (blocked) return blocked;
    if (
      !this.#depth &&
      !this.#costNoticeShown &&
      (this.#options.parentCostWarn || !this.#options.parentMaxCostMicrocents) &&
      !this.#options.childMaxCostMicrocents
    ) {
      this.#costNoticeShown = true;
      this.#options.onProgress(
        'No binding chat or worker cost limit. Parallel calls can add charges. Check /cost and /settings delegation.',
      );
    }
    if (worker.taskOnly)
      this.#options.choices?.identifyAssignment(worker.access, id, worker.revision);
    if (this.#options.choices && disclosures.size)
      worker.releaseFacts = this.#options.choices.retainFacts(disclosures, worker.access);
    this.#projection.assignments.add(id, input.task, input.role);
    this.#workers.set(id, worker);
    const receipt: DelegationReceipt = {
      grant,
      id,
      name: worker.name,
      agentId: worker.agentId,
      source: worker.source,
      status: 'starting',
      task: worker.taskSummary,
      startedAt: worker.startedAt,
    };
    worker.summarized = this.#observeLaunch(input.callId, {
      status: 'accepted',
      workerId: id,
      omitted: input.omitted.length > 0,
    });
    if (!worker.summarized && !this.#reportNested(worker, 'started'))
      this.#options.onProgress(
        `${input.source === 'catalog' ? 'Agent' : 'Worker'} ${worker.name} started · its result will be delivered to the chat.`,
      );
    const revoke = () => this.#revoke(worker);
    if (worker.selection) worker.unlinkChoice = worker.selection.revoke(revoke);
    if (this.#options.choices)
      worker.unlinkFacts = this.#options.choices.watch((inspect) => {
        if ((worker.handoff || worker.disclosures.size) && !this.#authorized(worker, inspect))
          revoke();
      });
    worker.run = this.#observeRun(worker, this.#run(worker, input.task, input.operatorCurrent));
    return {
      status: 'accepted',
      worker: { ...receipt, status: 'starting' },
      note: launchNote(
        input.source,
        input.omitted,
        grant,
        !!input.selection,
        !!worker.singleRead,
        this.#depth === 0 ? this.#tree.freeSlots : undefined,
      ),
    };
  }

  async #observeRun(worker: Worker, run: Promise<void>): Promise<void> {
    try {
      await run;
    } catch {
      // A local failure after sendMessage (for example while joining a
      // child) must still settle a reopened assignment and release its slot.
      if (!worker.settledOnce) {
        if (!isTerminated(worker)) this.#fail(worker, 'The worker could not complete its turn.');
        try {
          await this.#settle(worker);
        } catch {
          this.#cleanupNotice('Worker settlement could not be confirmed.');
        }
      } else this.#cleanupNotice('Worker completion could not be reported.');
    }
  }

  async #run(
    worker: Worker,
    task: DelegatedTaskInput,
    operatorCurrent?: () => boolean,
  ): Promise<void> {
    try {
      const prepareChild = () => {
        const childCap =
          this.#options.childMaxCostMicrocents === undefined ||
          this.#options.childMaxCostMicrocents <= 0
            ? undefined
            : this.#options.childMaxCostMicrocents;
        const childMayDelegate =
          !worker.singleRead &&
          !worker.agent.fallback_chain?.length &&
          worker.depth < this.#maxDepth;
        const childPort = childMayDelegate ? createDelegationPort() : undefined;
        const askUser: AskUserDelegate | undefined = !worker.grant.relay
          ? undefined
          : (request, signal) => this.#relayQuestion(worker, request, signal);
        // The deadline starts at admission, not after an unbounded session construction. A build that stalls
        // must not hold a live-worker slot with no wall clock behind it.
        this.#armTimeout(worker);
        const deployment = worker.selection
          ? worker.selection.deployment
          : this.#options.parentDeployment;
        if (!this.#authorized(worker) || this.#options.parentCurrent?.() === false)
          throw new CliError(
            'invalid_invocation',
            'Parent connection changed. Check Models before starting another worker.',
          );
        if (worker.selection && !worker.selection.valid())
          throw new CliError(
            'invalid_invocation',
            'Model choice expired. Review worker permissions in Activity or check Models.',
          );
        const building = this.#options.buildSession(worker.agent, {
          ...(worker.singleRead && { singleRead: worker.singleRead }),
          maxCostMicrocents: childCap,
          ...((worker.source === 'ephemeral' || this.#depth > 0) && deployment !== undefined
            ? { modelDeployment: deployment }
            : {}),
          onListenerError: (note) => this.#options.onProgress(`${worker.name}: ${note}`),
          ...(askUser === undefined ? {} : { askUser }),
          ...(childPort === undefined ? {} : { delegation: childPort.delegates }),
        });
        return { building, childPort };
      };
      const { building, childPort } = prepareChild();
      const built = await building;
      if (this.#closed || isTerminated(worker)) {
        await this.#closeChildResources(built);
        return;
      }
      worker.built = built;
      if (operatorCurrent?.() === false) throw new CliError('invalid_invocation', changedReview);
      const bindEvidence = () => {
        const limit = this.#liveEffort(worker)?.reason;
        if (limit) throw new CliError('invalid_invocation', limit);
        built.liveEvidence?.bindAssignment(
          () => worker.revision,
          () => this.#liveEffort(worker),
        );
        const parent = this.#options.parentCurrent;
        if (parent || this.#parentEvidence || worker.handoff) {
          const current = () => parent?.() !== false && this.#authorized(worker);
          if (!current())
            throw new CliError(
              'invalid_invocation',
              'Parent connection changed. Check Models before starting another worker.',
            );
          built.liveEvidence?.bindParent(current);
        }
        if (worker.selection) {
          if (!built.liveEvidence || !worker.selection.valid())
            throw new CliError(
              'invalid_invocation',
              'Model choice expired. Review worker permissions in Activity or check Models.',
            );
          built.liveEvidence.bindWorker(worker.selection);
        }
        if (built.wiredTools !== undefined) {
          const wired = new Set(built.wiredTools);
          worker.wiredTools = worker.grant.granted.filter((id) => wired.has(id));
        }
      };
      bindEvidence();
      if (
        worker.singleRead &&
        (built.wiredTools?.length !== 1 || built.wiredTools[0] !== worker.singleRead.tool)
      )
        throw new CliError('invalid_invocation', 'The single read tool is unavailable.');
      if (
        this.#depth > 0 &&
        worker.source === 'ephemeral' &&
        worker.grant.selection === 'requested' &&
        worker.grant.granted.some((id) => isDelegableReadTool(id)) &&
        worker.wiredTools &&
        !worker.wiredTools.some((id) => isDelegableReadTool(id))
      )
        throw new CliError(
          'invalid_invocation',
          'None of the requested read tools were wired. No reader request was sent.',
        );
      const usageOwner = built.bindWorkerUsage?.(
        worker.id,
        () => worker.revision,
        this.#usageParent,
      );
      if (usageOwner) worker.usageOwner = usageOwner;
      const observe = observeStream(worker);
      worker.unsubscribe = built.handle.subscribe((event) => {
        // The root owns the forwarded usage disposition, including late receipts.
        if (event.type !== 'session:turn_completed' && event.type !== 'cost:usage_disposition')
          observe?.(event);
        this.#observe(worker, event);
      });
      if (childPort !== undefined) this.#wireNested(worker, childPort, built);
      built.session.start();
      built.session.setTurnPolicy({
        hostLabel: 'delegated',
        canAnswer: (worker.wiredTools ?? worker.grant.granted).includes('ask_user'),
      });
      await this.#runTurn(
        worker,
        workerBoundaries(worker.grant, worker.wiredTools) +
          '\n\n' +
          (worker.singleRead
            ? 'Use the one granted read tool exactly once, then return its result. No retries.\n\n'
            : '') +
          renderDelegatedTask(task, worker.role),
      );
    } catch (cause) {
      if (worker.settledOnce) return;
      if (!isTerminated(worker))
        this.#fail(worker, expectedReason(cause) ?? 'The worker could not start.');
      await this.#settle(worker);
    }
  }

  #wireNested(
    worker: Worker,
    childPort: ReturnType<typeof createDelegationPort>,
    built: DelegatedChildSession,
  ): void {
    const nested = new DelegationHost({
      ...this.#options,
      depth: worker.depth,
      maxDepth: this.#maxDepth,
      tree: this.#tree,
      parentAgent: worker.agent,
      choices: undefined,
      // Give the descendant a check on its exact connection, without
      // giving it access to the root catalog or the choice review.
      inheritedLimit:
        this.#options.inheritedLimit ??
        this.#options.choices?.inheritedEffort.bind(this.#options.choices),
      inheritedTask: worker.taskOnly,
      inheritedRoute: worker.selection,
      parentReasoningEffort: () => worker.agent.reasoning_effort,
      parentDeployment: built.context?.modelDeployment,
      // Visibility already verifies every ancestor. Carry one catalog
      // snapshot through this synchronous walk, never through a wait.
      parentCurrent: (inspect) =>
        this.#visible(worker, inspect) &&
        built.session.canContinueRecipient?.() !== false &&
        built.liveEvidence?.available() !== false,
      parentTools: worker.wiredTools ?? worker.grant.granted,
      onSettled: (outcome) => this.#postChildFrame(worker, outcome),
      onQuestion: (question) => this.#postChildFrame(worker, question),
      onStateChange: () => this.#wakeChild(worker),
      onProgress: (notice) => this.#options.onProgress(`${worker.name}: ${notice}`),
    });
    nested.#projection = this.#projection;
    nested.#parentId = worker.id;
    nested.#parentPath =
      this.#parentPath === undefined
        ? worker.displayName
        : this.#parentPath + ' / ' + worker.displayName;
    nested.#usageParent = worker.usageOwner;
    nested.#recipientSessionId = built.sessionId;
    if (built.liveEvidence) nested.bindEvidence(built.liveEvidence);
    childPort.bind(nested);
    worker.nested = nested;
  }

  async #runTurn(worker: Worker, text: string, followUp?: string): Promise<void> {
    const built = worker.built;
    if (built === undefined || worker.status === 'stopped') {
      this.#markStopped(worker);
      await this.#settle(worker);
      return;
    }
    // A timeout or a failed turn already settled this worker; a queued follow-up must not resurrect it.
    if (worker.status === 'failed' || worker.settledOnce) return;
    if (this.#enforceTokenCap(worker)) {
      await this.#settle(worker);
      return;
    }
    worker.status = 'running';
    worker.turnRunning = true;
    worker.assistantText = '';
    worker.assistantEntry = undefined;
    delete worker.lastTurn;
    try {
      if (followUp !== undefined) {
        worker.revision++;
        notifySettlement(worker);
        this.#waits.changed(worker.id);
        worker.taskSummary = followUp;
      }
      this.#options.assertAdmitting();
      this.#projection.assignments.dispatch(worker.id);
      this.#updateActivity(worker);
      const finish = built.liveEvidence?.work.begin('assignment');
      try {
        await built.session.sendMessage(text);
      } finally {
        finish?.();
      }
    } catch (cause) {
      if (!isTerminated(worker))
        this.#fail(worker, expectedReason(cause) ?? 'The worker’s turn failed.');
    } finally {
      worker.turnRunning = false;
    }
    this.#applyTurn(worker);
    if (isCompleted(worker) && worker.nested !== undefined) {
      // The turn completed, but the worker's own workers may still be running. Until the subtree settles the
      // worker is not a public terminal: it must stay stoppable, its stale result must not be readable, and a
      // follow-up must wait rather than start a second lifecycle.
      worker.settling = true;
      try {
        await this.#drainDescendants(worker);
      } finally {
        worker.settling = false;
      }
    }
    this.#tree.reports.replacement(
      worker.id,
      worker.revision,
      this.#usableReport(worker) && !worker.truncated && worker.displayResult === undefined,
      this.#options.now(),
    );
    if (isCompleted(worker) && worker.pending.length > 0) return this.#runPending(worker);
    await this.#settle(worker);
  }
  async #runPending(worker: Worker): Promise<void> {
    this.#retireSteering(worker);
    if (!worker.pending.length) return this.#settle(worker);
    // The previous answer is complete. A hold before dispatch is not a
    // failed follow-up. Never let a late receipt replay queued messages.
    const hold = this.#continuationRefusal(worker);
    if (hold !== undefined) {
      this.#clearSteeringTimer(worker);
      worker.pending.length = 0;
      this.#options.onProgress(hold + ' Queued follow-ups not sent. Check again before retrying.');
      await this.#settle(worker);
      return;
    }
    this.#retireSteering(worker);
    const next = worker.pending.shift();
    if (next?.operator || !next) this.#clearSteeringTimer(worker);
    if (!next) return this.#settle(worker);
    if (next !== undefined && this.#archive(worker, next.additional)) {
      await this.#runTurn(worker, next.text, next.summary);
      return;
    }
    this.#clearSteeringTimer(worker);
    worker.pending.length = 0;
    this.#options.onProgress(
      'Report history is full. Follow-ups not sent. Collect pending reports.',
    );
    await this.#settle(worker);
  }

  #liveEffort(
    worker: Pick<Worker, 'source' | 'selection' | 'agent'>,
    inspect?: ReturnType<typeof inspectRoutes>,
  ) {
    // Every descendant stays on its immediate parent's deployment. An
    // expired assignment may have used an alternate route, and the
    // operator can narrow that exact recipient before a later assignment.
    if (!this.#depth && worker.source === 'catalog') return;
    const recipient = worker.selection ?? {
      model: worker.agent.model,
      provider: worker.agent.provider,
      ...(this.#options.parentDeployment ? { deployment: this.#options.parentDeployment } : {}),
    };
    const tier = worker.agent.reasoning_effort;
    return (
      this.#options.inheritedLimit?.(tier, inspect, recipient) ??
      this.#options.choices?.inheritedEffort(tier, inspect, recipient)
    );
  }

  /** Check before and after waiting. Refusal must leave the last accepted answer intact. */
  #canContinue(
    worker: Worker,
    inspect: ReturnType<typeof inspectRoutes> | undefined,
    reviewing: boolean,
  ) {
    const limit = this.#liveEffort(worker, inspect)?.reason;
    if (limit) return limit;
    if (
      worker.taskOnly &&
      (!reviewing ||
        this.#depth ||
        !worker.settledOnce ||
        worker.currentDelivery ||
        !worker.retained?.(inspect) ||
        this.#options.parentCurrent?.() === false ||
        !this.#handoffCurrent(worker.handoff))
    )
      return 'One assignment only. Review a new task.';
    if (worker.agent.fallback_chain?.length)
      return 'Multiple routes configured. Start a new agent without earlier history.';
    if (!catalogSourceCurrent(worker))
      return 'Cannot verify the original account. Check /models before starting a new agent.';
    if (!worker.taskOnly && !this.#visible(worker, inspect))
      return 'Assignment ended or permission changed. Review models before continuing.';
    if (worker.isolated) return 'Independent input only. Start with a new clean brief.';
    if (worker.deliveryInFlight || worker.deliveryReceipt?.state === 'unknown')
      return 'Earlier delivery is unsettled. Check Activity before continuing.';
    return undefined;
  }
  #continuationRefusal(
    worker: Worker,
    inspect?: ReturnType<typeof inspectRoutes>,
    reviewing = false,
  ): string | undefined {
    if (this.#options.usageStopped?.()) return USAGE_HOLD;
    const denied = this.#canContinue(worker, inspect, reviewing);
    if (denied) return denied;
    const refused = this.#tokenRefusal(worker);
    if (refused) return refused;
    const child = worker.built;
    if (!child) return 'Earlier context unavailable. Start a new agent.';
    const session = child.session;
    const turns = session.turnLimits?.max_turns ?? worker.agent.limits?.max_turns;
    if (turns !== undefined && (session.completedTurnCount ?? worker.revision) >= turns)
      return (
        'This agent reached its limit of ' +
        String(turns) +
        ' turns. Read its report or start a new agent.'
      );
    const money = this.#options.childMaxCostMicrocents ?? 0;
    if (
      money > 0 &&
      (!workerUsage(worker).complete || worker.unpriced || worker.costMicrocents >= money)
    )
      return 'Cannot admit another request within the agent budget. Check /cost.';
    // The 90% rule is specific to a new launch. A continuation keeps the
    // parent's existing governor and does not turn a warning into a hold.
    const parent = this.#options.parentCostWarn ? 0 : (this.#options.parentMaxCostMicrocents ?? 0);
    if (
      parent > 0 &&
      this.#options.parentCostMicrocents() +
        (this.#options.parentIncludesWorkers ? 0 : this.#tree.spendMicrocents) >=
        parent
    )
      return 'The chat budget is spent. Check /cost.';
    try {
      const connection = child.workerConnection?.();
      if (connection === 'pending') return 'The account check is pending. Wait for it to finish.';
      if (connection === 'changed' || session.canContinueRecipient?.() === false)
        return 'The connection changed. Review /models before starting a new agent.';
      if (connection === 'busy') return 'The route is busy. Wait for capacity before trying again.';
    } catch {
      return 'Cannot verify the current connection. Check /models.';
    }
    return undefined;
  }

  /** The one turn-admission token check, shared by the first turn and every descendant-delivery turn. */
  #tokenRefusal(worker: Worker): string | undefined {
    const tokenCap = this.#options.childMaxTotalTokens ?? 0;
    if (tokenCap === 0) return undefined;
    const { tokens, complete } = workerUsage(worker);
    if (!complete || !Number.isSafeInteger(tokenCap) || tokenCap < 0) {
      return 'Cannot verify the token budget. Worker usage is missing, incomplete or still pending.';
    }
    const usedTokens = tokens.input + tokens.output;
    if (usedTokens < tokenCap) return undefined;
    return `The worker used ${usedTokens.toLocaleString('en-US')} of ${tokenCap.toLocaleString('en-US')} tokens. No follow-up sent.`;
  }

  #enforceTokenCap(worker: Worker): boolean {
    const reason = this.#tokenRefusal(worker);
    if (reason === undefined) return false;
    this.#fail(worker, reason);
    return true;
  }

  /** A child that never settles is failed and cancelled; "slow" and "stuck" must not look identical forever. */
  #armTimeout(worker: Worker, durationMs?: number): void {
    if (worker.timeout !== undefined) clearTimeout(worker.timeout);
    const timeoutMs = durationMs ?? this.#options.workerTimeoutMs ?? DELEGATION_WORKER_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return;
    worker.timeoutStartedAt = this.#options.now();
    worker.timeoutRemainingMs = timeoutMs;
    worker.timeoutElapsedUntil = performance.now() + timeoutMs;
    worker.timeout = setTimeout(() => {
      worker.timeout = undefined;
      if (isSettled(worker.status) && worker.settling !== true) return;
      this.#fail(worker, 'The worker exceeded its time limit and was stopped.');
      worker.releaseWhenRunEnds = worker.turnRunning;
      try {
        worker.built?.session.cancel();
      } catch {
        // The recorded failure is the outcome; a terminal session has nothing left to cancel.
      }
      worker.endedAt ??= this.#options.now();
      void this.#settle(worker);
    }, timeoutMs);
    worker.timeout.unref?.();
  }

  /** Pause the worker's total wall clock while a person decides; the question has its own timeout. */
  #pauseTimeout(worker: Worker): void {
    if (worker.timeout === undefined) {
      worker.timeoutRemainingMs = 0;
      return;
    }
    clearTimeout(worker.timeout);
    worker.timeout = undefined;
    const remaining =
      worker.timeoutRemainingMs ?? this.#options.workerTimeoutMs ?? DELEGATION_WORKER_TIMEOUT_MS;
    const elapsed = Math.max(
      0,
      this.#options.now() - (worker.timeoutStartedAt ?? this.#options.now()),
    );
    const elapsedLeft =
      worker.timeoutElapsedUntil === undefined
        ? remaining
        : Math.ceil(worker.timeoutElapsedUntil - performance.now());
    worker.timeoutRemainingMs = Math.max(1, Math.min(remaining - elapsed, elapsedLeft));
  }

  /** The bounded activity-row form of a question: every header and question, never an option body. */
  #questionText(request: AskUserRequest): string {
    if (request.questions.length === 0) return 'The worker asked a question.';
    const text = request.questions
      .map((question) => `${question.header}: ${question.question}`)
      .join(' · ')
      .replace(/\s+/gu, ' ')
      .trim();
    return text.length <= 500 ? text : `${text.slice(0, 499)}…`;
  }

  /**
   * The child's `ask_user` delegate. It holds the child turn while the parent model asks the person; the parent's
   * `delegation_control {action:'answer'}` resolves it. A timeout or a host with no relay resolves it as a skip,
   * so a child is never stranded on a missing route.
   */
  #relayQuestion(
    worker: Worker,
    request: AskUserRequest,
    signal?: DelegationAbortSignal,
  ): Promise<AskUserAnswer> {
    return new Promise<AskUserAnswer>((resolve, reject) => {
      if (this.#closed || isTerminated(worker)) {
        resolve({ kind: 'skipped' });
        return;
      }
      if (this.#options.onQuestion === undefined || this.#pendingQuestion(worker) !== undefined) {
        resolve({ kind: 'skipped' });
        return;
      }
      const questionText = request.questions
        .flatMap((question) => [
          question.header,
          question.question,
          ...question.options.flatMap((option) => [option.label, option.description]),
        ])
        .join('\n');
      if (
        redactSourceExcerpt(questionText) !== questionText ||
        looksLikeProviderKey(questionText)
      ) {
        this.#options.onProgress(
          `${worker.name} asked a question containing credential-shaped text; the question was not relayed.`,
        );
        resolve({ kind: 'skipped' });
        return;
      }
      // The recipient must see the exact card. Replacing a quoted
      // handle here would change its identity or an answer option.
      const displayed = displayText(questionText);
      if (this.#inert(displayed) !== displayed) {
        this.#options.onProgress(
          'Worker question skipped because it included a private worker reference.',
        );
        resolve({ kind: 'skipped' });
        return;
      }
      const revision = ++worker.questionRevision;
      const timeoutMs = this.#options.questionTimeoutMs ?? 10 * 60_000;
      const expires =
        Number.isFinite(timeoutMs) && timeoutMs > 0 ? performance.now() + timeoutMs : undefined;
      const timer =
        expires !== undefined
          ? setTimeout(() => {
              if (worker.questionRevision === revision) this.#clearQuestion(worker, 'timeout');
            }, timeoutMs)
          : undefined;
      timer?.unref?.();
      const onAbort = (): void => {
        if (worker.questionRevision === revision) this.#clearQuestion(worker, 'aborted');
      };
      const cleanup = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      const pending: PendingQuestion = {
        rejected: false,
        current: () => questionCurrent(signal),
        binding: new AbortController(),
        expires,
        request,
        resolve,
        reject,
        timer,
        cleanup,
      };
      worker.question = pending;
      signal?.addEventListener('abort', onAbort);
      if (signal?.aborted) {
        onAbort();
        return;
      }
      // Waiting for a person is not the worker being slow: pause the total wall clock, then resume the
      // REMAINING time after the answer instead of granting a fresh window.
      worker.waitingSince = this.#options.now();
      this.#pauseTimeout(worker);
      this.#waits.changed(worker.id);
      this.#updateActivity(worker);
      try {
        const question = { worker: this.#snapshot(worker), request };
        if (!this.#reserveFrame(question)) {
          this.#clearQuestion(worker, 'unavailable');
          return;
        }
        worker.currentDelivery = question;
        // The recipient queue can still reject this frame. An admitted
        // question withdrawn during the callback did reach the recipient.
        this.#options.onQuestion(question);
        if (pending.rejected) return;
        let duplicate = false;
        for (const other of this.#workers.values()) {
          if (other === worker) continue;
          const waiting = this.#pendingQuestion(other);
          if (waiting && isDeepStrictEqual(waiting.request, request)) {
            duplicate = true;
            const previous = waiting.binding;
            waiting.binding = new AbortController();
            previous.abort();
          }
        }
        if (duplicate && worker.currentDelivery === question)
          this.#options.onProgress(
            'Several workers asked the same question. Check /activity. A fresh card needs the exact live question. Unanswered questions can time out.',
          );
        if (worker.currentDelivery !== question) return;
        this.#appendTranscript(worker, {
          role: 'question',
          text: questionText,
        });
      } catch {
        if (worker.question === pending) this.#clearQuestion(worker, 'unavailable');
      }
    });
  }

  #clearQuestion(
    worker: Worker,
    disposition: 'answered' | 'skipped' | 'aborted' | 'timeout' | 'unavailable' | 'stopped',
    text?: string,
    answers?: readonly AskUserQuestionAnswer[],
  ): void {
    const pending = worker.question;
    if (pending === undefined) return;
    pending.rejected = disposition === 'unavailable';
    worker.question = undefined;
    this.#waits.changed(worker.id);
    if (worker.waitingSince !== undefined) {
      worker.waitingMs += Math.max(0, this.#options.now() - worker.waitingSince);
      delete worker.waitingSince;
    }
    const source = worker.currentDelivery;
    if (
      source &&
      'request' in source &&
      (disposition === 'answered' || disposition === 'skipped')
    ) {
      const relay = this.#relays.get(source);
      if (relay) relay.resolved = true;
    }
    if (worker.currentDelivery) this.#tree.retention.take(worker.currentDelivery);
    delete worker.currentDelivery;
    pending.cleanup();
    pending.binding.abort();
    this.#updateActivity(worker);
    if (disposition === 'answered') {
      this.#appendTranscript(worker, {
        role: 'answer',
        text: text ?? '',
      });
      pending.resolve({
        kind: 'answered',
        noteEvidenceIneligible: true,
        // Keep each selection and typed answer on its own question across hops.
        // A direct free-text response has no separate choices.
        answers:
          answers ??
          pending.request.questions.map(() => ({
            selected: [],
            ...(text === undefined ? {} : { other: text }),
          })),
      });
    } else if (disposition !== 'aborted') {
      // The child receives the existing no-answer contract. Preserve what
      // actually ended the wait separately in the operator's Chat flow.
      const reason = {
        skipped: 'The question was skipped.',
        timeout: 'The question timed out.',
        unavailable: 'The question could not be relayed.',
        stopped: 'The question was stopped.',
      };
      this.#appendTranscript(worker, { role: 'notice', text: reason[disposition] });
      pending.resolve({ kind: 'skipped' });
    } else {
      this.#appendTranscript(worker, { role: 'notice', text: 'The question was stopped.' });
      const error = new Error('The worker question was stopped.');
      error.name = 'AbortError';
      pending.reject(error);
    }
    // Resume the paused wall clock with what was left; a question does not reset the worker's total bound.
    if (!isSettled(worker.status)) this.#armTimeout(worker, worker.timeoutRemainingMs);
  }

  #postChildFrame(worker: Worker, delivery: DelegatedOutcome | DelegatedQuestion): void {
    const nested = worker.nested;
    const check = {};
    if (!nested?.isDeliveryPending(delivery, check)) {
      if ('request' in delivery) throw new Error('Worker question unavailable.');
      return;
    }
    // A consumed result or answered question must not evict an unread sibling.
    worker.childFrames = worker.childFrames.filter((frame) =>
      nested.isDeliveryPending(frame.delivery, check),
    );
    // A worker's descendant frames are a delivery queue, not a transcript. Bound it so a long-lived lead
    // cannot grow the parent's memory without limit; the full dispositions stay readable via its nested host.
    if (worker.childFrames.length >= DELEGATION_MAX_CHILD_FRAMES) {
      // A newer frame cannot displace one already promised to this parent.
      if ('request' in delivery) throw new Error('Worker question capacity reached.');
      nested.recordDelivery(delivery, { state: 'dropped' });
      worker.childFramesDropped += 1;
    } else worker.childFrames.push({ delivery });
    // Preserve the operator copy separately from the recipient's frame.
    const child = this.operator.result(delivery.worker.id);
    const notice = workerData(
      'request' in delivery || delivery.revision !== undefined || child.status !== 'ok'
        ? delivery
        : { ...delivery, worker: child.worker, result: child.result },
      true,
    );
    this.#appendTranscript(worker, {
      role: 'notice',
      text: [notice.header, notice.body].join('\n'),
    });
    this.#wakeChild(worker);
  }

  #childLossNotice(dropped: number): string[] {
    if (dropped === 0) return [];
    const plural = dropped === 1 ? '' : 's';
    return [
      `[Host notice: ${String(dropped)} earlier descendant result or question frame${plural} could not be delivered because this worker's delivery queue was full. Their recorded results remain readable with delegation_status; do not assume they were included here.]`,
    ];
  }

  #wakeChild(worker: Worker): void {
    const wake = worker.childWake;
    if (wake === undefined) return;
    delete worker.childWake;
    wake.resolve();
  }

  #waitChild(worker: Worker): Promise<void> {
    worker.childWake ??= deferred();
    return worker.childWake.promise;
  }

  /**
   * Deliver everything this worker's own workers produced at ITS safe boundaries. A worker that started work
   * does not settle until that work is settled and its results/questions have had a turn to land, so a root
   * result never says "done" while a grandchild is still running.
   */
  async #drainDescendants(worker: Worker): Promise<void> {
    const nested = worker.nested;
    if (nested === undefined) return;
    let held = false;
    while (!this.#closed && !isTerminated(worker)) {
      const live = nested
        .list()
        .some((entry) => entry.status === 'starting' || entry.status === 'running');
      if (worker.childFrames.length === 0 && worker.childFramesDropped === 0) {
        if (!live) {
          if (worker.lastTurn?.status === 'failed') this.#fail(worker, worker.lastTurn.error);
          return;
        }
        await this.#waitChild(worker);
        continue;
      }
      const dropped = worker.childFramesDropped;
      worker.childFramesDropped = 0;
      // A delegation_status call waiting on settlement can consume the result after it was posted.
      const check = {};
      worker.childFrames = worker.childFrames.filter((frame) =>
        nested.isDeliveryPending(frame.delivery, check),
      );
      // The lead's provisional text cannot stand in for undelivered child
      // reports. Join already dispatched siblings without another model turn.
      if (held || this.#options.usageStopped?.()) {
        held = true;
        for (const frame of worker.childFrames)
          nested.recordDelivery(frame.delivery, { state: 'dropped' });
        worker.childFrames.length = 0;
        worker.lastTurn = { status: 'failed', error: USAGE_HOLD };
        continue;
      }
      const { frames, text } = workerBatch(
        worker.childFrames,
        (frame) => workerData(frame.delivery, true),
        this.#childLossNotice(dropped).join('\n'),
      );
      if (frames.length === 0) {
        if (!dropped) continue;
        if (worker.lastTurn?.status === 'failed') {
          this.#appendTranscript(worker, {
            role: 'notice',
            text: this.#childLossNotice(dropped).join('\n'),
          });
          continue;
        }
      }
      worker.childFrames.splice(0, frames.length);
      const ok = await this.#sendChildTurn(worker, text, nested, frames);
      if (!ok) return;
    }
  }

  async #sendChildTurn(
    worker: Worker,
    text: string,
    nested: DelegationHost,
    frames: readonly Frame<ChildFrame>[],
  ): Promise<boolean> {
    const built = worker.built;
    const record = (details: Omit<WorkerDeliveryUpdate, 'id' | 'revision' | 'parentId'>) => {
      for (const frame of frames)
        nested.recordDelivery(frame.source.delivery, { ...details, clipped: frame.clipped });
    };
    if (
      built === undefined ||
      isTerminated(worker) ||
      worker.agent.fallback_chain?.length ||
      this.#enforceTokenCap(worker)
    ) {
      record({ state: 'dropped' });
      return false;
    }
    const attempt: NonNullable<Worker['childAttempt']> = { uncertain: false, response: 'unknown' };
    const prior = built.session.lastRequestComposition?.();
    let sentWithoutProbe = false;
    for (const { source } of frames) nested.beginDelivery(source.delivery);
    worker.childAttempt = attempt;
    worker.status = 'running';
    worker.turnRunning = true;
    worker.assistantText = '';
    worker.assistantEntry = undefined;
    delete worker.lastTurn;
    const delivery = nested.trackDeliveries(frames.map(({ source }) => source.delivery));
    const finish = built.liveEvidence?.work.begin(
      returnOrigin(frames.map(({ source }) => source.delivery)),
    );
    try {
      if (frames.length === 0) await built.session.sendMessage(text);
      else {
        const owner = built.liveEvidence;
        if (!owner) throw new Error('This worker cannot receive reports.');
        owner.bindRevision(
          (check) => built.session.canContinueRecipient?.() === true && delivery.current(check),
          undefined,
          () => {
            attempt.retired = true;
          },
        );
        const evidence = owner.automatic(
          frames.map(({ source, data, clipped }) => ({ source: source.delivery, data, clipped })),
          (source, check) => nested.deliveryRevision(source, check),
        );
        // Without a composition probe only a finished response confirms delivery.
        // A failure before sendMessage is still a known drop.
        sentWithoutProbe = built.session.lastRequestComposition === undefined;
        await built.session.sendMessage(text, undefined, evidence);
        if (sentWithoutProbe && attempt.response !== 'finished') attempt.uncertain = true;
      }
    } catch (cause) {
      if (sentWithoutProbe) attempt.uncertain = true;
      if (!isTerminated(worker))
        this.#fail(worker, expectedReason(cause) ?? 'The worker’s turn failed.');
      return false;
    } finally {
      finish?.();
      delivery.end();
      delete worker.childAttempt;
      built.liveEvidence?.bindRevision(undefined);
      const recordAttempt = () => {
        // Child sessions are ephemeral. A completed response has no durable parent frame.
        if (
          attempt.uncertain ||
          sentWithoutProbe ||
          built.session.lastRequestComposition?.() !== prior
        )
          record({
            state: attempt.uncertain ? 'unknown' : 'sent',
            response: attempt.response,
            frame: 'missing',
          });
        else record({ state: 'dropped' });
      };
      recordAttempt();
      worker.turnRunning = false;
    }
    // A cancelled card retires this delivery only. Keep the interrupted
    // outcome unless a separate, current frame earns a new turn. Never
    // restore the batch, extend the clock or promote the previous answer.
    if (
      attempt.retired &&
      attempt.cancelled &&
      !attempt.uncertain &&
      !isTerminated(worker) &&
      !this.#closed &&
      built.session.canContinueRecipient?.() === true
    ) {
      delete worker.result;
      delete worker.displayResult;
      return true;
    }
    this.#applyTurn(worker);
    return isCompleted(worker);
  }

  #appendTranscript(worker: Worker, entry: DelegationTranscriptEntry): DelegationTranscriptEntry {
    if (worker.transcript.length >= DELEGATION_TRANSCRIPT_MAX_ENTRIES) worker.transcript.shift();
    const stored = {
      ...entry,
      text: transcriptText(displayText(entry.text)),
      ...(entry.toolId === undefined ? {} : { toolId: displayText(entry.toolId) }),
    };
    worker.transcript.push(stored);
    return stored;
  }

  #sealAssistant(worker: Worker): void {
    // Scan one coherent message, including text beyond the visible prefix.
    // Never store a credential fragment merely because it straddled a token.
    const entry = worker.assistantEntry;
    if (!entry) return;
    entry.text = transcriptText(displayText(worker.assistantText));
    worker.assistantEntry = undefined;
  }

  #observe(worker: Worker, event: SessionStreamHandleEvent): void {
    switch (event.type) {
      case 'agent:token':
        if (worker.settledOnce || isTerminated(worker)) return;
        // The retained prefix is already larger than the result limit. Only the final
        // message of this turn determines truncation, even after a long previous reply.
        if (worker.assistantText.length < DELEGATION_RESULT_MAX_CHARS * 2)
          worker.assistantText += event.token;
        worker.assistantEntry ??= this.#appendTranscript(worker, {
          role: 'assistant',
          text: 'Reply in progress.',
        });
        return;
      case 'agent:tool_call':
        worker.calls++;
        this.#updateActivity(worker);
        // The final assistant message is the text after the last tool round-trip (the persister's rule).
        this.#sealAssistant(worker);
        worker.assistantText = '';
        this.#appendTranscript(worker, {
          role: 'tool',
          toolId: event.toolId,
          text: transcriptInput(event.toolInput),
        });
        return;
      case 'agent:tool_result':
        if (event.success) worker.successes++;
        else worker.errors++;
        this.#updateActivity(worker);
        this.#appendTranscript(worker, {
          role: 'tool_result',
          toolId: event.toolId,
          ok: event.success,
          text: event.outputSummary,
        });
        return;
      case 'cost:usage_pending':
      case 'cost:usage_disposition':
      case 'cost:updated':
        worker.usageComplete =
          event.usageCoverage !== undefined && isUsageCoverageComplete(event.usageCoverage);
        if (event.type !== 'cost:updated') {
          this.#updateActivity(worker);
          return;
        }
        worker.receipts.input += event.inputTokens;
        worker.receipts.output += event.outputTokens;
        if (event.priced === false) worker.unpriced = true;
        if (
          Number.isSafeInteger(event.cumulativeCostMicrocents) &&
          event.cumulativeCostMicrocents >= 0
        ) {
          const previous = worker.costMicrocents;
          worker.costMicrocents = event.cumulativeCostMicrocents;
          // Every host in the tree shares this counter, so a grandchild's spend counts at the root gate too.
          this.#tree.recordSpend(worker.costMicrocents - previous);
        }
        this.#updateActivity(worker);
        return;
      case 'session:compaction_failed':
        if (worker.childAttempt && event.deliveryUncertain) worker.childAttempt.uncertain = true;
        return;
      case 'session:compacted':
      case 'session:turn_completed': {
        if (worker.childAttempt && event.type === 'session:turn_completed') {
          if (event.deliveryUncertain) worker.childAttempt.uncertain = true;
          worker.childAttempt.cancelled = event.error?.code === 'cancelled';
          worker.childAttempt.response =
            event.stopReason === 'stop' && !event.error && displayText(worker.assistantText).trim()
              ? 'finished'
              : 'interrupted';
        }
        worker.turnTokens.input += event.tokensUsed.input;
        worker.turnTokens.output += event.tokensUsed.output;
        if (
          event.type === 'session:turn_completed' &&
          !worker.settledOnce &&
          !isTerminated(worker)
        ) {
          worker.turns++;
          if (worker.turnModels.length === 32) worker.turnModels.shift();
          worker.turnModels.push(
            event.tokensUsed.model === undefined
              ? undefined
              : displayText(event.tokensUsed.model).slice(0, 256),
          );
        }
        this.#updateActivity(worker);
        if (event.type === 'session:compacted' || worker.settledOnce) return;
        this.#sealAssistant(worker);
        // A timeout or operator stop already settled the worker; a completion the cancellation raced with must not
        // turn a recorded failure or stop into a success.
        if (isTerminated(worker)) return;
        const replyError =
          event.error?.message ??
          incompleteReply[event.stopReason] ??
          (event.stopReason === 'stop' && !displayText(worker.assistantText).trim()
            ? 'The worker ended without a final reply. Review any effects in Activity.'
            : undefined);
        if (replyError !== undefined) {
          const error = worker.singleRead?.failure
            ? worker.singleRead.failure + ' ' + replyError
            : replyError;
          worker.lastTurn = { status: 'failed', error };
          this.#appendTranscript(worker, { role: 'error', text: error });
          return;
        }
        if (event.stopReason === 'aborted') {
          worker.lastTurn = { status: 'stopped' };
          this.#appendTranscript(worker, { role: 'notice', text: 'The turn was stopped.' });
          return;
        }
        const bounded = boundedResult(worker.assistantText);
        if (
          worker.singleRead &&
          (!worker.singleRead.complete ||
            this.#inert(displayText(worker.assistantText)) !== worker.assistantText ||
            worker.built?.liveEvidence?.attempts.at(-1)?.stopReason !== 'stop' ||
            worker.calls !== 1 ||
            worker.successes !== 1 ||
            event.deliveryUncertain ||
            !workerUsage(worker).complete ||
            worker.unpriced ||
            event.stopReason !== 'stop' ||
            bounded.truncated)
        ) {
          const reason =
            worker.singleRead.failure ??
            'One complete read and a final answer were required. Check Activity before continuing.';
          worker.lastTurn = { status: 'failed', error: reason };
          this.#appendTranscript(worker, { role: 'error', text: reason });
          return;
        }
        worker.lastTurn = {
          status: 'completed',
          result: bounded.result,
          truncated: bounded.truncated,
        };
        return;
      }
      case 'session:cancelled':
        // Late usage receipts are still evidence. A stale cancellation is
        // never evidence that a published completion changed disposition.
        if (worker.settledOnce) return;
        this.#sealAssistant(worker);
        // A timeout already recorded the graver disposition; the cancellation it requested must not downgrade it.
        if (worker.status !== 'failed') {
          this.#markStopped(worker);
          worker.lastTurn = { status: 'stopped' };
        }
        this.#appendTranscript(worker, { role: 'notice', text: 'The worker was stopped.' });
        return;
      default:
        return;
    }
  }

  #markStopped(worker: Worker): void {
    worker.status = 'stopped';
    if (worker.singleRead?.failure) worker.error = worker.singleRead.failure;
  }

  #fail(worker: Worker, error: string): void {
    worker.status = 'failed';
    const readFailure = worker.singleRead?.failure;
    worker.error =
      readFailure && !error.startsWith(readFailure) ? readFailure + ' ' + error : error;
    // A previous answer is retained for an explicit stop only. A failed turn
    // may return its own partial text, never a queued or provisional answer.
    delete worker.result;
    delete worker.displayResult;
    worker.truncated = false;
  }

  #applyTurn(worker: Worker): void {
    this.#sealAssistant(worker);
    if (isTerminated(worker)) return;
    const turn = worker.lastTurn;
    if (turn === undefined) {
      this.#fail(worker, 'The worker ended without a completion event.');
      return;
    }
    if (turn.status === 'completed') {
      worker.status = 'completed';
      worker.result = turn.result;
      worker.truncated = turn.truncated;
      this.#guardResult(worker);
      delete worker.error;
      return;
    }
    if (turn.status === 'failed') {
      this.#fail(worker, turn.error);
      if (!worker.singleRead && displayText(worker.assistantText).trim()) {
        const bounded = boundedResult(worker.assistantText);
        worker.result = bounded.result;
        worker.truncated = bounded.truncated;
        this.#guardResult(worker);
      }
      return;
    }
    this.#markStopped(worker);
  }

  /**
   * Stop one worker. A settled worker is left exactly as it settled: an operator who presses Stop on a completed
   * row must not turn `completed` into `stopped`. A stop does NOT spend a parent turn: the result stays recorded
   * (and is readable through `/activity` or `delegation_status`), but it is not auto-delivered. Returns whether a
   * live worker was actually asked to stop.
   */
  #stop(worker: Worker): boolean {
    // A worker draining its own workers still owns live work even after its last turn completed.
    if (isSettled(worker.status) && worker.settling !== true) return false;
    this.#markStopped(worker);
    if (this.#depth === 0) worker.selection?.finish();
    this.#tree.reports.settle(worker.id, false, this.#options.now(), () => undefined);
    worker.settling = false;
    this.#clearSteeringTimer(worker);
    worker.pending.length = 0;
    this.#wakeChild(worker);
    if (worker.nested && (!this.#closed || this.#preserveReports))
      worker.nested.#preserveReports = true;
    void worker.nested?.close();
    if (worker.timeout !== undefined) {
      clearTimeout(worker.timeout);
      worker.timeout = undefined;
    }
    try {
      worker.built?.session.cancel();
    } catch {
      // A cancel of an already-terminal session is a no-op; the worker is stopped either way.
    }
    worker.endedAt ??= this.#options.now();
    if (worker.run !== undefined) worker.releaseWhenRunEnds = true;
    this.#releaseTree(worker);
    this.#options.onStateChange?.();
    // The operator/model stop is the settlement. A later turn completion must not deliver it again.
    worker.settledOnce = true;
    this.#clearQuestion(worker, 'stopped');
    this.#endAccess(worker);
    notifySettlement(worker);
    this.#recordActivity(worker);
    this.#trackDetails(worker);
    this.#options.onProgress(`${worker.name} stopped.`);
    return true;
  }

  #releaseTree(worker: Worker): void {
    if (worker.treeReleased) return;
    // A cooperative cancel may be ignored by a provider for a while. The visible row can say stopped, but
    // the live-worker slot stays taken until the call actually ends; otherwise a maxActive=1 tree admits a
    // second worker beside a provider call that is still running.
    if (worker.releaseWhenRunEnds === true && worker.run !== undefined) {
      void worker.run.then(
        () => this.#releaseTreeNow(worker),
        () => this.#releaseTreeNow(worker),
      );
      return;
    }
    this.#releaseTreeNow(worker);
  }

  #releaseTreeNow(worker: Worker): void {
    if (worker.treeReleased) return;
    worker.treeReleased = true;
    this.#tree.release();
    if (isTerminated(worker)) this.#releaseContext(worker);
  }

  #postOutcome(outcome: DelegatedOutcome): void {
    const failed = () => {
      this.recordDelivery(outcome, { state: 'dropped' });
      this.#cleanupNotice('Worker result could not be queued. Check Activity.');
    };
    try {
      // The host callback is synchronous, but an async observer may
      // also reject after the outcome has already been published.
      const posted: unknown = this.#options.onSettled(outcome);
      if (posted instanceof Promise) void posted.catch(failed);
    } catch {
      failed();
    }
  }

  #publishSettlement(worker: Worker) {
    notifySettlement(worker);
    if (this.#depth === 0) worker.selection?.finish();
    const outcome = this.#outcome(worker);
    if (!worker.modelRead && worker.status !== 'stopped') worker.currentDelivery = outcome;
    this.#recordActivity(worker);
    if (worker.currentDelivery === outcome) {
      if (worker.status === 'failed' && !this.#reserveFrame(outcome))
        this.recordDelivery(outcome, { state: 'dropped' });
      else this.#armReturn(worker);
    }
    this.#tree.reports.settle(
      worker.id,
      this.#usableReport(worker) && !worker.truncated && worker.displayResult === undefined,
      this.#options.now(),
      (frame) => this.#postOutcome(frame),
    );
    this.#park(worker);
    if (worker.status !== 'stopped' && worker.currentDelivery === outcome)
      this.#postOutcome(outcome);
    this.#announceSettlement(worker);
  }
  #reportNested(worker: Worker, status: Exclude<NestedProgress['status'], 'refused'>) {
    return (
      this.#parentPath !== undefined &&
      this.#nestedProgress({ parent: this.#parentPath, name: worker.displayName, status })
    );
  }

  #announceSettlement(worker: Worker) {
    if (
      worker.status === 'completed' &&
      (worker.summarized || this.#reportNested(worker, worker.reopened ? 'followUp' : 'completed'))
    )
      return;
    if (worker.status === 'completed')
      this.#options.onProgress(`${worker.name} completed · /activity has its result.`);
    else
      this.#options.onProgress(
        worker.status === 'failed'
          ? `${worker.name} failed · /activity has its recorded disposition.`
          : `${worker.name} stopped.`,
      );
  }
  async #settle(worker: Worker): Promise<void> {
    if (worker.settledOnce) return;
    worker.settling = false;
    if (isTerminated(worker)) {
      this.#clearSteeringTimer(worker);
      worker.pending.length = 0;
      this.#wakeChild(worker);
      // No further turn can drain the subtree. Cancel it and join its bounded
      // shutdown before publishing the lead, including a timeout during a drain.
      if (worker.nested && (!this.#closed || this.#preserveReports))
        worker.nested.#preserveReports = true;
      if (worker.nested !== undefined) await worker.nested.close();
      // A timeout and the cancelled turn can reach settlement together.
      if (worker.settledOnce) return;
    }
    worker.settledOnce = true;
    if (worker.status === 'failed') incident('worker_failed');
    this.#releaseTree(worker);
    if (worker.timeout !== undefined) {
      clearTimeout(worker.timeout);
      worker.timeout = undefined;
    }
    this.#clearQuestion(worker, 'stopped');
    this.#options.onStateChange?.();
    worker.endedAt ??= this.#options.now();
    if (this.#closed) {
      notifySettlement(worker);
      // An ancestor can close us during the bounded join above. Finish the
      // retained summary once, without posting a frame to the closed parent.
      if (this.#parentId !== undefined) this.#recordActivity(worker);
      return;
    }
    this.#publishSettlement(worker);
  }

  /** Executing children keep an active slot while asking. Failures release
   * their session. Only their pending frames need a separate reservation. */
  #reserveFrame(source: DelegatedOutcome | DelegatedQuestion): boolean {
    const available = this.#tree.retention.hold(
      source,
      Buffer.byteLength(JSON.stringify(source)),
      () => {},
    );
    if (!available)
      this.#cleanupNotice(
        'Worker delivery capacity reached. Open /activity to inspect the worker.',
      );
    return available;
  }

  #cancelDeadline(worker: Worker): void {
    if (!worker.returnDeadline) return;
    worker.returnDeadline.close();
    delete worker.returnDeadline;
  }

  #expireReturn(worker: Worker): void {
    const frame = worker.currentDelivery;
    if (frame && !('request' in frame))
      this.recordDelivery(frame, { state: worker.deliveryInFlight ? 'unknown' : 'dropped' });
  }

  #returnWindow(worker: Worker, now: number, deadline: number) {
    const window = returnWindow(now, deadline);
    window.checkedThrough = Math.max(now, worker.endedAt ?? now);
    if (worker.result !== undefined) {
      window.checkedThrough = Math.max(window.checkedThrough, worker.timeoutStartedAt ?? now);
      window.elapsedUntil = Math.min(window.elapsedUntil, worker.timeoutElapsedUntil ?? Infinity);
    }
    return window;
  }

  #armReturn(worker: Worker): void {
    const now = this.#options.now();
    const end =
      // A failure without any report is a local status notification, including
      // the timeout itself. Partial reports still use the original deadline.
      worker.result !== undefined &&
      worker.timeoutStartedAt !== undefined &&
      worker.timeoutRemainingMs !== undefined
        ? worker.timeoutStartedAt + worker.timeoutRemainingMs
        : Number.POSITIVE_INFINITY;
    const expires = Math.min((worker.endedAt ?? now) + 5 * 60_000, end);
    worker.resultExpires = expires;
    const watch = watchReturn(this.#returnWindow(worker, now, expires), () => {
      if (worker.returnDeadline === watch) this.#expireReturn(worker);
    });
    if (!watch.current(now)) {
      this.#expireReturn(worker);
      return;
    }
    worker.returnDeadline = watch;
  }

  #trackDetails(worker: Worker) {
    if (
      this.#closed ||
      worker.tracked ||
      !worker.treeReleased ||
      !worker.settledOnce ||
      worker.built ||
      worker.currentDelivery ||
      worker.reviews?.size ||
      this.#workers.get(worker.id) !== worker
    )
      return;
    const { id } = worker;
    const release = () => {
      if (this.#workers.get(id) !== worker) return;
      this.#workers.delete(id);
      this.#waits.changed(id);
      this.#projection.detach(id);
    };
    worker.tracked = true;
    const details = {
      bytes: this.#charge(worker),
      release,
      pinned: () => !!worker.reviews?.size || this.#tree.reports.held(id),
    };
    if (
      !this.#tree.reports.archive(
        worker,
        this.#outcome(worker),
        worker.revision,
        'Released',
        this.#options.now(),
        undefined,
        details,
      )
    )
      release();
  }
  #revoke(worker: Worker) {
    this.#waits.changed(worker.id);
    if (!worker.settledOnce) this.#stop(worker);
    else {
      this.#expireReturn(worker);
      this.#releaseContext(worker);
      this.#updateActivity(worker);
    }
  }
  #endAccess(worker: Worker) {
    if (!worker.built) delete worker.retained;
    if (!worker.taskOnly) return;
    delete worker.approvedRevision;
    worker.unlinkRenewal?.();
    delete worker.unlinkRenewal;
    worker.releaseFacts?.();
    delete worker.releaseFacts;
    worker.unlinkFacts?.();
    delete worker.unlinkFacts;
    worker.unlinkChoice?.();
    delete worker.unlinkChoice;
    if (!this.#depth) worker.selection?.releaseReturn();
  }
  #park(worker: Worker): void {
    if (worker.settledOnce && !worker.currentDelivery) this.#endAccess(worker);
    if (!worker.built) this.#trackDetails(worker);
    if (
      this.#closed ||
      worker.status !== 'completed' ||
      !worker.settledOnce ||
      worker.turnRunning ||
      !worker.built
    )
      return;
    const charge = this.#charge(worker);
    this.#parkCharge(worker, charge);
  }
  #charge(worker: Worker) {
    const session = worker.built?.session.retainedConversation;
    return session && session.bytes === undefined
      ? Number.POSITIVE_INFINITY
      : (session?.bytes ?? 0) +
          Buffer.byteLength(
            JSON.stringify([
              worker.agent,
              worker.transcript,
              worker.result,
              worker.displayResult,
              worker.currentDelivery,
              this.#projection.assignments.get(worker.id),
              worker.grant,
              worker.turnModels,
              worker.role,
              worker.finalAttempts,
              worker.error,
              worker.taskSummary,
              [...worker.disclosures],
            ]),
          );
  }
  #holdReview(worker: Worker) {
    if (this.#closed || !worker.settledOnce || worker.status !== 'completed') return;
    if (!this.#tree.retention.hold(worker, this.#charge(worker), () => {})) return;
    const token = {};
    worker.reviews ??= new Set();
    worker.reviews.add(token);
    return () => {
      if (!worker.reviews?.delete(token)) return;
      if (!worker.reviews.size) {
        if (!worker.built) this.#tree.retention.take(worker);
        this.#park(worker);
      }
    };
  }
  #parkCharge(worker: Worker, charge: number) {
    const dispose = () => {
      if (worker.status !== 'completed' || !worker.settledOnce) return;
      this.#releaseContext(worker);
      this.#updateActivity(worker);
    };
    const ledger = this.#tree.retention;
    if (worker.reviews?.size) return;
    if (worker.currentDelivery) {
      if (ledger.hold(worker, charge, dispose)) return;
      // A new delivery has not been promised yet. Keep the local report and let
      // the parent collect it instead of silently evicting an older frame.
      this.#cancelDeadline(worker);
      delete worker.currentDelivery;
      this.#recordDelivery(worker, { state: 'dropped' });
      this.#endAccess(worker);
    }
    ledger.park(worker, charge, dispose);
    this.#updateActivity(worker);
  }

  #forgetScope(worker: Worker): { id: string; revision: number }[] | undefined {
    if (
      this.#closed ||
      !worker.built ||
      !worker.settledOnce ||
      worker.status !== 'completed' ||
      worker.currentDelivery ||
      worker.turnRunning ||
      this.#tree.reports.held(worker.id) ||
      worker.reviews?.size
    )
      return;
    const scope = [{ id: worker.id, revision: worker.revision }];
    const nested = worker.nested;
    if (nested)
      for (const child of nested.#workers.values()) {
        if (!child.built) continue;
        const branch = nested.#forgetScope(child);
        if (!branch) return;
        scope.push(...branch);
      }
    return scope;
  }

  #dispose(worker: Worker): void {
    this.#endAccess(worker);
    worker.unlinkFacts?.();
    delete worker.unlinkFacts;
    this.#cancelDeadline(worker);
    this.#tree.reports.untrack(worker.id);
    this.#projection.detach(worker.id);
    this.#releaseContext(worker);
  }

  #releaseContext(worker: Worker): void {
    const joined = worker.built
      ? this.#tree.closing(worker.built, this.#charge(worker))
      : undefined;
    this.#tree.retention.take(worker);
    // Failed workers release their session before settlement publishes
    // the failure. Keep the receipt witness until the return is resolved.
    worker.reviews?.clear();
    if (
      !worker.currentDelivery &&
      !(worker.status === 'failed' && worker.taskOnly && !worker.deliveryReceipt)
    ) {
      delete worker.retained;
      worker.unlinkFacts?.();
      delete worker.unlinkFacts;
      worker.unlinkChoice?.();
      delete worker.unlinkChoice;
    }
    const unsubscribe = worker.unsubscribe;
    delete worker.unsubscribe;
    const nested = worker.nested;
    delete worker.nested;
    if (nested && (!this.#closed || this.#preserveReports)) nested.#preserveReports = true;
    void nested?.close().catch(() => undefined);
    const built = worker.built;
    const captureRecipient = () => {
      if (built?.liveEvidence) worker.finalAttempts = built.liveEvidence.attempts;
      if (built && worker.source === 'catalog') {
        if (built.session.canContinueRecipient) {
          try {
            worker.sourceCurrent = built.session.captureRecipientCheck?.() ?? (() => false);
          } catch {
            worker.sourceCurrent = () => false;
          }
        }
      }
    };
    captureRecipient();
    delete worker.built;
    // Failed results acquire a return reservation in settle before
    // being indexed here. A delayed cancellation joins after settlement.
    if (worker.status === 'completed' || worker.status === 'stopped' || worker.releaseWhenRunEnds)
      this.#trackDetails(worker);
    if (built === undefined) return;
    if (worker.settledOnce && worker.status === 'completed') {
      try {
        built.session.cancel();
      } catch {
        this.#cleanupNotice('Worker cancellation could not be confirmed.');
      }
    }
    delete worker.lastTurn;
    worker.assistantText = '';
    worker.assistantEntry = undefined;
    // The child's host work is registered under the parent's work owner, so the parent's teardown already
    // joins it; this chain still closes the child's own output store and MCP connections (none today).
    // Keep listening for the last receipts until registered host work joins.
    void Promise.resolve()
      .then(() => built.whenHostSafeToClose?.())
      .then(() => this.#closeChildResources(built))
      .finally(() => unsubscribe?.())
      .finally(() => joined?.())
      .catch(() => this.#cleanupNotice('Worker host closure could not be confirmed.'));
  }

  #cleanupNotice(message: string): void {
    incident('cleanup_failed');
    try {
      this.#options.onProgress(message);
    } catch {
      // A failed diagnostic must not suppress independent cleanup.
    }
  }

  async #closeChildResources(built: DelegatedChildSession): Promise<void> {
    try {
      await built.closeMcp?.();
    } catch {
      this.#cleanupNotice('Worker MCP cleanup failed.');
    }
    try {
      await built.closeOutputStore?.();
    } catch {
      this.#cleanupNotice('Worker output-store cleanup failed.');
    }
  }

  #snapshot(worker: Worker, usage = workerUsage(worker)): DelegationSnapshot {
    const now = this.#options.now();
    const endedAt = worker.endedAt;
    const elapsedMs = Math.max(0, (endedAt ?? now) - worker.startedAt);
    const settling = !worker.settledOnce && isSettled(worker.status);
    return {
      id: worker.id,
      name: worker.name,
      agentId: worker.agentId,
      source: worker.source,
      grant: worker.grant,
      ...(worker.wiredTools === undefined ? {} : { wiredTools: [...worker.wiredTools] }),
      status: settling ? 'running' : worker.status,
      task: worker.taskSummary,
      startedAt: worker.startedAt,
      ...(endedAt === undefined ? {} : { endedAt }),
      elapsedMs,
      costMicrocents: worker.costMicrocents,
      costComplete: usage.complete && !worker.unpriced,
      tokens: usage.tokens,
      pendingMessages: worker.pending.length,
      resultAvailable: worker.settledOnce && worker.result !== undefined,
      ...(worker.agent.tools === undefined || worker.agent.tools.length === 0
        ? {}
        : { tools: [...worker.agent.tools] }),
      ...(worker.error === undefined
        ? {}
        : { error: transcriptText(this.#inert(displayText(worker.error)), 1_000) }),
      ...(worker.question === undefined
        ? {}
        : {
            question: this.#questionText(worker.question.request),
            questionRevision: worker.questionRevision,
          }),
    };
  }

  /** Operator-only coverage. Keep the strict tool and journal shapes unchanged. */
  #activitySnapshot(worker: Worker) {
    const usage = workerUsage(worker);
    const snapshot = this.#snapshot(worker, usage);
    return {
      ...snapshot,
      usageComplete: usage.complete && worker.settledOnce,
      costComplete: snapshot.costComplete === true && worker.settledOnce,
    };
  }

  #contextStatus(worker: Worker) {
    if (!worker.built) return 'released' as const;
    if (worker.currentDelivery) return 'pending' as const;
    const memory = worker.built.session.conversationVisibility;
    if (memory?.summarized) return 'summary' as const;
    if (memory?.visible === 0) return 'no-history' as const;
    return memory?.complete === false ? ('partial' as const) : ('idle' as const);
  }

  #operatorRow(worker: Worker) {
    const snapshot = this.#activitySnapshot(worker);
    return {
      ...snapshot,
      name: worker.displayName,
      task: displayText(worker.taskSummary),
      agentId: displayText(worker.agentId),
      ...(snapshot.error === undefined
        ? {}
        : { error: displayText(snapshot.error).slice(0, 1000) }),
      ...(snapshot.question === undefined ? {} : { question: displayText(snapshot.question) }),
      revision: worker.revision,
      ...(worker.reducedGrant ? { reducedGrant: true as const } : {}),
      ...(worker.modelRead ? { toolRead: true as const } : {}),
      depth: worker.depth,
      provider: displayText(worker.agent.provider),
      model: displayText(worker.agent.model).slice(0, 256),

      ...(worker.agent.reasoning_effort === undefined
        ? {}
        : { effort: worker.agent.reasoning_effort }),
      turns: worker.turns,
      turnModels: worker.turnModels,
      calls: worker.calls,
      successes: worker.successes,
      errors: worker.errors,
    };
  }

  #updateActivity(worker: Worker): void {
    if (this.#workers.get(worker.id) === worker) this.#projection.update(this.#operatorRow(worker));
  }

  #inert(text: string): string {
    return retireWorkerReferences(text, (id) => this.#projection.operator.worker(id) !== undefined);
  }

  #guardResult(worker: Worker): void {
    // A lead can quote a child's handle in free text. Filter the whole
    // message before clipping, separately from the direct routing field.
    const original = worker.assistantText;
    const safe = this.#inert(displayText(original));
    if (safe === original) delete worker.displayResult;
    else worker.displayResult = worker.truncated ? '[REDACTED]' : boundedResult(safe).result;
  }

  #recordActivity(worker: Worker): void {
    this.#projection.assignments.settle(worker.id);
    this.#updateActivity(worker);
    const activity = this.operator.worker(worker.id);
    if (!activity) return;
    try {
      const outcome = this.#outcome(worker);
      this.#options.onSettledActivity?.({
        ...outcome,
        activity,
        worker: {
          ...outcome.worker,
          name: activity.name,
          task: activity.task,
          agentId: activity.agentId,
          ...(activity.error === undefined ? {} : { error: activity.error }),
        },
        result: worker.displayResult ?? outcome.result,
      });
    } catch {
      this.#cleanupNotice('Worker activity could not be recorded.');
    }
    const state = (): WorkerDeliveryUpdate['state'] => {
      if (worker.status === 'stopped') return 'stopped';
      if (worker.modelRead) return 'returned';
      return this.#closed ? 'dropped' : 'ready';
    };
    this.#recordDelivery(worker, { state: state() });
  }

  #outcome(worker: Worker): DelegatedOutcome {
    return {
      ...(worker.singleRead && { singleRead: true as const }),
      worker: this.#snapshot(worker),
      result: worker.displayResult ?? worker.result,
      truncated: worker.truncated || worker.displayResult !== undefined,
    };
  }

  #read(
    worker: Worker,
    forModel = false,
    read?: PendingToolRead,
    statusCheck?: ReturnType<typeof inspectRoutes>,
  ): DelegationResult {
    read?.contributing?.(worker.id, worker.revision);
    this.#pendingQuestion(worker);
    const snapshot = forModel ? this.#snapshot(worker) : this.#activitySnapshot(worker);
    // Only the same authorized status reader gets an already bound host
    // setting. No connection, catalog choice, or provider execution claim.
    if (
      forModel &&
      statusCheck &&
      worker.built &&
      !worker.taskOnly &&
      worker.source === 'ephemeral' &&
      worker.agent.reasoning_effort &&
      worker.status !== 'stopped' &&
      (read !== undefined || this.#visible(worker, statusCheck))
    )
      snapshot.hostLaunchEffort = worker.agent.reasoning_effort;
    if (snapshot.questionRevision !== undefined)
      read?.question?.(worker.id, snapshot.questionRevision);
    // Stop preserves a previous answer for local inspection only. A
    // model must ask for the earlier report by its original revision.
    if (forModel && worker.status === 'stopped')
      return { status: 'ok', worker: { ...snapshot, resultAvailable: false } };
    if (!worker.settledOnce || worker.result === undefined)
      return { status: 'ok', worker: snapshot };
    const text = forModel ? (worker.displayResult ?? worker.result) : worker.result;
    // JSON escapes newlines, so the registry's physical line ceiling alone cannot
    // limit a decoded report. Never acknowledge a preview as the whole report.
    const lines = read && text.split(/\r\n|[\r\n\u2028\u2029]/u, read.maxLines + 1);
    const clipped = read && lines && lines.length > read.maxLines;
    const result = clipped ? lines.slice(0, read.maxLines).join('\n') : text;
    const item: DelegationResult = {
      status: 'ok',
      worker: snapshot,
      result,
      ...(worker.truncated || clipped || text !== worker.result ? { truncated: true } : {}),
    };
    if (
      !read ||
      item.truncated ||
      !result.trim() ||
      worker.status !== 'completed' ||
      worker.modelRead
    )
      return item;

    const { revision, currentDelivery } = worker;
    read.stage(item, () => {
      if (
        this.#staleRead(read) ||
        worker.modelRead ||
        !worker.settledOnce ||
        worker.revision !== revision ||
        worker.currentDelivery !== currentDelivery ||
        worker.status !== 'completed' ||
        worker.result !== result ||
        item.worker.id !== worker.id ||
        item.result !== result ||
        item.truncated ||
        !DelegationResultSchema.safeParse(item).success
      )
        return;
      worker.modelRead = true;
      this.#updateActivity(worker);
      if (worker.deliveryInFlight || !worker.currentDelivery) {
        this.#recordDelivery(worker);
      } else {
        this.#cancelDeadline(worker);
        delete worker.currentDelivery;
        this.#recordDelivery(worker, { state: 'returned' });
        this.#park(worker);
      }
      this.#notifyRead(worker, read, revision);
    });
    return item;
  }
}
