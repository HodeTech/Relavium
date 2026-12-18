import { expect, it } from 'vitest';
import { detailRows, groupToolCalls as fold } from './tool-fold.js';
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
