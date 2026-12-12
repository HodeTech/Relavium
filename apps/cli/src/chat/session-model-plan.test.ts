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
  );
  expect(unavailableSessionEntry(agent, bound, 'session')).toMatchObject(pair);
  for (const entry of entries) bound.resolveModelEntry?.({ owner: 'session', entry, entries });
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
  );
  for (const entry of entries.slice(1))
    expect(bound.resolveModelEntry?.({ owner: 'test', entry, entries })).toBeUndefined();
});
