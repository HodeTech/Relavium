/**
 * The DAG builder (1.M) — turns a validated `WorkflowDefinition` (the output of `parseWorkflow`,
 * 1.L/1.L2) into an executable {@link RunPlan}: a deterministic topological order over engine vertices,
 * each wired to its dependencies/dependents and carrying its un-evaluated input templates and per-type
 * config. The run loop (1.N) and `AgentRunner` (1.O) consume the plan; the builder evaluates nothing.
 *
 * Pure and **synchronous** — like the parser it reads structure only, touches no filesystem, no
 * environment, and holds no state, so it runs identically in Node, the Tauri WebView, the VS Code
 * host, and Bun (CLAUDE.md rule 5). A `$ref`/registry agent must be resolved by the host (file I/O is
 * a host concern, workflow.ts) and passed in via {@link BuildRunPlanOptions.agents}; the builder only
 * reads the resolved data.
 *
 * What the builder owns (deferred from 1.L/1.L2): node-existence for every edge / branch / `parallel_of`
 * endpoint; `nodeId:handle` validity for `condition` sources; `agent_ref` resolution (when a registry is
 * supplied); the cycle check; and re-taint of resolved `$ref` agent prompts (ADR-0029(c)). A graph fault
 * throws {@link WorkflowGraphError} (field-named, secret-free); a secret hiding behind a resolved ref
 * throws {@link WorkflowSecretLeakError} — both reject before a run, like the parser's errors.
 *
 * Engine mapping (node-types.md): `parallel` → `fan_out`, `merge` → `fan_in`, `human_gate` →
 * `human_in_the_loop`; the rest keep their authored type. The authored `parallel`/`merge` pair realizes
 * the conceptual fan_out/fan_in split-join across two vertices bracketed by edges (workflow-yaml-spec.md
 * §Complete example) — no extra vertex is synthesized.
 */

import {
  byCodeUnit,
  type Agent,
  type EngineNodeType,
  type Workflow,
  type WorkflowNode,
} from '@relavium/shared';

import {
  WorkflowGraphError,
  WorkflowSecretLeakError,
  type GraphIssue,
  type SecretLeak,
} from './errors.js';
import { analyzeResolvedAgentTaint } from './interpolation/analyze.js';
import { nodeReferenceSites } from './interpolation/collect.js';
import { literalOutputReads } from './expression/literal-output-reads.js';
import { compileOutputSchema } from './output-schema.js';
import { templateReferences } from './interpolation/references.js';
import { byId, collectAgentCeilingIssues, collectWorkflowCeilingIssues } from './limits.js';
import type { JoinStrategy, PlanConfig, PlanVertex, RunPlan } from './run-plan.js';

/** Authored node variants, narrowed from the shared union for the per-type wiring helpers. */
type ParallelNode = Extract<WorkflowNode, { type: 'parallel' }>;
type ConditionNode = Extract<WorkflowNode, { type: 'condition' }>;
type AgentNode = Extract<WorkflowNode, { type: 'agent' }>;
type WorkflowSpec = Workflow['workflow'];
type AddEdge = (producer: string, consumer: string) => void;

/** Options for {@link buildRunPlan}. */
export interface BuildRunPlanOptions {
  /** A workspace-relative source label, used ONLY in error messages (never read) — mirrors the parser. */
  readonly source?: string;
  /**
   * Resolved agents by id — the host reads each `$ref`/workspace `.agent.yaml`, validates it with
   * `AgentSchema`, and supplies the result here (the pure builder never touches the filesystem). Inline
   * `agents:` entries are auto-included. When supplied, an `agent_ref` that resolves to nothing is a
   * `dangling_ref`, and every resolved-but-not-inline agent's `system_prompt` is re-run through the
   * secret-taint gate. When omitted, `agent_ref` resolution is deferred (no dangling check).
   */
  readonly agents?: ReadonlyMap<string, Agent>;
  /**
   * The host asserts every referenced agent's tool grant is FINAL — its `mcp_servers` are connected and the
   * workflow has been rewritten so each agent's `tools` includes what they discovered
   * ([ADR-0094](../../../docs/decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md)).
   *
   * This exists because the narrowing check below cannot be correct without it. An agent that declares
   * `mcp_servers` has a grant that is not knowable from the document alone: refusing a node against the
   * un-augmented grant would reject a workflow that is about to be valid. So the check runs for such an
   * agent ONLY when a host says the grant is final — which `relavium run` does, by connecting its servers
   * and augmenting the workflow BEFORE it calls `engine.start()`.
   *
   * An agent that declares no `mcp_servers` is checked either way: its grant is complete in the document,
   * and no ordering can change that. Absent ⇒ not asserted, so an MCP-declaring agent's nodes are skipped
   * and the runtime `resolveGrant` check remains their only line — never silently, see the residual in
   * deferred-tasks.md.
   */
  readonly toolGrantsFinal?: boolean;
  /** Host-only exceptions for disconnected agents whose MCP grants await a new connection. */
  readonly pendingMcpGrantAgentIds?: ReadonlySet<string>;
}

/** Mirrors parser.ts: only a value matching its field's schema charset is echoed into an error. */
const SAFE_ID_LABEL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/; // kebab ids (mirrors kebabIdSchema)
const SAFE_NAME_LABEL = /^[A-Za-z0-9_-]+$/; // condition handles / interpolation names

/**
 * ADR-0086's admission ceilings, gathered before the graph is wired.
 *
 * Extracted from {@link buildRunPlan} to keep that function's complexity under the project threshold, and it
 * reads better here anyway: the ceilings are one concern with one reason to change.
 *
 * **Only the agents this workflow REFERENCES.** `agentsById` also carries the host's whole registry, and
 * iterating it made one over-ceiling agent file anywhere in a workspace reject every unrelated workflow —
 * including workflows with no agent node at all — and made the issue order depend on the host's Map
 * insertion order rather than on the file. Sorted with an explicit comparator so the report is stable and so
 * the ordering is not the default `sort()`'s UTF-16 code-unit rule, which a reader has to look up.
 */
function collectCeilingIssues(
  def: Workflow,
  agentsById: ReadonlyMap<string, Agent>,
  issues: GraphIssue[],
): void {
  collectWorkflowCeilingIssues(def, agentsById, issues);
  const referenced = new Set(
    def.workflow.nodes.flatMap((node) => (node.type === 'agent' ? [node.agent_ref] : [])),
  );
  for (const agentId of [...referenced].sort(byId)) {
    const agent = agentsById.get(agentId);
    if (agent !== undefined) {
      collectAgentCeilingIssues(agent, issues, `agent \`${agentId}\`.`);
    }
  }
}

/**
 * Build the {@link RunPlan} from a validated workflow. Throws {@link WorkflowGraphError} on a graph
 * fault (cycle, missing endpoint, invalid handle, dangling ref) or {@link WorkflowSecretLeakError} when
 * a resolved `$ref` agent's prompt leaks a secret — so a run never starts on an unrunnable plan.
 */
