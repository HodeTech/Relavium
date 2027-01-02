/** Read the executable graph without instantiating a runner. Stage is
 * longest dependency depth with unit service times. Joins and effects
 * still need a run or a separately checked objective. */
import { workflowPrimaryAttempts } from '@relavium/shared';
import { WorkflowGraphError } from './errors.js';
import { SIZE_BOUNDS } from './engine/size-bounds.js';
import { literalOutputReads } from './expression/literal-output-reads.js';
import { templateReferences } from './interpolation/references.js';
import { ADMISSION_CEILINGS, DEFAULT_MAX_PARALLEL } from './limits.js';
import type { PlanConfig, PlanVertex, RunPlan } from './run-plan.js';

function expression(config: PlanConfig) {
  switch (config.kind) {
    case 'transform':
      return config.node.transform;
    case 'condition':
      return config.node.expression;
    case 'fan_in':
      return config.mergeStrategy === 'custom' ? config.mergeFn : undefined;
    default:
      return undefined;
  }
}
function reads(vertex: PlanVertex) {
  const config = vertex.config;
  // Both system fields are literal at the model seam. Validation
  // and dependency ordering still use every planned reference site.
  const refs =
    config.kind === 'agent'
      ? templateReferences(config.node.prompt_template ?? '')
      : vertex.inputSites.flatMap((site) => site.references);
  const inputs = new Set<string>();
  const values = new Set<string>();
  const other = new Set<string>();
  for (const ref of refs) {
    if (ref.kind === 'node') values.add(ref.identifier);
    else if (ref.kind === 'inputs') inputs.add(ref.identifier);
    else other.add(ref.kind);
  }
  const source = expression(config);
  if (source !== undefined) for (const read of literalOutputReads(source)) values.add(read.id);
  if (config.kind === 'subworkflow')
    for (const { from } of config.node.input_mapping) {
      if ('input' in from) inputs.add(from.input);
      else values.add(from.node);
    }
  return {
    inputs: [...inputs],
    producers: [...values],
    scopes: [...other],
    expression: source !== undefined,
  };
}

function route(config: PlanConfig) {
  if (config.kind !== 'agent' || !config.resolvedAgent) return;
  const agent = config.resolvedAgent;
  const fallback = config.fallbackChain ?? [];
  return {
    agent: config.node.agent_ref,
    provider: agent.provider,
    model: config.node.model ?? agent.model,
    inherited: config.node.model === undefined,
    effort: agent.reasoning_effort,
    primaryAttempts: workflowPrimaryAttempts(agent, config.node),
    fallback: fallback.map(({ provider, model, max_attempts: attempts }) => ({
      provider,
      model,
      attempts,
    })),
    tools: config.node.tools ?? agent.tools ?? [],
    discovery: Boolean(agent.mcp_servers?.length),
    narrowed: config.node.tools !== undefined,
    maxTokens: config.node.max_tokens ?? agent.max_tokens,
    maxTokensSource:
      config.node.max_tokens !== undefined
        ? 'node'
        : agent.max_tokens !== undefined
          ? 'agent'
          : 'unspecified',
  };
}

function flow(config: PlanConfig) {
  switch (config.kind) {
    case 'fan_in':
      return {
        kind: config.kind,
        order: config.branchNodeIds,
        strategy: config.mergeStrategy,
      } as const;
    case 'condition':
      return {
        kind: config.kind,
        branches: config.node.branches.map((b) => b.target_node),
        otherwise: config.node.default,
      } as const;
    case 'human_in_the_loop':
      return {
        kind: config.kind,
        gate: config.node.gate_type,
        timeoutMs: config.node.timeout_ms,
        onTimeout: config.node.timeout_action,
      } as const;
    case 'subworkflow':
      return {
        kind: config.kind,
        inputs: config.node.input_mapping,
        outputs: config.node.output_mapping,
      } as const;
    case 'output':
      return {
        kind: config.kind,
        contributors: config.feederNodeIds,
        writes: config.node.save_to !== undefined,
      } as const;
    default:
      return;
  }
}

