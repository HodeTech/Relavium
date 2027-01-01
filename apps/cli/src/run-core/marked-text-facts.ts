import { assertPrivateEffort } from '../authoring/private-effort.js';
import { assertMarkedTextProfile, detectAndParse, type ParsedAuthored } from '@relavium/authoring';
import type { RunPrivateAuthorityBinding } from '@relavium/db';
import { withAuthoringFacts } from '../authoring/preflight.js';
import type { ProviderResolver } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';

export { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
type VerifiedRoute = RunPrivateAuthorityBinding['routes'][number];

/** Pure qualification of reviewed text; no key lookup, source write or launch. */
export function inspectMarkedTextProfile(
  content: string,
  homeDir: string,
  providers: ProviderResolver,
): { readonly parsed: ParsedAuthored; readonly routes: readonly VerifiedRoute[] } {
  const parsed = detectAndParse(content, 'reviewed workflow', '.relavium.yaml');
  const routes = new Map<string, VerifiedRoute>();
  withAuthoringFacts(homeDir, (facts) => {
    assertMarkedTextProfile(parsed, {
      ...facts,
      customEndpoint: (provider) => providers.endpointKind?.(provider) !== 'official',
      verifiedTextChatRoute: (provider, model) => {
        const route = verifiedOfficialTextRoute(providers, provider, model);
        if (route === undefined) return false;
        routes.set(JSON.stringify([provider, model]), route);
        return true;
      },
    });
  });
  if (parsed.kind === 'workflow') {
    const workflow = parsed.definition.workflow;
    for (const node of workflow.nodes) {
      if (node.type !== 'agent') continue;
      const agent = workflow.agents?.find((a) => 'id' in a && a.id === node.agent_ref);
      if (!agent || !('id' in agent)) throw new Error('Inline definition required.');
      const limit = node.max_tokens ?? agent.max_tokens;
      assertPrivateEffort(agent.provider, node.model ?? agent.model, agent.reasoning_effort, limit);
      for (const fallback of agent.fallback_chain ?? [])
        assertPrivateEffort(fallback.provider, fallback.model, agent.reasoning_effort, limit);
    }
  }
  return { parsed, routes: [...routes.values()] };
}