export function buildRunPlan(def: Workflow, opts?: BuildRunPlanOptions): RunPlan {
  const spec = def.workflow;
  const source = opts?.source;
  const sourceOpt = source === undefined ? undefined : { source };

  // 1. Index authored nodes (ids are schema-guaranteed unique) and their authored position.
  const nodesById = new Map<string, WorkflowNode>();
  const authoredIndex = new Map<string, number>();
  spec.nodes.forEach((node, i) => {
    nodesById.set(node.id, node);
    authoredIndex.set(node.id, i);
  });

  // 2. Resolve agents (inline + host registry), then re-taint the prompts a node actually references.
  const { agentsById, inlineAgentIds } = resolveAgents(spec, opts?.agents);
  const leaks = referencedAgentLeaks(def, spec, opts?.agents, inlineAgentIds);
  if (leaks.length > 0) {
    throw new WorkflowSecretLeakError(leaks, sourceOpt);
  }

  // 3. Build the dependency graph (dependents = out-edges, dependencies = in-edges) over node ids, plus
  //    collect field-named issues. Edges with a missing endpoint are skipped from the graph (the missing
  //    endpoint is reported separately), so the cycle check runs over the well-formed subgraph.
  const dependents = new Map<string, Set<string>>();
  const dependencies = new Map<string, Set<string>>();
  for (const id of nodesById.keys()) {
    dependents.set(id, new Set());
    dependencies.set(id, new Set());
  }
  const addEdge = (producer: string, consumer: string): void => {
    const outs = dependents.get(producer);
    const ins = dependencies.get(consumer);
    if (outs === undefined || ins === undefined) {
      return; // an endpoint is not a node — reported as its own issue, never silently graphed
    }
    outs.add(consumer);
    ins.add(producer);
  };

  const issues: GraphIssue[] = [];
  // **Admission ceilings first (ADR-0086 §2).** Counted on the AUTHORED spec and BEFORE the graph is wired,
  // so a file over a ceiling reports the numbers its author wrote rather than numbers that only exist after
  // a compile step they never see. They join the same `issues` batch as every other graph fault, so an
  // author sees all of them at once instead of fixing one per run.
  collectCeilingIssues(def, agentsById, issues);
  const routes = validateAndWireEdges(
    spec,
    nodesById,
    agentsById,
    opts?.agents !== undefined,
    addEdge,
    issues,
    opts,
  );

  // 4. Kahn topological order (authored-order tie-break → reproducible plan; deep-equal-testable).
  const order = kahnOrder(spec.nodes, dependents, dependencies, authoredIndex);
  if (order.length < spec.nodes.length) {
    const cycle = extractCycle(spec.nodes, order, dependencies, authoredIndex);
    issues.push({
      kind: 'cycle',
      field: cycle.length > 0 ? cycle.join(' → ') : 'workflow.nodes',
      message:
        cycle.length > 0
          ? `the workflow has a dependency cycle: ${cycle.join(' → ')}`
          : 'the workflow has a dependency cycle',
    });
  }

  // 4b. The authoring checks that need the finished graph (ADR-0093 §2, ADR-0092 §3). Run here rather than
  // after the throw because they are AUTHORING errors and must ride the same report as every other one —
  // an author fixing a graph should see all of it at once.
  const ancestors = collectClosureIssues(spec, order, dependencies, agentsById, issues);
  collectOutputSchemaIssues(spec, agentsById, issues);

  if (issues.length > 0) {
    throw new WorkflowGraphError(issues, sourceOpt);
  }

  // 5. Assemble the plan — one vertex per node, wired and configured deterministically.
  const vertices = new Map<string, PlanVertex>();
  const byAuthored = (a: string, b: string): number =>
    (authoredIndex.get(a) ?? 0) - (authoredIndex.get(b) ?? 0);
  const mergeBranchOrder = computeMergeBranchOrder(spec, dependencies, authoredIndex);
  const outputFeeders = computeOutputFeeders(spec, dependencies);
  for (const node of spec.nodes) {
    const incoming = [...(dependencies.get(node.id) ?? [])].sort(byAuthored);
    const controls = routes.get(node.id);
    vertices.set(node.id, {
      id: node.id,
      type: engineType(node),
      dependencies: incoming,
      ...(controls && controls.size < incoming.length
        ? { routingDependencies: [...controls].sort(byAuthored) }
        : {}),
      dependents: [...(dependents.get(node.id) ?? [])].sort(byAuthored),
      ancestors: ancestors.get(node.id) ?? [],
      inputSites: nodeReferenceSites(node),
      config: buildConfig(node, agentsById, mergeBranchOrder, outputFeeders),
    });
  }

  return {
    workflowId: spec.id,
    order,
    vertices,
    ...(spec.max_parallel === undefined ? {} : { maxParallel: spec.max_parallel }),
    ...(spec.budget === undefined ? {} : { budget: spec.budget }),
    ...(spec.timeout_ms === undefined ? {} : { timeoutMs: spec.timeout_ms }),
  };
}

/**
 * Validate every endpoint, wire the dependency edges, and collect issues. Edge sources, in order:
 * structural `edges[]`, the materialized fan-out edge per `parallel_of` member, and the data edges a
 * `{{run.outputs["<id>"]}}` reference creates from a producer node into the field that reads it (so a
 * consumer is ordered after its referenced producer even with no explicit edge).
 */
function validateAndWireEdges(
  spec: Workflow['workflow'],
  nodesById: ReadonlyMap<string, WorkflowNode>,
  agentsById: ReadonlyMap<string, Agent>,
  registrySupplied: boolean,
  addEdge: (producer: string, consumer: string) => void,
  issues: GraphIssue[],
  options: BuildRunPlanOptions | undefined,
): ReadonlyMap<string, ReadonlySet<string>> {
  // ADR-0306. Capture structural edges in the same pass as validation.
  // A second template edge for the same pair never erases a real route.
  const routes = new Map<string, Set<string>>();
  const addRoute: AddEdge = (from, to) => {
    addEdge(from, to);
    const sources = routes.get(to);
    if (sources) sources.add(from);
    else routes.set(to, new Set([from]));
  };
  /** One granted-set per resolved agent, for the whole pass — see `collectToolGrantIssues`. */
  const grantedByAgent = new Map<Agent, ReadonlySet<string>>();
  // 3a. Structural edges + handle validation.
  spec.edges.forEach((edge, i) => validateStructuralEdge(edge, i, nodesById, addRoute, issues));

  // 3b. Per-node endpoints (membership/targets/agent_ref) + materialized routing + own data edges.
  for (const node of spec.nodes) {
    if (node.type === 'parallel') {
      wireParallelNode(node, nodesById, addRoute, issues);
    } else if (node.type === 'condition') {
      wireConditionNode(node, nodesById, addRoute, issues);
    } else if (node.type === 'agent') {
      validateAgentNode(node, {
        agentsById,
        registrySupplied,
        nodesById,
        addEdge,
        issues,
        grantsFinal:
          options?.toolGrantsFinal === true &&
          options.pendingMcpGrantAgentIds?.has(node.agent_ref) !== true,
        grantedByAgent,
      });
    }
    wireOwnDataEdges(node, addEdge);
  }
  return routes;
}

