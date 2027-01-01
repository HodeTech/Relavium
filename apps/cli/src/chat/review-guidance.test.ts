import { expect, it, vi } from 'vitest';
import {
  AgentSession,
  BUILTIN_TOOLS,
  markUntrusted,
  createAbortController,
  ReviewRecord,
  checkReviewLimit,
  unwrapUntrusted,
  type SessionStreamEvent,
} from '@relavium/core';
import { estimateTextTokens, ToolDefSchema, type LlmRequest } from '@relavium/llm';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { captureSuppliedReview } from './review-source.js';
import { ReviewReads } from './review-reads.js';
import { projectIncludes } from '../instructions/includes.js';
import { recommendReviewMethod } from './review-method.js';
import { activeBody } from '../skills/active.js';
import { scriptedProvider, textTurn, stop } from './test-support.js';
import { reviewContextPort, captureReviewContext, type ReviewGuidance } from './review-guidance.js';

const method = (description: string, origin = 'project') =>
  activeBody(
    {
      kind: 'skill',
      label: 'limits',
      layer: 'skill',
      path: 'limits',
      rootKey: origin,
      ledgerPath: 'limits/SKILL.md',
      relPath: 'limits/SKILL.md',
      sha256: (origin === 'operator' ? '5' : '1').repeat(64),
      realDigest: (origin === 'operator' ? '6' : '2').repeat(64),
    },
    description,
    4096,
  );
function setup(audience: 'root' | 'review-worker' = 'root') {
  const reader = {};
  let valid = true;
  let remaining = 8;
  const record = new ReviewRecord({
    reader,
    objective: 'Check the local threshold',
    current: () => valid,
    supported: () => true,
    resolve: () => false,
    remaining: () => remaining,
  });
  record.apply(reader, {
    base: 0,
    put: [
      {
        id: 'rule',
        kind: 'refuted',
        text: 'PRIVATE_BOUNDARY',
        sources: [{ member: 'guide', version: 'v1' }],
      },
    ],
    resolved: [],
    next: 'Check 10',
  });
  const body = method('Try values just below, at and above the threshold.');
  const second = method('EXCLUDED_SKILL', 'operator');
  const active = [body, second];
  const host: ReviewGuidance = {
    reader,
    record,
    audience,
    targets: ['guide'],
    active: { projection: () => active },
    enabled: () => true,
    instructions: () => true,
    skills: () => true,
    memory: () => true,
    method: (item) => ({
      body: item,
      audience,
      requiredTools: [],
      readOnly: true,
      description: 'Check duration',
    }),
    authorized: (_, owner) => owner === reader,
    current: () => valid,
    tools: [],
    windowTokens: 32000,
    reservedTokens: 2048,
  };
  const selected = { body, targets: ['guide'], mandatory: true, requiredTools: [] };
  return {
    host,
    body,
    second,
    active,
    selected,
    debit: (n: number) => {
      remaining -= n;
    },
    withdraw: () => {
      valid = false;
    },
  };
}

