import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import { compareSupplied } from '../chat/comparison.js';
import type { ComparisonPreview, ComparisonReplacement } from '../chat/comparison-host.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { reportLinesFit } from './frame-model.js';
import { highlightedRow, railOf, backOf } from './popup-reducer.js';
import { reportRig, type ReportRig } from './report.test-support.js';

const table = Array.from(
  { length: 6 },
  (_, i) => 'server member' + String(i) + ' v1 ms 7 ' + String(4 + i),
).join('\n');
const popups: ReportRig[] = [];
afterEach(() => {
  for (const r of popups.splice(0)) r.host.dispose();
});
function paint(r: ReportRig) {
  r.show();
  r.clock.advance(1600);
}
function enter(r: ReportRig) {
  paint(r);
  r.press('', { return: true });
  paint(r);
}
function read(r: ReportRig) {
  const content = r.content();
  if (content.kind !== 'report') throw new Error('not a report');
  expect(reportLinesFit(content.lines, 66)).toBe(true);
  for (let i = 0; i < content.lines.length; i++) {
    paint(r);
    r.press('', { downArrow: true });
  }
  paint(r);
}
function arrange(surface: 'home-chat' | 'standalone-chat') {
  const projection = new WorkerProjection();
  const review = vi.fn((text: string, replacement?: string) => {
    const local = compareSupplied(text);
    if (!local.ok) throw new Error('invalid');
    return {
      rows: local.rows,
      model: 'example-text',
      provider: 'example',
      effort: 'low',
      residents: 2,
      perAttempt: 100000,
      initial: 600000,
      replacement,
      attemptMs: 30000,
      expires: Date.now() + 300000,
    };
  });
  const confirm = vi.fn((preview: ComparisonPreview) =>
    preview.replacement ? { preview, member: preview.replacement } : undefined,
  );
  const decide = vi.fn<(ticket: ComparisonReplacement, allow: boolean) => undefined>(
    () => undefined,
  );
  const discard = vi.fn();
  const comparison = {
    current: undefined,
    maxReaders: 6 as const,
    subscribe: () => () => {},
    review,
    confirm,
    decide,
    discard,
    dismiss: () => false,
  };
  const activity = createDelegationsActivityPort({
    operator: { ...projection.operator, comparison },
    list: () => [],
    result: projection.operator.result,
    stop: () => false,
  });
  const r = reportRig();
  popups.push(r);
  r.host.bindPageRows(() => 9);
  r.open({ surface, activity }, { kind: 'activity' });
  paint(r);
  r.press('', { end: true });
  r.press('', { upArrow: true });
  const frame = r.host.getSnapshot().frame;
  expect(frame && highlightedRow(frame)?.id).toBe('comparison');
  enter(r);
  expect(r.words()).toContain('Paste a table');
  return { r, review, confirm, decide, discard };
}
function request(surface: 'home-chat' | 'standalone-chat') {
  const f = arrange(surface);
  const { r } = f;
  r.host.paste(table);
  expect(JSON.stringify(r.host.getSnapshot())).not.toContain('member0');
  enter(r);
  expect(r.words()).toContain('5 different');
  expect(r.words()).toContain('member5');
  expect(f.review).not.toHaveBeenCalled();
  enter(r);
  r.press('', { downArrow: true });
  enter(r);
  expect(f.review).toHaveBeenCalledWith(table, 'member0');
  expect(r.words()).toContain('combined ceiling');
  return f;
}
it.each(['home-chat', 'standalone-chat'] as const)(
  'isolates supplied rows and requires two fresh decisions on %s',
  (surface) => {
    const { r, confirm, decide } = request(surface);
    enter(r);
    expect(confirm).not.toHaveBeenCalled();
    read(r);
    enter(r);
    r.press('y', { ctrl: true });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(decide).not.toHaveBeenCalled();
    expect(r.words()).toContain('Approve one extra');
    read(r);
    enter(r);
    r.press('y', { ctrl: true });
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ member: 'member0' }), true);
  },
);
it.each(['paste', 'resized', 'turn', 'hidden', 'denied'] as const)(
  'never starts on %s',
  (action) => {
    const { r, confirm, decide } = request('home-chat');
    read(r);
    enter(r);
    if (action === 'paste') r.host.paste('\u0019');
    if (action === 'resized') r.host.resized(40, 12);
    if (action === 'turn') r.setTurn(true);
    if (action === 'hidden') r.hide();
    if (action === 'denied') r.press('n', { ctrl: true });
    r.press('y', { ctrl: true });
    expect(confirm).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  },
);
it.each(['home-chat', 'standalone-chat'] as const)(
  'keeps declared reports local even after backing out of a reader option on %s',
  (surface) => {
    const { r, review, confirm, decide } = arrange(surface);
    r.host.paste(table);
    enter(r);
    r.press('', { escape: true });
    paint(r);
    expect(r.step()).toBe(0);
    r.host.paste('one a v1 count 1 1\rtwo b v1 count 1 1');
    enter(r);
    expect(r.words()).toContain('LF or CRLF');
    expect(r.words()).toContain('@help');
    expect(r.words()).toContain('section member version unit expected observed');
    r.host.paste('@totals 1 40 43 +3\r\nstore drawer v1 items 40 43 +3');
    expect(JSON.stringify(r.host.getSnapshot())).not.toContain('drawer');
    enter(r);
    expect(r.words()).toContain('Net +3');
    read(r);
    enter(r);
    expect(review).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  },
);
it('discards the previous group preview before accepting a new local table', () => {
  const { r, confirm, decide } = request('home-chat');
  expect(JSON.stringify(r.host.getSnapshot())).toContain('member0');
  for (let i = 0; i < 3; i++) {
    r.press('', { escape: true });
    paint(r);
  }
  expect(r.step()).toBe(0);
  expect(JSON.stringify(r.host.getSnapshot())).not.toContain('member0');
  r.host.paste('@help');
  enter(r);
  expect(JSON.stringify(r.host.getSnapshot())).not.toContain('member0');
  expect(confirm).not.toHaveBeenCalled();
  expect(decide).not.toHaveBeenCalled();
});
it('starts a fresh live rail for initial, replacement and reopened readings', () => {
  const { r } = arrange('standalone-chat');
  const frame = r.host.getSnapshot().frame;
  if (!frame) throw Error('Missing comparison');
  const active = frame.spec.steps.findIndex(
    (step) => step.enter === 'select' && step.name === 'Readings',
  );
  expect(active).toBe(5);
  for (const visited of [[0, 1, 2, 3, active], [0, 1, 2, 3, 4, active], [active]]) {
    expect(railOf({ ...frame, stepIndex: active, visited }).names).toEqual(['Readings']);
    expect(railOf({ ...frame, stepIndex: active + 1, visited }).names).toEqual([
      'Readings',
      'Evidence',
    ]);
  }
  expect(backOf(frame.spec, active)).toBe(-1);
});
function visible(r: ReportRig, phrase: string) {
  const frame = r.host.getSnapshot().frame;
  if (!frame) throw Error('Missing comparison frame');
  for (const renderer of ['alt', 'inline'] as const)
    for (const cols of [80, 120]) {
      const text = popupBoxOf(frame, {
        renderer,
        color: false,
        size: { cols, rows: 24 },
      }).rows.join('\n');
      expect(text).toContain(phrase);
    }
}
it('shows the local path and no pending remote reader steps for help and results', () => {
  const { r, review } = arrange('home-chat');
  visible(r, '@help');
  for (const input of ['@help', '@queue 1 1\n@tickets\na 1 1\n@stock\na 1\n@checks\na clear']) {
    r.host.paste(input);
    enter(r);
    visible(r, 'step 2 of 2');
    visible(r, 'Local result');
    visible(r, 'Enter close');
    r.press('', { escape: true });
    paint(r);
    expect(r.step()).toBe(0);
  }
  expect(review).not.toHaveBeenCalled();
});
it('shows S2 differences on both renderers with LF and CRLF', () => {
  for (const ending of ['\n', '\r\n']) {
    const { r, review } = arrange('standalone-chat');
    const source = Array.from({ length: 20 }, (_, i) => {
      const n = i + 1;
      const delta = n === 3 ? 2 : n === 11 || n === 20 ? -1 : 0;
      return [
        'store',
        'd' + String(n).padStart(2, '0'),
        'v1',
        'count',
        n % 7,
        (n % 7) + delta,
      ].join(' ');
    });
    r.host.paste(['@totals 20 63 63 0', ...source].join(ending));
    enter(r);
    visible(r, 'Expected 63 · Observed 63 · Net 0');
    visible(r, 'd03, d11, d20');
    expect(r.words()).toContain('6 → 5 · -1');
    expect(review).not.toHaveBeenCalled();
  }
});
it('keeps a full queue readable to the final record without opening readers', () => {
  const { r, review } = arrange('home-chat');
  const ids = Array.from({ length: 200 }, (_, i) => String(i).padStart(32, 'x'));
  r.host.paste(
    [
      '@queue 200 1',
      '@tickets',
      ...ids.map((id) => id + ' 1 1'),
      '@stock',
      ...ids.map((id) => id + ' 1'),
      '@checks',
      ...ids.flatMap((id) => [id + ' clear', id + ' clear']),
      '@review',
      ...ids.map((id, i) =>
        [id, 'eligible', i + 1, String(i * 2 + 2) + ',' + String(i * 2 + 3)].join(' '),
      ),
    ].join('\n'),
  );
  enter(r);
  visible(r, '200/200 review entries checked');
  const content = r.content();
  if (content.kind !== 'report') throw Error('Missing report');
  expect(reportLinesFit(content.lines, 66)).toBe(true);
  r.press('', { end: true });
  paint(r);
  visible(r, 'L401 clear');
  expect(review).not.toHaveBeenCalled();
});
it('accepts a large private table intact and rejects an invalid or oversized paste', () => {
  const { r, review } = arrange('standalone-chat');
  for (const value of ['x'.repeat(65537), table + '\n\u0019']) {
    r.host.paste(value);
    paint(r);
    enter(r);
    expect(r.step()).toBe(0);
  }
  const large = Array.from(
    { length: 200 },
    (_, i) => 'server row' + String(i) + ' version1 ms 100 102',
  ).join('\n');
  r.host.paste(large);
  enter(r);
  expect(r.words()).toContain('200 different');
  expect(r.words()).toContain('row199');
  expect(review).not.toHaveBeenCalled();
});