/** Resolve agents from the inline `agents:` entries plus the host-supplied registry (inline wins). */
function resolveAgents(
  spec: WorkflowSpec,
  registry: ReadonlyMap<string, Agent> | undefined,
): { agentsById: Map<string, Agent>; inlineAgentIds: Set<string> } {
  const agentsById = new Map<string, Agent>();
  const inlineAgentIds = new Set<string>();
  for (const agent of spec.agents ?? []) {
    if ('id' in agent) {
      inlineAgentIds.add(agent.id);
      agentsById.set(agent.id, agent);
    }
  }
  if (registry !== undefined) {
    for (const [id, agent] of registry) {
      if (!agentsById.has(id)) {
        agentsById.set(id, agent);
      }
    }
  }
  return { agentsById, inlineAgentIds };
}

/**
 * Re-taint the resolved `$ref`/registry agent prompts a node actually *references* via `agent_ref`
 * (inline agents are already parser-checked; an unreferenced registry agent never reaches a model, so
 * re-tainting it would wrongly reject a runnable workflow — scope it to referenced agents, parity with
 * the `dangling_ref` check). Iterate in authored node order, deduping by ref, so the reported leak order
 * is deterministic and consistent with the parser's authored-order gate — independent of the host
 * registry's Map insertion order. The echoed `ref` is `kebabIdSchema`-valid.
 */
function referencedAgentLeaks(
  def: Workflow,
  spec: WorkflowSpec,
  registry: ReadonlyMap<string, Agent> | undefined,
  inlineAgentIds: ReadonlySet<string>,
): readonly SecretLeak[] {
  if (registry === undefined) {
    return [];
  }
  const texts: { location: string; text: string }[] = [];
  const seenRefs = new Set<string>();
  for (const node of spec.nodes) {
    if (
      node.type !== 'agent' ||
      seenRefs.has(node.agent_ref) ||
      inlineAgentIds.has(node.agent_ref)
    ) {
      continue;
    }
    seenRefs.add(node.agent_ref);
    const agent = registry.get(node.agent_ref);
    if (agent === undefined) {
      continue; // a dangling ref — reported by the graph pass, not here
    }
    const label = SAFE_ID_LABEL.test(node.agent_ref) ? `\`${node.agent_ref}\`` : '<agent>';
    texts.push({ location: `agent ${label}.system_prompt`, text: agent.system_prompt });
  }
  return analyzeResolvedAgentTaint(def, texts);
}

/**
 * Validate one structural edge and wire its dependency. A `nodeId:handle` edge only routes a `condition`
 * branch; its dependency is materialized from `branches[].target_node` ({@link wireConditionNode}), so a
 * handled edge adds NO second (possibly contradictory) structural edge here — it is only validated
 * (handle exists, and its `to` agrees with the branch's target). A plain edge wires `from → to`.
 */
function validateStructuralEdge(
  edge: WorkflowSpec['edges'][number],
  index: number,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  addEdge: AddEdge,
  issues: GraphIssue[],
): void {
  const colon = edge.from.indexOf(':');
  const fromBase = colon === -1 ? edge.from : edge.from.slice(0, colon);
  const handle = colon === -1 ? undefined : edge.from.slice(colon + 1);
  const fromNode = nodesById.get(fromBase);
  const locator = `edge \`${fromBase}\`→\`${edge.to}\``;

  if (fromNode === undefined) {
    issues.push({
      kind: 'unknown_edge_target',
      field: locator,
      message: `edge source \`${fromBase}\` is not a node`,
    });
  }
  if (!nodesById.has(edge.to)) {
    issues.push({
      kind: 'unknown_edge_target',
      field: locator,
      message: `edge target \`${edge.to}\` is not a node`,
    });
  }
  if (handle !== undefined) {
    if (fromNode !== undefined) {
      validateHandle(fromNode, handle, edge.to, locator, index, issues);
    }
    return; // a handled edge's dependency comes from branch materialization, never a second edge here
  }
  // Validate condition routing only when BOTH endpoints are real nodes — a missing `from`/`to` is
  // already reported as `unknown_edge_target` above, so checking here too would double-report one edge.
  if (fromNode?.type === 'condition' && nodesById.has(edge.to)) {
    // A `condition` routes ONLY via `branches[].target_node` (materialized) + the `nodeId:when` handle
    // edge. A plain (handle-less) edge from it is always rejected — either redundant with a dependency
    // already materialized from a branch target, or it wires a dependent the handler's `selected` never
    // names (a node the run loop always skips). (The condition node id is safe to echo.)
    issues.push({
      kind: 'invalid_handle',
      field: locator,
      message: `a plain edge from condition \`${fromBase}\` is not allowed — route via \`branches[].target_node\` or the \`${fromBase}:<when>\` handle form`,
    });
    return;
  }
  addEdge(fromBase, edge.to);
}

/** Wire a `parallel` node's fan-out: each `parallel_of` member depends on the split. */
function wireParallelNode(
  node: ParallelNode,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  addEdge: AddEdge,
  issues: GraphIssue[],
): void {
  node.parallel_of.forEach((member, j) => {
    if (!nodesById.has(member)) {
      issues.push({
        kind: 'unknown_edge_target',
        field: `node \`${node.id}\`.parallel_of[${j}]`,
        message: `\`${member}\` is not a node`,
      });
    }
    addEdge(node.id, member);
  });
}

/**
 * Wire a `condition` node's routing from `branches[].target_node` / `default` — symmetric with
 * `parallel_of`'s self-materialization. Without it, a cycle routed through a branch (with no explicit
 * `nodeId:handle` edge) would escape the cycle check, and the run loop's completion-gating /
 * skip-propagation (§1.N) would see empty dependents. `addEdge` is a no-op when a target is missing
 * (already flagged), so it is safe to call unconditionally after the existence check.
 */
function wireConditionNode(
  node: ConditionNode,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  addEdge: AddEdge,
  issues: GraphIssue[],
): void {
  node.branches.forEach((branch, j) => {
    if (!nodesById.has(branch.target_node)) {
      issues.push({
        kind: 'unknown_edge_target',
        field: `node \`${node.id}\`.branches[${j}].target_node`,
        message: `branch target \`${branch.target_node}\` is not a node`,
      });
    }
    addEdge(node.id, branch.target_node);
  });
  if (node.default !== undefined) {
    if (!nodesById.has(node.default)) {
      issues.push({
        kind: 'unknown_edge_target',
        field: `node \`${node.id}\`.default`,
        message: `default target \`${node.default}\` is not a node`,
      });
    }
    addEdge(node.id, node.default);
  }
}

/**
 * A node's `tools:` may only NARROW its agent's grant (ADR-0029 §b). This is where that is enforced —
 * before a run id exists ([ADR-0094](../../../docs/decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md)).
 *
 * Two ADRs, a third by attribution, and the binding `security-review.md` all said the PARSER enforced this.
 * None of them did: nothing in `parser.ts`, `dag.ts` or `run-plan.ts` read `tools` at all, and the only real
 * check was `resolveGrant` in the node executor — reached after the run had started and after upstream nodes
 * had spent money. The security boundary held; its stated location did not.
 *
 * **The locator is POSITIONAL and the tool value is never echoed.** `node.tools` is validated only as a
 * non-empty string — no charset, no length bound — so an authored tool id can carry a newline, a terminal
 * escape, or secret-shaped text, and a `GraphIssue` is surfaced and logged. This file already keeps that
 * rule for an invalid edge handle (`edge #n`); a widened grant is reported the same way.
 */
