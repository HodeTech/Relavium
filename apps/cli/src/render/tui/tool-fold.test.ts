import { manualCompactionHeading } from '../../chat/repl-info.js';
import { createChatStore } from './chat-store.js';
import { FULLSCREEN_TRANSCRIPT_BOUND } from './session-view-model.js';
import { REVIEWER_NOTICES } from '../../chat/reviewer-port.js';
import { ABORTED_EFFECT_ATTENTION_NOTICE } from '../../chat/terminal-state.js';
import { notesPrivacy } from '../../notes/notices.js';
import { callListView } from './tool-review-screen.js';
import { wrapTranscript } from './chat-projection.js';
import { expect, it } from 'vitest';
import { noteMode, detailRows, groupToolCalls as fold } from './tool-fold.js';
import type { ToolCallView, TranscriptEntry } from './session-view-model.js';
const call = (turn: number, i: number, outcome: ToolCallView['outcome'] = 'success') => ({
  id: 'session-tool:' + turn + ':' + i,
  toolId: 'read_file',
  resolved: true,
  outcome,
});
const entry = (...calls: ToolCallView[]): TranscriptEntry => ({ role: 'tools', text: '', calls });
const show = (ts: readonly TranscriptEntry[]) =>
  ts.flatMap((e) =>
    e.role === 'tools' ? [e.group ? e.calls.length : (e.omitted ?? e.calls[0]?.outcome)] : [],
  );
it('partitions by dispatch turn, status and hidden detail', () => {
  const t = entry(
    call(5, 0),
    call(5, 1),
    call(6, 0),
    call(6, 1),
    call(6, 2, 'denied'),
    call(6, 3, 'failure'),
    call(6, 4),
    call(6, 5),
  );
  expect(show(fold([t], new Set()))).toEqual([2, 2, 'denied', 'failure', 2]);
  expect(
    show(
      fold(
        [t],
        new Set(),
        new Map([
          [
            'session-tool:6:1',
            { callId: 'session-tool:6:1', toolId: 'read_file', outcome: 'denied' },
          ],
        ]),
      ),
    ),
  ).toEqual([2, 'success', 'success', 'denied', 'failure', 2]);
});
it('folds a growing tail in linear work', () => {
  const rows = Array.from({ length: 10000 }, (_, i) => entry(call(1, i)));
  expect(show(fold(rows, new Set()))).toEqual([10000]);
});

it('keeps reviewer decisions, missing undo coverage, running calls and omissions outside the fold', () => {
  const seed = [
    entry(
      call(1, 0),
      call(1, 1),
      { ...call(1, 2), reviewed: true },
      { ...call(1, 3), undoUncovered: 'undo_off' },
      { id: 'session-tool:1:4', toolId: 'read_file', resolved: false },
    ),
    { role: 'tools', text: '', calls: [call(1, 5)], omitted: 2 },
    entry(call(1, 6), call(1, 7)),
  ] satisfies TranscriptEntry[];
  expect(show(fold(seed, new Set()))).toEqual([
    2,
    'success',
    'success',
    undefined,
    'success',
    2,
    2,
  ]);
});
it('can inspect the one available member of the group without inferring a target for an expired call', () => {
  const one = call(1, 0),
    two = call(1, 1);
  const seed = [entry(one, two)];
  const displays = new Map([
    [
      two.id,
      { callId: two.id, toolId: two.toolId, outcome: 'success' as const, target: 'notes.md' },
    ],
  ]);
  const first = detailRows(seed, new Set(), displays);
  const group = first[0]?.group;
  if (!group) throw new Error('Expected a group');
  expect(first[0]?.callId).toBe(two.id);
  const expanded = detailRows(seed, new Set([group.id]), displays);
  expect(expanded[0]?.callId).toBeUndefined();
  expect(expanded[0]?.target).toBeUndefined();
  expect(expanded[1]?.target).toBe('notes.md');
  expect(expanded[1]?.group?.id).toBe(group.id);
});
it('uses separate group identities for repeated head IDs and keeps them through a growing tail', () => {
  const first = entry(call(2, 0), call(2, 1));
  const second = entry(call(2, 0), call(2, 1));
  const separator = entry(call(2, 2, 'denied'));
  const ids = (items: readonly TranscriptEntry[]) =>
    fold(items, new Set()).flatMap((row) =>
      row.role === 'tools' && row.group ? [row.group.id] : [],
    );
  const seed = [first, separator, second];
  const before = ids(seed);
  expect(new Set(before).size).toBe(2);
  expect(ids([...seed, entry(call(2, 3))])).toEqual(before);
});

