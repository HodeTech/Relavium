import type { AgentDefinition, WorkflowDefinition } from '@relavium/core';

import { type ParsedAuthored } from './document.js';
import { GeneratedPolicyError, validateGeneratedArtifact } from './generated.js';
import type { AuthoringFacts } from './validation.js';

/**
 * Facts for the first marked workflow profile (ADR-0196). Ordinary catalog
 * capability lookup deliberately defers unknowns; that is insufficient for
 * this profile. The host must positively establish that this exact
 * provider/model pair resolves to an approved official chat route with
 * explicit text input and output support in verified catalog metadata.
 *
 * In particular, an absent/empty media.outputCombinations does not prove
 * that a model accepts or emits text. Nor does a provider/model name establish
 * the identity of an endpoint. No provider call belongs in this lookup.
 */
export interface MarkedTextProfileFacts extends AuthoringFacts {
  readonly verifiedTextChatRoute: (provider: AgentDefinition['provider'], model: string) => boolean;
}

export class MarkedTextProfileError extends GeneratedPolicyError {}

type Workflow = WorkflowDefinition['workflow'];

function refuse(field: string, reason: string): never {
  throw new MarkedTextProfileError(field, reason);
}

function assertToolFreeAgent(agent: AgentDefinition, field: string): void {
  if (agent.tools === undefined || agent.tools.length !== 0)
    refuse(`${field}.tools`, 'This profile requires an explicit empty agent tool grant.');
  if ((agent.mcp_servers?.length ?? 0) !== 0)
    refuse(`${field}.mcp_servers`, 'This profile cannot connect MCP servers.');
  if (agent.session_context !== undefined)
    refuse(`${field}.session_context`, 'This profile cannot import session context.');
}

function assertTextNode(node: Workflow['nodes'][number], field: string): void {
  switch (node.type) {
    case 'agent':
      if ((node.tools?.length ?? 0) !== 0)
        refuse(`${field}.tools`, 'This profile cannot grant tools.');
      if (
        node.output_modalities !== undefined &&
        (node.output_modalities.length !== 1 || node.output_modalities[0] !== 'text')
      )
        refuse(`${field}.output_modalities`, 'This profile produces text only.');
      if (node.count !== undefined || node.duration_seconds !== undefined)
        refuse(field, 'This profile cannot declare media generation settings.');
      return;
    case 'output':
      if (node.save_to !== undefined)
        refuse(`${field}.save_to`, 'This profile cannot write output files.');
      return;
    case 'merge':
      if (node.merge_strategy === 'custom' || node.merge_fn !== undefined)
        refuse(field, 'This profile cannot execute authored merge functions.');
      return;
    case 'input':
    case 'parallel':
    case 'human_gate':
      return;
    case 'transform':
    case 'condition':
      // These use the existing isolated expression VM, but its full authored
      // JavaScript grammar is deliberately beyond the first tool-free profile.
      refuse(field, 'This profile cannot execute authored expressions.');
  }
  // If the workflow schema grows, a new node kind is not automatically qualified.
  refuse(field, 'This node type is not supported by the marked text profile.');
}

function assertDataWorkflow(workflow: Workflow): readonly AgentDefinition[] {
  // A profile has no independent context or authority carried by the document.
  if (workflow.metadata !== undefined)
    refuse('workflow.metadata', 'This profile cannot import artifact metadata.');
  if ((workflow.context?.length ?? 0) !== 0)
    refuse('workflow.context', 'This profile cannot import workflow context.');
  if (workflow.tools !== undefined)
    refuse('workflow.tools', 'This profile cannot declare effect policies.');
  if (workflow.trigger !== undefined && workflow.trigger.type !== 'manual')
    refuse('workflow.trigger', 'This profile permits only manual launch.');
  for (const [index, input] of (workflow.inputs ?? []).entries()) {
    if (!['string', 'number', 'boolean', 'code_diff'].includes(input.type))
      refuse(`workflow.inputs[${index}]`, 'This profile accepts ordinary text/data inputs only.');
  }

  const agents: AgentDefinition[] = [];
  for (const [index, agent] of (workflow.agents ?? []).entries()) {
    const field = `workflow.agents[${index}]`;
    if ('$ref' in agent) refuse(field, 'This profile cannot resolve external references.');
    assertToolFreeAgent(agent, field);
    agents.push(agent);
  }
  for (const [index, node] of workflow.nodes.entries())
    assertTextNode(node, `workflow.nodes[${index}]`);
  return agents;
}

function assertVerifiedRoute(
  provider: AgentDefinition['provider'],
  model: string,
  field: string,
  facts: MarkedTextProfileFacts,
): void {
  if (
    facts.customEndpoint?.(provider) === true ||
    facts.catalog(model, provider)?.media.surface !== 'chat' ||
    facts.verifiedTextChatRoute(provider, model) !== true
  )
    refuse(field, 'This profile requires a verified official text chat route.');
}

/**
 * Static qualification only. Accepts a strict-parsed, self-contained definition
 * of a user-reviewed generated private workflow; its source, independent
 * confirmation, exact graph identity, invocation values, workspace custody,
 * and actual runtime dispatch must be verified independently by the host.
 * A return is not a launch receipt or permission to create a marked run.
 */
export function assertMarkedTextProfile(
  parsed: ParsedAuthored,
  facts: MarkedTextProfileFacts,
): void {
  if (parsed.kind !== 'workflow')
    refuse('kind', 'Only workflows qualify for the marked text profile.');
  const { workflow } = parsed.definition;
  const agents = assertDataWorkflow(workflow);
  // Preserve the existing generated ceiling (including schema constraints,
  // direct template references and graph binding) as an independent floor.
  validateGeneratedArtifact(parsed, facts);
  const checkedFallbacks = new Set<string>();
  for (const [index, node] of workflow.nodes.entries()) {
    if (node.type !== 'agent') continue;
    const agentIndex = agents.findIndex((candidate) => candidate.id === node.agent_ref);
    const agent = agents[agentIndex];
    if (agent === undefined)
      refuse(`workflow.nodes[${index}].agent_ref`, 'This profile requires an inline agent.');
    assertVerifiedRoute(
      agent.provider,
      node.model ?? agent.model,
      node.model === undefined
        ? `workflow.agents[${agentIndex}].model`
        : `workflow.nodes[${index}].model`,
      facts,
    );
    if (checkedFallbacks.has(agent.id)) continue;
    checkedFallbacks.add(agent.id);
    for (const [position, fallback] of (agent.fallback_chain ?? []).entries())
      assertVerifiedRoute(
        fallback.provider,
        fallback.model,
        `workflow.agents[${agentIndex}].fallback_chain[${position}]`,
        facts,
      );
  }
}
