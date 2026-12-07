import {
  defaultProviders,
  isOutputCombinationSupported,
  modelAccepts,
  type CapabilityFlags,
} from '@relavium/llm';
import {
  isBuiltInLlmProviderId,
  MEDIA_BILLED_MODALITIES,
  type MediaBilledModality,
  type OutputModality,
  type Agent,
} from '@relavium/shared';

import { WorkflowValidationError, type WorkflowIssue } from './errors.js';
import type { WorkflowDefinition } from './parser.js';
import { BUILTIN_TOOLS } from './tools/builtins.js';
import type { ToolDef } from './tools/types.js';

/** Type guard: a media-billed output modality (image | audio | video) — no `text`. Avoids an `as` cast when
 *  narrowing a node's `output_modalities` to the billed subset (the generative one-modality load-check). */
function isBilledModality(modality: OutputModality): modality is MediaBilledModality {
  return MEDIA_BILLED_MODALITIES.some((billed) => billed === modality);
}

/**
 * A host-provided model → {@link CapabilityFlags} lookup (1.AF/D15, ADR-0044 §2) — sourced from the DB
 * `model_catalog`. Returns `undefined` for a model the host cannot resolve, in which case the load-check
 * **defers** (no error): the model is unresolvable at load time, so the binding gate is the runtime
 * per-modality `FallbackChain` pre-skip — never a silent runtime drop.
 */
export type WorkflowModelCatalog = (
  modelId: string,
  provider?: Agent['provider'],
) => CapabilityFlags | undefined;

/**
 * Host-supplied facts the load-check cannot derive from the workflow alone.
 *
 * `customEndpoint` answers "is this node's provider configured with a non-official `base_url`?" — the one
 * thing that decides whether the shipped catalog's per-model verdicts apply at all. Absent ⇒ official, which
 * is every host that configures none, so the behaviour is unchanged for them.
 */
export interface CatalogValidateOptions {
  readonly customEndpoint?: (node: WorkflowDefinition['workflow']['nodes'][number]) => boolean;
  readonly customRoute?: ((provider: Agent['provider']) => boolean) | undefined;
  /** Resume keeps the original explicit-node modality contract of persisted runs. */
  readonly legacyModalityAdmission?: boolean;
  /** A reusable agent has no node-level output modality declaration. */
  readonly agentArtifact?: boolean;
  /** An accepted durable job is polled, not newly dispatched. */
  readonly pollingMediaNodeIds?: ReadonlySet<string>;
  /** A settled node is never newly dispatched during resume. */
  readonly settledNodeIds?: ReadonlySet<string>;
}

type WorkflowNode = WorkflowDefinition['workflow']['nodes'][number];

/**
 * The generative-surface one-media-modality rule (1.AG Section C, ADR-0045 §1): a `media_surface: 'generative'`
 * model (gpt-image-1, Imagen, TTS) routes to `generateMedia`, whose producible output is the generateMedia
 * modality — NOT the inline `outputCombinations` (empty / chat-surface only). So the inline membership check does
 * not apply, but the SAME `singleBilledModality` rule the runtime dispatch enforces (exactly one of
 * image|audio|video, no text) IS checked here. A generative model ALWAYS produces exactly one media modality, so
 * an OMITTED `output_modalities` is as invalid as a malformed one — both fail fast at load. Returns `undefined`
 * when valid. Secret-free message (a node id + the modality set).
 */
function generativeModalityIssue(
  nodeId: string,
  outputModalities: readonly OutputModality[] | undefined,
): WorkflowIssue | undefined {
  const declared = outputModalities ?? [];
  const billed = declared.filter(isBilledModality);
  if (declared.length === 1 && billed.length === 1) {
    return undefined;
  }
  return {
    field: `node \`${nodeId}\`.output_modalities`,
    message:
      outputModalities === undefined
        ? `a media_surface 'generative' model requires output_modalities to declare exactly one media modality (image | audio | video), but none were authored`
        : `a media_surface 'generative' model requires output_modalities to declare exactly one media modality (image | audio | video) with no text, got [${outputModalities.join(', ')}]`,
  };
}

