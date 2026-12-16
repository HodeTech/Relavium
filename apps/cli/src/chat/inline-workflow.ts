import { AuthoringError, detectAndParse, validateGeneratedArtifact } from '@relavium/authoring';
import { InMemoryRunStore } from '@relavium/core';
import type {
  FsScopeTier,
  InlineWorkflowNodeStatus,
  PreEgressHook,
  RunWorkflowResult,
  WorkflowDefinition,
} from '@relavium/core';
import { isUsageCoverageComplete } from '@relavium/shared';
import type { PricingOverlay } from '@relavium/llm';
import type {
  AbortSignalLike,
  RunEvent,
  UsageDisposition,
  UsageInvocation,
} from '@relavium/shared';
import type { InlineWorkflowDefinition } from './inline-activity.js';

import { workflowIssueText } from '../authoring/issue-text.js';
import { withAuthoringFacts } from '../authoring/preflight.js';
import { buildEngine } from '../engine/build-engine.js';
import { createCliHost } from '../engine/host.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import { retainModelPlans } from '../engine/model-plan.js';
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
  readonly parentPreEgress?: PreEgressHook | undefined;
  readonly resolvePrice?: PricingOverlay | undefined;
  readonly maxTokensEstimate?: number | undefined;
  readonly parentStrictPricing?: boolean;
  readonly parentSessionId?: string;
  readonly parentSpentMicrocents: () => number;
  /** Read-only tools this chat actually offers; a generated workflow may not ask for a tool outside it. */
  readonly parentTools?: readonly string[] | undefined;
  /** Host fault sink for a cleanup/teardown failure the tool result cannot attribute to a node. */
  readonly onListenerError?: ((note: string) => void) | undefined;
  readonly signal?: AbortSignalLike | undefined;
  /** Called after the generated policy accepted the document, before the engine starts. */
  readonly onStart?: (workflowId: string, definition: InlineWorkflowDefinition) => void;
  readonly onNode?: (nodeId: string, status: 'completed' | 'failed' | 'skipped') => void;
  /** Each billed egress of the inline run, in order, for the parent session's durable ledger. */
  readonly onCost?: (cost: InlineWorkflowCost) => void | Promise<void>;
  /** One attempt's pending usage receipt, forwarded to the parent session's own receipt. */
  readonly onUsagePending?: (pending: InlineWorkflowUsagePending) => void | Promise<void>;
  /** The attempt's disposition, including incomplete usage with no `cost:updated`. */
  readonly onUsageDisposition?: (
    disposition: InlineWorkflowUsageDisposition,
  ) => void | Promise<void>;
  /**
   * Each conservative commitment of the inline run ([ADR-0074]): money an attempt may have billed but
   * supplied no trustworthy usage for. The parent cap must count it too, or the nested run leaves headroom
   * open on the way out.
   */
  readonly onCommitment?: (commitment: InlineWorkflowCommitment) => void | Promise<void>;
}

/** One conservative commitment of an inline run, for the parent session's durable ledger. */
export interface InlineWorkflowCommitment {
  readonly routeLedgerOwnsCommitment?: true;
  readonly model: string;
  readonly estimateMicrocents: number;
}

/** One invoked attempt's pending usage receipt, before the parent allocates its own. */
export interface InlineWorkflowUsagePending {
  readonly providerManaged?: true;
  readonly invocation: UsageInvocation;
  readonly nodeId: string;
  readonly model: string;
}

/** One invoked attempt's usage disposition, preserving incomplete/refused vs realized. */
export interface InlineWorkflowUsageDisposition {
  readonly invocation: UsageInvocation;
  readonly nodeId: string;
  readonly model: string;
  readonly disposition: UsageDisposition;
  readonly receiptPending?: true | undefined;
}

/** One billed egress of an inline run, before the parent session's ledger folds it. */
export interface InlineWorkflowCost {
  readonly invocation?: UsageInvocation | undefined;
  readonly nodeId: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number | undefined;
  readonly cacheWriteTokens?: number | undefined;
  readonly costMicrocents: number;
  readonly priced: boolean;
}

class InlineUsageRunStore extends InMemoryRunStore {
  readonly #onUsagePending: InlineWorkflowInput['onUsagePending'];

  constructor(onUsagePending: InlineWorkflowInput['onUsagePending']) {
    super();
    this.#onUsagePending = onUsagePending;
  }