/**
 * At most this many widening positions are reported per node; the rest are counted.
 *
 * `node.tools` carries no length ceiling, so one node can name hundreds of thousands of ungranted tools —
 * measured: a 400 KB workflow produced 200,000 issues and ~55 MB of strings, synchronously, inside
 * `buildRunPlan`. Amplifying an unbounded authored array into an unbounded issue array is the shape
 * [ADR-0086](../../../docs/decisions/0086-absolute-admission-ceilings-on-authored-values.md) exists to stop,
 * and the same summarize-and-count answer is already used for held nodes and skipped runs elsewhere.
 */
export const MAX_REPORTED_WIDENINGS = 10;

function collectToolGrantIssues(
  node: AgentNode,
  agent: Agent,
  grantsFinal: boolean,
  issues: GraphIssue[],
  grantedByAgent: Map<Agent, ReadonlySet<string>>,
): void {
  const narrowed = node.tools;
  if (narrowed === undefined || narrowed.length === 0) {
    // Nothing to report: an empty list can contain no widening entry. (At DISPATCH an empty `tools:` narrows
    // the grant to NOTHING — `resolveGrant` returns `nodeTools` — so this early return is about what can be
    // FOUND here, not about what the grant becomes.)
    return;
  }
  // An agent whose grant depends on an MCP server it has not connected is not knowable from the document.
  // Skip rather than guess — refusing here would reject a workflow that is about to be valid.
  if ((agent.mcp_servers ?? []).length > 0 && !grantsFinal) {
    return;
  }
  // MEMOIZED per agent, not per node. Built inline, this rebuilt the granted Set on every agent node:
  // measured at the admission ceilings (499 nodes, a 130k-tool grant, a file well under `MAX_SOURCE_CHARS`)
  // it cost 2165 ms of synchronous CPU inside `engine.start()`, against 1 ms for the same graph with a small
  // grant. The plan is built on the load path of every surface, so that is a stall before a run id exists.
  let granted = grantedByAgent.get(agent);
  if (granted === undefined) {
    granted = new Set(agent.tools ?? []);
    grantedByAgent.set(agent, granted);
  }
  let reported = 0;
  let widened = 0;
  narrowed.forEach((tool, index) => {
    if (granted.has(tool)) return;
    widened += 1;
    if (reported >= MAX_REPORTED_WIDENINGS) return;
    reported += 1;
    issues.push({
      kind: 'tool_grant_widened',
      field: `node \`${node.id}\`.tools[${index}]`,
      message: `this node's \`tools\` names a tool that agent \`${node.agent_ref}\` was not granted — a node may only narrow the grant, never widen it`,
    });
  });
  if (widened > reported) {
    issues.push({
      kind: 'tool_grant_widened',
      field: `node \`${node.id}\`.tools`,
      message: `and ${widened - reported} further entries name tools that agent \`${node.agent_ref}\` was not granted (${reported} of ${widened} shown)`,
    });
  }
}

/** Validate an `agent` node's `agent_ref` and wire data edges from the resolved agent's system prompt. */
/** The agent-resolution context threaded through the node walk — one object, not eight positionals. */
interface AgentValidationContext {
  readonly agentsById: ReadonlyMap<string, Agent>;
  readonly registrySupplied: boolean;
  readonly nodesById: ReadonlyMap<string, WorkflowNode>;
  readonly addEdge: AddEdge;
  readonly issues: GraphIssue[];
  readonly grantsFinal: boolean;
  readonly grantedByAgent: Map<Agent, ReadonlySet<string>>;
}

function validateAgentNode(node: AgentNode, ctx: AgentValidationContext): void {
  const { agentsById, registrySupplied, nodesById, addEdge, issues, grantsFinal, grantedByAgent } =
    ctx;
  if (registrySupplied && !agentsById.has(node.agent_ref)) {
    issues.push({
      kind: 'dangling_ref',
      field: `node \`${node.id}\`.agent_ref`,
      message: `agent_ref \`${node.agent_ref}\` resolves to no agent`,
    });
  }
  // The resolved agent's own system_prompt may reference node outputs — those order this node too.
  const agent = agentsById.get(node.agent_ref);
  if (agent !== undefined) {
    wireDataEdges(agent.system_prompt, node.id, nodesById, addEdge);
    collectToolGrantIssues(node, agent, grantsFinal, issues, grantedByAgent);
  }
}

/**
 * Wire data edges from a node's own template fields (`{{run.outputs["<id>"]}}` → this node depends on
 * it). A reference to a *non-existent* producer adds no edge and — by design — no diagnostic: a TEMPLATE
 * dangling ref is surfaced by the runtime resolver as `unresolved_reference` at dispatch. The builder
 * *likewise* does not validate `run.outputs` reads in the JS-expression fields (`condition`/`transform`/
 * `merge_fn` — sandbox-owned, 1.AB), but the symmetry is builder-non-validation only: those are NOT
 * templates and never produce `unresolved_reference` — a dangling JS-expression read evaluates to
 * `undefined` in-VM (surfacing later as a `non_serializable`/`result_type` violation, or a fatal
 * `runtime` SandboxError if dereferenced). The builder validates the authored *graph* (edges, branches,
 * `parallel_of`, `agent_ref`), not data-reference targets. Pinned by a test.
 */
function wireOwnDataEdges(node: WorkflowNode, addEdge: AddEdge): void {
  for (const site of nodeReferenceSites(node)) {
    for (const ref of site.references) {
      if (ref.kind === 'node') {
        addEdge(ref.identifier, node.id);
      }
    }
  }
}

/**
 * Add a `producer → consumer` edge for each `{{run.outputs["<producer>"]}}` reference in `text`. A
 * reference to a non-existent producer is skipped silently — like a node's own template refs, a dangling
 * node-output reference is surfaced by the runtime resolver (`unresolved_reference`), not the builder.
 */
function wireDataEdges(
  text: string,
  consumer: string,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  addEdge: (producer: string, consumer: string) => void,
): void {
  for (const ref of templateReferences(text)) {
    if (ref.kind === 'node' && nodesById.has(ref.identifier)) {
      addEdge(ref.identifier, consumer);
    }
  }
}

/**
 * A `nodeId:handle` edge is valid only from a `condition` node whose `when` values include the handle
 * (workflow-yaml-spec.md §Edges). Any other source — an agent, a `parallel` fan-out (plain edges in
 * v1.0), a default-output node — exposes no named handle, so a handle on it is rejected. The edge's `to`
 * must also agree with that branch's authored `target_node` (the routing is authoritative; a contradiction
 * is rejected, symmetric with the `parallel_of` ↔ fan-out-edge agreement check).
 */
