import { expect, it } from 'vitest';
import { ReviewPlanSchema } from './review-plan.js';

const first = {
  id: 'first',
  subject: 'subject',
  predicate: 'compare',
  occurrence: 1,
  members: ['a', 'b'],
  role: 'reader',
  choice: { key: 'inherit' },
  method: 'inspect',
  after: [],
};
const plan = {
  operation: 'review',
  generation: 1,
  source: 'capture',
  objective: 'equality',
  recipient: 'root',
  purpose: 'inspect',
  positions: [first],
};

it('bounds live proposals and refuses invented authority at every level', () => {
  expect(ReviewPlanSchema.parse(plan)).toEqual(plan);
  for (const change of [
    { generation: 0 },
    { generation: 33 },
    { approved: true },
    { operation: 'Review\n' },
    { positions: [{ ...first, children: [] }] },
    { positions: [{ ...first, members: [] }] },
    { positions: [{ ...first, choice: { key: 'inherit', approved: true } }] },
    { positions: [{ ...first, when: { position: 'x', outcome: 'missing' } }] },
    { positions: [{ ...first, when: { position: 'x', outcome: 'equal', auto: true } }] },
    { positions: Array.from({ length: 201 }, () => first) },
  ])
    expect(ReviewPlanSchema.safeParse({ ...plan, ...change }).success).toBe(false);
});
