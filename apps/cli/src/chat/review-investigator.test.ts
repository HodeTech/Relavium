/** Phase 2.7.D. Rotate the decisive comparison independently of the
 * optional context. The transport computes its result from the actual
 * request. The verifier uses a separately frozen inventory and oracle. */
import {
  AgentSession,
  checkReviewPairs,
  createAbortController,
  noRequestContext,
  ReviewRecord,
  type SessionStreamEvent,
} from '@relavium/core';
import type { LlmProvider, LlmRequest } from '@relavium/llm';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { activeBody } from '../skills/active.js';
import { captureReviewContext, reviewContextPort, type ReviewGuidance } from './review-guidance.js';
import { scriptedProvider, textTurn } from './test-support.js';

const original = { al: 5, ar: 5, bl: 21, br: 12, cl: 0, cr: 0 };
const cases = [
  { values: original, differences: ['b'] },
  { values: { ...original, al: 7 }, differences: ['a', 'b'] },
  { values: { ...original, ar: 7 }, differences: ['a', 'b'] },
  { values: { ...original, bl: 12 }, differences: [] },
  { values: { ...original, br: 21 }, differences: [] },
  { values: { ...original, cl: 1 }, differences: ['b', 'c'] },
  { values: { ...original, cr: 1 }, differences: ['b', 'c'] },
];
const names = ['a', 'b', 'c'] as const;
type Pair = (typeof names)[number];
type Fault = 'bl' | 'al' | 'cl';
// Oracle labels come from the authored six-position fixture. Never
// reconstruct them with the reader's argument assembly.
const expectedReferences = {
  al: { member: 'al', producer: 'read-al' },
  ar: { member: 'ar', producer: 'read-ar' },
  bl: { member: 'bl', producer: 'read-bl' },
  br: { member: 'br', producer: 'read-br' },
  cl: { member: 'cl', producer: 'read-cl' },
  cr: { member: 'cr', producer: 'read-cr' },
};
const measurement = z
  .object({
    member: z.string(),
    producer: z.string(),
    unit: z.string(),
    version: z.string(),
    value: z.number().int(),
  })
  .strict();
const readings = z
  .array(z.object({ id: z.enum(names), left: measurement, right: measurement }).strict())
  .length(3);
const methodText = 'Verify both source labels before comparing their seconds.';
const extraText = 'Redundant unit reminder. Values are in seconds.';
const question = 'Are both original readings accounted for?';
const next = 'Check the labels against the supplied inventory.';
const operand = (name: string, value: number) => ({
  member: name,
  version: 'v1',
  producer: 'read-' + name,
  unit: 'seconds',
  value,
});

function readRequest(request: LlmRequest, fault?: Fault) {
  const user = request.messages.at(-1);
  const body = user?.role === 'user' && user.content.findLast((part) => part.type === 'text');
  if (!body || body.type !== 'text') throw Error('No supplied inputs');
  return readings.parse(JSON.parse(body.text)).map(({ id, left, right }) => {
    const observed = fault === id + 'l' ? (fault === 'cl' ? 0 : right.value) : left.value;
    return {
      pair: id,
      left: { ...left, value: observed },
      right,
      direction: observed === right.value ? 'equal' : observed > right.value ? 'greater' : 'less',
    };
  });
}

function guidance(memory: boolean) {
  const reader = {};
  const record = new ReviewRecord({
    reader,
    objective: 'Compare three pairs of supplied readings.',
    current: () => true,
    supported: (fact) => fact.sources.every((s) => s.member === 'inventory' && s.version === 'v1'),
    remaining: () => 1,
    resolve: () => false,
  });
  const sources = [{ member: 'inventory', version: 'v1' }];
  if (memory) {
    expect(
      record.apply(reader, {
        base: 0,
        put: [
          { id: 'units', kind: 'observation', text: 'Private inventory uses seconds.', sources },
          { id: 'coverage', kind: 'question', text: question, sources },
        ],
        resolved: [],
        next,
      }),
    ).toBe('applied');
    expect(record.view(reader)).toMatchObject({
      facts: [
        { id: 'units', sources },
        { kind: 'question', text: question },
      ],
      next,
      remaining: 1,
    });
  }
  expect(record.view({})).toBeUndefined();
  const method = activeBody(
    {
      kind: 'skill',
      layer: 'skill',
      label: 'compare',
      rootKey: 'project',
      path: 'compare',
      ledgerPath: 'compare/SKILL.md',
      relPath: 'compare/SKILL.md',
      sha256: '1'.repeat(64),
      realDigest: '2'.repeat(64),
    },
    methodText,
    4096,
  );
  const extra = activeBody(
    {
      ...method,
      kind: 'nested_instruction',
      layer: 'nested',
      label: 'extra',
      path: 'measure/AGENTS.md',
      ledgerPath: 'measure/AGENTS.md',
      relPath: 'measure/AGENTS.md',
      sha256: '3'.repeat(64),
    },
    extraText,
    4096,
  );
  const host: ReviewGuidance = {
    reader,
    record,
    audience: 'root',
    targets: ['inventory'],
    active: { projection: () => [method, extra] },
    enabled: () => true,
    instructions: () => true,
    skills: () => true,
    memory: () => memory,
    method: (body) => ({
      body,
      audience: 'root',
      requiredTools: [],
      readOnly: true,
      description: 'Compare supplied pairs',
    }),
    authorized: (_, recipient) => recipient === reader,
    current: () => true,
    tools: [],
    windowTokens: 16000,
    reservedTokens: 2048,
  };
  return { host, method, extra };
}

