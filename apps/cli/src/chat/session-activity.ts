import { classified, incident } from '../diagnostics/source.js';
/**
 * The bounded, operator-facing history of a chat's delegated workers and inline workflow runs. The live
 * delegation host and inline activity store are process-local; this journal keeps only the same summary the
 * activity sheet already shows, so `chat resume` can still name the work without retaining a child transcript,
 * tool arguments or raw output. It is a display record, never a model-facing context source.
 */
import {
  listSessionActivity,
  SESSION_ACTIVITY_LIMIT,
  recordSessionActivity,
  withActivityWrite,
  type Db,
  type SessionActivityRecord,
} from '@relavium/db';
import {
  DELEGATION_RESULT_MAX_CHARS,
  DELEGATION_MAX_DEPTH,
  REASONING_EFFORTS,
  TOOL_ACTIVITY_UNKNOWN_TOOL_ID,
  DelegationSnapshotSchema,
  type DelegationSnapshot,
} from '@relavium/shared';
import { z } from 'zod';

import type { ActivityWorker } from '../delegation/worker-activity.js';
import { displayText } from '../delegation/worker-assignment.js';
import { sanitizeInline } from '../render/sanitize.js';
import { InlineWorkflowSnapshotSchema, type InlineWorkflowSnapshot } from './inline-activity.js';

const count = z.number().int().safe().nonnegative();
const identity = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_.:-]+$/u)
  .refine((value) => displayText(value) === value);
const modelName = z.string().min(1).max(256);
const DeliverySchema = z
  .object({
    id: identity,
    revision: count.positive(),
    parentId: identity.optional(),
    state: z.enum(['ready', 'returned', 'sent', 'paused', 'dropped', 'unknown', 'stopped']),
    toolRead: z.literal(true).optional(),
    clipped: z.boolean().optional(),
    response: z.enum(['finished', 'interrupted', 'unknown']).optional(),
    frame: z.enum(['saved', 'missing', 'unknown']).optional(),
  })
  .strict()
  .refine(
    (delivery) =>
      delivery.state === 'sent' ||
      delivery.state === 'unknown' ||
      (delivery.response === undefined && delivery.frame === undefined),
  );

export type WorkerDeliveryUpdate = Readonly<z.infer<typeof DeliverySchema>>;

export function deliveryLabel(update: WorkerDeliveryUpdate): string {
  const recipient = update.parentId === undefined ? 'main agent' : 'immediate parent';
  const phrases = {
    ready: 'Ready for ' + recipient,
    returned: 'Returned to parent tool call',
    sent: 'Sent to ' + recipient,
    paused: 'Delivery paused',
    dropped: 'Delivery dropped',
    unknown: 'Delivery unknown',
    stopped: 'Stopped',
  };
  const frame =
    update.state === 'sent' || update.frame ? ['frame ' + (update.frame ?? 'unknown')] : [];
  return [
    phrases[update.state],
    ...(update.clipped ? ['delivery excerpt clipped'] : []),
    ...(update.state === 'sent' || update.response
      ? ['turn response ' + (update.response ?? 'unknown')]
      : []),
    ...(update.parentId && update.frame === 'missing' ? ['temporary parent frame'] : frame),
    ...(update.toolRead && update.state !== 'returned' ? ['result read by parent tool'] : []),
  ].join(' · ');
}

// Keep only evidence that adds to the recorded worker. The checked snapshot
// supplies identity, timing, disposition and usage once for both projections.
const SummarySchema = z
  .object({
    version: z.literal(2),
    sessionId: identity,
    rootId: identity,
    parentId: identity.optional(),
    depth: count.positive().max(DELEGATION_MAX_DEPTH),
    revision: count.positive(),
    provider: modelName,
    model: modelName,
    effort: z.enum(REASONING_EFFORTS).optional(),
    usageComplete: z.boolean(),
    turns: count,
    turnModels: z.array(modelName.nullable()).max(32),
    calls: count,
    successes: count,
    errors: count,
    descendants: z
      .object({
        current: count,
        running: count,
        waiting: count,
        finished: count,
        failed: count,
        idle: count,
      })
      .strict(),
    truncated: z.boolean(),
    delivery: DeliverySchema.optional(),
  })
  .strict();

