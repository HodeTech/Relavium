import type { RunWorkflowResult } from '@relavium/core';

/** One node's terminal state, as the activity view reads it. */
export interface InlineWorkflowNode {
  readonly nodeId: string;
  readonly status: 'completed' | 'failed' | 'skipped';
}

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
  readonly id: string;
  readonly workflowId: string;
  readonly status: 'running' | 'completed' | 'failed' | 'cancelled';
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly elapsedMs: number;
  readonly costMicrocents: number;
  readonly tokens: { readonly input: number; readonly output: number };
  readonly summary: readonly InlineWorkflowNode[];
  readonly definition?: InlineWorkflowDefinition;
  readonly outputs?: Readonly<Record<string, unknown>>;
  readonly reason?: string;
}

/** The read-only half the activity popup gets; `stop` is a cooperative cancel of the run. */
export interface InlineWorkflowActivityView {
  readonly list: () => readonly InlineWorkflowSnapshot[];
  readonly detail: (id: string) => InlineWorkflowSnapshot | undefined;
  readonly stop: (id: string) => boolean;
}

export interface InlineWorkflowActivity extends InlineWorkflowActivityView {
  readonly start: (input: {
    readonly id: string;
    readonly workflowId: string;
    readonly startedAt: number;
    readonly stop: () => void;
    readonly definition?: InlineWorkflowDefinition | undefined;
  }) => void;
  readonly node: (id: string, nodeId: string, status: InlineWorkflowNode['status']) => void;
  readonly finish: (id: string, result: RunWorkflowResult) => void;
}

interface RunRecord {
  id: string;
  workflowId: string;
  status: InlineWorkflowSnapshot['status'];
  startedAt: number;
  endedAt?: number;
  costMicrocents: number;
  tokens: { input: number; output: number };
  summary: Map<string, InlineWorkflowNode['status']>;
  outputs?: Readonly<Record<string, unknown>>;
  definition?: InlineWorkflowDefinition;
  reason?: string;
  readonly stop: () => void;
}

const MAX_RUNS = 8;

/**
 * The inline workflows of one chat, as `/activity` reads them. A run is registered after its YAML passed the
 * generated policy (so a refused definition leaves no row) and unregisters nothing: a finished run stays for the
 * operator until the session ends, bounded to the newest {@link MAX_RUNS}.
 */
export function createInlineWorkflowActivity(input: {
  readonly now: () => number;
}): InlineWorkflowActivity {
  const runs: RunRecord[] = [];
  const find = (id: string): RunRecord | undefined => runs.find((run) => run.id === id);
  const snapshot = (run: RunRecord): InlineWorkflowSnapshot => {
    const endedAt = run.endedAt;
    return {
      id: run.id,
      workflowId: run.workflowId,
      status: run.status,
      startedAt: run.startedAt,
      ...(endedAt === undefined ? {} : { endedAt }),
      elapsedMs: Math.max(0, (endedAt ?? input.now()) - run.startedAt),
      costMicrocents: run.costMicrocents,
      tokens: { ...run.tokens },
      summary: [...run.summary].map(([nodeId, status]) => ({ nodeId, status })),
      ...(run.definition === undefined ? {} : { definition: run.definition }),
      ...(run.outputs === undefined ? {} : { outputs: run.outputs }),
      ...(run.reason === undefined ? {} : { reason: run.reason }),
    };
  };
  return {
    start: (started) => {
      if (runs.length >= MAX_RUNS) {
        // Drop the oldest settled run before a live one; a running row is what the operator may still need to stop.
        const settled = runs.findIndex((run) => run.status !== 'running');
        runs.splice(settled >= 0 ? settled : 0, 1);
      }
      runs.push({
        id: started.id,
        workflowId: started.workflowId,
        status: 'running',
        startedAt: started.startedAt,
        costMicrocents: 0,
        tokens: { input: 0, output: 0 },
        summary: new Map(),
        ...(started.definition === undefined ? {} : { definition: started.definition }),
        stop: started.stop,
      });
    },
    node: (id, nodeId, status) => {
      find(id)?.summary.set(nodeId, status);
    },
    finish: (id, result) => {
      const run = find(id);
      if (run === undefined) return;
      run.endedAt = input.now();
      if (result.status === 'completed') {
        run.status = 'completed';
        run.costMicrocents = result.costMicrocents;
        run.tokens = { ...result.tokens };
        run.outputs = result.outputs;
        run.summary = new Map(result.summary.map((entry) => [entry.nodeId, entry.status]));
        return;
      }
      if (result.status === 'failed') {
        // The engine's own cancellation is an explicit marker, never a phrase in an untrusted message: a
        // provider error that happens to contain "stop" or "cancel" must not be shown as an operator stop.
        run.status = result.cancelled === true ? 'cancelled' : 'failed';
        run.costMicrocents = result.costMicrocents ?? 0;
        run.reason = result.reason;
        if (result.partialOutputs !== undefined) run.outputs = result.partialOutputs;
        if (result.summary !== undefined)
          run.summary = new Map(result.summary.map((entry) => [entry.nodeId, entry.status]));
        return;
      }
      // A refused or queued result is not an inline run; the caller should not register one.
      run.status = 'failed';
      run.reason = result.status === 'refused' ? result.reason : 'The inline run did not start.';
    },
    list: () => runs.map(snapshot),
    detail: (id) => {
      const run = find(id);
      return run === undefined ? undefined : snapshot(run);
    },
    stop: (id) => {
      const run = find(id);
      if (run === undefined || run.status !== 'running') return false;
      run.stop();
      return true;
    },
  };
}
