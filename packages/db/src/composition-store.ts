import { createHash } from 'node:crypto';
import { and, eq, sql, inArray, desc, isNull, or, notInArray, gt } from 'drizzle-orm';
import {
  canonicalJson,
  CATALOG_ADMISSION_VERSIONS,
  RUN_LEASE_TTL_MS,
  type RunEvent,
} from '@relavium/shared';
import type { Db, TxDb } from './client.js';
import { compositionRuns, compositionWrites, runLeases, runs, stepExecutions } from './schema.js';
import { RunAdmissionContractError } from './run-admission.js';

interface CompositionAncestor {
  readonly runId: string;
  readonly ownerId: string;
  readonly generation: number;
  readonly nodeId: string;
  readonly attempt: number;
}
export interface CompositionOwner {
  readonly runId: string;
  /** Each root-to-parent entry names the exact dispatch owning the next link. */
  readonly ancestors: readonly CompositionAncestor[];
  readonly planDigest: string;
  readonly invocationDigest: string;
  /** Only the root stores the admitted bytes. */
  readonly snapshotJson?: string;
}
const version = CATALOG_ADMISSION_VERSIONS.composition;
const refuse = () =>
  new RunAdmissionContractError('The reviewed workflow tree or its active owner changed.');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const maxBytes = 24 * 1024 * 1024;

export function compositionInvocationDigest(
  planDigest: string,
  projectRoot: string,
  definitionJson: string,
  inputs: Readonly<Record<string, unknown>>,
) {
  return digest(canonicalJson({ planDigest, projectRoot, definitionJson, inputs }));
}