function validateHandle(
  fromNode: WorkflowNode,
  handle: string,
  edgeTo: string,
  locator: string,
  index: number,
  issues: GraphIssue[],
): void {
  // The `:handle` suffix is unconstrained authored text (`(?::.+)?`, edge.ts). On the two INVALID-handle
  // paths the handle matched no branch — naming it adds nothing and could echo an arbitrary token, so
  // they stay positional (`edge #n`), never echoing the suffix. (The base64url/identifier charset alone
  // does NOT exclude a secret-shaped token — `sk-live-…`/`ghp_…` pass it — so SAFE_NAME_LABEL is not a
  // sufficient guard here; CLAUDE.md rule 6, defense-in-depth.)
  const positional = `the handle on edge #${index}`;
  if (fromNode.type !== 'condition') {
    issues.push({
      kind: 'invalid_handle',
      field: locator,
      message: `node \`${fromNode.id}\` (type \`${fromNode.type}\`) exposes no named output handle for ${positional}`,
    });
    return;
  }
  // A handle matches a branch when its text equals the `when` value stringified. For a *numeric* `when`,
  // also accept a non-canonical numeric form (`gate:1.0` / `gate:0x10` for `when: 1` / `when: 16`), since
  // the spec names no canonical handle form and YAML already coerced the authored `when` to a number.
  const branch = fromNode.branches.find(
    (b) =>
      String(b.when) === handle ||
      (typeof b.when === 'number' && handle.trim() !== '' && Number(handle) === b.when),
  );
  if (branch === undefined) {
    issues.push({
      kind: 'invalid_handle',
      field: locator,
      message: `condition \`${fromNode.id}\` has no branch handle matching ${positional}`,
    });
    return;
  }
  if (branch.target_node !== edgeTo) {
    // Here the handle DID match an authored branch `when` (a routing label, not a credential field). Echo
    // it only when it is a short, simple label — else stay positional, so a pathological long/odd handle
    // never rides the message.
    const handleLabel =
      SAFE_NAME_LABEL.test(handle) && handle.length <= 24 ? `\`${handle}\`` : positional;
    issues.push({
      kind: 'mismatched_branch_target',
      field: locator,
      message: `condition \`${fromNode.id}\` handle ${handleLabel} routes to \`${branch.target_node}\`, but the edge targets \`${edgeTo}\``,
    });
  }
}

/**
 * Kahn's algorithm over the dependency graph. Each step emits the authored-**minimum** ready vertex, so
 * the authored-order tie-break holds across the ENTIRE ready set (not merely discovery order) — a fully
 * deterministic, reproducible plan. A min-heap preserves that choice without sorting the full ready
 * set after each emitted vertex.
 */
function kahnOrder(
  nodes: Workflow['workflow']['nodes'],
  dependents: ReadonlyMap<string, ReadonlySet<string>>,
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
  authoredIndex: ReadonlyMap<string, number>,
): string[] {
  const byAuthored = (a: string, b: string): number =>
    (authoredIndex.get(a) ?? 0) - (authoredIndex.get(b) ?? 0);
  const remaining = new Map<string, number>();
  for (const [id, ins] of dependencies) {
    remaining.set(id, ins.size);
  }
  const ready: string[] = [];
  const pushReady = (id: string): void => {
    let index = ready.length;
    ready.push(id);
    while (index > 0) {
      const parent = (index - 1) >>> 1;
      const parentId = ready[parent];
      if (parentId === undefined || byAuthored(parentId, id) <= 0) break;
      ready[index] = parentId;
      index = parent;
    }
    ready[index] = id;
  };
  const popReady = (): string | undefined => {
    const first = ready[0];
    const last = ready.pop();
    if (last === undefined || ready.length === 0) return first;
    let index = 0;
    while (index * 2 + 1 < ready.length) {
      let child = index * 2 + 1;
      const left = ready[child];
      const right = ready[child + 1];
      if (left === undefined) break;
      if (right !== undefined && byAuthored(right, left) < 0) child += 1;
      const childId = ready[child];
      if (childId === undefined || byAuthored(last, childId) <= 0) break;
      ready[index] = childId;
      index = child;
    }
    ready[index] = last;
    return first;
  };
  for (const node of nodes) {
    if ((remaining.get(node.id) ?? 0) === 0) {
      pushReady(node.id);
    }
  }
  const order: string[] = [];
  while (ready.length > 0) {
    const id = popReady();
    if (id === undefined) {
      break;
    }
    order.push(id);
    for (const consumer of dependents.get(id) ?? []) {
      const next = (remaining.get(consumer) ?? 0) - 1;
      remaining.set(consumer, next);
      if (next === 0) {
        pushReady(consumer);
      }
    }
  }
  return order;
}

/**
 * Name one cycle for the error message. Every node Kahn left unprocessed still has an unprocessed
 * predecessor (else its in-degree would have reached zero), so walking predecessors from any stuck node
 * is guaranteed to revisit one — that revisit closes the cycle. Returned in execution-forward order
 * (`a → b → c → a`). Bounded by node count; no recursion (stack-safe on a large authored graph).
 */
function extractCycle(
  nodes: Workflow['workflow']['nodes'],
  order: readonly string[],
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
  authoredIndex: ReadonlyMap<string, number>,
): string[] {
  const processed = new Set(order);
  const stuck = (id: string): boolean => !processed.has(id);
  const byAuthored = (a: string, b: string): number =>
    (authoredIndex.get(a) ?? 0) - (authoredIndex.get(b) ?? 0);

  let start: string | undefined;
  for (const node of nodes) {
    if (stuck(node.id)) {
      start = node.id;
      break;
    }
  }
  if (start === undefined) {
    return [];
  }

  const seenAt = new Map<string, number>();
  const path: string[] = [];
  let cur: string | undefined = start;
  while (cur !== undefined && !seenAt.has(cur)) {
    seenAt.set(cur, path.length);
    path.push(cur);
    const preds = [...(dependencies.get(cur) ?? [])].filter(stuck).sort(byAuthored);
    cur = preds[0];
  }
  if (cur === undefined) {
    return path; // unreachable (a stuck node always has a stuck predecessor), but stays total
  }
  const from = seenAt.get(cur) ?? 0;
  const loop = path.slice(from).reverse(); // predecessor chain → execution-forward order
  const head = loop[0];
  if (head !== undefined) {
    loop.push(head); // close the ring: … → head
  }
  return loop;
}

/** Map an authored node type to its engine vertex type (node-types.md §engine enum). */
export function engineType(node: Pick<WorkflowNode, 'type'>): EngineNodeType {
  switch (node.type) {
    case 'parallel':
      return 'fan_out';
    case 'merge':
      return 'fan_in';
    case 'human_gate':
      return 'human_in_the_loop';
    case 'input':
    case 'agent':
    case 'condition':
    case 'transform':
    case 'output':
    case 'subworkflow':
      return node.type;
  }
}