function inspect(vertex: PlanVertex, plan: RunPlan, stage: number) {
  const { config, id } = vertex;
  const read = reads(vertex);
  const gateAncestors = vertex.ancestors.filter(
    (name) => plan.vertices.get(name)?.config.kind === 'human_in_the_loop',
  );
  const conditional = vertex.ancestors.some(
    (name) => plan.vertices.get(name)?.config.kind === 'condition',
  );
  const alternatives = [
    ...(config.kind === 'fan_in' ? config.branchNodeIds : []),
    ...(config.kind === 'output' ? config.feederNodeIds : []),
    ...read.producers,
  ];
  const missing = read.producers.filter((name) => !plan.vertices.has(name));
  const issues: string[] = [];
  if (missing.length) issues.push('Missing producer reference');
  if (config.kind === 'fan_in') {
    if (config.mergeStrategy === 'first')
      issues.push('Only the first surviving branch in declaration order remains');
    if (config.mergeStrategy === 'object_merge')
      issues.push('Later keys can overwrite earlier values');
  }
  if (conditional && alternatives.length)
    issues.push('Check skipped producers and positions on each path');
  if (read.expression) issues.push('Verify dynamic access, units and results with examples');
  if (config.kind === 'agent' && !config.resolvedAgent) issues.push('Unresolved agent');
  if (
    gateAncestors.length &&
    (config.kind === 'agent' ||
      config.kind === 'subworkflow' ||
      (config.kind === 'output' && config.node.save_to !== undefined))
  )
    issues.push('A rejection can continue the run. Check the guard before this effect');
  const retry =
    ('retry' in config.node ? config.node.retry : undefined) ??
    (config.kind === 'agent' ? config.resolvedAgent?.retry : undefined);
  return {
    id,
    stage,
    kind: config.kind,
    after: vertex.dependencies,
    read,
    flow: flow(config),
    route: route(config),
    attempts: retry?.max ?? 1,
    ...(config.kind === 'agent' && config.node.require_answer && { requiredAnswer: true }),
    ...(config.kind === 'agent' &&
      config.node.require_read && {
        requiredRead: config.node.require_read.tool,
        snapshotInput: config.node.require_read.snapshot_input,
      }),
    validatedOutput:
      ('output_schema' in config.node && config.node.output_schema !== undefined) ||
      (config.kind === 'agent' && config.resolvedAgent?.output_schema !== undefined),
    conditional,
    gateAncestors,
    issues,
  };
}

export function inspectRunPlan(plan: RunPlan) {
  const stages = new Map<string, number>();
  const widths = new Map<number, number>();
  const steps = plan.order.map((id) => {
    const vertex = plan.vertices.get(id);
    if (!vertex)
      throw new WorkflowGraphError([
        { kind: 'unknown_edge_target', field: 'order', message: 'Incomplete run plan' },
      ]);
    const stage = 1 + Math.max(0, ...vertex.dependencies.map((d) => stages.get(d) ?? 0));
    stages.set(id, stage);
    widths.set(stage, (widths.get(stage) ?? 0) + 1);
    return inspect(vertex, plan, stage);
  });
  const outputs = [...plan.vertices.values()].filter((v) => v.config.kind === 'output');
  const first = steps.find((step) => step.issues.length);
  return {
    steps,
    stages: widths.size,
    widestStage: Math.max(0, ...widths.values()),
    concurrency: plan.maxParallel ?? DEFAULT_MAX_PARALLEL,
    edges: steps.reduce((sum, step) => sum + step.after.length, 0),
    attempts: steps.reduce((sum, step) => sum + step.attempts, 0),
    dispatchLimit: ADMISSION_CEILINGS.nodeDispatchesPerRun,
    limits: { ...SIZE_BOUNDS },
    timeoutMs: plan.timeoutMs,
    ...(first && {
      attention: {
        id: first.id,
        outputs: outputs
          .filter((v) => v.id === first.id || v.ancestors.includes(first.id))
          .map((v) => v.id),
      },
    }),
  };
}

/** Lower bounds for retaining a batch and copying it intact to one
 * concat. Inputs are serialized byte counts, before additional state. */
export function reviewConcatSize(bodies: readonly number[], previous = 0) {
  const size = (n: number) => {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Invalid byte count');
    return n;
  };
  const sum = bodies.reduce((a, b) => size(a + size(b)), 0);
  const joined = size(sum + Math.max(0, bodies.length - 1) + 2);
  const before = size(size(previous) + sum);
  const after = size(before + joined);
  return {
    before,
    joined,
    after,
    fitsInputs:
      bodies.every((b) => b <= SIZE_BOUNDS.nodeOutputBytes) &&
      before <= SIZE_BOUNDS.workflowStateBytes,
    fitsJoin: joined <= SIZE_BOUNDS.nodeOutputBytes && after <= SIZE_BOUNDS.workflowStateBytes,
  };
}