/** The inline agent a node binds, or `undefined` for a `$ref`'d one this document cannot settle. */
function inlineAgent(node: WorkflowNode, workflow: WorkflowDefinition) {
  if (node.type !== 'agent') return undefined;
  const agent = workflow.workflow.agents?.find(
    (candidate) => !('$ref' in candidate) && candidate.id === node.agent_ref,
  );
  return agent !== undefined && !('$ref' in agent) ? agent : undefined;
}

/**
 * Every model this node could actually dispatch on: the effective primary, then the agent's `fallback_chain`
 * entries in order.
 *
 * **The primary is `node.model ?? agent.model`, not `node.model`.** `node.model` is an OPTIONAL override and
 * `agent.model` is the required one, so the overwhelmingly common authored shape declares the model on the
 * agent and nothing on the node. Keying the load-check on `node.model` alone made it silently inert for that
 * shape — the check appeared to pass because it never ran.
 *
 * **The fallback entries are included because a chain that can serve the request IS a valid workflow.** The
 * runtime pre-skip exists precisely so an incapable primary advances to a capable alternate; refusing such a
 * plan at load would reject a workflow the engine would have run correctly, and would contradict the promise
 * the seam doc makes about that skip.
 */
function candidateModels(
  node: WorkflowNode,
  workflow: WorkflowDefinition,
): readonly { readonly model: string; readonly provider?: Agent['provider'] | undefined }[] {
  if (node.type !== 'agent') return [];
  const agent = inlineAgent(node, workflow);
  const primary = node.model ?? agent?.model;
  if (primary === undefined) return []; // a `$ref`'d agent with no node override — defer to runtime
  return [{ model: primary, provider: agent?.provider }, ...(agent?.fallback_chain ?? [])];
}

/**
 * The AUTHORED tool grant a node would dispatch with — the agent's `tools`, narrowed by the node's own
 * `tools:` when present (ADR-0029: a node narrows, never widens).
 *
 * Returned as a count because the load-check only needs "does this node use tools at all".
 */
function grantedToolCount(node: WorkflowNode, workflow: WorkflowDefinition): number {
  return grantedTools(node, workflow).length;
}

/** The authored tool names a node would dispatch with: the node's `tools:` when present, else its inline agent's. */
function grantedTools(node: WorkflowNode, workflow: WorkflowDefinition): readonly string[] {
  if (node.type !== 'agent') return [];
  return node.tools ?? inlineAgent(node, workflow)?.tools ?? [];
}

/**
 * The per-model TOOL capability load-check (`CR-51`, resolving
 * [ADR-0071](../../../docs/decisions/0071-models-dev-as-the-model-metadata-source.md) §12's deferral).
 *
 * §12 carried the `tool_call` catalog data but deferred GATING it to "a **louder** signal (config-time
 * validation, or a gate-level notice), not a silent drop". This is the first of the two it named. A runtime
 * pre-skip alone would have been the quietest possible signal — it emits no event, and on a single-entry plan
 * it surfaces partway through a run, after upstream nodes have already spent real money.
 *
 * **It refuses only when NO candidate can serve the grant.** A tool-incapable primary with a tool-capable
 * fallback is a working workflow — the pre-skip is what makes it work — so refusing it here would reject a
 * plan the engine runs correctly.
 *
 * Deliberately TOOL-only. There is no authored counterpart for `attachment`: media inputs are runtime values,
 * so nothing at load time can know whether a turn will carry one. That half stays the runtime gate's, and the
 * asymmetry is the honest one rather than a forgotten case.
 */
function acceptsTools(model: string, provider: Agent['provider'] | undefined): boolean {
  // Dynamic identities need their own capability evidence. The legacy check
  // remains in force for built-ins, where it matches the runtime request gate.
  if (provider !== undefined && !isBuiltInLlmProviderId(provider)) return true;
  return modelAccepts(model, 'toolCall');
}
function toolCapabilityIssue(
  node: WorkflowNode,
  workflow: WorkflowDefinition,
  opts: CatalogValidateOptions | undefined,
): WorkflowIssue | undefined {
  if (grantedToolCount(node, workflow) === 0) return undefined;
  const candidates = candidateModels(node, workflow);
  if (candidates.length === 0) return undefined; // unresolvable — defer to the runtime pre-skip
  // The catalog governs a model id only on the OFFICIAL endpoint. A host that has configured a custom
  // `base_url` for this provider tells us so, and the check DEFERS — the shipped metadata describes a
  // different service that merely shares the id, and refusing on its strength broke the custom-endpoint
  // feature outright. Absent ⇒ official, which is every host that does not configure one.
  if (opts?.customEndpoint?.(node) === true) return undefined;
  if (
    candidates.some(
      ({ model, provider }) =>
        (provider !== undefined && opts?.customRoute?.(provider) === true) ||
        acceptsTools(model, provider),
    )
  )
    return undefined;
  // Two phrasings, because "model 'x' does not accept…" is wrong for a multi-entry plan (each entry was
  // checked) and "no model in this node's plan…" is needlessly indirect when there is only one.
  const subject =
    candidates.length === 1
      ? 'the model does not accept tool definitions'
      : "no model in this node's plan accepts tool definitions";
  return {
    field: `node \`${node.id}\`.model`,
    message: `${subject}, but this node grants tools — pick a tool-capable model, add a tool-capable fallback_chain entry, or remove the grant`,
  };
}