it('excludes unrelated procedures, missing grants, incomplete methods and mismatched subjects', () => {
  const { host, body, second, selected, active, withdraw } = setup();
  const preview = captureReviewContext(host, [selected]);
  if (preview.state !== 'ready') throw new Error(preview.reason);
  const capture = preview.project(host.reader);
  expect(capture?.privateContext).toBe(true);
  expect(capture?.sections.map(unwrapUntrusted).join(' ')).toContain(body.text);
  expect(JSON.stringify(capture)).not.toContain('EXCLUDED_SKILL');
  expect(preview.project({})).toBeUndefined();
  const check = (change: Partial<ReviewGuidance>) =>
    captureReviewContext({ ...host, ...change }, [selected]).state;
  for (const change of [
    { memory: () => false },
    { skills: () => false },
    { instructions: () => false },
    { enabled: () => false },
    { windowTokens: 2100 },
    { authorized: () => false },
    { active: { projection: () => [second] } },
  ])
    expect(check(change)).toBe('held');
  expect(captureReviewContext(host, [selected, { ...selected, body: second }])).toEqual({
    state: 'held',
    reason: 'conflict',
  });
  expect(captureReviewContext(host, [{ ...selected, targets: ['other'] }]).state).toBe('held');
  expect(captureReviewContext(host, [{ ...selected, requiredTools: ['run_command'] }]).state).toBe(
    'held',
  );
  const cut = { ...body, cut: true };
  active.push(cut);
  expect(captureReviewContext(host, [{ ...selected, body: cut }]).state).toBe('held');
  expect(captureReviewContext(host, [{ ...selected, mandatory: false, body: cut }])).toMatchObject({
    state: 'ready',
    omitted: [{ kind: 'skill', index: 0, reason: 'missing' }],
  });
  active.shift();
  expect(preview.project(host.reader)).toBeUndefined();
  active.unshift(body);
  expect(preview.project(host.reader)).toBeUndefined();
  const renewed = captureReviewContext(host, [selected]);
  withdraw();
  expect(renewed.state === 'ready' && renewed.current()).toBe(false);
});

it.each(['root', 'review-worker'] as const)(
  'checks actual %s requests separately from the answer',
  async (audience) => {
    const relevant = 'Test 9, 10 and 11 before deciding.';
    const irrelevant = 'Check heading capitalization.';
    for (const index of [0, 1, 2, 'none', 'relevant', 'irrelevant'] as const) {
      const { host, selected, active, body: defaultMethod } = setup(audience);
      const clause = 'local duration < 10 s';
      const lines = ['First example', 'Last example'];
      if (typeof index === 'number') lines.splice(index, 0, clause);
      const optional = typeof index === 'string';
      const boundary = method(relevant, 'boundary');
      const headings = method(irrelevant, 'headings');
      const rule = optional
        ? index === 'irrelevant'
          ? headings
          : boundary
        : method(lines.join('\n'));
      if (optional) active.push(boundary, headings);
      else active.push(rule);
      const projection = captureReviewContext(
        host,
        index === 'none' ? [] : [{ ...selected, body: rule, mandatory: !optional }],
      );
      if (projection.state !== 'ready') throw new Error(projection.reason);
      const requests: LlmRequest[] = [];
      const events: SessionStreamEvent[] = [];
      const premise = {
        member: 'guide',
        version: 'v1',
        profile: 'local',
        subject: 'duration',
        unit: 's',
      };
      const responses = [true, false, true, false].map((passes) =>
        textTurn(
          JSON.stringify({ ...premise, threshold: 10, operator: '<', span: clause, passes }),
        ),
      );
      const provider = scriptedProvider(responses, 'anthropic', (q) => requests.push(q));
      const agent = AgentSchema.parse({
        id: 'review',
        provider: provider.id,
        model: 'claude-opus-4-8',
        system_prompt: 'Check the threshold.',
      });
      let key = 0;
      const session = new AgentSession({
        sessionId: 'review',
        agentRef: agent.id,
        agent,
        context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
        deps: {
          resolveProvider: () => provider,
          registry: {
            has: () => false,
            list: () => [],
            dispatch: () => Promise.reject(new Error('Unexpected dispatch')),
          },
          tools: [],
          ...reviewContextPort(projection, host.reader, { ...agent, current: host.current }),
          reserveEffectTurnKey: () => ++key,
          keyFor: () => 'fixture',
          sleep: () => Promise.resolve(),
          newAbortController: createAbortController,
          emit: (event) => events.push(event),
        },
      });
      try {
        session.start();
        for (const [n, question] of [
          'Does 10 pass?',
          'Does 10 pass?',
          '10 sınırı geçer mi?',
          '10 sınırı geçer mi?',
        ].entries()) {
          const start = events.length;
          await session.sendMessage(optional ? clause + '\n' + question : question);
          const end = events.at(-1);
          if (end?.type === 'session:turn_completed') expect(end.error).toBeUndefined();
          expect(end).toMatchObject({
            type: 'session:turn_completed',
            stopReason: 'stop',
          });
          const request = requests[n];
          const messages = JSON.stringify(request?.messages);
          expect(messages).toContain(clause);
          const wire = JSON.stringify(request);
          expect(wire).not.toContain(defaultMethod.text);
          expect(wire.includes(relevant)).toBe(index === 'relevant');
          expect(wire.includes(irrelevant)).toBe(index === 'irrelevant');
          if (index === 'relevant') expect(messages).toContain(relevant);
          if (index === 'irrelevant') expect(messages).toContain(irrelevant);
          expect(JSON.stringify(request?.messages)).toContain('PRIVATE_BOUNDARY');
          expect(JSON.stringify(request)).not.toContain('EXCLUDED_SKILL');
          expect(request?.system).not.toContain('PRIVATE_BOUNDARY');
          const answer: unknown = JSON.parse(
            events
              .slice(start)
              .filter((e) => e.type === 'agent:token')
              .map((e) => e.token)
              .join(''),
          );
          expect(checkReviewLimit({ ...premise, clause }, 10, answer).state).toBe(
            n % 2 === 0 ? 'reversed' : 'verified',
          );
        }
        expect(requests).toHaveLength(4);
        host.record.changed('guide', 'v2');
        expect(projection.project(host.reader)).toBeUndefined();
        await session.sendMessage('Check again');
        expect(events.at(-1)).toMatchObject({
          type: 'session:turn_completed',
          stopReason: 'error',
        });
        expect(requests).toHaveLength(4);
      } finally {
        session.cancel();
        host.record.close();
      }
    }
  },
);

