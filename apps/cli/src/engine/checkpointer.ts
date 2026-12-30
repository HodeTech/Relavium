import {
  createCheckpointReconstructor,
  type Checkpointer,
  type CheckpointState,
} from '@relavium/core';
import type { RunHistoryStore } from '@relavium/db';
import type { HumanGatePausedEvent } from '@relavium/shared';
import { CliError } from '../process/errors.js';

/** Identity shown by an interactive host. The answer itself is deliberately absent. */
export type ReviewedGate = Readonly<
  Pick<
    HumanGatePausedEvent,
    'runId' | 'gateId' | 'nodeId' | 'gateType' | 'message' | 'expiresAt' | 'timeoutAction'
  >
>;

/**
 * A {@link Checkpointer} that rebuilds a run's `CheckpointState` from the durable event log (2.H) — the read
 * side of cross-process gate resume (**2.G**). `engine.resumeFromCheckpoint(runId, …)` calls
 * `host.checkpointer.load(runId)` to seed the rehydrated run; for the SQLite {@link RunHistoryStore} that is
 * `visitRunEventsForReplay(runId, …)` folded through {@link createCheckpointReconstructor} — the **same** reconstruction
 * the engine's in-memory checkpointer uses, but over persisted rows instead of an in-process buffer (so a
 * `relavium gate` in a fresh process sees the state a prior `relavium run` left behind). Returns `undefined`
 * for a run with no persisted `run:started` (unknown / never-persisted), exactly as the port specifies.
 */
export function createHistoryCheckpointer(
  store: RunHistoryStore,
  reviewed?: ReviewedGate,
): Checkpointer {
  return {
    // `async`, so the strict read's refusal arrives as a REJECTION. The port types `load` as returning a
    // Promise, and `visitRunEventsForReplay` throws synchronously — an `async` function can only ever reject,
    // never throw synchronously, which is the same guarantee `persistEvent` leans on for the same reason.
    load: async (runId) => await Promise.resolve(readHistoryCheckpoint(store, runId, reviewed)),
  };
}

/** Synchronous so a caller can read the lease and spending receipts in the same SQLite snapshot. */
export function readHistoryCheckpoint(
  store: Pick<RunHistoryStore, 'visitRunEventsForReplay'>,
  runId: string,
  reviewed?: ReviewedGate,
): CheckpointState | undefined {
  // `visitRunEventsForReplay` — the batched STRICT read (ADR-0075). This fold does not display a log; it decides
  // what work still has to happen, and a row this binary cannot interpret may have been a node terminal, a
  // job submission, a gate decision or a cost commitment. Tolerating the hole means re-running completed
  // work or re-submitting an already-billed media job, silently.
  //
  // This REPLACES the high-water-mark repair that used to live here. That repair was real — a skipped TAIL
  // row left `lastSequenceNumber` below what is stored, so the resumed run collided on
  // `UNIQUE(run_id, seq)` and settled as `run:failed` — but it addressed the write collision while leaving
  // the lost STATE unaddressed, which is the more dangerous half. Refusing covers both, so folding the
  // skipped `seq` values back in is now unreachable: the strict read never returns with any.
  const fold = createCheckpointReconstructor();
  // Repeat the comparison in each strict fold, including the load
  // under the engine lease. A resolved gate keeps the ordinary settled result.
  let matches = false;
  store.visitRunEventsForReplay(
    runId,
    reviewed === undefined
      ? fold.apply
      : (event) => {
          if (event.type === 'human_gate:paused' && event.gateId === reviewed.gateId) {
            matches =
              event.runId === reviewed.runId &&
              event.runId === runId &&
              event.nodeId === reviewed.nodeId &&
              event.gateType === reviewed.gateType &&
              event.message === reviewed.message &&
              event.expiresAt === reviewed.expiresAt &&
              event.timeoutAction === reviewed.timeoutAction;
          }
          fold.apply(event);
        },
  );
  const state = fold.finish();
  if (reviewed && !matches && state?.pendingGates.some((gate) => gate.gateId === reviewed.gateId))
    throw new CliError(
      'invalid_invocation',
      'The gate changed. Open it again and review the question.',
    );
  return state;
}