/**
 * Does a vertex of this authored type produce a value a downstream aggregation can consume?
 *
 * **A positive list with an exhaustiveness guard, deliberately — not a `!== 'condition'` denylist.** The
 * first version of this rule was a denylist naming `condition`, justified by a claim that `parallel` could
 * not reach a merge. That claim was false (see the ADR-0091 amendment's 2026-09-03 correction), and a
 * denylist is exactly the shape that lets the next non-producing node type reopen the defect in silence.
 * Adding a ninth `WorkflowNode` type now fails to compile here until someone decides which side it is on.
 *
 * `condition` returns `{ kind: 'branch' }` with no output; `parallel` (fan_out) completes with a control
 * `null`. Both are still real dependencies — they gate their dependents and take part in skip-propagation —
 * they just carry no value.
 */
function producesValue(type: WorkflowNode['type']): boolean {
  switch (type) {
    case 'condition':
    case 'parallel':
      return false;
    case 'input':
    case 'output':
    case 'transform':
    case 'agent':
    case 'merge':
    case 'human_gate':
    case 'subworkflow':
      return true;
    default: {
      const exhaustive: never = type;
      throw new Error(`producesValue: unclassified node type '${String(exhaustive)}'`);
    }
  }
}

/**
 * The stable branch order a `fan_in` (merge) vertex exposes to a `custom` `merge_fn` and `concat`.
 * Order = the paired `parallel`'s `parallel_of` declaration order when this merge joins exactly the
 * branches of one parallel (the common authored shape), else the merge's incoming branches in authored
 * order. A merge's `dependencies` are authored-index-sorted, which is NOT `parallel_of` order, so the
 * run loop / sandbox cannot reconstruct it from the vertex — the builder pins it here.
 *
 * **A non-producing predecessor is a CONTROL edge, not a branch** ({@link producesValue}; ADR-0091,
 * amended 2026-09-03). A `condition` returns `{ kind: 'branch' }` and no output and a `parallel` completes
 * with a control `null`, yet the engine marks both `completed`, so each lands in the completed-output map
 * and satisfies the fan-in handler's `runOutputs.has(id)` guard — a PHANTOM branch. Measured: with a
 * condition authored before the working branch, `first` returned that phantom and threw the real answer
 * away, and the run exited 0; moving two lines in the YAML changed the workflow's output. `concat` gained
 * a leading `undefined` and a `custom` `merge_fn` saw every authored index shifted by one. (`object_merge`
 * alone failed loudly, which is why this survived.) They stay in `dependencies` — the merge still waits for
 * them and skip-propagation is unaffected — they just contribute no value.
 *
 * **A `parallel` reaches a merge through `parallel_of`, not through an edge.** An earlier version of this
 * comment said a parallel could not get here because an edge from a `parallel` to a node outside its own
 * `parallel_of` is refused at parse. True, and irrelevant: `parallel_of: [work, join]` names the merge
 * INSIDE `parallel_of`, so the builder materializes the fan-out edge itself and it never meets that
 * validator. Reproduced: `first` returned `null` and discarded the real branch, exit 0.
 */
function computeMergeBranchOrder(
  spec: WorkflowSpec,
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
  authoredIndex: ReadonlyMap<string, number>,
): Map<string, readonly string[]> {
  const byAuthored = (a: string, b: string): number =>
    (authoredIndex.get(a) ?? 0) - (authoredIndex.get(b) ?? 0);
  const parallels = spec.nodes.filter((n): n is ParallelNode => n.type === 'parallel');
  const typeById = new Map(spec.nodes.map((n) => [n.id, n.type]));
  const order = new Map<string, readonly string[]>();
  for (const node of spec.nodes) {
    if (node.type !== 'merge') {
      continue;
    }
    const preds = dependencies.get(node.id) ?? new Set<string>();
    // **The paired parallel: the one that SUPPLIES the most of this merge's value-producing branches**,
    // ties broken by authored order. Branches then follow its `parallel_of` order, with any extra
    // incoming branches appended in authored order; with no pairing, fall back to authored order.
    //
    // Two earlier shapes of this search were wrong in OPPOSITE directions, which is why it now ranks
    // rather than taking the first structural match:
    //
    //   - Filtering the predecessors BEFORE the search meant a `parallel_of` listing a condition
    //     alongside real branches no longer satisfied `every(...)`, so the pairing was LOST and the
    //     survivors fell back from `parallel_of` order to authored order. Measured on
    //     `parallel_of: [cond, c, b]`: survivors came out `[b, c]` where the author declared `[c, b]`.
    //   - Searching the UNFILTERED predecessors let a parallel that supplies NO value win the pairing:
    //     two parallels feeding one merge, one fanning out guard conditions and one the real work — the
    //     guard parallel matched first, every real branch fell into `extras`, and the same authored-order
    //     reordering came back through the opposite door.
    //
    // Ranking by coverage subsumes both, and repairs a pre-existing weakness neither caused: a parallel
    // whose `parallel_of` is a strict SUBSET of another's used to out-rank the exact match purely by
    // being authored first, discarding the exact match's declared order.
    const producing = (id: string): boolean => {
      const type = typeById.get(id);
      // An id with no node is unreachable — `preds` come from edges the validator already resolved — so
      // treat it as producing rather than silently dropping a branch on a lookup miss. A phantom branch
      // is a wrong answer; a dropped real branch is also one, and this must not invent one.
      return type === undefined || producesValue(type);
    };
    let paired: ParallelNode | undefined;
    let bestCover = 0;
    for (const p of parallels) {
      // `parallel_of` may name the MERGE ITSELF — the builder materializes that fan-out edge from
      // `parallel_of`, so it never meets the explicit-edge validator — and a merge is never its own
      // predecessor, so without this exemption that reachable, sanctioned shape could never pair.
      if (
        p.parallel_of.length === 0 ||
        !p.parallel_of.every((m) => m === node.id || preds.has(m))
      ) {
        continue;
      }
      const cover = p.parallel_of.filter((m) => m !== node.id && producing(m)).length;
      // Strictly greater, so the authored-FIRST parallel still wins a tie (the previous behaviour). A
      // candidate that covers nothing never pairs at all: `bestCover` starts at 0.
      if (cover > bestCover) {
        paired = p;
        bestCover = cover;
      }
    }
    let ordered: readonly string[];
    if (paired === undefined) {
      ordered = [...preds].sort(byAuthored);
    } else {
      const members = new Set(paired.parallel_of);
      const extras = [...preds].filter((m) => !members.has(m)).sort(byAuthored);
      // The merge's own id is dropped EXPLICITLY, not by the value filter: `producesValue('merge')` is
      // true, so a merge listed in its own driving `parallel_of` would otherwise be a branch of itself.
      ordered = [...paired.parallel_of.filter((m) => m !== node.id), ...extras];
    }
    order.set(node.id, ordered.filter(producing));
  }
  return order;
}