const WorkerPayloadSchema = z
  .object({
    worker: DelegationSnapshotSchema,
    result: z.string().max(DELEGATION_RESULT_MAX_CHARS).optional(),
    summary: SummarySchema.optional(),
  })
  .strict();
type WorkerPayload = z.infer<typeof WorkerPayloadSchema>;
const InlinePayloadSchema = z.object({ run: InlineWorkflowSnapshotSchema }).strict();

function check(valid: boolean): asserts valid {
  if (!valid) throw new TypeError('Invalid Activity summary');
}

function label(value: string): string {
  return sanitizeInline(displayText(value));
}

interface WorkerEvidence {
  readonly activity?: ActivityWorker;
  readonly delivery?: string;
  readonly truncated?: boolean;
}

function restoredEvidence(
  { worker, summary, result }: WorkerPayload,
  sessionId: string,
): WorkerEvidence {
  if (!summary) return {};
  const {
    rootId,
    parentId,
    depth,
    revision,
    provider,
    model,
    effort,
    usageComplete,
    turns,
    turnModels,
    calls,
    successes,
    errors,
    descendants,
    truncated,
    delivery,
  } = summary;
  check(
    summary.sessionId === sessionId && (worker.grant === undefined || worker.grant.depth === depth),
  );
  check(
    depth === 1
      ? parentId === undefined && rootId === worker.id
      : parentId !== undefined &&
          parentId !== worker.id &&
          rootId !== worker.id &&
          (depth === 2) === (rootId === parentId),
  );
  check(
    descendants.current ===
      descendants.running + descendants.waiting + descendants.idle + descendants.finished &&
      descendants.failed <= descendants.finished &&
      (depth < DELEGATION_MAX_DEPTH || descendants.current === 0),
  );
  check(
    successes + errors <= calls &&
      turnModels.length <= turns &&
      (!truncated || result !== undefined),
  );
  if (delivery) {
    check(
      delivery.id === worker.id &&
        delivery.revision === revision &&
        (!delivery.toolRead || worker.status === 'completed') &&
        delivery.parentId === parentId &&
        (delivery.state === 'stopped') === (worker.status === 'stopped'),
    );
  }
  const stopped = worker.status === 'stopped' ? { delivery: 'Stopped' } : {};
  return {
    activity: {
      ...worker,
      rootId,
      depth,
      revision,
      descendants,
      ...(parentId === undefined ? {} : { parentId }),
      provider: label(provider),
      model: label(model),
      ...(effort === undefined ? {} : { effort }),
      usageComplete,
      turns,
      turnModels: turnModels.map((name) => (name === null ? undefined : label(name))),
      calls,
      successes,
      errors,
    },
    truncated,
    ...(delivery ? { delivery: deliveryLabel(delivery) } : stopped),
  };
}

/** The largest serialized inline summary retained; a bigger output is dropped with an explicit history note. */
const MAX_INLINE_PAYLOAD_CHARS = 64_000;

/** Scrub every string in a nested output before it is written to the local journal. */
function sanitizedValue(value: unknown): unknown {
  if (typeof value === 'string') return displayText(value);
  if (Array.isArray(value)) return value.map(sanitizedValue);
  if (typeof value === 'object' && value !== null) return sanitizedObject(value);
  return value;
}

function sanitizedObject(value: object): Record<string, unknown> {
  // Different source keys can have the same display label after redaction.
  // Preserve every value without placing the original key in the journal.
  const entries = new Map<string, unknown>();
  let suffix = 1;
  for (const [key, child] of Object.entries(value)) {
    const base = label(key);
    let display = base;
    while (entries.has(display)) display = base + ' (' + String(++suffix) + ')';
    entries.set(display, sanitizedValue(child));
  }
  return Object.fromEntries(entries);
}

