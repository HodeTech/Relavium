import {
  AuthoringError,
  detectAndParse,
  serializeAuthored,
  type AuthoredKind,
  type ParsedAuthored,
} from './document.js';
import { GeneratedPolicyError, validateGeneratedArtifact } from './generated.js';
import type { AuthoringFacts } from './validation.js';
import type { AgentDefinition, WorkflowIssue } from '@relavium/core';

export const REVIEWED_DRAFT_MAX_CHARS = 48_000;

/** Local preparation only. A returned document is reviewable data, never a grant or a launch receipt. */
export function validateReviewedDraft(
  kind: AuthoredKind,
  content: string,
  facts: AuthoringFacts,
  parentGrants: ReadonlySet<string>,
): {
  readonly parsed: ParsedAuthored;
  readonly content: string;
  readonly advisories: readonly WorkflowIssue[];
} {
  if (content.length > REVIEWED_DRAFT_MAX_CHARS) throw new AuthoringError('Use a smaller draft.');
  const parsed = detectAndParse(
    content,
    'draft',
    kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
  );
  const advisories = validateGeneratedArtifact(parsed, facts);
  const agents =
    parsed.kind === 'agent'
      ? [parsed.definition]
      : (parsed.definition.workflow.agents ?? []).filter(
          (agent): agent is AgentDefinition => !('$ref' in agent),
        );
  checkReviewedAgentGrants(agents, parentGrants, facts);
  checkReviewedOverrides(parsed, agents, facts);
  const canonical = serializeAuthored(parsed);
  if (canonical.length > REVIEWED_DRAFT_MAX_CHARS) throw new AuthoringError('Use a smaller draft.');
  return { parsed, content: canonical, advisories };
}

function checkReviewedAgentGrants(
  agents: readonly AgentDefinition[],
  parentGrants: ReadonlySet<string>,
  facts: AuthoringFacts,
): void {
  for (const agent of agents) {
    if (agent.tools === undefined)
      throw new GeneratedPolicyError(
        'tools',
        'Declare an explicit tool list, including an empty list.',
      );
    if (agent.tools.some((tool) => !parentGrants.has(tool)))
      throw new GeneratedPolicyError('tools', 'A draft cannot exceed the current parent grant.');
    for (const route of [
      { provider: agent.provider, model: agent.model },
      ...(agent.fallback_chain ?? []),
    ])
      assertReviewedRoute(route.provider, route.model, agent.tools.length !== 0, facts);
  }
}

function checkReviewedOverrides(
  parsed: ParsedAuthored,
  agents: readonly AgentDefinition[],
  facts: AuthoringFacts,
): void {
  if (parsed.kind === 'workflow') {
    for (const node of parsed.definition.workflow.nodes) {
      if (node.type !== 'agent' || node.model === undefined) continue;
      const agent = agents.find((candidate) => candidate.id === node.agent_ref);
      if (agent === undefined)
        throw new GeneratedPolicyError('agent_ref', 'Use a declared inline agent.');
      assertReviewedRoute(
        agent.provider,
        node.model,
        (node.tools ?? agent.tools ?? []).length !== 0,
        facts,
      );
    }
  }
}

export function assertReviewedRoute(
  provider: AgentDefinition['provider'],
  model: string,
  usesTools: boolean,
  facts: AuthoringFacts,
): void {
  if (facts.customEndpoint?.(provider) === true)
    throw new GeneratedPolicyError('model', 'Choose a route with verified text capabilities.');
  const capability = facts.catalog(model, provider);
  // A catalog row says what the model can do, not that this route was verified as an official text route.
  // Require the separate positive text proof for every candidate; the catalog only adds the tool/surface
  // checks on top.
  if (
    facts.verifiedTextChatRoute?.(provider, model) !== true ||
    (capability === undefined
      ? usesTools
      : capability.media.surface === 'generative' || (usesTools && !capability.tools))
  )
    throw new GeneratedPolicyError(
      'model',
      'Choose a configured route with verified text and requested tool capabilities.',
    );
}
