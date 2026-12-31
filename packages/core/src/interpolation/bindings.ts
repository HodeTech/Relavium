import type { Workflow } from '@relavium/shared';
import type { RunPlan } from '../run-plan.js';
import { WorkflowValidationError } from '../errors.js';
import { filterFn } from './filters.js';
import { getByPath } from './path.js';
import { templateReferences, type InterpolationReference } from './references.js';

/** ADR-0301. Validate only fields evaluated as public templates. Context
 * resolves eagerly at launch. System text is literal, JS is sandbox-owned,
 * and save_to has a separate run.id grammar. Never evaluate a filter here. */
export function validateLaunchBindings(definition: Workflow, plan: RunPlan): void {
  const inputs = new Set(definition.workflow.inputs?.map((item) => item.name));
  const context = new Set(definition.workflow.context?.map((item) => item.key));
  function fail(field: string, message: string): never {
    throw new WorkflowValidationError([{ field, message }]);
  }
  function check(field: string, refs: readonly InterpolationReference[]) {
    for (const ref of refs) {
      if (ref.kind === 'unknown' || ref.kind === 'secrets')
        fail(field, 'Invalid template source. Use inputs.name, ctx.key or run.outputs["node-id"].');
      try {
        getByPath(undefined, ref.path);
      } catch {
        fail(field, 'Invalid template path. Check the property or array index.');
      }
      for (const filter of ref.filters) {
        try {
          filterFn(filter, ref);
        } catch {
          fail(field, 'Unknown template filter.');
        }
        if (filter.args.length !== (filter.name === 'default' ? 1 : 0))
          fail(field, 'Invalid template filter arguments. Only default takes one fallback value.');
      }
      if (ref.filters[0]?.name === 'default') continue;
      if (ref.kind === 'node' && !plan.vertices.has(ref.identifier))
        fail(field, 'The referenced output node is missing. Check the node ID.');
      if (ref.kind === 'inputs' && !inputs.has(ref.identifier))
        fail(field, 'The referenced workflow input is not declared.');
      if (ref.kind === 'ctx' && !context.has(ref.identifier))
        fail(field, 'The referenced context key is not declared.');
      if (ref.kind === 'run')
        fail(field, 'The run ID is available only in output file destinations.');
    }
  }
  for (const vertex of plan.vertices.values()) {
    const { config } = vertex;
    if (config.kind === 'agent') {
      const field = 'node `' + vertex.id + '`.';
      if (
        config.node.require_answer &&
        (config.node.output_modalities?.some((m) => m !== 'text') ||
          config.node.count !== undefined ||
          config.node.duration_seconds !== undefined)
      )
        fail(field + 'require_answer', 'Required answers support only text and structured text.');
      check(field + 'prompt_template', templateReferences(config.node.prompt_template ?? ''));
    } else if (config.kind === 'human_in_the_loop') {
      for (const site of vertex.inputSites) check(site.location, site.references);
    }
  }
}
