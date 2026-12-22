import { defaultProviders } from '@relavium/llm';
import {
  AgentSnapshotSchema,
  LocalModelSelectionSchema,
  modelPlanEntries,
  matchModelSelection,
} from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { resolveModelPlan } from './provider-resolution.js';

const agent = AgentSnapshotSchema.parse({
  id: 'fixture',
  provider: 'openai',
  model: 'original',
  system_prompt: 'Fixture',
  fallback_chain: [1, 3].map((max_attempts) => ({
    provider: 'openai',
    model: 'same',
    max_attempts,
  })),
});
const provider = defaultProviders().openai;
it('delivers effective model, ordered position and budget even after a node override creates identical pairs', () => {
  const legacy = vi.fn(() => provider);
  const seen: number[] = [];
  const plan = resolveModelPlan(
    {
      resolveProvider: legacy,
      resolveModelEntry: ({ owner, entries, entry }) => {
        expect(owner).toBe('node');
        expect(entries).toHaveLength(3);
        expect(entry.model).toBe('same');
        seen.push(entry.index);
        return provider;
      },
    },
    'node',
    agent,
    'same',
    2,
  );
  expect(seen).toEqual([0, 1, 2]);
  expect(legacy).not.toHaveBeenCalled();
  expect(plan.ok && plan.entries.map((item) => item.maxAttempts)).toEqual([2, 1, 3]);
  resolveModelPlan({ resolveProvider: legacy }, 'node', agent, 'same', 2);
  expect(legacy.mock.calls).toEqual(Array.from({ length: 3 }, () => ['openai', 'same']));
});

it('never substitutes a legacy call for an unavailable or mismatched binding', () => {
  const legacy = vi.fn(() => provider);
  for (const bad of [undefined, defaultProviders().anthropic]) {
    const result = resolveModelPlan(
      {
        resolveProvider: legacy,
        resolveModelEntry: ({ entry }) => (entry.index === 1 ? bad : provider),
      },
      'node',
      agent,
      agent.model,
      2,
    );
    expect(result).toMatchObject({
      ok: false,
      code: 'validation',
      deploymentIndex: 1,
      message: 'Review the saved deployment for fallback 1 before continuing.',
    });
  }
  expect(legacy).not.toHaveBeenCalled();
});

it('requires a complete plan revision and preserves distinct protocols on repeated model ids', () => {
  const entries = modelPlanEntries(agent, 2, 'same');
  const planRevision = 'a'.repeat(64);
  const choice = LocalModelSelectionSchema.parse({
    scope: 'plan',
    version: 1,
    planRevision,
    entries: entries.map((e) => ({
      ...e,
      deployment:
        e.index === 0
          ? {
              kind: 'official',
              provider: 'openai',
              route: 'responses',
              protocol: 'openai-responses',
              routeKey: planRevision,
            }
          : {
              kind: 'native',
              provider: 'openai',
              route: 'default',
              protocol: 'openai-chat',
              routeKey: 'b'.repeat(64),
            },
    })),
  });
  expect(matchModelSelection(choice, planRevision, entries)?.map((row) => row.protocol)).toEqual([
    'openai-responses',
    'openai-chat',
    'openai-chat',
  ]);
  expect(matchModelSelection(choice, planRevision, modelPlanEntries(agent, 2))).toBeUndefined();
  expect(matchModelSelection(choice, 'e'.repeat(64), entries)).toBeUndefined();
  expect(matchModelSelection(choice, planRevision, [...entries].reverse())).toBeUndefined();
  expect(
    LocalModelSelectionSchema.safeParse({ ...choice, entries: [choice.entries[1]] }).success,
  ).toBe(false);
});