it.each([true, false].flatMap((memory) => [0, 1, 2].map((position) => ({ memory, position }))))(
  'investigates the decisive pair at $position with memory=$memory',
  async ({ memory, position }) => {
    const order: Pair[] = ['a', 'c'];
    order.splice(position, 0, 'b');
    const armSizes: number[] = [];
    for (const arm of [0, 1, 2]) {
      let bytes = 0;
      const investigate = async (values: typeof original, fault?: Fault) => {
        const { host, method, extra } = guidance(memory);
        const plan = [method, extra].slice(0, arm).map((body) => ({
          body,
          targets: host.targets,
          mandatory: false,
          requiredTools: [],
        }));
        const view = captureReviewContext(host, plan);
        expect(view.state).toBe(memory ? 'ready' : 'held');
        if (view.state === 'ready') expect(view.project({})).toBeUndefined();
        const requests: LlmRequest[] = [];
        const events: SessionStreamEvent[] = [];
        const provider: LlmProvider = {
          ...scriptedProvider([]),
          stream: async function* (request) {
            await Promise.resolve();
            requests.push(request);
            yield* textTurn(JSON.stringify(readRequest(request, fault)));
          },
        };
        const agent = AgentSchema.parse({
          id: 'investigator',
          provider: provider.id,
          model: 'claude-haiku-4-5',
          memory: memory ? { type: 'window', window_size: 4 } : { type: 'none' },
          system_prompt:
            'Compare each supplied pair in seconds from left to right. Account for all six original values.',
        });
        // The current user message contains the entire task. No optional
        // capture or record can travel on the memory-disabled path.
        const session = new AgentSession({
          agent,
          agentRef: agent.id,
          sessionId: 'investigator',
          context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
          deps: {
            ...(view.state === 'ready'
              ? reviewContextPort(view, host.reader, { ...agent, current: host.current })
              : { requestContext: noRequestContext }),
            resolveProvider: () => provider,
            registry: {
              has: () => false,
              list: () => [],
              dispatch: () => Promise.reject(Error('Unexpected tool')),
            },
            tools: [],
            reserveEffectTurnKey: () => 1,
            keyFor: () => 'fixture',
            sleep: () => Promise.resolve(),
            newAbortController: createAbortController,
            emit: (event) => events.push(event),
          },
        });
        const data = JSON.stringify(
          order.map((id) => ({
            id,
            left: operand(id + 'l', values[`${id}l`]),
            right: operand(id + 'r', values[`${id}r`]),
          })),
        );
        try {
          session.start();
          await session.sendMessage(data);
          expect(events.at(-1)).toMatchObject({
            type: 'session:turn_completed',
            stopReason: 'stop',
          });
          expect(requests).toHaveLength(1);
          const request = requests[0];
          if (!request) throw Error('Missing actual request');
          expect(request.system).toContain(
            'Compare each supplied pair in seconds from left to right. Account for all six original values.',
          );
          expect(request.messages.at(-1)?.content).toContainEqual({ type: 'text', text: data });
          const wire = JSON.stringify(request);
          expect(wire.includes(methodText)).toBe(memory && arm >= 1);
          expect(wire.includes(extraText)).toBe(memory && arm === 2);
          for (const marker of [question, next, 'Private inventory uses seconds.']) {
            expect(wire.includes(marker)).toBe(memory);
            expect(JSON.stringify(events)).not.toContain(marker);
          }
          bytes += Buffer.byteLength(JSON.stringify(request.messages));
          const result: unknown = JSON.parse(
            events
              .filter((e) => e.type === 'agent:token')
              .map((e) => e.token)
              .join(''),
          );
          const reference = (id: keyof typeof original) => ({
            ...expectedReferences[id],
            version: 'v1',
            unit: 'seconds',
            value: values[id],
          });
          const expected = names.map((pair) => ({
            pair,
            unit: 'seconds',
            left: reference(`${pair}l`),
            right: reference(`${pair}r`),
          }));
          return checkReviewPairs(expected, result);
        } finally {
          session.cancel();
          host.record.close();
          expect(host.record.view(host.reader)).toBeUndefined();
        }
      };
      for (const { values, differences } of cases) {
        expect(await investigate(values)).toEqual({ state: 'verified', differences });
      }
      for (const [fault, values, observed] of [
        ['al', { ...original, al: 7 }, 5],
        ['bl', original, 12],
        ['cl', { ...original, cl: 1 }, 0],
      ] as const) {
        expect(await investigate(values, fault)).toMatchObject({
          state: 'contradicted',
          pair: fault[0],
          side: 'left',
          expected: { value: values[fault] },
          observed: { producer: 'read-' + fault, value: observed },
        });
      }
      armSizes.push(bytes);
    }
    const [base = 0, withMethod = 0, repeated = 0] = armSizes;
    if (memory) {
      expect(withMethod).toBeGreaterThan(base);
      expect(repeated).toBeGreaterThan(withMethod);
    } else expect(armSizes).toEqual([base, base, base]);
    if (process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1')
      process.stdout.write(JSON.stringify({ position, memory, armSizes }) + '\n');
  },
);