/** The durable form of a worker row: the same summary the sheet draws, with credentials removed at rest. */
function sanitizedWorker(worker: DelegationSnapshot): DelegationSnapshot {
  return {
    ...worker,
    agentId: label(worker.agentId),
    name: label(worker.name),
    task: label(worker.task),
    ...(worker.question === undefined ? {} : { question: label(worker.question) }),
    ...(worker.error === undefined ? {} : { error: displayText(worker.error) }),
    ...(worker.tools === undefined ? {} : { tools: worker.tools.map((tool) => label(tool)) }),
  };
}

/** The durable form of an inline row: scrub the definition and bounded output before storage. */
function sanitizedInline(run: InlineWorkflowSnapshot): InlineWorkflowSnapshot {
  return {
    ...run,
    summary: run.summary.map((node) => ({
      ...node,
      nodeId: label(node.nodeId),
      ...(node.waitingFor === undefined ? {} : { waitingFor: node.waitingFor.map(label) }),
      // A redaction marker is not a registered tool identifier.
      ...(node.lastTool !== undefined && label(node.lastTool) !== node.lastTool
        ? { lastTool: TOOL_ACTIVITY_UNKNOWN_TOOL_ID }
        : {}),
    })),
    workflowId: label(run.workflowId),
    ...(run.definition === undefined
      ? {}
      : {
          definition: {
            agents: run.definition.agents.map((agent) => ({
              id: label(agent.id),
              provider: label(agent.provider),
              model: label(agent.model),
              tools: agent.tools.map((tool) => label(tool)),
            })),
            nodes: run.definition.nodes.map((node) => ({
              id: label(node.id),
              type: label(node.type),
              ...(node.agentRef === undefined ? {} : { agentRef: label(node.agentRef) }),
            })),
            edgeCount: run.definition.edgeCount,
          },
        }),
    ...(run.outputs === undefined ? {} : { outputs: sanitizedObject(run.outputs) }),
    ...(run.reason === undefined ? {} : { reason: displayText(run.reason) }),
    ...(run.historyNote === undefined ? {} : { historyNote: label(run.historyNote) }),
  };
}

export interface RestoredSessionActivity {
  readonly note?: string;
  readonly health?: 'empty' | 'available' | 'unavailable' | 'damaged' | 'limited';
  readonly workerEvidence?: ReadonlyMap<string, WorkerEvidence>;
  readonly workers: readonly DelegationSnapshot[];
  /** The recorded result for each worker, when the journal kept one. */
  readonly workerResults: ReadonlyMap<string, string | undefined>;
  readonly inline: readonly InlineWorkflowSnapshot[];
  readonly workerIds: ReadonlySet<string>;
  readonly inlineIds: ReadonlySet<string>;
  /** Rows whose stored JSON no longer validates; the sheet does not show them and says how many. */
  readonly damaged: number;
}

/** A read fault is not worth failing a chat: the live view and transcript remain authoritative. */
export function loadSessionActivitySafe(db: Db, sessionId: string): RestoredSessionActivity {
  try {
    const result = loadSessionActivity(db, sessionId);
    if (result.damaged) incident('history_partial');
    return result;
  } catch (cause) {
    classified('storage_failed', cause);
    return {
      health: 'unavailable',
      note: 'Activity history unavailable.',
      workers: [],
      workerResults: new Map(),
      inline: [],
      workerIds: new Set(),
      inlineIds: new Set(),
      damaged: 0,
    };
  }
}

