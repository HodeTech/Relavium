/**
 * The `RunPlan` — the executable plan the DAG builder (1.M) produces from a validated
 * `WorkflowDefinition`. It is a **core-only TypeScript type**, not a `@relavium/shared` Zod schema:
 * the plan is an internal, runtime-derived engine artifact (a topological order over engine vertices,
 * each carrying its dependency edges and the un-evaluated templates to resolve at dispatch), not an
 * authored or persisted wire contract (CLAUDE.md rule 8 — `@relavium/shared` owns the authored/
 * persisted contracts; the plan is reconstructed from the workflow + checkpoint on resume, never
 * serialized in Phase 1). It is consumed by the run loop (1.N) and the `AgentRunner` (1.O).
 *
 * Authored nodes map to **engine** vertices (node-types.md): `parallel` → `fan_out`, `merge` →
 * `fan_in`, `human_gate` → `human_in_the_loop`; the rest keep their authored type. The authored
 * `parallel`/`merge` pair realizes the conceptual fan_out/fan_in split-join across two vertices
 * bracketed by edges — the builder synthesizes no extra vertices (see the canonical example in
 * workflow-yaml-spec.md §Complete example).
 *
 * **A plan carries _what to resolve_, never _resolved values_.** Upstream node outputs do not exist at
 * plan time (planning is pure and runs once, before any node executes), so a vertex's `inputSites` are
 * the structured, un-evaluated `{{ … }}` templates (1.L/1.L2) that 1.N/1.O resolve at dispatch against
 * settled upstream results — not evaluated inputs.
 */

import type {
  Agent,
  Budget,
  FallbackChainEntry,
  EngineNodeType,
  WorkflowNode,
} from '@relavium/shared';

import type { ReferenceSite } from './interpolation/collect.js';

/** The authored node variants, narrowed from the shared discriminated union for per-type config. */
type AgentNode = Extract<WorkflowNode, { type: 'agent' }>;
type ConditionNode = Extract<WorkflowNode, { type: 'condition' }>;
type TransformNode = Extract<WorkflowNode, { type: 'transform' }>;
type ParallelNode = Extract<WorkflowNode, { type: 'parallel' }>;
type MergeNode = Extract<WorkflowNode, { type: 'merge' }>;
type HumanGateNode = Extract<WorkflowNode, { type: 'human_gate' }>;
type InputNode = Extract<WorkflowNode, { type: 'input' }>;
type OutputNode = Extract<WorkflowNode, { type: 'output' }>;

/** How a `merge` node's aggregation combines its inputs (the authored `merge_strategy` value). */
export type MergeStrategy = MergeNode['merge_strategy'];

/**
 * What a `merge_strategy` ASKED the join to do — **not** what the engine does. `wait_all` / `wait_first`
 * are derived from the authored strategy and read by nothing; the run loop dispatches a `fan_in` once
 * EVERY branch has settled, in every case ([ADR-0091](../../../docs/decisions/0091-first-means-first-declared-not-first-to-finish.md);
 * node-types.md §Merge-strategy reconciliation). An earlier version of this docblock called it the join
 * *axis* that controls *when* the join fires — the same false runtime contract that got
 * `FanInPlanConfig.joinStrategy` renamed, restated one hop away on the type the field is declared with,
 * where an IDE hover still served it. `wait_n` is a reserved slot the builder never produces.
 */
export type JoinStrategy = 'wait_all' | 'wait_first' | 'wait_n';

/** The split half of an authored `parallel` block (node-types.md `fan_out_config`). */
export interface FanOutPlanConfig {
  readonly kind: 'fan_out';
  readonly node: ParallelNode;
  /** The concurrent branch node ids — the authored `parallel_of`, authoritative for membership. */
  readonly branchNodeIds: readonly string[];
}

