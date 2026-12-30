import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { canonicalJson, CATALOG_ADMISSION_VERSIONS, type RunEvent } from '@relavium/shared';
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
  if (Buffer.byteLength(snapshot) > maxBytes || digest(snapshot) !== expected) throw refuse();
  const data: unknown = JSON.parse(snapshot);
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
function checkOwners(tx: TxDb, owner: CompositionOwner, now: number, projectRoot: string) {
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
      row.status !== 'running' ||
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
    if (step?.status !== 'running' || step.type !== 'subworkflow') throw refuse();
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
  release = false,
): T {
  if (!owner) return action();
  if (owner.runId !== runId || !projectRoot) throw refuse();
  const expected = position(owner);
  if (!release) checkOwners(tx, owner, now(), projectRoot);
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