/** The persisted inline shape, normalized to the interface (Zod optional fields carry `| undefined`). */
function normalizedInlineSnapshot(
  run: z.infer<typeof InlineWorkflowSnapshotSchema>,
): InlineWorkflowSnapshot {
  return {
    id: run.id,
    workflowId: run.workflowId,
    status: run.status,
    startedAt: run.startedAt,
    ...(run.endedAt === undefined ? {} : { endedAt: run.endedAt }),
    elapsedMs: run.elapsedMs,
    costMicrocents: run.costMicrocents,
    ...(run.costComplete === undefined ? {} : { costComplete: run.costComplete }),
    ...(run.usageComplete === undefined ? {} : { usageComplete: run.usageComplete }),
    tokens: run.tokens,
    summary: run.summary,
    ...(run.definition === undefined
      ? {}
      : {
          definition: {
            agents: run.definition.agents.map((agent) => ({
              id: agent.id,
              provider: agent.provider,
              model: agent.model,
              tools: agent.tools,
            })),
            nodes: run.definition.nodes.map((node) => ({
              id: node.id,
              type: node.type,
              ...(node.agentRef === undefined ? {} : { agentRef: node.agentRef }),
            })),
            edgeCount: run.definition.edgeCount,
          },
        }),
    ...(run.outputs === undefined ? {} : { outputs: run.outputs }),
    ...(run.reason === undefined ? {} : { reason: run.reason }),
    ...(run.historyNote === undefined ? {} : { historyNote: run.historyNote }),
  };
}

/** Verify the row before accepting its text or presenting any timeline as historical fact. */
function checkIdentity(
  row: Omit<SessionActivityRecord, 'id'>,
  item: DelegationSnapshot | InlineWorkflowSnapshot,
): void {
  identity.parse(item.id);
  check(
    item.id === row.refId &&
      item.status === row.status &&
      item.startedAt === row.createdAt &&
      item.endedAt !== undefined &&
      item.status !== 'starting' &&
      item.status !== 'running' &&
      item.status !== 'idle',
  );
}

function workerPayload(row: Omit<SessionActivityRecord, 'id'>): WorkerPayload {
  const parsed = WorkerPayloadSchema.parse(JSON.parse(row.payloadJson));
  const worker = parsed.worker;
  checkIdentity(row, worker);
  check(
    worker.pendingMessages === 0 &&
      worker.question === undefined &&
      worker.questionRevision === undefined &&
      worker.resultAvailable === (parsed.result !== undefined) &&
      (worker.status !== 'completed' || (worker.error === undefined && worker.resultAvailable)),
  );
  check(worker.agentId.length <= 256 && (worker.tools ?? []).every((tool) => tool.length <= 256));
  for (const tool of [
    ...(worker.grant?.granted ?? []),
    ...(worker.grant?.omitted.map((omission) => omission.tool) ?? []),
    ...(worker.wiredTools ?? []),
  ])
    check(label(tool) === tool);
  return parsed;
}

/** Validate retained identity and completion using the same evidence as
 * /activity. Never send assignments, results or error prose to Settings. */
export function activityHistoryLabel(row: SessionActivityRecord): string | undefined {
  try {
    if (row.kind === 'worker') {
      const parsed = workerPayload(row);
      restoredEvidence(parsed, row.sessionId);
      return label(parsed.worker.agentId);
    }
    check(row.kind === 'inline_workflow' && row.payloadJson.length <= MAX_INLINE_PAYLOAD_CHARS);
    const { run } = InlinePayloadSchema.parse(JSON.parse(row.payloadJson));
    const checked = normalizedInlineSnapshot(run);
    checkIdentity(row, checked);
    return label(checked.workflowId);
  } catch {
    // A damaged record is kept and cannot be selected.
    return undefined;
  }
}

export const ACTIVITY_LIMIT_NOTE =
  'Latest ' +
  String(SESSION_ACTIVITY_LIMIT) +
  ' worker and inline summaries. Older items may be omitted.';

/** Missing ancestors are expected after pruning. A retained contradictory link is damaged. */
function consistentLineage(
  worker: ActivityWorker,
  rows: ReadonlyMap<string, WorkerEvidence>,
): boolean {
  const parent = worker.parentId === undefined ? undefined : rows.get(worker.parentId)?.activity;
  const root = rows.get(worker.rootId)?.activity;
  return (
    (!parent || (parent.rootId === worker.rootId && parent.depth + 1 === worker.depth)) &&
    (!root || root.depth === 1)
  );
}

/** Missing ancestors are legitimate. Retained contradictions must not
 * change an unrelated summary's visibility when a parent moves. */