/**
 * Load-check one node against the catalog, returning a {@link WorkflowIssue} or `undefined` when it is fine. A
 * non-agent / model-unspecified node and an unresolvable model both DEFER (no error — see
 * {@link WorkflowModelCatalog}); a generative model delegates to {@link generativeModalityIssue}; otherwise the
 * authored `output_modalities` must be a member of the model's `media.outputCombinations`.
 */
function nodeCatalogIssue(
  node: WorkflowNode,
  catalog: WorkflowModelCatalog,
  workflow: WorkflowDefinition,
  opts: CatalogValidateOptions | undefined,
): WorkflowIssue | undefined {
  if (
    node.type !== 'agent' ||
    opts?.pollingMediaNodeIds?.has(node.id) === true ||
    opts?.settledNodeIds?.has(node.id) === true
  )
    return undefined;
  const toolIssue = toolCapabilityIssue(node, workflow, opts);
  if (toolIssue !== undefined) return toolIssue;
  if (opts?.agentArtifact === true) return undefined;
  const candidates = candidateModels(node, workflow);
  const primary = candidates[0];
  if (primary === undefined) return undefined;
  if (opts?.legacyModalityAdmission === true && !customCandidate(node, primary, opts, true))
    return legacyRouteIssue(node, candidates, catalog, workflow, opts);

  // The runner chooses the generative route solely from the primary. It never falls back.
  const primaryCaps = routeCapabilities(node, primary, catalog, opts, true);
  if (primaryCaps?.media.surface === 'generative')
    return (
      generativeToolIssue(node, workflow) ??
      generativeModalityIssue(node.id, node.output_modalities)
    );
  return chatRouteIssue(node, candidates, primaryCaps, catalog, workflow, opts);
}

type Candidate = ReturnType<typeof candidateModels>[number];

function customCandidate(
  node: WorkflowNode,
  candidate: Candidate,
  opts: CatalogValidateOptions | undefined,
  primary: boolean,
): boolean {
  return (
    (primary && opts?.customEndpoint?.(node) === true) ||
    (candidate.provider !== undefined && opts?.customRoute?.(candidate.provider) === true)
  );
}

/** Custom routes defer per-model verdicts, but use the actual protocol's chat capability matrix. */
function routeCapabilities(
  node: WorkflowNode,
  candidate: Candidate,
  catalog: WorkflowModelCatalog,
  opts: CatalogValidateOptions | undefined,
  primary: boolean,
): CapabilityFlags | undefined {
  if (!customCandidate(node, candidate, opts, primary))
    return catalog(candidate.model, candidate.provider);
  // The CLI's custom endpoint factory reuses these exact adapter matrices.
  return isBuiltInLlmProviderId(candidate.provider)
    ? defaultProviders()[candidate.provider].supports
    : undefined;
}

/** Old snapshots retain explicit-node admission and only known compatible chat repairs. */
function legacyRouteIssue(
  node: Extract<WorkflowNode, { type: 'agent' }>,
  candidates: readonly Candidate[],
  catalog: WorkflowModelCatalog,
  workflow: WorkflowDefinition,
  opts: CatalogValidateOptions | undefined,
): WorkflowIssue | undefined {
  const primary = candidates[0];
  if (primary === undefined || node.model === undefined) return undefined;
  const caps = catalog(primary.model, primary.provider);
  if (caps === undefined) return undefined;
  if (caps.media.surface === 'generative')
    return (
      generativeToolIssue(node, workflow) ??
      generativeModalityIssue(node.id, node.output_modalities)
    );
  const issue = modalityIssue(node, caps);
  if (issue === undefined) return undefined;

  const needsTools = grantedToolCount(node, workflow) > 0;
  const compatibleFallback = candidates.slice(1).some((candidate) => {
    // A custom adapter supplies no model-level proof for the legacy compatibility exception.
    if (customCandidate(node, candidate, opts, false)) return false;
    return knownCompatibleChatFallback(node, candidate, catalog, needsTools);
  });
  return compatibleFallback ? undefined : issue;
}