it('keeps mixed workflow outcomes visible on a single actionable line and toggles the exact group', () => {
  const workflows = [
    'success',
    'success',
    'success',
    'success',
    'denied',
    'denied',
    'unknown',
  ] as const;
  const calls = workflows.map((outcome, i) => ({ ...call(1, i, outcome), toolId: 'run_workflow' }));
  const source = [entry(...calls)];
  const collapsed = fold(source, new Set());
  expect(collapsed).toHaveLength(1);
  const rows = wrapTranscript(collapsed, 66);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.text).toMatch(/4 accepted.*2 denied.*1 unknown/u);
  expect(rows[0]?.text).not.toContain('completed');
  expect(rows[0]?.text).toContain('/details');
  const allOutcomes = fold(
    [entry(...[...calls, { ...call(1, 7, 'failure'), toolId: 'run_workflow' }])],
    new Set(),
  );
  const text = wrapTranscript(allOutcomes, 66)
    .map((line) => line.text)
    .join(' ');
  expect(text).toContain('/details');
  expect(text).toContain('1 failed');
  const action = rows[0]?.action;
  if (action?.kind !== 'tool-group') throw new Error('Expected a disclosure');
  const details = detailRows(source, new Set(), new Map());
  expect(details[0]?.outcome).toBe('unknown');
  expect(details[0]?.group?.id).toBe(action.id);
  const expanded = new Set([action.id]);
  const visible = wrapTranscript(fold(source, expanded), 66);
  expect(visible.filter((line) => line.text.includes('run_workflow'))).toHaveLength(7);
  expect(detailRows(source, expanded, new Map()).map((r) => r.outcome)).toEqual(workflows);
  expect(wrapTranscript(fold(source, new Set()), 66)).toEqual(rows);
  const second = { ...call(2, 0), toolId: 'run_workflow', id: 'session-tool:2:0' };
  for (const other of [
    second,
    { ...second, id: 'session-tool:1:7', reviewed: true as const },
    { ...second, id: 'session-tool:1:8', resolved: false },
    { ...second, id: 'session-tool:1:9', workflowStatus: 'queued' as const },
  ]) {
    expect(fold([...source, entry(other)], new Set())).toHaveLength(2);
  }
});

it('keeps short ordinary notes out of Details and preserves authored summaries', () => {
  const text = 'Restored 4 entries. Full safe history details.';
  const disclosure = { id: 'restore:0', summary: 'Restored 4 entries' };
  const source: TranscriptEntry[] = [
    { role: 'notice', text, disclosure },
    { role: 'notice', text },
  ];
  const closed = fold(source, new Set());
  const wide = wrapTranscript(closed, 72);
  expect(wide.map((row) => row.text)).toEqual([text, text]);
  expect(wide.every((row) => row.action === undefined)).toBe(true);
  expect(wide[0]?.muted).toBe(true);
  expect(wide[1]?.muted).toBeUndefined();
  const rows = wrapTranscript(closed, 32);
  expect(rows[0]?.text).not.toContain('Full safe history details');
  expect(rows[0]?.action).toEqual({ kind: 'tool-group', id: disclosure.id });
  expect(
    rows
      .slice(1)
      .map((row) => row.text.trim())
      .join(' '),
  ).toBe(text);
  expect(rows.slice(1).every((row) => row.action === undefined)).toBe(true);
  const entry = detailRows(source, new Set(), new Map())[0];
  expect(entry?.group?.id).toBe(disclosure.id);
  const open = wrapTranscript(fold(source, new Set([disclosure.id])), 32);
  expect(
    open
      .slice(1)
      .map((row) => row.text.trim())
      .join(' '),
  ).toBe([text, text].join(' '));
});

it('labels expired workflow previews and never upgrades a request to completed', () => {
  const req = { ...call(1, 0), toolId: 'run_workflow' };
  const source = [
    entry(req, { ...req, id: 'session-tool:1:1' }, call(1, 2), {
      ...req,
      id: 'session-tool:1:3',
      workflowStatus: 'queued' as const,
    }),
  ];
  const closed = detailRows(source, new Set(), new Map());
  const group = closed[0]?.group;
  if (!group) throw new Error('No group');
  for (const calls of [closed, detailRows(source, new Set([group.id]), new Map())]) {
    const view = callListView({ calls, selected: 0, columns: 80, terminalRows: 24 });
    expect(view.hint.text).toContain('Details expired');
    expect(view.rows[0]?.text).toContain('accepted');
    expect(view.rows[0]?.text).toContain('Details expired');
    expect(view.rows.at(-1)?.text).toContain('queued for confirmation');
    expect(view.rows.at(-1)?.text).not.toContain('completed');
  }
});

