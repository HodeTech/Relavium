import { it, describe, expect } from 'vitest';
import {
  createReviewDocument,
  projectReviewPage,
  REVIEW_START,
} from '../render/tui/tool-review-projection.js';
import { liveSources } from './live-sources.js';
import type { PageEvidence } from './page-evidence.js';

const url = 'https://docs.example/guide?locale=tr&v=4';
function page(id: string, target = url, text = '30 seconds.'): PageEvidence {
  return {
    id,
    url: target,
    kind: 'Page read',
    retrieved: '2026-12-13T10:00:00Z',
    format: 'text/html',
    title: 'Current guide',
    text,
    excerpt: true,
  };
}
describe('host observations', () => {
  it('keeps hits, attempts and independent reads distinct and matches only the validated URL', () => {
    const book = liveSources();
    book.begin();
    const hit = book.identifier();
    book.search(
      'lookup',
      'Results',
      [{ id: hit, url: url + '#duration', title: 'Guide', snippet: '15 seconds.' }],
      false,
    );
    book.guided('server', 'Unverified', '[K7.1] Page read https://other.example', false);
    book.page('redirect', 'Redirect refused.', { url, id: book.identifier() });
    const unrelated = page(book.identifier(), url + '&dest=elsewhere');
    book.page('other', 'Read', unrelated, unrelated);
    expect(book.hosts()).toEqual(['docs.example']);
    expect(book.details('lookup').some((f) => f.name === 'Same destination')).toBe(false);
    expect(book.details('server').filter((f) => f.name === 'Page read')).toEqual([]);
    expect(book.details('redirect').some((f) => f.name === 'Page attempt')).toBe(true);
    const read = page(book.identifier());
    book.page('guide', 'Read', read, read);
    expect(book.details('lookup')).toContainEqual({
      name: 'Same destination',
      value: read.id + ' · Page read',
    });
    expect(JSON.stringify(book.details('lookup'))).toContain('15 seconds.');
    expect(book.details('guide')).toContainEqual({ name: 'Page text', value: '30 seconds.' });
    expect(book.details('guide')).toContainEqual({
      name: 'Same destination',
      value: hit + ' · Search hit',
    });
    expect(book.details('K7.1')).toEqual([]);
    expect(liveSources().identifier()).not.toBe(hit);
    book.clear();
    expect(book.hosts()).toEqual([]);
    expect(book.details('guide')).toEqual([]);
    book.page('late', 'Late', read, read);
    expect(book.details('late')).toEqual([]);
  });
  it('renders separate masked lines for read-only evidence on an 80-column terminal', () => {
    const book = liveSources();
    book.begin();
    const text =
      'Mode | Timeout (s)\nFast | 30\nSlow | 60\nif ok:\n    run()\npassword=synthetic-password';
    const sample = page(book.identifier(), url, text);
    book.page('guide', 'Read', sample, sample);
    const fields = book.details('guide');
    const preview = { kind: 'operation' as const, fields };
    const show = (document: ReturnType<typeof createReviewDocument>) =>
      projectReviewPage(document, REVIEW_START, 80, 60, false, false, false, true).rows;
    const rows = show(createReviewDocument(preview, { evidence: fields }));
    expect(rows.some((line) => line.endsWith('Fast | 30'))).toBe(true);
    expect(rows.some((line) => line.endsWith('Slow | 60'))).toBe(true);
    expect(rows.some((line) => line.endsWith('    run()'))).toBe(true);
    expect(rows.join('')).not.toContain('synthetic-password');
    expect(rows.join('')).not.toContain('<U+000A>');
    expect(show(createReviewDocument(preview)).join('')).toContain('<U+000A>');
  });
  it('expires all hits of the same call together', () => {
    const book = liveSources();
    book.begin();
    book.search(
      'pair',
      'Results',
      ['One', 'Two'].map((title) => ({
        id: book.identifier(),
        url,
        title,
        snippet: null,
      })),
      false,
    );
    for (let i = 0; i < 30; i++) book.guided(String(i), 'Received', 'text', false);
    expect(book.details('pair').filter((f) => f.name === 'Search hit')).toHaveLength(2);
    book.guided('another', 'Received', 'text', false);
    expect(book.details('pair')).toEqual([]);
    expect(book.hosts()).toEqual([]);
    expect(book.details('0').length).toBeGreaterThan(0);
  });
  it('evicts the oldest complete evidence by count and byte budget', () => {
    const book = liveSources();
    book.begin();
    for (let i = 0; i < 33; i++) book.guided(String(i), 'Received', 'passage', false);
    expect(book.details('0')).toEqual([]);
    expect(book.details('1').length).toBeGreaterThan(0);
    book.begin();
    const text = '🧑🏽‍💻'.repeat(1000);
    for (let i = 0; i < 10; i++) {
      const read = page(book.identifier(), url, text);
      book.page('large-' + String(i), 'Read', read, read);
    }
    expect(book.details('large-0')).toEqual([]);
    const fields = book.details('large-9');
    expect(
      fields
        .filter((f) => f.name.startsWith('Page text'))
        .map((f) => f.value)
        .join(''),
    ).toBe(text);
    expect(fields.every((f) => !/[\p{Cs}]/u.test(f.value))).toBe(true);
    expect(createReviewDocument({ kind: 'operation', fields }).valid).toBe(true);
  });
});
