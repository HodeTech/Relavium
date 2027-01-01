import { incident } from '../diagnostics/source.js';
import { observeStream } from '../diagnostics/stream.js';
import { AuthoringError, detectAndParse, validateGeneratedArtifact } from '@relavium/authoring';
import { InlineReceipts, inlineFailure } from './inline-receipts.js';
import { InlineUsageRunStore } from './inline-usage.js';
import type {
  FsScopeTier,
  PreEgressHook,
  RunWorkflowResult,
  WorkflowDefinition,
} from '@relavium/core';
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
import { buildEngine, type BuildEngineOptions } from '../engine/build-engine.js';
import { createCliHost } from '../engine/host.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import { retainModelPlans } from '../engine/model-plan.js';
import type { ProviderResolver } from '../engine/providers.js';
import { sanitizeUntrusted } from '../render/sanitize.js';
import { usageQualification } from '../render/usage-summary.js';

/** A model-authored workflow that runs inside the parent turn: no gate, no secret, no effectful tool. */
export interface InlineWorkflowInput {
  readonly adaptive?: BuildEngineOptions['adaptive'];
  readonly yaml: string;
  readonly inputs?: Readonly<Record<string, unknown>> | undefined;
  readonly providers: ProviderResolver;
  readonly workspaceDir: string;
  readonly fsScopeTier: FsScopeTier;
  readonly homeDir: string;
  readonly nativeProcesses?: NativeProcessController | undefined;
  readonly parentCapMicrocents?: number | undefined;
  readonly usageStop?: import('@relavium/core').UsageStopPort;
  readonly parentPreEgress?: PreEgressHook | undefined;
  readonly resolvePrice?: PricingOverlay | undefined;
  readonly maxTokensEstimate?: number | undefined;
  readonly parentStrictPricing?: boolean;
  readonly parentSessionId?: string;
  readonly parentSpentMicrocents: () => number;
  /** Read-only tools this chat actually offers. An absent offer grants nothing. */
  readonly parentTools?: readonly string[] | undefined;
  /** Host fault sink for a cleanup/teardown failure the tool result cannot attribute to a node. */
  readonly onListenerError?: ((note: string) => void) | undefined;
  readonly signal?: AbortSignalLike | undefined;
  /** Called on run:started, after the engine has admitted the supplied inputs. */
  readonly onStart?: (
    workflowId: string,
    definition: InlineWorkflowDefinition,
    runId: string,
  ) => void;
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
  return { status: 'refused', failureClass: 'local', reason };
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

// Ordinary graphs can intentionally consume blank output. Keep their
// semantics and flag missing delivery evidence to the chat that will
// interpret the result. Never copy an intermediate answer into a notice.
function checkResponse({ evidence, output }: Extract<RunEvent, { type: 'node:completed' }>) {
  return (
    evidence?.stage !== 'generation' ||
    evidence.send !== 'received' ||
    evidence.stopReason !== 'stop' ||
    evidence.cause !== undefined ||
    !['visible', 'structured', 'empty-collection'].includes(evidence.delivery ?? '') ||
    output == null ||
    (typeof output === 'string' && !output.trim())
  );
}

export async function runInlineWorkflow(input: InlineWorkflowInput): Promise<RunWorkflowResult> {
  const isAborted = (): boolean => input.signal?.aborted === true;
  if (isAborted())
    return {
      status: 'failed',
      reason: 'The turn was stopped; the workflow did not start.',
      failureClass: 'cancelled',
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
  const outsideParent = refusedToolOutsideParent(parsed, input.parentTools ?? []);
  if (outsideParent !== undefined) return refused(outsideParent);
  const spec = parsed.definition.workflow;
  if (spec.nodes.some((node) => node.type === 'human_gate'))
    return refused(
      'An inline workflow cannot pause at a human gate; run it from a saved project workflow when a person must answer.',
    );
  const timeoutMs = Math.min(spec.timeout_ms ?? DEFAULT_INLINE_TIMEOUT_MS, MAX_INLINE_TIMEOUT_MS);
  const maxParallel = Math.min(spec.max_parallel ?? MAX_INLINE_PARALLEL, MAX_INLINE_PARALLEL);
  let parentSpent: number;
  try {
    parentSpent = input.parentSpentMicrocents();
  } catch {
    parentSpent = Number.NaN;
  }
  if (!Number.isSafeInteger(parentSpent) || parentSpent < 0)
    return {
      status: 'refused',
      failureClass: 'accounting',
      reason:
        'The conversation usage ledger could not be read. Review /cost before running a workflow.',
    };
  if (
    input.parentCapMicrocents !== undefined &&
    input.parentCapMicrocents > 0 &&
    parentSpent >= input.parentCapMicrocents
  )
    return {
      status: 'refused',
      failureClass: 'budget',
      reason: 'The conversation has reached its budget. Review /cost before running a workflow.',
    };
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
  const store = new InlineUsageRunStore(input);
  let engine: Awaited<ReturnType<typeof buildEngine>>;
  try {
    engine = await buildEngine({
      ...(input.adaptive ? { adaptive: input.adaptive } : {}),
      providers: retainModelPlans(input.providers),
      ...(input.usageStop ? { usageStop: input.usageStop } : {}),
      ...(input.parentPreEgress === undefined ? {} : { parentPreEgress: input.parentPreEgress }),
      ...(input.resolvePrice === undefined ? {} : { resolvePrice: input.resolvePrice }),
      ...(input.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: input.maxTokensEstimate }),
      host: createCliHost(store),
      toolProfile: 'chat-read-only',
      toolEnv: {
        workspaceDir: input.workspaceDir,
        fsScopeTier: input.fsScopeTier,
        operatorHomeDir: input.homeDir,
        ...(input.nativeProcesses === undefined ? {} : { nativeProcesses: input.nativeProcesses }),
      },
    });
  } catch (cause) {
    return { status: 'failed', failureClass: 'local', reason: reasonOf(cause) };
  }
  if (isAborted())
    return {
      status: 'failed',
      reason: 'The turn was stopped; the workflow did not start.',
      failureClass: 'cancelled',
      cancelled: true,
    };
  const receipts = new InlineReceipts();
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
  const agentIds = new Set(
    spec.nodes.filter((node) => node.type === 'agent').map((node) => node.id),
  );
  let checkDelivery = false;
  let timedOut = false;
  let paused = false;
  let budgetPaused = false;
  let aborted = false;
  let costFailure: string | undefined;
  let departureFault = false;
  const stop = (): void => {
    if (aborted) return;
    aborted = true;
    handle.cancel();
  };
  input.signal?.addEventListener('abort', stop);
  try {
    const observe = observeStream(handle);
    for await (const event of handle.events) {
      if (
        event.runId === handle.runId &&
        (event.type !== 'cost:usage_disposition' || !input.onUsageDisposition)
      )
        observe?.(event);
      if (isAborted()) stop();
      receipts.observe(event);
      switch (event.type) {
        case 'run:started':
          input.onStart?.(workflow.workflow.id, inlineDefinition(workflow), handle.runId);
          break;
        case 'node:completed':
          checkDelivery ||= agentIds.has(event.nodeId) && checkResponse(event);
          input.onNode?.(event.nodeId, 'completed');
          break;
        case 'node:failed':
          input.onNode?.(event.nodeId, 'failed');
          break;
        case 'node:skipped':
          input.onNode?.(event.nodeId, 'skipped');
          break;
        case 'cost:updated':
          try {
            await store.recordUsage(event);
          } catch {
            // The store retains the ledger error for the safe diagnostic below.
            stop();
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
            } catch {
              costFailure = 'The conversation budget commitment could not be saved.';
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
      const departure = await handle.depart();
      if (departure.kind !== 'continue') {
        if (departure.moneyDurability === 'uncertain') {
          incident('receipt_uncertain', { stage: 'settlement' });
          costFailure ??= 'The engine could not verify the final cost record.';
        }
        if (departure.effectNeedsAttention)
          incident('effect_uncertain', { stage: 'settlement', delivery: 'unknown' });
      }
    } catch {
      incident('cleanup_failed', { stage: 'cleanup' });
      departureFault = true;
      try {
        input.onListenerError?.('An inline workflow could not confirm its cleanup.');
      } catch {
        // A report failure cannot replace the run's own result.
      }
    }
  }
  const { failure, coverage, unpriced, ...usage } = store.summary();
  // The model, Activity and listener notices are public sinks. A storage
  // exception may contain database details or absolute paths.
  if (failure) costFailure = 'The conversation usage ledger could not be updated.';
  if (departureFault && input.adaptive)
    costFailure ??= 'The engine could not verify the final cost record.';
  const cause = failed?.error.nodeId;
  const budgetStopped = budgetPaused || failed?.error.code === 'budget_exceeded';
  const stopReason = () => {
    if (timedOut) return 'timeout';
    if (budgetStopped) return 'budget';
    if (cause) return 'run-failure';
    if (costFailure) return 'accounting';
    if (paused) return 'pause';
    if (aborted) return 'operator';
    return failed ? 'run-failure' : undefined;
  };
  const summary = receipts.finish(workflow, stopReason(), cause);
  const failureNote = failed ? inlineFailure(failed, summary) : undefined;
  const accounting = {
    ...usage,
    usageComplete: usage.usageComplete && !departureFault,
    costComplete: usage.costComplete && costFailure === undefined && !departureFault,
  };
  const costNote = accounting.costComplete
    ? ''
    : ' Total cost is unverified. The amount includes known charges only.';
  const usageNote = accounting.usageComplete ? '' : ' Token counts are incomplete.';
  const details = usageQualification(coverage);
  if (unpriced) details.push('price unknown for recorded usage');
  const receiptNote = details.length > 0 ? ` Receipts · ${details.join(' · ')}.` : '';
  const cleanupNote = departureFault ? ' Cleanup could not be confirmed.' : '';
  // A validation failure can cancel another node after dispatch. Its
  // unknown charge survives even when the initiating task fully settled.
  const failureSuffix =
    (accounting.costComplete ? '' : ' Total cost is unverified.') +
    receiptNote +
    (accounting.costComplete || budgetStopped ? '' : ' Review /cost before retrying.') +
    cleanupNote;
  const deliveryNote = checkDelivery
    ? ' Check agent responses before relying on the outputs. At least one answer was empty, incomplete or unconfirmed.'
    : '';
  if (costFailure !== undefined)
    return {
      status: 'failed',
      failureClass: 'accounting',
      reason:
        (failureNote && cause ? failureNote + ' ' : '') +
        `The inline workflow ${
          completed === undefined
            ? 'was stopped because its cost could not be recorded'
            : 'completed, but its cost could not be recorded'
        }: ${costFailure}${receiptNote}${cleanupNote}`,
      ...(completed || failed
        ? { partialOutputs: completed?.outputs ?? failed?.partialOutputs ?? {} }
        : {}),
      summary,
      ...accounting,
    };
  if (completed !== undefined)
    return {
      status: 'completed',
      workflowId: workflow.workflow.id,
      outputs: completed.outputs,
      summary,
      ...accounting,
      durationMs: completed.durationMs,
      note: `Inline workflow ${workflow.workflow.id} completed.${deliveryNote} Inspect its read-only run in /activity → Workflows.${costNote}${usageNote}${receiptNote}${cleanupNote}`,
    };
  if ((aborted || isAborted()) && !failed && !paused && !budgetStopped && !timedOut)
    return {
      status: 'failed',
      reason: `The turn was stopped; the inline workflow was cancelled.${failureSuffix}`,
      failureClass: 'cancelled',
      cancelled: true,
      summary,
      ...accounting,
    };
  if (paused || budgetPaused)
    return {
      status: 'failed',
      failureClass: budgetStopped ? 'budget' : 'policy',
      reason:
        (budgetStopped
          ? 'The inline workflow would exceed the conversation budget. Review /cost before retrying.'
          : 'The inline workflow paused on a gate or media job, which an inline run cannot answer.') +
        failureSuffix,
      summary,
      ...accounting,
    };
  if (timedOut)
    return {
      status: 'failed',
      failureClass: budgetStopped ? 'budget' : 'local',
      reason: `The inline workflow exceeded its ${String(timeoutMs)} ms time limit.${failureSuffix}`,
      ...(failed ? { partialOutputs: failed.partialOutputs } : {}),
      summary,
      ...accounting,
    };
  if (failed !== undefined)
    return {
      status: 'failed',
      failureClass: budgetStopped ? 'budget' : 'local',
      reason: inlineFailure(failed, summary) + failureSuffix,
      partialOutputs: failed.partialOutputs,
      summary,
      ...accounting,
    };
  return {
    status: 'failed',
    failureClass: 'local',
    reason:
      'The inline workflow ended without a terminal event. Total cost is unverified. Review /cost before retrying.' +
      receiptNote +
      cleanupNote,
    summary,
    ...accounting,
    costComplete: false,
  };
}