it('labels a skipped search in Details without changing the denial receipt', () => {
  const skipped = { ...call(1, 0, 'denied'), toolId: 'web_search', searchSkipped: true as const };
  const displays = new Map([
    [skipped.id, { ...skipped, callId: skipped.id, outcome: 'denied' as const }],
  ]);
  for (const calls of [
    detailRows([entry(skipped)], new Set(), new Map()),
    detailRows([], new Set(), displays),
  ]) {
    expect(calls[0]?.outcome).toBe('denied');
    const view = callListView({ calls, selected: 0, columns: 80, terminalRows: 24 });
    expect(view.rows[0]?.text).toContain('skipped');
    expect(view.rows[0]?.text).not.toContain('denied');
  }
});

it('keeps measured notices intact and folds other notes even on narrow mouse surfaces', () => {
  const text = 'A short explanation that fits only on a wide terminal.';
  const entries: TranscriptEntry[] = [
    { role: 'notice', text, informational: true },
    { role: 'notice', text },
  ];
  const wide = fold(entries, new Set(), undefined, noteMode(true, 80, 24));
  expect(wide[0]).toBe(entries[0]);
  const narrow = fold(entries, new Set(), undefined, noteMode(true, 46, 24));
  expect(wrapTranscript(narrow.slice(0, 1), 34)[0]?.text).toContain('Click to expand');
  expect(narrow[1]).toBe(entries[1]);
  expect(wrapTranscript(narrow.slice(1), 34)).toHaveLength(2);
});
it('gives ordinary notes the same tone and width-aware disclosure as summarized notes', () => {
  const entries: TranscriptEntry[] = [
    { role: 'notice', text: 'reasoning panel: shown', informational: true },
    { role: 'notice', text: 'First line\nMore details', informational: true },
  ];
  const rows = wrapTranscript(fold(entries, new Set(), undefined, 'mouse'), 68);
  expect(rows.map((line) => line.text)).toEqual([
    'reasoning panel: shown',
    'First line | Click to expand',
  ]);
  expect(rows.every((line) => line.muted)).toBe(true);
  expect(rows[0]?.action).toBeUndefined();
  const action = rows[1]?.action;
  if (action?.kind !== 'tool-group') throw new Error('Missing action');
  const expanded = wrapTranscript(fold(entries, new Set([action.id]), undefined, 'mouse'), 68);
  expect(expanded.at(-1)?.text).toBe('More details');
  expect(expanded.every((line) => line.muted)).toBe(true);
});

it.each(['keyboard', 'mouse'] as const)(
  'preserves mandatory decisions, recovery and privacy instructions with %s input',
  (mode) => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    for (const text of [
      REVIEWER_NOTICES.firstApproval,
      ABORTED_EFFECT_ATTENTION_NOTICE,
      notesPrivacy(true),
      notesPrivacy(false),
      '/edit: could not create a temporary file for the document. Read here with /edit --here.',
    ])
      store.notice(text);
    store.notice('reasoning panel: shown', undefined, { informational: true });
    const source = store.getSnapshot().state.transcript;
    const rows = wrapTranscript(fold(source, new Set(), undefined, mode), 68);
    expect(rows.at(-1)?.muted).toBe(true);
    expect(rows.slice(0, -1).every((row) => !row.action && !row.muted)).toBe(true);
    const text = rows.map((row) => row.text.trim()).join(' ');
    expect(text).toContain('reviewer approved it');
    expect(text).toContain('Check the target before repeating');
    expect(text).toContain('and sent to the model');
    expect(text).toContain('not sent to the model');
    expect(text).toContain('/edit --here');
  },
);
it.each(['keyboard', 'mouse'] as const)(
  'keeps incomplete summary usage visible in %s mode',
  (mode) => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.notice(
      'Compacted the conversation.\nSummary follows.',
      undefined,
      manualCompactionHeading({
        kind: 'compacted',
        reason: 'manual',
        summary: 'Short summary',
        keptMessageCount: 2,
        tokensBefore: 100,
        tokensAfter: 20,
        summaryTokens: { input: 7, output: 3 },
        summaryUsageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 1 },
      }),
    );
    const rows = wrapTranscript(
      fold(store.getSnapshot().state.transcript, new Set(), undefined, mode),
      68,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toContain('Usage incomplete');
    expect(rows[0]?.text).toContain(mode === 'mouse' ? 'Click to expand' : '/details');
  },
);
it('signals where the rest of a long note can be read from Details', () => {
  const entries: TranscriptEntry[] = [
    { role: 'notice', text: 'Summary\n' + 'Step\n'.repeat(30), informational: true },
  ];
  const calls = detailRows(entries, new Set(['note:0']), new Map());
  const page = callListView({ calls, selected: 0, columns: 80, terminalRows: 24 });
  expect(page.rows.at(-1)?.text).toContain('More in chat');
  expect(page.height).toBeLessThanOrEqual(24);
});
