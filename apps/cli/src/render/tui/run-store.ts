import { UsageCoverageFold, type RunEvent } from '@relavium/shared';

import { RunReceiptText } from '../receipt-text.js';
import type { RecordingNotice } from '../run-result.js';
import { renderFinalSummary } from './final-summary.js';
import { withGlyphForm } from './glyphs.js';
import { initialRunViewState, reduceRunEvent, type RunViewState } from './run-view-model.js';

/**
 * The `ink` TUI's external store (workstream **2.E**) — **ink-free** so its full behavior (event reduction,
 * the throttle decision, snapshot stability, the final summary) is unit-tested without mounting React. The
 * thin `ink-renderer.ts` wires this store to `ink`'s render loop; the `RunApp` component projects it via
 * `useSyncExternalStore`.
 *
 * Throttle model: lifecycle/terminal events flush a repaint immediately (they feel instant); `agent:token`
 * / `cost:updated` bursts only mark the store **dirty** and are coalesced into the next `tick()` (the frame
 * loop) — so a high token rate never floods React, yet **no event is dropped** (each is reduced into the
 * bounded view model, only the repaint rate is capped).
 */

/** The immutable snapshot the `ink` component reads each frame (a stable reference between flushes). */
export interface RunStoreSnapshot {
  readonly state: RunViewState;
  readonly tick: number;
  readonly color: boolean;
  readonly animate?: boolean;
}

/** The read surface `RunApp` subscribes to via `useSyncExternalStore`. */
export interface RunStore {
  subscribe: (onStoreChange: () => void) => () => void;
  getSnapshot: () => RunStoreSnapshot;
}

/** The store plus the control surface the renderer's frame loop drives. */
export interface RunStoreController extends RunStore {
  children: (rows: readonly string[]) => void;
  /** Reduce an event; flush immediately for a lifecycle/terminal event, else mark dirty (coalesced). */
  apply: (event: RunEvent) => void;
  /** Advance the spinner tick; repaint if there is pending (dirty) state or a node is animating. */
  tick: () => void;
  /** Force a repaint (used on finalize to paint the last frame). */
  flush: () => void;
  /** The persistent plain-text final summary for after-unmount output. */
  summaryText: (notice?: RecordingNotice) => string;
}

/**
 * The high-frequency, append-only events whose repaints are coalesced to the next frame (a tool-heavy or
 * fast-streaming agent emits these in bursts). Lifecycle/terminal events (`node:*`, `run:*`, `human_gate:*`,
 * `budget:*`, `media_job:submitted`) are NOT here — they repaint immediately so a status change feels instant.
 */
const HIGH_FREQUENCY_EVENTS: ReadonlySet<RunEvent['type']> = new Set([
  'agent:token',
  'agent:reasoning', // EA6 (2.5.H) — a per-reasoning_delta firehose like agent:token; coalesce its repaints
  'agent:tool_call',
  'agent:tool_result',
  'agent:file_patch_proposed',
  'cost:updated',
]);

