import { expect, it } from 'vitest';
import {
  AgentSession,
  createAbortController,
  ReviewRecord,
  checkReviewLimit,
  unwrapUntrusted,
  type SessionStreamEvent,
} from '@relavium/core';
import type { LlmRequest } from '@relavium/llm';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { activeBody } from '../skills/active.js';
import { scriptedProvider, textTurn } from './test-support.js';
import { captureReviewContext, type ReviewGuidance } from './review-guidance.js';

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
      sha256: '1'.repeat(64),
      realDigest: '2'.repeat(64),
    },
    description,
    4096,
  );
function setup(audience: 'root' | 'review-worker' = 'root') {
  const reader = {};
  let valid = true;
  const record = new ReviewRecord({
    reader,
    objective: 'Check the local threshold',
    current: () => valid,
    supported: () => true,
    resolve: () => false,
    remaining: () => 8,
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
    omitted: ['skill'],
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
    for (const index of [0, 1, 2]) {
      const { host, selected, active } = setup(audience);
      const clause = 'local duration < 10 s';
      const lines = ['First example', 'Last example'];
      lines.splice(index, 0, clause);
      const rule = method(lines.join('\n'));
      active.push(rule);
      const projection = captureReviewContext(host, [{ ...selected, body: rule }]);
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
      const responses = [true, false].map((passes) =>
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
          requestContext: () => {
            const capture = projection.project(host.reader);
            if (!capture) throw new Error('Projection expired');
            return capture;
          },
          reserveEffectTurnKey: () => ++key,
          keyFor: () => 'fixture',
          sleep: () => Promise.resolve(),
          newAbortController: createAbortController,
          emit: (event) => events.push(event),
        },
      });
      try {
        session.start();
        for (const [n, question] of ['Does 10 pass?', '10 sınırı geçer mi?'].entries()) {
          const start = events.length;
          await session.sendMessage(question);
          const end = events.at(-1);
          if (end?.type === 'session:turn_completed') expect(end.error).toBeUndefined();
          expect(end).toMatchObject({
            type: 'session:turn_completed',
            stopReason: 'stop',
          });
          const request = requests[n];
          expect(JSON.stringify(request?.messages)).toContain(clause);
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
            n === 0 ? 'reversed' : 'verified',
          );
        }
        expect(requests).toHaveLength(2);
        host.record.changed('guide', 'v2');
        expect(projection.project(host.reader)).toBeUndefined();
      } finally {
        session.cancel();
        host.record.close();
      }
    }
  },
);
