import { it, describe, expect } from 'vitest';
import {
  createReviewDocument,
  projectReviewPage,
  REVIEW_START,
} from '../render/tui/tool-review-projection.js';
import { createChatStore, type ChatStoreSnapshot } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { chatGrid } from '../render/tui/chat-grid.js';
import { groupToolCalls, NO_EXPANDED_GROUPS } from '../render/tui/tool-groups.js';
import { transcriptRows, toolCallText } from '../render/tui/chat-projection.js';
import { callListView } from '../render/tui/tool-review-screen.js';
import { liveSources } from './live-sources.js';
import type { PageEvidence } from './page-evidence.js';

const url = 'https://docs.example/guide?locale=tr&v=4';

it('a broken expiry observer cannot fault the send or starve later observers', () => {
  const sources = liveSources();
  sources.page('first', 'Read', { id: 'K1', url }, page('K1'));
  const expired: string[] = [];
  sources.onExpiry(() => {
    throw new Error('display closed');
  });
  sources.onExpiry((calls) => expired.push(...calls));
  sources.discard('first');
  expect(expired).toEqual(['first']);
});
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

function webRows({ state, toolDisplays }: ChatStoreSnapshot, ids: readonly string[]) {
  const entries = groupToolCalls(state.transcript, NO_EXPANDED_GROUPS, toolDisplays).slice(
    0,
    ids.length,
  );
  const calls = entries.flatMap((entry) => {
    if (entry.role !== 'tools' || entry.group) throw new Error('Expected individual Web evidence');
    return entry.calls;
  });
  expect(calls.map((call) => call.id)).toEqual(ids);
  const grid = chatGrid(140);
  const rows = transcriptRows(entries, grid, false, toolDisplays).map((line) => line.text);
  expect(rows).toHaveLength(ids.length);

  // Exercise the aggregate labels separately. The live transcript keeps these calls visible.
  const header = transcriptRows(
    [{ role: 'tools', text: '', calls, group: { id: 'batch', expanded: false } }],
    grid,
    false,
    toolDisplays,
  )
    .map((line) => line.text)
    .join(' ');
  return { rows, header, entries, calls };
}

