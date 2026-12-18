import { it, expect, vi } from 'vitest';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { WorkerChoices, type ModelPermission } from './worker-choices.js';
import { LiveEvidence } from '../chat/live-evidence.js';

const parent = { provider: 'openai', model: 'parent' };
const query = { purpose: 'worker', tools: true } as const;
function row(i: number): ModelPickerEntry {
  return {
    provider: 'openai',
    modelId: i ? 'm-' + String(i).padStart(2, '0') : 'parent',
    alias: 'PRIVATE_LABEL',
    displayName: 'HIDDEN',
    available: true,
    priceKnown: false,
    pricingSource: 'none',
    deprecated: false,
    effortTiers: ['low', 'high'],
    toolsQualified: true,
  };
}
function inventory(scope: ModelPermission | 'cancel' | 'rotate', pinned?: 'high') {
  const entries = Array.from({ length: 14 }, (_, i) => row(i));
  let version = 0;
  let capped = false;
  const load = vi.fn(() => ({ entries, refreshedAt: undefined }));
  const captureConnection = vi.fn(() => {
    const at = version;
    return () => at === version;
  });
  const review = vi.fn<ConstructorParameters<typeof WorkerChoices>[0]['review']>((review) => {
    if (scope === 'cancel') return Promise.resolve(false);
    if (scope === 'rotate') version++;
    review.decision(
      review.options.flatMap((option, i) => (option.reason ? [] : [i])),
      scope === 'rotate' ? 'task' : scope,
      pinned,
    );
    return Promise.resolve(true);
  });
  const choices = new WorkerChoices({
    catalog: { load, captureConnection },
    review,
    parent,
    current: () => true,
    parentCurrent: () => true,
    mode: () => 'ask',
    capped: () => capped,
  });
  return {
    choices,
    review,
    entries,
    load,
    rotate: () => {
      version++;
    },
    cap: () => {
      capped = true;
    },
  };
}
async function keyOf(choices: WorkerChoices) {
  const offered = await choices.browse({ ...query, review: true, query: 'm-01' }, 1, {});
  if (!('models' in offered) || !offered.models[0]) throw new Error('Missing choice');
  return offered.models[0].choice;
}

