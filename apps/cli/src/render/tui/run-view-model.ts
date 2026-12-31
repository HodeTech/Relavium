import { deliveryReceipt } from '../workflow-remedy.js';
import type { GateNotice as GateIdentity } from '../run-result.js';
import {
  collectDurableMediaHandles,
  type BudgetAllowanceState,
  type AgentTokenEvent,
  type AgentReasoningEvent,
  type NodeCompletedEvent,
  type RunEvent,
  type UsageCoverage,
  WorkflowAttemptEvidenceSchema,
  type WorkflowAttemptEvidence,
} from '@relavium/shared';
import {
  budgetAllowanceLabel,
  budgetGateIdentity,
  budgetIdentifier,
  budgetPromptContext,
  budgetPromptDetails,
} from '../../gate/budget.js';
import type { RunReceipts } from '../receipt-text.js';
import { formatDuration, formatUsdExact } from '../notation.js';
import { clipLine } from './sheet-frame.js';
import { glyph, plainFormInForce, wordOf } from './glyphs.js';

/**
 * The pure, framework-free view model for the `ink` streaming TUI (workstream **2.E**). It reduces the
 * canonical {@link RunEvent} stream into an immutable {@link RunViewState} the React/`ink` component
 * (`RunApp.tsx`) merely projects — so all the logic (per-node status, the active node's token buffer,
 * cost accumulation, `sequenceNumber` gap detection, the terminal summary) is unit-tested here with no
 * TTY and no React. Mirrors ADR-0047's "framework-free cores": the reducer is the tested core, the ink
 * view is a thin projection.
 *
 * Every derived buffer is BOUNDED (token text, tool lines, warnings) so a long, high-token-rate run keeps
 * the render and memory bounded — events are never dropped (each is reduced), only the *displayed* tail is
 * capped.
 */

/** A per-node lifecycle status shown as a glyph/spinner in the node list. */
export type NodeStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'retrying';

export interface NodeView {
  readonly deliveryLabel?: string | undefined;
  readonly deliveryLines?: readonly string[] | undefined;
  readonly nodeId: string;
  readonly status: NodeStatus;
  /** The engine node type (`agent`, `condition`, …), when known from `node:started`. */
  readonly nodeType?: string;
  /** Wall-clock duration from `node:completed`. */
  readonly durationMs?: number;
  /** The closed error code from `node:failed`. */
  readonly errorCode?: string;
  /** The 1-based node-retry dispatch attempt (present once a retry has occurred). */
  readonly attempt?: number;
  readonly failure?: {
    readonly evidence: WorkflowAttemptEvidence;
    readonly retryable: boolean;
    readonly lastTool: string | undefined;
  };
}

/**
 * A produced media DELIVERABLE surfaced on a `node:completed` (2.S/D-series, ADR-0042) — the durable
 * `media://sha256-<hex>` HANDLE (never inline bytes), its MIME, and the node that first emitted it. The CLI's
 * leaf of the cross-surface "each surface renders a produced media handle" acceptance. (The modality is carried
 * by the MIME — `image/png` → image — so it is not stored separately.)
 */
export interface ProducedMediaView {
  readonly nodeId: string;
  readonly handle: string;
  readonly mimeType: string;
}

export interface RunSummary {
  readonly outcome: 'completed' | 'failed' | 'cancelled' | 'paused';
  readonly totalCostMicrocents?: number;
  readonly totalTokens?: { readonly input: number; readonly output: number };
  readonly durationMs?: number;
  /** Present on a failed run — the root-cause error. */
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly failedNodeId?: string;
  /** Present on a paused run — the gate ids the run is parked on. */
  readonly pausedGateIds?: readonly string[];
  /** Real admission suspension, distinct from a gate or background media job. */
  readonly dispatchBlocked?: true;
  /** Present on a completed run — the workflow's outputs, for the final summary (MVP-A1). Raw; render sanitizes. */
  readonly outputs?: Readonly<Record<string, unknown>>;
}

