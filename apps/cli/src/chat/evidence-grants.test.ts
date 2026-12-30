import { it, expect } from 'vitest';
import { EvidenceGrants } from './evidence-grants.js';

it('intersects every revision and purpose and never rehydrates historical labels', () => {
  const owner = new EvidenceGrants();
  const first = owner.issue([{ id: 'one', revision: 1, source: 'worker-result' }]);
  const second = owner.issue([{ id: 'two', revision: 1, source: 'worker-tool' }]);
  const third = owner.issue([{ id: 'one', revision: 2, source: 'worker-result' }]);
  const joint = owner.intersect(first, second);
  if (!joint) throw new Error('Missing intersection');
  expect(joint).toEqual(owner.intersect(second, first));
  expect(owner.allows(first, 'continue', 'one')).toBe(true);
  expect(owner.allows(first, 'continue', 'two')).toBe(false);
  expect(owner.allows(joint, 'continue', 'one')).toBe(false);
  expect(owner.allows(joint, 'handoff', 'two')).toBe(false);
  expect(new EvidenceGrants().allows(joint, 'turn')).toBe(false);
  expect(new EvidenceGrants().intersect(first, joint)).toBeUndefined();
  owner.bind(
    (entry, purpose) => purpose !== 'summary' && !(entry.id === 'one' && entry.revision === 1),
  );
  expect(owner.allows(first, 'turn')).toBe(false);
  expect(owner.allows(joint, 'turn')).toBe(false);
  expect(owner.allows(third, 'turn')).toBe(true);
  expect(owner.allows(third, 'summary')).toBe(false);
});

it('retains the exact restrictions at 255 and 256, including every batch order', () => {
  const facts = Array.from({ length: 257 }, (_, i) => ({
    id: String(i),
    revision: 1,
    source: 'worker-result' as const,
  }));
  for (const n of [255, 256]) {
    const owner = new EvidenceGrants();
    const required = facts.slice(0, n);
    const full = owner.issue(required);
    const combinations = new Set<string>();
    for (const width of [1, 2, 4, 8, 32])
      for (const reverse of [false, true]) {
        const values = reverse ? [...required].reverse() : required;
        let total = owner.base;
        for (let i = 0; i < n; i += width) {
          const batch = owner.issue(values.slice(i, i + width));
          const joined = owner.intersect(total, batch);
          if (!joined) throw new Error('Missing eligible scope');
          combinations.add(batch.audience);
          combinations.add(joined.audience);
          total = joined;
        }
        expect(total).toEqual(full);
      }
    expect(combinations.size).toBeGreaterThan(n);
    for (const blocked of [0, Math.floor(n / 2), n - 1]) {
      for (const recipient of ['turn', 'summary', 'continue', 'handoff', 'delegate'] as const) {
        owner.bind((entry, purpose) => entry.id !== String(blocked) || purpose !== recipient);
        expect(owner.allows(full, recipient)).toBe(false);
        const rebuilt = owner.issue(required.filter((item) => item.id !== String(blocked)));
        expect(owner.allows(rebuilt, recipient)).toBe(true);
      }
    }
    expect(() => owner.issue(facts)).toThrow('Evidence limit');
  }
});
it('reuses a combination at the last occupied slot but refuses a new revision', () => {
  const owner = new EvidenceGrants();
  const entry = (revision: number) => ({ id: 'first', revision, source: 'worker-result' as const });
  for (let i = 1; i <= 4095; i++) owner.issue([entry(i)]);
  const final = owner.issue([entry(1), entry(2)]);
  expect(owner.issue([entry(2), entry(1), entry(2)])).toEqual(final);
  expect(owner.intersect(owner.issue([entry(1)]), owner.issue([entry(2)]))).toEqual(final);
  expect(() => owner.issue([entry(4096)])).toThrow('Evidence limit');
  expect(() => owner.intersect(final, owner.issue([entry(3)]))).toThrow('Evidence limit');
  expect(owner.allows(final, 'summary')).toBe(true);
});