export function createRunStore(
  color: boolean,
  presentation?: { readonly plainGlyphs: boolean; readonly animate: () => boolean },
): RunStoreController {
  // Locale and colour are fixed at admission. Motion can change in Settings mid-run.
  const plain = !color || presentation?.plainGlyphs === true;
  const mayAnimate = () => !plain && (presentation?.animate() ?? true);
  let animate = mayAnimate();
  const listeners = new Set<() => void>();
  let state = initialRunViewState();
  let runId: string | undefined;
  const coverage = new UsageCoverageFold();
  const receipts = new RunReceiptText();
  let localCoverage = coverage.snapshot().coverage;
  let mediaMayHaveSettled = false;
  let tickCount = 0;
  let dirty = false;
  let snapshot: RunStoreSnapshot = { state, tick: tickCount, color, animate };

  // The reducer and final summary both run outside the mounted view.
  const reduce = (event: RunEvent): RunViewState =>
    withGlyphForm(plain, () => reduceRunEvent(state, event));

  const flush = (): void => {
    snapshot = { state, tick: tickCount, color, animate };
    for (const listener of listeners) {
      listener();
    }
    dirty = false;
  };

  // A node still animating the spinner — but only while the run is live. Once a terminal/parked summary is
  // set, an abandoned `running` node (e.g. a parallel sibling dropped when the run failed/cancelled) must NOT
  // keep the frame loop repainting; the live view is about to be torn down by finalize.
  const hasRunningNode = (): boolean =>
    state.summary === undefined &&
    state.nodeOrder.some((id) => state.nodes[id]?.status === 'running');

  return {
    subscribe: (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    },
    getSnapshot: () => snapshot,
    apply: (event) => {
      // A resumed primary may start at a gate rather than run:started. Latch its first run owner,
      // then reject foreign/session envelopes before sequence, correlation or repaint state changes.
      if (event.runId === undefined || (runId !== undefined && event.runId !== runId)) return;
      runId ??= event.runId;
      // Duplicate/replayed live events do not advance accounting twice.
      if (
        state.lastSequenceNumber === undefined ||
        event.sequenceNumber > state.lastSequenceNumber
      ) {
        // A media submission or completion can close an opening outside cost:*.
        // The next envelope already includes that change. Align the local
        // baseline before applying its row, so the next delta cannot repeat it.
        const before =
          event.usageCoverage !== undefined && mediaMayHaveSettled
            ? coverage.snapshot().coverage
            : localCoverage;
        // Successful workflow accounting ACKs are envelope-free transitions. A failed/refused
        // ask is still delivered (ADR-0078), qualified with the unchanged authoritative snapshot;
        // it must not consume local correlation before a subsequent real ACK.
        const unacknowledgedAccounting =
          event.type.startsWith('cost:') &&
          event.type !== 'cost:updated' &&
          event.usageCoverage !== undefined;
        const accepted = !unacknowledgedAccounting && coverage.applyDurable(event);
        const after =
          accepted && event.type.startsWith('cost:') ? coverage.snapshot().coverage : before;
        // Streaming deltas may all carry envelopes. Avoid materializing
        // the per-model snapshot again until another possible closure.
        if (event.usageCoverage !== undefined || after !== before) mediaMayHaveSettled = false;
        if (event.type === 'media_job:submitted' || event.type === 'node:completed')
          mediaMayHaveSettled = after.pendingInvocations > 0;
        localCoverage = after;
        // A resumed primary stream begins after the historical invocation markers. Its
        // envelope supplies the inherited aggregate; keep local correlation only for
        // subsequent deltas whose pending/disposition ACK has no aggregate envelope.
        const previous = state.usageCoverage ?? before;
        const usageCoverage =
          event.usageCoverage ??
          (after === before
            ? previous
            : {
                unverified:
                  event.type === 'cost:coverage_started' ? after.unverified : previous.unverified,
                pendingInvocations: Math.max(
                  0,
                  previous.pendingInvocations +
                    after.pendingInvocations -
                    before.pendingInvocations,
                ),
                unknownCalls: Math.max(
                  0,
                  previous.unknownCalls + after.unknownCalls - before.unknownCalls,
                ),
              });
        const unpricedCalls =
          event.cumulativeUnpricedCalls === undefined
            ? (state.unpricedCalls ?? 0) +
              (event.type === 'cost:updated' && event.priced === false ? 1 : 0)
            : Math.max(state.unpricedCalls ?? 0, event.cumulativeUnpricedCalls);
        // Count acknowledged attempts once, after the same owner and sequence
        // checks as coverage. Never rebuild the receipt snapshot per token.
        const refresh =
          !unacknowledgedAccounting &&
          (event.type === 'cost:coverage_started' ||
            event.type === 'cost:attempt_settled' ||
            event.type === 'cost:usage_disposition' ||
            event.type === 'media_job:submitted' ||
            (event.type === 'cost:usage_pending' && event.mediaSubmission));
        // Track text openings and media completion without redrawing the
        // receipt totals. Only a durable settlement can add token counts.
        if (
          refresh ||
          event.type === 'node:completed' ||
          (!unacknowledgedAccounting && event.type === 'cost:usage_pending')
        )
          receipts.apply(event);
        state = {
          ...reduce(event),
          ...(refresh ? { receipts: receipts.snapshot() } : {}),
          usageCoverage,
          unpricedCalls,
        };
      } else state = reduce(event);
      if (HIGH_FREQUENCY_EVENTS.has(event.type)) {
        dirty = true; // coalesced to the next frame — no flood, no drop
      } else {
        flush(); // status / terminal transitions repaint immediately
      }
    },
    children: (rows) => {
      state = { ...state, childrenSummary: rows };
      dirty = true;
    },
    tick: () => {
      const next = mayAnimate();
      const changed = next !== animate;
      animate = next;
      if (animate) tickCount += 1;
      if (dirty || changed || (animate && hasRunningNode())) flush();
    },
    flush,
    summaryText: (notice) => withGlyphForm(plain, () => renderFinalSummary(state, notice)),
  };
}
