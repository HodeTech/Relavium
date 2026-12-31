import type { Workflow } from '@relavium/shared';
import type { RunPlan, PlanConfig } from '../run-plan.js';
import { WorkflowValidationError } from '../errors.js';
import { filterFn } from './filters.js';
import { parsePath } from './path.js';
import { templateReferences, type InterpolationReference } from './references.js';

// Only reject a path when every value consistent with its declaration fails.
// Unknown schemas, open objects, skipped branches and runtime transforms
// still use the ordinary resolver. Never execute a filter during admission.
type Shape = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'null' | 'absent' | 'dynamic';
interface Known {
  readonly kind: Shape;
  readonly schema?: object;
  readonly alternatives?: readonly Shape[];
  readonly aliases?: ReadonlySet<string>;
}

function declaredShape(type: unknown): Shape {
  switch (type) {
    case 'integer':
      return 'number';
    case 'string':
    case 'number':
    case 'boolean':
    case 'array':
    case 'object':
    case 'null':
      return type;
    default:
      return 'dynamic';
  }
}
function fromSchema(schema: unknown): Known {
  if (schema === false) return { kind: 'absent' };
  if (!schema || typeof schema !== 'object' || !('type' in schema)) return { kind: 'dynamic' };
  if (!Array.isArray(schema.type)) return { kind: declaredShape(schema.type), schema };
  const alternatives = [...new Set(schema.type.map(declaredShape))];
  return {
    kind: alternatives.length === 1 ? (alternatives[0] ?? 'dynamic') : 'dynamic',
    alternatives,
    schema,
  };
}

export function producerShape(origin: PlanConfig | undefined): Known {
  if (!origin || origin.kind === 'condition') return { kind: 'absent' };
  if (origin.kind === 'fan_out') return { kind: 'null' };
  if (origin.kind === 'input') return { kind: 'object' };
  if (origin.kind === 'fan_in') {
    if (origin.mergeStrategy === 'concat')
      return fromSchema({ type: 'array', maxItems: origin.branchNodeIds.length });
    if (origin.mergeStrategy === 'object_merge') return { kind: 'object' };
    // The first surviving branch and custom expressions can vary per run.
    return { kind: 'dynamic' };
  }
  if (origin.kind === 'subworkflow')
    return { kind: 'object', aliases: new Set(origin.node.output_mapping.map((item) => item.as)) };
  if (origin.kind === 'transform') return fromSchema(origin.node.output_schema);
  if (origin.kind !== 'agent') return { kind: 'dynamic' };
  if (origin.node.output_modalities?.some((m) => m !== 'text')) return { kind: 'object' };
  const schema = origin.node.output_schema ?? origin.resolvedAgent?.output_schema;
  if (schema) return fromSchema(schema);
  return { kind: origin.resolvedAgent ? 'string' : 'dynamic' };
}
function descend(source: Known, step: ReturnType<typeof parsePath>[number]): Known {
  const { schema, kind, aliases } = source;
  if (kind === 'dynamic') {
    const variants = source.alternatives;
    if (!variants || variants.includes('dynamic')) return source;
    // Numeric indices only traverse arrays. Property names only traverse
    // objects. At most one kind survives each step, even for a union.
    const required = 'index' in step ? 'array' : 'object';
    return variants.includes(required)
      ? descend({ ...source, kind: required }, step)
      : { kind: 'absent' };
  }
  if ('index' in step) {
    // An array cannot contain an element at or above its maximum length.
    if (kind !== 'array' || step.index < 0 || step.index >= 2 ** 32 - 1) return { kind: 'absent' };
    if (
      schema &&
      'maxItems' in schema &&
      typeof schema.maxItems === 'number' &&
      step.index >= schema.maxItems
    )
      return { kind: 'absent' };

    return fromSchema(schema && 'items' in schema ? schema.items : undefined);
  }
  if (kind !== 'object' || (aliases && !aliases.has(step.key))) return { kind: 'absent' };
  if (schema) {
    const fields = 'properties' in schema ? schema.properties : undefined;
    if (fields && typeof fields === 'object' && Object.hasOwn(fields, step.key))
      return fromSchema(Object.getOwnPropertyDescriptor(fields, step.key)?.value);
    if (
      'additionalProperties' in schema &&
      !('patternProperties' in schema) &&
      typeof schema.additionalProperties === 'object'
    )
      return fromSchema(schema.additionalProperties);
    if (
      'additionalProperties' in schema &&
      schema.additionalProperties === false &&
      !('patternProperties' in schema)
    )
      return { kind: 'absent' };
  }
  return { kind: 'dynamic' };
}

/** ADR-0301. Validate only fields evaluated as public templates. Context
 * resolves eagerly at launch. System text is literal, JS is sandbox-owned,
 * and save_to has a separate run.id grammar. Never evaluate a filter here. */
