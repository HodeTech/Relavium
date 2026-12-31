import {
  AllowanceQuoteResultSchema,
  isAppendConflictError,
  isLeaseFencedError,
  RunAlreadyTerminalError,
  RunEventSchema,
  type RunEvent,
} from '@relavium/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import {
  comparisonContinuity,
  CorruptRunEventError,
  isCorruptRunEventError,
  isUnreadableRunEventLogError,
  UnreadableRunEventLogError,
} from './run-history-store.js';
import { runCosts, runEvents, runs, stepExecutions, workflows } from './schema.js';
import {
  createRunHistoryReader,
  createRunHistoryStore,
  loadRunSnapshot,
  type RunHistoryReader,
  type RunHistoryStore,
  type RunHistoryWorkflow,
} from './run-history-store.js';

const TS = '2026-06-23T10:00:00.000Z';
const TS_MS = new Date(TS).getTime();

/** Deterministic RFC-4122-shaped ids — the store's row-PK + workflow-id source (no wall-clock/random). */
function counterUuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

const WORKFLOW: RunHistoryWorkflow = {
  slug: 'demo',
  name: 'Demo',
  definitionJson: JSON.stringify({ workflow: { id: 'demo', name: 'Demo', nodes: [], edges: [] } }),
};

/** The variant-specific fields of a RunEvent (everything but the envelope) — so call sites are type-checked. */
type EventBody<T extends RunEvent['type']> = Omit<
  Extract<RunEvent, { type: T }>,
  'type' | 'runId' | 'timestamp' | 'sequenceNumber'
>;

/**
 * Build a RunEvent for the fixtures: `rest` is strongly typed PER VARIANT (a wrong/missing field is a
 * compile error). The final assembly assertion is unavoidable — TS can't prove a generic spread reconstructs
 * the exact union member — but it widens nothing: every field is already type-checked, and `RunEventSchema`
 * .parse (inside persistEvent) is the authoritative runtime validation.
 */
function ev<T extends RunEvent['type']>(
  type: T,
  seq: number,
  rest: EventBody<T>,
): Extract<RunEvent, { type: T }> {
  return { type, runId: 'run-1', timestamp: TS, sequenceNumber: seq, ...rest } as Extract<
    RunEvent,
    { type: T }
  >;
}

