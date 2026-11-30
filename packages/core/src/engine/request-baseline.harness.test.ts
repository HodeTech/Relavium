import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

import {
  estimateRequestTokens,
  type LlmProvider,
  type LlmRequest,
  type StreamChunk,
} from '@relavium/llm';
import { AgentSchema, SessionContextSchema, type Agent } from '@relavium/shared';
import { expect, it } from 'vitest';

import type { ToolDef, ToolRegistry, ToolResultPart } from '../tools/types.js';
import { markUntrusted } from '../tools/untrusted.js';
import { AgentSession } from './agent-session.js';
import { createAbortController } from './execution-host.js';

const USAGE = { kind: 'complete', usage: { inputTokens: 100, outputTokens: 20 } } as const;
const TOOL_IDS = ['fixture_read', ...Array.from({ length: 9 }, (_, index) => `fixture_${index}`)];
const TOOL_OUTPUT = 'Counted synthetic tool output. '.repeat(256);
const TOOLS: ToolDef[] = TOOL_IDS.map((id) => ({
  id,
  source: 'builtin',
  description: `${id}. ${'Synthetic tool description for the baseline. '.repeat(27)}`,
  parseArgs: (args) => args,
  llmVisibleParams: { type: 'object' },
  policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
  dispatch: () => Promise.reject(new Error('Use the baseline registry')),
}));

const registry: ToolRegistry = {
  has: (id) => TOOL_IDS.includes(id),
  list: () => TOOL_IDS.slice(),
  dispatch: (call) => {
    if (call.name !== 'fixture_read') return Promise.reject(new Error('Unexpected fixture tool'));
    const result: ToolResultPart = {
      type: 'tool_result',
      toolCallId: call.id,
      result: TOOL_OUTPUT,
    };
    return Promise.resolve({
      output: TOOL_OUTPUT,
      mediaAttachments: markUntrusted([]),
      toolResult: markUntrusted(result),
      truncated: false,
      events: {
        call: { toolId: call.name, toolInput: {} },
        result: { toolId: call.name, success: true, outputSummary: 'Fixture result' },
      },
    });
  },
};

const SCENARIOS: readonly { label: string; memory?: Agent['memory'] }[] = [
  { label: 's-12turn' },
  { label: 's-none', memory: { type: 'none' } },
  { label: 's-window3', memory: { type: 'window', window_size: 3 } },
];

const REPLIES = Array.from({ length: 12 }, (_, index): StreamChunk[][] => {
  const toolRounds = index === 3 ? 2 : index === 5 ? 1 : 0;
  const calls = Array.from({ length: toolRounds }, (_, round): StreamChunk[] => {
    const id = `baseline-${index}-${round}`;
    return [
      { type: 'tool_call_start', id, name: 'fixture_read' },
      { type: 'tool_call_end', id },
      { type: 'stop', stopReason: 'tool_use', usage: USAGE },
    ];
  });
  return [
    ...calls,
    [
      { type: 'text_delta', text: `Fixture reply ${index + 1}.` },
      { type: 'stop', stopReason: 'stop', usage: USAGE },
    ],
  ];
});

async function* replay(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  await Promise.resolve();
  yield* chunks;
}

function commonPrefixBytes(left: Buffer, right: Buffer): number {
  let index = 0;
  while (index < left.length && index < right.length && left[index] === right[index]) index += 1;
  return index;
}

function percentiles(samples: readonly number[]): { p50: number; p95: number } {
  const sorted = [...samples].sort((left, right) => left - right);
  const at = (fraction: number): number =>
    Math.round(sorted[Math.ceil(sorted.length * fraction) - 1] ?? 0);
  return { p50: at(0.5), p95: at(0.95) };
}