export function validateLaunchBindings(definition: Workflow, plan: RunPlan): void {
  const inputs = new Map(definition.workflow.inputs?.map((item) => [item.name, item]));
  const properties = Object.fromEntries(
    [...inputs].map(([key, input]) => {
      if (input.type === 'secret')
        return [
          key,
          {
            type: 'object',
            additionalProperties: false,
            properties: { secret: { type: 'boolean' }, ref: { type: 'string' } },
          },
        ];
      return [
        key,
        { type: input.type === 'number' || input.type === 'boolean' ? input.type : 'string' },
      ];
    }),
  );
  const inputRecord = fromSchema({ type: 'object', properties, additionalProperties: false });

  // Determine possible branch omissions once, in plan order. Never
  // assume a skipped producer is present when a default is meaningful.
  const conditional = new Set<string>();
  for (const id of plan.order) {
    const vertex = plan.vertices.get(id);
    if (
      vertex?.dependencies.some(
        (dep) => conditional.has(dep) || plan.vertices.get(dep)?.config.kind === 'condition',
      )
    )
      conditional.add(id);
  }
  const context = new Set<string>();
  let inContext = true;
  function head(ref: InterpolationReference): Known {
    if (ref.kind === 'ctx') return { kind: context.has(ref.identifier) ? 'string' : 'absent' };
    if (ref.kind === 'inputs') {
      const type = inputs.get(ref.identifier)?.type;
      if (!type) return { kind: 'absent' };
      return { kind: type === 'number' || type === 'boolean' ? type : 'string' };
    }
    if (ref.kind !== 'node' || inContext) return { kind: 'absent' };
    const config = plan.vertices.get(ref.identifier)?.config;
    return config?.kind === 'input' ? inputRecord : producerShape(config);
  }
  function fail(field: string, message: string): never {
    throw new WorkflowValidationError([{ field, message }]);
  }
  function check(field: string, refs: readonly InterpolationReference[]) {
    for (const ref of refs) {
      if (ref.kind === 'unknown' || ref.kind === 'secrets')
        fail(field, 'Invalid template source. Use inputs.name, ctx.key or run.outputs["node-id"].');
      const root = head(ref);
      let source = root;
      try {
        source = parsePath(ref.path).reduce(descend, source);
      } catch {
        fail(field, 'Invalid template path. Check the property or array index.');
      }
      const shape = source.kind;
      const fallback = ref.filters[0]?.name === 'default';
      if (!fallback && shape === 'absent') {
        if (root.kind !== 'absent')
          fail(
            field,
            'Invalid template path. Check the property or array index against its source.',
          );
        if (ref.kind === 'node')
          fail(field, 'The referenced output is missing. Use a node that produces a value.');
        if (ref.kind === 'inputs') fail(field, 'The referenced workflow input is not declared.');
        if (ref.kind === 'ctx') fail(field, 'The referenced context key is not declared.');
        fail(field, 'The run ID is available only in output file destinations.');
      }
      // A fallback adds a possible value only before a successful
      // filter. Never erase a known non-null type with a later default.
      let kinds = new Set<Shape>(source.alternatives ?? [shape]);
      const input = ref.kind === 'inputs' ? inputs.get(ref.identifier) : undefined;
      let mayMiss =
        !(ref.kind === 'node' && ref.path === '' && !conditional.has(ref.identifier)) &&
        !(ref.kind === 'ctx' && shape === 'string') &&
        !(input && (input.required || input.default !== undefined) && ref.path === '');
      for (const filter of ref.filters) {
        try {
          filterFn(filter, ref);
        } catch {
          fail(field, 'Unknown template filter.');
        }
        if (filter.args.length !== (filter.name === 'default' ? 1 : 0))
          fail(field, 'Invalid template filter arguments. Only default takes one fallback value.');
        if (filter.name === 'default') {
          if (mayMiss || kinds.has('null') || kinds.has('absent'))
            kinds.add(filter.args[0]?.type ?? 'dynamic');
          kinds.delete('null');
          kinds.delete('absent');
        } else if (filter.name === 'length') {
          if (
            !kinds.has('dynamic') &&
            !kinds.has('string') &&
            !kinds.has('array') &&
            !kinds.has('object')
          )
            fail(field, 'Invalid template filter. Length needs text or a collection.');
          kinds = new Set(['number']);
        } else if (filter.name === 'read_file') {
          if (!kinds.has('dynamic') && !kinds.has('string'))
            fail(field, 'Invalid template filter. A file path must be text.');
          kinds = new Set(['string']);
        } else if (filter.name === 'json') kinds = new Set(['string']);
        mayMiss = false;
      }
      if (kinds.size === 1 && kinds.has('null'))
        fail(field, 'The referenced output is null. Supply a default or use json.');
      if ([...kinds].every((kind) => kind === 'object' || kind === 'array' || kind === 'null'))
        fail(field, 'A collection needs json, length or a path to a scalar value.');
    }
  }
  for (const entry of definition.workflow.context ?? []) {
    check('workflow.context.' + entry.key, templateReferences(entry.value));
    context.add(entry.key);
  }
  inContext = false;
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
