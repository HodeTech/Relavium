import { describe, it, expect } from 'vitest';
import { ToolDeniedByUserError } from '@relavium/core';
import type { ProviderResolver } from '../engine/providers.js';
import { scriptedProvider, scriptedResolver } from './test-support.js';
import { authoredHttp, httpDisclosure } from './http-review.js';
import { fullStatusRow } from '../render/tui/tool-review-screen.js';
import { networkReviewDocument, projectReviewPage } from '../render/tui/tool-review-projection.js';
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
  it('requires identity and freshness proof for primary and fallback even when the endpoint is official', async () => {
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
      resolveProvider: (id: string) => scriptedProvider([], id),
      endpointKind: () => 'official' as const,
    };
    const endpointBaseIdentity = (id: string) => 'https://' + id + '.example';
    expect(
      authoredHttp(access, plan, { ...base, endpointBaseIdentity }, 'owner', () => true),
    ).toBeUndefined();
    expect(
      authoredHttp(access, plan, { ...base, endpointCurrent: () => true }, 'owner', () => true),
    ).toBeUndefined();
    let live = true;
    const profile = authoredHttp(
      access,
      plan,
      {
        ...base,
        endpointBaseIdentity,
        endpointCurrent: (id) => id !== 'openai' || live,
      },
      'owner',
      () => true,
    );
    expect(profile?.available()).toBe(true);
    live = false;
    expect(profile?.available()).toBe(false);
    expect(profile?.recipientsCurrent()).toBe(false);
    const incompatible = {
      ...plan,
      fallback_chain: [
        { provider: 'gemini', model: 'gemini-3.5-live-translate-preview', max_attempts: 1 },
      ],
    };
    const supported = { ...base, endpointBaseIdentity, endpointCurrent: () => true };
    expect(authoredHttp(access, incompatible, supported, 'owner', () => true)).toBeUndefined();
    let binding = 'original';
    const bound: ProviderResolver = {
      ...supported,
      resolveModelEntry: ({ entry }) => ({
        ...scriptedProvider([], entry.provider),
        attemptBinding: entry.index === 1 ? binding : 'unchanged',
      }),
    };
    let invalidate = () => {};
    const watched = authoredHttp(
      {
        ...access,
        observe: (listener) => {
          invalidate = listener;
          return () => {};
        },
      },
      plan,
      bound,
      'owner',
      () => true,
    );
    expect(watched?.available()).toBe(true);
    const declined = watched?.pending({
      confirm: () => {
        binding = 'revoked';
        invalidate();
        return Promise.resolve({ outcome: 'reject' });
      },
    });
    const review = declined?.context.reviewNetwork({ url }, { url });
    if (!review) throw new Error('missing review');
    await expect(
      declined?.context.approval?.confirm?.(
        { toolId: 'http_request', action: 'egress', preview: {}, unredactedPreview: {} },
        undefined,
        { preview: review, privateReview: review, callId: 'call' },
      ),
    ).resolves.toEqual({ outcome: 'reject' });
    declined?.close();
    binding = 'original';
    const pending = watched?.pending(undefined);
    expect(pending?.context.reviewNetwork({ url }, { url }).target).toContain('2 models');
    binding = 'other';
    expect(watched?.recipientsCurrent()).toBe(false);
    expect(watched?.available()).toBe(false);
    expect(() => pending?.admit({ url })).toThrow(ToolDeniedByUserError);
    pending?.close();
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
  it.each([2, 260, 3500])('preserves and counts all %i consecutive spaces in one view', (count) => {
    const body = 'a' + ' '.repeat(count) + 'b';
    const preview = httpDisclosure({ url, method: 'POST', body }, { url }, destination);
    const document = networkReviewDocument(preview);
    const page = projectReviewPage(document, { line: 0, offset: 0 }, 74, 12);
    expect(page.valid).toBe(true);
    expect(page.next).toBeUndefined();
    const line = 'Body "a<SP:' + String(count) + '>b"';
    expect(page.rows).toContain(line);
    expect(page.maskedRows).toContain(line);
    const state = initialToolReview('approval', 'spaces', document);
    expect(reviewInspected(state)).toBe(false);
    expect(reviewInspected(acknowledgeToolReview(state, page))).toBe(true);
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
    const progress = new Set<string>();
    let pages = 0;
    for (;;) {
      const page = toolReviewPage(state, cols, rows);
      if (!page || ++pages > 20) throw new Error('Missing or unbounded pages');
      expect(page.valid).toBe(true);
      expect(reduceToolReviewKey(state, 'y', { ctrl: true }, true, page, false, 0).kind).toBe(
        'none',
      );
      const status = fullStatusRow({
        page,
        document: doc,
        inspected: state.inspected,
        revealed: false,
        numeric: false,
        columns: cols,
      });
      expect(status).toContain('Review bytes');
      expect(status).toContain(page.next === undefined ? 'All shown' : 'Next unread');
      expect(progress.has(status)).toBe(false);
      progress.add(status);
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