it.each(['root', 'review-worker'] as const)(
  'requires a changed premise before projecting a %s recheck',
  (audience) => {
    const { host, selected, debit } = setup(audience);
    const retry = { ...host, recheck: 'rule' };
    const capture = () => captureReviewContext(retry, [selected]);
    expect(capture().state).toBe('held');
    host.record.changed('guide', 'v1');
    expect(capture().state).toBe('held');
    host.record.changed('guide', 'v2');
    const approved = capture();
    if (approved.state !== 'ready') throw Error(approved.reason);
    expect(approved.project(host.reader)).toBeDefined();
    retry.recheck = 'unrelated';
    expect(approved.project(host.reader)).toBeUndefined();
    expect(capture().state).toBe('held');
    retry.recheck = 'rule';
    expect(approved.project(host.reader)).toBeUndefined();
    debit(8);
    expect(capture().state).toBe('held');
  },
);

it('holds incomplete active companions and excludes a nested local instruction', () => {
  const { host, body, selected, active } = setup();
  const projection = projectIncludes(
    {
      source: { ...body, depth: 0 },
      lines: ['@include exceptions.md'],
      includes: new Map([[0, 'not found']]),
    },
    () => false,
  );
  const incomplete = activeBody(body, '@include exceptions.md', 4096, projection);
  expect(incomplete).toMatchObject({ cut: false, incomplete: true, included: [] });
  active.splice(0, active.length, incomplete);
  expect(recommendReviewMethod(host, ['duration'])).toEqual({ state: 'no-match' });
  expect(captureReviewContext(host, [{ ...selected, body: incomplete }]).state).toBe('held');
  const local = activeBody(
    { ...body, kind: 'nested_instruction', layer: 'nested', path: 'sub/AGENTS.local.md' },
    'LOCAL_ONLY',
    4096,
  );
  active.push(local);
  expect(captureReviewContext(host, [{ ...selected, body: local }]).state).toBe('held');
  expect(
    captureReviewContext(host, [{ ...selected, body: local, mandatory: false }]),
  ).toMatchObject({
    state: 'ready',
    omitted: [{ index: 0, kind: 'nested_instruction', reason: 'missing' }],
  });
});

