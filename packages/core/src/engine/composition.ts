import {
  RelaviumError,
  utf8ByteLength,
  type Agent,
  type Workflow,
  type WorkflowNode,
} from '@relavium/shared';
import { WorkflowValidationError } from '../errors.js';
import { parseWorkflow } from '../parser.js';
import { parseAgent } from '../agent-parser.js';
import { buildRunPlan } from '../dag.js';
import { ADMISSION_CEILINGS } from '../limits.js';
import { checkProducerBindings } from '../interpolation/bindings.js';
import { collectReferences } from '../interpolation/collect.js';
import { templateReferences, type InterpolationReference } from '../interpolation/references.js';

type Call = Extract<WorkflowNode, { type: 'subworkflow' }>;
export const COMPOSITION_LIMITS = { depth: 3, bytes: 8 * 1024 * 1024 } as const;

/** The operator host owns custody and project containment. Identity also
 * accounts for aliases to the same file. Keep the literal in the caller. */
export interface CompositionSource {
  readonly identity: string;
  readonly location: string;
  readonly text: string;
  readonly origin: 'operator-project';
}
export interface CompositionRoute {
  readonly provider: Agent['provider'];
  readonly model: string;
}
export interface CompositionReader {
  readonly producer: 'home' | 'run';
  readonly interactive: true;
  readonly read: (
    source: CompositionSource,
    target: Call['workflow_id'] | { readonly agent: string },
    remainingBytes: number,
  ) => Promise<CompositionSource>;
  /** The admission identity of a currently approved text-only route with no tools or implicit context. */
  readonly route: (
    source: CompositionSource,
    nodeId: string,
    route: CompositionRoute,
  ) => string | undefined;
}
const admitted = new WeakMap<CompositionPlan, number>();
export interface CompositionBinding {
  readonly plan: CompositionPlan;
  readonly runId: string;
  readonly parentRunId?: string;
  readonly parentLane?: import('./composition-lane.js').CompositionLane;
  readonly owns?: (fence: import('@relavium/shared').RunFence) => boolean;
  readonly descendantUsage?: () => { readonly realized: number; readonly conservative: number };
  /** Checks the exact durable assignment, approval, and current owner. */
  readonly current: () => boolean;
}
export function isBoundComposition(
  binding: CompositionBinding | undefined,
  runId: string | undefined,
  workflow: Workflow,
) {
  if (!binding || !runId || binding.runId !== runId || binding.plan.definition !== workflow)
    return false;
  const depth = admitted.get(binding.plan);
  if (
    depth === undefined ||
    (depth === 0) !== (binding.parentRunId === undefined) ||
    binding.parentRunId !== binding.parentLane?.runId ||
    binding.parentRunId === runId
  )
    return false;
  try {
    return binding.current() === true;
  } catch {
    return false;
  }
}

export interface CompositionPlan {
  readonly source: CompositionSource;
  readonly definition: Workflow;
  readonly agents: readonly { readonly source: CompositionSource; readonly definition: Agent }[];
  readonly routes: readonly {
    readonly nodeId: string;
    readonly route: CompositionRoute;
    readonly approval: string;
  }[];
  readonly calls: readonly { readonly nodeId: string; readonly child: CompositionPlan }[];
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}
const refusals = {
  local: 'Use local values without secrets or file reads.',
  tools: 'Use tool-free text agents without external context.',
  author: 'Only operator-authored project sources can compose.',
  trigger: 'Use a manual trigger.',
  context: 'Remove tool and project context declarations.',
  data: 'Use ordinary data inputs.',
  text: 'Only tool-free text is supported.',
  outputFile: 'Remove output file destinations.',
  interactive: 'Use an interactive project launch.',
  project: 'Use an operator-authored project file.',
  bytes: 'The expanded sources exceed 8 MiB.',
  changed: 'A source changed during admission.',
  catalog: 'The catalog identity changed.',
  single: 'Use the ordinary launch for a single graph.',
  ceiling: 'Expanded graph exceeds admission ceilings.',
  references: 'Too many agent references.',
  literal: 'Use a literal project agent file.',
  duplicate: 'Duplicate agent identity.',
  unresolved: 'Missing resolved agent.',
  route: 'A text route was not approved.',
  depth: 'At most three nested child levels are allowed.',
  filter: 'Use json, length or default in workflow templates.',
  binding: 'Check the workflow templates and required text settings in each source.',
  cycle: 'A workflow references itself directly or through another child. Remove the cycle.',
  required: 'Map every required child input or give it a default.',
  input: 'A mapped input is missing from the child declaration.',
  output: 'A mapped output is missing. Select a declared child output node.',
  producer: 'The mapped node and its child input need matching declared types.',
  type: 'A parent input and its child input need matching declared types.',
} as const;
export class CompositionRefusal extends RelaviumError {
  constructor(
    readonly reason: keyof typeof refusals,
    options?: ErrorOptions,
  ) {
    super('Workflow composition refused. ' + refusals[reason], options);
  }
}
function requireMapping(condition: unknown, reason: keyof typeof refusals): asserts condition {
  if (!condition) throw new CompositionRefusal(reason);
}

