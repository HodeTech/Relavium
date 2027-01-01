import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { procedureDraft, reviewProcedure, suppliedExamples } from '@relavium/authoring';
import {
  createExpressionSandbox,
  createInMemoryHost,
  createStandardNodeExecutor,
  parseWorkflow,
  WorkflowEngine,
} from '@relavium/core';
import { effortTiersFor, type LlmProvider, type LlmRequest } from '@relavium/llm';
import { scriptedProvider, textTurn } from '../chat/test-support.js';
import { readerGraph, readingCases } from './reading-pairs.test-support.js';

const id = 'pairs';
const examples = suppliedExamples('compare', id);
const source = procedureDraft(examples, id);
const authored = readerGraph(source, 'checked');

it('binds the paid trials to the reviewed sources and refuses model substitutions in saved examples', () => {
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  expect(digest(source)).toBe('4be11286c8ea1539121550db2312f7ddd90eaa993e716171076a68883cc41049');
  expect(digest(readerGraph(source, 'initial'))).toBe(
    '7897cb520f43d0d07b6913346a4e7330a995096f584bd525b57b753b895f7e76',
  );
  expect(digest(authored)).toBe('c436976d2f3e7e28be72bb7a680902adf3acddfd1f2967f50de721e67721d405');
  expect(() => reviewProcedure(authored, suppliedExamples('compare', 'read-pairs'))).toThrow();
});

it('checks each fresh model assignment, its charge and the ordered evidence against the six supplied values', async () => {
  const sandbox = await createExpressionSandbox();
  const baseline = readingCases[0];
  if (!baseline) throw Error('Missing paired control');
  for (const { values, direction, fault } of [
    ...readingCases.map((row) => ({ ...row, fault: '' })),
    ...['label', 'value'].map((fault) => ({ ...baseline, fault })),
  ]) {
    const requests: LlmRequest[] = [];
    const provider: LlmProvider = {
      ...scriptedProvider([], 'deepseek'),
      async *stream(request) {
        await Promise.resolve();
        requests.push(request);
        const message = request.messages[0]?.content[0];
        if (message?.type !== 'text') throw Error('Missing assignment');
        const answer =
          message.text.includes('"br"') && fault
            ? JSON.stringify(
                fault === 'label' ? { label: 'other', value: 12 } : { label: 'br', value: 11 },
              )
            : message.text;
        yield* textTurn(answer);
      },
    };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: createStandardNodeExecutor({
        sandbox,
        agent: {
          resolveProvider: (p, m) =>
            p === provider.id && m === 'deepseek-flash' ? provider : undefined,
          resolveEffortTiers: effortTiersFor,
          tools: [],
          registry: {
            has: () => false,
            list: () => [],
            dispatch: () => Promise.reject(new Error('Unexpected tool')),
          },
          keyFor: () => 'fixture',
          sleep: () => Promise.resolve(),
          now: () => 1,
        },
      }),
    });
    const handle = engine.start({ workflow: parseWorkflow(authored), inputs: values });
    const events = [];
    for await (const event of handle.events) events.push(event);
    expect(await handle.depart()).toMatchObject({ kind: 'closed' });
    const labels = Object.keys(values);
    const seen = requests.map((r) => {
      expect(r.tools ?? []).toEqual([]);
      expect(r).toMatchObject({ model: 'deepseek-flash', reasoningEffort: 'off', maxTokens: 128 });
      expect(r.messages).toHaveLength(1);
      expect(r.messages[0]?.role).toBe('user');
      expect(r.messages[0]?.content).toHaveLength(1);
      const message = r.messages[0]?.content[0];
      if (message?.type !== 'text') throw Error('Missing reading');
      return message.text;
    });
    expect(seen.sort()).toEqual(
      Object.entries(values)
        .map(([label, value]) => JSON.stringify({ label, value }))
        .sort(),
    );
    const charges = events.filter((e) => e.type === 'cost:updated');
    expect(charges.map((e) => e.nodeId).sort()).toEqual(labels);
    const end = events.at(-1);
    expect(end).toMatchObject({
      type: 'run:completed',
      totalCostMicrocents: 6 * 450,
    });
    if (end?.type !== 'run:completed') throw Error('Missing output');
    expect(end.outputs['answer']).toEqual(
      fault
        ? { status: 'unverified' }
        : {
            unit: 'count',
            sources: Object.entries(values).map(([label, value]) => ({ label, value })),
            direction,
          },
    );
  }
});
