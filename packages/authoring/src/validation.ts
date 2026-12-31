import { MAX_MCP_TOOL_ID_LENGTH, mcpServerNamespace, namespacedMcpToolId } from '@relavium/shared';
import {
  BUILTIN_TOOL_IDS,
  WorkflowValidationError,
  validateLaunchBindings,
  buildRunPlan,
  collectAgentCeilingIssues,
  validateWorkflowToolArms,
  validateWorkflowWithCatalog,
  type AgentDefinition,
  type GraphIssue,
  type ToolHostArm,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowModelCatalog,
} from '@relavium/core';

/** Keyless evidence for a selected provider and model during authoring. */
export type AuthoredRouteStatus = 'draft' | 'ambiguous' | 'unavailable';

/** Pure, host-supplied facts. Unknown routes deliberately have no catalog verdict. */
export interface AuthoringFacts {
  readonly catalog: WorkflowModelCatalog;
  readonly customEndpoint?: (provider: AgentDefinition['provider']) => boolean;
  readonly routeStatus?: (
    provider: AgentDefinition['provider'],
    model: string,
  ) => AuthoredRouteStatus | undefined;

  /** A separately verified official text route; not evidence of tool or media support. */
  readonly verifiedTextChatRoute?: (
    provider: AgentDefinition['provider'],
    model: string,
  ) => boolean;
  readonly maxOutputTokens?: (
    provider: AgentDefinition['provider'],
    model: string,
  ) => number | undefined;
  readonly unwired: readonly ToolHostArm[];
}

const noCatalog = (): undefined => undefined;

/** Also used by offline embeddings with no local catalog. */
export const defaultAuthoringFacts: AuthoringFacts = {
  catalog: noCatalog,
  unwired: [],
};

type AgentNode = Extract<WorkflowDefinition['workflow']['nodes'][number], { type: 'agent' }>;

function validateCeiling(
  agent: AgentDefinition,
  node: AgentNode | undefined,
  facts: AuthoringFacts,
): WorkflowIssue[] {
  const cap = node?.max_tokens ?? agent.max_tokens;
  if (cap === undefined || facts.maxOutputTokens === undefined) return [];
  const candidates = [
    { provider: agent.provider, model: node?.model ?? agent.model },
    ...(agent.fallback_chain ?? []),
  ];
  const ceilings = candidates.flatMap(({ provider, model }) => {
    if (facts.customEndpoint?.(provider) === true) return [];
    const ceiling = facts.maxOutputTokens?.(provider, model);
    return ceiling !== undefined && cap > ceiling ? [ceiling] : [];
  });
  if (ceilings.length === 0) return [];
  const field = node === undefined ? 'max_tokens' : `node \`${node.id}\`.max_tokens`;
  return [
    {
      field,
      message: `The requested maximum exceeds a known route ceiling (${Math.min(...ceilings)} tokens). The runtime clamps per route.`,
    },
  ];
}

const ROUTE_ADVISORIES = {
  draft:
    'This model is registered in an inactive provider draft. Review the connection before running.',
  ambiguous:
    'This model belongs to more than one route in the provider draft. Choose the intended route before running.',
  unavailable:
    'There is no verified connection for this provider and model. Review its registration or choose an available connection.',
} satisfies Readonly<Record<AuthoredRouteStatus, string>>;

function checkRouteSelection(
  agent: AgentDefinition,
  node: AgentNode | undefined,
  facts: AuthoringFacts,
): WorkflowIssue[] {
  const statusOf = facts.routeStatus;
  if (statusOf === undefined) return [];
  const field = node === undefined ? 'model' : `node \`${node.id}\`.model`;
  const candidates = [
    { provider: agent.provider, model: node?.model ?? agent.model, field },
    ...(agent.fallback_chain ?? []).map(({ provider, model }, index) => ({
      provider,
      model,
      field:
        node === undefined
          ? `fallback_chain[${index}].model`
          : `node \`${node.id}\`.fallback_chain[${index}].model`,
    })),
  ];
  return candidates.flatMap(({ provider, model, field }) => {
    const status = statusOf(provider, model);
    return status === undefined ? [] : [{ field, message: ROUTE_ADVISORIES[status] }];
  });
}

/**
 * Validate the effective inlined definition. The input has passed the strict parser;
 * the host resolves references before calling this routine.
 */
