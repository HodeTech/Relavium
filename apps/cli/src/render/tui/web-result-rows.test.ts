import { expect, it } from 'vitest';
import { withGlyphForm } from './glyphs.js';
import { liveSources } from '../../web/live-sources.js';
import { createChatStore } from './chat-store.js';
import { formatToolCall, wrapTranscript } from './chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

function fixture(toolId: string) {
  const call = { toolId, callId: 'c' };
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  const sources = liveSources();
  sources.begin();
  store.bindSources?.(sources);
  store.applyToolLiveEvent({ ...call, phase: 'started' });
  const details = () => {
    store.openDetails(call.callId);
    return JSON.stringify(store.getSnapshot().review?.document?.preview.fields);
  };
  return { call, store, sources, details };
}

it.each(['failure', 'denied'] as const)(
  'distinguishes a request never sent from expiry after %s',
  (outcome) => {
    const { call, store, details } = fixture('http_request');
    store.applyToolLiveEvent({ ...call, phase: 'completed', outcome, networkNotSent: true });
    expect(details()).toContain('Request not sent');
    expect(details()).not.toContain('expired');
  },
);

it('reports unavailable combined details if the full preview leaves no room for evidence', () => {
  const { call, store, sources, details } = fixture('web_search');
  store.applyToolLiveEvent({
    ...call,
    phase: 'preview',
    preview: {
      kind: 'operation',
      fields: Array.from({ length: 64 }, () => ({ name: 'Data', value: 'value' })),
    },
  });
  sources.guided(call.callId, 'Server text', 'example', false);
  store.applyToolLiveEvent({ ...call, phase: 'completed', outcome: 'success' });
  expect(details()).toContain('Live details unavailable');
});

it.each(['Server text', 'No usable response'] as const)(
  'keeps only the guided status %s on the transcript after clearing live sources',
  (status) => {
    const { call, store, sources, details: openDetails } = fixture('mcp_public_web_search_exa');
    const ok = status === 'Server text';
    const summary = ok
      ? 'Exa MCP · Unverified server text'
      : 'Search sent. No usable response. Check the service before trying again.';
    sources.guided(call.callId, summary, ok ? 'PRIVATE EVIDENCE' : '', false, false, status);
    store.applyToolLiveEvent({
      ...call,
      phase: 'completed',
      summary,
      outcome: ok ? 'success' : 'failure',
    });
    expect(sources.details(call.callId).find((item) => item.name === 'Observed')?.value).toMatch(
      / UTC · Publication date unknown$/u,
    );
    if (ok) {
      const details = openDetails();
      expect(details).toContain('Unverified search response');
      expect(details).toContain('Exa MCP');
      expect(details).toContain('This search did not open any pages.');
      expect(details).toContain('PRIVATE EVIDENCE');
      expect(details).not.toMatch(/Server text|Page read|Suggested URL/iu);
    }
    sources.clear();
    const entries = store.getSnapshot().state.transcript;
    expect(JSON.stringify(entries)).not.toContain('PRIVATE EVIDENCE');
    const row = entries[0];
    if (row?.role !== 'tools') throw new Error('Missing tool row');
    for (const expanded of [false, true]) {
      const text = wrapTranscript([{ ...row, group: { id: 'a', expanded } }], 80)
        .map((line) => line.text)
        .join(' ');
      if (ok) expect(text).not.toContain('Response not verified');
      else expect(text).toContain(status);
      expect(text).not.toMatch(/Server text|Exa MCP|PRIVATE EVIDENCE/u);
    }
  },
);
it('counts a limit skip separately from a failed unsent request in both batch views', () => {
  const skipped = {
    id: '1',
    toolId: 'web_search',
    resolved: true,
    outcome: 'denied',
    webLimit: 'search',
    keyedSearch: 'not-sent',
  } as const;
  const other = {
    id: '2',
    toolId: 'web_search',
    resolved: true,
    outcome: 'failure',
    keyedSearch: 'not-sent',
  } as const;
  expect(formatToolCall(skipped)).toContain('denied');
  expect(formatToolCall(skipped)).toContain('Search limit · skipped this turn · not sent');
  for (const expanded of [false, true]) {
    const text = wrapTranscript(
      [{ role: 'tools', text: '', calls: [skipped, other], group: { id: 'a', expanded } }],
      120,
    )
      .map((line) => line.text)
      .join(' ');
    expect(text).toContain('1 skipped at limit');
    expect(text).toContain('Search not sent');
    expect(text).not.toContain('2 searches not sent');
    expect(text).toContain('Search limit reached for this turn');
  }
});