export function consistentHistoryWorkers(records: Iterable<SessionActivityRecord>): boolean {
  const lineage = new Map<string, WorkerEvidence>();
  for (const row of records) {
    try {
      const parsed = workerPayload(row);
      const evidence = restoredEvidence(parsed, row.sessionId);
      if (evidence.activity) lineage.set(parsed.worker.id, evidence);
    } catch {
      // Like /activity, omit malformed evidence. The row's own check blocks selection.
    }
  }
  for (const { activity } of lineage.values())
    if (activity && !consistentLineage(activity, lineage)) return false;
  return true;
}

export function loadSessionActivity(db: Db, sessionId: string): RestoredSessionActivity {
  const workers: DelegationSnapshot[] = [];
  const workerResults = new Map<string, string | undefined>();
  const workerEvidence = new Map<string, WorkerEvidence>();
  const inline: InlineWorkflowSnapshot[] = [];
  const rows = listSessionActivity(db, sessionId);
  let damaged = 0;
  const restore = (row: (typeof rows)[number]) => {
    try {
      check(row.sessionId === sessionId);
      if (row.kind === 'worker') {
        const parsed = workerPayload(row);
        const worker = sanitizedWorker(parsed.worker);
        const evidence = restoredEvidence({ ...parsed, worker }, sessionId);
        workers.push(worker);
        workerResults.set(
          worker.id,
          parsed.result === undefined ? undefined : displayText(parsed.result),
        );
        if (evidence.activity) workerEvidence.set(worker.id, evidence);
      } else {
        check(row.kind === 'inline_workflow' && row.payloadJson.length <= MAX_INLINE_PAYLOAD_CHARS);
        const { run } = InlinePayloadSchema.parse(JSON.parse(row.payloadJson));
        const checked = normalizedInlineSnapshot(run);
        checkIdentity(row, checked);
        inline.push(sanitizedInline(checked));
      }
    } catch {
      damaged += 1;
    }
  };
  for (const row of rows) restore(row);

  const inconsistent = [...workerEvidence].filter(
    ([, evidence]) => evidence.activity && !consistentLineage(evidence.activity, workerEvidence),
  );
  for (const [id] of inconsistent) {
    workerEvidence.delete(id);
    workerResults.delete(id);
    damaged++;
  }
  const limited = rows.length === SESSION_ACTIVITY_LIMIT;
  const noun = damaged === 1 ? 'entry' : 'entries';
  const note = [
    damaged ? String(damaged) + ' damaged ' + noun + ' skipped.' : '',
    limited ? ACTIVITY_LIMIT_NOTE : '',
  ]
    .filter(Boolean)
    .join(' ');
  const health = (): NonNullable<RestoredSessionActivity['health']> => {
    if (damaged) return 'damaged';
    if (limited) return 'limited';
    return rows.length ? 'available' : 'empty';
  };
  return {
    health: health(),
    ...(note ? { note } : {}),
    workers: workers.filter((worker) => workerResults.has(worker.id)),
    workerResults,
    workerEvidence,
    inline,
    workerIds: new Set(workerResults.keys()),
    inlineIds: new Set(inline.map((run) => run.id)),
    damaged,
  };
}

interface Settlement {
  readonly worker: DelegationSnapshot;
  readonly result?: string | undefined;
  readonly truncated?: boolean;
  readonly activity?: ActivityWorker;
}

