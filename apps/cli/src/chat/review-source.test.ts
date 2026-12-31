import { ReviewReads } from './review-reads.js';
import { expect, it } from 'vitest';
import { captureSuppliedReview, type ReviewSourceOwner } from './review-source.js';

const root = {};
const source: ReviewSourceOwner = {
  project: 'p',
  selector: 'supplied',
  excluded: ['docs/private'],
  current: () => true,
  canRead: (_, __, reader) => reader === root,
};
const first = { id: 'a', path: 'docs/A', version: 'v1', text: 'limit < 10' };
const second = { id: 'b', path: 'docs/B', version: 'v1', text: 'limit <= 10' };
const firstPage = { offset: 0, total: 2, final: false, items: [first] };
const lastPage = { offset: 1, total: 2, final: true, items: [second] };
const pages = [firstPage, lastPage];
it('holds incomplete, reordered, duplicated and unsupported supplied inventories', () => {
  for (const group of [
    [],
    [firstPage],
    [lastPage, firstPage],
    [firstPage, firstPage, lastPage],
    [firstPage, { ...lastPage, offset: 0 }],
    [firstPage, { ...lastPage, total: 3 }],
    [{ ...firstPage, final: true }, lastPage],
    [firstPage, { ...lastPage, items: [] }],
    [firstPage, { ...lastPage, items: [first] }],
  ])
    expect(captureSuppliedReview(source, root, group)).toBeUndefined();
  for (const path of [
    'docs/a',
    'docs/Ａ',
    'docs/A/child',
    'docs',
    './docs/b',
    'docs/../B',
    'docs/private/b',
    '/docs/B',
    'docs//B',
    'docs/B.',
  ])
    expect(
      captureSuppliedReview(source, root, [
        firstPage,
        { ...lastPage, items: [{ ...second, path }] },
      ]),
    ).toBeUndefined();
  expect(
    captureSuppliedReview({ ...source, canRead: (path) => path !== second.path }, root, pages),
  ).toBeUndefined();
  const empty = captureSuppliedReview(source, root, [
    { offset: 0, total: 0, final: true, items: [] },
  ]);
  expect(empty?.inventory.members).toEqual([]);
  empty?.release();
  expect(empty?.inventory.current()).toBe(false);
});
it('binds supplied bytes and requires both live readers, including after capture', () => {
  let allowed = true;
  const worker = {},
    sibling = {};
  const original = { ...second };
  const owner = {
    ...source,
    canRead: (_: string, __: string, recipient: object) =>
      recipient === worker || (allowed && recipient === root),
  };
  const capture = captureSuppliedReview(owner, root, [
    firstPage,
    { ...lastPage, items: [original] },
  ]);
  if (!capture) throw new Error('Expected capture');
  const another = captureSuppliedReview(owner, root, pages);
  expect(another?.inventory.id).not.toBe(capture.inventory.id);
  another?.release();
  original.text = 'changed';
  expect(capture.read('b', worker)).toEqual(second);
  expect(capture.read('b', sibling)).toBeUndefined();
  expect(JSON.stringify(capture)).not.toContain(first.text);
  allowed = false;
  expect(capture.inventory.current()).toBe(false);
  expect(capture.read('b', worker)).toBeUndefined();
  capture.release();
  allowed = true;
  expect(capture.read('a', root)).toBeUndefined();
});

it('requires literal, fully typed page data and bounded source metadata', () => {
  const page = { offset: 0, total: 1, final: true, items: [first] };
  for (const shape of [
    null,
    [{ ...page, truncated: true }],
    [{ ...page, items: null }],
    ...[{ kind: 'directory' }, { id: 123 }, { version: undefined }, { text: undefined }].map(
      (fields) => [{ ...page, items: [{ ...first, ...fields }] }],
    ),
  ])
    expect(captureSuppliedReview(source, root, shape)).toBeUndefined();
  for (const metadata of [{ project: 'x'.repeat(1025) }, { selector: 'x'.repeat(1025) }])
    expect(captureSuppliedReview({ ...source, ...metadata }, root, [page])).toBeUndefined();
});

it.each(['project', 'selector', 'excluded'] as const)(
  'holds the original source on %s drift',
  (key) => {
    const owner = { ...source, excluded: [...source.excluded] };
    const view = captureSuppliedReview(owner, root, pages);
    expect(view?.inventory.current()).toBe(true);
    if (key === 'excluded') owner.excluded.push('docs');
    else owner[key] = 'replacement';
    expect(view?.inventory.current()).toBe(false);
    expect(view?.read('a', root)).toBeUndefined();
  },
);

it('retires old receipts when the originating reader loses access even after a new grant', () => {
  let current = true;
  const recipient = {};
  const capture = captureSuppliedReview(
    { ...source, canRead: (_, __, reader) => reader === recipient || current },
    root,
    pages,
  );
  if (!capture) throw new Error('Missing capture');
  const pool = new ReviewReads(capture);
  const receipt = pool.observe('a', { reader: recipient, current: () => true });
  if (!receipt) throw new Error('Missing receipt');
  current = false;
  expect(capture.inventory.current()).toBe(false);
  current = true;
  expect(pool.view(receipt, recipient)).toBeUndefined();
  expect(capture.inventory.current()).toBe(false);
  pool.close();
});

it.each(['inventory', 'origin', 'worker'] as const)(
  'retires the affected authority permanently if the %s check becomes unreadable',
  (boundary) => {
    const worker = {};
    let inaccessible = false;
    function permits(which: typeof boundary) {
      if (inaccessible && which === boundary) throw Error('Unavailable');
      return true;
    }
    const capture = captureSuppliedReview(
      {
        ...source,
        current: () => permits('inventory'),
        canRead: (_path, _version, target) => permits(target === root ? 'origin' : 'worker'),
      },
      root,
      pages,
    );
    if (!capture) throw Error('Expected capture');
    const reads = new ReviewReads(capture);
    const handle = reads.observe('b', { reader: worker, current: () => true });
    if (!handle) throw Error('Expected read');
    inaccessible = true;
    expect(reads.view(handle, worker)).toBeUndefined();
    inaccessible = false;
    expect(reads.view(handle, worker)).toBeUndefined();
    expect(capture.inventory.current()).toBe(boundary === 'worker');
    expect(!!capture.read('a', root)).toBe(boundary === 'worker');
    reads.close();
  },
);

it.each(['throw', 'deny'])(
  'treats every same-reader check as the originating permission (%s)',
  (fault) => {
    let calls = 0,
      failAt = 0;
    const capture = captureSuppliedReview(
      {
        ...source,
        canRead: () => {
          if (++calls !== failAt) return true;
          if (fault === 'throw') throw Error('Unavailable');
          return false;
        },
      },
      root,
      pages,
    );
    if (!capture) throw Error('Missing capture');
    failAt = calls + 2;
    expect(capture.read('a', root)).toEqual(first);
    expect(capture.read('a', root)).toBeUndefined();
    expect(capture.inventory.current()).toBe(false);
  },
);