export interface RunViewState {
  readonly childrenSummary?: readonly string[];
  readonly runId?: string;
  /** Node ids in first-seen order (stable list ordering for the render). */
  readonly nodeOrder: readonly string[];
  readonly nodes: Readonly<Record<string, NodeView>>;
  /** The node whose token stream is currently shown in the live output region. */
  readonly activeNodeId?: string;
  /** The model producing the active node's tokens (from `agent:token`); reset to `undefined` per node. */
  readonly activeModel: string | undefined;
  /** The active node's streamed token text — bounded to the trailing {@link MAX_TOKEN_CHARS}. */
  readonly activeTokens: string;
  /** Live reasoning tail, separate from answer text and never a durable transcript. */
  readonly activeReasoning: string;
  /** Recent compact, secret-free tool-call / tool-result lines — bounded to {@link MAX_TOOL_LINES}. */
  readonly toolLines: readonly string[];
  /** The run-wide cost running total (integer micro-cents — 1e-8 USD; database-schema.md). */
  readonly cumulativeCostMicrocents: number;
  readonly usageCoverage?: UsageCoverage;
  readonly receipts?: RunReceipts;
  readonly unpricedCalls?: number;
  /** The last observed `sequenceNumber`, for gap detection. */
  readonly lastSequenceNumber?: number;
  /** Set once a `sequenceNumber` gap is observed (the live stream is no-drop, so a gap signals a defect). */
  readonly gapDetected: boolean;
  /** Bounded, user-facing warnings (gap, budget, timeout, gate). */
  readonly warnings: readonly string[];
  /** Active budget identities outlive the bounded warning tail; at most one per paused run/node. */
  readonly pendingBudgetNotices: readonly GateIdentity[];
  /**
   * The human gates THIS stream announced (a `human_gate:paused` with no budget companion) and has not seen
   * resolved; at most one per run/node. The final summary names `relavium gate` only for these: a resumed engine
   * re-parks on the gates it restored from its checkpoint without announcing them again, and such a gate may be a
   * budget gate, which `gate` declines.
   */
  readonly pendingHumanGates: readonly GateIdentity[];
  /** Produced media handles surfaced as nodes complete (2.S) — the run's media deliverables, bounded to the
   *  trailing {@link MAX_PRODUCED_MEDIA}. Handle-only by construction (the engine de-inlines bytes upstream). */
  readonly producedMedia: readonly ProducedMediaView[];
  /** Set once the run reaches a terminal/parked event — drives the final summary panel. */
  readonly summary?: RunSummary;
}

/** Trailing token text kept for display (chars) — older text scrolls out of the active region. */
export const MAX_TOKEN_CHARS = 4000;
/** Recent tool lines kept for display. */
export const MAX_TOOL_LINES = 8;
/** Recent warnings kept for display. */
export const MAX_WARNINGS = 6;
/** Produced media deliverables kept for display — generous (a real run emits a handful) but bounded so a
 *  pathological media-spewing run can't grow the view state without limit; the trailing entries are kept. */
export const MAX_PRODUCED_MEDIA = 50;
/** Trailing logical lines of the active node's token stream shown in the live region (RunApp). */
export const MAX_ACTIVE_TOKEN_LINES = 6;

export function initialRunViewState(): RunViewState {
  return {
    nodeOrder: [],
    nodes: {},
    activeModel: undefined,
    activeTokens: '',
    activeReasoning: '',
    toolLines: [],
    cumulativeCostMicrocents: 0,
    gapDetected: false,
    warnings: [],
    pendingBudgetNotices: [],
    pendingHumanGates: [],
    producedMedia: [],
  };
}