  override async persistEvent(
    event: RunEvent,
    context?: Parameters<InMemoryRunStore['persistEvent']>[1],
  ): Promise<void> {
    await super.persistEvent(event, context);
    if (event.type !== 'cost:usage_pending') return;
    if (event.providerManaged === true && this.#onUsagePending === undefined)
      throw new Error('Durable usage for the inline request is unavailable.');
    await this.#onUsagePending?.({
      invocation: event.invocation,
      nodeId: event.nodeId,
      model: event.model,
      ...(event.providerManaged === true ? { providerManaged: true } : {}),
    });
  }
}

/** A blocking inline run must end; a person can always stop the parent turn to cancel it earlier. */
const DEFAULT_INLINE_TIMEOUT_MS = 15 * 60_000;
const MAX_INLINE_TIMEOUT_MS = 30 * 60_000;
const MAX_INLINE_PARALLEL = 4;
const MAX_REASON_CHARS = 1_000;

function reasonOf(cause: unknown): string {
  const text =
    workflowIssueText(cause) ??
    (cause instanceof AuthoringError || cause instanceof Error ? cause.message : '');
  return sanitizeUntrusted(text).slice(0, MAX_REASON_CHARS) || 'The workflow could not be run.';
}

function refused(reason: string): RunWorkflowResult {
  return { status: 'refused', reason };
}

function budgetFor(
  declared: WorkflowDefinition['workflow']['budget'],
  parentCapMicrocents: number | undefined,
  parentSpentMicrocents: number,
  parentStrictPricing: boolean,
): WorkflowDefinition['workflow']['budget'] {
  const parentRemaining =
    parentCapMicrocents !== undefined && parentCapMicrocents > 0
      ? Math.max(1, parentCapMicrocents - Math.max(0, parentSpentMicrocents))
      : undefined;
  const caps = [declared?.max_cost_microcents, parentRemaining].filter(
    (value): value is number => value !== undefined,
  );
  const credits = declared?.credit_caps;
  if (caps.length === 0 && !parentStrictPricing && credits === undefined) return undefined;
  // A pause_for_approval gate would leave the parent turn blocked with nothing able to answer it, and an
  // unpriced model would silently fall through the cap. The inline run fails on the first condition it meets.
  return {
    ...(caps.length === 0 ? {} : { max_cost_microcents: Math.min(...caps) }),
    ...(credits === undefined ? {} : { credit_caps: credits }),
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
function refusedToolOutsideParent(
  parsed: Extract<ReturnType<typeof detectAndParse>, { kind: 'workflow' }>,
  offered: readonly string[],
): string | undefined {
  const allowed = new Set(offered);
  const requested = [
    ...(parsed.definition.workflow.agents ?? []).flatMap((agent) =>
      '$ref' in agent ? [] : (agent.tools ?? []),
    ),
    ...parsed.definition.workflow.nodes.flatMap((node) =>
      node.type === 'agent' ? (node.tools ?? []) : [],
    ),
  ];
  const outside = [...new Set(requested)].find((tool) => !allowed.has(tool));
  return outside === undefined
    ? undefined
    : `The inline workflow asks for '${outside}', which this chat does not offer.`;
}

function inlineDefinition(workflow: WorkflowDefinition): InlineWorkflowDefinition {
  return {
    agents: (workflow.workflow.agents ?? []).flatMap((agent) =>
      '$ref' in agent
        ? []
        : [
            {
              id: agent.id,
              provider: agent.provider,
              model: agent.model,
              tools: agent.tools ?? [],
            },
          ],
    ),
    nodes: workflow.workflow.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      ...(node.type === 'agent' ? { agentRef: node.agent_ref } : {}),
    })),
    edgeCount: workflow.workflow.edges.length,
  };
}