/**
 * Compute the closure and run the out-of-closure read check, when the graph is complete enough to trust.
 *
 * Returns the closure so the plan can carry it. Empty when the check stands down — the vertices then get
 * an empty `ancestors`, which is correct: the build is about to throw.
 *
 * **Skipped on a CYCLE.** `ancestors` would be built from a truncated Kahn order and every closure below
 * the cut would be wrong, so a cycle would produce a page of confident, invented "not ordered after"
 * findings on top of the real problem.
 *
 * **Skipped over a CEILING.** The fold is Θ(V²) worst case — a chain of N nodes retains N²/2 ids — and an
 * over-ceiling file already has its `ceiling_exceeded` issue waiting to be thrown. Computing the closure
 * first meant a 15 000-node file did the whole fold before being told it was rejected: measured 4.8 s at
 * n=10 000 and an OOM above that. A rejection must not be more expensive than an acceptance.
 *
 * **Skipped PER NODE for an unresolved agent.** A resolved agent's `system_prompt` wires data edges, so
 * building without the optional registry — which `BuildRunPlanOptions.agents` documents as supported, and
 * which is what every current caller does — yields a SMALLER closure, and a refusal from a smaller closure
 * points the wrong way. A first version stood the WHOLE check down for it: sound, and far too broad, since
 * an unresolved `$ref` raises no issue at all without a registry, so such a workflow built clean AND
 * silently lost the entire `CR-62` check. The missing edges all run PRODUCER → AGENT, so they can only add
 * ancestors to nodes DOWNSTREAM of that agent; every other reading node keeps its check.
 */
function collectClosureIssues(
  spec: WorkflowSpec,
  order: readonly string[],
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
  agentsById: ReadonlyMap<string, Agent>,
  issues: GraphIssue[],
): ReadonlyMap<string, readonly string[]> {
  const sound =
    order.length === spec.nodes.length && !issues.some((i) => i.kind === 'ceiling_exceeded');
  if (!sound) {
    return new Map<string, readonly string[]>();
  }
  const ancestors = computeAncestors(order, dependencies);
  const unresolvedAgentIds = new Set(
    spec.nodes.flatMap((n) => (n.type === 'agent' && !agentsById.has(n.agent_ref) ? [n.id] : [])),
  );
  collectUnorderedReadIssues(spec, ancestors, issues, unresolvedAgentIds);
  return ancestors;
}

/**
 * Each vertex's **transitive dependency closure** — every vertex it is ordered after — keyed by id, in
 * deterministic code-unit order.
 *
 * This is the scope a `condition` / `transform` / `merge_fn` may read ([ADR-0093](../../../docs/decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md)
 * §1). Before it, an expression's `run.outputs` held EVERY completed node, so a `condition` could read a
 * node it is not ordered after and compare against whatever that node happened to hold — or, more often,
 * against `undefined`, because the producer had not run yet. `undefined === 'approved'` is `false`, so the
 * run took the false branch and continued as though the author's rule had been evaluated. It had not.
 *
 * Computed by one pass over the Kahn order, which is already complete here (a cycle throws above), so each
 * dependency's own closure is final before it is folded in: O(V + E) unions rather than a walk per vertex.
 *
 * **Narrowing alone fixes nothing** — a property the host omits is simply absent in the VM, and an absent
 * id still compares silently false (ADR-0027 §3 makes marshaling JSON-only, so there is no getter to throw
 * from). It is the boundary the parse-time scan then enforces; the two ship together, and ADR-0093's
 * Negative section records what neither closes.
 */