async function measureBaseline(scenario: (typeof SCENARIOS)[number]) {
  const requests: LlmRequest[] = [];
  const preSend: number[] = [];
  const firstToken: number[] = [];
  const turnDone: number[] = [];
  let accepted = 0;
  let requestsThisTurn = 0;
  let firstTokenSeen = false;
  let attempts = 0;
  let effectTurn = 0;
  const script = REPLIES.flat();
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
      throw new Error('Baseline only supports scripted streams');
    },
    stream: (request) => {
      const chunks = script[requests.length];
      if (chunks === undefined) throw new Error('Unexpected request beyond the baseline script');
      requests.push(request);
      if (requestsThisTurn === 0) preSend.push((performance.now() - accepted) * 1_000);
      requestsThisTurn += 1;
      return replay(chunks);
    },
    contextLimit: () => 1_000_000,
  };
  const agent = AgentSchema.parse({
    id: 'request-baseline',
    model: 'claude-opus-4-8',
    provider: 'anthropic',
    system_prompt: 'Synthetic baseline context. '.repeat(820),
    tools: TOOL_IDS,
    ...(scenario.memory === undefined ? {} : { memory: scenario.memory }),
  });
  const session = new AgentSession({
    sessionId: 'request-baseline',
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
    deps: {
      tools: TOOLS,
      registry,
      resolveProvider: () => provider,
      reserveEffectTurnKey: () => ++effectTurn,
      keyFor: () => 'fixture-key',
      sleep: () => Promise.resolve(),
      newAbortController: createAbortController,
      preEgress: () => {
        attempts += 1;
      },
      emit: (event) => {
        if (event.type === 'agent:token' && !firstTokenSeen) {
          firstTokenSeen = true;
          firstToken.push((performance.now() - accepted) * 1_000);
        }
        if (event.type === 'session:turn_completed')
          turnDone.push((performance.now() - accepted) * 1_000);
      },
    },
  });
  session.start();
  for (const [index, replies] of REPLIES.entries()) {
    if (index === 8) session.setTurnPolicy({ advertise: (id) => id === 'fixture_read' });
    if (index === 9) session.setTurnPolicy(undefined);
    requestsThisTurn = 0;
    firstTokenSeen = false;
    accepted = performance.now();
    await session.sendMessage(`Fixture request ${index + 1}.`);
    expect(requestsThisTurn).toBe(replies.length);
  }
  session.cancel();
  expect(preSend).toHaveLength(12);
  expect(firstToken).toHaveLength(12);
  expect(turnDone).toHaveLength(12);
  expect(requests).toHaveLength(script.length);
  expect(attempts).toBe(script.length);
  expect(requests.at(-4)?.tools).toHaveLength(1);

  let previous = Buffer.alloc(0);
  const bytes: { system: number; tools: number; region: number; tail: number; history: number }[] =
    [];
  const commonBytes: number[] = [];
  const reuseRatio: number[] = [];
  const tokens: number[] = [];
  const digests: string[] = [];
  for (const request of requests) {
    const prompt = { ...request };
    delete prompt.signal;
    delete prompt.preparedOutputCaps;
    const owned = Buffer.from(JSON.stringify(prompt));
    const common = commonPrefixBytes(previous, owned);
    commonBytes.push(common);
    reuseRatio.push(previous.length === 0 ? 0 : common / previous.length);
    previous = owned;
    digests.push(createHash('sha256').update(owned).digest('hex'));
    tokens.push(estimateRequestTokens({ ...prompt, system: prompt.system ?? '' }));
    bytes.push({
      system: Buffer.byteLength(prompt.system ?? ''),
      tools: Buffer.byteLength(JSON.stringify(prompt.tools ?? [])),
      region: 0,
      tail: 0,
      history: Buffer.byteLength(JSON.stringify(prompt.messages)),
    });
  }
  return {
    scenario: scenario.label,
    counts: { requests: requests.length, attempts, captures: 0, compactions: 0 },
    bytes,
    tokens,
    commonBytes,
    reuseRatio,
    digests,
    phaseMicros: {
      preSend: percentiles(preSend),
      firstToken: percentiles(firstToken),
      turnDone: percentiles(turnDone),
    },
  };
}

it('pins the pre-U1 requests and the expected counts through the session entry point', async () => {
  const cases = [];
  for (const scenario of SCENARIOS) cases.push(await measureBaseline(scenario));
  const reportPath = process.env['RELAVIUM_BASELINE_REPORT'];
  if (reportPath !== undefined && reportPath !== '') {
    const report = { schema: 1, arm: 'A', policy: 'none', cases };
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  const stable = cases.map(({ scenario, counts, digests }) => ({ scenario, counts, digests }));
  await expect(`${JSON.stringify(stable, null, 2)}\n`).toMatchFileSnapshot(
    './fixtures/request-baseline.expected.json',
  );
});
