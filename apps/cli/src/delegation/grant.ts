import { BUILTIN_TOOL_IDS } from '@relavium/core';
import {
  DELEGABLE_READ_TOOLS,
  DELEGATION_CHILD_TOOLS,
  isDelegationChildTool,
  isDelegableReadTool,
  type DelegationGrant,
} from '@relavium/shared';

const recognized = new Set<string>(BUILTIN_TOOL_IDS);
const candidateTools = [...DELEGABLE_READ_TOOLS, ...DELEGATION_CHILD_TOOLS, 'ask_user'];

function omission(tool: string, remainingDepth: number, relayWired: boolean) {
  if (isDelegationChildTool(tool)) return remainingDepth === 0 ? 'depth' : undefined;
  if (tool === 'ask_user') return relayWired ? undefined : 'no_relay';
  return isDelegableReadTool(tool) ? undefined : 'excluded';
}
/** Compare the agent the host actually admitted with each policy boundary.
 * Neither a description nor this receipt supplies authority for dispatch. */
export function describeGrant(input: {
  readonly selection: DelegationGrant['selection'];
  readonly depth: number;
  readonly maxDepth: number;
  readonly relayWired: boolean;
  readonly parent: readonly string[];
  readonly requested: readonly string[] | undefined;
  readonly admitted: readonly string[];
}): DelegationGrant {
  const granted = [...new Set(input.admitted)].filter((id) => candidateTools.includes(id));
  const remainingDepth = input.maxDepth - input.depth;
  const requested = new Set(input.requested);
  const omitted: DelegationGrant['omitted'] = [];
  let unknown = 0;
  for (const tool of new Set([...candidateTools, ...requested])) {
    if (granted.includes(tool)) continue;
    if (!recognized.has(tool)) {
      unknown++;
      continue;
    }
    const reason = omission(tool, remainingDepth, input.relayWired);
    omitted.push({
      tool,
      reason: reason ?? (!input.parent.includes(tool) ? 'not_granted' : 'not_requested'),
    });
  }
  return {
    selection: input.selection,
    depth: input.depth,
    remainingDepth,
    relay: granted.includes('ask_user'),
    granted,
    omitted,
    unknown,
  };
}

/** Plain host facts ahead of the labelled assignment. Never repeat unrecognized names. */
export function workerBoundaries(
  grant: DelegationGrant,
  wired: readonly string[] | undefined,
): string {
  const tools = wired ?? grant.granted;
  const level =
    'level ' + String(grant.depth) + ' of ' + String(grant.depth + grant.remainingDepth);
  const lines = [
    '[Worker boundaries]',
    grant.remainingDepth === 0
      ? 'You cannot delegate further at ' + level + '.'
      : 'You are at ' + level + '. Further delegation requires an offered launch tool.',
    (wired === undefined ? 'Launch grant' : 'Wired tools') +
      ' (use only those offered this turn) ' +
      (tools.join(', ') || 'none') +
      '.',
    tools.includes('ask_user')
      ? 'Questions are relayed through the parent.'
      : 'No question relay is available.',
    'No writes, commands, MCP or network access. Only the supplied task context and permitted reads are available.',
  ];
  if (tools.includes('delegate_task')) {
    lines.push(
      tools.some((id) => isDelegableReadTool(id))
        ? 'Children can only receive reads wired here. Grant each reader its required tools before collecting reports.'
        : 'No read tools can be granted to children. Report missing access instead of starting readers.',
    );
  }
  const reasons = new Set(grant.omitted.map((omission) => omission.reason));
  if (reasons.has('not_granted')) lines.push('Some tools were unavailable to the parent.');
  if (reasons.has('not_requested')) lines.push('An explicit selection narrows this assignment.');
  if (grant.unknown > 0) lines.push('Unrecognized tools were excluded.');
  return lines.join('\n');
}