const losses = [
  'before',
  'route',
  'no-offer',
  'changed-schema',
  'lost-offer',
  'debit',
  'exhausted',
  'after-read',
  'before-send',
  'source',
  'scope',
  'recipient',
  'current',
  'source-moved',
  'companion-removed',
  'companion-moved',
  'method-replaced',
  'new-model',
  'small-window',
  'memory-off',
  'reader-retired',
];
it.each(
  (['root', 'review-worker'] as const).flatMap((audience) =>
    losses.map((change) => ({ audience, change })),
  ),
)(
  'keeps the reviewed recipient and method through a tool round ($audience / $change)',
  async ({ audience, change }) => {
    const { host, selected, withdraw, debit, active, body, second } = setup(audience);
    const path = 'guide/AGENTS.md';
    const companion = {
      path: 'guide/exception.md',
      layer: 'nested' as const,
      rootKey: 'project',
      ledgerPath: 'guide/exception.md',
      includedFrom: path,
    };
    const nested = {
      ...activeBody(
        {
          ...body,
          kind: 'nested_instruction',
          label: path,
          path,
          ledgerPath: path,
          relPath: path,
          layer: 'nested',
        },
        'NESTED_LIMIT',
        4096,
      ),
      included: [
        {
          label: companion.path,
          from: path,
          subject: companion,
          text: 'MANDATORY_EXCEPTION',
          tokens: 8,
          cut: false,
          sha256: '3'.repeat(64),
          realDigest: '4'.repeat(64),
        },
      ],
    };
    active.push(nested);
    expect(second.label).toBe(body.label);
    expect(recommendReviewMethod(host, ['duration'])).toEqual({ state: 'conflict' });
    let memory = true,
      recipient = true;
    const read = BUILTIN_TOOLS.find((tool) => tool.id === 'read_file');
    if (!read) throw new Error('Missing read definition');
    const tools = [
      ToolDefSchema.parse({
        name: read.id,
        description: read.description,
        parameters: read.llmVisibleParams,
      }),
    ];
    let grant = true,
      scoped = true;
    const source = captureSuppliedReview(
      {
        project: 'p',
        selector: 'guide',
        excluded: [],
        current: () => scoped,
        canRead: () => grant,
      },
      host.reader,
      [
        {
          offset: 0,
          final: true,
          total: 1,
          items: [{ id: 'guide', path: 'guide.txt', version: 'v1', text: 'PRIVATE_BOUNDARY' }],
        },
      ],
    );
    if (!source) throw new Error('Missing source');
    const receipts = new ReviewReads(source);
    const receipt = receipts.observe('guide', { reader: host.reader, current: host.current });
    const prepared = () =>
      !!receipt && receipts.view(receipt, host.reader)?.text === 'PRIVATE_BOUNDARY';
    const guidance = {
      ...host,
      tools,
      current: prepared,
      memory: () => memory,
      authorized: (item, reader) => recipient && host.authorized(item, reader),
      method: (item) => {
        const offered = host.method(item);
        return offered && { ...offered, requiredTools: ['read_file'] };
      },
    } satisfies ReviewGuidance;
    const choices = [
      { ...selected, requiredTools: ['read_file'] },
      { ...selected, body: nested },
    ];
    expect(captureReviewContext({ ...guidance, windowTokens: 2000 }, choices).state).toBe('held');
    expect(captureReviewContext({ ...guidance, memory: () => false }, choices).state).toBe('held');
    const view = captureReviewContext(guidance, choices);
    if (view.state !== 'ready') throw new Error(view.reason);
    const sent: LlmRequest[] = [];
    const provider = scriptedProvider(
      [
        [
          { type: 'tool_call_start', name: 'read_file', id: 'read' },
          {
            type: 'tool_call_delta',
            id: 'read',
            argsJsonDelta: JSON.stringify({ path: 'guide.txt' }),
          },
          { type: 'tool_call_end', id: 'read' },
          stop('tool_use'),
        ],
        textTurn('Done'),
      ],
      'anthropic',
      (q) => sent.push(q),
    );
    const agent = AgentSchema.parse({
      id: 'reader',
      provider: provider.id,
      model: 'claude-opus-4-8',
      system_prompt: 'Check the rule.',
      tools: ['read_file'],
    });
    const events: SessionStreamEvent[] = [];
    const target = {
      provider: agent.provider,
      model: change === 'route' ? 'different' : agent.model,
      current: host.current,
    };
    const binding = reviewContextPort(view, host.reader, target);
    let reads = 0;
    const session = new AgentSession({
      sessionId: 'private',
      agentRef: agent.id,
      agent,
      context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
      deps: {
        ...binding,
        tools: [
          change === 'changed-schema'
            ? { ...read, llmVisibleParams: { type: 'object', properties: {} } }
            : read,
        ],
        captureToolAdvertisement: () => () =>
          change !== 'no-offer' && (change !== 'lost-offer' || reads === 0),
        registry: {
          has: () => true,
          list: () => ['read_file'],
          dispatch: (call) => {
            expect(call.args).toEqual({ path: 'guide.txt' });
            reads++;
            if (change === 'debit') debit(1);
            if (change === 'exhausted') debit(8);
            if (change === 'after-read') withdraw();
            if (change === 'source-moved') nested.ledgerPath = 'elsewhere/AGENTS.md';
            if (change === 'companion-removed') nested.included.length = 0;
            if (change === 'companion-moved') companion.ledgerPath = 'elsewhere/exception.md';
            if (change === 'method-replaced') active.splice(0, 1, method('REPLACEMENT'));
            if (change === 'new-model') target.model = 'different';
            if (change === 'small-window') guidance.windowTokens = 2000;
            if (change === 'memory-off') memory = false;
            if (change === 'reader-retired') recipient = false;
            return Promise.resolve({
              output: '10',
              mediaAttachments: markUntrusted([]),
              toolResult: markUntrusted({
                type: 'tool_result' as const,
                toolCallId: call.id,
                result: '10',
              }),
              truncated: false,
              events: {
                call: { toolId: call.name, toolInput: {} },
                result: { toolId: call.name, success: true, outputSummary: '10' },
              },
            });
          },
        },
        resolveProvider: () => provider,
        keyFor: () => 'fixture',
        sleep: () => Promise.resolve(),
        reserveEffectTurnKey: () => 1,
        newAbortController: createAbortController,
        emit: (e) => events.push(e),
        preEgress: () => {
          if (change === 'before-send') withdraw();
          if (change === 'scope') scoped = false;
          if (change === 'recipient') grant = false;
          if (change === 'source') source.release();
        },
      },
    });
    try {
      session.start();
      if (change === 'before') withdraw();
      await session.sendMessage('Read the rule');
      const ok = change === 'current' || change === 'debit';
      const heldAfterRead = [
        'after-read',
        'lost-offer',
        'exhausted',
        'source-moved',
        'companion-removed',
        'companion-moved',
        'method-replaced',
        'new-model',
        'small-window',
        'memory-off',
        'reader-retired',
      ].includes(change);
      expect(sent).toHaveLength(ok ? 2 : heldAfterRead ? 1 : 0);
      expect(reads).toBe(ok || heldAfterRead ? 1 : 0);
      expect(events.at(-1)).toMatchObject({
        type: 'session:turn_completed',
        stopReason: ok ? 'stop' : 'error',
      });
      for (const request of sent) {
        expect(request.tools).toEqual(tools);
        const messages = JSON.stringify(request.messages);
        for (const approved of [
          'PRIVATE_BOUNDARY',
          'NESTED_LIMIT',
          'MANDATORY_EXCEPTION',
          body.text,
        ])
          expect(messages).toContain(approved);
        expect(JSON.stringify(request)).not.toContain('EXCLUDED_SKILL');
        expect(JSON.stringify(request)).not.toContain('REPLACEMENT');
        expect(request.system).not.toContain('PRIVATE_BOUNDARY');
      }
      if (heldAfterRead) {
        memory = true;
        recipient = true;
        target.model = agent.model;
        guidance.windowTokens = 32000;
        nested.ledgerPath = path;
        companion.ledgerPath = companion.path;
        active[0] = body;
        await session.sendMessage('Try again');
        expect(sent).toHaveLength(1);
        expect(reads).toBe(1);
      }
    } finally {
      session.cancel();
      receipts.close();
      host.record.close();
    }
  },
);
it('keeps a private derivative away from summary requests and public compaction', async () => {
  const { host, selected } = setup();
  const view = captureReviewContext(host, [selected]);
  if (view.state !== 'ready') throw new Error(view.reason);
  const requests: LlmRequest[] = [];
  const provider = scriptedProvider(
    [textTurn('PRIVATE_BOUNDARY'), textTurn('Second'), textTurn('PRIVATE_BOUNDARY')],
    'anthropic',
    (q) => requests.push(q),
  );
  const agent = AgentSchema.parse({
    id: 'reader',
    provider: provider.id,
    model: 'claude-opus-4-8',
    system_prompt: 'Compare.',
  });
  const events: SessionStreamEvent[] = [];
  let ordinal = 0;
  const port = reviewContextPort(view, host.reader, { ...agent, current: host.current });
  if (!port.liveEvidence) throw new Error('Missing review evidence');
  const allowed = vi.spyOn(port.liveEvidence, 'allows');
  const session = new AgentSession({
    sessionId: 'private',
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
    deps: {
      ...port,
      tools: [],
      registry: {
        has: () => false,
        list: () => [],
        dispatch: () => Promise.reject(new Error('Unused')),
      },
      resolveProvider: () => provider,
      keyFor: () => 'fixture',
      sleep: () => Promise.resolve(),
      reserveEffectTurnKey: () => ++ordinal,
      newAbortController: createAbortController,
      emit: (e) => events.push(e),
    },
  });
  try {
    session.start();
    await session.sendMessage('Check.');
    await session.sendMessage('Explain.');
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[0]?.messages)).toContain('PRIVATE_BOUNDARY');
    allowed.mockClear();
    const result = await session.compact();
    const denied = allowed.mock.calls.findIndex(([, purpose]) => purpose === 'summary');
    expect(denied).toBeGreaterThanOrEqual(0);
    expect(allowed.mock.results[denied]?.value).toBe(false);
    expect(requests).toHaveLength(2);
    expect(result.kind).toBe('nothing_to_compact');
    expect(
      JSON.stringify([result, events.filter((e) => e.type === 'session:compacted')]),
    ).not.toContain('PRIVATE_BOUNDARY');
  } finally {
    session.cancel();
    host.record.close();
  }
});

