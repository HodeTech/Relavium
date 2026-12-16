/**
 * The bounded, operator-facing history of a chat's delegated workers and inline workflow runs. The live
 * delegation host and inline activity store are process-local; this journal keeps only the same summary the
 * activity sheet already shows, so `chat resume` can still name the work without retaining a child transcript,
 * tool arguments or raw output. It is a display record, never a model-facing context source.
 */
import {
  listSessionActivity,
  recordSessionActivity,
  type Db,
  type SessionActivityRecord,
} from '@relavium/db';
import {
  DELEGATION_RESULT_MAX_CHARS,
  DelegationSnapshotSchema,
  type DelegationSnapshot,
} from '@relavium/shared';
import { z } from 'zod';

import { sanitizeUntrusted, sanitizeUntrustedInline } from '../render/sanitize.js';
import { InlineWorkflowSnapshotSchema, type InlineWorkflowSnapshot } from './inline-activity.js';

const WorkerPayloadSchema = z
  .object({
    worker: DelegationSnapshotSchema,
    result: z.string().max(DELEGATION_RESULT_MAX_CHARS).optional(),
  })
  .strict();
const InlinePayloadSchema = z.object({ run: InlineWorkflowSnapshotSchema }).strict();

/** The largest serialized inline summary retained; a bigger output is dropped with an explicit history note. */
const MAX_INLINE_PAYLOAD_CHARS = 64_000;

/** Scrub every string in a nested output before it is written to the local journal. */
function sanitizedValue(value: unknown): unknown {
  if (typeof value === 'string') return sanitizeUntrusted(value);
  if (Array.isArray(value)) return value.map(sanitizedValue);
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        sanitizeUntrustedInline(key),
        sanitizedValue(child),
      ]),
    );
  return value;
}

/** The durable form of a worker row: the same summary the sheet draws, with credentials removed at rest. */
function sanitizedWorker(worker: DelegationSnapshot): DelegationSnapshot {
  return {
    ...worker,
    name: sanitizeUntrustedInline(worker.name),
    task: sanitizeUntrustedInline(worker.task),
    ...(worker.question === undefined
      ? {}
      : { question: sanitizeUntrustedInline(worker.question) }),
    ...(worker.error === undefined ? {} : { error: sanitizeUntrusted(worker.error) }),
    ...(worker.tools === undefined
      ? {}
      : { tools: worker.tools.map((tool) => sanitizeUntrustedInline(tool)) }),
  };
}

/** The durable form of an inline row: scrub the definition and bounded output before storage. */
function sanitizedInline(run: InlineWorkflowSnapshot): InlineWorkflowSnapshot {
  return {
    ...run,
    workflowId: sanitizeUntrustedInline(run.workflowId),
    ...(run.definition === undefined
      ? {}
      : {
          definition: {
            agents: run.definition.agents.map((agent) => ({
              id: sanitizeUntrustedInline(agent.id),
              provider: sanitizeUntrustedInline(agent.provider),
              model: sanitizeUntrustedInline(agent.model),
              tools: agent.tools.map((tool) => sanitizeUntrustedInline(tool)),
            })),
            nodes: run.definition.nodes.map((node) => ({
              id: sanitizeUntrustedInline(node.id),
              type: sanitizeUntrustedInline(node.type),
              ...(node.agentRef === undefined
                ? {}
                : { agentRef: sanitizeUntrustedInline(node.agentRef) }),
            })),
            edgeCount: run.definition.edgeCount,
          },
        }),
    ...(run.outputs === undefined
      ? {}
      : { outputs: sanitizedValue(run.outputs) as Readonly<Record<string, unknown>> }),
    ...(run.reason === undefined ? {} : { reason: sanitizeUntrusted(run.reason) }),
    ...(run.historyNote === undefined
      ? {}
      : { historyNote: sanitizeUntrustedInline(run.historyNote) }),
  };
}

export interface RestoredSessionActivity {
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
    return loadSessionActivity(db, sessionId);
  } catch {
    return {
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

/** One stored row, parsed and identity-checked; a damaged row throws to the caller's counter. */
function parseActivityRow(row: SessionActivityRecord): {
  readonly worker?: DelegationSnapshot;
  readonly result?: string | undefined;
  readonly inline?: InlineWorkflowSnapshot;
} {
  const payload: unknown = JSON.parse(row.payloadJson);
  if (row.kind === 'worker') {
    const parsed = WorkerPayloadSchema.parse(payload);
    if (parsed.worker.id !== row.refId) throw new Error('activity identity mismatch');
    return { worker: parsed.worker, result: parsed.result };
  }
  const parsed = InlinePayloadSchema.parse(payload);
  if (parsed.run.id !== row.refId) throw new Error('activity identity mismatch');
  return { inline: normalizedInlineSnapshot(parsed.run) };
}

/** Read the session's bounded activity journal. A damaged row is counted and skipped, never trusted. */
export function loadSessionActivity(db: Db, sessionId: string): RestoredSessionActivity {
  const workers: DelegationSnapshot[] = [];
  const workerResults = new Map<string, string | undefined>();
  const inline: InlineWorkflowSnapshot[] = [];
  let damaged = 0;
  for (const row of listSessionActivity(db, sessionId)) {
    try {
      const parsed = parseActivityRow(row);
      if (parsed.worker !== undefined) {
        workers.push(parsed.worker);
        workerResults.set(parsed.worker.id, parsed.result);
      } else if (parsed.inline !== undefined) {
        inline.push(parsed.inline);
      }
    } catch {
      damaged += 1;
    }
  }
  return {
    workers,
    workerResults,
    inline,
    workerIds: new Set(workers.map((worker) => worker.id)),
    inlineIds: new Set(inline.map((run) => run.id)),
    damaged,
  };
}

/** Record one settled worker. The caller owns the fault policy; this function may throw on a DB fault. */
export function recordWorkerActivity(
  db: Db,
  sessionId: string,
  outcome: {
    readonly worker: DelegationSnapshot;
    readonly result?: string | undefined;
  },
): void {
  const result =
    outcome.result === undefined
      ? undefined
      : sanitizeUntrusted(outcome.result.slice(0, DELEGATION_RESULT_MAX_CHARS));
  recordSessionActivity(db, {
    sessionId,
    kind: 'worker',
    refId: outcome.worker.id,
    status: outcome.worker.status,
    payloadJson: JSON.stringify({
      worker: sanitizedWorker(outcome.worker),
      ...(result === undefined ? {} : { result }),
    }),
    createdAt: outcome.worker.startedAt,
    updatedAt: Date.now(),
  });
}

/** Record one settled inline run, dropping an oversized output with an explicit note. */
export function recordInlineActivity(db: Db, sessionId: string, run: InlineWorkflowSnapshot): void {
  const safe = sanitizedInline(run);
  let stored = safe;
  if (JSON.stringify({ run: safe }).length > MAX_INLINE_PAYLOAD_CHARS) {
    const summary: { -readonly [K in keyof InlineWorkflowSnapshot]: InlineWorkflowSnapshot[K] } = {
      ...safe,
    };
    delete summary.outputs;
    const endedAt = summary.endedAt;
    stored = {
      ...summary,
      ...(endedAt === undefined ? {} : { endedAt }),
      historyNote:
        'The recorded output was too large to keep for history; the node summary, spend and tokens are retained.',
    };
  }
  recordSessionActivity(db, {
    sessionId,
    kind: 'inline_workflow',
    refId: run.id,
    status: run.status,
    payloadJson: JSON.stringify({ run: stored }),
    createdAt: run.startedAt,
    updatedAt: Date.now(),
  });
}
