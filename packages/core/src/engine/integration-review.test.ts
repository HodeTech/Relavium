import { expect, it } from 'vitest';
import {
  IntegrationReview,
  type IntegrationPlan,
  type IntegrationObservation,
} from './integration-review.js';

const command = {
  executable: 'vitest',
  arguments: 'selected',
  environment: 'env',
  directory: 'project',
  permission: 'approved',
  isolation: 'local',
  output: 'private',
};
const first = {
  file: 'policy',
  expectedCandidate: 'one',
  before: 'old',
  after: 'new',
  metadata: 'mode',
  rule: 'limit',
  consumers: ['runtime'],
};
const last = { ...first, expectedCandidate: 'two', file: 'settings', consumers: ['user'] };
const plan: IntegrationPlan = {
  scope: 'root',
  baseline: 'base',
  operatorEdits: 'edits',
  failures: ['known'],
  command,
  checks: ['default', 'zero'],
  heldOut: ['zero'],
  changes: [first, last],
};
const fact = {
  reader: 'runtime',
  file: 'policy',
  version: 'old',
  evidence: 'line',
  rule: 'limit',
  proposal: 'new',
  severity: 'high',
} as const;
function prepare() {
  const owner = {};
  const job = new IntegrationReview(owner, plan);
  expect(job.observe(fact)).toBe(true);
  expect(job.observe({ ...fact, file: 'settings' })).toBe(true);
  expect(job.seal(owner, job.preview())).toBe(true);
  const ticket = job.begin(owner, 'root', 'base', 'one', first);
  if (!ticket) throw Error();
  return { job, owner, ticket };
}
it('separates parallel evidence from ownership, duplicates and fresh decisions', () => {
  const owner = {};
  const job = new IntegrationReview(owner, plan);
  expect(job.observe({ ...fact, version: 'different' })).toBe(false);
  expect(job.observe(fact)).toBe(true);
  expect(job.observe({ ...fact, reader: 'policy' })).toBe(false);
  expect(job.observeFinding({ ...fact, reader: 'other' })).toBe('duplicate');
  expect(job.observeFinding({ ...fact, file: 'foreign' })).toBe('invalid');
  expect(job.seal(owner, job.preview())).toBe(false);
  job.observe({ ...fact, file: 'settings' });
  const review = job.preview();
  job.observe({ ...fact, reader: 'test', proposal: 'different' });
  expect(job.preview().disagreements).toEqual(['policy']);
  expect(job.seal(owner, review)).toBe(false);
  expect(job.seal({}, job.preview())).toBe(false);
  expect(job.seal(owner, job.preview())).toBe(true);
  expect(job.begin({}, 'root', 'base', 'one', first)).toBeUndefined();
  expect(
    job.begin(owner, 'root', 'base', 'one', { ...first, metadata: 'changed' }),
  ).toBeUndefined();
  expect(job.inspect('root', 'base').current).toBe(false);
  expect(job.begin(owner, 'root', 'base', 'one', first)).toBeUndefined();
});
it.each(['denied', 'unsupported', 'uncertain', 'conflict'] as const)(
  'stops at %s and never retries a partial integration',
  (outcome) => {
    const { owner, job, ticket } = prepare();
    expect(job.settle({}, ticket, outcome)).toBe(false);
    expect(job.settle(owner, { ...ticket }, outcome)).toBe(false);
    expect(job.begin(owner, 'root', 'base', 'two', last)).toBeUndefined();
    expect(job.settle(owner, ticket, outcome)).toBe(true);
    expect(job.settle(owner, ticket, 'applied')).toBe(false);
    expect(job.begin(owner, 'root', 'base', 'two', last)).toBeUndefined();
    expect(job.inspect('root', 'base').files.map((row) => row.effect)).toEqual([
      outcome,
      'skipped',
    ]);
  },
);
it('retains a late applied receipt while refusing a changed candidate', () => {
  const { owner, job, ticket } = prepare();
  job.stop(owner);
  job.settle(owner, ticket, 'applied', {
    candidate: 'changed',
    content: 'new',
    operatorEdits: 'updated',
  });
  expect(job.inspect('root', 'changed')).toMatchObject({
    files: [{ effect: 'applied' }, { effect: 'skipped' }],
    check: 'stale',
  });
});
function checked() {
  const { owner, job, ticket } = prepare();
  job.settle(owner, ticket, 'applied', {
    candidate: 'one',
    content: 'new',
    operatorEdits: 'edits',
  });
  expect(job.startCheck(owner, 'root', 'one', 'test', command)).toBeUndefined();
  const second = job.begin(owner, 'root', 'one', 'two', last);
  if (!second) throw Error();
  job.settle(owner, second, 'applied', {
    candidate: 'two',
    content: 'new',
    operatorEdits: 'edits',
  });
  expect(
    job.startCheck(owner, 'root', 'two', 'test', { ...command, arguments: 'other' }),
  ).toBeUndefined();
  const check = job.startCheck(owner, 'root', 'two', 'test', command);
  if (!check) throw Error();
  const observation: IntegrationObservation = {
    operation: 'test',
    candidate: 'two',
    command,
    complete: true,
    exit: 0,
    observed: plan.checks.map((id) => ({ id, result: 'passed' })),
  };
  return { owner, job, check, observation };
}
it.each([
  ['verified', {}],
  ['failed', { exit: 1 }],
  ['unverified', { complete: false }],
  ['stale', { candidate: 'one' }],
  ['stale', { operation: 'last-run' }],
  ['stale', { command: { ...command, environment: 'different' } }],
  ['unverified', { observed: [] }],
  ['unverified', { observed: [{ id: 'wrong', result: 'passed' }] }],
  [
    'unverified',
    {
      observed: [
        { id: 'default', result: 'passed' },
        { id: 'default', result: 'passed' },
      ],
    },
  ],
  [
    'unverified',
    {
      observed: [
        { id: 'default', result: 'passed' },
        { id: 'zero', result: 'skipped' },
      ],
    },
  ],
  [
    'failed',
    {
      observed: [
        { id: 'default', result: 'failed' },
        { id: 'zero', result: 'passed' },
      ],
    },
  ],
] satisfies [string, Partial<IntegrationObservation>][])(
  'reports %s for a bound command receipt %j',
  (expected, change) => {
    const { owner, job, check, observation } = checked();
    expect(job.finishCheck(owner, check, { ...observation, ...change })).toBe(true);
    expect(job.finishCheck(owner, check, observation)).toBe(false);
    expect(job.inspect('root', 'two').check).toBe(expected);
    expect(job.inspect('root', 'user-change').check).toBe('stale');
    expect(job.inspect('root', 'two').check).toBe('stale');
  },
);
it.each(['denied', 'unsupported', 'uncertain'] as const)(
  'does not ask another owner after a %s command',
  (result) => {
    const { owner, job, check } = checked();
    expect(job.finishCheck(owner, check, result)).toBe(true);
    expect(job.startCheck(owner, 'root', 'two', 'retry', command)).toBeUndefined();
    expect(job.inspect('root', 'two').check).toBe(result);
  },
);
it('requires distinct targets and independent checks', () => {
  for (const change of [
    { heldOut: [] },
    { heldOut: ['other'] },
    { changes: [first, first] },
    { changes: [first, { ...last, expectedCandidate: 'one' }] },
    { changes: [{ ...first, expectedCandidate: 'base' }] },
    { checks: ['zero', 'zero'] },
  ]) {
    expect(() => new IntegrationReview({}, { ...plan, ...change })).toThrow(/current candidate/);
  }
});