it.each(['root', 'review-worker'] as const)(
  'retires the %s projection on failed revalidation',
  (audience) => {
    const { host, selected } = setup(audience);
    let failed = false;
    const view = captureReviewContext(
      {
        ...host,
        authorized: () => {
          if (failed) throw Error('Unavailable');
          return true;
        },
      },
      [selected],
    );
    if (view.state !== 'ready') throw Error('Missing capture');
    failed = true;
    expect(view.project(host.reader)).toBeUndefined();
    failed = false;
    expect(view.current()).toBe(false);
    expect(view.project(host.reader)).toBeUndefined();
  },
);

it('keeps unreadable guidance out of the opening projection', () => {
  const { host, selected } = setup('review-worker');
  const unavailable = () => {
    throw Error('Unavailable');
  };
  expect(captureReviewContext({ ...host, current: unavailable }, [selected]).state).toBe('held');
  const denied = { ...host, authorized: unavailable };
  expect(captureReviewContext(denied, [selected]).state).toBe('held');
  expect(captureReviewContext(denied, [{ ...selected, mandatory: false }])).toMatchObject({
    state: 'ready',
    omitted: [{ reason: 'missing' }],
  });
});

it('holds only mandatory material when the remaining context fits the record alone', () => {
  const { host, selected } = setup();
  const record = captureReviewContext(host, []);
  if (record.state !== 'ready' || !record.recordTokens) throw Error('Missing record');
  const restricted = {
    ...host,
    reservedTokens: host.windowTokens - record.toolTokens - record.recordTokens - 8,
  };
  expect(captureReviewContext(restricted, []).state).toBe('ready');
  expect(captureReviewContext(restricted, [selected])).toMatchObject({
    state: 'held',
    reason: 'space',
  });
  const optional = captureReviewContext(restricted, [{ ...selected, mandatory: false }]);
  expect(optional).toMatchObject({ state: 'ready', sources: [], omitted: [{ reason: 'space' }] });
});

