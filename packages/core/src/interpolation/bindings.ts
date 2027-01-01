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
  readonly slots?: readonly Known[];
  readonly merged?: readonly Known[];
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
function fail(field: string, message: string): never {
  throw new WorkflowValidationError([{ field, message }]);
}

function possible(kinds: readonly Shape[], schema?: object): Known {
  const alternatives = [...new Set(kinds)];
  return {
    kind: alternatives.length === 1 ? (alternatives[0] ?? 'dynamic') : 'dynamic',
    alternatives,
    ...(schema ? { schema } : {}),
  };
}

function kindsOf(source: Known): readonly Shape[] {
  return source.alternatives ?? [source.kind];
}

function scalar(value: unknown): Shape {
  return value === null ? 'null' : declaredShape(typeof value);
}

function fromSchema(schema: unknown, nonNull = false): Known {
  if (schema === false) return { kind: 'absent' };
  if (!schema || typeof schema !== 'object') return { kind: 'dynamic' };
  const types: Shape[] =
    'type' in schema
      ? (Array.isArray(schema.type) ? schema.type : [schema.type]).map(declaredShape)
      : ['dynamic'];
  // Literals constrain the declared type. The OpenAPI modifier in the
  // shared compiler wraps the result of that intersection.
  const schemaLiterals = () => {
    if ('const' in schema) return [scalar(schema.const)];
    if ('enum' in schema && Array.isArray(schema.enum)) return schema.enum.map(scalar);
    return undefined;
  };
  const literals = schemaLiterals();
  const kinds =
    literals?.filter((kind) => types.includes('dynamic') || types.includes(kind)) ?? types;
  if ('nullable' in schema && schema.nullable === true) kinds.push('null');
  const allowed = nonNull ? kinds.filter((kind) => kind !== 'null') : kinds;
  return possible(allowed.length ? allowed : kinds, schema);
}

function producerShape(origin: PlanConfig | undefined): Known {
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
  if (schema) return fromSchema(schema, origin.node.require_answer);
  return { kind: origin.resolvedAgent ? 'string' : 'dynamic' };
}

type Step = ReturnType<typeof parsePath>[number];

function guaranteed(source: Known, step: Step): boolean {
  const { kind, schema } = source;
  if ('index' in step) {
    if (kind !== 'array') return false;
    if (source.slots) return step.index < source.slots.length;
    return (
      !!schema &&
      'minItems' in schema &&
      typeof schema.minItems === 'number' &&
      step.index < schema.minItems
    );
  }
  if (kind !== 'object') return false;
  if (source.merged) return source.merged.some((member) => guaranteed(member, step));
  return (
    !!schema &&
    'required' in schema &&
    Array.isArray(schema.required) &&
    schema.required.includes(step.key)
  );
}

