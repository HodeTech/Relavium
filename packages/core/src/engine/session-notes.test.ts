import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import type { NotesToolTurn } from '../notes/tools.js';
import { BUILTIN_TOOLS } from '../tools/builtins.js';
import { createToolRegistry } from '../tools/registry.js';

import { AgentSession, type SessionStreamEvent } from './agent-session.js';
import { DEFAULT_AGENT_TURN_LIMITS } from './agent-turn.js';
import { createAbortController } from './execution-host.js';
import { noRequestContext, type RequestContextSource } from './request-context.js';
import { markUntrusted } from '../tools/untrusted.js';

const INPUT = 'NOTE-INPUT-private-b7';
const OUTPUT = 'NOTE-OUTPUT-private-b9';
const usage = { kind: 'complete' as const, usage: { inputTokens: 5, outputTokens: 3 } };
const agent = AgentSchema.parse({
  id: 'notes-fixture',
  model: 'claude-opus-4-8',
  provider: 'anthropic',
  system_prompt: 'Work independently.',
  tools: ['propose_note', 'recall_note'],
});

const script: StreamChunk[] = [
  { type: 'tool_call_start', id: 'read', name: 'recall_note' },
  { type: 'tool_call_delta', id: 'read', argsJsonDelta: JSON.stringify({ query: INPUT }) },
  { type: 'tool_call_end', id: 'read' },
  { type: 'tool_call_start', id: 'bad', name: 'propose_note' },
  { type: 'tool_call_delta', id: 'bad', argsJsonDelta: JSON.stringify({ wrong: INPUT }) },
  { type: 'tool_call_end', id: 'bad' },
  { type: 'stop', stopReason: 'tool_use', usage },
];