function verifySnapshot(snapshot: string, expected: string) {
  if (
    typeof snapshot !== 'string' ||
    Buffer.byteLength(snapshot) > maxBytes ||
    digest(snapshot) !== expected
  )
    throw refuse();
  let data: unknown;
  try {
    data = JSON.parse(snapshot);
  } catch {
    throw refuse();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw refuse();
}

export function loadCompositionSnapshot(db: Db, rootRunId: string) {
  const row = db
    .select({
      snapshot: sql<
        string | null
      >`CASE WHEN length(CAST(${compositionRuns.snapshotJson} AS BLOB)) <= ${maxBytes} THEN ${compositionRuns.snapshotJson} END`,
      digest: compositionRuns.planDigest,
    })
    .from(compositionRuns)
    .where(
      and(
        eq(compositionRuns.runId, rootRunId),
        eq(compositionRuns.rootRunId, rootRunId),
        eq(compositionRuns.depth, 0),
      ),
    )
    .get();
  if (!row?.snapshot) throw refuse();
  verifySnapshot(row.snapshot, row.digest);
  return { snapshotJson: row.snapshot, planDigest: row.digest };
}

/** Look up a wait by its dispatch, never by workflow slug or latest history. */
export function findCompositionChild(
  db: Db,
  parentRunId: string,
  parentNodeId: string,
  parentAttempt: number,
  invocationDigest: string,
) {
  const row = db
    .select({ id: compositionRuns.runId, invocation: compositionRuns.invocationDigest })
    .from(compositionRuns)
    .where(
      and(
        eq(compositionRuns.parentRunId, parentRunId),
        eq(compositionRuns.parentNodeId, parentNodeId),
        eq(compositionRuns.parentAttempt, parentAttempt),
      ),
    )
    .get();
  if (row && row.invocation !== invocationDigest) throw refuse();
  return row?.id;
}

function position(owner: CompositionOwner) {
  const { runId, ancestors, planDigest, invocationDigest } = owner;
  const parent = ancestors.at(-1);
  return {
    runId,
    rootRunId: ancestors[0]?.runId ?? runId,
    parentRunId: parent?.runId ?? null,
    parentNodeId: parent?.nodeId ?? null,
    parentAttempt: parent?.attempt ?? null,
    depth: ancestors.length,
    planDigest,
    invocationDigest,
  };
}
// An ancestor may exhaust its grace period while a child still owns an
// accepted request. Keep the same live chain for settlement only. No new
// lease, dispatch, gate answer, success or replacement owner may enter.
const drainEvents: ReadonlySet<RunEvent['type']> = new Set([
  'cost:attempt_settled',
  'cost:usage_disposition',
  'budget:estimate_committed',
  'node:failed',
  'node:skipped',
  'run:cancelled',
  'run:failed',
  'run:timeout',
]);
function checkOwners(
  tx: TxDb,
  owner: CompositionOwner,
  now: number,
  projectRoot: string,
  draining: boolean,
) {
  const expected = position(owner);
  if (!projectRoot || !Number.isSafeInteger(now) || expected.depth > 3) throw refuse();
  for (const [depth, parent] of owner.ancestors.entries()) {
    const prior = owner.ancestors[depth - 1];
    const row = tx
      .select({
        root: compositionRuns.rootRunId,
        parent: compositionRuns.parentRunId,
        node: compositionRuns.parentNodeId,
        attempt: compositionRuns.parentAttempt,
        digest: compositionRuns.planDigest,
        depth: compositionRuns.depth,
        version: runs.catalogAdmissionVersion,
        project: runs.projectRoot,
        status: runs.status,
        owner: runLeases.ownerId,
        generation: runLeases.generation,
        expires: runLeases.expiresAt,
      })
      .from(compositionRuns)
      .innerJoin(runs, eq(runs.id, compositionRuns.runId))
      .innerJoin(runLeases, eq(runLeases.runId, runs.id))
      .where(eq(compositionRuns.runId, parent.runId))
      .get();
    if (
      !row ||
      row.depth !== depth ||
      row.root !== expected.rootRunId ||
      row.parent !== (prior?.runId ?? null) ||
      row.node !== (prior?.nodeId ?? null) ||
      row.attempt !== (prior?.attempt ?? null) ||
      row.digest !== owner.planDigest ||
      row.version !== version ||
      row.project !== projectRoot ||
      // A parent rejoining a previously parked call does not emit a
      // second node start. Its live fence and exact outstanding step
      // still determine ownership until the call returns.
      (row.status !== 'running' &&
        row.status !== 'paused' &&
        !(draining && (row.status === 'failed' || row.status === 'cancelled'))) ||
      row.owner !== parent.ownerId ||
      row.generation !== parent.generation ||
      row.expires <= now
    )
      throw refuse();
    const step = tx
      .select({ status: stepExecutions.status, type: stepExecutions.nodeType })
      .from(stepExecutions)
      .where(
        and(
          eq(stepExecutions.runId, parent.runId),
          eq(stepExecutions.nodeId, parent.nodeId),
          eq(stepExecutions.attemptNumber, parent.attempt),
        ),
      )
      .get();
    if (
      step?.type !== 'subworkflow' ||
      !(
        (step.status === 'running' && (row.status === 'running' || row.status === 'paused')) ||
        (draining && step.status === 'failed')
      )
    )
      throw refuse();
  }
}

/** Enter and leave within one IMMEDIATE transaction. A previous process
 * cannot manufacture this transient witness via an ordinary history write. */
export function compositionWrite<T>(
  tx: TxDb,
  owner: CompositionOwner | undefined,
  runId: string,
  projectRoot: string | undefined,
  now: () => number,
  action: () => T,
  event?: RunEvent,
  operation?: 'release' | 'heartbeat',
): T {
  if (!owner) return action();
  if (owner.runId !== runId || !projectRoot) throw refuse();
  const expected = position(owner);
  if (operation !== 'release')
    checkOwners(
      tx,
      owner,
      now(),
      projectRoot,
      operation === 'heartbeat' || (event !== undefined && drainEvents.has(event.type)),
    );
  if (
    event?.type.startsWith('run:') &&
    ('parentRunId' in event ? (event.parentRunId ?? null) : null) !== expected.parentRunId
  )
    throw refuse();
  if (event?.type === 'run:started') {
    if (event.executionMode !== 'local' || event.sequenceNumber !== 0) throw refuse();
    if (expected.depth === 0) {
      if (!owner.snapshotJson) throw refuse();
      verifySnapshot(owner.snapshotJson, owner.planDigest);
    } else if (owner.snapshotJson !== undefined) throw refuse();
  } else {
    const row = tx
      .select({
        runId: compositionRuns.runId,
        rootRunId: compositionRuns.rootRunId,
        depth: compositionRuns.depth,
        parentRunId: compositionRuns.parentRunId,
        parentNodeId: compositionRuns.parentNodeId,
        parentAttempt: compositionRuns.parentAttempt,
        planDigest: compositionRuns.planDigest,
        invocationDigest: compositionRuns.invocationDigest,
      })
      .from(compositionRuns)
      .innerJoin(runs, eq(runs.id, compositionRuns.runId))
      .where(
        and(
          eq(compositionRuns.runId, runId),
          eq(runs.projectRoot, projectRoot),
          eq(runs.catalogAdmissionVersion, version),
        ),
      )
      .get();
    if (!row || canonicalJson(row) !== canonicalJson(expected)) throw refuse();
  }
  tx.insert(compositionWrites).values({ runId }).run();
  try {
    const value = action();
    if (event?.type === 'run:started')
      tx.insert(compositionRuns)
        .values({ ...expected, snapshotJson: owner.snapshotJson ?? null })
        .run();
    return value;
  } finally {
    tx.delete(compositionWrites).where(eq(compositionWrites.runId, runId)).run();
  }
}

/** Read the bounded tree in parent order while the root has fenced out
 * prior owners. Consumers fold each descendant's own absolute receipts. */
export function compositionDescendants(db: Db, owner: CompositionOwner, projectRoot: string) {
  const expected = position(owner);
  const rows = db
    .select({
      runId: compositionRuns.runId,
      parentRunId: compositionRuns.parentRunId,
      depth: compositionRuns.depth,
      planDigest: compositionRuns.planDigest,
      project: runs.projectRoot,
      version: runs.catalogAdmissionVersion,
      deleted: runs.deletedAt,
    })
    .from(compositionRuns)
    .innerJoin(runs, eq(compositionRuns.runId, runs.id))
    .where(eq(compositionRuns.rootRunId, expected.rootRunId))
    .orderBy(compositionRuns.depth)
    .limit(501)
    .all();
  if (rows.length > 500) throw refuse();
  const depths = new Map<string, number>();
  const visible = new Set<string>();
  const result: { runId: string; parentRunId: string }[] = [];
  for (const row of rows) {
    if (
      row.deleted !== null ||
      row.version !== version ||
      row.project !== projectRoot ||
      row.planDigest !== expected.planDigest ||
      (row.parentRunId === null
        ? row.runId !== expected.rootRunId || row.depth !== 0
        : depths.get(row.parentRunId) !== row.depth - 1)
    )
      throw refuse();
    depths.set(row.runId, row.depth);
    if (row.runId === owner.runId) {
      if (row.parentRunId !== expected.parentRunId || row.depth !== expected.depth) throw refuse();
      visible.add(row.runId);
    } else if (row.parentRunId !== null && visible.has(row.parentRunId)) {
      visible.add(row.runId);
      result.push({ runId: row.runId, parentRunId: row.parentRunId });
    }
  }
  if (!visible.has(owner.runId)) throw refuse();
  return result;
}

/** Only an identical root invocation can be offered for reattachment.
 * Selection is advisory. Engine acquisition and strict replay decide. */
export function matchingCompositionRoots(db: Db, project: string, digest: string) {
  return db
    .select({ runId: runs.id, startedAt: runs.startedAt, status: runs.status })
    .from(compositionRuns)
    .innerJoin(runs, eq(compositionRuns.runId, runs.id))
    .where(
      and(
        eq(compositionRuns.depth, 0),
        eq(compositionRuns.invocationDigest, digest),
        eq(runs.projectRoot, project),
        eq(runs.catalogAdmissionVersion, version),
        isNull(runs.deletedAt),
        or(
          inArray(runs.status, ['paused', 'running']),
          sql`exists (
          select 1 from composition_runs as member join runs as child on child.id=member.run_id
           where member.root_run_id=${runs.id} and child.status in ('running','paused')
        )`,
        ),
      ),
    )
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(51)
    .all();
}

/** Retention can change visibility only after the tree has retired.
 * The existing history owner still validates its exact selection,
 * receipt state, project and operation receipt in this same transaction. */
export function changeCompositionVisibility(
  tx: TxDb,
  ids: readonly string[],
  now: number,
  change: () => number,
) {
  if (!ids.length) return change();
  const members = tx
    .select({ runId: compositionRuns.runId, root: compositionRuns.rootRunId })
    .from(compositionRuns)
    .where(inArray(compositionRuns.runId, [...ids]))
    .all();
  if (!members.length) return change();
  const roots = [...new Set(members.map((m) => m.root))];
  const active = tx
    .select({ runId: runs.id })
    .from(compositionRuns)
    .innerJoin(runs, eq(compositionRuns.runId, runs.id))
    .leftJoin(runLeases, eq(runLeases.runId, runs.id))
    .where(
      and(
        inArray(compositionRuns.rootRunId, roots),
        or(
          notInArray(runs.status, ['failed', 'completed', 'cancelled']),
          gt(runLeases.expiresAt, now),
        ),
      ),
    )
    .limit(1)
    .get();
  if (active) return 0;
  const owners = members.map((m) => m.runId);
  tx.insert(compositionWrites)
    .values(owners.map((runId) => ({ runId })))
    .run();
  try {
    // Fence an expired writer before moving even one terminal row. A
    // paused or running member above still blocks the entire operation.
    tx.delete(runLeases)
      .where(and(inArray(runLeases.runId, owners), sql`${runLeases.expiresAt}<=${now}`))
      .run();
    return change();
  } finally {
    tx.delete(compositionWrites).where(inArray(compositionWrites.runId, owners)).run();
  }
}

// Prepared under the operator's root selection. A fresh transaction
// checks all positions again before the first write.
export interface CompositionClosure {
  readonly runId: string;
  readonly parentRunId?: string;
  readonly lastSequenceNumber: number;
  readonly blocked?: number;
  readonly terminal?: RunEvent;
  readonly settled: boolean;
}

/** A stopped ancestor cannot be resumed to release its child. Take
 * settlement-only claims in one IMMEDIATE transaction. The transaction
 * issues no work, never replaces a live lease and drains leaves first. */
export function closeComposition(
  tx: TxDb,
  root: CompositionOwner | undefined,
  project: string | undefined,
  now: number,
  ownerId: string,
  records: readonly CompositionClosure[],
  append: (
    event: RunEvent,
    ctx: { fence: { ownerId: string; generation: number }; expectedLastSequenceNumber: number },
  ) => void,
) {
  if (
    !root ||
    root.ancestors.length ||
    !project ||
    !root.snapshotJson ||
    !records.length ||
    records.length > 500
  )
    throw refuse();
  verifySnapshot(root.snapshotJson, root.planDigest);
  const rows = tx
    .select({
      runId: compositionRuns.runId,
      parent: compositionRuns.parentRunId,
      depth: compositionRuns.depth,
      plan: compositionRuns.planDigest,
      invocation: compositionRuns.invocationDigest,
      project: runs.projectRoot,
      version: runs.catalogAdmissionVersion,
      deleted: runs.deletedAt,
      status: runs.status,
      expires: runLeases.expiresAt,
      generation: runLeases.generation,
      head: sql<number>`(select max(seq) from run_events where run_id = ${runs.id})`,
    })
    .from(compositionRuns)
    .innerJoin(runs, eq(runs.id, compositionRuns.runId))
    .leftJoin(runLeases, eq(runLeases.runId, runs.id))
    .where(eq(compositionRuns.rootRunId, root.runId))
    .orderBy(compositionRuns.depth)
    .limit(501)
    .all();
  const indexed = new Map(records.map((item) => [item.runId, item]));
  if (rows.length !== records.length || indexed.size !== records.length) throw refuse();
  const depths = new Map<string, number>();
  const members = rows.map((row) => {
    const item = indexed.get(row.runId);
    if (
      !item ||
      row.head !== item.lastSequenceNumber ||
      row.project !== project ||
      row.plan !== root.planDigest ||
      row.version !== version ||
      row.deleted !== null ||
      (row.expires !== null && row.expires > now) ||
      (item.parentRunId ?? null) !== row.parent ||
      (row.parent === null
        ? row.runId !== root.runId || row.depth !== 0 || row.invocation !== root.invocationDigest
        : depths.get(row.parent) !== row.depth - 1) ||
      item.settled !== ['failed', 'cancelled', 'completed'].includes(row.status)
    )
      throw refuse();
    depths.set(row.runId, row.depth);
    return { item, generation: (row.generation ?? 0) + 1 };
  });
  if (!depths.has(root.runId)) throw refuse();
  const timestamp = new Date(now).toISOString();
  const ids = rows.map((row) => row.runId);
  tx.insert(compositionWrites)
    .values(ids.map((runId) => ({ runId })))
    .run();
  tx.delete(runLeases).where(inArray(runLeases.runId, ids)).run();
  tx.insert(runLeases)
    .values(
      members.map(({ item, generation }) => ({
        runId: item.runId,
        generation,
        ownerId,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + RUN_LEASE_TTL_MS,
      })),
    )
    .run();
  for (const { item, generation } of members.reverse()) {
    if (item.settled) continue;
    const { runId, parentRunId, terminal, blocked } = item;
    const fence = { ownerId, generation };
    let head = item.lastSequenceNumber;
    const base = { runId, timestamp, ...(parentRunId ? { parentRunId } : {}) };
    if (blocked !== undefined) {
      if (terminal || head !== blocked) throw refuse();
      append(
        {
          ...base,
          type: 'run:dispatch_released',
          sequenceNumber: head + 1,
          blockedSequenceNumber: head,
          disposition: 'abandon',
        },
        { fence, expectedLastSequenceNumber: head },
      );
      head++;
    }
    if (
      terminal &&
      ((terminal.type !== 'run:cancelled' &&
        terminal.type !== 'run:failed' &&
        terminal.type !== 'run:completed') ||
        terminal.runId !== runId ||
        terminal.parentRunId !== parentRunId ||
        terminal.sequenceNumber <= head)
    )
      throw refuse();
    append(terminal ?? { ...base, type: 'run:cancelled', sequenceNumber: head + 1 }, {
      fence,
      expectedLastSequenceNumber: head,
    });
  }
  tx.delete(runLeases).where(inArray(runLeases.runId, ids)).run();
  tx.delete(compositionWrites).where(inArray(compositionWrites.runId, ids)).run();
}