describe('host observations', () => {
  it.each([1, 2])(
    'keeps each unsent request visible beside a completed read (count=%i)',
    (unsent) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const read = { callId: 'read', toolId: 'read_file' };
      store.applyToolLiveEvent({ ...read, phase: 'started' });
      store.applyToolLiveEvent({ ...read, phase: 'completed', outcome: 'success' });
      for (let i = 0; i < unsent; i++) {
        const call = { callId: String(i), toolId: 'http_request' };
        store.applyToolLiveEvent({ ...call, phase: 'started' });
        store.applyToolLiveEvent({
          ...call,
          phase: 'completed',
          outcome: 'failure',
          networkNotSent: true,
        });
      }
      const { rows, header } = webRows(store.getSnapshot(), [
        'read',
        ...Array.from({ length: unsent }, (_, i) => String(i)),
      ]);
      expect(rows[0]).toMatch(/read_file.*completed/u);
      for (const row of rows.slice(1))
        expect(row).toMatch(/http_request.*failed.*Request not sent/u);
      expect(rows.join(' ')).not.toMatch(/search|credits|unresolved|outcome unknown/iu);
      expect(header).toContain(unsent === 1 ? 'Request not sent' : '2 requests not sent');
      expect(header).not.toMatch(/search|credits|unresolved/iu);
    },
  );
  it('separates an unsent cancellation from a missing reply and a denied search', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    const toolId = 'web_search';
    for (const outcome of ['failure', 'unknown', 'denied'] as const) {
      const call = { callId: outcome, toolId };
      store.applyToolLiveEvent({ ...call, phase: 'started' });
      if (outcome === 'unknown') book.search(outcome, 'Private', [], false, 'unavailable');
      store.applyToolLiveEvent({
        ...call,
        phase: 'completed',
        outcome,
        ...(outcome === 'unknown' ? {} : { networkNotSent: true as const }),
      });
    }
    const { rows, header } = webRows(store.getSnapshot(), ['failure', 'unknown', 'denied']);
    expect(rows[0]).toMatch(/web_search.*failed.*Search not sent/u);
    expect(rows[1]).toMatch(/web_search.*outcome unknown.*May use credits/u);
    expect(rows[1]).not.toMatch(/Exa API|unknown.*unknown/iu);
    expect(rows[1]).not.toMatch(/\bsent\b/iu);
    expect(rows[2]).toMatch(/web_search.*denied.*Search not sent/u);
    expect(rows.filter((row) => row.includes('Search not sent'))).toHaveLength(2);
    expect(rows.filter((row) => row.includes('May use credits'))).toHaveLength(1);
    expect(rows.join(' ')).not.toContain('Private');
    for (const label of [
      '2 searches not sent',
      '1 unresolved',
      '1 denied',
      '1 failed',
      'May use credits',
    ])
      expect(header).toContain(label);
    expect(header).not.toContain('Private');
  });
  it('retains only charge and excerpt facts beyond the 64-call details list', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    function complete(callId: string, toolId: string) {
      store.applyToolLiveEvent({ phase: 'started', callId, toolId });
      store.applyToolLiveEvent({ phase: 'completed', callId, toolId, outcome: 'success' });
    }
    for (const id of ['one', 'two', 'three']) {
      book.search(id, 'Private summary', [], false, 'empty');
      complete(id, 'web_search');
    }
    const read = page(book.identifier());
    book.page('read', 'Private summary', read, read);
    complete('read', 'http_request');
    store.notice('Next tasks');
    book.clear();
    for (let i = 1; i <= 64; i++) {
      complete('later-' + String(i), 'read_file');
      if (i < 60) continue;
      const snapshot = store.getSnapshot();
      const { toolDisplays } = snapshot;
      expect(toolDisplays.size).toBe(64);
      expect(toolDisplays.has('one')).toBe(i === 60);
      expect(toolDisplays.has('read')).toBe(i < 64);
      const {
        rows: visible,
        header,
        entries,
        calls,
      } = webRows(snapshot, ['one', 'two', 'three', 'read']);
      for (const row of visible.slice(0, 3))
        expect(row).toMatch(/web_search.*Sent.*No matches.*May use credits/u);
      expect(visible[3]).toContain('Page excerpt');
      expect(visible[3]).not.toContain('May use credits');
      expect(header).toContain('3 searches sent');
      expect(header).toContain('1 page excerpt');
      expect(header).toContain('May use credits');
      const rows = calls.map((call) => toolCallText(call, toolDisplays.get(call.id)));
      expect(rows.filter((row) => row.includes('May use credits'))).toHaveLength(3);
      expect(rows[3]).toContain('Page excerpt');
      const stored = JSON.stringify({ entries, rows, visible, header });
      for (const privateFact of [url, read.id, read.text, 'Private summary'])
        expect(stored).not.toContain(privateFact);
    }
  });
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
  it.each(['evict', 'clear', 'replace'])('expires an open document immediately on %s', (reason) => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    const callId = 'old',
      toolId = 'http_request';
    store.applyToolLiveEvent({ phase: 'started', callId, toolId });
    const read = page(book.identifier());
    book.page(callId, 'Read', read, read);
    store.applyToolLiveEvent({ phase: 'completed', callId, toolId, outcome: 'success' });
    store.openDetails(callId);
    store.bindReviewVisibility(() => true);
    store.handleReviewInput('/', {});
    store.handleReviewInput('S', {});
    expect(store.getSnapshot().review?.query).toBe('S');
    const displayed = () => JSON.stringify(store.getSnapshot().review?.document?.preview.fields);
    expect(displayed()).toContain(read.text);
    if (reason === 'clear') book.clear();
    else if (reason === 'replace') store.bindSources?.(liveSources());
    else for (let i = 0; i < 32; i++) book.guided(String(i), 'Received', 'passage', false);
    expect(displayed()).not.toContain(read.text);
    expect(displayed()).not.toContain(url);
    expect(displayed()).toContain('expired');
    store.handleReviewInput('b', {});
    expect(store.getSnapshot().review).toMatchObject({ searching: true, query: 'b' });
    store.sealToolPreviews();
  });
  it.each(['search', 'read'])('updates an open %s as a related Auto read finishes', (callId) => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    const lookup = { callId: 'search', toolId: 'web_search' };
    const load = { callId: 'read', toolId: 'http_request' };
    store.applyToolLiveEvent({ ...lookup, phase: 'started' });
    book.search(
      'search',
      'Results',
      [{ id: book.identifier(), url, title: 'Guide', snippet: 'Earlier text' }],
      false,
    );
    store.applyToolLiveEvent({ ...lookup, phase: 'completed', outcome: 'success' });
    store.applyToolLiveEvent({ ...load, phase: 'started' });
    store.openDetails(callId);
    store.bindReviewVisibility(() => true);
    store.handleReviewInput('/', {});
    store.handleReviewInput('P', {});
    expect(store.getSnapshot().review?.query).toBe('P');
    const displayed = () => JSON.stringify(store.getSnapshot().review?.document?.preview.fields);
    expect(displayed()).not.toContain('Same destination');
    const read = page(book.identifier());
    book.page('read', 'Read', read, read);
    store.applyToolLiveEvent({ ...load, phase: 'completed', outcome: 'success' });
    expect(displayed()).toContain('Same destination');
    expect(store.getSnapshot().review).toMatchObject({ searching: true, query: 'P' });
    for (const ch of 'age read') store.handleReviewInput(ch, {});
    expect(store.getSnapshot().review?.query).toBe('Page read');
    store.handleReviewInput('', { return: true });
    expect(store.getSnapshot().review).toMatchObject({ searching: false, message: 'Match found' });
    expect(displayed()).toContain(read.id);
    expect(displayed()).toContain(callId === 'read' ? read.text : 'Earlier text');
    store.sealToolPreviews();
  });
  it('distinguishes reads, excerpts and attempts in the chooser and transcript with fixed labels', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    const toolId = 'http_request';
    const labels = ['Page read', 'Page excerpt', 'Page attempt', 'Page read'];
    for (const [i, label] of labels.entries()) {
      const callId = 'call-' + String(i);
      store.applyToolLiveEvent({ phase: 'started', callId, toolId });
      const read = { ...page(book.identifier()), excerpt: label === 'Page excerpt' };
      const failed = label === 'Page attempt';
      book.page(callId, 'Read', read, failed ? undefined : read);
      store.applyToolLiveEvent({
        phase: 'completed',
        callId,
        toolId,
        outcome: failed ? 'failure' : 'success',
      });
    }
    const calls = [...store.getSnapshot().toolDisplays.values()];
    const list = callListView({ calls, selected: 0, columns: 80, terminalRows: 24 });
    expect(calls).toHaveLength(4);
    for (const [i, call] of calls.entries()) {
      const text = toolCallText({ toolId, id: call.callId, resolved: true }, call);
      const label = (labels[i] ?? '') + ' #' + String(i + 1);
      expect(text).toContain(label);
      expect(list.rows[i]?.text).toContain(label);
      expect(JSON.stringify(book.details(call.callId))).toContain('.' + String(i + 1) + ' · Page');
      expect(text).not.toContain('docs.example');
    }
    store.sealToolPreviews();
  });
  it('finds a whole flag across the preview boundary only in bounded live evidence', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    const call = { callId: 'guide', toolId: 'http_request' };
    store.applyToolLiveEvent({ ...call, phase: 'started' });
    const flag = '--timeout=30';
    const text =
      'a'.repeat(4089) + ' ' + flag + '\nName | Latency\n' + 'b'.repeat(4060) + ' | 30 ms';
    const read = page(book.identifier(), url, text);
    book.page(call.callId, 'Read', read, read);
    store.applyToolLiveEvent({ ...call, phase: 'completed', outcome: 'success' });
    store.openDetails(call.callId);
    store.bindReviewVisibility(() => true);
    store.handleReviewInput('/', {});
    for (const ch of flag) store.handleReviewInput(ch, {});
    store.handleReviewInput('', { return: true });
    expect(store.getSnapshot().review?.message).toBe('Match found');
    const fields = book.details(call.callId);
    expect(fields).toContainEqual({ name: 'Page text', value: text });
    expect(createReviewDocument({ kind: 'operation', fields }).valid).toBe(false);
    const masked = [
      { name: 'Page text', value: 'c'.repeat(4089) + ' password=synthetic-example\nDone' },
    ];
    const doc = createReviewDocument({ kind: 'operation', fields: masked }, { evidence: masked });
    expect(doc.valid).toBe(true);
    expect(doc.masks.length).toBeGreaterThan(0);
    const oversized = [{ name: 'Page text', value: 'x'.repeat(16385) }];
    expect(
      createReviewDocument({ kind: 'operation', fields: oversized }, { evidence: oversized }).valid,
    ).toBe(false);
    const large = Array.from({ length: 3 }, () => ({
      name: 'Page text',
      value: 'x'.repeat(12000),
    }));
    expect(
      createReviewDocument({ kind: 'operation', fields: large }, { evidence: large }).valid,
    ).toBe(false);
    store.sealToolPreviews();
  });
  it('expires every hit and reference when ordinary calls evict its details row', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const book = liveSources();
    store.bindSources?.(book);
    book.begin();
    const hit = book.identifier();
    const search = { callId: 'search', toolId: 'web_search' };
    store.applyToolLiveEvent({ ...search, phase: 'started' });
    book.search(
      search.callId,
      'Results',
      [
        { id: hit, url, title: 'Guide', snippet: 'Earlier text' },
        { id: book.identifier(), url: 'https://archive.example/', title: 'Archive', snippet: null },
      ],
      false,
    );
    store.applyToolLiveEvent({ ...search, phase: 'completed', outcome: 'success' });
    book.begin();
    const load = { callId: 'read', toolId: 'http_request' };
    store.applyToolLiveEvent({ ...load, phase: 'started' });
    const read = page(book.identifier());
    book.page(load.callId, 'Read', read, read);
    store.applyToolLiveEvent({ ...load, phase: 'completed', outcome: 'success' });
    store.openDetails(load.callId);
    const displayed = () => JSON.stringify(store.getSnapshot().review?.document?.preview.fields);
    const local = (i: number) => {
      const call = { callId: 'local-' + String(i), toolId: 'read_file' };
      store.applyToolLiveEvent({ ...call, phase: 'started' });
      store.applyToolLiveEvent({ ...call, phase: 'completed', outcome: 'success' });
    };
    for (let i = 0; i < 62; i++) local(i);
    expect(displayed()).toContain(hit);
    expect(book.hosts()).toEqual(['docs.example', 'archive.example']);
    local(62);
    expect(store.getSnapshot().toolDisplays.has(search.callId)).toBe(false);
    expect(book.hosts()).toEqual([]);
    expect(book.details(search.callId)).toEqual([]);
    expect(displayed()).not.toContain(hit);
    expect(displayed()).toContain(read.text);
    local(63);
    expect(store.getSnapshot().toolDisplays.has(load.callId)).toBe(true);
    store.closeDetails();
    local(64);
    expect(book.details(load.callId)).toEqual([]);
    store.sealToolPreviews();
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
    expect(createReviewDocument({ kind: 'operation', fields }, { evidence: fields }).valid).toBe(
      true,
    );
  });
});