/** The aggregating join half (node-types.md `fan_in_config`) — derived from an authored `merge` node. */
export interface FanInPlanConfig {
  readonly kind: 'fan_in';
  readonly node: MergeNode;
  /**
   * What the authored `merge_strategy` ASKED the join to do — `wait_first` for `first`, else `wait_all`.
   *
   * **Named `requested…` because nothing reads it, and the engine does not do it**
   * ([ADR-0091](../../../docs/decisions/0091-first-means-first-declared-not-first-to-finish.md)). The run
   * loop dispatches a `fan_in` once EVERY branch has settled, always; `wait_first` early-cancel is a future
   * capability with a precondition (durably pinning the winner so a replay picks the same one). It was
   * called `joinStrategy` and documented as controlling *when* the join fires, which is a false runtime
   * contract: the next consumer to read it and schedule on it would be wrong, and a comment does not stop
   * that. Kept rather than deleted so the distinction stays legible — renamed so it cannot mislead.
   */
  readonly requestedJoinStrategy: JoinStrategy;
  /** *How* the branches combine — the authored `merge_strategy`, carried verbatim. */
  readonly mergeStrategy: MergeStrategy;
  /**
   * The branch node ids this join aggregates, in the **stable order** the run loop must surface them
   * to a `custom` `merge_fn` (`ExpressionScope.branches`) and a `concat` result — the paired `parallel`
   * node's `parallel_of` declaration order when this merge joins exactly one parallel's branches, else
   * the merge's own incoming branches in authored order. Carried here because the merge's
   * `dependencies` are authored-index-sorted, which is NOT `parallel_of` order, and the run loop /
   * sandbox cannot reconstruct it from the vertex alone — see run-plan.md §fan-in branch order.
   */
  readonly branchNodeIds: readonly string[];
  /**
   * The authored `merge_fn` JS expression, lifted onto the config — present only for
   * `merge_strategy: 'custom'`. The `fan_in` handler (1.P) evaluates it in the expression sandbox with
   * `ExpressionScope.branches` in {@link branchNodeIds} order. (The builder always also carries it on
   * `node.merge_fn`; lifted here so the handler reads one config shape, mirroring `requestedJoinStrategy`.)
   */
  readonly mergeFn?: string;
}

/** An LLM agent vertex (node-types.md `agent_config`). */
export interface AgentPlanConfig {
  readonly kind: 'agent';
  readonly node: AgentNode;
  /**
   * The resolved agent (inline `agents:` entry, or a host-supplied resolved `$ref`/registry agent),
   * when available. Absent when no resolved-agent registry was supplied and the ref is not inline —
   * `agent_ref` resolution against the workspace registry is a host concern (workflow.ts).
   */
  readonly resolvedAgent?: Agent;
  /** The resolved agent's multi-provider fallback chain, lifted for the run loop's convenience. */
  readonly fallbackChain?: readonly FallbackChainEntry[];
}

/** A condition (branch) vertex (node-types.md `condition_config`); routing lives on `node.branches`. */
export interface ConditionPlanConfig {
  readonly kind: 'condition';
  readonly node: ConditionNode;
}

/** A `transform` vertex — a sandboxed `js` reshaping of run state (node-types.md `transform_config`). */
export interface TransformPlanConfig {
  readonly kind: 'transform';
  readonly node: TransformNode;
}

/** A human gate vertex (`human_gate` → engine `human_in_the_loop`). */
export interface HumanGatePlanConfig {
  readonly kind: 'human_in_the_loop';
  readonly node: HumanGateNode;
}

/** The workflow entry vertex. */
export interface InputPlanConfig {
  readonly kind: 'input';
  readonly node: InputNode;
}

/** A terminal output-capturing vertex. */
export interface OutputPlanConfig {
  readonly kind: 'output';
  readonly node: OutputNode;
  /**
   * The **value-producing** dependencies this vertex may capture, in deterministic (code-unit) order —
   * the `output` twin of {@link FanInPlanConfig.branchNodeIds}, and pinned here for the same reason: the
   * handler sees only `vertex.dependencies` (ids), so it cannot tell which of them carry a value.
   *
   * A `condition` that names this node as a `branches[].target_node` — or a `parallel` that names it in
   * `parallel_of` — IS a dependency but produces no output, and the handler's old
   * `runOutputs.has(id)` guard was satisfied by it (a completed condition sits in the map with the value
   * `undefined`). That turned the canonical single-feeder shape into a keyed wrapper: a workflow whose
   * only real feeder was `work` captured `{ work: 'WORK' }` instead of `'WORK'`, with a phantom
   * `cond: undefined` alongside it that `JSON.stringify` then dropped without a trace. See ADR-0091's
   * 2026-09-03 amendment — the same defect as the merge's, one handler over.
   */
  readonly feederNodeIds: readonly string[];
}

