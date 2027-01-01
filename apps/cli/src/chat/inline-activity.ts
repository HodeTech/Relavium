import type { RunWorkflowResult } from '@relavium/core';
import { InlineWorkflowNodeSchema, type InlineWorkflowNodeReceipt } from '@relavium/shared';
import { z } from 'zod';

type LiveNodeStatus = 'completed' | 'failed' | 'skipped';

/** What the generated document contained, bounded and operator-facing. */
export interface InlineWorkflowDefinition {
  readonly agents: readonly {
    readonly id: string;
    readonly provider: string;
    readonly model: string;
    readonly tools: readonly string[];
  }[];
  readonly nodes: readonly {
    readonly id: string;
    readonly type: string;
    readonly agentRef?: string | undefined;
  }[];
  readonly edgeCount: number;
}

/**
 * One model-authored workflow that ran inside a turn. It is a foreground run (it blocks the parent turn while it
 * works), so it is shown separately from delegated background workers; the store is process-local and bounded.
 */
export interface InlineWorkflowSnapshot {
  /** Live control is never included in a settled journal projection. */
  readonly project?: import('./adaptive-project.js').AdaptiveProject;
  /** Display snapshot only. A pause holds new work while the run remains live. */
  readonly projectPaused?: true;
  readonly id: string;
  readonly workflowId: string;
  readonly status: 'running' | 'completed' | 'failed' | 'cancelled';
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly elapsedMs: number;
  readonly costMicrocents: number;
  readonly costComplete?: boolean;
  readonly usageComplete?: boolean;
  readonly tokens: { readonly input: number; readonly output: number };
  readonly summary: readonly InlineWorkflowNodeReceipt[];
  readonly definition?: InlineWorkflowDefinition;
  readonly outputs?: Readonly<Record<string, unknown>>;
  readonly reason?: string;
  /** Set on a restored row when its live detail (usually a large output) was not retained. */
  readonly historyNote?: string;
}

// Totals across individually bounded calls can exceed the safe integer range.
const aggregate = z.number().nonnegative().refine(Number.isInteger);