describe('createRunHistoryStore', () => {
  let client: DbClient;
  let store: RunHistoryStore;
  let next: number;

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    next = 0;
    store = createRunHistoryStore(client.db, {
      uuid: () => counterUuid(++next),
      now: () => TS_MS,
      workflow: WORKFLOW,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    client.sqlite.close();
  });

  // --- the compare-and-append guard (CR-10, ADR-0078 §2) ----------------------------------------------

  it('REFUSES an event whose own sequence is not AHEAD of the log, even when the belief matches', async () => {
    // The equality check alone does NOT order the log. Sequence gaps are legitimate — a transient event
    // consumes a number without becoming a row — so `(run_id, seq)` uniqueness cannot establish order
    // either: a stale event's number is unique AND lower. A review reproduced the consequence here: a
    // terminal at 3 appended behind durable work at 5, `applyDerived` marked the run finished, and
    // `listInterruptedRuns()` stopped reporting it — with the terminal-outbox drain deleting its recovery
    // entry on that false success.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      {
        expectedLastSequenceNumber: -1,
      },
    );
    await store.persistEvent(ev('node:started', 5, { nodeId: 'a', nodeType: 'agent' }), {
      expectedLastSequenceNumber: 0,
    });

    // BEHIND the maximum — the stale terminal that started this.
    await expect(
      store.persistEvent(
        ev('run:failed', 3, {
          error: { code: 'internal', message: 'stale', retryable: false },
          partialOutputs: {},
        }),
        { expectedLastSequenceNumber: 5 },
      ),
    ).rejects.toSatisfy(isAppendConflictError);

    // EQUAL to the maximum — a replayed append, which the unique index would catch as a duplicate but only
    // after `applyDerived` had already run inside the same transaction.
    await expect(
      store.persistEvent(
        ev('node:completed', 5, {
          nodeId: 'a',
          output: {},
          tokensUsed: { input: 1, output: 2, model: 'm' },
          durationMs: 1,
        }),
        {
          expectedLastSequenceNumber: 5,
        },
      ),
    ).rejects.toSatisfy(isAppendConflictError);

    // The refusal carries the incoming sequence, so a caller tells "your belief is stale" from "your event
    // is behind" without parsing a message.
    await store
      .persistEvent(
        ev('node:completed', 2, {
          nodeId: 'a',
          output: {},
          tokensUsed: { input: 1, output: 2, model: 'm' },
          durationMs: 1,
        }),
        {
          expectedLastSequenceNumber: 5,
        },
      )
      .catch((error: unknown) => {
        expect(isAppendConflictError(error) && error.incomingSequenceNumber).toBe(2);
      });

    // …and nothing landed: the run is still open and the log is untouched.
    expect(await store.listInterruptedRuns()).toHaveLength(1);
    const seqs = client.db
      .select({ seq: runEvents.seq })
      .from(runEvents)
      .where(eq(runEvents.runId, 'run-1'))
      .all()
      .map((r) => r.seq);
    expect(seqs).toEqual([0, 5]);
  });

  it('still ALLOWS a legitimate gap — the guard orders the log, it does not make it dense', async () => {
    // The half that must not regress: transient events consume sequence numbers without becoming rows, so
    // an append at 9 over a log ending at 5 is ordinary, not a hole.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      {
        expectedLastSequenceNumber: -1,
      },
    );
    await store.persistEvent(ev('node:started', 5, { nodeId: 'a', nodeType: 'agent' }), {
      expectedLastSequenceNumber: 0,
    });
    await expect(
      store.persistEvent(
        ev('node:completed', 9, {
          nodeId: 'a',
          output: {},
          tokensUsed: { input: 1, output: 2, model: 'm' },
          durationMs: 1,
        }),
        {
          expectedLastSequenceNumber: 5,
        },
      ),
    ).resolves.toBeUndefined();
    const projection = () =>
      store.loadRunEvents('run-1').map((e) => ({ seq: e.sequenceNumber, type: e.type }));
    const inspect = () =>
      client.sqlite.transaction(() => comparisonContinuity(client.db, 'run-1', projection()))();
    expect(inspect()).toEqual({ jumps: 2 });
    const row = client.sqlite
      .prepare('SELECT checked_previous_seq FROM run_events WHERE seq=?')
      .pluck();
    expect([0, 5, 9].map((n) => row.get(n))).toEqual([null, 0, 5]);
    await store.persistEvent(
      ev('run:completed', 12, {
        outputs: {},
        totalTokensUsed: { input: 1, output: 2 },
        totalCostMicrocents: 0,
        durationMs: 1,
      }),
      { expectedLastSequenceNumber: 9 },
    );
    expect(row.get(12)).toBeNull();
    expect(inspect()).toBeUndefined();
  });

  it('REFUSES an append whose expected last sequence does not match the log', async () => {
    // Driven at the store because that is where the OTHER writers live — a second process, a replay, a
    // cloud store whose commits are genuinely concurrent. An earlier version of this comment claimed the
    // guard was "unreachable through the engine once the ordered tail is in place", and measurement says
    // otherwise: the engine keeps emitting after a lost non-terminal write (ADR-0078 §6 totality), so its
    // very next guarded ask is a holed one and the guard refuses it on the run path. That case has its own
    // end-to-end test in `m2-e2e-harness.e2e.test.ts`.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );

    // Sequence 1 was never written, so a writer claiming the log ends at 1 is describing a log that does not
    // exist — appending 2 here is exactly the hole a reader could not tell from a streamed event.
    await expect(
      store.persistEvent(ev('node:skipped', 2, { nodeId: 'n', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 1,
      }),
    ).rejects.toSatisfy(isAppendConflictError);

    // …and it is a REFUSAL, not a partial write: the derived rows must not have landed either, which is what
    // putting the check inside the same IMMEDIATE transaction buys.
    expect(store.loadRunEvents('run-1').map((e) => e.sequenceNumber)).toEqual([0]);
  });

  it('the refusal carries what the writer believed and what the log actually holds', async () => {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );

    await store.persistEvent(ev('node:skipped', 1, { nodeId: 'n', reason: 'branch_not_taken' }), {
      expectedLastSequenceNumber: 0,
    });

    // A stale writer — it still believes the log ends where it did before someone else appended.
    await store
      .persistEvent(ev('node:skipped', 2, { nodeId: 'm', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 0,
      })
      .then(
        () => expect.unreachable('the stale append must be refused'),
        (error: unknown) => {
          if (!isAppendConflictError(error)) expect.unreachable('wrong error class');
          expect(error.expectedLastSequenceNumber).toBe(0);
          expect(error.actualLastSequenceNumber).toBe(1);
          expect(error.runId).toBe('run-1');
        },
      );
  });

  it('an append with NO context is unguarded — a direct-seeding caller holds no belief to check', async () => {
    // The compromise ADR-0078 §2 records: `ctx` is optional so a test double that seeds rows directly does
    // not have to fabricate a belief. Pinned so the optionality is a decision, not an accident someone
    // later "tightens" into a broken test suite.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
    );
    await store.persistEvent(ev('node:skipped', 7, { nodeId: 'n', reason: 'branch_not_taken' }));
    expect(store.loadRunEvents('run-1').map((e) => e.sequenceNumber)).toEqual([0, 7]);
  });

  it('scopes the guard PER RUN — another run`s appends do not move this one`s maximum', async () => {
    // Measured gap: dropping the `where(eq(runEvents.runId, runId))` from the guard's `max(seq)` passed all
    // 307 tests in this package, while its in-memory twin had exactly this case. Two concurrent runs sharing
    // one history.db is the ordinary CLI situation, so an unscoped guard would refuse every second run.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    await store.persistEvent(ev('node:skipped', 5, { nodeId: 'n', reason: 'branch_not_taken' }), {
      expectedLastSequenceNumber: 0,
    });

    const other = createRunHistoryStore(client.db, {
      uuid: () => counterUuid(++next),
      now: () => TS_MS,
      workflow: { ...WORKFLOW, slug: 'other' },
    });
    const otherWorkflowId = await other.resolveWorkflowId('other');
    // `run-2`'s first append believes ITS log is empty. With an unscoped `max(seq)` the store would see 5.
    await expect(
      other.persistEvent(
        {
          type: 'run:started',
          runId: 'run-2',
          timestamp: TS,
          sequenceNumber: 0,
          workflowId: otherWorkflowId,
          inputs: {},
          executionMode: 'local',
        },
        { expectedLastSequenceNumber: -1 },
      ),
    ).resolves.toBeUndefined();
  });

  // --- exactly one terminal (ADR-0036), held by the store for every writer -------------------------------

  const failed = (seq: number) =>
    ev('run:failed', seq, {
      error: { code: 'internal', message: 'reconciled', retryable: false },
      partialOutputs: {},
    });
  const completed = (seq: number) =>
    ev('run:completed', seq, {
      outputs: {},
      totalTokensUsed: { input: 0, output: 0 },
      totalCostMicrocents: 0,
      durationMs: 0,
    });

  it('REFUSES a second terminal, guarded or not, and writes nothing', async () => {
    // The reachable case: a reconcile settles a run between its `run:started` and its lease acquire, and the
    // run's own terminal follows. The engine's terminal is unguarded (ADR-0078 §2) and, for a writer that
    // never acquired, unfenced — so this refusal is the only thing between that terminal and the log.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    await store.persistEvent(failed(1), { expectedLastSequenceNumber: 0 });

    await expect(store.persistEvent(completed(2))).rejects.toBeInstanceOf(RunAlreadyTerminalError);
    // A guarded terminal whose belief matches the log is still a SECOND terminal.
    await expect(
      store.persistEvent(ev('run:cancelled', 2, {}), {
        expectedLastSequenceNumber: 1,
      }),
    ).rejects.toBeInstanceOf(RunAlreadyTerminalError);

    expect(
      store.loadRunEvents('run-1').map((e) => `${String(e.sequenceNumber)}:${e.type}`),
    ).toEqual(['0:run:started', '1:run:failed']);
    // The derived row was not relabelled by the refused write either.
    expect(
      client.db.select({ status: runs.status }).from(runs).where(eq(runs.id, 'run-1')).get(),
    ).toEqual({ status: 'failed' });
  });

  it('scopes the terminal refusal PER RUN — another run`s terminal does not close this one', async () => {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
    );
    await store.persistEvent(failed(1));
    await store.persistEvent({
      type: 'run:started',
      runId: 'run-2',
      timestamp: TS,
      sequenceNumber: 0,
      workflowId,
      inputs: {},
      executionMode: 'local',
    });
    await expect(store.persistEvent({ ...completed(1), runId: 'run-2' })).resolves.toBeUndefined();
  });

  // --- the fence on the durable write (CR-11, ADR-0079 §2) --------------------------------------------

  it('ACCEPTS a write carrying the lease the store actually holds', async () => {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    const lease = store.leases.acquire('run-1', 'proc-a', 60_000);
    await expect(
      store.persistEvent(ev('node:skipped', 1, { nodeId: 'n', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 0,
        fence: { ownerId: 'proc-a', generation: lease?.generation ?? 0 },
      }),
    ).resolves.toBeUndefined();
  });

  it('REFUSES a write from a FENCED-OUT owner, and writes nothing', async () => {
    // THE property. The old owner is still running and still trying to record progress; every write from
    // here on must fail, which is what stops it acting on a run it no longer owns.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    const stale = store.leases.acquire('run-1', 'proc-a', 0); // expires immediately
    store.leases.acquire('run-1', 'proc-b', 60_000); // takeover bumps the generation

    await expect(
      store.persistEvent(ev('node:skipped', 1, { nodeId: 'n', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 0,
        fence: { ownerId: 'proc-a', generation: stale?.generation ?? 0 },
      }),
    ).rejects.toSatisfy(isLeaseFencedError);
    // The refusal is atomic with the append — no derived row survives it either.
    expect(store.loadRunEvents('run-1').map((e) => e.sequenceNumber)).toEqual([0]);
  });

  it('the fence refusal names the generation the store actually holds', async () => {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    const stale = store.leases.acquire('run-1', 'proc-a', 0);
    store.leases.acquire('run-1', 'proc-b', 60_000);

    await store
      .persistEvent(ev('node:skipped', 1, { nodeId: 'n', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 0,
        fence: { ownerId: 'proc-a', generation: stale?.generation ?? 0 },
      })
      .then(
        () => expect.unreachable('the fenced write must be refused'),
        (error: unknown) => {
          if (!isLeaseFencedError(error)) expect.unreachable('wrong error class');
          expect(error.ownerId).toBe('proc-a');
          expect(error.currentGeneration).toBe(2);
          expect(error.runId).toBe('run-1');
        },
      );
  });

  it('REFUSES when the lease row is GONE — a writer that cannot prove ownership fails closed', async () => {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    const lease = store.leases.acquire('run-1', 'proc-a', 60_000);
    store.leases.release('run-1', 'proc-a', lease?.generation ?? 0);

    await expect(
      store.persistEvent(ev('node:skipped', 1, { nodeId: 'n', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 0,
        fence: { ownerId: 'proc-a', generation: lease?.generation ?? 0 },
      }),
    ).rejects.toSatisfy(isLeaseFencedError);
  });

  it('a write with NO fence is unguarded — the two halves of the context are independent', async () => {
    // ADR-0078's append guard and ADR-0079's fence ride the same object but neither implies the other: a
    // caller holding no lease still gets its ordering checked, and vice versa.
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      { expectedLastSequenceNumber: -1 },
    );
    store.leases.acquire('run-1', 'proc-a', 60_000);
    await expect(
      store.persistEvent(ev('node:skipped', 1, { nodeId: 'n', reason: 'branch_not_taken' }), {
        expectedLastSequenceNumber: 0,
      }),
    ).resolves.toBeUndefined();
  });

  // --- the run lease (CR-11, ADR-0079 §1/§6) ----------------------------------------------------------

  /** Seed a `runs` row — `run_leases.run_id` is an FK, so a lease needs its run to exist. */
  async function seedRun(runId: string): Promise<void> {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent({
      type: 'run:started',
      runId,
      timestamp: TS,
      sequenceNumber: 0,
      workflowId,
      inputs: {},
      executionMode: 'local',
    });
  }

  it('acquires an unheld lease and hands back generation 1', async () => {
    await seedRun('run-1');
    const lease = store.leases.acquire('run-1', 'proc-a', 60_000);
    expect(lease?.generation).toBe(1);
    expect(lease?.ownerId).toBe('proc-a');
    expect(store.leases.read('run-1')?.live).toBe(true);
  });

  it('REFUSES a different owner while the lease is live', async () => {
    await seedRun('run-1');
    store.leases.acquire('run-1', 'proc-a', 60_000);
    expect(store.leases.acquire('run-1', 'proc-b', 60_000)).toBeUndefined();
    // …and the incumbent is untouched: a refused acquire must not disturb the holder's generation.
    expect(store.leases.read('run-1')?.ownerId).toBe('proc-a');
    expect(store.leases.read('run-1')?.generation).toBe(1);
  });

  it('a re-acquire by the SAME owner is a renewal, not a takeover', async () => {
    await seedRun('run-1');
    store.leases.acquire('run-1', 'proc-a', 60_000);
    const again = store.leases.acquire('run-1', 'proc-a', 60_000);
    expect(again?.ownerId).toBe('proc-a');
    // The generation still moves — every successful acquire bumps it (ADR-0079 §1), which keeps the fence
    // strictly monotonic and means a caller must carry the token it was just handed, not a remembered one.
    expect(again?.generation).toBe(2);
  });

  it('allows a TAKEOVER once the lease has expired, and BUMPS the fence', async () => {
    // The property that makes a stale owner harmless: the new generation is strictly greater, so the old
    // owner's token is recognisably OLD rather than merely different.
    await seedRun('run-1');
    const first = store.leases.acquire('run-1', 'proc-a', 0); // expires immediately
    const second = store.leases.acquire('run-1', 'proc-b', 60_000);
    expect(second?.ownerId).toBe('proc-b');
    expect(second?.generation).toBeGreaterThan(first?.generation ?? 0);
  });

  it('evaluates expiry against the STORE`s clock, not the caller`s', async () => {
    // ADR-0079 §6: one clock per machine. A caller cannot widen its own lease by lying about `now`, because
    // it never supplies one — only a TTL.
    let clock = 1_000;
    const clocked = createRunHistoryStore(client.db, {
      uuid: () => counterUuid(++next),
      now: () => clock,
      workflow: WORKFLOW,
    });
    await seedRun('run-1');
    clocked.leases.acquire('run-1', 'proc-a', 500);
    expect(clocked.leases.read('run-1')?.live).toBe(true);
    clock = 2_000; // the store's clock moves past the expiry
    expect(clocked.leases.read('run-1')?.live).toBe(false);
    expect(clocked.leases.acquire('run-1', 'proc-b', 500)?.ownerId).toBe('proc-b');
  });

  it('heartbeat pushes the expiry forward for the holder', async () => {
    let clock = 1_000;
    const clocked = createRunHistoryStore(client.db, {
      uuid: () => counterUuid(++next),
      now: () => clock,
      workflow: WORKFLOW,
    });
    await seedRun('run-1');
    const lease = clocked.leases.acquire('run-1', 'proc-a', 500);
    clock = 1_400;
    expect(clocked.leases.heartbeat('run-1', 'proc-a', lease?.generation ?? 0, 500)).toBe(true);
    clock = 1_800; // past the ORIGINAL expiry, inside the renewed one
    expect(clocked.leases.read('run-1')?.live).toBe(true);
  });

  it('heartbeat REPORTS the takeover — a fenced owner learns it lost without a second query', async () => {
    await seedRun('run-1');
    const stale = store.leases.acquire('run-1', 'proc-a', 0);
    store.leases.acquire('run-1', 'proc-b', 60_000); // takeover bumps the generation
    expect(store.leases.heartbeat('run-1', 'proc-a', stale?.generation ?? 0, 60_000)).toBe(false);
  });

  it('release NEVER steals — a fenced owner cannot drop the new holder`s lease on its way down', async () => {
    // The failure this prevents is quiet and bad: a losing process shutting down would otherwise free a
    // lease it no longer owns, letting a THIRD process in while the real owner is mid-run.
    await seedRun('run-1');
    const stale = store.leases.acquire('run-1', 'proc-a', 0);
    store.leases.acquire('run-1', 'proc-b', 60_000);
    store.leases.release('run-1', 'proc-a', stale?.generation ?? 0);
    expect(store.leases.read('run-1')?.ownerId).toBe('proc-b');
  });

  it('release drops the holder`s own lease', async () => {
    await seedRun('run-1');
    const lease = store.leases.acquire('run-1', 'proc-a', 60_000);
    store.leases.release('run-1', 'proc-a', lease?.generation ?? 0);
    expect(store.leases.read('run-1')).toBeUndefined();
  });

  it('persistEvent YIELDS the event loop between retries — it is on the async twin (#226)', async () => {
    // The central behavioural change of #226 had no regression guard: reverting `persistEvent` to the
    // synchronous `withBusyRetry` left the whole packages/db suite green. This is the assertion that dies.
    const workflowId = await store.resolveWorkflowId('demo');
    const observed: string[] = [];
    let calls = 0;
    // Fail the first transaction with a lock fault so the retry path (and therefore the backoff) is entered.
    vi.spyOn(client.db, 'transaction').mockImplementationOnce(() => {
      calls += 1;
      observed.push('attempt1');
      // Armed BEFORE the backoff: under `Atomics.wait` the thread is parked and this cannot fire until the
      // whole synchronous retry has returned, so its position in `observed` is the proof.
      setTimeout(() => observed.push('other-work'), 0);
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    });

    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: { n: 3 }, executionMode: 'local' }),
    );

    expect(calls).toBe(1); // the first attempt really did fail…
    expect(observed).toEqual(['attempt1', 'other-work']); // …and the loop ran during the backoff
    // The write still landed on the retry — a yielding backoff must not cost durability.
    expect(client.db.select().from(runEvents).all()).toHaveLength(1);
  });

  it('persistEvent opens an IMMEDIATE write transaction (2.5.I — guards against a DEFERRED regression)', async () => {
    const workflowId = await store.resolveWorkflowId('demo');
    const txnSpy = vi.spyOn(client.db, 'transaction');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: { n: 3 }, executionMode: 'local' }),
    );
    // BEGIN IMMEDIATE takes the write lock up front (no DEFERRED read→write upgrade race); reverting to the
    // default deferred transaction drops the config arg and fails this assertion.
    expect(txnSpy).toHaveBeenCalledWith(expect.any(Function), { behavior: 'immediate' });
  });

  /** Resolve the workflow + persist a `run:started` so a `runs` row (FK target) exists. Returns the workflow UUID. */
  async function startRun(): Promise<string> {
    const workflowId = await store.resolveWorkflowId('demo');
    await store.persistEvent(
      ev('run:started', 0, { workflowId, inputs: { n: 3 }, executionMode: 'local' }),
    );
    return workflowId;
  }

  it('resolveWorkflowId upserts by slug and is idempotent', async () => {
    const a = await store.resolveWorkflowId('demo');
    const b = await store.resolveWorkflowId('demo');
    expect(a).toBe(b);
    expect(client.db.select().from(runs).all()).toHaveLength(0); // no run row yet
  });

  it('run:started creates a runs row with the frozen snapshot, manual trigger, running status', async () => {
    const workflowId = await startRun();
    const row = client.db.select().from(runs).where(eq(runs.id, 'run-1')).get();
    expect(row).toBeDefined();
    expect(row?.workflowId).toBe(workflowId);
    expect(row?.status).toBe('running');
    expect(row?.triggerType).toBe('manual');
    expect(row?.workflowDefinitionSnapshot).toBe(WORKFLOW.definitionJson);
    expect(row?.startedAt).toBe(TS_MS);
    expect(row?.projectRoot).toBeNull(); // no deps.projectRoot ⇒ NULL (a resume then falls back to the resumer's cwd)
  });

  it('run:started persists deps.projectRoot, and loadRunSnapshot reads it back (save_to resume re-jail)', async () => {
    const rooted = createRunHistoryStore(client.db, {
      uuid: () => counterUuid(++next),
      now: () => TS_MS,
      projectRoot: '/orig/project',
      workflow: WORKFLOW,
    });
    const workflowId = await rooted.resolveWorkflowId('demo');
    await rooted.persistEvent(
      ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
    );
    // The originating run's cwd is durable, so a cross-process `relavium gate` resume re-jails save_to under it
    // (a run started in dir A and resumed from B still writes its deliverables under A).
    expect(loadRunSnapshot(client.db, 'run-1')?.projectRoot).toBe('/orig/project');
  });

  it('folds a node lifecycle into a step_executions row + a run_costs delta', async () => {
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'double', nodeType: 'transform' }));
    await store.persistEvent(
      ev('node:completed', 2, {
        nodeId: 'double',
        output: { doubled: 6 },
        tokensUsed: { input: 10, output: 20 },
        durationMs: 5,
        cumulativeCostMicrocents: 700,
      }),
    );

    const step = client.db.select().from(stepExecutions).get();
    expect(step?.nodeId).toBe('double');
    expect(step?.status).toBe('completed');
    expect(step?.inputTokens).toBe(10);
    expect(step?.outputTokens).toBe(20);
    expect(step?.durationMs).toBe(5);

    const cost = client.db.select().from(runCosts).get();
    expect(cost?.nodeId).toBe('double');
    expect(cost?.costMicrocents).toBe(700); // delta from 0

    const run = client.db.select().from(runs).where(eq(runs.id, 'run-1')).get();
    expect(run?.totalInputTokens).toBe(10);
    expect(run?.totalOutputTokens).toBe(20);
    expect(run?.totalCostMicrocents).toBe(700);
  });

  it('run_costs deltas sum to the run total across multiple nodes', async () => {
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'a', nodeType: 'agent' }));
    await store.persistEvent(
      ev('node:completed', 2, {
        nodeId: 'a',
        output: {},
        tokensUsed: { input: 1, output: 1 },
        durationMs: 1,
        cumulativeCostMicrocents: 300,
      }),
    );
    await store.persistEvent(ev('node:started', 3, { nodeId: 'b', nodeType: 'agent' }));
    await store.persistEvent(
      ev('node:completed', 4, {
        nodeId: 'b',
        output: {},
        tokensUsed: { input: 1, output: 1 },
        durationMs: 1,
        cumulativeCostMicrocents: 1000,
      }),
    );
    await store.persistEvent(
      ev('run:completed', 5, {
        outputs: { ok: true },
        totalTokensUsed: { input: 2, output: 2 },
        totalCostMicrocents: 1000,
        durationMs: 10,
      }),
    );

    const costs = client.db.select().from(runCosts).all();
    // Order-independent (SQLite gives no row order without ORDER BY) — assert the multiset of deltas.
    expect(costs.map((c) => c.costMicrocents).sort((a, b) => a - b)).toEqual([300, 700]);
    const total = costs.reduce((s, c) => s + c.costMicrocents, 0);
    const run = client.db.select().from(runs).where(eq(runs.id, 'run-1')).get();
    expect(total).toBe(run?.totalCostMicrocents); // acceptance: sum(run_costs) == runs.total_cost_microcents
    expect(run?.status).toBe('completed');
  });

  it('keeps sum(run_costs) == runs.total under a fan-out (interleaved node:completed)', async () => {
    // Both branches start, then complete out of start-order — the cumulative snapshot on the SECOND
    // node:completed already includes the first's cost. Per-node attribution is interleave-dependent, but
    // the deltas must still telescope to the run total (the 2.H acceptance invariant under parallel).
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'a', nodeType: 'transform' }));
    await store.persistEvent(ev('node:started', 2, { nodeId: 'b', nodeType: 'transform' }));
    await store.persistEvent(
      ev('node:completed', 3, {
        nodeId: 'b',
        output: {},
        tokensUsed: { input: 1, output: 1 },
        durationMs: 1,
        cumulativeCostMicrocents: 500, // b finishes first; cumulative = b's cost
      }),
    );
    await store.persistEvent(
      ev('node:completed', 4, {
        nodeId: 'a',
        output: {},
        tokensUsed: { input: 1, output: 1 },
        durationMs: 1,
        cumulativeCostMicrocents: 900, // a finishes second; cumulative = b(500) + a(400)
      }),
    );
    const costs = client.db.select().from(runCosts).all();
    const run = client.db.select().from(runs).where(eq(runs.id, 'run-1')).get();
    expect(costs.reduce((s, c) => s + c.costMicrocents, 0)).toBe(900);
    expect(run?.totalCostMicrocents).toBe(900); // sum == total regardless of completion interleave
  });

  it('records zero cost for a node:completed without cumulativeCostMicrocents (backward-compat)', async () => {
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'x', nodeType: 'transform' }));
    await store.persistEvent(
      ev('node:completed', 2, {
        nodeId: 'x',
        output: {},
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
        // cumulativeCostMicrocents absent — a pre-field replayed log; the delta path must yield 0.
      }),
    );
    expect(client.db.select().from(runCosts).get()?.costMicrocents).toBe(0);
    expect(
      client.db.select().from(runs).where(eq(runs.id, 'run-1')).get()?.totalCostMicrocents,
    ).toBe(0);
  });

  it('persists a gap-free seq stream and rejects a duplicate (run_id, seq)', async () => {
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'x', nodeType: 'input' }));
    const seqs = client.db
      .select({ s: runEvents.seq })
      .from(runEvents)
      .all()
      .map((r) => r.s);
    expect(seqs).toEqual([0, 1]);
    await expect(
      store.persistEvent(ev('node:started', 1, { nodeId: 'y', nodeType: 'input' })),
    ).rejects.toThrow(); // UNIQUE(run_id, seq)
  });

  it('loadRunEvents round-trips the full event log in seq order', async () => {
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'x', nodeType: 'output' }));
    const events = store.loadRunEvents('run-1');
    expect(events.map((e) => [e.type, e.sequenceNumber])).toEqual([
      ['run:started', 0],
      ['node:started', 1],
    ]);
  });

  it('maps terminal events to runs.status (completed / failed / cancelled)', async () => {
    for (const [runId, terminal] of [
      [
        'run-c',
        ev('run:completed', 1, {
          outputs: {},
          totalTokensUsed: { input: 0, output: 0 },
          totalCostMicrocents: 0,
          durationMs: 1,
        }),
      ],
      [
        'run-f',
        ev('run:failed', 1, {
          error: { code: 'internal', message: 'boom', retryable: false },
          partialOutputs: {},
        }),
      ],
      ['run-x', ev('run:cancelled', 1, {})],
    ] as const) {
      const wf = await store.resolveWorkflowId(`wf-${runId}`);
      await store.persistEvent({
        ...ev('run:started', 0, { workflowId: wf, inputs: {}, executionMode: 'local' }),
        runId,
      });
      await store.persistEvent({ ...terminal, runId });
    }
    const status = (id: string): string | undefined =>
      client.db.select({ s: runs.status }).from(runs).where(eq(runs.id, id)).get()?.s;
    expect(status('run-c')).toBe('completed');
    expect(status('run-f')).toBe('failed');
    expect(status('run-x')).toBe('cancelled');
  });

  it('listInterruptedRuns reports a gate-paused run resumable and a mid-run one not', async () => {
    // Paused (resumable) run.
    const wfP = await store.resolveWorkflowId('paused');
    await store.persistEvent({
      ...ev('run:started', 0, { workflowId: wfP, inputs: {}, executionMode: 'local' }),
      runId: 'run-p',
    });
    await store.persistEvent({
      ...ev('human_gate:paused', 1, {
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'approval',
        message: 'ok?',
      }),
      runId: 'run-p',
    });
    // Mid-run (no terminal) run.
    const wfM = await store.resolveWorkflowId('mid');
    await store.persistEvent({
      ...ev('run:started', 0, { workflowId: wfM, inputs: {}, executionMode: 'local' }),
      runId: 'run-m',
    });

    const interrupted = await store.listInterruptedRuns();
    const byId = new Map(interrupted.map((r) => [r.runId, r]));
    expect(byId.get('run-p')?.resumable).toBe(true);
    expect(byId.get('run-p')?.lastSequenceNumber).toBe(1);
    expect(byId.get('run-m')?.resumable).toBe(false);
    // When each run started, so reconcile can leave a run younger than one lease TTL alone.
    expect(byId.get('run-m')?.startedAtMs).toBe(Date.parse(TS));
  });

  it.each(['gate_conflict', 'invalid_json'] as const)(
    'refuses aggregate interruption discovery on %s without hiding or changing stored evidence',
    async (damage) => {
      await startRun();
      await store.persistEvent(
        ev('human_gate:paused', 1, {
          nodeId: 'human',
          gateId: 'gate',
          gateType: 'approval',
          message: 'approve',
        }),
      );
      await store.persistEvent(
        ev('human_gate:paused', 2, {
          nodeId: damage === 'gate_conflict' ? 'conflicting' : 'human',
          gateId: damage === 'gate_conflict' ? 'gate' : 'second-gate',
          gateType: 'approval',
          message: 'approve',
        }),
      );
      const workflowId = await store.resolveWorkflowId('healthy');
      for (const event of [
        {
          ...ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
          runId: 'healthy',
        },
        {
          ...ev('human_gate:paused', 1, {
            nodeId: 'human',
            gateId: 'healthy-gate',
            gateType: 'approval',
            message: 'approve',
          }),
          runId: 'healthy',
        },
      ])
        await store.persistEvent(event);
      if (damage === 'invalid_json')
        client.db
          .update(runEvents)
          .set({ payloadJson: '{invalid' })
          .where(and(eq(runEvents.runId, 'run-1'), eq(runEvents.seq, 2)))
          .run();
      const before = client.db.select().from(runEvents).all();
      let error: unknown;
      try {
        await store.listInterruptedRuns();
      } catch (cause) {
        error = cause;
      }
      expect(isCorruptRunEventError(error)).toBe(true);
      expect(error).toMatchObject({
        code: 'corrupt_run_event',
        runId: 'run-1',
        sequenceNumber: 2,
        eventType: 'human_gate:paused',
      });
      expect(client.db.select().from(runEvents).all()).toEqual(before);
      expect(store.loadRunEventLogForReplay('healthy')).toHaveLength(2);
      expect(store.loadRunEventLogForReplay('healthy').at(-1)?.type).toBe('human_gate:paused');
    },
  );

  it('historical budget input remains readable and cannot abort aggregate interrupted discovery', async () => {
    await startRun();
    await store.persistEvent(
      ev('budget:paused', 1, {
        nodeId: 'agent',
        gateId: 'old-budget',
        spentMicrocents: 2,
        limitMicrocents: 1,
      }),
    );
    const input = ev('human_gate:resumed', 2, {
      nodeId: 'agent',
      decision: 'input_provided',
      decidedBy: 'historical-user',
      payload: { historical: 'answer' },
    });
    await store.persistEvent(input);
    const workflowId = await store.resolveWorkflowId('ordinary');
    await store.persistEvent({
      ...ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
      runId: 'ordinary-run',
    });
    await store.persistEvent({
      ...ev('human_gate:paused', 1, {
        nodeId: 'human',
        gateId: 'ordinary-gate',
        gateType: 'input',
        message: 'ordinary input',
      }),
      runId: 'ordinary-run',
    });
    const interrupted = new Map((await store.listInterruptedRuns()).map((run) => [run.runId, run]));
    expect(interrupted.size).toBe(2);
    expect(interrupted.get('run-1')?.resumable).toBe(false);
    expect(interrupted.get('ordinary-run')?.resumable).toBe(true);
    expect(store.loadRunEventLogForReplay('run-1').at(-1)).toEqual(input);
  });

  for (const sibling of [false, true]) {
    for (const withCompanion of [false, true]) {
      it(`discovers outstanding gates after budget authority (sibling=${sibling}, companion=${withCompanion})`, async () => {
        await startRun();
        await store.persistEvent(
          ev('budget:authorization', 1, {
            nodeId: 'agent',
            gateId: 'bg',
            authorization: {
              state: 'paused',
              allowance: { kind: 'legacy_no_allowance' },
              spentMicrocents: 2,
              limitMicrocents: 1,
            },
          }),
        );
        expect((await store.listInterruptedRuns())[0]?.resumable).toBe(true);
        if (sibling)
          await store.persistEvent(
            ev('human_gate:paused', 2, {
              nodeId: 'human',
              gateId: 'hg',
              gateType: 'approval',
              message: 'offline',
            }),
          );
        await store.persistEvent(
          ev('budget:authorization', 3, {
            nodeId: 'agent',
            gateId: 'bg',
            authorization: {
              state: 'decided',
              allowance: { kind: 'legacy_no_allowance' },
              decision: 'approved',
              decidedBy: 'offline',
            },
          }),
        );
        if (withCompanion)
          await store.persistEvent(
            ev('human_gate:resumed', 4, {
              nodeId: 'agent',
              gateId: 'bg',
              decision: 'approved',
              decidedBy: 'offline',
            }),
          );
        const interrupted = await store.listInterruptedRuns();
        expect(interrupted).toHaveLength(1);
        expect(interrupted[0]?.resumable).toBe(sibling);
        expect(interrupted[0]?.lastSequenceNumber).toBe(withCompanion ? 4 : 3);
      });
    }
  }

  for (const amountFirst of [false, true]) {
    it(`SQLite discovery preserves authority-witnessed optional amounts and unrelated work (amountFirst=${amountFirst})`, async () => {
      const quoted = AllowanceQuoteResultSchema.parse({
        kind: 'quoted',
        quote: {
          amount: { kind: 'representable', microcents: 10 },
          provenance: {
            version: 1,
            route: 'text',
            calls: 1,
            attempts: 2,
            entries: [
              {
                index: 0,
                model: 'offline',
                provider: 'openai',
                endpoint: 'custom',
                attempts: 2,
                estimate: {
                  kind: 'priced',
                  microcents: 5,
                  basis: {
                    inputTokensEstimate: 2,
                    outputTokensReservation: 3,
                    inputRateKind: 'non_cached',
                    inputPerMtokMicrocents: 1000000,
                    outputPerMtokMicrocents: 1000000,
                    media: [],
                  },
                  unpricedModalities: [],
                },
              },
            ],
          },
          excludedEntries: [],
        },
      });
      const workflowId = await startRun();
      const allowance = { kind: 'frozen', quote: quoted } as const;
      const rows: RunEvent[] = [
        ev('budget:authorization', 1, {
          nodeId: 'agent',
          gateId: 'bg',
          authorization: {
            state: 'paused',
            allowance,
            spentMicrocents: 2,
            limitMicrocents: 1,
          },
        }),
        ev('human_gate:paused', 2, {
          nodeId: 'human',
          gateId: 'hg',
          gateType: 'approval',
          message: 'ordinary',
        }),
        ev('budget:authorization', 3, {
          nodeId: 'agent',
          gateId: 'bg',
          authorization: {
            state: 'decided',
            allowance,
            decision: 'approved',
            decidedBy: 'offline',
            approvedAmountMicrocents: 10,
          },
        }),
      ];
      for (const withAmount of [amountFirst, !amountFirst]) {
        rows.push(
          ev('human_gate:resumed', rows.length + 1, {
            nodeId: 'agent',
            gateId: 'bg',
            decision: 'approved',
            decidedBy: 'offline',
            ...(withAmount ? { approvedAmountMicrocents: 10 } : {}),
          }),
        );
        if (rows.length === 4)
          rows.push(
            ev('node:completed', 5, {
              nodeId: 'agent',
              output: { real: 'artifact' },
              tokensUsed: { input: 0, output: 0 },
              durationMs: 1,
            }),
          );
      }
      for (const event of rows) await store.persistEvent(event);
      await store.persistEvent({
        ...ev('run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }),
        runId: 'unrelated',
      });
      await store.persistEvent({
        ...ev('human_gate:paused', 1, {
          nodeId: 'other-human',
          gateId: 'other-gate',
          gateType: 'input',
          message: 'other',
        }),
        runId: 'unrelated',
      });
      const rawBefore = client.db.select().from(runEvents).all();
      const replay = store.loadRunEventLogForReplay('run-1');
      expect(replay.slice(1)).toEqual(rows);
      const discovered = new Map(
        (await store.listInterruptedRuns()).map((run) => [run.runId, run]),
      );
      expect(discovered.size).toBe(2);
      expect(discovered.get('run-1')).toMatchObject({ resumable: true, lastSequenceNumber: 6 });
      expect(discovered.get('unrelated')).toMatchObject({ resumable: true, lastSequenceNumber: 1 });
      expect(client.db.select().from(runEvents).all()).toEqual(rawBefore);
      expect(store.loadRunEventLogForReplay('run-1')).toEqual(replay);
    });
  }

  it('marks a retried attempt failed so no step row lingers in `running`', async () => {
    await startRun();
    await store.persistEvent(ev('node:started', 1, { nodeId: 'flaky', nodeType: 'agent' }));
    await store.persistEvent(
      ev('node:retrying', 2, {
        nodeId: 'flaky',
        attemptNumber: 1,
        error: { code: 'provider_unavailable', message: '503', retryable: true },
        delayMs: 10,
      }),
    );
    await store.persistEvent(
      ev('node:started', 3, { nodeId: 'flaky', nodeType: 'agent', attemptNumber: 2 }),
    );
    await store.persistEvent(
      ev('node:completed', 4, {
        nodeId: 'flaky',
        output: {},
        tokensUsed: { input: 1, output: 1 },
        durationMs: 1,
        attemptNumber: 2,
      }),
    );
    const steps = client.db.select().from(stepExecutions).all();
    expect(steps.map((s) => [s.attemptNumber, s.status]).sort()).toEqual([
      [1, 'failed'], // the retried attempt is terminal, not a ghost `running`
      [2, 'completed'],
    ]);
  });

  // Pass-through fixture: already-masked input/output slots remain placeholders in history columns.
  // RAW is never submitted here; this does not exercise upstream input masking, tool-event scrubbing or
  // general content redaction. The ref names the supplied input slot, not a credential resolver.
  // See database-schema.md §"Secrets at the write boundary" and ADR-0050's at-rest correction.
  it('preserves supplied masked input and output placeholders in history columns', async () => {
    const RAW = ['sk', 'live', 'DEADBEEF'].join('-'); // a fake key, built so no contiguous literal exists
    const masked = { secret: true, ref: 'inputs.api_key' } as const;
    const workflowId = await store.resolveWorkflowId('secret-wf');
    await store.persistEvent({
      ...ev('run:started', 0, { workflowId, inputs: { api_key: masked }, executionMode: 'local' }),
      runId: 'run-s',
    });
    await store.persistEvent({
      ...ev('node:started', 1, { nodeId: 'n', nodeType: 'agent' }),
      runId: 'run-s',
    });
    // A masked value can ride a node output too — assert step_executions.output_json stays masked.
    await store.persistEvent({
      ...ev('node:completed', 2, {
        nodeId: 'n',
        output: { echoed: masked },
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
      }),
      runId: 'run-s',
    });

    const runRow = client.db.select().from(runs).where(eq(runs.id, 'run-s')).get();
    const stepRow = client.db
      .select()
      .from(stepExecutions)
      .where(eq(stepExecutions.runId, 'run-s'))
      .get();
    const eventRows = client.db.select().from(runEvents).where(eq(runEvents.runId, 'run-s')).all();

    expect(runRow?.inputJson).toContain('"secret":true');
    expect(runRow?.inputJson).toContain('"ref":"inputs.api_key"');
    expect(stepRow?.outputJson).toContain('"secret":true');
    expect(stepRow?.outputJson).toContain('"ref":"inputs.api_key"');
    // RAW was never supplied; these absence checks do not establish upstream redaction.
    // `stepRow.inputJson` is always '{}' (node:started carries no runtime input payload by design),
    // so that empty-column check does not exercise masking of a node's runtime inputs.
    for (const value of [
      runRow?.inputJson,
      runRow?.workflowDefinitionSnapshot,
      stepRow?.inputJson,
      stepRow?.outputJson,
      stepRow?.errorJson,
      ...eventRows.map((e) => e.payloadJson),
    ]) {
      expect(value ?? '').not.toContain(RAW);
    }
  });

  describe('loadRunSnapshot', () => {
    it('returns the frozen workflow snapshot + inputs for a paused run (the 2.G resume substrate)', async () => {
      const wf = await store.resolveWorkflowId('demo');
      await store.persistEvent({
        ...ev('run:started', 0, { workflowId: wf, inputs: { n: 3 }, executionMode: 'local' }),
        runId: 'run-snap',
      });
      await store.persistEvent({
        ...ev('human_gate:paused', 1, {
          nodeId: 'gate',
          gateId: 'g1',
          gateType: 'approval',
          message: 'ok?',
        }),
        runId: 'run-snap',
      });

      const snap = loadRunSnapshot(client.db, 'run-snap');
      // The exact `JSON.stringify(WorkflowDefinition)` written at run:started — round-trips to the parsed graph.
      expect(snap?.workflowDefinitionSnapshot).toBe(WORKFLOW.definitionJson);
      expect(JSON.parse(snap?.workflowDefinitionSnapshot ?? '{}')).toMatchObject({
        workflow: { id: 'demo' },
      });
      // The run's inputs are restored too (a post-gate node may read `{{ inputs.x }}` on resume).
      expect(JSON.parse(snap?.inputJson ?? '{}')).toEqual({ n: 3 });
    });

    it('returns undefined for an unknown runId', () => {
      expect(loadRunSnapshot(client.db, 'nope')).toBeUndefined();
    });

    it('is what `RunStore.readWorkflowSnapshot` answers — the engine reads the column through it', async () => {
      // The ONLY production implementation of ADR-0083 §5's content verification, and a review measured it
      // replaceable with `() => Promise.resolve(undefined)` while the whole monorepo stayed green. That
      // answer takes the documented "this store holds no snapshot" branch, so content verification would be
      // skipped on every `relavium gate` resume — silently, forever. Exactly the failure §5's amendment says
      // a REQUIRED method was chosen to prevent.
      const wf = await store.resolveWorkflowId('demo');
      await store.persistEvent({
        ...ev('run:started', 0, { workflowId: wf, inputs: {}, executionMode: 'local' }),
        runId: 'run-readsnap',
      });
      await expect(store.readWorkflowSnapshot('run-readsnap')).resolves.toBe(
        WORKFLOW.definitionJson,
      );
      await expect(store.readWorkflowSnapshot('nope')).resolves.toBeUndefined();
    });

    it('returns undefined for a soft-deleted run (a deleted run is not resumable)', async () => {
      const wf = await store.resolveWorkflowId('demo');
      await store.persistEvent({
        ...ev('run:started', 0, { workflowId: wf, inputs: {}, executionMode: 'local' }),
        runId: 'run-del',
      });
      expect(loadRunSnapshot(client.db, 'run-del')).toBeDefined();
      client.db.update(runs).set({ deletedAt: TS_MS }).where(eq(runs.id, 'run-del')).run();
      expect(loadRunSnapshot(client.db, 'run-del')).toBeUndefined();
    });
  });
});

