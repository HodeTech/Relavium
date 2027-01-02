import type { ReviewPlan } from '@relavium/shared';
import { considerReview } from '../chat/review-proposal.js';
import { WorkMandate } from '../chat/work-mandate.js';
import { it, expect, vi } from 'vitest';
import { projectPublishedBuiltInModels } from '../engine/published-model-roster.js';
import { bundledProviderDefinitions } from '../engine/signed-catalog/setup-proposals.js';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import {
  choiceRequiresPricing,
  type ModelPurpose,
  inspectRoutes,
  WorkerChoices,
  type ModelPermission,
} from './worker-choices.js';
import { AdaptiveRoutes } from '../chat/adaptive-routes.js';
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
function inventory(
  scope: ModelPermission | 'cancel' | 'rotate',
  pinned?: 'high',
  policy?: (purpose: ModelPurpose) => boolean,
  official = false,
) {
  const entries = Array.from({ length: 14 }, (_, i) => row(i));
  let version = 0;
  let capped = false;
  let mode = 'ask';
  const load = vi.fn(() => ({ entries, refreshedAt: undefined }));
  const captureConnection = vi.fn(() => {
    const at = version;
    return () => at === version;
  });
  const review = vi.fn<ConstructorParameters<typeof WorkerChoices>[0]['review']>(async (review) => {
    if (scope === 'cancel') return Promise.resolve(false);
    if (scope === 'rotate') version++;
    const selected = review.options.flatMap((option, i) => (option.reason ? [] : [i]));
    if (scope !== 'discover') await review.prepare?.(selected);
    review.decision(selected, scope === 'rotate' ? 'task' : scope, pinned);
    return Promise.resolve(true);
  });
  const choices = new WorkerChoices({
    catalog: {
      load,
      ...(official ? { endpointKind: () => 'official' as const } : {}),
      captureConnection,
      captureWorkerAccount: () => Promise.resolve(captureConnection()),
    },
    review,
    parent,
    current: () => true,
    parentCurrent: () => true,
    mode: () => mode,
    capped: policy ?? (() => capped),
  });
  return {
    choices,
    review,
    captureConnection,
    entries,
    load,
    mode: (next: string) => {
      mode = next;
      choices.observeMode();
    },
    rotate: () => {
      version++;
    },
    cap: () => {
      capped = true;
    },
  };
}
async function keyOf(choices: WorkerChoices) {
  const turn = {};
  choices.beginTurn(turn);
  const offered = await choices.browse({ ...query, review: true, query: 'm-01' }, 1, turn);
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
it('explains empty effort-filtered searches without sharing extra models or changing permissions', async () => {
  const { choices, review } = inventory('discover');
  const turn = {};
  const response = await choices.browse(
    { ...query, purpose: 'workflow', effort: 'max', review: true },
    1,
    turn,
  );
  expect(review.mock.calls[0]?.[0].options[0]?.reason).toContain('without the effort filter');
  if (!('models' in response)) throw new Error('Missing model search result');
  expect(response.models).toEqual([]);
  expect(response.review).toContain('omit inquiry.effort');
  expect(JSON.stringify(response)).not.toMatch(/parent|PRIVATE_LABEL|HIDDEN|m-01/u);
  expect(await choices.browse({ ...query, purpose: 'workflow' }, 1, turn)).toMatchObject({
    models: [{ choice: 'inherit' }],
  });
  expect(review).toHaveBeenCalledOnce();
  expect(choices.active).toBe(false);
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
  expect(actual.boundRequest('summary', 'm-01', 'openai', { model: 'm-01' })).toBe(false);
  expect(actual.summaryEffort()).toBe('high');
  expect(
    actual.boundRequest('summary', 'm-01', 'openai', {
      model: 'm-01',
      reasoningEffort: actual.summaryEffort(),
    }),
  ).toBe(true);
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

it('retains a selection across picker updates and still checks tool capability', async () => {
  const { choices, entries } = inventory('chat');
  try {
    const key = await keyOf(choices);
    const route = choices.admit({ key }, 'worker', true, {});
    if ('reason' in route) throw Error(route.reason);
    for (const patch of [{ favorite: true }, { lastSelectedAt: 171 }, { observedAt: 174 }]) {
      entries[1] = { ...row(1), ...patch };
      expect(route.valid()).toBe(true);
      expect(route.returns()).toBe(true);
      expect(choices.retained([key], route)()).toBe(true);
    }
    entries[1] = { ...row(1), toolsQualified: false };
    expect(route.valid()).toBe(false);
    expect(route.returns()).toBe(false);
    expect(choices.retained([key], route)()).toBe(false);
  } finally {
    choices.close();
  }
});

it('samples each distinct native connection once per review and never reuses a status page for dispatch', async () => {
  const { choices, entries, load, captureConnection } = inventory('chat');
  for (let i = entries.length; i < 800; i++) entries.push(row(i));
  const answer = await choices.browse({ ...query, review: true }, 1, {});
  if (!('models' in answer)) throw new Error('Missing roster');
  expect(captureConnection).toHaveBeenCalledTimes(1);
  const routes = answer.models
    .filter((item) => item.choice !== 'inherit')
    .map((item) => {
      const route = choices.admit({ key: item.choice }, 'worker', true, {});
      if ('reason' in route) throw new Error('Missing choice');
      return route;
    });
  expect(routes).toHaveLength(5);
  const tail = await choices.browse(query, 134, {});
  expect(tail).toHaveProperty('models.0');
  load.mockClear();
  expect(routes.every(inspectRoutes())).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
  entries.length = 0;
  expect(routes.some(inspectRoutes())).toBe(false);
  expect(load).toHaveBeenCalledTimes(2);
  expect(routes.some((route) => route.valid())).toBe(false);
  expect(load).toHaveBeenCalledTimes(2 + routes.length);
});

it('releases an unused task at turn end and permits retry only before launch on the same turn', async () => {
  const { choices } = inventory('task');
  const turn = {};
  const end = choices.beginTurn(turn);
  const first = await choices.browse({ ...query, review: true }, 1, turn);
  if (!('models' in first)) throw new Error('No permission');
  const key = first.models[1]?.choice;
  if (!key) throw new Error('No second choice');
  const issued = choices.admit({ key }, 'worker', true, {});
  if ('reason' in issued) throw new Error(issued.reason);
  issued.releaseClaim();
  expect(issued.valid()).toBe(false);
  const same = choices.admit({ key }, 'worker', true, {});
  if ('reason' in same) throw new Error(same.reason);
  same.releaseClaim();
  end();
  const other = {};
  choices.beginTurn(other);
  expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
  expect(await choices.browse(query, 1, other)).toMatchObject({ models: [{ choice: 'inherit' }] });
  expect(choices.actions.inspect()).toHaveLength(0);
});
it('detects a membership change between pages without revealing a hidden account count', async () => {
  const { choices } = inventory('chat');
  const turn = {};
  await choices.browse({ ...query, review: true }, 1, turn);
  expect(choices.actions.inspect()[0]?.withdraw()).toBe(true);
  expect(await choices.browse(query, 2, turn)).toMatchObject({
    status: 'refused',
    reason: 'Model choices changed. Start again at page 1.',
  });
  expect(await choices.browse(query, 1, turn)).toHaveProperty('nextPage', 2);
  expect(await choices.browse(query, 2, turn)).toHaveProperty('nextPage', 3);
});
it('shows native prices in USD and a distinct tools state when reviewing an official model', async () => {
  const { choices, entries, review } = inventory('chat', undefined, undefined, true);
  entries.splice(0, entries.length, { ...row(0), modelId: 'gpt-5.5', toolsQualified: false });
  await choices.browse({ purpose: 'synthesis', tools: false, review: true }, 1, {});
  const option = review.mock.calls[0]?.[0].options[0];
  expect(option?.facts).toContain('Input / output $5 / $30 per M');
  expect(option?.facts).toContain('context tiers apply');
  expect(option?.facts).toContain('Tools · unavailable');
  expect(option?.facts).not.toContain('microcents');
  expect(choices.actions.inspect()[0]?.details).toContain('Final synthesis');
});
it('refuses interactive-only attempts on an alternate route and keeps qualified USD schedules under a cap', async () => {
  const { choices, entries, cap, review } = inventory('chat');
  entries[1] = { ...row(1), toolAttempt: true };
  entries[2] = { ...row(2), independentAttempt: true };
  entries[3] = {
    ...row(3),
    verifiedUsd: true,
    priceKnown: true,
    priceKind: 'metered',
    schedule: {
      unit: 'USD',
      contextTiers: [],
      timeRules: [
        {
          weekdaysUtc: [1],
          startUtc: '08:00',
          endUtc: '11:00',
          multiplier: '2',
          meters: ['input_tokens'],
          evidenceRef: 'operator',
        },
      ],
      rates: [
        { meter: 'requests', per: 1, quantityUnit: 'requests', amount: '0.001' },
        { meter: 'input_tokens', per: 1000000, quantityUnit: 'tokens', amount: '1.7' },
        { meter: 'output_tokens', per: 1000000, quantityUnit: 'tokens', amount: '2.5' },
      ],
    },
  };
  const first = await choices.browse({ ...query, review: true }, 1, {});
  expect(JSON.stringify(first)).not.toMatch(/m-01|m-02/u);
  const option = review.mock.calls[0]?.[0].options.find((row) => row.title === 'm-03');
  expect(option?.facts).toContain('Input $1.7 per M / output $2.5 per M');
  expect(option?.facts).toContain('$0.001 per request');
  cap();
  expect(await choices.browse(query, 1, {})).toMatchObject({
    models: [
      {
        model: 'm-03',
        pricing: {
          kind: 'metered',
          unit: 'USD per million tokens',
          input: '1.7',
          output: '2.5',
          baseRatesOnly: true,
          timeMultipliers: ['2'],
          perRequest: '0.001',
        },
      },
    ],
  });
});
it('keeps the chat route alive on discovery, respects its effort restriction on inheritance and retires disclosures', async () => {
  const { choices, review } = inventory('chat', 'high');
  const turn = {};
  choices.beginTurn(turn);
  const answer = await choices.browse({ ...query, review: true, query: 'parent' }, 1, turn);
  if (!('models' in answer)) throw new Error('No models');
  expect(answer.models[0]).toMatchObject({ choice: 'inherit', efforts: ['high'] });
  const key = answer.models[1]?.choice;
  if (!key) throw new Error('Missing grant');
  const route = choices.admit({ key }, 'worker', true, {});
  if ('reason' in route) throw new Error(route.reason);
  expect(choices.admit({ key: 'inherit', effort: 'low' }, 'worker', true, {})).toHaveProperty(
    'reason',
  );
  expect(choices.admit({ key: 'inherit' }, 'worker', true, {})).toMatchObject({ effort: 'high' });
  const stop = vi.fn();
  route.revoke(stop);
  review.mockImplementationOnce((card) => {
    card.decision([0], 'discover');
    return Promise.resolve(true);
  });
  await choices.browse({ ...query, review: true, query: 'parent' }, 1, turn);
  expect(stop).not.toHaveBeenCalled();
  expect(choices.allowsDiscovery(key, 'turn')).toBe(true);
  expect(choices.actions.inspect()[0]?.withdraw()).toBe(true);
  expect(stop).toHaveBeenCalledOnce();
  expect(choices.allowsDiscovery(key, 'turn')).toBe(false);
});

it('retires stale restrictions across ask, plan and a new approval without reviving handles', async () => {
  const { choices, mode, review } = inventory('chat', 'high');
  const old = await keyOf(choices);
  mode('plan');
  expect(choices.actions.inspect()[0]?.details).toContain('Expired');
  review.mockImplementationOnce((card) => {
    card.decision([0], 'chat', 'low');
    return Promise.resolve(true);
  });
  const next = await keyOf(choices);
  expect(choices.actions.inspect()).toHaveLength(1);
  expect(choices.admit({ key: next }, 'worker', true, {})).toMatchObject({ effort: 'low' });
  mode('ask');
  expect(choices.admit({ key: old }, 'worker', true, {})).toHaveProperty('reason');
  expect(choices.admit({ key: next }, 'worker', true, {})).toHaveProperty('reason');
});

it('keeps approved facts on upgrade without reactivating a discovery key for dispatch', async () => {
  const { choices, review, load } = inventory('discover');
  const old = await keyOf(choices);
  review.mockImplementationOnce((card) => {
    card.decision([0], 'chat', 'low');
    return Promise.resolve(true);
  });
  const key = await keyOf(choices);
  expect(choices.admit({ key: old }, 'worker', true, {})).toHaveProperty('reason');
  expect(choices.allowsDiscovery(old, 'delegate', key)).toBe(true);
  const scope = {};
  load.mockClear();
  for (let n = 0; n < 60; n++)
    expect(choices.allowsDiscovery(old, 'turn', undefined, scope)).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
  choices.actions.inspect()[0]?.withdraw();
  expect(choices.allowsDiscovery(old, 'turn')).toBe(false);
});

it('uses native billing and distinct wire efforts only on the official endpoint', async () => {
  let custom = false;
  const entry = { ...row(1), provider: 'deepseek', modelId: 'deepseek-v4-pro' };
  delete entry.effortTiers;
  const choices = new WorkerChoices({
    catalog: {
      load: () => ({ entries: [entry], refreshedAt: undefined }),
      captureConnection: () => () => true,
      endpointKind: () => (custom ? 'custom' : 'official'),
    },
    parent: { provider: entry.provider, model: entry.modelId },
    capped: () => true,
    current: () => true,
    mode: () => 'ask',
    parentCurrent: () => true,
    review: () => Promise.resolve(false),
  });
  expect(await choices.browse({ ...query, tools: false }, 1, {})).toMatchObject({
    models: [
      {
        choice: 'inherit',
        pricing: { kind: 'metered' },
        efforts: ['off', 'low', 'high', 'max'],
        adapterAliases: ['medium → high'],
      },
    ],
  });
  custom = true;
  expect(await choices.browse({ ...query, tools: false }, 1, {})).toMatchObject({ models: [] });
});

it.each([true, false])(
  'keeps grouped facts for an admitted worker after turn end, peer used %s',
  async (both) => {
    const { choices } = inventory('task');
    const turn = {};
    const end = choices.beginTurn(turn);
    const answer = await choices.browse({ ...query, review: true }, 1, turn);
    if (!('models' in answer) || !answer.models[1] || !answer.models[2])
      throw new Error('Missing choices');
    const first = answer.models[1].choice;
    const second = answer.models[2].choice;
    const permission = () =>
      choices.actions.inspect().find((row) => row.title === answer.models[2]?.model);
    const unclaimed = permission();
    expect(unclaimed?.details).toContain('Unclaimed');
    const a = choices.admit({ key: first }, 'worker', true, {});
    if ('reason' in a) throw new Error(a.reason);
    if (both)
      expect(choices.admit({ key: second }, 'worker', true, {})).not.toHaveProperty('reason');
    expect(a.receivesFacts(second)).toBe(true);
    choices.identifyAssignment(a.owner, 'work-lead', 1);
    choices.retainFacts([first, second], a.owner);
    expect(permission()?.details).toContain('Facts for work-lead · revision 1');
    expect(unclaimed?.withdraw()).toBe(false);
    end();
    expect(a.receivesFacts(second)).toBe(true);
    expect(choices.allowsDiscovery(second, 'turn')).toBe(false);
    expect(choices.admit({ key: second }, 'worker', true, {})).toHaveProperty('reason');
    a.finish();
    expect(a.returns()).toBe(true);
    expect(a.receivesFacts(second)).toBe(true);
    expect(
      choices.actions
        .inspect()
        .find((row) => row.title === answer.models[2]?.model)
        ?.withdraw(),
    ).toBe(true);
    expect(a.receivesFacts(second)).toBe(false);
  },
);

it('does not transfer discovery or another role to an inherited worker', async () => {
  const { choices } = inventory('discover');
  const key = await keyOf(choices);
  expect(choices.allowsDiscovery(key, 'delegate', 'inherit')).toBe(false);
  const chat = inventory('chat').choices;
  const result = await chat.browse(
    { ...query, purpose: 'workflow', review: true, query: 'm-01' },
    1,
    {},
  );
  if (!('models' in result) || !result.models[0]) throw new Error('Expected workflow model');
  expect(chat.allowsDiscovery(result.models[0].choice, 'delegate', 'inherit')).toBe(false);
});

it('releases grouped permissions after the last return in each of 65 consecutive reviews', async () => {
  const { choices } = inventory('task');
  for (let i = 0; i < 65; i++) {
    const turn = {};
    const end = choices.beginTurn(turn);
    const reply = await choices.browse({ ...query, review: true }, 1, turn);
    if (!('models' in reply) || !reply.models[1] || !reply.models[2])
      throw new Error('Missing options');
    const first = reply.models[1].choice,
      second = reply.models[2].choice;
    const a = choices.admit({ key: first }, 'worker', true, {});
    const b = choices.admit({ key: second }, 'worker', true, {});
    if ('reason' in a || 'reason' in b) throw new Error('Expected both choices');
    const ids = reply.models.slice(1).map((row) => row.choice);
    const releaseA = choices.retainFacts(ids, a.owner),
      releaseB = choices.retainFacts(ids, b.owner);
    end();
    a.finish();
    releaseA();
    a.releaseReturn();
    expect(b.receivesFacts(first)).toBe(true);
    b.finish();
    b.releaseReturn();
    releaseB();
    expect(choices.actions.inspect()).toHaveLength(0);
    expect(a.returns() || b.returns()).toBe(false);
  }
});

it('shows the exact local account label to the operator and falls back safely for an ambiguous match', () => {
  const { choices, entries } = inventory('chat');
  const root = entries[0];
  if (!root) throw new Error('Expected parent entry');
  entries[0] = { ...root, alias: 'Parent operator only' };
  expect(choices.recipient()).toContain('Parent operator only');
  entries.push({ ...root, alias: 'Other account' });
  expect(choices.recipient()).not.toContain('Parent operator only');
  expect(choices.recipient()).toContain('parent');
});

it('rechecks the live inherited effort independently for workflow and synthesis', async () => {
  const { choices, load, captureConnection } = inventory('chat', 'high');
  const turn = {};
  choices.beginTurn(turn);
  const plan = {
    goal: 'Review',
    required: [{ id: 'check', deliverable: 'Report' }],
    scout: {
      choice: { key: 'inherit' },
      reason: 'Scope',
      instruction: 'List',
      tools: ['list_directory' as const],
      inputs: [{ id: 'area', kind: 'directory' as const, path: '.' }],
    },
    reviewers: [{ key: 'inherit' }],
    synthesis: { key: 'inherit' },
  };
  const original = new AdaptiveRoutes(choices, ['list_directory']);
  expect(original.resolve(plan, 'Review')).toBeUndefined();
  const projection = {};
  expect(captureConnection).toHaveBeenCalledOnce();
  load.mockClear();
  expect(choices.currentParent(projection)).toBe(true);
  expect(original.current(projection)).toBe(true);
  expect(original.current(projection)).toBe(true);
  expect(load).toHaveBeenCalledOnce();
  expect(original.current()).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
  const prior = original.witnesses();
  await choices.browse({ ...query, purpose: 'workflow', review: true, query: 'parent' }, 1, turn);
  expect(choices.inheritedLimit('workflow')?.effort).toBe('high');
  expect(original.current()).toBe(false);
  expect(prior()).toBe(false);
  const next = new AdaptiveRoutes(choices, ['list_directory']);
  expect(next.resolve(plan, 'Review')).toBeUndefined();
  expect(next.current()).toBe(true);
  const valid = next.witnesses();
  expect(valid()).toBe(true);
  await choices.browse(
    { ...query, tools: false, purpose: 'synthesis', review: true, query: 'parent' },
    1,
    turn,
  );
  expect(next.current()).toBe(false);
  expect(valid()).toBe(false);
});
it('keeps a stale inherited cap visible and closed until review or explicit withdrawal', async () => {
  const { choices, mode, review } = inventory('chat', 'high');
  const turn = {};
  choices.beginTurn(turn);
  const result = await choices.browse({ ...query, review: true, query: 'parent' }, 1, turn);
  if (!('models' in result)) throw new Error('Expected choices');
  mode('plan');
  expect(choices.actions.inspect()[0]?.details).toContain('Expired');
  expect(choices.actions.inspect()[0]?.details).toContain(
    'Direct catalog agents keep their configured effort',
  );
  review.mockImplementationOnce((request) => {
    request.decision(
      request.options.flatMap((option, index) => (option.title === parent.model ? [index] : [])),
      'discover',
    );
    return Promise.resolve(true);
  });
  await choices.actions.review('worker');
  expect(review).toHaveBeenCalledTimes(2);
  expect(choices.actions.inspect()[0]?.details).toContain('Expired');
  expect(choices.inheritedEffort('high')?.reason).toContain('expired');
  expect(choices.admit({ key: 'inherit' }, 'worker', true, {})).toMatchObject({
    reason: 'Inherited effort limit expired. Review or withdraw it in Activity.',
  });
  choices.actions.inspect()[0]?.withdraw();
  expect(choices.inheritedEffort('low')).toBeUndefined();
  expect(choices.admit({ key: 'inherit', effort: 'low' }, 'worker', true, {})).toMatchObject({
    scope: 'inherited',
    effort: 'low',
  });
});

it('applies a later effort restriction only on its reviewed account and model', async () => {
  const { choices, entries } = inventory('chat', 'high');
  const route = (which: string) => ({
    provider: 'local-pair',
    model: 'm-01',
    route: which,
    routeKey: (which === 'one' ? 'a' : 'b').repeat(64),
  });
  const first = route('one'),
    second = route('two');
  entries[1] = {
    ...row(1),
    provider: first.provider,
    deployment: first,
    routeId: first.route,
    effortTiers: ['low', 'high'],
  };
  await keyOf(choices);
  expect(
    choices.inheritedEffort('low', undefined, {
      provider: first.provider,
      model: first.model,
      deployment: first,
    })?.reason,
  ).toContain('limited to high');
  expect(
    choices.inheritedEffort('low', undefined, {
      provider: second.provider,
      model: second.model,
      deployment: second,
    }),
  ).toBeUndefined();
  expect(choices.inheritedEffort('low')).toBeUndefined();
  choices.close();
});

it('stops grouped account preparation when the operator skips a pending review', async () => {
  const entries: ModelPickerEntry[] = [];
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

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let preparation: Promise<boolean> | undefined;
  const capture = vi.fn(async () => {
    await held;
    return () => true;
  });
  const choices = new WorkerChoices({
    catalog: {
      load: () => ({ entries, refreshedAt: undefined }),
      captureConnection: () => () => true,
      captureWorkerAccount: capture,
    },
    parent,
    current: () => true,
    parentCurrent: () => true,
    mode: () => 'ask',
    capped: () => false,
    review: (review) => {
      preparation = review.prepare?.([0, 1]);
      return Promise.resolve(false);
    },
  });
  try {
    await choices.browse({ ...query, review: true }, 1, {});
    expect(capture).toHaveBeenCalledOnce();
    release();
    expect(await preparation).toBe(false);
    expect(capture).toHaveBeenCalledOnce();
    expect(choices.actions.inspect()).toEqual([]);
  } finally {
    release();
    choices.close();
  }
});

it('distinguishes mandatory reasoning, optional reasoning and unknown controls without a selected effort', async () => {
  const definition = bundledProviderDefinitions().find((item) => item.id === 'gemini');
  const base = definition?.models?.find((item) => item.kind === 'chat');
  if (!definition || !base) throw new Error('Missing native model');
  const projected = projectPublishedBuiltInModels({
    roster: {
      definitions: [
        {
          ...definition,
          models: ['gemini-2.5-pro', 'gemini-2.5-flash'].map((id) => ({ ...base, id })),
        },
      ],
      catalogProviderIds: new Set(),
    },
    observations: [],
    providerSlug: (id) => id,
    now: Date.parse('2026-12-12T09:00:00Z'),
  });
  const { entries, choices, review } = inventory('chat');
  entries.splice(0, entries.length, ...projected, {
    ...row(1),
    provider: 'gemini',
    modelId: 'unknown-variant',
    effortTiers: [],
  });
  const result = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
  if (!('models' in result)) throw new Error(result.reason);
  const mandatory = result.models.find((item) => item.model === 'gemini-2.5-pro');
  expect(mandatory).toMatchObject({ reasoning: 'required', minimumReasoningTokens: 128 });
  expect(mandatory?.efforts).not.toContain('off');
  expect(result.models.find((item) => item.model === 'gemini-2.5-flash')).toMatchObject({
    reasoning: 'optional',
  });
  expect(result.models.find((item) => item.model === 'unknown-variant')).toMatchObject({
    reasoning: 'unknown',
    efforts: [],
  });
  expect(
    review.mock.calls[0]?.[0].options.find((item) => item.title === 'gemini-2.5-pro')?.facts,
  ).toContain('Reasoning required · Minimum 128 tokens');
  if (!mandatory) throw new Error('Missing required model');
  expect(
    choices.admit({ key: mandatory.choice, effort: 'off' }, 'worker', false, {}),
  ).toHaveProperty('reason');
});

it.each(['workflow', 'synthesis'] as const)(
  'applies a later %s pin to the exact retained choice',
  async (purpose) => {
    const { choices, review } = inventory('task', 'high');
    const turn = {};
    choices.beginTurn(turn);
    const browse = (model: string, role = purpose) =>
      choices.browse(
        { purpose: role, tools: role === 'workflow', review: true, query: model },
        1,
        turn,
      );
    const offered = await browse('m-01');
    if (!('models' in offered) || !offered.models[0]) throw new Error('Missing choice');
    const key = offered.models[0].choice;
    const route = choices.admit({ key }, purpose, purpose === 'workflow', {});
    if ('reason' in route) throw new Error(route.reason);
    expect(route.effort).toBe('high');
    const valid = choices.retained([key], route);
    route.releaseReturn();
    expect(valid()).toBe(true);
    review.mockImplementation(async (card) => {
      await card.prepare?.([0]);
      card.decision([0], 'chat', 'low');
      return true;
    });
    await browse('parent');
    await browse('m-01', purpose === 'workflow' ? 'synthesis' : 'workflow');
    expect(valid()).toBe(true);
    await browse('m-01');
    expect(choices.inheritedLimit(purpose, { provider: 'openai', model: 'm-01' })?.effort).toBe(
      'low',
    );
    expect(valid()).toBe(false);
  },
);

it.each(['workflow', 'synthesis'] as const)(
  'checks the parent policy and excludes the specialist limit for %s',
  async (purpose) => {
    const limits = {
      parentMaxCostMicrocents: 0,
      parentCostWarn: true,
      childMaxCostMicrocents: 150,
    };
    const capped = (role: ModelPurpose) => choiceRequiresPricing(role, false, limits);
    const { choices } = inventory('task', undefined, capped);
    const turn = {};
    choices.beginTurn(turn);
    const request = { purpose, tools: purpose === 'workflow' };
    expect(capped('worker')).toBe(true);
    expect(await choices.browse(query, 1, turn)).toMatchObject({ models: [] });
    const offered = await choices.browse({ ...request, review: true, query: 'm-01' }, 1, turn);
    if (!('models' in offered) || !offered.models[0])
      throw new Error('Missing unpriced workflow role');
    const key = offered.models[0].choice;
    const route = choices.admit({ key }, purpose, request.tools, {});
    if ('reason' in route) throw new Error(route.reason);
    expect(route.valid()).toBe(true);
    expect(choiceRequiresPricing(purpose, true, limits)).toBe(true);
    limits.childMaxCostMicrocents = 0;
    limits.parentMaxCostMicrocents = 100;
    expect(capped('worker')).toBe(false);
    expect(route.valid()).toBe(false);
    expect(choices.admit({ key: 'inherit' }, purpose, request.tools, {})).toHaveProperty('reason');
    expect(await choices.browse(request, 1, turn)).toMatchObject({ models: [] });
    limits.parentCostWarn = false;
    expect(capped('worker')).toBe(true);
    route.releaseReturn();
  },
);

it('binds real capacity but ignores picker-only window references and display rules', async () => {
  const { choices, entries } = inventory('chat');
  const key = await keyOf(choices);
  const bound = choices.admit({ key }, 'worker', true, {});
  if ('reason' in bound) throw new Error(bound.reason);
  entries[1] = { ...row(1), catalogContextReference: 1_000_000 };
  expect(bound.valid()).toBe(true);
  entries[1] = { ...row(1), unverifiedWindow: true };
  expect(bound.valid()).toBe(true);
  entries[1] = { ...row(1), contextWindowTokens: 64_000 };
  expect(bound.valid()).toBe(false);
});

it.each(['task', 'chat'] as const)(
  'preflights %s without spending the real claim',
  async (scope) => {
    const { choices } = inventory(scope);
    const turn = {};
    const end = choices.beginTurn(turn);
    const page = await choices.browse({ ...query, review: true }, 1, turn);
    if (!('models' in page)) throw new Error('No reviewed models');
    const key = page.models[1]?.choice;
    if (!key) throw new Error('No choice');
    if (scope === 'task') expect(choices.reviewPermission({ key }, true, {})).toBeUndefined();
    const quoted = choices.reviewPermission({ key }, true, turn);
    expect(quoted?.scope).toBe(scope);
    expect(choices.reviewPermission({ key }, true, turn)?.permission).toBe(quoted?.permission);
    const first = choices.admit({ key }, 'worker', true, {});
    if ('reason' in first) throw new Error(first.reason);
    if (scope === 'task') expect(choices.reviewPermission({ key }, true, turn)).toBeUndefined();
    first.releaseClaim();
    end();
    expect(!!choices.reviewPermission({ key }, true, turn)).toBe(scope === 'chat');
    choices.withdraw();
    expect(choices.reviewPermission({ key }, true, turn)).toBeUndefined();
    expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
  },
);

it.each(['task', 'chat'] as const)(
  'checks two assignments before binding a %s choice on one slot',
  async (scope) => {
    const { choices, load } = inventory(scope);
    const mandate = new WorkMandate();
    const release = mandate.begin('user');
    const end = choices.beginTurn(mandate.turn);
    const page = await choices.browse({ ...query, review: true }, 1, mandate.turn);
    if (!('models' in page)) throw new Error('No reviewed models');
    const key = page.models[1]?.choice;
    if (!key) throw new Error('No choice');
    const ids = ['a', 'b'];
    const plan = {
      operation: 'op',
      source: 'capture',
      objective: 'compare',
      generation: 1,
      recipient: 'root',
      purpose: 'inspect',
      positions: ids.map((id) => ({
        id,
        subject: id,
        predicate: 'compare',
        occurrence: 1,
        members: [id],
        role: 'reader',
        choice: { key },
        method: 'inspect',
        after: [],
      })),
    };
    const estimate = {
      requests: 1,
      questions: 0,
      evidenceBytes: 100,
      microcents: 2,
      durationMs: 10,
    };
    const host = {
      choices,
      mandate,
      instruction: 'Review the files with exactly 2 reviewers',
      requirements: {
        complete: true,
        deterministic: false,
        workflow: false,
        independentSections: 2,
      },
      alternatives: [
        {
          kind: 'parallel' as const,
          assignments: 2,
          starts: 2,
          recipients: 2,
          durationMs: 30,
          microcents: 6,
          current: true,
          independentJoin: true,
          provenBenefit: true,
        },
      ],
      reviewed: (_: string, proposal: ReviewPlan) => proposal.generation === 1,
      estimate: () => ({ estimate, validThrough: 60 }),
      inventory: { id: 'capture', bytes: 10, sizes: [5, 5], members: ids, current: () => true },
      allowance: {
        attempts: 2,
        residents: 1,
        requests: 3,
        questions: 0,
        evidenceBytes: 300,
        microcents: 7,
        deadline: 60,
      },
      now: 1,
      preparationMicrocents: 1,
      close: estimate,
    };
    const check = () => considerReview(host, plan);
    const nested = { ...host, residency: { leads: [ids[0]], maxDepth: 2, captures: 2 } };
    expect(considerReview(nested, plan)).toEqual({ state: 'held', reason: 'scope' });
    expect(considerReview({ ...host, instruction: 'Preview the review' }, plan).state).toBe(
      'inactive',
    );
    expect(considerReview(host, { ...plan, generation: 2 })).toEqual({
      state: 'held',
      reason: 'scope',
    });
    expect(check().state).toBe(scope === 'task' ? 'held' : 'proposal');
    if (scope === 'task') {
      const estimateWithExtraFields = () => ({
        ...host.estimate(),
        permission: {},
        scope: 'task' as const,
      });
      expect(considerReview({ ...host, estimate: estimateWithExtraFields }, plan)).toMatchObject({
        state: 'held',
        reason: 'permission',
      });
    }
    if (scope === 'chat') {
      for (const field of [
        'preparation',
        'cap',
        'close',
        'route',
        'quality',
        'instruction',
        'time',
      ]) {
        const current = {
          ...host,
          allowance: { ...host.allowance },
          close: { ...host.close },
          alternatives: host.alternatives.map((row) => ({ ...row })),
        };
        const result = considerReview(
          {
            ...current,
            get preparationMicrocents() {
              return current.preparationMicrocents;
            },
            get now() {
              return current.now;
            },
            get instruction() {
              return current.instruction;
            },
            estimate: () => {
              if (field === 'preparation') current.preparationMicrocents++;
              if (field === 'cap') current.allowance.microcents--;
              if (field === 'close') current.close.microcents++;
              if (field === 'route')
                for (const route of current.alternatives) route.current = false;
              if (field === 'quality')
                for (const route of current.alternatives)
                  Object.assign(route, { quality: 'insufficient' });
              if (field === 'instruction') current.instruction = 'Preview';
              if (field === 'time') current.now = 60;
              return host.estimate();
            },
          },
          plan,
        );
        expect(result.state, field).toBe('held');
      }
      let generation = 1;
      expect(
        considerReview(
          {
            ...host,
            reviewed: (_, p) => p.generation === generation,
            estimate: () => {
              generation++;
              return host.estimate();
            },
          },
          plan,
        ),
      ).toMatchObject({ state: 'held', reason: 'scope' });
      load.mockClear();
      const preview = check();
      expect(load.mock.calls.length).toBeLessThanOrEqual(2);
      if (preview.state !== 'proposal') throw new Error('Missing preview');
      expect(Object.isFrozen(preview.route.chosen)).toBe(true);
      expect(Object.isFrozen(preview.summary)).toBe(true);
      const [a, b] = plan.positions;
      expect(
        considerReview(host, {
          ...plan,
          positions: [
            { ...a, members: ids },
            { ...b, after: ['a'], when: { position: 'a', outcome: 'equal' } },
          ],
        }),
      ).toEqual({ state: 'held', reason: 'scope' });
      expect(
        considerReview({ ...host, inventory: { ...host.inventory, current: () => false } }, plan),
      ).toEqual({ state: 'held', reason: 'inventory' });
    }
    const first = choices.admit({ key }, 'worker', true, {});
    if ('reason' in first) throw new Error(first.reason);
    first.releaseClaim();
    if (scope === 'chat') {
      let forecasts = 0;
      const changed = considerReview(
        {
          ...host,
          estimate: () => {
            if (++forecasts === 2) choices.withdraw();
            return host.estimate();
          },
        },
        plan,
      );
      expect(changed).toEqual({ state: 'held', reason: 'permission' });
      expect(forecasts).toBe(2);
      expect(first.valid()).toBe(false);
      expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
      expect(load).toHaveBeenCalled();
      expect(check()).toEqual({ state: 'held', reason: 'permission' });
    }
    end();
    expect(choices.reviewPermission({ key }, true, mandate.turn)).toBeUndefined();
    expect(choices.admit({ key }, 'worker', true, {})).toHaveProperty('reason');
    release();
    expect(check().state).toBe('inactive');
  },
);