/** Append `line`, keeping only the trailing `max` entries. */
function pushBounded(arr: readonly string[], line: string, max: number): string[] {
  const next = [...arr, line];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Append produced media deliverables, deduped by handle across the whole run (a content-addressed
 * `media://sha256-<hex>` handle is ONE artifact — an `output` node's `save_to` legitimately re-emits the same
 * handle its upstream producer already surfaced, so first-seen attribution wins and it is listed once), keeping
 * only the trailing {@link MAX_PRODUCED_MEDIA}.
 */
function appendProducedMedia(
  current: readonly ProducedMediaView[],
  added: readonly ProducedMediaView[],
): readonly ProducedMediaView[] {
  const seen = new Set(current.map((m) => m.handle));
  const fresh = added.filter((m) => !seen.has(m.handle));
  if (fresh.length === 0) {
    return current; // every added handle is already listed — no change
  }
  const next = [...current, ...fresh];
  return next.length > MAX_PRODUCED_MEDIA ? next.slice(next.length - MAX_PRODUCED_MEDIA) : next;
}

/** Append streamed token text, keeping only the trailing {@link MAX_TOKEN_CHARS}. */
function appendTokens(buffer: string, token: string): string {
  const next = buffer + token;
  return next.length > MAX_TOKEN_CHARS ? next.slice(next.length - MAX_TOKEN_CHARS) : next;
}

/** The optional `attempt` field patch — present only when a (1-based) attempt number is known. */
function attemptPatch(attemptNumber: number | undefined): { attempt?: number } {
  return attemptNumber === undefined ? {} : { attempt: attemptNumber };
}

/** The engine omits attempt one. A capped trace retains only the first calls. */
function failedAttempt(event: Extract<RunEvent, { type: 'node:failed' }>): Partial<NodeView> {
  const evidence = WorkflowAttemptEvidenceSchema.safeParse(event.evidence);
  if (!evidence.success) return attemptPatch(event.attemptNumber);
  return {
    attempt: event.attemptNumber ?? 1,
    failure: {
      evidence: evidence.data,
      retryable: event.error.retryable,
      lastTool: event.toolActivityTruncated ? undefined : event.toolActivity?.at(-1)?.toolId,
    },
  };
}

/** Upsert a node (append to `nodeOrder` on first sight), merging `patch` over any existing fields. */
function withNode(
  state: RunViewState,
  nodeId: string,
  patch: Partial<NodeView> & { status: NodeStatus },
): Pick<RunViewState, 'nodeOrder' | 'nodes'> {
  const existing = state.nodes[nodeId];
  const merged: NodeView = { ...existing, nodeId, ...patch };
  return {
    nodes: { ...state.nodes, [nodeId]: merged },
    nodeOrder: existing === undefined ? [...state.nodeOrder, nodeId] : state.nodeOrder,
  };
}

/**
 * Track the monotonic `sequenceNumber` and flag an anomaly. The in-process live stream is a no-drop bounded
 * queue with a strictly increasing `sequenceNumber`, so EITHER a forward gap (`seq > last + 1`, missing
 * events) OR a backward/duplicate step (`seq <= last`, a replay / out-of-order delivery) indicates a defect
 * — both detect + warn (a durable-state resync is deferred; the read side lands with 2.I).
 */
interface SeqTracking {
  /** The seq/gap/warning fields to fold into the next state regardless of whether the event is applied. */
  readonly patch: Pick<RunViewState, 'lastSequenceNumber' | 'gapDetected' | 'warnings'>;
  /** `false` for a backward/duplicate event — record the warning but do NOT apply the (stale) event. */
  readonly apply: boolean;
}

function trackSeq(state: RunViewState, event: RunEvent): SeqTracking {
  const seq = event.sequenceNumber;
  const last = state.lastSequenceNumber;
  if (last !== undefined && seq > last + 1) {
    // A forward gap: events were missed before this one, but THIS event is genuine — apply it.
    return {
      apply: true,
      patch: {
        lastSequenceNumber: seq,
        gapDetected: true,
        warnings: pushBounded(
          state.warnings,
          `event gap: #${last} ${plainFormInForce() ? '->' : '→'} #${seq} (some events were not observed)`,
          MAX_WARNINGS,
        ),
      },
    };
  }
  if (last !== undefined && seq <= last) {
    // Backward / duplicate on a monotonic stream — a defect. Keep the high-water mark as `lastSequenceNumber`
    // (advancing to the lower `seq` would mask a later genuine gap), and DON'T apply: re-applying would
    // double a token or let a stale terminal event overwrite the summary.
    return {
      apply: false,
      patch: {
        lastSequenceNumber: last,
        gapDetected: true,
        warnings: pushBounded(
          state.warnings,
          `event out of order: #${seq} after #${last} (ignored)`,
          MAX_WARNINGS,
        ),
      },
    };
  }
  return {
    apply: true,
    patch: { lastSequenceNumber: seq, gapDetected: state.gapDetected, warnings: state.warnings },
  };
}

/** Keep tool summaries within the display budget without cutting a grapheme. */
function clip(text: string, max = 80): string {
  return clipLine(text.replace(/\s+/g, ' ').trim(), max, plainFormInForce() ? '...' : '…');
}

/**
 * Reduce an `agent:token` event: append to the active node's buffer (resetting it when the active node
 * switches, e.g. a parallel branch), and defensively ensure the streaming node exists in the list even if a
 * token somehow precedes its `node:started` — otherwise RunApp's `nodes[activeNodeId]` is undefined and the
 * live region hides the tokens. Only upserts when the node is absent, so a real status is never clobbered.
 */
function reduceAgentDelta(
  base: RunViewState,
  event: AgentTokenEvent | AgentReasoningEvent,
): RunViewState {
  const switching = event.nodeId !== base.activeNodeId;
  const ensureNode =
    base.nodes[event.nodeId] === undefined
      ? withNode(base, event.nodeId, { status: 'running' })
      : {};
  return {
    ...base,
    ...ensureNode,
    activeNodeId: event.nodeId,
    activeModel: event.model,
    activeTokens:
      event.type === 'agent:token'
        ? appendTokens(switching ? '' : base.activeTokens, event.token)
        : switching
          ? ''
          : base.activeTokens,
    activeReasoning:
      event.type === 'agent:reasoning'
        ? appendTokens(switching ? '' : base.activeReasoning, event.text)
        : switching
          ? ''
          : base.activeReasoning,
  };
}

/**
 * The `node:completed` reduction (extracted to keep {@link reduceRunEvent}'s switch lean): mark the node
 * completed, fold its cumulative-cost snapshot into the running total, and append any produced media deliverables
 * (handle-only — the engine de-inlined any bytes at the emit choke point, ADR-0042; `collectDurableMediaHandles`
 * walks the `unknown` output cycle-safe + deduped, so a text-only node yields none).
 */
function reduceNodeCompleted(base: RunViewState, event: NodeCompletedEvent): RunViewState {
  const receipt = deliveryReceipt(event.evidence);
  const produced = collectDurableMediaHandles(event.output).map(
    (meta): ProducedMediaView => ({
      nodeId: event.nodeId,
      handle: meta.handle,
      mimeType: meta.mimeType,
    }),
  );
  return {
    ...base,
    ...withNode(base, event.nodeId, {
      status: 'completed',
      durationMs: event.durationMs,
      deliveryLines: receipt.deliveryLines,
      deliveryLabel: receipt.deliveryLabel,
    }),
    ...(produced.length === 0
      ? {}
      : { producedMedia: appendProducedMedia(base.producedMedia, produced) }),
  };
}

/**
 * Reduce one canonical {@link RunEvent} into the next immutable {@link RunViewState}. Pure: no I/O, no
 * mutation of `state`. A token reduce is shallow (only the active buffer changes) so a high token rate
 * stays cheap. Every member of the validated closed RunEvent union has an explicit disposition;
 * a newly added member must be handled or deliberately ignored here.
 */
export function reduceRunEvent(state: RunViewState, event: RunEvent): RunViewState {
  const seq = trackSeq(state, event);
  let base: RunViewState = { ...state, ...seq.patch };
  // An out-of-order / duplicate event recorded a warning above but is NOT applied — re-applying a stale
  // event would double a token or let it overwrite a fresher summary.
  if (!seq.apply) {
    return base;
  }

  // A resumed stream starts at a gate decision rather than replaying old charges.
  // Common absolute snapshots restore the known sum before the next node boundary.
  if (event.cumulativeCostMicrocents !== undefined) {
    base = {
      ...base,
      cumulativeCostMicrocents: Math.max(
        base.cumulativeCostMicrocents,
        event.cumulativeCostMicrocents,
      ),
    };
  }

  // A resumed stream (`relavium gate`, `budget resume`) never re-emits `run:started`, so the view takes the run id
  // from its first applied event: the footer, the summary and its outputs note all name it (MVP-A2). An event newer
  // than this reducer leaves the state as it was (the `default` arm below).
  const unlatched = base;
  // A media completion or a new node can resume a parked branch.
  if (event.type.startsWith('node:')) base = afterPark(base);
  const eventRunId: string | undefined = event.runId;
  if (base.runId === undefined && eventRunId !== undefined) {
    base = { ...base, runId: eventRunId };
  }

  switch (event.type) {
    case 'run:started':
      return { ...base, runId: event.runId };

    case 'node:started':
      return {
        ...base,
        ...withNode(base, event.nodeId, {
          status: 'running',
          nodeType: event.nodeType,
          ...attemptPatch(event.attemptNumber),
        }),
        activeNodeId: event.nodeId,
        activeModel: undefined,
        activeTokens: '', // a new node's output region starts clean
        activeReasoning: '',
      };

    case 'agent:token':
    case 'agent:reasoning':
      return reduceAgentDelta(base, event);

    case 'agent:tool_call':
      return {
        ...base,
        toolLines: pushBounded(
          base.toolLines,
          `${glyph('toolCall')} ${event.toolId}`,
          MAX_TOOL_LINES,
        ),
      };

    case 'agent:tool_result': {
      if (event.offlineExit !== undefined) {
        const role = event.offlineExit === 0 ? 'completed' : 'failed';
        const separator = plainFormInForce() ? ' - ' : ' · ';
        const line = [
          `${glyph(role)} ${wordOf(role)} (exit ${String(event.offlineExit)})`,
          'offline, private loopback only, removed',
          clip(budgetIdentifier(event.nodeId), 40),
        ].join(separator);
        return { ...base, toolLines: pushBounded(base.toolLines, line, MAX_TOOL_LINES) };
      }
      const role = event.success ? 'completed' : 'failed';
      // The glyph is never alone: its word stands beside it, and the row (cut at the terminal's edge) loses the summary first.
      const mark = `${glyph(role)} ${wordOf(role)}`;
      const summary = clip(event.outputSummary);
      // Omit the `: <summary>` suffix for an empty summary (no dangling "✓ completed toolId: ").
      const line =
        summary === '' ? `${mark} ${event.toolId}` : `${mark} ${event.toolId}: ${summary}`;
      return { ...base, toolLines: pushBounded(base.toolLines, line, MAX_TOOL_LINES) };
    }

    case 'agent:file_patch_proposed':
      return {
        ...base,
        toolLines: pushBounded(
          base.toolLines,
          `${glyph('pencil')} patch proposed (${event.patches.length} file${event.patches.length === 1 ? '' : 's'})`,
          MAX_TOOL_LINES,
        ),
      };

    case 'cost:attempt_settled':
      return {
        ...base,
        cumulativeCostMicrocents: Math.max(
          base.cumulativeCostMicrocents,
          event.cumulativeCostMicrocents,
        ),
      };

    case 'cost:updated':
      return base; // the common absolute-snapshot fold above preserves the highest known live sum

    case 'node:completed':
      return reduceNodeCompleted(base, event);

    case 'node:failed':
      return {
        ...base,
        ...withNode(base, event.nodeId, {
          status: 'failed',
          errorCode: event.error.code,
          ...failedAttempt(event),
        }),
        // The common absolute-snapshot fold above also includes billed-but-failed media costs.
        // Optional on older logs; a lower parallel sibling snapshot cannot erase the live sum.
      };

    case 'node:skipped':
      return { ...base, ...withNode(base, event.nodeId, { status: 'skipped' }) };

    case 'node:retrying':
      return {
        ...base,
        // `attemptNumber` is required on node:retrying (positiveInt, not optional) — no guard needed, unlike
        // node:started / node:failed where it is optional.
        ...withNode(base, event.nodeId, { status: 'retrying', attempt: event.attemptNumber }),
        warnings: pushBounded(
          base.warnings,
          `${event.nodeId} retrying after attempt ${event.attemptNumber} (${event.error.code})`,
          MAX_WARNINGS,
        ),
      };

    case 'media_job:submitted':
      return {
        ...base,
        toolLines: pushBounded(
          base.toolLines,
          `${plainFormInForce() ? 'Waiting:' : '⧗'} media job (${event.modality}) submitted`,
          MAX_TOOL_LINES,
        ),
      };

    case 'human_gate:paused':
      // Native budget authority/paused events own its scalar notice; their human companion adds no input prompt.
      if (
        event.allowanceQuote !== undefined ||
        base.pendingBudgetNotices.some(
          (gate) => budgetGateIdentity(gate) === budgetGateIdentity(event),
        )
      )
        return base;
      return {
        ...base,
        ...(base.nodes[event.nodeId]?.nodeType === 'human_in_the_loop'
          ? withNode(base, event.nodeId, { status: 'running' })
          : {}),
        pendingHumanGates: [
          ...base.pendingHumanGates.filter(
            (gate) => gate.runId !== event.runId || gate.nodeId !== event.nodeId,
          ),
          {
            runId: event.runId,
            nodeId: event.nodeId,
            gateId: event.gateId,
            gateType: event.gateType,
          },
        ],
        warnings: pushBounded(
          base.warnings,
          `gate "${event.gateId}" (${event.gateType}) awaiting ${event.gateType === 'input' ? 'input' : 'decision'}`,
          MAX_WARNINGS,
        ),
      };

    case 'human_gate:resumed': {
      const pendingHumanGates = withoutResolvedGate(base.pendingHumanGates, event);
      const pendingBudgetNotices = withoutResolvedGate(base.pendingBudgetNotices, event);
      // The engine completes an answered human vertex without a
      // node:completed event. A budget companion does not end its node.
      const answered =
        pendingHumanGates.length < base.pendingHumanGates.length &&
        base.nodes[event.nodeId]?.nodeType === 'human_in_the_loop';
      const current =
        pendingBudgetNotices.length < base.pendingBudgetNotices.length ||
        pendingHumanGates.length < base.pendingHumanGates.length;
      return {
        ...(current ? afterPark(base) : base),
        ...(answered ? withNode(base, event.nodeId, { status: 'completed' }) : {}),
        pendingBudgetNotices,
        pendingHumanGates,
        warnings: pushBounded(base.warnings, `gate resumed: ${event.decision}`, MAX_WARNINGS),
      };
    }

    case 'budget:warning':
      return {
        ...base,
        warnings: pushBounded(base.warnings, `budget ${event.thresholdPct}% spent`, MAX_WARNINGS),
      };

    // ADR-0074 §1's rendering half: "the surfaces that render the committed amount as *estimated, possibly billed*".
    // Without this the user sees NOTHING when real cap capacity is consumed — a usage-less attempt commits
    // conservatively and returns BEFORE emitting any `cost:updated`, and the realized-only totals never show it, so
    // the first sign was a later `budget:warning`/`budget:paused` that seemed to come out of nowhere. Worded as an
    // estimate, never as spend, because that distinction is the whole of the ADR.
    case 'budget:estimate_committed':
      return {
        ...base,
        warnings: pushBounded(
          base.warnings,
          `budget: ~${formatUsdExact(event.estimateMicrocents)} held as an estimate (possibly billed; ~${formatUsdExact(event.cumulativeConservativeMicrocents)} total)`,
          MAX_WARNINGS,
        ),
      };

    case 'budget:authorization': {
      if (event.authorization.state === 'paused')
        return reduceBudgetNotice(base, event, event.authorization.allowance);
      return {
        ...(event.authorization.state === 'decided' &&
        base.pendingBudgetNotices.some(
          (gate) => budgetGateIdentity(gate) === budgetGateIdentity(event),
        )
          ? afterPark(base)
          : base),
        pendingBudgetNotices: base.pendingBudgetNotices.filter(
          (gate) => budgetGateIdentity(gate) !== budgetGateIdentity(event),
        ),
      };
    }
    case 'budget:paused': {
      const allowance =
        event.allowanceQuote === undefined
          ? undefined
          : { kind: 'frozen' as const, quote: event.allowanceQuote };
      return reduceBudgetNotice(base, event, allowance);
    }

    case 'run:completed':
    case 'run:failed':
    case 'run:cancelled':
      // The three terminal arms live in `reduceTerminal` — each folds a durable cost snapshot onto BOTH the
      // summary and the running total, and keeping them here pushed this switch past its complexity budget.
      return reduceTerminal({ ...base, pendingBudgetNotices: [], pendingHumanGates: [] }, event);
    case 'run:paused':
      return { ...base, summary: { outcome: 'paused', pausedGateIds: event.gateIds } };
    case 'run:dispatch_blocked':
      return { ...base, summary: { outcome: 'paused', dispatchBlocked: true } };
    case 'run:dispatch_released': {
      if (base.summary?.dispatchBlocked !== true) return base;
      const active = { ...base };
      delete active.summary;
      return active;
    }

    case 'run:timeout':
      // The engine emits run:timeout then settles the run with a terminal run:failed (run_timeout), which
      // refines this summary with the closed error code. This descriptive summary is the FALLBACK that stands
      // if (only) the timeout event is observed; the warning persists regardless of which arrives.
      return {
        ...base,
        summary: {
          outcome: 'failed',
          errorMessage: `run timed out after ${formatDuration(event.elapsedMs)} (limit ${formatDuration(event.timeoutMs)})`,
        },
        warnings: pushBounded(
          base.warnings,
          `run timed out (${formatDuration(event.elapsedMs)})`,
          MAX_WARNINGS,
        ),
      };

    // The contract is durable admission metadata, not a visible node or approval.
    case 'run:admission_contract':
      return base;

    // Coverage is folded by the run store; approval is owned by the active gate prompter.
    case 'cost:coverage_started':
    case 'cost:usage_pending':
    case 'cost:usage_disposition':
    case 'agent:approval_requested':
      return base;
    default: {
      const exhaustive: never = event;
      void exhaustive; // Keep compile-time exhaustiveness and tolerate newer external runtime events.
      return unlatched;
    }
  }
}

function afterPark(state: RunViewState) {
  if (state.summary?.outcome !== 'paused' || state.summary.dispatchBlocked) return state;
  const active = { ...state };
  delete active.summary;
  return active;
}

/** Drop the gate a `human_gate:resumed` resolved: by its id, or — a log that predates gate ids — by its run and node. */
function withoutResolvedGate(
  gates: readonly GateIdentity[],
  event: Extract<RunEvent, { type: 'human_gate:resumed' }>,
): readonly GateIdentity[] {
  return gates.filter((gate) =>
    event.gateId === undefined
      ? gate.runId !== event.runId || gate.nodeId !== event.nodeId
      : budgetGateIdentity(gate) !==
        budgetGateIdentity({ runId: event.runId, nodeId: event.nodeId, gateId: event.gateId }),
  );
}

function reduceBudgetNotice(
  base: RunViewState,
  event: { readonly runId: string; readonly nodeId: string; readonly gateId: string },
  allowance: BudgetAllowanceState | undefined,
): RunViewState {
  if (
    base.pendingBudgetNotices.some((gate) => budgetGateIdentity(gate) === budgetGateIdentity(event))
  )
    return base;
  const context = budgetPromptContext(allowance);
  const details = budgetPromptDetails(context);
  const notice = [
    `budget gate ${budgetIdentifier(event.gateId)} at ${budgetIdentifier(event.nodeId)} ${plainFormInForce() ? '-' : '—'} ${budgetAllowanceLabel(allowance)}`,
    ...details,
  ].join('; ');
  return {
    ...base,
    pendingBudgetNotices: [
      ...base.pendingBudgetNotices.filter(
        (gate) => gate.runId !== event.runId || gate.nodeId !== event.nodeId,
      ),
      { runId: event.runId, nodeId: event.nodeId, gateId: event.gateId, allowance: context },
    ],
    warnings: pushBounded(base.warnings, notice, MAX_WARNINGS),
  };
}

/**
 * The three run terminals. Each carries the run-wide cost snapshot that is the ONLY durable record of money
 * spent after the last node boundary (a sibling's abandoned paid media job is folded just before the
 * terminal, ADR-0045 §5), so each folds it onto the summary AND the running total. Absent ⇒ the live total
 * already on `base` stands (older logs omit it).
 */
function reduceTerminal(
  base: RunViewState,
  event: Extract<RunEvent, { type: 'run:completed' | 'run:failed' | 'run:cancelled' }>,
): RunViewState {
  switch (event.type) {
    case 'run:completed':
      return {
        ...base,
        summary: {
          outcome: 'completed',
          totalCostMicrocents: event.totalCostMicrocents,
          totalTokens: event.totalTokensUsed,
          durationMs: event.durationMs,
          outputs: event.outputs,
        },
        cumulativeCostMicrocents: event.totalCostMicrocents,
      };

    case 'run:failed':
      // Same durable fail-cost fold as `run:cancelled` and `node:failed` (#W15-6). The root-cause node's
      // `node:failed` snapshots the cumulative as of THAT node, but a SIBLING's paid media job abandoned by
      // the failure is folded only just BEFORE this terminal (ADR-0045 §5) — after that `node:failed` was
      // already emitted. So this event is the only durable carrier of that last addend, and the summary was
      // showing the pre-cleanup figure. Optional (older logs omit it); absent ⇒ the live total stands.
      return {
        ...base,
        summary: {
          outcome: 'failed',
          errorCode: event.error.code,
          ...(event.error.nodeId === undefined
            ? { errorMessage: event.error.message }
            : { failedNodeId: event.error.nodeId }),
          ...(event.cumulativeCostMicrocents === undefined
            ? {}
            : { totalCostMicrocents: event.cumulativeCostMicrocents }),
        },
        ...(event.cumulativeCostMicrocents === undefined
          ? {}
          : { cumulativeCostMicrocents: event.cumulativeCostMicrocents }),
      };

    case 'run:cancelled':
      // run:cancelled carries the run-wide cost snapshot (2.S/D-GC — a paid media job billed before the cancel,
      // ADR-0045 §5). Fold it onto the summary + the running total (mirrors run:completed) so the final cost is
      // the durable terminal figure, not just whatever the last transient cost:updated left. Optional (older
      // logs omit it); absent ⇒ the live `cumulativeCostMicrocents` already on `base` stands.
      return {
        ...base,
        summary: {
          outcome: 'cancelled',
          ...(event.cumulativeCostMicrocents === undefined
            ? {}
            : { totalCostMicrocents: event.cumulativeCostMicrocents }),
        },
        ...(event.cumulativeCostMicrocents === undefined
          ? {}
          : { cumulativeCostMicrocents: event.cumulativeCostMicrocents }),
      };
  }
}