export function validateAuthoredWorkflow(
  definition: WorkflowDefinition,
  facts: AuthoringFacts = defaultAuthoringFacts,
): readonly WorkflowIssue[] {
  const agents = new Map<string, AgentDefinition>();
  for (const agent of definition.workflow.agents ?? []) {
    if ('$ref' in agent)
      throw new WorkflowValidationError([
        { field: 'workflow.agents', message: 'resolve external agents before validation' },
      ]);
    if (agents.has(agent.id))
      throw new WorkflowValidationError([
        { field: 'workflow.agents', message: 'duplicate resolved agent id' },
      ]);
    agents.set(agent.id, agent);
  }
  // Passing an explicit registry makes missing agent bindings a graph error.
  validateLaunchBindings(definition, buildRunPlan(definition, { agents }));
  validateWorkflowToolArms(definition, { unwired: facts.unwired });
  validateWorkflowWithCatalog(definition, facts.catalog, {
    customRoute: facts.customEndpoint,
  });
  return definition.workflow.nodes.flatMap((node) => {
    if (node.type !== 'agent') return [];
    const agent = agents.get(node.agent_ref);
    return agent === undefined
      ? []
      : [...checkRouteSelection(agent, node, facts), ...validateCeiling(agent, node, facts)];
  });
}

// Offline preflight checks the declaration only. Discovery remains authoritative
// for availability, collisions and the mapping to the original wire name.
function declaredMcpTools(agent: AgentDefinition): (tool: string) => boolean {
  const allowed = new Set<string>();
  const unrestricted = new Set<string>();
  for (const server of agent.mcp_servers ?? []) {
    const id = server.id ?? mcpServerNamespace(server.ref ?? '');
    if (id === '') continue;
    if (server.tools_allowlist === undefined) {
      unrestricted.add(id);
      continue;
    }
    for (const name of server.tools_allowlist) {
      const tool = namespacedMcpToolId(id, name);
      if (tool !== undefined && name.length > 0) allowed.add(tool);
    }
  }
  return (tool) => {
    if (allowed.has(tool)) return true;
    if (unrestricted.size === 0 || tool.length > MAX_MCP_TOOL_ID_LENGTH) return false;
    // Both the server id and the projected wire name can contain underscores.
    for (
      let i = tool.indexOf('_', 4);
      i >= 0 && i < tool.length - 1;
      i = tool.indexOf('_', i + 1)
    ) {
      const id = tool.slice(4, i);
      if (unrestricted.has(id) && namespacedMcpToolId(id, tool.slice(i + 1)) === tool) return true;
    }
    return false;
  };
}

/** Validate an admitted standalone agent against the host's known grant set. */
export function validateAuthoredAgent(
  agent: AgentDefinition,
  facts: AuthoringFacts = defaultAuthoringFacts,
  options: {
    /** Optional live inventory from a host that already performed discovery. Offline
     * preflight and generated drafts check declarations only. The runtime still
     * requires the tool to be present when it resolves the selected server. */
    readonly knownTools?: ReadonlySet<string>;
    readonly parentGrants?: ReadonlySet<string>;
  } = {},
): readonly WorkflowIssue[] {
  if (options.parentGrants !== undefined && (agent.mcp_servers?.length ?? 0) > 0) {
    throw new WorkflowValidationError([
      {
        field: 'mcp_servers',
        message: 'dynamic grants cannot be verified against the parent grant',
      },
    ]);
  }
  const ceilingIssues: GraphIssue[] = [];
  collectAgentCeilingIssues(agent, ceilingIssues);
  if (ceilingIssues.length > 0) throw new WorkflowValidationError(ceilingIssues);
  const known = options.knownTools ?? new Set<string>(BUILTIN_TOOL_IDS);
  const tools = agent.tools ?? [];
  const declared = declaredMcpTools(agent);
  for (const [index, tool] of tools.entries()) {
    const dynamic = tool.startsWith('mcp_') && tool !== 'mcp_call';
    const unknown = dynamic
      ? !declared(tool) || (options.knownTools !== undefined && !known.has(tool))
      : !known.has(tool);
    if (unknown || (options.parentGrants !== undefined && !options.parentGrants.has(tool)))
      throw new WorkflowValidationError([
        {
          field: `tools[${index}]`,
          message: unknown
            ? 'tool is not registered in this host'
            : 'tool exceeds the parent grant',
        },
      ]);
  }
  validateWorkflowWithCatalog(
    {
      schema_version: '1.0',
      workflow: {
        id: agent.id,
        agents: [agent],
        nodes: [{ id: 'main', type: 'agent', agent_ref: agent.id }],
        edges: [],
      },
    },
    facts.catalog,
    { customRoute: facts.customEndpoint, agentArtifact: true },
  );
  return [
    ...checkRouteSelection(agent, undefined, facts),
    ...validateCeiling(agent, undefined, facts),
  ];
}
