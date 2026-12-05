import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

import {
  cost,
  estimateRequestTokens,
  estimateTextTokens,
  type LlmMessage,
  type LlmProvider,
  type LlmRequest,
  type StreamChunk,
} from '@relavium/llm';
import { AgentSchema, SessionContextSchema, type Agent } from '@relavium/shared';
import { expect, it } from 'vitest';

import type { ToolDef, ToolRegistry, ToolResultPart } from '../tools/types.js';
import { markUntrusted } from '../tools/untrusted.js';
import { AgentSession, type AgentSessionParams } from './agent-session.js';
import { createAbortController } from './execution-host.js';
import {
  noRequestContext,
  renderTail,
  snapshotRequestContext,
  type RequestContextSource,
} from './request-context.js';
import { buildTurnMessages } from './turn-messages.js';
import {
  KNOWN_EMPTY_RECEIPTS,
  RECEIPT_BLOCK_OPENING,
  RECEIPT_LIMITS,
  RECEIPT_NOTICE_LEGEND,
  RECEIPT_NOTICE_INCOMPLETE,
} from './turn-receipts.js';
import {
  measureProviderPrefix,
  RequestPrefixCacheSimulator,
  type MarkerPolicy,
} from '../../test-support/request-prefix-cache.js';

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

interface Scenario {
  readonly label: string;
  readonly memory?: Agent['memory'];
  readonly afterTwoTurns?: 'resume' | 'pause' | 'compact';
  readonly saturateReceipts?: true;
  readonly notesChange?: true;
  readonly seedTurns?: number;
}