export async function runInlineWorkflow(input: InlineWorkflowInput): Promise<RunWorkflowResult> {
  const isAborted = (): boolean => input.signal?.aborted === true;
  if (isAborted())
    return {
      status: 'failed',
      reason: 'The turn was stopped; the workflow did not start.',
      cancelled: true,
    };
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
  const outsideParent =
    input.parentTools === undefined
      ? undefined
      : refusedToolOutsideParent(parsed, input.parentTools);
  if (outsideParent !== undefined) return refused(outsideParent);
  const spec = parsed.definition.workflow;
  if (spec.nodes.some((node) => node.type === 'human_gate'))
    return refused(
      'An inline workflow cannot pause at a human gate; run it from a saved project workflow when a person must answer.',
    );
  const timeoutMs = Math.min(spec.timeout_ms ?? DEFAULT_INLINE_TIMEOUT_MS, MAX_INLINE_TIMEOUT_MS);
  const maxParallel = Math.min(spec.max_parallel ?? MAX_INLINE_PARALLEL, MAX_INLINE_PARALLEL);
  const parentSpent = input.parentSpentMicrocents();
  if (
    input.parentCapMicrocents !== undefined &&
    input.parentCapMicrocents > 0 &&
    parentSpent >= input.parentCapMicrocents
  )
    return refused(
      'The conversation has reached its budget. Review /cost before running a workflow.',
    );
  const budget = budgetFor(
    spec.budget,
    input.parentCapMicrocents,
    parentSpent,
    input.parentStrictPricing === true,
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
  input.onStart?.(workflow.workflow.id, inlineDefinition(workflow));
  let engine: Awaited<ReturnType<typeof buildEngine>>;
  try {
    engine = await buildEngine({
      providers: retainModelPlans(input.providers),
      ...(input.parentPreEgress === undefined ? {} : { parentPreEgress: input.parentPreEgress }),
      ...(input.resolvePrice === undefined ? {} : { resolvePrice: input.resolvePrice }),
      ...(input.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: input.maxTokensEstimate }),
      host: createCliHost(new InlineUsageRunStore(input.onUsagePending)),
      toolProfile: 'chat-read-only',
      toolEnv: {
        workspaceDir: input.workspaceDir,
        fsScopeTier: input.fsScopeTier,
        operatorHomeDir: input.homeDir,
        ...(input.nativeProcesses === undefined ? {} : { nativeProcesses: input.nativeProcesses }),
      },
    });
  } catch (cause) {
    return { status: 'failed', reason: reasonOf(cause) };
  }
  if (isAborted())
    return {
      status: 'failed',
      reason: 'The turn was stopped; the workflow did not start.',
      cancelled: true,
    };
  const summary = new Map<string, InlineWorkflowNodeStatus['status']>();
  const summaryOf = (): readonly InlineWorkflowNodeStatus[] =>
    [...summary].map(([nodeId, status]) => ({ nodeId, status }));
  let handle: ReturnType<typeof engine.start>;
  try {
    handle = engine.start({
      workflow,
      ...(input.parentSessionId === undefined ? {} : { inlineSessionId: input.parentSessionId }),
      ...(input.parentCapMicrocents === undefined || input.parentCapMicrocents <= 0
        ? {}
        : {
            inlineSessionUsdMaximum: input.parentCapMicrocents,
          }),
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
  let budgetPaused = false;
  let aborted = false;
  let terminalCostMicrocents = 0;
  const knownTokens = { input: 0, output: 0 };
  let costFailure: string | undefined;
  let departureFault: string | undefined;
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
        case 'cost:usage_disposition':
          if (input.onUsageDisposition !== undefined) {
            try {
              await input.onUsageDisposition({
                invocation: event.invocation,
                nodeId: event.nodeId,
                model: event.model,
                disposition: event.disposition,
                ...(event.receiptPending === true ? { receiptPending: true as const } : {}),
              });
            } catch (cause) {
              costFailure = reasonOf(cause);
              stop();
            }
          }
          break;
        case 'cost:updated':
          knownTokens.input += event.inputTokens;
          knownTokens.output += event.outputTokens;
          terminalCostMicrocents = event.cumulativeCostMicrocents;
          if (input.onCost !== undefined) {
            try {
              await input.onCost({
                ...(event.invocation === undefined ? {} : { invocation: event.invocation }),
                nodeId: event.nodeId,
                model: event.model,
                inputTokens: event.inputTokens,
                outputTokens: event.outputTokens,
                ...(event.cacheReadTokens === undefined
                  ? {}
                  : { cacheReadTokens: event.cacheReadTokens }),
                ...(event.cacheWriteTokens === undefined
                  ? {}
                  : { cacheWriteTokens: event.cacheWriteTokens }),
                costMicrocents: event.costMicrocents,
                priced: event.priced !== false,
              });
            } catch (cause) {
              costFailure = reasonOf(cause);
              stop();
            }
          }
          break;
        case 'budget:estimate_committed':
          if (input.onCommitment !== undefined) {
            try {
              await input.onCommitment({
                ...(event.routeLedgerOwnsCommitment === true
                  ? { routeLedgerOwnsCommitment: true as const }
                  : {}),
                model: event.model,
                estimateMicrocents: event.estimateMicrocents,
              });
            } catch (cause) {
              costFailure = reasonOf(cause);
              stop();
            }
          }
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
        case 'budget:paused':
          budgetPaused = true;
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
    try {
      await handle.depart();
    } catch (cause) {
      departureFault = reasonOf(cause);
      try {
        input.onListenerError?.(
          `An inline workflow could not confirm its cleanup: ${departureFault}`,
        );
      } catch {
        // A report failure cannot replace the run's own result.
      }
    }
  }
  // Live cost deltas omit receipt identities. The engine's terminal fold
  // accounts for parallel nodes, late settlements and unpriced calls.
  const terminal = completed ?? failed ?? cancelled;
  const costComplete =
    costFailure === undefined &&
    terminal?.usageCoverage !== undefined &&
    isUsageCoverageComplete(terminal.usageCoverage) &&
    terminal.cumulativeUnpricedCalls === 0;
  const costNote = costComplete
    ? ''
    : ' Total cost is unverified. The amount includes known charges only.';
  const cleanupNote =
    departureFault === undefined ? '' : ` Cleanup could not be confirmed: ${departureFault}`;
  if (costFailure !== undefined)
    return {
      status: 'failed',
      reason: `The inline workflow ${
        completed === undefined
          ? 'was stopped because its cost could not be recorded'
          : 'completed, but its cost could not be recorded'
      }: ${costFailure}`,
      ...(completed?.outputs === undefined ? {} : { partialOutputs: completed.outputs }),
      summary: summaryOf(),
      costComplete,
      tokens: knownTokens,
      costMicrocents: completed?.totalCostMicrocents ?? terminalCostMicrocents,
    };
  if (completed !== undefined)
    return {
      status: 'completed',
      workflowId: workflow.workflow.id,
      outputs: completed.outputs,
      summary: summaryOf(),
      costComplete,
      costMicrocents: completed.totalCostMicrocents,
      tokens: completed.totalTokensUsed,
      durationMs: completed.durationMs,
      note: `Inline workflow ${workflow.workflow.id} completed. Its output nodes are in this result; the run used read-only project tools and is inspectable in /activity → Workflows.${costNote}${cleanupNote}`,
    };
  if (aborted || isAborted())
    return {
      status: 'failed',
      reason: `The turn was stopped; the inline workflow was cancelled.${cleanupNote}`,
      cancelled: true,
      summary: summaryOf(),
      costComplete,
      tokens: knownTokens,
      costMicrocents: cancelled?.cumulativeCostMicrocents ?? terminalCostMicrocents,
    };
  if (paused)
    return {
      status: 'failed',
      reason: budgetPaused
        ? 'The inline workflow would exceed the conversation budget. Review /cost before retrying.'
        : 'The inline workflow paused on a gate or media job, which an inline run cannot answer.',
      costMicrocents: cancelled?.cumulativeCostMicrocents ?? terminalCostMicrocents,
      summary: summaryOf(),
      costComplete,
      tokens: knownTokens,
    };
  if (timedOut)
    return {
      status: 'failed',
      reason: `The inline workflow exceeded its ${String(timeoutMs)} ms time limit.`,
      costMicrocents: terminalCostMicrocents,
      summary: summaryOf(),
      costComplete,
      tokens: knownTokens,
    };
  const failureCost =
    failed?.cumulativeCostMicrocents ??
    (terminalCostMicrocents > 0 ? terminalCostMicrocents : undefined);
  if (failed !== undefined)
    return {
      status: 'failed',
      reason: sanitizeUntrusted(
        `${failed.error.code}: ${failed.error.message}${cleanupNote}`,
      ).slice(0, MAX_REASON_CHARS),
      partialOutputs: failed.partialOutputs,
      summary: summaryOf(),
      costComplete,
      tokens: knownTokens,
      ...(failureCost === undefined ? {} : { costMicrocents: failureCost }),
    };
  return {
    status: 'failed',
    reason: 'The inline workflow ended without a terminal event.',
    summary: summaryOf(),
    costComplete: false,
    tokens: knownTokens,
  };
}