it.each([1, 2])(
  'checks a selected method once per boundary and handles a failing lookup at %i',
  (failure) => {
    const { host, selected } = setup();
    let calls = 0;
    const result = captureReviewContext(
      {
        ...host,
        method: (body) => {
          if (++calls === failure) throw Error('Unavailable');
          return host.method(body);
        },
      },
      [{ ...selected, mandatory: false }],
    );
    expect(calls).toBe(failure);
    if (failure === 1)
      expect(result).toMatchObject({ state: 'ready', omitted: [{ reason: 'missing' }] });
    else expect(result).toEqual({ state: 'held', reason: 'changed' });
  },
);

// Held out from the duration example. Select by description only, then
// independently score every answer, even if the method was unavailable.
const cases = [
  {
    subject: 'payload',
    unit: 'bytes',
    threshold: 87,
    operator: '<',
    passes: false,
    selection: 'suggested',
  },
  {
    subject: 'delay',
    unit: 'ms',
    threshold: 13,
    operator: '<=',
    passes: true,
    selection: 'no-match',
  },
  {
    subject: 'interval',
    unit: 'days',
    threshold: 31,
    operator: '<',
    passes: false,
    selection: 'conflict',
  },
  {
    subject: 'cache',
    unit: 'entries',
    threshold: 52,
    operator: '<=',
    passes: true,
    selection: 'no-match',
  },
] as const;
it.each(
  (['root', 'review-worker'] as const).flatMap((role) =>
    cases.map((trial) => ({ role, ...trial })),
  ),
)(
  'separates optional selection from the $subject checks for $role',
  async ({ role, subject, unit, threshold, operator, passes, selection }) => {
    const premise = { member: 'guide', version: 'v1', profile: 'local', subject, unit };
    const clause = ['local', subject, operator, String(threshold), unit].join(' ');
    const sizes = new Map<string, { bytes: number; tokens: number }>();
    for (const arm of ['none', 'explicit', 'automatic', 'extra'] as const) {
      const { host, body, second, active, selected } = setup(role);
      const instruction = (path: string, text: string) =>
        activeBody(
          {
            ...body,
            kind: 'nested_instruction',
            path,
            ledgerPath: path,
            relPath: path,
            label: path,
            layer: 'nested',
          },
          text,
          4096,
        );
      const rule = instruction('guide/AGENTS.md', 'REQUIRED_RULE ' + clause);
      expect(second.sha256).not.toBe(body.sha256);
      const redundant = instruction('guide/part/AGENTS.md', 'ADDITIONAL_NOTE ' + clause);
      active.push(rule, redundant);
      const catalog: ReviewGuidance = {
        ...host,
        method: (item) => ({
          body: item,
          audience: role,
          readOnly: true,
          description:
            item === body ? 'Check payload interval cache' : 'Compare interval exceptions',
          requiredTools: item === body && subject === 'cache' ? ['read_file'] : [],
        }),
      };
      const recommended = recommendReviewMethod(catalog, [subject]);
      expect(recommended.state).toBe(selection);
      if (recommended.state === 'suggested') expect(recommended.selection.body).toBe(body);
      const methodChoice =
        arm === 'automatic'
          ? recommended.state === 'suggested'
            ? [recommended.selection]
            : []
          : arm === 'none'
            ? []
            : [{ ...selected, mandatory: false }];
      const projection = captureReviewContext(catalog, [
        { ...selected, body: rule },
        ...methodChoice,
        ...(arm === 'extra' ? [{ ...selected, body: redundant, mandatory: false }] : []),
      ]);
      if (projection.state !== 'ready') throw Error(projection.reason);
      const withMethod =
        arm !== 'none' && subject !== 'cache' && (arm !== 'automatic' || selection === 'suggested');
      expect(projection.omitted).toHaveLength(
        subject === 'cache' && (arm === 'extra' || arm === 'explicit') ? 1 : 0,
      );
      const requests: LlmRequest[] = [];
      const events: SessionStreamEvent[] = [];
      const responses = [true, passes, false].map((result) =>
        textTurn(JSON.stringify({ ...premise, threshold, operator, span: clause, passes: result })),
      );
      const provider = scriptedProvider(responses, 'anthropic', (request) =>
        requests.push(request),
      );
      const agent = AgentSchema.parse({
        id: 'reader',
        provider: provider.id,
        model: 'claude-haiku-4-5',
        system_prompt: 'Check the threshold.',
      });
      let turn = 0;
      const session = new AgentSession({
        agentRef: agent.id,
        agent,
        sessionId: 'selection',
        context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
        deps: {
          ...reviewContextPort(projection, host.reader, { ...agent, current: host.current }),
          resolveProvider: () => provider,
          keyFor: () => 'fixture',
          tools: [],
          registry: {
            has: () => false,
            list: () => [],
            dispatch: () => Promise.reject(Error('Unexpected tool')),
          },
          newAbortController: createAbortController,
          sleep: () => Promise.resolve(),
          reserveEffectTurnKey: () => ++turn,
          emit: (e) => events.push(e),
        },
      });
      try {
        session.start();
        for (const probe of [threshold - 1, threshold, threshold + 1]) {
          const offset = events.length;
          await session.sendMessage('Check ' + String(probe) + ' ' + unit);
          expect(events.at(-1)).toMatchObject({
            type: 'session:turn_completed',
            stopReason: 'stop',
          });
          const answer: unknown = JSON.parse(
            events
              .slice(offset)
              .filter((e) => e.type === 'agent:token')
              .map((e) => e.token)
              .join(''),
          );
          expect(checkReviewLimit({ ...premise, clause }, probe, answer).state).toBe('verified');
        }
        expect(requests).toHaveLength(3);
        const measures = { bytes: 0, tokens: 0 };
        for (const request of requests) {
          const wire = JSON.stringify(request);
          measures.bytes += Buffer.byteLength(wire);
          measures.tokens += estimateTextTokens(wire);
          expect(
            JSON.stringify(request.messages.filter((message) => message.role === 'user')),
          ).toContain(rule.text);
          expect(request.system).not.toContain(rule.text);
          expect(wire.includes(body.text)).toBe(withMethod);
          expect(wire.includes('ADDITIONAL_NOTE')).toBe(arm === 'extra');
          expect(wire).not.toContain(second.text);
          expect(request.tools ?? []).toHaveLength(0);
        }
        sizes.set(arm, measures);
        for (const end of events.filter((e) => e.type === 'session:turn_completed'))
          expect(end.tokensUsed).toMatchObject({ input: 10, output: 5 });
      } finally {
        session.cancel();
        host.record.close();
      }
    }
    const none = sizes.get('none'),
      explicit = sizes.get('explicit'),
      extra = sizes.get('extra');
    if (!none || !explicit || !extra) throw Error('Missing measurements');
    for (const field of ['bytes', 'tokens'] as const) {
      expect(extra[field]).toBeGreaterThan(explicit[field]);
      if (subject === 'cache') expect(explicit[field]).toBe(none[field]);
      else expect(explicit[field]).toBeGreaterThan(none[field]);
    }
    expect(sizes.get('automatic')).toEqual(selection === 'suggested' ? explicit : none);
    if (process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1')
      process.stdout.write(
        JSON.stringify({ role, subject, arms: Object.fromEntries(sizes) }) + '\n',
      );
  },
);