function computeAncestors(
  order: readonly string[],
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, readonly string[]> {
  const sets = new Map<string, Set<string>>();
  for (const id of order) {
    const acc = new Set<string>();
    for (const dep of dependencies.get(id) ?? []) {
      acc.add(dep);
      // Final by construction: `dep` precedes `id` in a topological order.
      for (const inherited of sets.get(dep) ?? []) {
        acc.add(inherited);
      }
    }
    sets.set(id, acc);
  }
  const ancestors = new Map<string, readonly string[]>();
  for (const [id, set] of sets) {
    ancestors.set(id, [...set].sort(byCodeUnit));
  }
  return ancestors;
}

/**
 * Refuse a `condition` / `transform` / `merge_fn` that LITERALLY reads the output of a node it is not
 * ordered after ([ADR-0093](../../../docs/decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md)
 * §2) — before a run id exists, which is the property `W6` is about.
 *
 * The scope narrowing alone cannot do this. Marshaling is JSON-only (ADR-0027 §3) and `Proxy` is never
 * created, so an out-of-closure id is just absent in the VM: `undefined === 'approved'` is `false`, the
 * `condition` takes the false branch, and the run continues as though the author's rule had been
 * evaluated. Narrowing actually makes that MORE frequent — more ids absent — which is why the two ship
 * together and why this one has to be loud.
 *
 * **Deliberately incomplete, and its incompleteness is silent.** Only a literal access naming a node that
 * EXISTS in the workflow is refused. A computed key, a rebound `run`, or any text the masker cannot
 * confidently lex says nothing here, because the scan cannot see them.
 *
 * **A read of a node that is not in the workflow is reported by NOTHING, ever, and that is a residue
 * rather than a hand-off.** An earlier version of this comment said it was "the runtime resolver's job" —
 * it is not: `unresolved_reference` covers TEMPLATE fields, and run-plan.md §data edges states plainly
 * that expression fields are not templates and never produce it. There is no second opinion to avoid
 * disagreeing with. It is left alone here for a narrower reason — refusing an unknown id would make every
 * bracket key in a mis-anchored match refusable, which is the false-refusal direction — and it is recorded
 * in deferred-tasks.md rather than implied closed.
 */
function collectUnorderedReadIssues(
  spec: WorkflowSpec,
  ancestors: ReadonlyMap<string, readonly string[]>,
  issues: GraphIssue[],
  unresolvedAgentIds: ReadonlySet<string>,
): void {
  const nodeIds = new Set(spec.nodes.map((n) => n.id));
  const values = new Set(spec.nodes.filter((n) => producesValue(n.type)).map((n) => n.id));
  const inputs = new Set((spec.inputs ?? []).map((i) => i.name));
  for (const node of spec.nodes) {
    const visible = new Set(ancestors.get(node.id) ?? []);
    // An unresolved agent among this node's ancestors means the closure below it is incomplete — that
    // agent's `system_prompt` would have wired producer edges this build never saw. Only THIS node stands
    // down; every reading node not downstream of one keeps its check.
    if (unresolvedAgentIds.size > 0 && [...visible].some((id) => unresolvedAgentIds.has(id))) {
      continue;
    }
    if (node.type === 'subworkflow') {
      for (const [index, { from }] of node.input_mapping.entries()) {
        const field = 'node ' + node.id + '.input_mapping[' + String(index) + '].from';
        if ('input' in from ? !inputs.has(from.input) : !values.has(from.node)) {
          issues.push({
            kind: 'dangling_ref',
            field,
            message: 'Map a declared input or a value-producing node.',
          });
        } else if ('node' in from && !visible.has(from.node)) {
          issues.push({
            kind: 'unordered_output_read',
            field,
            message: unorderedReadMessage(node.id, from.node),
          });
        }
      }
    }
    for (const site of expressionSites(node)) {
      for (const read of literalOutputReads(site.text)) {
        // Not a node of this workflow: reported by nothing, deliberately (see the docblock).
        if (!nodeIds.has(read.id) || visible.has(read.id)) {
          continue;
        }
        issues.push({
          kind: 'unordered_output_read',
          field: `node \`${node.id}\`.${site.field}`,
          // Both names are node IDS, never authored values — the invariant in errors.ts. The expression
          // TEXT is never echoed: it is authored, and an author can put anything in it.
          message: unorderedReadMessage(node.id, read.id),
        });
      }
    }
  }
}

/**
 * The JS-expression fields on a node that this scan reads. A node has at most one.
 *
 * Only a `custom` merge EVALUATES its `merge_fn` (fan-in.ts switches on `mergeStrategy`), and the schema
 * does not reject a `merge_fn` on the other strategies. Scanning one the engine never runs would refuse a
 * workflow over an expression that has no effect. Whether such a `merge_fn` should itself be refused is a
 * separate decision and must not ride in here as a side effect of this scan.
 */
function expressionSites(
  node: WorkflowNode,
): ReadonlyArray<{ readonly field: string; readonly text: string }> {
  if (node.type === 'condition') {
    return [{ field: 'expression', text: node.expression }];
  }
  if (node.type === 'transform') {
    return [{ field: 'transform', text: node.transform }];
  }
  if (node.type === 'merge' && node.merge_strategy === 'custom' && node.merge_fn !== undefined) {
    return [{ field: 'merge_fn', text: node.merge_fn }];
  }
  return [];
}

/**
 * The refusal text. **Only ONE remedy is named, because only one exists here.** An earlier wording also
 * offered "reference it from a template field so the builder orders them" — but `nodeReferenceSites`
 * returns template sites for `agent` and `human_gate` nodes only, and a `condition`, `transform` or
 * `merge` has no template field at all. A remedy the author cannot perform is worse than no remedy: it
 * sends them looking for a field that does not exist.
 */
function unorderedReadMessage(readerId: string, readId: string): string {
  // A node's OWN id is a self-read, which the cycle check cannot see because no edge exists. It is still
  // an out-of-closure read and is reported by the same rule rather than a special case.
  return readId === readerId
    ? `this expression reads \`run.outputs\` of its own node \`${readerId}\`, which cannot have produced an output yet`
    : `this expression reads \`run.outputs\` of node \`${readId}\`, which node \`${readerId}\` is not ordered after — add an edge from \`${readId}\` so the builder orders them`;
}

/**
 * Compile every authored `output_schema` in `strict` mode, turning a refusal into an authoring error
 * ([ADR-0092](../../../docs/decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md)
 * §3) — before a run id exists, and before a model call is paid for.
 *
 * The compile is memoized on the schema object, so the validator the run later enforces is the very one
 * checked here: a schema cannot be accepted at parse and then fail to build at dispatch.
 */
function collectOutputSchemaIssues(
  spec: WorkflowSpec,
  agentsById: ReadonlyMap<string, Agent>,
  issues: GraphIssue[],
): void {
  const check = (schema: unknown, field: string): void => {
    if (schema === undefined || typeof schema !== 'object' || schema === null) {
      return;
    }
    const compiled = compileOutputSchema(schema);
    if (!compiled.ok) {
      issues.push({
        kind: 'invalid_output_schema',
        field,
        // `reason` names a PUBLISHED JSON-Schema keyword or nothing at all — the compiler decides that,
        // and never echoes an authored key or value (errors.ts's rule).
        message: `this \`output_schema\` is outside the supported subset: ${compiled.reason}`,
      });
    }
  };
  for (const node of spec.nodes) {
    if (node.type === 'agent') {
      check(node.output_schema, `node \`${node.id}\`.output_schema`);
      // The resolved agent's OWN schema is what applies when the node declares none (agent-runner.ts), so
      // it is checked under the node that would use it rather than left to whoever supplied the registry.
      if (node.output_schema === undefined) {
        check(
          agentsById.get(node.agent_ref)?.output_schema,
          `node \`${node.id}\`.agent output_schema`,
        );
      }
    } else if (node.type === 'transform') {
      check(node.output_schema, `node \`${node.id}\`.output_schema`);
    }
  }
}

/**
 * The value-producing dependencies of each `output` vertex, in deterministic code-unit order — the
 * `output` twin of {@link computeMergeBranchOrder}, sharing its {@link producesValue} rule.
 *
 * The handler used to derive this itself from `vertex.dependencies` filtered by `runOutputs.has(id)`,
 * which cannot distinguish "produced nothing" from "produced `undefined`". A `condition` routed straight
 * at an `output` (its sanctioned routing form) therefore counted as a second feeder and flipped the
 * canonical single-feeder capture — documented as capturing its one live feeder VERBATIM — into a keyed
 * wrapper object. Deciding it here, where the node types are known, is the same move the merge's
 * `branchNodeIds` already makes.
 */
function computeOutputFeeders(
  spec: WorkflowSpec,
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, readonly string[]> {
  const typeById = new Map(spec.nodes.map((n) => [n.id, n.type]));
  const feeders = new Map<string, readonly string[]>();
  for (const node of spec.nodes) {
    if (node.type !== 'output') {
      continue;
    }
    feeders.set(
      node.id,
      [...(dependencies.get(node.id) ?? [])]
        .filter((id) => {
          const type = typeById.get(id);
          return type === undefined || producesValue(type);
        })
        .sort(byCodeUnit),
    );
  }
  return feeders;
}

/** Build the per-type config block for a vertex, deriving engine-only fields (join strategy, fallback). */
function buildConfig(
  node: WorkflowNode,
  agentsById: ReadonlyMap<string, Agent>,
  mergeBranchOrder: ReadonlyMap<string, readonly string[]>,
  outputFeeders: ReadonlyMap<string, readonly string[]>,
): PlanConfig {
  switch (node.type) {
    case 'input':
      return { kind: 'input', node };
    case 'subworkflow':
      return { kind: 'subworkflow', node };
    case 'output':
      return { kind: 'output', node, feederNodeIds: outputFeeders.get(node.id) ?? [] };
    case 'transform':
      return { kind: 'transform', node };
    case 'condition':
      return { kind: 'condition', node };
    case 'human_gate':
      return { kind: 'human_in_the_loop', node };
    case 'parallel':
      return { kind: 'fan_out', node, branchNodeIds: node.parallel_of };
    case 'merge': {
      const requestedJoinStrategy: JoinStrategy =
        node.merge_strategy === 'first' ? 'wait_first' : 'wait_all';
      return {
        kind: 'fan_in',
        node,
        requestedJoinStrategy,
        mergeStrategy: node.merge_strategy,
        branchNodeIds: mergeBranchOrder.get(node.id) ?? [],
        ...(node.merge_fn === undefined ? {} : { mergeFn: node.merge_fn }),
      };
    }
    case 'agent': {
      const resolvedAgent = agentsById.get(node.agent_ref);
      return {
        kind: 'agent',
        node,
        ...(resolvedAgent === undefined ? {} : { resolvedAgent }),
        ...(resolvedAgent?.fallback_chain === undefined
          ? {}
          : { fallbackChain: resolvedAgent.fallback_chain }),
      };
    }
  }
}
