/** Offline preview. A resolved input means an input slot, never its
 * value. Do not copy prompts, templates or source bytes into a view. */
import {
  buildRunPlan,
  compositionAgents,
  inspectRunPlan,
  type CompositionPlan,
  type RunPlan,
  type WorkflowDefinition,
} from '@relavium/core';
import { validateAuthoredWorkflow, type AuthoringFacts } from './validation.js';

function preview(definition: WorkflowDefinition, plan: RunPlan, supplied: ReadonlySet<string>) {
  const body = definition.workflow;
  const inputs = (body.inputs ?? []).map((slot) => ({
    name: slot.name,
    type: slot.type,
    source: supplied.has(slot.name)
      ? 'supplied'
      : slot.default !== undefined
        ? 'default'
        : slot.required
          ? 'missing'
          : 'optional',
    sensitive: slot.type === 'secret',
  }));
  const graph = inspectRunPlan(plan);
  const declared = new Set(body.edges.map(({ from, to }) => from + ':' + to));
  const implicit = graph.steps.flatMap(({ id, after }) =>
    after.filter((d) => !declared.has(d + ':' + id)).map((from) => ({ from, to: id })),
  );
  const waits = graph.steps.filter((s) => s.kind === 'human_in_the_loop').map((s) => s.id);
  const calls = graph.steps.filter((s) => s.kind === 'subworkflow').map((s) => s.id);
  return {
    workflow: body.id,
    version: definition.schema_version,
    inputs,
    graph,
    implicit,
    waits,
    calls,
    extra: [...supplied].filter((key) => !inputs.some((slot) => slot.name === key)).length,
    context: body.context?.length ?? 0,
    budget: body.budget,
    policy: body.tools,
    hasModels: graph.steps.some(({ route }) => route !== undefined),
  };
}

/** Resolve approved external references in the declaring host first.
 * Advisory status never grants permission or proves effective availability. */
export function previewWorkflow(
  definition: WorkflowDefinition,
  supplied: ReadonlySet<string> = new Set(),
  facts?: AuthoringFacts,
) {
  const advisories = validateAuthoredWorkflow(definition, facts);
  return { ...preview(definition, buildRunPlan(definition), supplied), advisories };
}

export type EffectiveWorkflow = ReturnType<typeof preview>;

/** Walk an admitted tree in invocation order. Repeated calls to the
 * same child count independently under the existing composition limits. */
export function previewComposition(
  root: CompositionPlan,
  supplied: ReadonlySet<string> = new Set(),
) {
  const workflows: { path: readonly string[]; review: EffectiveWorkflow }[] = [];
  function visit(plan: CompositionPlan, path: readonly string[], names: ReadonlySet<string>) {
    const graph = buildRunPlan(plan.definition, { agents: compositionAgents(plan) });
    const review = preview(plan.definition, graph, names);
    workflows.push({ path, review });
    for (const { nodeId, child } of plan.calls) {
      const call = graph.vertices.get(nodeId)?.config;
      if (call?.kind !== 'subworkflow') continue;
      visit(child, [...path, nodeId], new Set(call.node.input_mapping.map((m) => m.input)));
    }
  }
  visit(root, [], supplied);
  const total = (metric: (r: EffectiveWorkflow) => number) =>
    workflows.reduce((sum, row) => sum + metric(row.review), 0);
  return {
    workflows,
    nodes: total((r) => r.graph.steps.length),
    edges: total((r) => r.graph.edges),
    attempts: total((r) => r.graph.attempts),
    waits: total((r) => r.waits.length),
    models: total((r) => r.graph.steps.filter((s) => s.route).length),
  };
}