describe('createRunHistoryReader', () => {
  let client: DbClient;
  let reader: RunHistoryReader;
  let next: number;

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    next = 0;
    reader = createRunHistoryReader(client.db);
  });

  afterEach(() => {
    client.sqlite.close();
  });

  /** A fresh workflow-scoped writer (the store is one-workflow-scoped) used only to SEED rows for the reader. */
  function storeFor(slug: string): RunHistoryStore {
    return createRunHistoryStore(client.db, {
      uuid: () => counterUuid(++next),
      now: () => TS_MS,
      workflow: {
        slug,
        name: slug,
        definitionJson: JSON.stringify({
          workflow: { id: slug, name: slug, nodes: [], edges: [] },
        }),
      },
    });
  }

  /**
   * Build a RunEvent for an arbitrary runId + timestamp (the file-level `ev` hard-codes both). Constructed
   * through `RunEventSchema.parse` (no `as` cast) — `rest: EventBody<T>` keeps the input per-variant
   * type-checked, and the schema validates the assembled event, so a bad fixture fails loudly here.
   */
  function evRun<T extends RunEvent['type']>(
    runId: string,
    type: T,
    seq: number,
    rest: EventBody<T>,
    ts: string,
  ): RunEvent {
    return RunEventSchema.parse({ type, runId, timestamp: ts, sequenceNumber: seq, ...rest });
  }

  /**
   * Seed one run (started → one node lifecycle), optionally driven to a paused gate or a clean completion.
   * `atMs` becomes the run's `createdAt`, so a test can order runs deterministically (the fixed-clock store
   * would otherwise tie every `createdAt`, leaving the latest-per-workflow pick to the arbitrary id tiebreak).
   */
  async function seedRun(
    slug: string,
    runId: string,
    opts: { readonly paused?: boolean; readonly completed?: boolean; readonly atMs?: number } = {},
  ): Promise<string> {
    const ts = new Date(opts.atMs ?? TS_MS).toISOString();
    const store = storeFor(slug);
    const workflowId = await store.resolveWorkflowId(slug);
    await store.persistEvent(
      evRun(runId, 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
    );
    await store.persistEvent(
      evRun(runId, 'node:started', 1, { nodeId: 'n1', nodeType: 'transform' }, ts),
    );
    await store.persistEvent(
      evRun(
        runId,
        'node:completed',
        2,
        {
          nodeId: 'n1',
          output: {},
          tokensUsed: { input: 1, output: 2 },
          durationMs: 5,
          cumulativeCostMicrocents: 100,
        },
        ts,
      ),
    );
    if (opts.paused) {
      await store.persistEvent(
        evRun(runId, 'node:started', 3, { nodeId: 'g', nodeType: 'human_in_the_loop' }, ts),
      );
      await store.persistEvent(
        evRun(
          runId,
          'human_gate:paused',
          4,
          { nodeId: 'g', gateId: 'gate-1', gateType: 'approval', message: 'ship it?' },
          ts,
        ),
      );
    }
    if (opts.completed) {
      await store.persistEvent(
        evRun(
          runId,
          'run:completed',
          3,
          {
            outputs: { ok: true },
            totalTokensUsed: { input: 1, output: 2 },
            totalCostMicrocents: 100,
            durationMs: 9,
          },
          ts,
        ),
      );
    }
    return workflowId;
  }

  it('listActiveRuns returns only non-terminal runs, newest first', async () => {
    await seedRun('alpha', 'run-done', { completed: true, atMs: TS_MS });
    await seedRun('alpha', 'run-paused', { paused: true, atMs: TS_MS + 1000 });
    await seedRun('beta', 'run-running', { atMs: TS_MS + 2000 }); // started, node done, no terminal/pause → 'running'

    const active = reader.listActiveRuns();
    // newest createdAt first; the completed run is excluded.
    expect(active.map((r) => r.id)).toEqual(['run-running', 'run-paused']);
    expect(active.find((r) => r.id === 'run-paused')?.status).toBe('paused');
    expect(active.find((r) => r.id === 'run-running')?.status).toBe('running');
  });

  it('loadLatestRunPerWorkflow keeps the newest run per workflow (ROW_NUMBER), joined by slug', async () => {
    // Two runs of 'alpha' at distinct createdAt so the latest is unambiguous (not the id tiebreak).
    await seedRun('alpha', 'alpha-old', { completed: true, atMs: TS_MS });
    await seedRun('alpha', 'alpha-new', { paused: true, atMs: TS_MS + 1000 });
    await seedRun('beta', 'beta-1', { completed: true, atMs: TS_MS });

    const summaries = reader.loadLatestRunPerWorkflow();
    const bySlug = new Map(summaries.map((s) => [s.slug, s]));
    expect([...bySlug.keys()].sort()).toEqual(['alpha', 'beta']);
    // 'alpha' has two runs; the newer createdAt (alpha-new) wins — its folded status is 'paused'.
    expect(bySlug.get('alpha')?.lastRun.id).toBe('alpha-new');
    expect(bySlug.get('alpha')?.lastRun.status).toBe('paused');
    expect(bySlug.get('beta')?.lastRun.status).toBe('completed');
  });

  it('loadStepExecutions returns per-node rows in execution order, with ISO timestamps', async () => {
    await seedRun('alpha', 'run-1', { paused: true });

    const steps = reader.loadStepExecutions('run-1');
    expect(steps.map((s) => s.nodeId)).toEqual(['n1', 'g']);
    const n1 = steps[0];
    expect(n1?.status).toBe('completed');
    expect(n1?.nodeType).toBe('transform');
    expect(n1?.durationMs).toBe(5);
    expect(n1?.startedAt).toBe(TS); // epoch-ms → ISO at the read boundary
    // The gate node started but never completed → its step row stays 'running' (a live ghost `status` surfaces).
    expect(steps[1]?.status).toBe('running');
    expect(steps[1]?.completedAt).toBeUndefined();
  });

  it('loadRun / loadRunEvents resolve an unknown runId to undefined / empty', () => {
    expect(reader.loadRun('nope')).toBeUndefined();
    expect(reader.loadRunEvents('nope')).toEqual([]);
  });

  it('loadLatestRunPerWorkflow breaks a createdAt tie deterministically by id desc', async () => {
    // Both runs of 'alpha' share createdAt (same atMs), so ONLY the `id desc` tiebreak decides the winner —
    // the lexically-greater id ('r-zzz' > 'r-aaa') must win, deterministically (no incidental row order).
    await seedRun('alpha', 'r-aaa', { completed: true, atMs: TS_MS });
    await seedRun('alpha', 'r-zzz', { paused: true, atMs: TS_MS });

    const summaries = reader.loadLatestRunPerWorkflow();
    expect(summaries.find((s) => s.slug === 'alpha')?.lastRun.id).toBe('r-zzz');
  });

  it('loadLatestRunPerWorkflow excludes a soft-deleted workflow', async () => {
    await seedRun('alpha', 'a1', { completed: true });
    await seedRun('gamma', 'g1', { completed: true });
    // Soft-delete the 'gamma' workflow row — its run must drop out of the CTE (isNull(workflows.deletedAt)).
    client.db.update(workflows).set({ deletedAt: TS_MS }).where(eq(workflows.slug, 'gamma')).run();

    const slugs = reader.loadLatestRunPerWorkflow().map((s) => s.slug);
    expect(slugs).toContain('alpha');
    expect(slugs).not.toContain('gamma');
  });

  it('loadRun excludes a soft-deleted run (matching listRuns), so logs/status read it as not-found', async () => {
    await seedRun('alpha', 'r1', { completed: true });
    expect(reader.loadRun('r1')).toBeDefined();
    client.db.update(runs).set({ deletedAt: TS_MS }).where(eq(runs.id, 'r1')).run();

    expect(reader.loadRun('r1')).toBeUndefined();
    expect(reader.listRuns().map((r) => r.id)).not.toContain('r1');
    // loadRunEvents is keyed by runId alone (caller validates via loadRun first) — still returns the log.
    expect(reader.loadRunEvents('r1').length).toBeGreaterThan(0);
  });

  it('a store created over the same db delegates its reads to the reader (one implementation)', async () => {
    await seedRun('alpha', 'run-1', { completed: true });
    const store = storeFor('alpha');
    // The store's listRuns/loadRun/loadRunEvents are the reader's — same rows, same order.
    expect(store.listRuns().map((r) => r.id)).toEqual(reader.listRuns().map((r) => r.id));
    expect(store.loadRunEvents('run-1')).toHaveLength(reader.loadRunEvents('run-1').length);
  });

  it('listRuns({ limit }) bounds to the indexed top-N; { status } filters; both compose (2.5.B Home)', async () => {
    await seedRun('alpha', 'run-a', { completed: true, atMs: TS_MS + 1000 });
    await seedRun('alpha', 'run-b', { paused: true, atMs: TS_MS + 2000 });
    await seedRun('beta', 'run-c', { completed: true, atMs: TS_MS + 3000 });

    // limit → the two newest by created_at DESC (served off idx_runs_created, no filesort).
    expect(reader.listRuns({ limit: 2 }).map((r) => r.id)).toEqual(['run-c', 'run-b']);
    // status → only matching runs, newest-first (filtered via idx_runs_status: status equality + created_at
    // order; the id tiebreak is the index's missing last term — a small bounded sort, see the listRuns JSDoc).
    expect(reader.listRuns({ status: 'completed' }).map((r) => r.id)).toEqual(['run-c', 'run-a']);
    expect(reader.listRuns({ status: 'paused' }).map((r) => r.id)).toEqual(['run-b']);
    // status + limit compose; omitting both returns the full list (the `relavium list` contract).
    expect(reader.listRuns({ status: 'completed', limit: 1 }).map((r) => r.id)).toEqual(['run-c']);
    expect(reader.listRuns().map((r) => r.id)).toEqual(['run-c', 'run-b', 'run-a']);
  });

  it('loadWorkflowSlugs maps ids → slug (indexed PK lookup), excludes soft-deleted, empty input ⇒ no query', async () => {
    const alphaId = await seedRun('alpha', 'run-a', { completed: true });
    const betaId = await seedRun('beta', 'run-b', { completed: true });

    const map = reader.loadWorkflowSlugs([alphaId, betaId]);
    expect(map.get(alphaId)).toBe('alpha');
    expect(map.get(betaId)).toBe('beta');

    // empty input returns an empty map without a query; a mixed batch resolves the known id and omits the unknown.
    expect(reader.loadWorkflowSlugs([]).size).toBe(0);
    const mixed = reader.loadWorkflowSlugs([alphaId, counterUuid(999)]);
    expect(mixed.get(alphaId)).toBe('alpha');
    expect(mixed.has(counterUuid(999))).toBe(false);
    expect(mixed.size).toBe(1);

    // duplicate ids are idempotent — the map keys on UNIQUE ids (a PK lookup), not the input length.
    const dup = reader.loadWorkflowSlugs([alphaId, alphaId, betaId]);
    expect(dup.size).toBe(2);
    expect(dup.get(alphaId)).toBe('alpha');
    expect(dup.get(betaId)).toBe('beta');

    // a soft-deleted workflow drops out (its runs read as unlabeled in the Home, matching loadLatestRunPerWorkflow).
    client.db.update(workflows).set({ deletedAt: TS_MS }).where(eq(workflows.slug, 'beta')).run();
    const after = reader.loadWorkflowSlugs([alphaId, betaId]);
    expect(after.get(alphaId)).toBe('alpha');
    expect(after.has(betaId)).toBe(false);
  });

  it('loadRunStateEvents drops the per-token/tool streaming firehose; loadRunEvents keeps every event', async () => {
    const store = storeFor('wf');
    const workflowId = await store.resolveWorkflowId('wf');
    const ts = new Date(TS_MS).toISOString();
    await store.persistEvent(
      evRun('run-x', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
    );
    await store.persistEvent(
      evRun('run-x', 'node:started', 1, { nodeId: 'g', nodeType: 'agent' }, ts),
    );
    // ALL FOUR excluded streaming types (incl. agent:reasoning, EA6/2.5.H), so the test fails if any exclusion
    // drifts or is misspelled.
    await store.persistEvent(
      evRun('run-x', 'agent:token', 2, { nodeId: 'g', token: 'a', model: 'claude-opus-4-8' }, ts),
    );
    await store.persistEvent(
      evRun(
        'run-x',
        'agent:reasoning',
        3,
        { nodeId: 'g', text: 'thinking', model: 'claude-opus-4-8' },
        ts,
      ),
    );
    await store.persistEvent(
      evRun(
        'run-x',
        'agent:tool_call',
        4,
        { nodeId: 'g', model: 'claude-opus-4-8', toolId: 'read_file', toolInput: { path: 'x' } },
        ts,
      ),
    );
    await store.persistEvent(
      evRun(
        'run-x',
        'agent:tool_result',
        5,
        { nodeId: 'g', toolId: 'read_file', success: true, outputSummary: 'ok' },
        ts,
      ),
    );
    await store.persistEvent(
      evRun(
        'run-x',
        'human_gate:paused',
        6,
        { nodeId: 'g', gateId: 'g1', gateType: 'approval', message: 'ok?' },
        ts,
      ),
    );

    // The full log keeps the firehose (logs/resume need every event); the bounded state read drops only the
    // streaming events checkpoint reconstruction + gate detection ignore — keeping the gate-relevant events.
    const full = reader.loadRunEvents('run-x').map((e) => e.type);
    expect(full).toEqual(
      expect.arrayContaining([
        'agent:token',
        'agent:reasoning',
        'agent:tool_call',
        'agent:tool_result',
      ]),
    );
    expect(reader.loadRunStateEvents('run-x').map((e) => e.type)).toEqual([
      'run:started',
      'node:started',
      'human_gate:paused',
    ]);
  });

  it('persists budget:estimate_committed WITHOUT touching any actual-cost total (ADR-0074 §1/§2)', async () => {
    // The ADR's central negative guarantee, and it rested entirely on an unasserted `default:` fall-through. A
    // conservative commitment is an ESTIMATE: folding it into `runs.total_cost_microcents` or `run_costs` would
    // present an upper bound as an invoice and break ADR-0070's `SUM(run_costs) == runs.total_cost_microcents`.
    const store = storeFor('wf');
    const workflowId = await store.resolveWorkflowId('wf');
    const ts = new Date(TS_MS).toISOString();
    await store.persistEvent(
      evRun('run-c', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
    );
    await store.persistEvent(
      evRun(
        'run-c',
        'budget:estimate_committed',
        1,
        {
          nodeId: 'g',
          attemptNumber: 1,
          model: 'claude-opus-4-8',
          estimateMicrocents: 500,
          cumulativeConservativeMicrocents: 500,
        },
        ts,
      ),
    );

    const run = reader.loadRun('run-c');
    expect(run?.totalCostMicrocents).toBe(0); // NOT 500 — an estimate is not spend
    expect(client.db.select().from(runCosts).all()).toEqual([]);
    expect(run?.status).toBe('running'); // not a status change either
    // It IS in the durable log, though — that is the whole point of §2.
    expect(reader.loadRunEvents('run-c').map((e) => e.type)).toEqual([
      'run:started',
      'budget:estimate_committed',
    ]);
  });

  /**
   * ADR-0074 §5. The write side stays strict, so the only way a row with an unknown `type` reaches the DB is a
   * NEWER binary having written it — which is exactly the case
   * [sse-event-schema.md](../../../docs/reference/contracts/sse-event-schema.md) §Forward-compatibility already
   * declared legal. Both reads therefore have to survive it, and `loadRunStateEvents` matters more: a throw there
   * does not just hide a log, it blocks RESUMING the run.
   */
  describe('a row written by a newer binary (ADR-0074 §5)', () => {
    /** Insert straight through drizzle — `persistEvent` validates on the way in, which is the point. */
    function insertRaw(runId: string, seq: number, eventType: string, payload: unknown): void {
      client.db
        .insert(runEvents)
        .values({
          id: counterUuid(900 + seq),
          runId,
          seq,
          eventType,
          payloadJson: JSON.stringify(payload),
          ts: TS_MS,
        })
        .run();
    }

    /** Remove one raw row again, so a table-driven case can plant the next mismatch in isolation. */
    function deleteRaw(runId: string, seq: number): void {
      client.db
        .delete(runEvents)
        .where(and(eq(runEvents.runId, runId), eq(runEvents.seq, seq)))
        .run();
    }

    it('SKIPS the unreadable row instead of failing the whole read', async () => {
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      const ts = new Date(TS_MS).toISOString();
      await store.persistEvent(
        evRun('run-f', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      insertRaw('run-f', 1, 'test:never_a_real_event', {
        type: 'test:never_a_real_event',
        runId: 'run-f',
        sequenceNumber: 1,
        timestamp: ts,
        estimateMicrocents: 500,
      });
      await store.persistEvent(
        evRun('run-f', 'node:started', 2, { nodeId: 'g', nodeType: 'agent' }, ts),
      );

      // Before ADR-0074 both of these threw, so a single forward row cost the caller the entire log.
      expect(reader.loadRunEvents('run-f').map((e) => e.type)).toEqual([
        'run:started',
        'node:started',
      ]);
      expect(reader.loadRunStateEvents('run-f').map((e) => e.type)).toEqual([
        'run:started',
        'node:started',
      ]);
    });

    it('REPORTS what it skipped, with the authoritative seq/type COLUMNS', async () => {
      // The drop cannot be silent. Two consumers depend on knowing: `relavium logs` (whose count and `[seq]`
      // column otherwise present a short log as a complete one) and resume (see the seq test below). The values
      // come from the columns, never the payload — parsing the blob that just failed to parse would be circular.
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      const ts = new Date(TS_MS).toISOString();
      await store.persistEvent(
        evRun('run-s', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      // Deliberately DISAGREE with the payload's own `sequenceNumber` (77): the `seq` COLUMN is what
      // `UNIQUE(run_id, seq)` enforces, so it is the only number that can be trusted here.
      insertRaw('run-s', 1, 'test:never_a_real_event', {
        type: 'test:never_a_real_event',
        sequenceNumber: 77,
      });

      const log = reader.loadRunEventLog('run-s');
      expect(log.events.map((e) => e.type)).toEqual(['run:started']);
      expect(log.skipped).toEqual([{ sequenceNumber: 1, type: 'test:never_a_real_event' }]);
      // A clean log reports nothing, so a caller can branch on emptiness rather than on a count.
      expect(reader.loadRunEventLog('run-a').skipped).toEqual([]);
    });

    it('does not LOSE the sequence high-water mark when the skipped row is the TAIL', async () => {
      // The destructive case, and the reason `loadRunEventLog` exists. Resume seeds the post-resume sequence
      // counter from the fold's `lastSequenceNumber + 1`. Fold only the readable events and a dropped TAIL row
      // lowers that mark, the resumed run re-uses a taken `seq`, `UNIQUE(run_id, seq)` rejects the write, and the
      // engine settles `run:failed` — a run that merely needed a newer binary becomes terminally unresumable.
      // Asserted at this layer because `packages/db` must not depend on `packages/core`.
      //
      // The rationale ABOVE is history now, and kept for it: resume no longer seeds a counter from a fold that
      // can contain skipped rows, because ADR-0075 made it REFUSE such a log outright
      // (`loadRunEventLogForReplay`, covered in the block below and in
      // `apps/cli/src/engine/checkpointer.test.ts`, whose counterpart test now asserts the refusal). The
      // `skipped[].sequenceNumber` column contract is still worth pinning — `logs` reports it as a note.
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      const ts = new Date(TS_MS).toISOString();
      await store.persistEvent(
        evRun('run-t', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      await store.persistEvent(
        evRun('run-t', 'node:started', 1, { nodeId: 'g', nodeType: 'agent' }, ts),
      );
      insertRaw('run-t', 2, 'test:never_a_real_event', { type: 'test:never_a_real_event' }); // the TAIL

      const log = reader.loadRunEventLog('run-t');
      const foldedMax = Math.max(...log.events.map((e) => e.sequenceNumber));
      expect(foldedMax).toBe(1); // what a fold over `events` alone would believe
      const trueMax = log.skipped.reduce(
        (max, row) => Math.max(max, row.sequenceNumber),
        foldedMax,
      );
      expect(trueMax).toBe(2); // what is actually stored — the number resume must not collide with
    });

    describe('loadRunEventLogForReplay — the strict read (ADR-0075)', () => {
      /** Seed a run whose log has one row this binary cannot interpret, at `skipSeq`. */
      async function seedWithSkip(runId: string, skipSeq: number): Promise<void> {
        const store = storeFor('wf');
        const workflowId = await store.resolveWorkflowId('wf');
        await store.persistEvent(
          evRun(runId, 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, TS),
        );
        insertRaw(runId, skipSeq, 'test:never_a_real_event', {
          type: 'test:never_a_real_event',
          runId,
          sequenceNumber: skipSeq,
        });
        // A readable row AFTER the skipped one, so the skip is genuinely mid-log: it cannot corrupt the
        // sequence high-water mark, which is the case that distinguishes ADR-0075's rule from the tail-only
        // one the removed repair needed.
        await store.persistEvent(
          evRun(runId, 'node:started', skipSeq + 1, { nodeId: 'n1', nodeType: 'agent' }, TS),
        );
      }

      it('refuses a MID-LOG skip, not only a tail one', async () => {
        // ADR-0075 decides "any row was skipped", which is strictly wider than the tail-only rule the
        // sequence high-water mark used to need. A mid-log row is the case that distinguishes them: it
        // cannot corrupt the mark at all, and it is exactly the row whose LOSS is dangerous — it could have
        // been a node terminal or a job submission.
        await seedWithSkip('run-mid', 1);
        expect(() => reader.loadRunEventLogForReplay('run-mid')).toThrow(
          UnreadableRunEventLogError,
        );
      });

      it('names the RUN and the skipped seq, and points at the remedy', async () => {
        await seedWithSkip('run-named', 9);
        try {
          reader.loadRunEventLogForReplay('run-named');
          expect.unreachable('the strict read must refuse');
        } catch (err) {
          if (!isUnreadableRunEventLogError(err)) throw err;
          expect(err.runId).toBe('run-named');
          expect(err.skippedSequenceNumbers).toEqual([9]);
          expect(err.message).toContain('run-named'); // the run id, not just the count
          expect(err.message).toContain('seq 9');
          expect(err.message).toContain('Upgrade'); // the remedy — the whole reason this type is distinct
          // The SINGULAR wording. Hardcoding the plural suffix reads "1 events" here and stays green in the
          // 12-skip case below, so the count=1 branch needs its own assertion.
          expect(err.message).toContain('contains 1 event written');
        }
      });

      it('BOUNDS the seq list — a run under a much newer binary can skip thousands', async () => {
        const store = storeFor('wf');
        const workflowId = await store.resolveWorkflowId('wf');
        await store.persistEvent(
          evRun(
            'run-many',
            'run:started',
            0,
            { workflowId, inputs: {}, executionMode: 'local' },
            TS,
          ),
        );
        for (let seq = 1; seq <= 12; seq += 1) {
          insertRaw('run-many', seq, 'test:never_a_real_event', {
            type: 'test:never_a_real_event',
            runId: 'run-many',
            sequenceNumber: seq,
          });
        }
        try {
          reader.loadRunEventLogForReplay('run-many');
          expect.unreachable('the strict read must refuse');
        } catch (err) {
          if (!isUnreadableRunEventLogError(err)) throw err;
          expect(err.skippedSequenceNumbers).toHaveLength(12); // the field keeps them all…
          expect(err.message).toContain('12 events');
          expect(err.message).toContain('seq 1, 2, 3, 4, 5, 6, 7, 8, …'); // …the MESSAGE elides
          expect(err.message).not.toContain(', 9,');
        }
      });

      it('lets CORRUPTION win over a skip — the two are different answers', async () => {
        // A damaged row means upgrading will not help; a skipped row means it will. If a damaged row is read
        // first, that is the truth the user needs, and the strict read must not relabel it.
        const store = storeFor('wf');
        const workflowId = await store.resolveWorkflowId('wf');
        await store.persistEvent(
          evRun(
            'run-both',
            'run:started',
            0,
            { workflowId, inputs: {}, executionMode: 'local' },
            TS,
          ),
        );
        insertRaw('run-both', 1, 'node:started', { type: 'node:started', nodeId: 42 }); // damaged
        insertRaw('run-both', 2, 'test:never_a_real_event', {
          type: 'test:never_a_real_event',
          runId: 'run-both',
          sequenceNumber: 2,
        });
        expect(() => reader.loadRunEventLogForReplay('run-both')).toThrow(CorruptRunEventError);
      });

      it('includes the STREAMING firehose, so no persisted row can be silently absent', async () => {
        // `{ streamingIncluded: true }` is load-bearing: the display read excludes `agent:*` for speed, and a
        // replay read that inherited that would fold a log missing rows it never even counted as skipped.
        const store = storeFor('wf');
        const workflowId = await store.resolveWorkflowId('wf');
        await store.persistEvent(
          evRun(
            'run-fire',
            'run:started',
            0,
            { workflowId, inputs: {}, executionMode: 'local' },
            TS,
          ),
        );
        await store.persistEvent(
          evRun('run-fire', 'agent:token', 1, { nodeId: 'n1', token: 'hi', model: 'm' }, TS),
        );
        // Present in the replay read; ABSENT from the state read, which is the difference being pinned.
        expect(reader.loadRunEventLogForReplay('run-fire').map((e) => e.type)).toEqual([
          'run:started',
          'agent:token',
        ]);
        expect(reader.loadRunStateEvents('run-fire').map((e) => e.type)).toEqual(['run:started']);
      });

      it('returns the events unchanged when nothing was skipped', async () => {
        const store = storeFor('wf');
        const workflowId = await store.resolveWorkflowId('wf');
        await store.persistEvent(
          evRun('run-ok', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, TS),
        );
        expect(reader.loadRunEventLogForReplay('run-ok').map((e) => e.type)).toEqual([
          'run:started',
        ]);
      });
    });

    it('THROWS when the payload disagrees with the authoritative columns (#W15-5)', async () => {
      // The columns are the authority afterwards: `seq` carries `UNIQUE(run_id, seq)` and orders the read,
      // `run_id` scopes it, `event_type` labels it. A payload that no longer agrees parsed cleanly and was
      // accepted, so a `seq = 2` row saying `sequenceNumber: 1` brought the high-water mark back one short —
      // and the resumed run's first write then collided on the UNIQUE index and failed the run.
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      const ts = new Date(TS_MS).toISOString();
      await store.persistEvent(
        evRun('run-p', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );

      const cases: readonly [string, number, string, Record<string, unknown>][] = [
        // seq column 2, payload says 1 — the high-water-mark truncation.
        [
          'seq',
          2,
          'node:started',
          {
            type: 'node:started',
            runId: 'run-p',
            sequenceNumber: 1,
            timestamp: ts,
            nodeId: 'n',
            nodeType: 'agent',
          },
        ],
        // run_id column 'run-p', payload says another run — one run's event folded into another's state.
        [
          'runId',
          3,
          'node:started',
          {
            type: 'node:started',
            runId: 'other',
            sequenceNumber: 3,
            timestamp: ts,
            nodeId: 'n',
            nodeType: 'agent',
          },
        ],
        // event_type column vs payload type — the label the skip path and the firehose filter read.
        [
          'type',
          4,
          'node:completed',
          {
            type: 'node:started',
            runId: 'run-p',
            sequenceNumber: 4,
            timestamp: ts,
            nodeId: 'n',
            nodeType: 'agent',
          },
        ],
      ];

      for (const [label, seq, eventType, payload] of cases) {
        insertRaw('run-p', seq, eventType, payload);
        expect(() => reader.loadRunEventLog('run-p'), label).toThrow(CorruptRunEventError);
        // The row is named by its COLUMNS, so the diagnostic points at the row that is actually wrong.
        try {
          reader.loadRunEventLog('run-p');
          expect.unreachable('the mismatched row must throw');
        } catch (err) {
          if (!isCorruptRunEventError(err)) throw err;
          expect(err.sequenceNumber).toBe(seq);
          expect(err.eventType).toBe(eventType);
        }
        deleteRaw('run-p', seq);
      }
    });

    it('still THROWS on a row we can identify but not read — corruption is not forward evolution', async () => {
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      const ts = new Date(TS_MS).toISOString();
      await store.persistEvent(
        evRun('run-g', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      // A type we DO know, with a body that cannot be a `node:started`. ADR-0050's durability posture says a
      // damaged row must be visible, not quietly dropped alongside the forward-compatible ones.
      // A SINGLE-issue body (a valid `node:started` with an empty `nodeId`), so what is exercised is precisely the
      // guard deciding "known type, bad body" — a four-issue blob would pass on the issue COUNT check alone.
      insertRaw('run-g', 1, 'node:started', {
        type: 'node:started',
        runId: 'run-g',
        sequenceNumber: 1,
        timestamp: ts,
        nodeId: '',
        nodeType: 'agent',
      });

      // Narrowed on the TYPE, not on "something threw" — a bare `toThrow()` also passes on a `SyntaxError` from
      // `JSON.parse`, or on any unrelated fault, so it would not pin that corruption was CLASSIFIED.
      expect(() => reader.loadRunEvents('run-g')).toThrow(CorruptRunEventError);
      expect(() => reader.loadRunStateEvents('run-g')).toThrow(CorruptRunEventError);
      expect(() => reader.loadRunEventLog('run-g')).toThrow(CorruptRunEventError);

      // The context is the point: error-handling.md forbids a bare error, and without these fields the CLI
      // reported one bad row out of thousands as `An unexpected internal error occurred.`
      try {
        reader.loadRunEvents('run-g');
        expect.unreachable('the damaged row must throw');
      } catch (err) {
        expect(isCorruptRunEventError(err)).toBe(true);
        if (!isCorruptRunEventError(err)) return;
        expect(err.runId).toBe('run-g');
        expect(err.sequenceNumber).toBe(1);
        expect(err.eventType).toBe('node:started');
        expect(err.code).toBe('corrupt_run_event');
        expect(err.cause).toBeDefined(); // the underlying ZodError survives for `--verbose`
      }
    });

    it('classifies unreadable JSON as corruption too, not as a forward row', async () => {
      // The other damaged shape. `JSON.parse` throws before the schema is ever consulted, so without the wrapper
      // this reached the user as an untyped `SyntaxError` — a second error shape for the same one-bad-row problem.
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      const ts = new Date(TS_MS).toISOString();
      await store.persistEvent(
        evRun('run-h', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      client.db
        .insert(runEvents)
        .values({
          id: counterUuid(950),
          runId: 'run-h',
          seq: 1,
          eventType: 'node:started',
          payloadJson: '{"type":"node:star', // truncated write / bit-flip
          ts: TS_MS,
        })
        .run();

      expect(() => reader.loadRunEvents('run-h')).toThrow(CorruptRunEventError);
    });
  });

  /**
   * #W15-6 — `node:failed`, `run:failed` and `run:cancelled` all carry a durable run-wide cost snapshot, and
   * the store folded none of them. `cost:updated` is streamed and never persisted, so those snapshots are the
   * ONLY durable carriers of money spent after the last `node:completed`.
   */
  describe('the durable fail-cost folds (#W15-6)', () => {
    /** `sum(run_costs)` for a run — ADR-0070's invariant, checked directly rather than assumed. */
    const sumRunCosts = (runId: string): number =>
      client.db
        .select({ c: runCosts.costMicrocents })
        .from(runCosts)
        .where(eq(runCosts.runId, runId))
        .all()
        .reduce((total, row) => total + row.c, 0);

    const ts = TS;

    it('folds a failed node cost, so a billed-but-failed paid job is not lost', async () => {
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      await store.persistEvent(
        evRun('run-f', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      await store.persistEvent(
        evRun('run-f', 'node:started', 1, { nodeId: 'n1', nodeType: 'agent' }, ts),
      );
      await store.persistEvent(
        evRun(
          'run-f',
          'node:failed',
          2,
          {
            nodeId: 'n1',
            error: { code: 'provider_unavailable', message: 'boom', retryable: false },
            cumulativeCostMicrocents: 4_200,
          },
          ts,
        ),
      );

      expect(reader.loadRun('run-f')?.totalCostMicrocents).toBe(4_200);
      expect(sumRunCosts('run-f')).toBe(4_200); // ADR-0070's invariant still holds exactly
    });

    it('folds the run terminal residual — a sibling cleanup lands AFTER its node:failed', async () => {
      // The root-cause node's `node:failed` snapshots the cumulative as of THAT node; a sibling's abandoned
      // paid media job is folded only just before the run terminal (ADR-0045 §5). Without this fold the run
      // total stopped at the earlier figure.
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      await store.persistEvent(
        evRun('run-r', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      await store.persistEvent(
        evRun('run-r', 'node:started', 1, { nodeId: 'n1', nodeType: 'agent' }, ts),
      );
      await store.persistEvent(
        evRun(
          'run-r',
          'node:failed',
          2,
          {
            nodeId: 'n1',
            error: { code: 'provider_unavailable', message: 'boom', retryable: false },
            cumulativeCostMicrocents: 1_000,
          },
          ts,
        ),
      );
      await store.persistEvent(
        evRun(
          'run-r',
          'run:failed',
          3,
          {
            error: { code: 'provider_unavailable', message: 'boom', retryable: false },
            partialOutputs: {},
            cumulativeCostMicrocents: 3_500, // +2500 of sibling media cleanup
          },
          ts,
        ),
      );

      expect(reader.loadRun('run-r')?.totalCostMicrocents).toBe(3_500);
      expect(sumRunCosts('run-r')).toBe(3_500);
    });

    it('folds a cancellation snapshot the same way', async () => {
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      await store.persistEvent(
        evRun('run-c', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      await store.persistEvent(
        evRun('run-c', 'run:cancelled', 1, { cumulativeCostMicrocents: 900 }, ts),
      );

      expect(reader.loadRun('run-c')?.totalCostMicrocents).toBe(900);
      expect(sumRunCosts('run-c')).toBe(900);
    });

    it('writes NO run_costs row when a terminal adds nothing — the common no-spend failure', async () => {
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      await store.persistEvent(
        evRun('run-z', 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      await store.persistEvent(
        evRun(
          'run-z',
          'run:failed',
          1,
          {
            error: { code: 'validation', message: 'bad input', retryable: false },
            partialOutputs: {},
            cumulativeCostMicrocents: 0,
          },
          ts,
        ),
      );

      expect(
        client.db.select().from(runCosts).where(eq(runCosts.runId, 'run-z')).all(),
      ).toHaveLength(0);
      expect(reader.loadRun('run-z')?.totalCostMicrocents).toBe(0);
    });
  });

  describe('the realized-cost ledger (ADR-0076 / #W15-1)', () => {
    const ts = TS;

    const sumRunCosts = (runId: string): number =>
      client.db
        .select({ c: runCosts.costMicrocents })
        .from(runCosts)
        .where(eq(runCosts.runId, runId))
        .all()
        .reduce((total, row) => total + row.c, 0);

    /** One settled attempt. `cumulative` is the run-wide total AFTER it (the schema refinement pins that). */
    const settled = (
      runId: string,
      seq: number,
      nodeId: string,
      cost: number,
      cumulative: number,
      attemptNumber = 1,
      tokens = { input: 10, output: 5 },
    ): RunEvent =>
      evRun(
        runId,
        'cost:attempt_settled',
        seq,
        {
          nodeId,
          model: 'claude-opus-4-8',
          attemptNumber,
          inputTokens: tokens.input,
          outputTokens: tokens.output,
          costMicrocents: cost,
          cumulativeCostMicrocents: cumulative,
          priced: true,
        },
        ts,
      );

    const startRun = async (runId: string): Promise<ReturnType<typeof storeFor>> => {
      const store = storeFor('wf');
      const workflowId = await store.resolveWorkflowId('wf');
      await store.persistEvent(
        evRun(runId, 'run:started', 0, { workflowId, inputs: {}, executionMode: 'local' }, ts),
      );
      await store.persistEvent(
        evRun(runId, 'node:started', 1, { nodeId: 'n1', nodeType: 'agent' }, ts),
      );
      return store;
    };

    it('writes a run_costs row AND advances the run total — the pair the invariant rests on', async () => {
      const store = await startRun('run-l1');
      await store.persistEvent(settled('run-l1', 2, 'n1', 400, 400));

      expect(reader.loadRun('run-l1')?.totalCostMicrocents).toBe(400);
      expect(sumRunCosts('run-l1')).toBe(400);
      const rows = client.db.select().from(runCosts).where(eq(runCosts.runId, 'run-l1')).all();
      expect(rows).toHaveLength(1);
      // The REAL per-attempt tokens, unlike `foldCumulative`'s money-only addend.
      expect(rows[0]).toMatchObject({ nodeId: 'n1', inputTokens: 10, outputTokens: 5 });
    });

    it('is the INVERSE of budget:estimate_committed — the realized twin DOES touch the money of record', async () => {
      // The estimate falls through `applyDerived`'s default and must never reach `runs`/`run_costs`
      // (ADR-0074's central negative guarantee). Its realized twin must, or the ledger records nothing.
      const store = await startRun('run-l2');
      await store.persistEvent(
        evRun(
          'run-l2',
          'budget:estimate_committed',
          2,
          {
            nodeId: 'n1',
            attemptNumber: 1,
            model: 'claude-opus-4-8',
            estimateMicrocents: 999,
            cumulativeConservativeMicrocents: 999,
          },
          ts,
        ),
      );
      expect(reader.loadRun('run-l2')?.totalCostMicrocents).toBe(0);

      await store.persistEvent(settled('run-l2', 3, 'n1', 400, 400));
      expect(reader.loadRun('run-l2')?.totalCostMicrocents).toBe(400);
      expect(sumRunCosts('run-l2')).toBe(400);
    });

    it('telescopes: attempt rows advance the total, so node:completed contributes ZERO', async () => {
      // ADR-0076 property 3, the load-bearing one. The terminal row is still written (it carries the node's
      // token totals); its COST is zero by arithmetic, and the SUM invariant holds with no special case.
      const store = await startRun('run-l3');
      await store.persistEvent(settled('run-l3', 2, 'n1', 400, 400, 1));
      await store.persistEvent(settled('run-l3', 3, 'n1', 600, 1_000, 2));
      await store.persistEvent(
        evRun(
          'run-l3',
          'node:completed',
          4,
          {
            nodeId: 'n1',
            output: { ok: true },
            tokensUsed: { input: 20, output: 10 },
            durationMs: 5,
            cumulativeCostMicrocents: 1_000,
          },
          ts,
        ),
      );

      const rows = client.db.select().from(runCosts).where(eq(runCosts.runId, 'run-l3')).all();
      expect(rows).toHaveLength(3); // two attempts + the terminal
      expect(rows[2]?.costMicrocents).toBe(0); // the terminal's delta telescoped away
      expect(reader.loadRun('run-l3')?.totalCostMicrocents).toBe(1_000);
      expect(sumRunCosts('run-l3')).toBe(1_000); // ADR-0070's invariant, unchanged
    });

    it('does NOT double-count when a higher cumulative committed first (persists are concurrent)', async () => {
      // `#emitDurable` starts every `persistEvent` immediately and serializes only DELIVERY — "persists stay
      // concurrent", in its own words. So a sibling's terminal can land BEFORE an attempt row whose charge it
      // already includes. Writing the event's raw `costMicrocents` would add that money twice; the telescoping
      // fold cannot, because every money event carries an ABSOLUTE cumulative.
      const store = await startRun('run-l7');
      await store.persistEvent(
        evRun('run-l7', 'node:started', 2, { nodeId: 'n2', nodeType: 'agent' }, ts),
      );
      // The sibling commits first with a cumulative that ALREADY contains n1's 400.
      await store.persistEvent(
        evRun(
          'run-l7',
          'node:completed',
          3,
          {
            nodeId: 'n2',
            output: {},
            tokensUsed: { input: 1, output: 1 },
            durationMs: 1,
            cumulativeCostMicrocents: 1_000,
          },
          ts,
        ),
      );
      expect(reader.loadRun('run-l7')?.totalCostMicrocents).toBe(1_000);

      // n1's attempt row lands late, carrying its own true charge of 400 and a cumulative of 400.
      await store.persistEvent(settled('run-l7', 4, 'n1', 400, 400));

      // 1_000, not 1_400. The money was already banked; this row contributes nothing and says so.
      expect(reader.loadRun('run-l7')?.totalCostMicrocents).toBe(1_000);
      expect(sumRunCosts('run-l7')).toBe(1_000);
    });

    it('keeps the step row at the node TRUE cost after telescoping, not the zeroed delta', async () => {
      // The regression the telescoping would otherwise ship silently: `node:completed` used its own delta for
      // `step_executions.costMicrocents`, and that delta is now routinely 0. The column is user-visible
      // (`relavium status --json`), and nothing pinned it before this test.
      const store = await startRun('run-l4');
      await store.persistEvent(settled('run-l4', 2, 'n1', 400, 400, 1));
      await store.persistEvent(settled('run-l4', 3, 'n1', 600, 1_000, 2));
      await store.persistEvent(
        evRun(
          'run-l4',
          'node:completed',
          4,
          {
            nodeId: 'n1',
            output: { ok: true },
            tokensUsed: { input: 20, output: 10 },
            durationMs: 5,
            cumulativeCostMicrocents: 1_000,
          },
          ts,
        ),
      );

      const step = client.db
        .select()
        .from(stepExecutions)
        .where(and(eq(stepExecutions.runId, 'run-l4'), eq(stepExecutions.nodeId, 'n1')))
        .get();
      expect(step?.costMicrocents).toBe(1_000);
    });

    it('keeps the step row at the node TRUE cost on a FAILED node too', async () => {
      // `node:failed` shared the same `nodeCost`-for-two-purposes bug, plus an `if (nodeCost > 0)` guard that
      // would have skipped the write entirely on exactly the failures whose cost matters most.
      const store = await startRun('run-l5');
      await store.persistEvent(settled('run-l5', 2, 'n1', 700, 700, 1));
      await store.persistEvent(
        evRun(
          'run-l5',
          'node:failed',
          3,
          {
            nodeId: 'n1',
            error: { code: 'provider_unavailable', message: 'boom', retryable: false },
            cumulativeCostMicrocents: 700,
          },
          ts,
        ),
      );

      const step = client.db
        .select()
        .from(stepExecutions)
        .where(and(eq(stepExecutions.runId, 'run-l5'), eq(stepExecutions.nodeId, 'n1')))
        .get();
      expect(step?.costMicrocents).toBe(700);
      expect(reader.loadRun('run-l5')?.totalCostMicrocents).toBe(700);
      expect(sumRunCosts('run-l5')).toBe(700);
    });

    it('counts run-level TOKENS once — the attempt row must not bump the run totals', async () => {
      // `node:completed.tokensUsed` is already the sum across this node's attempts, so an attempt arm that
      // also bumped `runs.total_*_tokens` would double them. The `run_costs` row still carries per-attempt
      // tokens for attribution; nothing sums that column.
      const store = await startRun('run-l6');
      await store.persistEvent(settled('run-l6', 2, 'n1', 400, 400, 1, { input: 12, output: 6 }));
      await store.persistEvent(
        evRun(
          'run-l6',
          'node:completed',
          3,
          {
            nodeId: 'n1',
            output: {},
            tokensUsed: { input: 12, output: 6 },
            durationMs: 5,
            cumulativeCostMicrocents: 400,
          },
          ts,
        ),
      );

      const run = reader.loadRun('run-l6');
      expect(run?.totalInputTokens).toBe(12);
      expect(run?.totalOutputTokens).toBe(6);
    });
  });
});