function descend(source: Known, step: Step): Known {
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
    if (source.slots) return source.slots[step.index] ?? { kind: 'absent' };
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
  if (source.merged) {
    // Later branches overwrite earlier keys. A required key ends the
    // search. Otherwise allow all possible owners of this field.
    const fields: Known[] = [];
    for (let i = source.merged.length - 1; i >= 0; i--) {
      const member = source.merged[i];
      if (!member) continue;
      const field = descend(member, step);
      if (field.kind !== 'absent') fields.push(field);
      if (guaranteed(member, step)) break;
    }
    if (!fields.length) return { kind: 'absent' };
    return fields.length === 1 && fields[0] ? fields[0] : possible(fields.flatMap(kindsOf));
  }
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

// A topological pass binds each output once. Keep a variable survivor
// order dynamic. Never traverse the graph recursively for each reference.
function producerShapes(plan: RunPlan, input: Known) {
  const conditional = new Set<string>();
  const outputs = new Map<string, Known>();
  let invalidMerge: string | undefined;
  for (const id of plan.order) {
    const vertex = plan.vertices.get(id);
    if (!vertex) continue;
    if (
      vertex.dependencies.some(
        (dep) => conditional.has(dep) || plan.vertices.get(dep)?.config.kind === 'condition',
      )
    )
      conditional.add(id);
    const { config } = vertex;
    let shape = config.kind === 'input' ? input : producerShape(config);
    if (config.kind === 'fan_in') {
      const ids = config.branchNodeIds;
      const branches = ids.map((key): Known => outputs.get(key) ?? { kind: 'dynamic' });
      if (
        config.mergeStrategy === 'object_merge' &&
        branches.some(
          (branch, index) =>
            !conditional.has(ids[index] ?? '') &&
            !kindsOf(branch).some((kind) => kind === 'dynamic' || kind === 'object'),
        )
      )
        invalidMerge ??= id;
      if (ids.every((key) => !conditional.has(key))) {
        switch (config.mergeStrategy) {
          case 'first':
            shape = branches[0] ?? { kind: 'null' };
            break;
          case 'concat':
            shape = { kind: 'array', slots: branches };
            break;
          case 'object_merge': {
            // Keep the final position for repeated contributors. A diamond
            // must not multiply storage or traversal work at each merge.
            const ordered = new Set<Known>();
            for (const branch of branches)
              for (const member of branch.merged ?? [branch]) {
                ordered.delete(member);
                ordered.add(member);
              }
            shape = { kind: 'object', merged: [...ordered] };
            break;
          }
        }
      }
    }
    outputs.set(id, shape);
  }
  return { conditional, outputs, invalidMerge };
}

// Apply the same read declaration rules to live and frozen workflows.
// Do not reinterpret unrelated templates in a previously admitted run.
export function validateReadBindings(definition: Workflow, plan: RunPlan): void {
  const inputs = new Map(definition.workflow.inputs?.map((item) => [item.name, item]));
  for (const vertex of plan.vertices.values()) {
    const { config } = vertex;
    if (config.kind !== 'agent') continue;
    const field = 'node `' + vertex.id + '`.';
    const read = config.node.require_read;
    if (read) {
      const tools = config.node.tools ?? config.resolvedAgent?.tools;
      if (!config.node.require_answer || tools?.length !== 1 || tools[0] !== read.tool)
        fail(
          field + 'require_read',
          'A required read needs a required answer and the matching tool alone.',
        );
      if (read.snapshot_input !== undefined) {
        const input = inputs.get(read.snapshot_input);
        if (input?.type !== 'string' || !input.required)
          fail(field + 'require_read', 'The snapshot must be a required public string input.');
      }
    }
  }
}

/** ADR-0301. Validate only fields evaluated as public templates. Context
 * resolves eagerly at launch. System text is literal, JS is sandbox-owned,
 * and save_to has a separate run.id grammar. Never evaluate a filter here. */
export function validateLaunchBindings(definition: Workflow, plan: RunPlan): void {
  checkProducerBindings(definition, plan);
}

/** Composition checks child input types against the same admitted outputs. */
export function checkProducerBindings(
  definition: Workflow,
  plan: RunPlan,
): ReadonlyMap<string, Known> {
  validateReadBindings(definition, plan);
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
  const required = [...inputs.values()]
    .filter((input) => input.required || input.default !== undefined)
    .map((input) => input.name);
  const inputRecord = fromSchema({
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  });

  const { conditional, outputs, invalidMerge } = producerShapes(plan, inputRecord);
  if (invalidMerge)
    fail(
      'node `' + invalidMerge + '`.merge_strategy',
      'object_merge requires every contributing output to be an object.',
    );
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
    return outputs.get(ref.identifier) ?? { kind: 'absent' };
  }
  function check(field: string, refs: readonly InterpolationReference[]) {
    for (const ref of refs) {
      if (ref.kind === 'unknown' || ref.kind === 'secrets')
        fail(field, 'Invalid template source. Use inputs.name, ctx.key or run.outputs["node-id"].');
      const root = head(ref);
      let source = root;
      const input = ref.kind === 'inputs' ? inputs.get(ref.identifier) : undefined;
      let mayMiss =
        !(ref.kind === 'node' && !conditional.has(ref.identifier)) &&
        !(ref.kind === 'ctx' && root.kind === 'string') &&
        !(input && (input.required || input.default !== undefined));
      try {
        for (const step of parsePath(ref.path)) {
          mayMiss ||= !guaranteed(source, step);
          source = descend(source, step);
        }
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
      let kinds = new Set<Shape>(kindsOf(source));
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
  return outputs;
}
