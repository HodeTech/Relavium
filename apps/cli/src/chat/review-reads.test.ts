import { assessReview } from '@relavium/core';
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
  return { source, revoked, items, reads: new ReviewReads(source) };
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

it('rechecks the live consumer, including a method on its prototype', () => {
  const { reads } = setup(1);
  class Consumer {
    reader = {};
    active = true;
    current() {
      return this.active;
    }
  }
  for (const client of [
    new Consumer(),
    {
      reader: {},
      active: true,
      current() {
        return this.active;
      },
    },
  ]) {
    const handle = reads.observe('item-0', client);
    if (!handle) throw new Error('Missing observation');
    expect(reads.view(handle, client.reader)?.text).toBe('item 0');
    client.active = false;
    expect(reads.view(handle, client.reader)).toBeUndefined();
  }
  reads.close();
});

it('fits all five replacement receipts after 999 reads without adding obligations', () => {
  const { source, items } = setup(1000);
  const positions = Array.from({ length: 200 }, (_, i) => ({
    id: 'p' + i,
    subject: 's' + i,
    occurrence: 1,
    predicate: 'compare',
    role: 'reader',
    method: 'supplied',
    choice: { key: 'inherit' },
    after: [],
    members: items.slice(5 * i, 5 * i + 5).map((item) => item.id),
  }));
  const estimate = { requests: 1, questions: 0, durationMs: 1, evidenceBytes: 100, microcents: 1 };
  const proposal = assessReview(
    {
      operation: 'job',
      source: source.inventory.id,
      objective: 'check',
      generation: 1,
      purpose: 'inspect',
      recipient: 'root',
      replacement: 'p199',
      positions,
    },
    {
      inventory: source.inventory,
      now: 1,
      preparationMicrocents: 0,
      allowance: {
        attempts: 201,
        residents: 2,
        requests: 202,
        questions: 0,
        evidenceBytes: 20200,
        microcents: 202,
        deadline: 1000,
      },
      close: estimate,
      reviewed: () => true,
      quote: () => ({ estimate, permission: {}, scope: 'chat', validThrough: 1000 }),
    },
  );
  if (proposal.state !== 'eligible') throw new Error('Missing reservation');
  expect(proposal.summary).toMatchObject({
    observations: 1000,
    receiptCapacity: 1005,
    attempts: 201,
  });
  const reads = new ReviewReads(source, proposal.summary);
  const owners = new Map<string, object>();
  try {
    for (const entry of [...items.slice(0, 999), ...items.slice(-5)]) {
      const reader = {};
      const handle = reads.observe(entry.id, { reader, current: () => true });
      if (!handle) throw new Error('Missing receipt');
      expect(reads.view(handle, reader)).toEqual(entry);
      owners.set(entry.id, reader);
    }
    expect(reads.counts.logical).toBe(1004);
    expect(owners.size).toBe(1000);
  } finally {
    reads.close();
  }
});

it('enforces reserved read bytes even with spare receipt capacity', () => {
  const { source } = setup(2);
  const pool = new ReviewReads(source, { readBytes: 6, receiptCapacity: 2 });
  const owner = { reader: {}, current: () => true };
  expect(pool.observe('item-0', owner)).toBeDefined();
  expect(pool.observe('item-1', owner)).toBeUndefined();
  expect(pool.counts.bytes).toBe(6);
  pool.close();
});

it('invalidates only the unavailable consumer of a shared observation', () => {
  const { reads } = setup(1);
  const reader = {},
    sibling = {},
    equivalence = {};
  let failed = false;
  const handle = reads.observe('item-0', {
    reader,
    equivalence,
    current: () => {
      if (failed) throw Error('Unavailable');
      return true;
    },
  });
  const other = reads.observe('item-0', { reader: sibling, equivalence, current: () => true });
  if (!handle || !other) throw Error('Missing read');
  failed = true;
  expect(reads.recheck('item-0')).toBe(1);
  failed = false;
  expect(reads.view(handle, reader)).toBeUndefined();
  expect(reads.view(other, sibling)?.text).toBe('item 0');
  expect(reads.counts.physical).toBe(1);
  reads.close();
});