function knownCompatibleChatFallback(
  node: Extract<WorkflowNode, { type: 'agent' }>,
  candidate: Candidate,
  catalog: WorkflowModelCatalog,
  needsTools: boolean,
): boolean {
  const fallback = catalog(candidate.model, candidate.provider);
  return (
    fallback !== undefined &&
    fallback.media.surface !== 'generative' &&
    (!needsTools || (fallback.tools && acceptsTools(candidate.model, candidate.provider))) &&
    modalityIssue(node, fallback) === undefined
  );
}

/** Generative submission takes no tool definitions and never reaches a fallback. */
function generativeToolIssue(
  node: WorkflowNode,
  workflow: WorkflowDefinition,
): WorkflowIssue | undefined {
  if (grantedToolCount(node, workflow) === 0) return undefined;
  return {
    field: `node \`${node.id}\`.tools`,
    message:
      'A generative primary cannot use tools or fall back to a chat model — remove the grant or choose a chat primary.',
  };
}

function chatRouteIssue(
  node: Extract<WorkflowNode, { type: 'agent' }>,
  candidates: ReturnType<typeof candidateModels>,
  primaryCaps: CapabilityFlags | undefined,
  catalog: WorkflowModelCatalog,
  workflow: WorkflowDefinition,
  opts: CatalogValidateOptions | undefined,
): WorkflowIssue | undefined {
  let firstIssue: WorkflowIssue | undefined;
  for (const [index, candidate] of candidates.entries()) {
    const custom = customCandidate(node, candidate, opts, index === 0);
    if (
      !custom &&
      grantedToolCount(node, workflow) > 0 &&
      !acceptsTools(candidate.model, candidate.provider)
    )
      continue;
    const caps =
      index === 0 ? primaryCaps : routeCapabilities(node, candidate, catalog, opts, false);
    if (caps === undefined) return undefined;
    // A generative fallback cannot serve the inline chat route.
    if (caps.media.surface === 'generative') continue;
    const issue = modalityIssue(node, caps);
    if (issue === undefined) return undefined;
    firstIssue ??= issue;
  }
  return (
    firstIssue ?? {
      field: `node \`${node.id}\`.model`,
      message: 'No candidate can serve this node on the chat route.',
    }
  );
}

function modalityIssue(
  node: Extract<WorkflowNode, { type: 'agent' }>,
  caps: CapabilityFlags,
): WorkflowIssue | undefined {
  if (caps.media.surface === 'generative') {
    return generativeModalityIssue(node.id, node.output_modalities);
  }
  if (
    node.output_modalities === undefined ||
    isOutputCombinationSupported(caps.media.outputCombinations, node.output_modalities)
  ) {
    return undefined;
  }
  return {
    field: `node \`${node.id}\`.output_modalities`,
    message: `the model does not support the output-modality combination [${node.output_modalities.join(', ')}]`,
  };
}

/**
 * Engine-loader pass (1.AF/D15, ADR-0044 §2): validate every agent node's authored `output_modalities`
 * against its resolved model's `media.outputCombinations` membership, using the host-provided `catalog`.
 * Runs as a separate pass because `WorkflowSchema.superRefine` has no model catalog (this is the
 * `packages/core` → `packages/llm` parse-time dependency — not circular, `core` already depends on the
 * seam). A model absent from the catalog is **deferred** (no error — see {@link WorkflowModelCatalog});
 * an incapable model — including a generative-surface model whose `output_modalities` is omitted or is not
 * exactly one media modality — throws a field-named {@link WorkflowValidationError} listing every offending
 * node. Secret-free messages (a model id + the modality set, never a payload). Per-node logic lives in
 * {@link nodeCatalogIssue} so this stays a thin collect-and-throw.
 */