function rig(
  delegates: NotesToolTurn,
  memoryless = false,
  errorEcho?: string,
  context: RequestContextSource = noRequestContext,
  requireContext = false,
  window = 1_000_000,
) {
  const events: SessionStreamEvent[] = [];
  const requests: LlmRequest[] = [];
  const provider: LlmProvider = {
    id: 'anthropic',
    supports: {
      tools: true,
      streaming: true,
      parallelToolCalls: true,
      vision: false,
      promptCache: false,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
    generate: () => {
      throw new Error('Unexpected provider request.');
    },
    stream: async function* (request) {
      await Promise.resolve();
      requests.push(request);
      if (requests.length === 1 && request.tools?.some(({ name }) => name === 'recall_note'))
        yield* script;
      else if (errorEcho !== undefined)
        yield {
          type: 'error',
          error: {
            kind: 'bad_request',
            provider: 'anthropic',
            message: errorEcho,
            retryable: false,
          },
        };
      else {
        yield { type: 'text_delta', text: 'Done.' };
        yield { type: 'stop', stopReason: 'stop', usage };
      }
    },
    contextLimit: () => window,
    managesOwnContext: () => false,
    estimateTokens: () => 0,
  };
  let key = 0;
  const session = new AgentSession({
    sessionId: 'notes-test',
    agentRef: agent.id,
    agent: memoryless ? { ...agent, memory: { type: 'none' } } : agent,
    context: SessionContextSchema.parse({
      workingDir: '/workspace/notes-fixture',
      fsScopeTier: 'project',
    }),
    deps: {
      resolveProvider: () => provider,
      registry: createToolRegistry({ tools: BUILTIN_TOOLS, host: {} }),
      tools: BUILTIN_TOOLS,
      limits: DEFAULT_AGENT_TURN_LIMITS,
      requestContext: context,
      ...(requireContext ? { requiresRequestContext: () => true } : {}),
      reserveEffectTurnKey: () => ++key,
      keyFor: () => 'inert-fixture-key',
      sleep: () => Promise.resolve(),
      newAbortController: createAbortController,
      emit: (event) => {
        events.push(event);
      },
      notes: { beginTurn: () => delegates },
    },
  });
  session.start();
  return { session, requests, events };
}

describe('Notes at the session boundary', () => {
  it('allows lookup within the active model turn and keeps direct payloads out of events and later requests', async () => {
    const admit = vi.fn(() => true);
    const propose = vi.fn(() => 'inbox' as const);
    const recall = vi.fn(() => OUTPUT);
    const { session, requests, events } = rig({
      noteProposal: { admit, propose },
      noteRecall: recall,
    });
    await session.sendMessage('Use the Notes tools.');
    expect(requests[0]?.tools?.map(({ name }) => name).sort()).toEqual([
      'propose_note',
      'recall_note',
    ]);
    expect(admit).toHaveBeenCalledOnce();
    expect(propose).not.toHaveBeenCalled();
    expect(recall).toHaveBeenCalledExactlyOnceWith({ query: INPUT });
    expect(JSON.stringify(requests[1])).toContain(OUTPUT);
    expect(JSON.stringify(requests[1])).toContain('too short, too long or not plain text');
    const saved = JSON.stringify(events);
    expect(saved).not.toContain(INPUT);
    expect(saved).not.toContain(OUTPUT);
    expect(saved).toContain('Notes lookup');
    expect(saved).toContain('Notes proposal');
    await session.sendMessage('Do another task.');
    expect(JSON.stringify(requests[2])).not.toContain(INPUT);
    expect(JSON.stringify(requests[2])).not.toContain(OUTPUT);
  });

  it('gates lookup and proposal independently and withholds both for memory:none', async () => {
    const noteRecall = vi.fn(() => OUTPUT);
    const one = rig({ noteRecall });
    const none = rig(
      { noteRecall, noteProposal: { admit: () => true, propose: () => 'shape' } },
      true,
    );
    await one.session.sendMessage('Use the Notes tools.');
    await none.session.sendMessage('Use the Notes tools.');
    expect(one.requests[0]?.tools?.map(({ name }) => name)).toEqual(['recall_note']);
    expect(none.requests[0]?.tools).toBeUndefined();
  });

  it('keeps a provider diagnostic that echoes the same-turn lookup out of session events', async () => {
    const { session, requests, events } = rig(
      {
        noteRecall: () => OUTPUT,
        noteProposal: { admit: () => true, propose: () => 'inbox' },
      },
      false,
      OUTPUT,
    );
    await session.sendMessage('Look up a note.');
    expect(JSON.stringify(requests[1])).toContain(OUTPUT);
    expect(JSON.stringify(events)).not.toContain(OUTPUT);
    expect(events.find(({ type }) => type === 'session:turn_completed')).toMatchObject({
      error: { message: 'The model provider could not complete this request.', retryable: false },
    });
  });

  it('withholds echoed private context even when no Notes tool is offered', async () => {
    const region = 'Provider error fixture containing a private context statement.';
    const { session, requests, events } = rig({}, false, region, () => ({
      sections: [markUntrusted(region)],
      sectionTokens: [12],
      stableCount: 0,
      tokens: 12,
      privateContext: true,
    }));
    await session.sendMessage('Continue.');
    expect(requests[0]?.tools).toBeUndefined();
    expect(JSON.stringify(requests[0])).toContain(region);
    expect(JSON.stringify(events)).not.toContain(region);
    expect(events.find(({ type }) => type === 'session:turn_completed')).toMatchObject({
      error: { message: 'The model provider could not complete this request.', retryable: false },
    });
  });

  it('keeps a fixed overflow hint when private provider prose is withheld', async () => {
    const region = 'Synthetic private context statement.';
    const { session, events } = rig({}, false, `prompt is too long: ${region}`, () => ({
      sections: [markUntrusted(region)],
      sectionTokens: [8],
      stableCount: 0,
      tokens: 8,
      privateContext: true,
    }));
    await session.sendMessage('Continue.');
    expect(JSON.stringify(events)).not.toContain(region);
    expect(events.find(({ type }) => type === 'session:turn_completed')).toMatchObject({
      error: { code: 'validation', message: 'The request may exceed the model context window.' },
    });
  });

  it('does not send a submission whose explicitly requested context is absent', async () => {
    const { session, requests, events } = rig(
      {},
      false,
      undefined,
      () => ({ sections: [], sectionTokens: [], tokens: 0, stableCount: 0 }),
      true,
    );
    await session.sendMessage('This action requires the selected context.');
    expect(requests).toEqual([]);
    expect(events.find(({ type }) => type === 'session:turn_completed')).toMatchObject({
      error: {
        code: 'validation',
        message: 'The requested context does not fit. No message was sent.',
      },
    });
  });

  it('checks the complete first request even when the explicitly requested frame fits its region', async () => {
    const { session, requests, events } = rig(
      {},
      false,
      undefined,
      () => ({
        sections: [markUntrusted('Release checklist. '.repeat(70))],
        sectionTokens: [350],
        tokens: 350,
        stableCount: 0,
        requiredContext: true,
      }),
      true,
      2_048,
    );
    await session.sendMessage('Review these arguments. '.repeat(310));
    expect(requests).toEqual([]);
    expect(events.find(({ type }) => type === 'session:turn_completed')).toMatchObject({
      error: {
        code: 'validation',
        message: 'The requested context does not fit. No message was sent.',
      },
    });
  });
});
