import { expect, it } from 'vitest';
import { ReviewRecord, type ReviewRecordOwner } from './review-record.js';

function setup() {
  const reader = {};
  let allowed = true;
  let changed = false;
  const owner: ReviewRecordOwner = {
    reader,
    objective: 'Check the effective duration',
    current: () => allowed,
    remaining: () => 2,
    supported: (entry) =>
      entry.kind !== 'decision' &&
      entry.sources.every((source) => source.version === (changed ? 'v2' : 'v1')),
    rechecked: (prior, entry) =>
      prior.kind === 'refuted' &&
      entry.kind === 'observation' &&
      entry.sources.some((source) => source.version === 'v2'),
    resolve: (prior) => prior.kind !== 'refuted' && prior.kind !== 'disputed',
  };
  const record = new ReviewRecord(owner);
  return {
    record,
    reader,
    withdraw: () => {
      allowed = false;
    },
    change: () => {
      changed = true;
      record.changed('rule', 'v2');
    },
  };
}
const rejected = {
  kind: 'refuted',
  id: 'inclusive',
  text: 'Boundary probe failed at 10',
  sources: [{ member: 'rule', version: 'v1' }],
};
const proposal = { base: 0, put: [rejected], resolved: [], next: 'Check profile' };
it('isolates sibling and root revisions and reopens exactly the changed premise', () => {
  const a = setup(),
    b = setup(),
    root = setup();
  expect(a.record.apply(a.reader, proposal)).toBe('applied');
  expect(
    b.record.apply(b.reader, { ...proposal, put: [{ ...rejected, text: 'Separate answer' }] }),
  ).toBe('applied');
  expect(root.record.apply(root.reader, proposal)).toBe('applied');
  expect(root.record.apply(root.reader, proposal)).toBe('stale');
  expect(a.record.view(b.reader)).toBeUndefined();
  expect(a.record.apply(b.reader, proposal)).toBe('unavailable');
  expect(a.record.apply(a.reader, { ...proposal, base: 1, resolved: ['inclusive'] })).toBe(
    'unresolved',
  );
  expect(
    a.record.apply(a.reader, {
      ...proposal,
      base: 1,
      put: [{ ...rejected, id: 'override', kind: 'decision' }],
    }),
  ).toBe('unsupported');
  expect(JSON.stringify(a.record)).toBe('{}');
  a.record.changed('other', 'v2');
  expect(a.record.view(a.reader)).toMatchObject({ revision: 1, facts: [rejected] });
  a.change();
  expect(a.record.view(a.reader)).toMatchObject({
    revision: 2,
    facts: [],
    outstanding: ['inclusive'],
  });
  expect(a.record.apply(a.reader, { ...proposal, base: 2 })).toBe('unsupported');
  expect(
    a.record.apply(a.reader, {
      ...proposal,
      base: 2,
      put: [{ ...rejected, kind: 'observation', sources: [{ member: 'other', version: 'v2' }] }],
    }),
  ).toBe('unresolved');
  expect(a.record.view(a.reader)?.outstanding).toEqual(['inclusive']);
  expect(
    a.record.apply(a.reader, {
      ...proposal,
      base: 2,
      put: [{ ...rejected, kind: 'observation', sources: [{ member: 'rule', version: 'v2' }] }],
    }),
  ).toBe('applied');
  expect(a.record.view(a.reader)?.outstanding).toEqual([]);
  a.withdraw();
  expect(a.record.view(a.reader)).toBeUndefined();
  expect(b.record.view(b.reader)?.revision).toBe(1);
  root.record.close();
  expect(root.record.view(root.reader)).toBeUndefined();
});
it('holds oversized revisions atomically and refuses extra model fields', () => {
  const { reader, record } = setup();
  expect(record.apply(reader, { ...proposal, internal: 'extra' })).toBe('invalid');
  expect(record.apply(reader, { ...proposal, put: [rejected, rejected] })).toBe('invalid');
  expect(
    record.apply(reader, {
      ...proposal,
      put: Array.from({ length: 32 }, (_, i) => ({
        ...rejected,
        id: 'f' + i,
        text: 'x'.repeat(2048),
      })),
    }),
  ).toBe('full');
  expect(record.view(reader)?.revision).toBe(0);
  expect(record.apply(reader, proposal)).toBe('applied');
});

it('does not retarget an existing record when its host starts another task', () => {
  const reader = {};
  const owner = {
    reader,
    objective: 'Original',
    current: () => true,
    remaining: () => 3,
    supported: () => true,
    resolve: () => false,
  };
  const record = new ReviewRecord(owner);
  expect(record.apply(reader, proposal)).toBe('applied');
  owner.objective = 'Changed';
  expect(record.view(reader)).toBeUndefined();
  owner.reader = {};
  expect(record.view(owner.reader)).toBeUndefined();
  expect(record.apply(owner.reader, proposal)).toBe('unavailable');
});

it('rejects a first observation retired during its final ownership check', () => {
  const reader = {};
  let retire = false;
  const record: ReviewRecord = new ReviewRecord({
    reader,
    objective: 'Review the duration',
    remaining: () => 4,
    current: () => {
      if (retire) {
        retire = false;
        record.changed('rule', undefined);
      }
      return true;
    },
    supported: (entry) => {
      retire = entry.id === 'inclusive';
      return true;
    },
    resolve: () => false,
  });
  const other = { ...rejected, id: 'other', sources: [{ member: 'other', version: 'v1' }] };
  expect(record.apply(reader, { ...proposal, put: [other] })).toBe('applied');
  expect(record.apply(reader, { ...proposal, base: 1 })).toBe('stale');
  expect(record.view(reader)).toMatchObject({ revision: 1, facts: [other], outstanding: [] });
});