export function validateWorkflowWithCatalog(
  workflow: WorkflowDefinition,
  catalog: WorkflowModelCatalog,
  opts?: CatalogValidateOptions,
): void {
  const issues = workflow.workflow.nodes
    .map((node) => nodeCatalogIssue(node, catalog, workflow, opts))
    .filter((issue): issue is WorkflowIssue => issue !== undefined);
  if (issues.length > 0) {
    throw new WorkflowValidationError(issues);
  }
}

/** A host capability a built-in tool reaches through, which a surface may leave unwired on one path. */
export type ToolHostArm = 'egress' | 'os';

/** The host arm a built-in needs: `os` for the clipboard and notifications, `egress` for HTTP and search. */
function toolHostArm(tool: ToolDef): ToolHostArm | undefined {
  if (tool.policy.os === true) return 'os';
  // MCP reaches through its own host arm (`host.mcp`), so it needs neither. Any other egress kind, a future one
  // included, needs the egress arm: an unknown kind is refused rather than admitted.
  if (tool.policy.egress !== undefined && tool.policy.egress !== 'mcp') return 'egress';
  return undefined;
}

const TOOL_HOST_ARMS: ReadonlyMap<string, ToolHostArm> = new Map(
  BUILTIN_TOOLS.flatMap((tool): [string, ToolHostArm][] => {
    const arm = toolHostArm(tool);
    return arm === undefined ? [] : [[tool.id, arm]];
  }),
);

/** Offending nodes named one by one before the rest are counted (as `MAX_REPORTED_WIDENINGS` bounds dag.ts). */
export const MAX_REPORTED_TOOL_ARM_NODES = 10;

/**
 * The run-path tool pre-flight (2.6.A, MVP-1): refuse a workflow whose agent node grants a built-in that needs a
 * host arm this path does not wire. The CLI's `relavium run` wires neither egress nor os, so `web_search`,
 * `http_request`, `read_clipboard` or `notify` there cannot succeed: each call fails, with `tool_unavailable` once it
 * passes policy, partway through a run that may already have spent money; refusing before the run starts is the
 * louder signal. A `$ref`'d
 * agent with no node `tools:` is deferred, as the catalog checks defer it. Throws a {@link WorkflowValidationError}
 * naming each offending node and its distinct offending tools, never a payload.
 *
 * **Bounded.** It runs before the plan's node ceiling (ADR-0086), on a file that may hold thousands of nodes and
 * grants with thousands of entries. Each grant list is read once (nodes that bind one inline agent share its
 * list), a node names each offending tool once, and only the first {@link MAX_REPORTED_TOOL_ARM_NODES} nodes are
 * named before the rest are counted.
 */
export function validateWorkflowToolArms(
  workflow: WorkflowDefinition,
  opts: { readonly unwired: readonly ToolHostArm[] },
): void {
  const offendingByGrant = new Map<readonly string[], readonly string[]>();
  const offendingIn = (grant: readonly string[]): readonly string[] => {
    const known = offendingByGrant.get(grant);
    if (known !== undefined) return known;
    const found = new Set<string>();
    for (const tool of grant) {
      const arm = TOOL_HOST_ARMS.get(tool);
      if (arm !== undefined && opts.unwired.includes(arm)) found.add(tool);
    }
    const offending = [...found];
    offendingByGrant.set(grant, offending);
    return offending;
  };
  const issues: WorkflowIssue[] = [];
  let unreported = 0;
  for (const node of workflow.workflow.nodes) {
    const tools = offendingIn(grantedTools(node, workflow));
    if (tools.length === 0) continue;
    if (issues.length >= MAX_REPORTED_TOOL_ARM_NODES) {
      unreported += 1;
      continue;
    }
    issues.push({
      field: `node \`${node.id}\`.tools`,
      message: `${tools.join(', ')} ${tools.length === 1 ? 'needs' : 'need'} a host capability this run path does not provide — remove the grant to run this workflow here`,
    });
  }
  if (unreported > 0) {
    issues.push({
      field: 'workflow.nodes',
      message: `${String(unreported)} more agent ${unreported === 1 ? 'node grants' : 'nodes grant'} a tool this run path does not provide`,
    });
  }
  if (issues.length > 0) {
    throw new WorkflowValidationError(issues);
  }
}
