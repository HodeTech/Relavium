import { isDeepStrictEqual } from 'node:util';
import {
  BudgetPauseError,
  createCheckpointReconstructor,
  type Checkpointer,
  type CheckpointState,
} from '@relavium/core';
import type { RunHistoryStore } from '@relavium/db';
import type { BudgetAuthorizationEvent, HumanGatePausedEvent } from '@relavium/shared';
import { CliError } from '../process/errors.js';

/** Identity shown by an interactive host. The answer itself is deliberately absent. */
export type ReviewedGate = Readonly<
  Pick<
    HumanGatePausedEvent,
    | 'runId'
    | 'gateId'
    | 'nodeId'
    | 'gateType'
    | 'message'
    | 'expiresAt'
    | 'timeoutAction'
    | 'allowanceQuote'
  >
>;

/** A paused budget authorization is durable before either display event. */
export function budgetQuestion(event: BudgetAuthorizationEvent): HumanGatePausedEvent | undefined {
  const { authorization, ...identity } = event;
  if (authorization.state !== 'paused') return;
  const { allowance, spentMicrocents, limitMicrocents, timeoutMs, expiresAt, timeoutAction } =
    authorization;
  const quote = allowance.kind === 'frozen' ? allowance.quote : undefined;
  const gate = new BudgetPauseError(spentMicrocents, limitMicrocents, 100, quote).toGateRequest();
  return {
    ...identity,
    type: 'human_gate:paused',
    gateType: gate.gateType,
    message: gate.message,
    timeoutMs,
    expiresAt,
    timeoutAction,
    allowanceQuote: quote,
  };
}

export function sameGate(
  event: ReviewedGate,
  reviewed: ReviewedGate,
  compareQuote: boolean,
): boolean {
  return (
    event.runId === reviewed.runId &&
    event.gateId === reviewed.gateId &&
    event.nodeId === reviewed.nodeId &&
    event.gateType === reviewed.gateType &&
    event.message === reviewed.message &&
    event.expiresAt === reviewed.expiresAt &&
    event.timeoutAction === reviewed.timeoutAction &&
    (!compareQuote || isDeepStrictEqual(event.allowanceQuote, reviewed.allowanceQuote))
  );
}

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
  let display: HumanGatePausedEvent | undefined;
  let authority: HumanGatePausedEvent | undefined;
  store.visitRunEventsForReplay(
    runId,
    reviewed === undefined
      ? fold.apply
      : (event) => {
          if (event.type === 'human_gate:paused' && event.gateId === reviewed.gateId)
            display = event;
          if (event.type === 'budget:authorization' && event.gateId === reviewed.gateId)
            authority = budgetQuestion(event);
          fold.apply(event);
        },
  );
  const state = fold.finish();
  const gate = reviewed && state?.pendingGates.find((item) => item.gateId === reviewed.gateId);
  const tree = state?.catalogAdmissionVersion === 3;
  const shown = display ?? (tree && gate?.isBudgetGate ? authority : undefined);
  if (
    reviewed &&
    gate &&
    (runId !== reviewed.runId ||
      !shown ||
      !sameGate(shown, reviewed, tree) ||
      (tree && gate.isBudgetGate && (!authority || !sameGate(authority, reviewed, true))))
  )
    throw new CliError(
      'invalid_invocation',
      'The gate changed. Open it again and review the question.',
    );
  return state;
}