const SCENARIOS: readonly Scenario[] = [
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

async function measureBaseline(scenario: Scenario, arm: 'A' | 'B' = 'A') {
  const requests: LlmRequest[] = [];
  const requestTurns: number[] = [];
  const expectedCacheUsage: { read: number; written: number }[] = [];
  const recordedCacheUsage: { read: number | undefined; written: number | undefined }[] = [];
  let simulatedTime = 0;
  const accountingCache =
    arm === 'A' ? undefined : new RequestPrefixCacheSimulator(2_048, () => simulatedTime);
  const preSend: number[] = [];
  const firstToken: number[] = [];
  const turnDone: number[] = [];
  const captureTime: number[] = [];
  let accepted = 0;
  let requestsThisTurn = 0;
  let firstTokenSeen = false;
  let attempts = 0;
  let effectTurn = 0;
  let minute = 0;
  let activeTurn = 0;
  let captures = 0;
  let compactions = 0;
  let accumulatedCost = 0;
  let resumed = false;
  const region = 'Synthetic workspace context. '.repeat(42);
  const source: RequestContextSource = ({ operation }) => {
    captures += 1;
    const frame = resumed ? region + 'New synthetic capture after resume.' : region;
    const sections = [frame];
    if (scenario.notesChange === true)
      sections.push(`Notes fixture version ${activeTurn < 3 ? 'one' : 'two'}.`);
    const sectionTokens = sections.map(estimateTextTokens);
    const context = {
      sections: sections.map(markUntrusted),
      sectionTokens,
      stableCount: 1,
      tokens: sectionTokens.reduce((sum, value) => sum + value, 0),
    };
    if (operation === 'idle') return context;
    captureTime.push((performance.now() - accepted) * 1_000);
    return {
      ...context,
      tail: {
        date: '2026-11-30',
        weekday: 'Monday',
        time: '14:' + String(minute).padStart(2, '0'),
        utcOffset: '+00:00',
        timeZone: 'UTC',
      },
    };
  };
  const repliesByTurn =
    scenario.saturateReceipts === true
      ? REPLIES.map((turn, index): StreamChunk[][] => {
          const requests: StreamChunk[] = [];
          const batchSize = RECEIPT_LIMITS.turnRecords / 2;
          for (let item = 0; item < batchSize; item++) {
            const id = `receipts-${index}-${item}`;
            requests.push(
              { type: 'tool_call_start', id, name: 'fixture_read' },
              { type: 'tool_call_end', id },
            );
          }
          requests.push({ type: 'stop', stopReason: 'tool_use', usage: USAGE });
          return [requests, turn.at(-1) ?? []];
        })
      : REPLIES;
  const script = repliesByTurn.flat();
  if (scenario.afterTwoTurns === 'compact') {
    script.splice(2, 0, [
      { type: 'text_delta', text: 'Synthetic summary of the first exchange.' },
      { type: 'stop', stopReason: 'stop', usage: USAGE },
    ]);
  }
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
      if (scenario.afterTwoTurns === 'pause' && requests.length === 2) simulatedTime += 300_000;
      requests.push(request);
      requestTurns.push(activeTurn);
      if (requestsThisTurn === 0) preSend.push((performance.now() - accepted) * 1_000);
      requestsThisTurn += 1;
      const usage =
        request.cache?.enabled === true ? accountingCache?.observe(request, 'full') : undefined;
      simulatedTime += 1_000;
      if (usage === undefined) return replay(chunks);
      expectedCacheUsage.push({ read: usage.read, written: usage.written });
      return replay(
        chunks.map((chunk) =>
          chunk.type === 'stop' && chunk.usage.kind === 'complete'
            ? {
                ...chunk,
                usage: {
                  kind: 'complete',
                  usage: {
                    ...chunk.usage.usage,
                    inputTokens: usage.input,
                    cacheReadTokens: usage.read,
                    cacheWriteTokens: usage.written,
                  },
                },
              }
            : chunk,
        ),
      );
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
  const params: AgentSessionParams = {
    sessionId: 'request-baseline',
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
    deps: {
      tools: TOOLS,
      registry,
      resolveProvider: () => provider,
      requestContext: arm === 'B' ? source : noRequestContext,
      ...(arm === 'B' ? { promptCache: { enabled: true } } : {}),
      ...(scenario.seedTurns === undefined ? {} : { maxTurns: scenario.seedTurns + 20 }),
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
        if (event.type === 'session:compacted') compactions += 1;
        if (event.type === 'cost:updated') {
          accumulatedCost = event.cumulativeCostMicrocents;
          if (event.cacheReadTokens !== undefined || event.cacheWriteTokens !== undefined)
            recordedCacheUsage.push({
              read: event.cacheReadTokens,
              written: event.cacheWriteTokens,
            });
        }
      },
    },
  };
  let session: AgentSession;
  if (scenario.seedTurns === undefined) {
    session = new AgentSession(params);
    session.start();
  } else {
    const turns = Array.from({ length: scenario.seedTurns }, (_, index) => index);
    session = AgentSession.resume(params, {
      messages: turns.flatMap((index): LlmMessage[] => [
        {
          role: 'user',
          content: [{ type: 'text', text: `Existing question ${index}. `.repeat(12) }],
        },
        {
          role: 'assistant',
          content: [{ type: 'text', text: `Existing answer ${index}. `.repeat(15) }],
        },
      ]),
      completedTurnSpans: turns.map((index) => ({
        start: 2 * index,
        end: 2 * index + 2,
        receipts: KNOWN_EMPTY_RECEIPTS,
      })),
      turnCount: scenario.seedTurns,
      cumulativeCostMicrocents: 0,
      conservativeCostMicrocents: 0,
    });
  }
  for (const [index, replies] of repliesByTurn.entries()) {
    activeTurn = index + 1;
    minute = index + (scenario.afterTwoTurns === 'pause' && index >= 2 ? 6 : 0);
    if (scenario.afterTwoTurns === 'compact' && index === 2) {
      expect(await session.compact()).toMatchObject({ kind: 'compacted' });
    }
    if (scenario.afterTwoTurns === 'resume' && index === 2) {
      session.cancel();
      resumed = true;
      session = AgentSession.resume(params, {
        messages: [1, 2].flatMap((number): LlmMessage[] => [
          { role: 'user', content: [{ type: 'text', text: `Fixture request ${number}.` }] },
          { role: 'assistant', content: [{ type: 'text', text: `Fixture reply ${number}.` }] },
        ]),
        completedTurnSpans: [
          { start: 0, end: 2, receipts: KNOWN_EMPTY_RECEIPTS },
          { start: 2, end: 4, receipts: KNOWN_EMPTY_RECEIPTS },
        ],
        turnCount: 2,
        cumulativeCostMicrocents: accumulatedCost,
        conservativeCostMicrocents: 0,
      });
    }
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
  expect(recordedCacheUsage).toEqual(expectedCacheUsage);
  if (scenario.saturateReceipts !== true) expect(requests.at(-4)?.tools).toHaveLength(1);

  let previous = Buffer.alloc(0);
  const bytes: { system: number; tools: number; region: number; tail: number; history: number }[] =
    [];
  const commonBytes: number[] = [];
  const reuseRatio: number[] = [];
  const tokens: number[] = [];
  const digests: string[] = [];
  let clock = 0;
  const markerPolicies: MarkerPolicy[] = ['none', 'stable', 'full'];
  const cacheSim =
    arm === 'A'
      ? []
      : markerPolicies.map((policy) => ({
          policy,
          simulation: new RequestPrefixCacheSimulator(2_048, () => clock),
          read: [] as number[],
          written: [] as number[],
          net: [] as number[],
          netMicrocents: 0,
        }));
  const throughPreviousInput: number[] = [];
  const providerPrefixes: Array<ReturnType<typeof measureProviderPrefix> & { reason: string }> = [];
  let throughRegion = 0;
  const retainedReceiptBlocks: number[] = [];
  const incompleteReceiptHistory: boolean[] = [];
  let previousReceiptNotice = '';
  for (const [index, request] of requests.entries()) {
    if (scenario.afterTwoTurns === 'pause' && index === 2) clock += 300_000;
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
    let regionSize = 0;
    let tailSize = 0;
    let receiptBlocks = 0;
    let receiptGap = false;
    let receiptNotice = '';
    for (const message of request.messages) {
      for (const part of message.content) {
        if (part.type !== 'text') continue;
        if (part.text.startsWith(region)) regionSize += Buffer.byteLength(part.text);
        if (part.text.includes(RECEIPT_BLOCK_OPENING)) receiptBlocks += 1;
        if (part.text.includes(RECEIPT_NOTICE_INCOMPLETE)) receiptGap = true;
        if (
          part.text.includes(RECEIPT_NOTICE_LEGEND) ||
          part.text.includes(RECEIPT_NOTICE_INCOMPLETE)
        )
          receiptNotice = part.text;
        if (part.text.includes('[Observation recorded by Relavium'))
          tailSize += Buffer.byteLength(part.text);
      }
    }
    retainedReceiptBlocks.push(receiptBlocks);
    incompleteReceiptHistory.push(receiptGap);
    const previousRequest = requests[index - 1];
    const providerPrefix = measureProviderPrefix(previousRequest, request);
    const summarize = request.maxTokens === 4096 || previousRequest?.maxTokens === 4096;
    const sameTurn = requestTurns[index] === requestTurns[index - 1];
    const toolsChanged = request.tools?.length !== previousRequest?.tools?.length;
    const resume = scenario.afterTwoTurns === 'resume' && index === 2;
    const notesChanged = scenario.notesChange === true && !sameTurn && requestTurns[index] === 3;
    const receiptNoticeChanged = receiptNotice !== previousReceiptNotice;
    previousReceiptNotice = receiptNotice;
    if (arm === 'B' && sameTurn && !summarize && previousRequest !== undefined)
      expect(providerPrefix.sharedTokens).toBe(providerPrefix.previousTokens);
    if (
      arm === 'B' &&
      !sameTurn &&
      !summarize &&
      !resume &&
      !notesChanged &&
      !toolsChanged &&
      !receiptNoticeChanged &&
      !receiptGap &&
      scenario.memory === undefined &&
      providerPrefix.previousTurnBoundary > 0
    )
      expect(
        providerPrefix.sharedTokens,
        `${scenario.label} request ${index + 1} after turn ${requestTurns[index - 1]}`,
      ).toBeGreaterThanOrEqual(providerPrefix.previousTurnBoundary);
    const causes = [
      [previousRequest === undefined, 'first request'],
      [summarize, 'compaction'],
      [resume, 'context rebuilt on resume'],
      [notesChanged, 'Notes changed'],
      [toolsChanged, 'advertised tools'],
      [receiptNoticeChanged, 'receipt notice'],
      [sameTurn, 'tool round'],
      [receiptGap, 'receipt limit'],
      [scenario.memory?.type === 'window', 'memory window'],
      [scenario.memory?.type === 'none', 'memoryless turn'],
    ] as const;
    const reason = causes.find(([applies]) => applies)?.[1] ?? 'new turn';
    providerPrefixes.push({ ...providerPrefix, reason });
    bytes.push({
      system: Buffer.byteLength(prompt.system ?? ''),
      tools: Buffer.byteLength(JSON.stringify(prompt.tools ?? [])),
      region: regionSize,
      tail: tailSize,
      history: Buffer.byteLength(JSON.stringify(prompt.messages)) - regionSize - tailSize,
    });
    if (clock < 3 * 1_000) {
      const segmentCount = request.messages.at(-1)?.content.length ?? 0;
      const throughInput = {
        ...request,
        messages: request.messages.map((message, index) =>
          index === request.messages.length - 1 && segmentCount > 1
            ? { ...message, content: message.content.slice(0, -1) }
            : message,
        ),
      };
      throughPreviousInput.push(
        new RequestPrefixCacheSimulator(0, () => clock).observe(throughInput, 'none').input,
      );
    }
    if (index === 0) {
      const prefix: LlmRequest = {
        ...request,
        messages: [{ role: 'user', content: [{ type: 'text', text: region }] }],
      };
      throughRegion = new RequestPrefixCacheSimulator(0, () => clock).observe(prefix, 'none').input;
    }
    for (const entry of cacheSim) {
      const { read, written, input } = entry.simulation.observe(request, entry.policy);
      entry.read.push(read);
      entry.written.push(written);
      entry.net.push(input);
      const allInput = cost(request.model, {
        inputTokens: input + read + written,
        outputTokens: 0,
      });
      const partitioned = cost(request.model, {
        inputTokens: input,
        outputTokens: 0,
        cacheReadTokens: read,
        cacheWriteTokens: written,
      });
      entry.netMicrocents += allInput.microcents - partitioned.microcents;
    }
    clock += 1_000;
  }
  return {
    scenario: scenario.label,
    counts: { requests: requests.length, attempts, captures, compactions },
    bytes,
    tokens,
    commonBytes,
    reuseRatio,
    digests,
    throughPreviousInput,
    providerPrefixes,
    throughRegion,
    retainedReceiptBlocks,
    incompleteReceiptHistory,
    preSend,
    cacheSim: cacheSim.map(({ policy, read, written, net, netMicrocents }) => ({
      policy,
      read,
      written,
      net,
      netMicrocents,
    })),
    phaseMicros: {
      preSend: percentiles(preSend),
      firstToken: percentiles(firstToken),
      turnDone: percentiles(turnDone),
      captured: captureTime.length === 0 ? null : percentiles(captureTime),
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

const timingsPath = process.env['RELAVIUM_LONG_HISTORY_REPORT'];
it.skipIf(timingsPath === undefined)(
  'records paired pre-send timings over 100 retained turns',
  async () => {
    if (timingsPath === undefined) throw new Error('A report destination is required');
    const scenario = { label: 'history-100', seedTurns: 100 };
    const samples: Record<'A' | 'B', number[]> = { A: [], B: [] };
    for (const arm of ['A', 'B'] as const) await measureBaseline(scenario, arm);
    for (let index = 0; index < 20; index++) {
      const order = index % 2 === 0 ? (['A', 'B'] as const) : (['B', 'A'] as const);
      for (const arm of order) samples[arm].push(...(await measureBaseline(scenario, arm)).preSend);
    }
    const a = percentiles(samples.A);
    const b = percentiles(samples.B);
    const paired = percentiles(samples.B.map((sample, index) => sample - (samples.A[index] ?? 0)));
    const pending: LlmMessage = {
      role: 'user',
      content: [{ type: 'text', text: 'Synthetic question for a pure projection.' }],
    };
    const text = 'Existing memoised frame. '.repeat(42);
    const tokens = estimateTextTokens(text);
    const capture = {
      sections: [markUntrusted(text)],
      sectionTokens: [tokens],
      stableCount: 1,
      tokens,
      tail: {
        date: '2026-11-30',
        weekday: 'Monday',
        time: '12:00',
        utcOffset: '+00:00',
        timeZone: 'UTC',
      },
    } as const;
    const pureProjection = () => {
      const snapshot = snapshotRequestContext(capture);
      const tail = renderTail(capture.tail);
      return buildTurnMessages(undefined, [pending], {
        completedTurnSpans: [],
        pendingUser: pending,
        region: { parts: snapshot.sections, markIndex: 0 },
        ...(tail === undefined ? {} : { pendingSuffix: [tail] }),
        markPendingText: true,
      });
    };
    for (let index = 0; index < 100; index++) pureProjection();
    const pure = percentiles(
      Array.from({ length: 1_000 }, () => {
        const start = performance.now();
        pureProjection();
        return (performance.now() - start) * 1_000;
      }),
    );
    await writeFile(
      timingsPath,
      JSON.stringify({ samples: samples.A.length, a, b, paired, pureSamples: 1_000, pure }) + '\n',
    );
  },
  30_000,
);

it('simulates exactly one history cache miss when Notes change after an unchanged stable block', async () => {
  const report = await measureBaseline({ label: 'notes change', notesChange: true }, 'B');
  const full = report.cacheSim.find(({ policy }) => policy === 'full');
  if (full === undefined) throw new Error('The full cache policy is required');
  expect(report.providerPrefixes.filter(({ reason }) => reason === 'Notes changed')).toHaveLength(
    1,
  );
  expect(full.read[1]).toBeGreaterThan(report.throughRegion);
  expect(full.read[2]).toBe(report.throughRegion);
  expect(full.written[2]).toBeGreaterThan(0);
  expect(full.read[3]).toBeGreaterThan(report.throughRegion);
});

it('simulates stable and history reads for the first three real session requests', async () => {
  const cases = [];
  for (const scenario of SCENARIOS) {
    const report = await measureBaseline(scenario, 'B');
    cases.push(report);
    const [noCache, stable, full] = report.cacheSim;
    if (noCache === undefined || stable === undefined || full === undefined)
      throw new Error('All marker policies are required');
    expect(noCache.read.every((tokens) => tokens === 0)).toBe(true);
    if (scenario.memory?.type === 'none') {
      expect(report.counts.captures).toBe(0);
      expect(full.written.every((tokens) => tokens === 0)).toBe(true);
      expect(report.bytes.every(({ region, tail }) => region === 0 && tail === 0)).toBe(true);
      continue;
    }
    expect(report.counts.captures).toBe(12);
    // The test deadline catches a stalled harness. Report the distribution for isolated A/B
    // comparison separately because worker scheduling dominates individual samples in a full run.
    expect(stable.read[1]).toBeGreaterThanOrEqual(report.throughRegion * 0.9);
    expect(full.read[2]).toBeGreaterThanOrEqual((report.throughPreviousInput[1] ?? Infinity) * 0.9);
    expect(full.read[2]).toBeGreaterThan(stable.read[2] ?? Infinity);
    const firstReceiptNotice = report.providerPrefixes.findIndex(
      ({ reason }) => reason === 'receipt notice',
    );
    if (firstReceiptNotice >= 0)
      expect(full.read[firstReceiptNotice]).toBeGreaterThanOrEqual(report.throughRegion * 0.9);
  }
  for (const afterTwoTurns of ['pause', 'resume'] as const) {
    const report = await measureBaseline({ label: afterTwoTurns, afterTwoTurns }, 'B');
    cases.push(report);
    const full = report.cacheSim.find(({ policy }) => policy === 'full');
    expect(full?.read[1]).toBeGreaterThan(0);
    expect(full?.read[2]).toBe(0);
    expect(full?.written[2]).toBeGreaterThan(0);
    expect(full?.read[3]).toBeGreaterThan(0);
  }
  const compacted = await measureBaseline({ label: 'compaction', afterTwoTurns: 'compact' }, 'B');
  cases.push(compacted);
  expect(compacted.counts).toEqual({ requests: 16, attempts: 16, captures: 13, compactions: 1 });
  expect(compacted.bytes[2]).toMatchObject({ region: 0, tail: 0 });
  expect(compacted.cacheSim.find(({ policy }) => policy === 'full')?.read[3]).toBeGreaterThan(0);

  const receipts = await measureBaseline({ label: 'receipts', saturateReceipts: true }, 'B');
  cases.push(receipts);
  expect(receipts.counts).toEqual({ requests: 24, attempts: 24, captures: 12, compactions: 0 });
  expect(receipts.retainedReceiptBlocks.at(-1)).toBeLessThan(11);
  expect(receipts.incompleteReceiptHistory.at(-1)).toBe(true);
  const path = process.env['RELAVIUM_CONTEXT_REPORT'];
  if (path !== undefined && path !== '') {
    await writeFile(path, JSON.stringify({ schema: 1, arm: 'B', cases }, null, 2) + '\n');
  }
});
