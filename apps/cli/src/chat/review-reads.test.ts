import { expect, it } from 'vitest';
import { captureSuppliedReview } from './review-source.js';
import { ReviewReads } from './review-reads.js';

function setup(count: number) {
  const revoked = new Set<object>();
  const items = Array.from({ length: count }, (_, i) => ({
    id: 'item-' + i,
    path: 'docs/' + i,
    version: 'v1',
    text: 'item ' + i,
  }));
  const source = captureSuppliedReview(
    {
      project: 'p',
      selector: 'literal',
      excluded: [],
      current: () => true,
      canRead: (_, __, reader) => !revoked.has(reader),
    },
    {},
    [{ total: count, offset: 0, final: true, items }],
  );
  if (!source) throw new Error('Missing snapshot');
  return { revoked, items, reads: new ReviewReads(source) };
}

it.each([20, 100, 200])('rechecks disjoint evidence linearly for %i positions', (size) => {
  const { items, reads } = setup(size * 5);
  try {
    const reader = {};
    const receipts = items.map(({ id }) => {
      const handle = reads.observe(id, { reader, current: () => true });
      if (!handle) throw new Error('Missing handle');
      expect(reads.recheck(id)).toBe(0);
      return handle;
    });
    for (const [index, handle] of receipts.entries())
      expect(reads.view(handle, reader)).toEqual(items[index]);
    expect(reads.counts).toMatchObject({
      physical: size * 5,
      logical: size * 5,
      rechecked: size * 10,
    });
    if (size === 200)
      expect(reads.observe('item-0', { reader, current: () => true })).toBeUndefined();
  } finally {
    reads.close();
  }
  expect(reads.counts.bytes).toBe(0);
});

it('keeps independent and revoked reads apart even when immutable bytes match', () => {
  const { reads, revoked } = setup(1);
  const readers = Array.from({ length: 6 }, () => ({}));
  const same = {};
  let stopped = false;
  const handles = readers.map((reader, index) => {
    const handle = reads.observe('item-0', {
      reader,
      current: () => index !== 0 || !stopped,
      ...(index < 3 ? { equivalence: same } : index === 3 ? { equivalence: {} } : {}),
    });
    if (!handle) throw new Error('Missing read');
    return { reader, handle };
  });
  expect(reads.counts).toMatchObject({ physical: 4, logical: 6 });
  const [first, second, third] = handles;
  if (!first || !second || !third) throw new Error('Missing consumers');
  expect(reads.view(first.handle, third.reader)).toBeUndefined();
  stopped = true;
  revoked.add(second.reader);
  expect(reads.recheck('item-0')).toBe(2);
  revoked.clear();
  expect(reads.view(second.handle, second.reader)).toBeUndefined();
  expect(reads.view(third.handle, third.reader)?.text).toBe('item 0');
  reads.close();
  expect(reads.view(third.handle, third.reader)).toBeUndefined();
});