/** Project only the fixed journal fields. Do not spread an operator object into storage. */
export function recordWorkerActivity(db: Db, sessionId: string, outcome: Settlement): void {
  const worker = sanitizedWorker(DelegationSnapshotSchema.parse(outcome.worker));
  const view = outcome.activity;
  const text = outcome.result === undefined ? undefined : displayText(outcome.result);
  const result = text?.slice(0, DELEGATION_RESULT_MAX_CHARS);
  if (view)
    check(
      view.id === worker.id && view.status === worker.status && view.startedAt === worker.startedAt,
    );
  const summary = view && {
    version: 2,
    sessionId,
    parentId: view.parentId,
    rootId: view.rootId,
    depth: view.depth,
    revision: view.revision,
    provider: label(view.provider),
    model: label(view.model),
    effort: view.effort,
    usageComplete: view.usageComplete,
    descendants: view.descendants,
    turns: view.turns,
    turnModels: view.turnModels.map((name) => (name === undefined ? null : label(name))),
    calls: view.calls,
    successes: view.successes,
    errors: view.errors,
    truncated: outcome.truncated === true || result !== text,
  };
  const row = {
    sessionId,
    kind: 'worker',
    refId: worker.id,
    status: worker.status,
    payloadJson: JSON.stringify({ worker, result, summary }),
    createdAt: worker.startedAt,
    updatedAt: Date.now(),
  } satisfies Omit<SessionActivityRecord, 'id'>;
  restoredEvidence(workerPayload(row), sessionId);
  recordSessionActivity(db, row);
}

/** Prefer terminal evidence over large output and plan previews. Even a large
 * graph must leave a visible record of what stopped it and what was omitted. */
function inlinePayload(run: InlineWorkflowSnapshot): string {
  const { run: safe } = InlinePayloadSchema.parse({ run: sanitizedInline(run) });
  const original = JSON.stringify({ run: safe });
  if (original.length <= MAX_INLINE_PAYLOAD_CHARS) return original;

  const { outputs } = safe;
  delete safe.outputs;
  safe.historyNote =
    'Output omitted because the record was too large. Node details and usage are retained.';
  const withoutOutput = JSON.stringify({ run: safe });
  if (withoutOutput.length <= MAX_INLINE_PAYLOAD_CHARS) return withoutOutput;

  // Once the summary itself needs to shrink, keep a small report if it still fits.
  delete safe.definition;
  const compact = (historyNote: string): string => {
    if (outputs) {
      const withOutput = JSON.stringify({ run: { ...safe, outputs, historyNote } });
      if (withOutput.length <= MAX_INLINE_PAYLOAD_CHARS) return withOutput;
    }
    return JSON.stringify({
      run: { ...safe, historyNote: historyNote + (outputs ? ' Output omitted.' : '') },
    });
  };
  const withoutPlan = compact('History limit reached. Workflow definition omitted.');
  if (withoutPlan.length <= MAX_INLINE_PAYLOAD_CHARS) return withoutPlan;

  const first = safe.summary.find((node) => node.failure === 'initiating');
  safe.summary = safe.summary.map((node) =>
    node === first ? node : { nodeId: node.nodeId, status: node.status },
  );
  const statuses = compact('History limit reached. Definition and some node details omitted.');
  if (statuses.length <= MAX_INLINE_PAYLOAD_CHARS) return statuses;

  const short = (value: string) => (value.length > 256 ? value.slice(0, 256) + '…' : value);
  safe.workflowId = short(safe.workflowId);
  delete safe.reason;
  const total = safe.summary.length;
  safe.summary = first
    ? [{ ...first, nodeId: short(first.nodeId), waitingFor: first.waitingFor?.map(short) }]
    : [];
  return compact(
    'History limit reached. Details omitted. Showing ' +
      String(safe.summary.length) +
      ' of ' +
      String(total) +
      ' nodes.',
  );
}

/** Record one settled inline run, with an explicit notice for omitted details. */
export function recordInlineActivity(db: Db, sessionId: string, run: InlineWorkflowSnapshot): void {
  const payloadJson = inlinePayload(run);
  check(
    payloadJson.length <= MAX_INLINE_PAYLOAD_CHARS &&
      run.status !== 'running' &&
      run.endedAt !== undefined,
  );
  identity.parse(run.id);
  recordSessionActivity(db, {
    sessionId,
    kind: 'inline_workflow',
    refId: run.id,
    status: run.status,
    payloadJson,
    createdAt: run.startedAt,
    updatedAt: Date.now(),
  });
}

/**
 * Only settlements made through this handler can accept a delivery update.
 * Compare the retained row again inside the SQLite write transaction, so
 * another writer, pruning or a new revision cannot turn an update into an
 * insertion. Do not carry a handle, permission or a host token across resume.
 */
