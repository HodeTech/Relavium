import { describe, it, expect } from 'vitest';
import { ToolDeniedByUserError } from '@relavium/core';
import { scriptedProvider, scriptedResolver } from './test-support.js';
import { authoredHttp, httpDisclosure } from './http-review.js';
import { networkReviewDocument } from '../render/tui/tool-review-projection.js';
import {
  acknowledgeToolReview,
  initialToolReview,
  reduceToolReviewKey,
  reviewInspected,
  toolReviewPage,
} from '../render/tui/tool-review-model.js';

const url = 'https://docs.example:8443/guide?q=%C4%B0zmir&lang=tr';
const destination = 'primary anthropic/model, fallback 1 openai/model';
describe('one reviewed HTTP request', () => {
  it.each([
    { url: 'https://docs.example/#secret' },
    { url: 'https://docs.example/?token=canary' },
    { url: 'https://docs.example/?t%6Fken=canary' },
    { url: 'https://a:b@docs.example/' },
    { url: 'https://docs.example/%00' },
    { url: 'https://docs.example/%ZZ' },
    { url: 'https://docs.example/' + 'x'.repeat(4096) },
    { url, headers: { Authorization: 'Bearer canary' } },
    { url, headers: { Host: 'hidden.example' } },
    { url, headers: { Accept: 'text/plain', accept: 'text/html' } },
    { url, headers: { Cookie: 'session=canary' } },
    { url, headers: { Accept: 'invalid\nline' } },
    { url, body: 'not allowed on GET' },
    { url, method: 'POST', body: '\u202ehello' },
    { url, method: 'POST', body: 'x'.repeat(4096) },
  ])('refuses unsafe or unreviewable data #%#', (args) => {
    expect(() => httpDisclosure(args, { url: args.url }, destination)).toThrow(
      ToolDeniedByUserError,
    );
  });
  it('requires identity and freshness proof for primary and fallback even when the endpoint is official', () => {
    const access = {
      domains: () => ['docs.example'],
      permits: () => true,
      suspended: () => false,
      observe: () => () => undefined,
    };
    const plan = {
      provider: 'anthropic' as const,
      model: 'claude-sonnet-4-6',
      tools: ['http_request'],
      fallback_chain: [{ provider: 'openai' as const, model: 'gpt-5', max_attempts: 1 }],
    };
    const base = {
      ...scriptedResolver([]),
      resolveProvider: () => scriptedProvider([]),
      endpointKind: () => 'official' as const,
    };
    const endpointBaseIdentity = (id: string) => 'https://' + id + '.example';
    expect(authoredHttp(access, plan, { ...base, endpointBaseIdentity })).toBeUndefined();
    expect(authoredHttp(access, plan, { ...base, endpointCurrent: () => true })).toBeUndefined();
    let live = true;
    const profile = authoredHttp(access, plan, {
      ...base,
      endpointBaseIdentity,
      endpointCurrent: (id) => id !== 'openai' || live,
    });
    expect(profile?.available()).toBe(true);
    live = false;
    expect(profile?.available()).toBe(false);
    expect(profile?.recipientsCurrent()).toBe(false);
  });
  it('checks the immutable admitted destination and preserves the exact query', () => {
    expect(() => httpDisclosure({ url }, { url: 'https://other.example' }, destination)).toThrow(
      ToolDeniedByUserError,
    );
    const review = httpDisclosure({ url }, { url }, destination);
    expect(review.target).toContain('GET docs.example:8443');
    expect(review.fields).toContainEqual({ name: 'URL', value: url });
    expect(review.fields).toContainEqual({ name: 'Models', value: destination });
  });
  it.each([
    [80, 24],
    [100, 30],
  ])('locks approval through the last page at %ix%i', (cols, rows) => {
    const preview = httpDisclosure(
      { url, method: 'POST', body: 'İzmir '.repeat(500) },
      { url },
      destination,
    );
    const doc = networkReviewDocument(preview);
    let state = initialToolReview('approval', 'one', doc);
    const card = toolReviewPage(state, cols, rows);
    if (!card) throw new Error('Missing card');
    state = acknowledgeToolReview(state, card);
    expect(reviewInspected(state)).toBe(false);
    state = { ...state, screen: 'full' };
    let pages = 0;
    for (;;) {
      const page = toolReviewPage(state, cols, rows);
      if (!page || ++pages > 20) throw new Error('Missing or unbounded pages');
      expect(page.valid).toBe(true);
      expect(reduceToolReviewKey(state, 'y', { ctrl: true }, true, page, false, 0).kind).toBe(
        'none',
      );
      state = acknowledgeToolReview(state, page);
      if (page.next === undefined) {
        expect(reduceToolReviewKey(state, 'g', { ctrl: true }, true, page, false, 0).kind).toBe(
          'none',
        );
        expect(reduceToolReviewKey(state, 'y', { ctrl: true }, true, page, false, 0).kind).toBe(
          'approve',
        );
        break;
      }
      state = { ...state, cursor: page.next };
    }
    expect(pages).toBeGreaterThan(1);
  });
});