function validateText(refs: readonly InterpolationReference[]) {
  for (const ref of refs) {
    requireMapping(
      ref.kind !== 'secrets' && !ref.filters.some((f) => f.name === 'read_file'),
      'local',
    );
    requireMapping(
      ref.filters.every((f) => ['json', 'length', 'default'].includes(f.name)),
      'filter',
    );
  }
}
function checkAgent(agent: Agent) {
  requireMapping(
    !agent.tools?.length &&
      !agent.mcp_servers?.length &&
      !agent.session_context &&
      (!agent.memory || agent.memory.type === 'none'),
    'tools',
  );
  validateText(templateReferences(agent.system_prompt));
}
function checkProfile({ workflow }: Workflow) {
  requireMapping(
    !Object.keys(workflow.metadata ?? {}).some((k) =>
      /^(?:relavium|managed|generated|provenance)/iu.test(k),
    ),
    'author',
  );
  requireMapping(!workflow.trigger || workflow.trigger.type === 'manual', 'trigger');
  requireMapping(!workflow.tools && !workflow.context?.length, 'context');
  for (const input of workflow.inputs ?? [])
    requireMapping(!['secret', 'file_path'].includes(input.type), 'data');
  for (const node of workflow.nodes) {
    if (node.type === 'agent')
      requireMapping(
        !node.tools?.length &&
          !node.count &&
          !node.duration_seconds &&
          !node.output_modalities?.some((m) => m !== 'text'),
        'text',
      );
    if (node.type === 'output') requireMapping(!node.save_to, 'outputFile');
  }
  for (const agent of workflow.agents ?? []) if ('id' in agent) checkAgent(agent);
}
function checkMappings(call: Call, definition: Workflow, child: Workflow) {
  const inputs = new Map((child.workflow.inputs ?? []).map((i) => [i.name, i]));
  const supplied = new Set(call.input_mapping.map((i) => i.input));
  for (const input of inputs.values()) {
    requireMapping(
      !input.required || input.default !== undefined || supplied.has(input.name),
      'required',
    );
  }
  const outputs = new Set(child.workflow.nodes.filter((n) => n.type === 'output').map((n) => n.id));
  for (const item of call.output_mapping) requireMapping(outputs.has(item.output), 'output');
  for (const item of call.input_mapping) {
    const input = inputs.get(item.input);
    requireMapping(input, 'input');
    const from = item.from;
    if ('input' in from) {
      const source = definition.workflow.inputs?.find((i) => i.name === from.input);
      requireMapping(source && source.type === input.type, 'type');
    }
  }
}
export function compositionAgents(plan: CompositionPlan): ReadonlyMap<string, Agent> {
  return new Map(plan.agents.map(({ definition }) => [definition.id, definition]));
}

/** Expand each occurrence independently, in authored order. Replaying
 * recovery uses the same reader over retained, reauthorized bytes. */
// Keep exact historical lookup independent of new admission checks.
// A matching tree may resume. A fresh root must clear the whole graph.
const retainedOnly = new WeakMap<CompositionPlan, CompositionRefusal>();
export function freshCompositionIssue(plan: CompositionPlan) {
  return retainedOnly.get(plan);
}