/** The durable summary shape a resumed `/activity` reads back; a damaged row is skipped, never trusted. */
export const InlineWorkflowSnapshotSchema = z
  .object({
    id: z.string().min(1),
    workflowId: z.string().min(1),
    status: z.enum(['running', 'completed', 'failed', 'cancelled']),
    startedAt: z.number().int().nonnegative(),
    endedAt: z.number().int().nonnegative().optional(),
    elapsedMs: z.number().int().nonnegative(),
    costMicrocents: aggregate,
    costComplete: z.boolean().optional(),
    usageComplete: z.boolean().optional(),
    tokens: z
      .object({
        input: aggregate,
        output: aggregate,
      })
      .strict(),
    summary: z.array(InlineWorkflowNodeSchema),
    definition: z
      .object({
        agents: z.array(
          z
            .object({
              id: z.string().min(1),
              provider: z.string().min(1),
              model: z.string().min(1),
              tools: z.array(z.string()),
            })
            .strict(),
        ),
        nodes: z.array(
          z
            .object({
              id: z.string().min(1),
              type: z.string().min(1),
              agentRef: z.string().min(1).optional(),
            })
            .strict(),
        ),
        edgeCount: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    outputs: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().optional(),
    historyNote: z.string().optional(),
  })
  .strict();

/** The read-only half the activity popup gets; `stop` is a cooperative cancel of the run. */
export interface InlineWorkflowActivityView {
  /** Human-readable account labels stay out of the durable journal. */
  readonly projectUsage?: (
    id: string,
  ) => readonly import('./adaptive-project.js').ProjectUsage[] | undefined;
  readonly actions?: (id: string) => import('./adaptive-memory.js').ProjectActions | undefined;
  /** Display changes only. The journal's observe callback still receives settlements alone. */
  readonly subscribe?: (listener: () => void) => () => void;
  readonly omitted?: () => number;
  readonly liveCount?: () => number;
  /** Observe an existing live run settling. No historical replay. */
  readonly observe?: (listener: (run: InlineWorkflowSnapshot) => void) => () => void;
  readonly list: () => readonly InlineWorkflowSnapshot[];
  readonly detail: (id: string) => InlineWorkflowSnapshot | undefined;
  readonly stop: (id: string) => boolean;
}

export interface InlineWorkflowActivity extends InlineWorkflowActivityView {
  readonly bindProjects?: (projects: import('./adaptive-memory.js').ProjectMemory) => void;
  readonly project?: (
    id: string,
    project: import('./adaptive-project.js').AdaptiveProject,
    settled: boolean,
  ) => void;
  readonly start: (input: {
    readonly id: string;
    readonly workflowId: string;
    readonly startedAt: number;
    readonly stop: () => void;
    readonly definition?: InlineWorkflowDefinition | undefined;
  }) => void;
  readonly node: (id: string, nodeId: string, status: LiveNodeStatus) => void;
  readonly finish: (id: string, result: RunWorkflowResult) => void;
  /** Observe each settled run for the session's bounded history; returns an unsubscribe. */
  readonly observe: (listener: (run: InlineWorkflowSnapshot) => void) => () => void;
}

interface RunRecord {
  projectUsage?: readonly import('./adaptive-project.js').ProjectUsage[];
  project?: import('./adaptive-project.js').AdaptiveProject;
  projectPaused?: boolean;
  id: string;
  workflowId: string;
  status: InlineWorkflowSnapshot['status'];
  startedAt: number;
  endedAt?: number;
  costMicrocents: number;
  costComplete?: boolean;
  usageComplete?: boolean;
  tokens: { input: number; output: number };
  readonly progress: Map<string, LiveNodeStatus>;
  summary?: readonly InlineWorkflowNodeReceipt[];
  outputs?: Readonly<Record<string, unknown>>;
  definition?: InlineWorkflowDefinition;
  reason?: string;
  stop: () => void;
}

const MAX_RUNS = 8;

/**
 * The inline workflows of one chat, as `/activity` reads them. A run is registered after its YAML passed the
 * generated policy. Engine admission bounds live runs. Retain up to {@link MAX_RUNS} recent records,
 * plus any live overflow and separately bounded project records.
 */
export function createInlineWorkflowActivity(input: {
  readonly now: () => number;
}): InlineWorkflowActivity {
  let projects: import('./adaptive-memory.js').ProjectMemory | undefined;
  const runs: RunRecord[] = [];
  // A project still held by the chat owner has controls independent
  // of the eight recent inline summaries. Never promote journal rows.
  const retained = new Map<string, RunRecord>();
  const prune = () => {
    for (const id of retained.keys()) if (!projects?.hasRecord(id)) retained.delete(id);
    return retained;
  };
  let omitted = 0;
  const displays = new Set<() => void>();
  const changed = (): void => {
    for (const display of displays) {
      try {
        display();
      } catch {
        // A detached display cannot interrupt a foreground workflow or its settlement.
      }
    }
  };
  const listeners = new Set<(run: InlineWorkflowSnapshot) => void>();
  const find = (id: string): RunRecord | undefined =>
    runs.find((run) => run.id === id) ?? prune().get(id);
  const snapshot = (run: RunRecord): InlineWorkflowSnapshot => {
    const endedAt = run.endedAt;
    return {
      ...(run.project ? { project: run.project } : {}),
      ...(run.project && run.projectPaused ? { projectPaused: true } : {}),
      id: run.id,
      workflowId: run.workflowId,
      status: run.status,
      startedAt: run.startedAt,
      ...(endedAt === undefined ? {} : { endedAt }),
      elapsedMs: Math.max(0, (endedAt ?? input.now()) - run.startedAt),
      costMicrocents: run.costMicrocents,
      ...(run.costComplete === undefined ? {} : { costComplete: run.costComplete }),
      ...(run.usageComplete === undefined ? {} : { usageComplete: run.usageComplete }),
      tokens: { ...run.tokens },
      summary: run.summary ?? [...run.progress].map(([nodeId, status]) => ({ nodeId, status })),
      ...(run.definition === undefined ? {} : { definition: run.definition }),
      ...(run.outputs === undefined ? {} : { outputs: run.outputs }),
      ...(run.reason === undefined ? {} : { reason: run.reason }),
    };
  };
  // Admission has already happened when Activity receives a start.
  // Keep the operator's stop handle until each active run settles.
  const trimSettled = () => {
    if (runs.length <= MAX_RUNS) return;
    const index = runs.findIndex((run) => run.status !== 'running');
    if (index < 0) return;
    const [prior] = runs.splice(index, 1);
    if (prior && projects?.hasRecord(prior.id)) prune().set(prior.id, prior);
    omitted++;
  };
  const settled = (run: RunRecord): void => {
    const snapshotRun = snapshot(run);
    trimSettled();
    for (const listener of listeners) {
      try {
        listener(snapshotRun);
      } catch {
        // A history recorder cannot change the run's own result.
      }
    }
    changed();
  };
  return {
    subscribe: (listener) => {
      displays.add(listener);
      return () => {
        displays.delete(listener);
      };
    },
    bindProjects: (memory) => {
      if (memory !== projects) retained.clear();
      projects = memory;
    },
    projectUsage: (id) => find(id)?.projectUsage,
    actions: (id) => (find(id) ? projects?.actions(id) : undefined),
    omitted: () => omitted - prune().size,
    liveCount: () => runs.length + prune().size,
    start: (started) => {
      runs.push({
        id: started.id,
        workflowId: started.workflowId,
        status: 'running',
        startedAt: started.startedAt,
        costMicrocents: 0,
        tokens: { input: 0, output: 0 },
        progress: new Map(),
        ...(started.definition === undefined ? {} : { definition: started.definition }),
        stop: started.stop,
      });
      trimSettled();
      changed();
    },
    project: (id, project, terminal) => {
      const run = find(id);
      if (run?.status !== 'running') return;
      const { observation, usage } = project.view;
      run.project = project;
      run.projectPaused = observation.status === 'paused';
      run.costMicrocents = usage.reduce((total, attempt) => total + (attempt.cost ?? 0), 0);
      run.costComplete =
        usage.length > 0 &&
        usage.every((attempt) => attempt.cost !== undefined && attempt.costComplete === true);
      run.usageComplete =
        usage.length > 0 &&
        usage.every((attempt) => attempt.tokens !== undefined && attempt.usageComplete === true);
      run.tokens = usage.reduce(
        (total, attempt) => ({
          input: total.input + (attempt.tokens?.input ?? 0),
          output: total.output + (attempt.tokens?.output ?? 0),
        }),
        { input: 0, output: 0 },
      );
      run.summary = observation.jobs.map((job, i) => {
        const status = () => {
          if (job.state === 'usable') return 'completed';
          if (job.state === 'skipped' || job.state === 'cancelled' || job.state === 'failed')
            return job.state;
          return job.attempt ? 'unsettled' : 'not-started';
        };
        return {
          nodeId: job.role + '-' + String(i + 1),
          ...(job.attempt ? { attemptNumber: job.attempt } : {}),
          status: status(),
        };
      });
      if (terminal) {
        delete run.project;
        // Keep names and individual reasons in memory only.
        run.projectUsage = usage;
        run.endedAt = input.now();
        run.workflowId = 'Project review · ' + observation.status;
        if (observation.status === 'complete') run.status = 'completed';
        else run.status = observation.status === 'cancelled' ? 'cancelled' : 'failed';
        run.reason =
          'Revision ' +
          String(observation.revision) +
          ' · ' +
          String(observation.requests) +
          ' requests including planning · ' +
          String(observation.gaps.length) +
          ' gaps · ' +
          String(observation.optionalOmissions?.length ?? 0) +
          ' optional omissions · Task totals exclude the root chat. Open /cost for the full conversation.' +
          project.unavailableHistory
            .map(
              (id) =>
                '\n' +
                id +
                ' · Conversation too long to continue. Review the report or start fresh.',
            )
            .join('') +
          observation.jobs
            .flatMap((job, index) =>
              job.state === 'usable'
                ? []
                : [
                    '\n' +
                      job.role +
                      '-' +
                      String(index + 1) +
                      ' · ' +
                      job.state +
                      (job.reason ? ' · ' + job.reason : ''),
                  ],
            )
            .join('');
        run.stop = () => {};
        settled(run);
      } else changed();
    },
    node: (id, nodeId, status) => {
      const run = find(id);
      if (run?.status !== 'running' || run.progress.get(nodeId) === status) return;
      run.progress.set(nodeId, status);
      changed();
    },
    finish: (id, result) => {
      const run = find(id);
      if (run?.status !== 'running') return;
      run.endedAt = input.now();
      if (result.status === 'completed' || result.status === 'failed') {
        run.costComplete = result.costComplete === true;
        run.usageComplete = result.usageComplete === true;
        // Settlement is authoritative, including nodes with no live callback.
        if (result.summary !== undefined) {
          run.summary = result.summary;
          run.progress.clear();
        }
      }
      if (result.status === 'completed') {
        run.status = 'completed';
        run.costMicrocents = result.costMicrocents;
        run.tokens = { ...result.tokens };
        run.outputs = result.outputs;
        settled(run);
        return;
      }
      if (result.status === 'failed') {
        // The engine's own cancellation is an explicit marker, never a phrase in an untrusted message: a
        // provider error that happens to contain "stop" or "cancel" must not be shown as an operator stop.
        run.status = result.cancelled === true ? 'cancelled' : 'failed';
        run.costMicrocents = result.costMicrocents ?? 0;
        if (result.tokens) run.tokens = { ...result.tokens };
        run.reason = result.reason;
        if (result.partialOutputs !== undefined) run.outputs = result.partialOutputs;
        settled(run);
        return;
      }
      // A refused or queued result is not an inline run; the caller should not register one.
      run.status = 'failed';
      run.reason = result.status === 'refused' ? result.reason : 'The inline run did not start.';
      settled(run);
    },
    observe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    list: () => [...prune().values(), ...runs].map(snapshot),
    detail: (id) => {
      const run = find(id);
      return run === undefined ? undefined : snapshot(run);
    },
    stop: (id) => {
      const run = find(id);
      if (run?.status !== 'running') return false;
      run.stop();
      return true;
    },
  };
}
