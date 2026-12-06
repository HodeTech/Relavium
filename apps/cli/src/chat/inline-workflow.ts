import {
  AuthoringError,
  detectAndParse,
  validateGeneratedArtifact,
} from '@relavium/authoring';
import type {
  FsScopeTier,
  InlineWorkflowNodeStatus,
  RunWorkflowResult,
  WorkflowDefinition,
} from '@relavium/core';
import type { AbortSignalLike, RunEvent } from '@relavium/shared';

import { withAuthoringFacts } from '../authoring/preflight.js';
import { buildEngine } from '../engine/build-engine.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import type { ProviderResolver } from '../engine/providers.js';
import { sanitizeUntrusted } from '../render/sanitize.js';

/** A model-authored workflow that runs inside the parent turn: no gate, no secret, no effectful tool. */
export interface InlineWorkflowInput {
  readonly yaml: string;
  readonly inputs?: Readonly<Record<string, unknown>> | undefined;
  readonly providers: ProviderResolver;
  readonly workspaceDir: string;
  readonly fsScopeTier: FsScopeTier;
  readonly homeDir: string;
  readonly nativeProcesses?: NativeProcessController | undefined;
  readonly parentCapMicrocents?: number | undefined;
  readonly parentSpentMicrocents: () => number;
  readonly signal?: AbortSignalLike | undefined;
  /** Called after the generated policy accepted the document, before the engine starts. */
  readonly onStart?: (workflowId: string) => void;
  readonly onNode?: (
    nodeId: string,
    status: 'completed' | 'failed' | 'skipped',
  ) => void;
}

/** A blocking inline run must end; a person can always stop the parent turn to cancel it earlier. */
const DEFAULT_INLINE_TIMEOUT_MS = 15 * 60_000;
const MAX_INLINE_TIMEOUT_MS = 30 * 60_000;
const MAX_INLINE_PARALLEL = 4;
const MAX_REASON_CHARS = 1_000;

function reasonOf(cause: unknown): string {
  const text = cause instanceof AuthoringError || cause instanceof Error ? cause.message : '';
  return sanitizeUntrusted(text).slice(0, MAX_REASON_CHARS) || 'The workflow could not be run.';
}

function refused(reason: string): RunWorkflowResult {
  return { status: 'refused', reason };
}

function budgetFor(
  declared: WorkflowDefinition['workflow']['budget'],
  parentCapMicrocents: number | undefined,
  parentSpentMicrocents: number,
): WorkflowDefinition['workflow']['budget'] {
  const parentRemaining =
    parentCapMicrocents !== undefined && parentCapMicrocents > 0
      ? Math.max(1, parentCapMicrocents - Math.max(0, parentSpentMicrocents))
      : undefined;
  const caps = [declared?.max_cost_microcents, parentRemaining].filter(
    (value): value is number => value !== undefined,
  );
  if (caps.length === 0) return undefined;
  // A pause_for_approval gate would leave the parent turn blocked with nothing able to answer it, and an
  // unpriced model would silently fall through the cap. The inline run fails on the first condition it meets.
  return {
    max_cost_microcents: Math.min(...caps),
    on_exceed: 'fail',
    strict_cost_cap: true,
  };
}

/**
 * Validate and run a generated workflow inside the current turn. The tool host is `chat-read-only` (fs read/list
 * and the pre-approved `git_status`, no write, command, egress or MCP), the generated policy restricts every
 * agent tool and forbids secrets, MCP, output writes and effect policies, and a human gate is refused before the
 * engine starts — so the run can neither pause nor widen the parent's authority. The run's wall clock and any
 * parent cost cap bound it; the model receives the output nodes, a node summary and the spend.
 */
