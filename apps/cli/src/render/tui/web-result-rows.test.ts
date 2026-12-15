import { expect, it } from 'vitest';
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
    const { call, store, sources } = fixture('mcp_public_web_search_exa');
    const ok = status === 'Server text';
    sources.guided(
      call.callId,
      ok
        ? 'Exa MCP · Unverified server text'
        : 'Search sent. No usable response. Check the service before trying again.',
      ok ? 'PRIVATE EVIDENCE' : '',
      false,
      false,
      status,
    );
    store.applyToolLiveEvent({ ...call, phase: 'completed', outcome: ok ? 'success' : 'failure' });
    expect(sources.details(call.callId).find((item) => item.name === 'Observed')?.value).toMatch(
      / UTC · Publication date unknown$/u,
    );
    sources.clear();
    const entries = store.getSnapshot().state.transcript;
    expect(JSON.stringify(entries)).not.toContain('PRIVATE EVIDENCE');
    const row = entries[0];
    if (row?.role !== 'tools') throw new Error('Missing tool row');
    for (const expanded of [false, true]) {
      const text = wrapTranscript([{ ...row, group: { id: 'a', expanded } }], 80)
        .map((line) => line.text)
        .join(' ');
      expect(text).toContain(status);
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
