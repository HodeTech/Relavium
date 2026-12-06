/**
 * The bounded, operator-facing history of a chat's delegated workers and inline workflow runs. The live
 * delegation host and inline activity store are process-local; this journal keeps only the same summary the
 * activity sheet already shows, so `chat resume` can still name the work without retaining a child transcript,
 * tool arguments or raw output. It is a display record, never a model-facing context source.
 */
import { listSessionActivity, recordSessionActivity, type Db } from '@relavium/db';
import {
  DELEGATION_RESULT_MAX_CHARS,
  DelegationSnapshotSchema,
  type DelegationSnapshot,
} from '@relavium/shared';
import { z } from 'zod';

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

/** Read the session's bounded activity journal. A damaged row is counted and skipped, never trusted. */
export function loadSessionActivity(db: Db, sessionId: string): RestoredSessionActivity {
  const workers: DelegationSnapshot[] = [];
  const workerResults = new Map<string, string | undefined>();
  const inline: InlineWorkflowSnapshot[] = [];
  let damaged = 0;
  for (const row of listSessionActivity(db, sessionId)) {
    try {
      const payload: unknown = JSON.parse(row.payloadJson);
      if (row.kind === 'worker') {
        const parsed = WorkerPayloadSchema.parse(payload);
        if (parsed.worker.id !== row.refId) throw new Error('activity identity mismatch');
        workers.push(parsed.worker);
        workerResults.set(parsed.worker.id, parsed.result);
      } else {
        const parsed = InlinePayloadSchema.parse(payload);
        if (parsed.run.id !== row.refId) throw new Error('activity identity mismatch');
        const run = parsed.run;
        inline.push({
          id: run.id,
          workflowId: run.workflowId,
          status: run.status,
          startedAt: run.startedAt,
          ...(run.endedAt === undefined ? {} : { endedAt: run.endedAt }),
          elapsedMs: run.elapsedMs,
          costMicrocents: run.costMicrocents,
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
        });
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
    outcome.result === undefined ? undefined : outcome.result.slice(0, DELEGATION_RESULT_MAX_CHARS);
  recordSessionActivity(db, {
    sessionId,
    kind: 'worker',
    refId: outcome.worker.id,
    status: outcome.worker.status,
    payloadJson: JSON.stringify({
      worker: outcome.worker,
      ...(result === undefined ? {} : { result }),
    }),
    createdAt: outcome.worker.startedAt,
    updatedAt: Date.now(),
  });
}

/** Record one settled inline run, dropping an oversized output with an explicit note. */
export function recordInlineActivity(db: Db, sessionId: string, run: InlineWorkflowSnapshot): void {
  let stored = run;
  if (JSON.stringify({ run }).length > MAX_INLINE_PAYLOAD_CHARS) {
    const { outputs, endedAt, ...summary } = run;
    void outputs;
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