export function createActivityJournal(
  db: Db,
  sessionId: string,
  notify: (text: string) => void,
  retained?: (rows: readonly SessionActivityRecord[]) => void,
) {
  const owned = new Map<string, SessionActivityRecord>();
  let warned = false;
  const write = (operation: () => void): void => {
    try {
      // Publishing ownership or pruning inside a borrowed transaction could
      // acknowledge a write that a surrounding rollback later discards.
      check(!db.$client.inTransaction);
      operation();
    } catch (cause) {
      classified('persistence_failed', cause);
      if (warned) return;
      warned = true;
      try {
        notify('Activity history could not be saved. Live work is still available.');
      } catch {
        // Losing a display channel must not change execution or delivery.
      }
    }
  };
  const matches = (row: SessionActivityRecord): boolean => {
    const saved = owned.get(row.refId);
    return (
      saved?.id === row.id &&
      saved.payloadJson === row.payloadJson &&
      saved.status === row.status &&
      saved.createdAt === row.createdAt &&
      saved.updatedAt === row.updatedAt
    );
  };

  const settle = (
    kind: SessionActivityRecord['kind'],
    id: string,
    activity: ActivityWorker | undefined,
    record: () => void,
  ) =>
    write(() => {
      const rows = withActivityWrite(db, () => {
        const existing = listSessionActivity(db, sessionId).find(
          (row) => row.kind === kind && row.refId === id,
        );
        if (existing) {
          // A second handler cannot claim an old worker, even at the same revision.
          check(activity !== undefined && matches(existing));
          const prior = workerPayload(existing);
          if (
            !prior.summary ||
            prior.summary.revision >= activity.revision ||
            existing.status !== 'completed'
          )
            return undefined;
          check(
            prior.worker.startedAt === activity.startedAt &&
              prior.summary.rootId === activity.rootId &&
              prior.summary.parentId === activity.parentId &&
              prior.summary.depth === activity.depth,
          );
        }
        record();
        return listSessionActivity(db, sessionId);
      });
      if (!rows) return;
      for (const key of owned.keys())
        if (!rows.some((row) => row.kind === 'worker' && row.refId === key && matches(row)))
          owned.delete(key);
      const saved = rows.find((row) => row.kind === kind && row.refId === id);
      if (saved?.kind === 'worker') owned.set(id, saved);
      retained?.(rows);
    });

  return {
    worker: (settlement: Settlement & { readonly activity: ActivityWorker }) =>
      settle('worker', settlement.worker.id, settlement.activity, () =>
        recordWorkerActivity(db, sessionId, settlement),
      ),
    inline: (run: InlineWorkflowSnapshot) =>
      settle('inline_workflow', run.id, undefined, () => recordInlineActivity(db, sessionId, run)),
    delivery: (update: WorkerDeliveryUpdate): void =>
      write(() => {
        const saved = owned.get(update.id);
        if (!saved) return;
        const payload = workerPayload(saved);
        const summary = payload.summary;
        if (
          !summary ||
          summary.revision !== update.revision ||
          summary.parentId !== update.parentId ||
          (saved.status === 'stopped') !== (update.state === 'stopped')
        )
          return;
        const previous = summary.delivery;
        if (
          previous &&
          previous.state !== update.state &&
          (previous.state === 'sent' ||
            previous.state === 'returned' ||
            previous.state === 'dropped')
        )
          return;
        const delivery = DeliverySchema.parse(update);
        const next = {
          ...saved,
          updatedAt: Date.now(),
          payloadJson: JSON.stringify({ ...payload, summary: { ...summary, delivery } }),
        };
        const changed = withActivityWrite(db, () => {
          const current = listSessionActivity(db, sessionId).find(
            (row) => row.kind === 'worker' && row.refId === update.id,
          );
          if (!current || !matches(current)) return false;
          recordSessionActivity(db, next);
          return true;
        });
        if (changed) owned.set(update.id, next);
        else owned.delete(update.id);
      }),
  };
}
