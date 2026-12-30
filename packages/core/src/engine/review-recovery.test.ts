import { it, expect } from 'vitest';
import {
  recoverReview,
  verifyManifest,
  type RecoveryItem,
  type ReviewRequirement,
} from './review-recovery.js';

function fixture(release = true) {
  const rows: ReviewRequirement[] = Array.from({ length: 10 }, (_, i) => ({
    position: i + 1,
    section: 'a',
    subject: 'p' + i,
    role: !release ? 'fixed' : i === 0 ? 'source' : i === 9 ? 'recheck' : 'comparison',
    originals: Array.from({ length: !release ? 1 : i === 9 ? 0 : 5 }, (_, j) => ({
      member: 'm' + i + '_' + j,
      version: 'v1',
      unit: 'ms',
      value: i === 1 && j === 1 ? 2 : 1,
    })),
    after: release && i > 0 && i < 9 ? [1] : [],
  }));
  const items: RecoveryItem[] = rows.map((row, i) => {
    const target = row.role === 'recheck' ? 2 : row.position;
    return {
      position: i + 1,
      requirement: row,
      state: 'captured',
      capture: {
        reader: 2,
        procedure: release ? 'release-v1' : 'exact',
        position: i + 1,
        revision: 1,
        attempt: i + 1,
        assignment: 1,
        target,
        depends: (row.role === 'recheck' ? [2] : row.after).map((position) => ({
          position,
          revision: 1,
        })),
        observations: rows[target - 1]?.originals ?? [],
        verdict: release && target === 2 ? 'different' : 'equal',
      },
    };
  });
  return { rows, items };
}
it.each([true, false])('recomputes the reviewed obligations with release=%s', (release) => {
  const { rows, items } = fixture(release);
  expect(verifyManifest(rows)).toEqual(rows);
  expect(recoverReview(items, release)).toMatchObject({
    complete: true,
    supported: 10,
    observations: release ? 50 : 10,
  });
  for (const item of items)
    if (item.state === 'captured') item.capture.procedure = release ? 'exact' : 'release-v1';
  expect(() => recoverReview(items, !release)).toThrow('Invalid recovered');
  expect(recoverReview(items, release)).toMatchObject({ complete: false, supported: 0 });
});
it.each(['source', 'dependency', 'section', 'recheck', 'duplicate'] as const)(
  'checks the %s rule in both the manifest and recovery',
  (change) => {
    const { rows, items } = fixture();
    const [first, second] = rows,
      last = rows.at(-1);
    if (!first?.originals[0] || !second?.originals[0] || !last) throw Error('Missing position');
    if (change === 'source') first.originals[0].value++;
    if (change === 'dependency') second.after = [];
    if (change === 'section') second.section = 'b';
    if (change === 'recheck') last.section = 'b';
    if (change === 'duplicate') second.originals[0] = first.originals[0];
    expect(verifyManifest(rows)).toBeUndefined();
    expect(() => recoverReview(items, true)).toThrow('Invalid recovered');
  },
);
it('withholds dependent evidence without discarding unrelated results', () => {
  const { items } = fixture();
  const second = items[1];
  if (second?.state !== 'captured') throw Error('Missing reading');
  second.capture.depends = [{ position: 1, revision: 2 }];
  expect(recoverReview(items, true)).toMatchObject({ complete: false, supported: 8 });
  items[1] = { position: 2, state: 'withheld' };
  expect(recoverReview(items, true)).toMatchObject({ complete: false, supported: 8 });
  items[0] = { position: 1, state: 'lost' };
  expect(recoverReview(items, true)).toMatchObject({ complete: false, supported: 0 });
});
