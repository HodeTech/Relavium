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
  const inputs = new Map(definition.workflow.inputs?.map((item) => [item.name, item.type]));
  type Shape = 'text' | 'scalar' | 'absent' | 'null' | 'dynamic';
  function head(ref: InterpolationReference): Shape {
    if (ref.kind === 'ctx') return context.has(ref.identifier) ? 'text' : 'absent';
    if (ref.kind === 'inputs') {
      const type = inputs.get(ref.identifier);
      if (!type) return 'absent';
      return type === 'number' || type === 'boolean' ? 'scalar' : 'text';
    }
    if (ref.kind !== 'node') return 'absent';
    const origin = plan.vertices.get(ref.identifier)?.config;
    if (!origin || origin.kind === 'condition') return 'absent';
    if (origin.kind === 'fan_out') return 'null';
    if (origin.kind === 'agent') {
      const schema = origin.node.output_schema ?? origin.resolvedAgent?.output_schema;
      if (!schema && !origin.node.output_modalities?.some((m) => m !== 'text')) return 'text';
      if (schema && 'type' in schema) {
        if (schema['type'] === 'string') return 'text';
        if (
          schema['type'] === 'number' ||
          schema['type'] === 'integer' ||
          schema['type'] === 'boolean'
        )
          return 'scalar';
        if (schema['type'] === 'null') return 'null';
      }
    }
    return 'dynamic';
  }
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
      let shape = head(ref);
      const fallback = ref.filters[0]?.name === 'default';
      if (!fallback && shape === 'absent') {
        if (ref.kind === 'node')
          fail(field, 'The referenced output is missing. Use a node that produces a value.');
        if (ref.kind === 'inputs') fail(field, 'The referenced workflow input is not declared.');
        if (ref.kind === 'ctx') fail(field, 'The referenced context key is not declared.');
        fail(field, 'The run ID is available only in output file destinations.');
      }
      if (ref.path && shape !== 'dynamic') {
        if (!fallback)
          fail(field, 'Invalid template path. A scalar or empty source has no nested fields.');
        shape = 'absent';
      }
      for (const filter of ref.filters) {
        try {
          filterFn(filter, ref);
        } catch {
          fail(field, 'Unknown template filter.');
        }
        if (filter.args.length !== (filter.name === 'default' ? 1 : 0))
          fail(field, 'Invalid template filter arguments. Only default takes one fallback value.');
        if (filter.name === 'default') {
          const value = filter.args[0]?.type === 'string' ? 'text' : 'scalar';
          if (shape === 'null' || shape === 'absent') shape = value;
          else if (shape !== value) shape = 'dynamic';
        } else if (filter.name === 'length') {
          if (shape === 'scalar' || shape === 'null')
            fail(field, 'Invalid template filter. Length needs text or a collection.');
          shape = 'scalar';
        } else if (filter.name === 'read_file') {
          if (shape === 'scalar' || shape === 'null')
            fail(field, 'Invalid template filter. A file path must be text.');
          shape = 'text';
        } else if (filter.name === 'json') shape = 'text';
      }
      if (shape === 'null')
        fail(field, 'The referenced output is null. Supply a default or use json.');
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
