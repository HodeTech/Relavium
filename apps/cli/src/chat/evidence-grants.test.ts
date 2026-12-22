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