it('requires another review of a higher severity report for the same evidence', () => {
  const owner = {};
  const job = new IntegrationReview(owner, plan);
  job.observe({ ...fact, severity: 'low' });
  job.observe({ ...fact, file: 'settings' });
  const earlier = job.preview();
  expect(job.observe(fact)).toBe(true);
  expect(job.preview().findings).toHaveLength(2);
  expect(job.seal(owner, earlier)).toBe(false);
  expect(job.seal(owner, job.preview())).toBe(true);
});
it('rejects a disposition that returns the baseline after a second distinct edit', () => {
  const { job, owner, ticket } = prepare();
  job.settle(owner, ticket, 'applied', {
    candidate: 'one',
    content: 'new',
    operatorEdits: 'edits',
  });
  const second = job.begin(owner, 'root', 'one', 'second', last);
  if (!second) throw Error();
  job.settle(owner, second, 'applied', {
    candidate: 'base',
    content: 'new',
    operatorEdits: 'edits',
  });
  expect(job.inspect('root', 'base').current).toBe(false);
});
it('retains a late command receipt without promoting a stopped candidate', () => {
  const { job, owner, check, observation } = checked();
  job.stop(owner);
  expect(job.finishCheck(owner, check, observation)).toBe(true);
  observation.observed.length = 0;
  const status = job.inspect('root', 'two');
  expect(status.check).toBe('unverified');
  expect(status.evidence?.observed).toHaveLength(2);
  status.evidence?.observed.splice(0);
  expect(job.inspect('root', 'two').evidence?.observed).toHaveLength(2);
  expect(job.inspect('root', 'other').evidence).toBeUndefined();
});

it.each(['one', 'two'])('rejects unreviewed work during edit %s', (step) => {
  const { owner, job, ticket } = prepare();
  let edit = ticket;
  if (step === 'two') {
    job.settle(owner, ticket, 'applied', {
      candidate: 'one',
      content: 'new',
      operatorEdits: 'edits',
    });
    const next = job.begin(owner, 'root', 'one', 'two', last);
    if (!next) throw Error();
    edit = next;
  }
  expect(
    job.settle(owner, edit, 'applied', {
      candidate: 'unrelated-change',
      content: 'new',
      operatorEdits: 'edits',
    }),
  ).toBe(true);
  expect(job.inspect('root', 'unrelated-change').current).toBe(false);
  expect(job.startCheck(owner, 'root', 'unrelated-change', 'test', command)).toBeUndefined();
});

it.each(['denied', 'uncertain', 'unsupported'] as const)(
  'keeps the %s check disposition when the candidate changes',
  (result) => {
    const { owner, job, check } = checked();
    job.finishCheck(owner, check, result);
    expect(job.inspect('root', 'changed')).toMatchObject({
      check: 'stale',
      disposition: result,
      current: false,
    });
  },
);
it('keeps publication pending until a receipt and never clears a real conflict', () => {
  for (const transient of [true, false]) {
    const { owner, job, ticket } = prepare();
    if (transient) expect(job.inspect('root', 'foreign').current).toBe(false);
    expect(job.startCheck(owner, 'root', 'one', 'early', command)).toBeUndefined();
    expect(job.inspect('root', 'one')).toMatchObject({
      current: !transient,
      files: [{ effect: 'pending' }, { effect: transient ? 'skipped' : 'proposed' }],
    });
    expect(
      job.settle(owner, ticket, 'applied', {
        candidate: 'one',
        content: 'new',
        operatorEdits: 'edits',
      }),
    ).toBe(true);
    expect(!!job.begin(owner, 'root', 'one', 'two', last)).toBe(!transient);
  }
});
