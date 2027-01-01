import { clearCommittedTreeTerminals } from '../run-core/composition-close.js';
import { randomUUID } from 'node:crypto';

import { type NodeExecutor, WorkflowEngine } from '@relavium/core';
import {
  createEffectJournalStore,
  createEffectResumePort,
  createRunHistoryStore,
  createRunLeasePort,
  type Db,
} from '@relavium/db';

import { tryReconcile } from './reconcile-warning.js';
import { createCliHost } from '../engine/host.js';

/**
 * The workflow scope the store is constructed with. The store reads its scope only to insert a `runs` row on
 * `run:started` and to mint a `workflows` row in `resolveWorkflowId`; `reconcile()` does neither, so these
 * values are never written.
 */
const RECONCILE_ONLY_SCOPE = {
  slug: 'relavium-reconcile-only',
  name: 'relavium-reconcile-only',
  definitionJson: '{}',
} as const;

/** The engine needs an executor; a reconcile-only engine starts no run, so any call to it is a wiring bug. */
const RECONCILE_ONLY_EXECUTOR: NodeExecutor = {
  execute: () => Promise.reject(new Error('a reconcile-only engine runs no node')),
};

/**
 * Settle the runs a dead process left behind, from a surface that has no engine of its own (2.6.G liveness,
 * #229). The Home calls this (through `openSessionStore`) when it opens, before its first read of the runs,
 * so a crashed run shows as failed rather than as a `running` row forever. `run`, `gate` and `budget resume`
 * call `engine.reconcile()` on the engine they already build.
 *
 * `reconcile()` first drains the terminal outbox (ADR-0078 §4), then writes `run:failed` for each interrupted
 * run: `effect_needs_attention` when the run left an external effect unresolved (or its effect journal cannot be
 * read), `budget_exceeded` after a recorded budget rejection, `internal` otherwise. It leaves alone a run parked at
 * a gate, a run that started less than one lease TTL ago, a run whose lease is live, which another process is
 * executing (ADR-0079 §7), and a run whose held terminal it could not write — every run, while the outbox exists
 * but cannot be read. The store, the lease port and the
 * media-reference port are built over `db`, the same connection the caller reads from.
 *
 * `terminalOutboxPath` must belong to the same `~/.relavium` home as `db`: the drain DROPS an outbox entry
 * whose run is not open in `db`, so pairing one home's outbox with another home's database would delete
 * entries that still matter. `openSessionStore` makes that pairing; nothing else should.
 *
 * Best-effort and never rejects: a store fault here must not keep the Home from opening, and the next start
 * tries again.
 */
export function reconcileInterruptedRuns(
  db: Db,
  terminalOutboxPath: string,
  warn?: (text: string) => void,
): Promise<void> {
  return tryReconcile(async (onRecoveryIncomplete) => {
    const store = createRunHistoryStore(db, {
      uuid: () => randomUUID(),
      now: () => Date.now(),
      workflow: RECONCILE_ONLY_SCOPE,
    });
    await clearCommittedTreeTerminals(store, terminalOutboxPath);
    const host = createCliHost(store, {
      media: { referenceDb: db },
      terminalOutboxPath,
      runLeases: createRunLeasePort(store),
    });
    // The journal's READ half, so a crashed run with an unresolved external effect is settled as
    // `effect_needs_attention` rather than as an ordinary `internal` failure (effect-journal.md §8).
    const effectResume = createEffectResumePort(
      createEffectJournalStore(db, { uuid: () => randomUUID(), now: () => Date.now() }),
    );
    await new WorkflowEngine({ host, executor: RECONCILE_ONLY_EXECUTOR, effectResume }).reconcile(
      onRecoveryIncomplete,
    );
  }, warn);
}