export async function runInlineWorkflow(input: InlineWorkflowInput): Promise<RunWorkflowResult> {
  const isAborted = (): boolean => input.signal?.aborted === true;
  if (isAborted())
    return { status: 'failed', reason: 'The turn was stopped; the workflow did not start.' };
  let parsed: ReturnType<typeof detectAndParse>;
  try {
    parsed = detectAndParse(input.yaml, '<run_workflow>', 'inline.relavium.yaml');
  } catch (cause) {
    return refused(reasonOf(cause));
  }
  if (parsed.kind !== 'workflow')
    return refused('run_workflow needs a workflow document, not an agent definition.');
  try {
    withAuthoringFacts(input.homeDir, (facts) => validateGeneratedArtifact(parsed, facts));
  } catch (cause) {
    return refused(reasonOf(cause));
  }
  const spec = parsed.definition.workflow;
  if (spec.nodes.some((node) => node.type === 'human_gate'))
    return refused(
      'An inline workflow cannot pause at a human gate; run it from a saved project workflow when a person must answer.',
    );
  const timeoutMs = Math.min(spec.timeout_ms ?? DEFAULT_INLINE_TIMEOUT_MS, MAX_INLINE_TIMEOUT_MS);
  const maxParallel = Math.min(spec.max_parallel ?? MAX_INLINE_PARALLEL, MAX_INLINE_PARALLEL);
  const budget = budgetFor(
    spec.budget,
    input.parentCapMicrocents,
    input.parentSpentMicrocents(),
  );
  const workflow: WorkflowDefinition = {
    ...parsed.definition,
    workflow: {
      ...spec,
      timeout_ms: timeoutMs,
      max_parallel: maxParallel,
      ...(budget === undefined ? {} : { budget }),
    },
  };
  input.onStart?.(workflow.workflow.id);
  let engine: Awaited<ReturnType<typeof buildEngine>>;
  try {
    engine = await buildEngine({
      providers: input.providers,
      toolProfile: 'chat-read-only',
      toolEnv: {
        workspaceDir: input.workspaceDir,
        fsScopeTier: input.fsScopeTier,
        operatorHomeDir: input.homeDir,
        ...(input.nativeProcesses === undefined
          ? {}
          : { nativeProcesses: input.nativeProcesses }),
      },
    });
  } catch (cause) {
    return { status: 'failed', reason: reasonOf(cause) };
  }
  const summary = new Map<string, InlineWorkflowNodeStatus['status']>();
  const summaryOf = (): readonly InlineWorkflowNodeStatus[] =>
    [...summary].map(([nodeId, status]) => ({ nodeId, status }));
  let handle: ReturnType<typeof engine.start>;
  try {
    handle = engine.start({
      workflow,
      ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
    });
  } catch (cause) {
    return refused(reasonOf(cause));
  }
  let completed: Extract<RunEvent, { type: 'run:completed' }> | undefined;
  let failed: Extract<RunEvent, { type: 'run:failed' }> | undefined;
  let cancelled: Extract<RunEvent, { type: 'run:cancelled' }> | undefined;
  let timedOut = false;
  let paused = false;
  let aborted = false;
  const stop = (): void => {
    if (aborted) return;
    aborted = true;
    handle.cancel();
  };
  input.signal?.addEventListener('abort', stop);
  try {
    for await (const event of handle.events) {
      if (isAborted()) stop();
      switch (event.type) {
        case 'node:completed':
          summary.set(event.nodeId, 'completed');
          input.onNode?.(event.nodeId, 'completed');
          break;
        case 'node:failed':
          summary.set(event.nodeId, 'failed');
          input.onNode?.(event.nodeId, 'failed');
          break;
        case 'node:skipped':
          summary.set(event.nodeId, 'skipped');
          input.onNode?.(event.nodeId, 'skipped');
          break;
        case 'run:completed':
          completed = event;
          break;
        case 'run:failed':
          failed = event;
          break;
        case 'run:cancelled':
          cancelled = event;
          break;
        case 'run:timeout':
          timedOut = true;
          break;
        case 'run:paused':
          paused = true;
          handle.cancel();
          break;
        default:
          break;
      }
    }
  } finally {
    input.signal?.removeEventListener('abort', stop);
    await handle.depart().catch(() => undefined);
  }
  if (completed !== undefined)
    return {
      status: 'completed',
      workflowId: workflow.workflow.id,
      outputs: completed.outputs,
      summary: summaryOf(),
      costMicrocents: completed.totalCostMicrocents,
      tokens: completed.totalTokensUsed,
      durationMs: completed.durationMs,
      note: `Inline workflow ${workflow.workflow.id} completed. Its output nodes are above; the run used read-only project tools.`,
    };
  if (aborted || isAborted())
    return {
      status: 'failed',
      reason: 'The turn was stopped; the inline workflow was cancelled.',
      summary: summaryOf(),
      costMicrocents: cancelled?.cumulativeCostMicrocents ?? 0,
    };
  if (paused)
    return {
      status: 'failed',
      reason:
        'The inline workflow paused on a gate or media job, which an inline run cannot answer.',
      summary: summaryOf(),
    };
  if (timedOut)
    return {
      status: 'failed',
      reason: `The inline workflow exceeded its ${String(timeoutMs)} ms time limit.`,
      summary: summaryOf(),
    };
  if (failed !== undefined)
    return {
      status: 'failed',
      reason: sanitizeUntrusted(`${failed.error.code}: ${failed.error.message}`).slice(
        0,
        MAX_REASON_CHARS,
      ),
      partialOutputs: failed.partialOutputs,
      summary: summaryOf(),
      ...(failed.cumulativeCostMicrocents === undefined
        ? {}
        : { costMicrocents: failed.cumulativeCostMicrocents }),
    };
  return {
    status: 'failed',
    reason: 'The inline workflow ended without a terminal event.',
    summary: summaryOf(),
  };
}
