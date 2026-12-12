import {
  AgentSnapshotSchema,
  modelPlanEntries,
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
} from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { bindSessionDestinations, unavailableSessionEntry } from './session-model-plan.js';
import { retainUnavailableProviders } from '../engine/providers.js';

const pair = { provider: 'example-ai', model: 'shared' };
const agent = AgentSnapshotSchema.parse({
  id: 'test',
  ...pair,
  system_prompt: 'fixture',
  fallback_chain: [1, 3].map((max_attempts) => ({ ...pair, max_attempts })),
});
const entries = modelPlanEntries(agent, DEFAULT_PRIMARY_MAX_ATTEMPTS);
const deployment = (route: string) => ({ ...pair, route, routeKey: route.repeat(64) });
const backups = ['b', 'c'].map((route) => ({
  kind: 'reviewed' as const,
  deployment: deployment(route),
}));

it('resolves repeated legacy pairs by occurrence, including a repeat of the primary', () => {
  const observed: string[] = [];
  const bound = bindSessionDestinations(
    {
      keyFor: () => {
        throw new Error('unexpected credential read');
      },
      resolveProvider: (_id, _model, selected) => {
        observed.push(selected?.route ?? 'absent');
        return undefined;
      },
    },
    agent,
    backups,
    deployment('a'),
    'test',
  );
  for (const entry of entries) bound.resolveModelEntry?.({ owner: 'test', entry, entries });
  expect(observed).toEqual(['a', 'b', 'c']);
  const blocked = retainUnavailableProviders(bound, [pair]);
  blocked.resolveModelEntry?.({ owner: 'test', entry: entries[0], entries });
  expect(observed).toHaveLength(3);
});
it('preserves installed occurrence refusals through the legacy destination wrapper', () => {
  const legacy = vi.fn(() => undefined);
  const ordered = vi.fn(() => undefined);
  const bound = bindSessionDestinations(
    { keyFor: () => '', resolveModelEntry: ordered, resolveProvider: legacy },
    agent,
    backups,
    deployment('a'),
    'test',
  );
  expect(unavailableSessionEntry(agent, bound, 'test')).toMatchObject(pair);
  for (const entry of entries) bound.resolveModelEntry?.({ owner: 'test', entry, entries });
  expect(ordered).toHaveBeenCalledTimes(4);
  expect(legacy).not.toHaveBeenCalled();
});

it('does not shift a legacy binding past a missing destination', () => {
  const bound = bindSessionDestinations(
    {
      keyFor: () => {
        throw new Error('unexpected credential read');
      },
      resolveProvider: () => {
        throw new Error('unexpected dispatch');
      },
    },
    agent,
    backups.slice(1),
    deployment('a'),
    'test',
  );
  for (const entry of entries.slice(1))
    expect(bound.resolveModelEntry?.({ owner: 'test', entry, entries })).toBeUndefined();
});

it('rejects owner, sibling and budget drift before consulting a grant or a credential', () => {
  const ordered = vi.fn(() => undefined);
  const legacy = vi.fn(() => undefined);
  const bound = bindSessionDestinations(
    { keyFor: () => '', resolveProvider: legacy, resolveModelEntry: ordered },
    agent,
    backups,
    deployment('a'),
    'test',
  );
  const entry = entries[0];
  const request = { owner: 'test', entry, entries };
  bound.resolveModelEntry?.({ ...request, owner: 'different' });
  for (const change of [{ model: 'other' }, { maxAttempts: 99 }, { provider: 'other' }]) {
    bound.resolveModelEntry?.({
      ...request,
      entries: entries.map((item) => (item.index === 2 ? { ...item, ...change } : item)),
    });
  }
  bound.resolveModelEntry?.({ ...request, selected: deployment('c') });
  expect(ordered).not.toHaveBeenCalled();
  expect(legacy).not.toHaveBeenCalled();
});

it('uses the primary for a matching auxiliary request and resolves a different model independently', () => {
  const targets: unknown[] = [];
  const bound = bindSessionDestinations(
    {
      keyFor: () => '',
      resolveProvider: () => {
        throw new Error('unexpected legacy lookup');
      },
      resolveModelEntry: ({ entry, selected }) => {
        targets.push([entry.model, selected?.route]);
        return undefined;
      },
    },
    agent,
    backups,
    deployment('a'),
    'test',
  );
  for (const model of [pair.model, 'reviewer']) {
    const single = modelPlanEntries({ ...pair, model }, 1);
    bound.resolveModelEntry?.({
      owner: 'test',
      operation: 'auxiliary',
      entry: single[0],
      entries: single,
    });
  }
  expect(targets).toEqual([
    [pair.model, 'a'],
    ['reviewer', undefined],
  ]);
});
