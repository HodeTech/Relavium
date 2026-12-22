import type { AgentSessionRecord, SessionMessage } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import type { ResolvedChatConfig } from '../config/resolve.js';
import { noInstructions } from '../instructions/options.js';
import { buildDefaultChatAgent } from './default-agent.js';
import { buildChatSession, buildResumedChatSession } from './session-host.js';
import { scriptedResolver, textTurn } from './test-support.js';

/**
 * Where a session’s model came from, as each builder records it
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 9): a fresh chat
 * reads the layers it was built from; a RESUMED chat keeps the model it was saved with, so it is the operator’s only when their own global config
 * still names that model.
 */
const MODEL = 'claude-sonnet-4-6';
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

const agent = buildDefaultChatAgent(MODEL);
const record: AgentSessionRecord = {
  id: 'sess-origin',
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

async function resumedOrigin(over: Partial<ResolvedChatConfig>) {
  const built = await buildResumedChatSession({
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

async function freshOrigin(over: Partial<ResolvedChatConfig>) {
  const built = await buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: chat(over),
    agentRef: undefined,
    cwd: '/workspace',
    projectConfigDir: undefined,
    now: () => Date.parse(ISO),
    uuid: () => 'sess-origin-fresh',
    providers: scriptedResolver([textTurn('hello')]),
    toolHost: {},
  });
  try {
    return built.modelOrigin;
  } finally {
    await built.closeMcp?.();
  }
}

describe('a resumed chat’s model origin, as the builder records it', () => {
  it('is the operator’s when their global config names the model the chat was saved with', async () => {
    expect(await resumedOrigin({ defaultModel: MODEL, defaultModelSource: 'global' })).toBe(
      'operator',
    );
  });

  it('is the repository’s when no layer is known to have chosen it (a repository default may have gone since)', async () => {
    expect(await resumedOrigin({})).toBe('repository');
    expect(await resumedOrigin({ defaultModelSource: 'none' })).toBe('repository');
  });

  it('is the repository’s when a repository layer names it, and when the global default is another model', async () => {
    expect(await resumedOrigin({ defaultModel: MODEL, defaultModelSource: 'project' })).toBe(
      'repository',
    );
    expect(await resumedOrigin({ defaultModel: 'other', defaultModelSource: 'global' })).toBe(
      'repository',
    );
  });
});

describe('a fresh chat’s model origin, as the builder records it', () => {
  it('is the operator’s when no layer chose the model (the rule for a fresh chat is unchanged)', async () => {
    expect(await freshOrigin({})).toBe('operator');
  });
});

it('discloses a withheld legacy worker reply when resuming a session', async () => {
  const notes: string[] = [];
  const id = 'session-tool:1:0';
  const built = await buildResumedChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: chat(),
    record,
    messages: (
      [
        { role: 'user', content: [{ type: 'text', text: 'Check the worker' }] },
        {
          role: 'assistant',
          content: [{ type: 'tool_call', id, name: 'delegation_status', argsBytes: 31 }],
        },
        {
          role: 'tool',
          content: [{ type: 'tool_result', toolCallId: id, resultBytes: 415, outcome: 'ok' }],
        },
        { role: 'assistant', content: [{ type: 'text', text: 'sensitive answer' }] },
      ] satisfies Pick<SessionMessage, 'role' | 'content'>[]
    ).map((row, sequenceNumber) => ({
      ...row,
      sessionId: record.id,
      id: String(sequenceNumber),
      sequenceNumber,
      timestamp: ISO,
    })),
    now: () => Date.parse(ISO),
    providers: scriptedResolver([textTurn('continued')]),
    toolHost: {},
    onListenerError: (note) => notes.push(note),
  });
  try {
    expect(notes).toEqual([]);
    await built.announceContextLoaded?.();
    await built.announceContextLoaded?.();
    expect(notes.filter((note) => note.includes('earlier worker evidence'))).toHaveLength(1);
    expect(notes.join(' ')).not.toContain('sensitive answer');
  } finally {
    await built.closeMcp?.();
  }
});