/** The per-type config block on a {@link PlanVertex}, discriminated on `kind` (the engine vertex type). */
export type PlanConfig =
  | InputPlanConfig
  | AgentPlanConfig
  | ConditionPlanConfig
  | TransformPlanConfig
  | FanOutPlanConfig
  | FanInPlanConfig
  | HumanGatePlanConfig
  | { readonly kind: 'subworkflow'; readonly node: Extract<WorkflowNode, { type: 'subworkflow' }> }
  | OutputPlanConfig;

/** One engine vertex of the plan — an authored node mapped to its engine type, with its graph wiring. */
export interface PlanVertex {
  /** The vertex id — the authored node id (no synthetic vertices are created). */
  readonly id: string;
  /** The engine node type (node-types.md §engine enum); `parallel`→`fan_out`, `merge`→`fan_in`, etc. */
  readonly type: EngineNodeType;
  /** Vertex ids this vertex depends on (its in-edges) — drives the run loop's completion-gated readiness. */
  readonly dependencies: readonly string[];
  /** Live paths on mixed control/data vertices. If absent, all dependencies can activate this vertex. */
  readonly routingDependencies?: readonly string[];
  /** Vertex ids that depend on this one (its out-edges) — drives skip-propagation. */
  readonly dependents: readonly string[];
  /**
   * The **transitive dependency closure** — every vertex this one is ordered after, in code-unit order.
   *
   * This is the exact set a `condition` / `transform` / `merge_fn` may read as `run.outputs`
   * ([ADR-0093](../../../docs/decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md) §1).
   * `dependencies` is the DIRECT in-edges and answers "what must settle before this dispatches";
   * `ancestors` answers "what this node is ordered after", which is the larger set and the one an
   * expression's visibility is defined by. They are deliberately different — do not unify them.
   *
   * A static property of the plan, so it is identical across a checkpoint/resume replay by construction.
   */
  readonly ancestors: readonly string[];
  /**
   * The un-evaluated `{{ … }}` template sites on this vertex's own authored fields (an agent's
   * `prompt_template`, a gate's `assignee`/`message_template`), resolved at dispatch by 1.N/1.O —
   * never evaluated here. Empty for nodes with no template fields. NOTE: `system_prompt_append` is
   * also collected (for the parse-time **secret-taint** scan), but 1.O assembles the system role from
   * **authored text only** and does **not** interpolate it at dispatch — an untrusted `{{ run.outputs }}`
   * reference never resolves into `system` (ADR-0038; agent-runner.md).
   */
  readonly inputSites: readonly ReferenceSite[];
  /** The per-type config block. */
  readonly config: PlanConfig;
}

/**
 * The executable plan: a deterministic topological order over engine vertices, each fully wired to its
 * dependencies/dependents and carrying its un-evaluated input templates and per-type config.
 */
export interface RunPlan {
  /** The workflow id (`workflow.id`). */
  readonly workflowId: string;
  /** Kahn topological order over vertex ids; ties broken by authored order, so the plan is reproducible. */
  readonly order: readonly string[];
  /** Every engine vertex, by id. */
  readonly vertices: ReadonlyMap<string, PlanVertex>;
  /** The run-wide concurrency cap (`workflow.max_parallel`), when declared. */
  readonly maxParallel?: number;
  /** The run-wide pre-egress budget cap (`workflow.budget`), when declared. */
  readonly budget?: Budget;
  /** The run-wide wall-clock timeout (`workflow.timeout_ms`), when declared. */
  readonly timeoutMs?: number;
}