export async function admitComposition(
  root: CompositionSource,
  reader: CompositionReader,
  intent: 'launch' | 'identify' = 'launch',
): Promise<CompositionPlan> {
  requireMapping(
    reader.interactive === true && (reader.producer === 'home' || reader.producer === 'run'),
    'interactive',
  );
  let bytes: number = COMPOSITION_LIMITS.bytes;
  let nodes = 0,
    edges = 0;
  const identities = new Map<string, string>();
  const locations = new Map<string, string>();
  function pin(item: CompositionSource): CompositionSource {
    const { identity, location, text, origin } = item;
    requireMapping(
      origin === 'operator-project' && identity && location && typeof text === 'string',
      'project',
    );
    requireMapping(text.length <= bytes && (bytes -= utf8ByteLength(text)) >= 0, 'bytes');
    requireMapping(
      (!identities.has(identity) || identities.get(identity) === text) &&
        (!locations.has(location) || locations.get(location) === identity),
      'changed',
    );
    locations.set(location, identity);
    identities.set(identity, text);
    return Object.freeze({ identity, location, text, origin });
  }
  async function visit(
    source: CompositionSource,
    parents: readonly string[],
    catalog?: string,
  ): Promise<CompositionPlan> {
    requireMapping(!parents.includes(source.identity), 'cycle');
    const definition = freeze(parseWorkflow(source.text));
    const { workflow } = definition;
    requireMapping(!catalog || workflow.id === catalog, 'catalog');
    if (!parents.length)
      requireMapping(
        workflow.nodes.some((n) => n.type === 'subworkflow'),
        'single',
      );
    checkProfile(definition);
    for (const site of collectReferences(definition)) validateText(site.references);
    nodes += workflow.nodes.length;
    edges += workflow.edges.length;
    requireMapping(
      nodes <= ADMISSION_CEILINGS.nodes && edges <= ADMISSION_CEILINGS.edges,
      'ceiling',
    );
    requireMapping((workflow.agents ?? []).filter((a) => '$ref' in a).length <= 64, 'references');
    const agents: CompositionPlan['agents'][number][] = [];
    const ids = new Set((workflow.agents ?? []).flatMap((a) => ('id' in a ? [a.id] : [])));
    for (const ref of workflow.agents ?? []) {
      if (!('$ref' in ref)) continue;
      requireMapping(
        ref.$ref.endsWith('.agent.yaml') &&
          !/[{}:$?#%*|<>\\]/u.test(ref.$ref) &&
          ref.$ref
            .split('/')
            .every(
              (part) => part.length > 0 && part.trim() === part && !/["\p{Cc}\p{Cf}]/u.test(part),
            ),
        'literal',
      );
      const file = pin(await reader.read(source, { agent: ref.$ref }, bytes));
      const agent = freeze(parseAgent(file.text));
      checkAgent(agent);
      requireMapping(!ids.has(agent.id), 'duplicate');
      ids.add(agent.id);
      agents.push({ source: file, definition: agent });
    }
    const routes: CompositionPlan['routes'][number][] = [];
    const calls: CompositionPlan['calls'][number][] = [];
    const plan = { source, definition, agents, routes, calls };
    const graph = buildRunPlan(definition, { agents: compositionAgents(plan) });
    let outputs: ReturnType<typeof checkProducerBindings> | undefined;
    try {
      outputs = checkProducerBindings(definition, graph);
    } catch (cause) {
      if (!(cause instanceof WorkflowValidationError)) throw cause;
      const issue = new CompositionRefusal('binding', { cause });
      if (intent === 'launch') throw issue;
      retainedOnly.set(plan, issue);
    }
    for (const vertex of graph.vertices.values()) {
      const { config } = vertex;
      if (config.kind !== 'agent') continue;
      const agent = config.resolvedAgent;
      requireMapping(agent, 'unresolved');
      for (const option of [
        { provider: agent.provider, model: config.node.model ?? agent.model },
        ...(agent.fallback_chain ?? []),
      ]) {
        const route = Object.freeze({ provider: option.provider, model: option.model });
        const approval = reader.route(source, vertex.id, route);
        requireMapping(approval, 'route');
        routes.push({ nodeId: vertex.id, route, approval });
      }
    }
    for (const node of workflow.nodes) {
      if (node.type !== 'subworkflow') continue;
      requireMapping(parents.length < COMPOSITION_LIMITS.depth, 'depth');
      requireMapping(nodes < ADMISSION_CEILINGS.nodes, 'ceiling');
      const target = node.workflow_id;
      const file = pin(await reader.read(source, target, bytes));
      const child = await visit(
        file,
        [...parents, source.identity],
        'catalog' in target ? target.catalog : undefined,
      );
      checkMappings(node, definition, child.definition);
      for (const item of node.input_mapping) {
        const from = item.from;
        if (!('node' in from)) continue;
        const target = child.definition.workflow.inputs?.find((input) => input.name === item.input);
        // A failed binding check already restricted this plan to retained work.
        if (!outputs) continue;
        const source = outputs.get(from.node);
        const kind = target?.type === 'code_diff' ? 'string' : target?.type;
        if (
          (source?.alternatives ?? [source?.kind]).some(
            (type) => type === 'dynamic' || type === kind,
          )
        )
          continue;
        const mismatch = new CompositionRefusal('producer');
        if (intent === 'launch') throw mismatch;
        if (!retainedOnly.has(plan)) retainedOnly.set(plan, mismatch);
      }
      const issue = freshCompositionIssue(child);
      if (issue && !retainedOnly.has(plan)) retainedOnly.set(plan, issue);
      calls.push({ nodeId: node.id, child });
    }
    admitted.set(plan, parents.length);
    return freeze(plan);
  }
  return visit(pin(root), []);
}
