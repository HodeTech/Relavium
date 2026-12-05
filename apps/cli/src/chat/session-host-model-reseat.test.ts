import type { AgentSessionRecord } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import type { ResolvedChatConfig } from '../config/resolve.js';
import { noInstructions } from '../instructions/options.js';
import { buildDefaultChatAgent } from './default-agent.js';
import { modelOriginOf } from './reviewer-model.js';
import { buildResumedChatSession } from './session-host.js';
import { scriptedResolver, textTurn } from './test-support.js';

/**
 * A `/models` reseat is the person's own choice ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 9). The reseat rebuilds the chat through the resumed builder, whose rule for a SAVED model asks the global default to name it; a model the
 * person has just picked names nothing of the sort, and read by that rule the reviewer would stop for the rest of the chat after any switch.
 */
const PICKED = 'claude-sonnet-4-6';
const START_DEFAULT = 'claude-haiku-5-5';
const ISO = '2026-06-25T00:00:00.000Z';

const chat = (over: Partial<ResolvedChatConfig> = {}): ResolvedChatConfig => ({
  defaultMode: 'ask',
  defaultModeSource: 'fallback',
  defaultModel: undefined,
  defaultProvider: undefined,
  fsScope: undefined,
  maxTurns: undefined,
  maxMessages: undefined,
  autoCompact: undefined,
  compactThreshold: undefined,
  maxCostMicrocents: undefined,
  maxTokens: undefined,
  onExceed: undefined,
  strictCostCap: false,
  allowedCommands: undefined,
  allowedCommandGlobs: undefined,
  reasoningEffort: undefined,
  ...over,
});

const agent = buildDefaultChatAgent(PICKED);
const record: AgentSessionRecord = {
  id: 'sess-reseat',
  agentSlug: agent.id,
  agentSnapshot: agent,
  context: { workingDir: '/workspace', fsScopeTier: 'project' },
  status: 'ended',
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCostMicrocents: 0,
  totalConservativeMicrocents: 0,
  createdAt: ISO,
  updatedAt: ISO,
};

async function originOf(over: Partial<ResolvedChatConfig>, reseated: boolean | undefined) {
  const built = await buildResumedChatSession({
    ...(reseated === undefined ? {} : { reseated }),
    requestContext: 'none',
    instructions: noInstructions,
    chat: chat(over),
    record,
    messages: [],
    now: () => Date.parse(ISO),
    providers: scriptedResolver([textTurn('continued')]),
    toolHost: {},
  });
  try {
    return built.modelOrigin;
  } finally {
    await built.closeMcp?.();
  }
}

// What the chat was started with: the global default is ANOTHER model than the one just picked.
const STARTED_WITH = { defaultModel: START_DEFAULT, defaultModelSource: 'global' } as const;

describe('a reseated chat’s model origin, as the builder records it', () => {
  it('is the operator’s: the person picked it in /models, whatever the chat started with', async () => {
    expect(await originOf(STARTED_WITH, true)).toBe('operator');
    expect(
      await originOf({ defaultModel: START_DEFAULT, defaultModelSource: 'project' }, true),
    ).toBe('operator');
    expect(await originOf({}, true)).toBe('operator');
  });

  it('is what it was for a plain resume: the same chat, not reseated, reads the stricter rule', async () => {
    expect(await originOf(STARTED_WITH, undefined)).toBe('repository');
    expect(await originOf(STARTED_WITH, false)).toBe('repository');
  });
});

describe('the rule itself', () => {
  const builtIn = { id: agent.id, model: PICKED };

  it('reads a reseat as the operator’s only for the built-in agent: an authored agent’s model stays the repository’s', () => {
    expect(modelOriginOf(builtIn, STARTED_WITH, 'reseat')).toBe('operator');
    expect(modelOriginOf({ id: 'my-agent', model: PICKED }, STARTED_WITH, 'reseat')).toBe(
      'repository',
    );
  });
});