it('pages from the inherited entry to the last approved option without private labels or remote discovery', async () => {
  const { choices, review, load } = inventory('discover');
  const first = await choices.browse(query, 1, {});
  expect(first).toMatchObject({ models: [{ choice: 'inherit', model: 'parent' }] });
  expect(review).not.toHaveBeenCalled();
  const turn = {};
  const page = await choices.browse({ ...query, review: true }, 1, turn);
  expect(page).toMatchObject({ nextPage: 2 });
  expect(JSON.stringify(page)).not.toMatch(/PRIVATE_LABEL|HIDDEN/u);
  const last = await choices.browse(query, 3, turn);
  if (!('models' in last)) throw new Error('No last page');
  expect(last.models.some((entry) => entry.model === 'm-13')).toBe(true);
  expect(last).not.toHaveProperty('nextPage');
  const key = last.models[0]?.choice;
  if (!key) throw new Error('No selection');
  expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
  expect(load.mock.calls.length).toBeLessThan(8);
});
it('keeps a declined review closed in this turn while still allowing inheritance', async () => {
  const { choices, review } = inventory('cancel');
  const turn = {};
  for (let i = 0; i < 2; i++)
    expect(await choices.browse({ ...query, review: true }, 1, turn)).toMatchObject({
      models: [{ choice: 'inherit' }],
    });
  expect(review).toHaveBeenCalledOnce();
  expect(choices.admit({ key: 'inherit', effort: 'high' }, 'worker', true, {})).toMatchObject({
    effort: 'high',
    model: 'parent',
  });
});
it('refuses a rotated connection even before issuing the first choice', async () => {
  const { choices } = inventory('rotate');
  expect(await choices.browse({ ...query, review: true }, 1, {})).toMatchObject({
    status: 'refused',
  });
  expect(choices.active).toBe(false);
});
it('separates task admission, live account and one delayed return', async () => {
  const { choices, rotate } = inventory('task');
  const key = await keyOf(choices);
  expect(choices.admit({ key }, 'workflow', true, {})).toHaveProperty('reason');
  expect(choices.admit({ key, effort: 'max' }, 'worker', true, {})).toHaveProperty('reason');
  const bound = choices.admit({ key, effort: 'high' }, 'worker', true, {});
  if ('reason' in bound) throw new Error(bound.reason);
  expect(bound.valid()).toBe(true);
  expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
  const actual = new LiveEvidence(
    parent,
    () => true,
    () => {},
  );
  actual.bindWorker(bound);
  expect(actual.boundRequest('turn', 'm-01', 'openai', { model: 'm-01' })).toBe(false);
  expect(
    actual.boundRequest('turn', 'm-01', 'openai', { model: 'm-01', reasoningEffort: 'high' }),
  ).toBe(true);
  expect(actual.boundRequest('summary', 'm-01', 'openai', { model: 'm-01' })).toBe(true);
  bound.finish();
  expect(bound.valid()).toBe(false);
  expect(bound.returns()).toBe(true);
  rotate();
  expect(bound.returns()).toBe(false);
});
it.each(['credential', 'catalog', 'withdraw', 'cap', 'close'] as const)(
  'checks a chat permission again after %s',
  async (change) => {
    const { choices, entries, rotate, cap } = inventory('chat');
    const key = await keyOf(choices);
    const route = choices.admit({ key }, 'worker', true, {});
    if ('reason' in route) throw new Error(route.reason);
    const stop = vi.fn();
    route.revoke(stop);
    route.finish();
    expect(route.valid()).toBe(true);
    if (change === 'credential') rotate();
    if (change === 'catalog') entries[1] = { ...row(1), available: false };
    if (change === 'withdraw') choices.withdraw();
    if (change === 'close') choices.close();
    if (change === 'cap') cap();
    expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
    expect(route.valid()).toBe(false);
    expect(stop).toHaveBeenCalledTimes(change === 'withdraw' || change === 'close' ? 1 : 0);
  },
);

it('enforces the reviewed effort even if a caller omits it or requests another supported tier', async () => {
  const { choices } = inventory('chat', 'high');
  const key = await keyOf(choices);
  expect(choices.admit({ key, effort: 'low' }, 'worker', true, {})).toHaveProperty('reason');
  expect(choices.admit({ key }, 'worker', true, {})).toMatchObject({ effort: 'high' });
});

it('pins two identical provider and model pairs by deployment and never exposes the accounts', async () => {
  const { entries, choices } = inventory('chat');
  entries.length = 0;
  for (const route of ['one', 'two'])
    entries.push({
      ...row(1),
      provider: 'local-pair',
      deployment: {
        provider: 'local-pair',
        model: 'm-01',
        route,
        routeKey: (route === 'one' ? 'a' : 'b').repeat(64),
      },
      routeId: route,
    });
  const answer = await choices.browse({ ...query, review: true }, 1, {});
  if (!('models' in answer)) throw new Error('Choices missing');
  expect(JSON.stringify(answer)).not.toMatch(/local-pair|routeKey|PRIVATE_LABEL/u);
  const [a, b] = answer.models;
  if (!a || !b) throw new Error('Missing one occurrence');
  expect(a.choice).not.toBe(b.choice);
  const one = choices.admit({ key: a.choice, effort: 'low' }, 'worker', true, {});
  const two = choices.admit({ key: b.choice, effort: 'high' }, 'worker', true, {});
  expect(one).toMatchObject({ deployment: { route: 'one' }, effort: 'low' });
  expect(two).toMatchObject({ deployment: { route: 'two' }, effort: 'high' });
  if ('reason' in one || 'reason' in two) throw new Error('Missing occurrence');
  entries.reverse();
  expect(one.valid()).toBe(true);
  expect(two.valid()).toBe(true);
  expect(choices.actions.inspect()[0]?.withdraw()).toBe(true);
  expect(one.valid()).toBe(false);
  expect(two.valid()).toBe(true);
});