it.each([false, true])(
  'uses plain language for search progress and keeps credit warnings (plain %s)',
  (plain) => {
    const pending = { id: 'c', toolId: 'web_search', resolved: false };
    const done = { ...pending, resolved: true, outcome: 'success' } as const;
    const preview = { toolId: 'web_search', callId: 'c', outcome: 'running' } as const;
    withGlyphForm(plain, () => {
      const open = formatToolCall(pending, { ...preview, target: 'Exa MCP' });
      expect(open).toContain('running');
      expect(open).not.toMatch(/Exa|MCP|credits/u);
      const paid = formatToolCall(pending, { ...preview, target: 'Exa API' });
      expect(paid).toContain('May use credits');
      expect(paid).not.toContain('Exa');
      const response = formatToolCall({ ...done, guidedSearch: 'Server text' });
      expect(response).toBe(plain ? '-> web_search ok completed' : '▸ web_search ✓ completed');
      const hits = formatToolCall({ ...done, keyedSearch: 'results' });
      expect(hits).toMatch(/Sent.*Results returned.*May use credits/u);
      expect(hits).not.toContain('Exa API');
      const noObservation = formatToolCall(done, {
        ...preview,
        outcome: 'success',
        target: 'Exa MCP',
      });
      expect(noObservation).not.toMatch(/Exa|verified|results/iu);
    });
  },
);

it.each(['', '  ', '\x1b[31m', '▸', '\u200b', '\u2800', '\u{1d159}', '\u1161', '\u11a8'])(
  'omits the target separator when no visible target remains (%j)',
  (target) => {
    const call = { id: 'r', toolId: 'read_file', resolved: true, success: true };
    const display = { callId: 'r', toolId: 'read_file', target, outcome: 'success' } as const;
    expect(formatToolCall(call, display)).toBe(formatToolCall(call));
  },
);

it('keeps the entire original path when a blank glyph is next to visible text', () => {
  const target = '문서/\u2800보고서.md';
  const call = { id: 'r', toolId: 'read_file', resolved: true, success: true };
  expect(
    formatToolCall(call, { callId: 'r', toolId: 'read_file', target, outcome: 'success' }),
  ).toContain('→ ' + target);
});

it.each([
  ['key', 'Check search key'],
  ['access', 'Account access denied'],
  ['service', 'Service unavailable'],
  ['invalid', 'No usable response'],
  ['oversize', 'Response too large'],
] as const)(
  'explains %s once and keeps the charge warning on sent searches',
  (keyedSearch, label) => {
    const text = formatToolCall({
      id: 'w',
      toolId: 'web_search',
      resolved: true,
      outcome: 'failure',
      keyedSearch,
    });
    expect(text).toContain('failed · Sent · ' + label + ' · May use credits');
    expect(text).not.toMatch(/Search failed|Exa API/u);
  },
);

it('preserves the excerpt and limit in Details, without duplicating the receipt', () => {
  const { call, store, sources, details } = fixture('web_search');
  const summary = 'Exa MCP · Unverified server text · shortened · Search limit reached';
  sources.guided(call.callId, summary, 'Example', true, true, 'Server text');
  store.applyToolLiveEvent({ ...call, phase: 'completed', outcome: 'success', summary });
  const fields = details();
  expect(fields).toContain('Response shortened.');
  expect(fields).toContain('Search limit reached.');
  expect(fields).not.toMatch(/server text|Result summary/iu);
  expect(fields.split('This search did not open any pages.')).toHaveLength(2);
  store.closeDetails();
  for (let i = 0; i < 32; i++) sources.guided(String(i), 'Next', 'Other', false);
  const expired = details();
  expect(expired).toContain('Source details expired');
  expect(expired).toContain('Response shortened.');
  expect(expired).toContain('Search limit reached.');
  expect(expired).not.toMatch(/Example|Other|server text/iu);
});
