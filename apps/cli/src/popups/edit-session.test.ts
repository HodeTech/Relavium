import { expect, it, vi } from 'vitest';
import { routePopupLine } from './popup-route.js';
import { reportRig } from './report.test-support.js';
import type { ReportsPort } from './report-port.js';

const secret = ['sk', 'ant', 'copy', 'ABCDEF1234567890XYZ'].join('-');
const read = () => ({
  transcript: [
    { role: 'user', text: 'Original question' },
    { role: 'assistant', text: 'First line\nFind me [Ctrl+Y] ' + secret + '\x1b[31m' },
    { role: 'notice', text: 'Newest note' },
  ] as const,
  viewBoundary: 'Earlier messages are in scrollback.',
});
const port = (external: boolean): ReportsPort => ({
  surface: 'home-chat',
  edit: { external, read },
});

it('routes the local reader without changing the configured external handoff', () => {
  const route = (line: string, external: boolean) =>
    routePopupLine(line, { doctor: false, reports: port(external) });
  expect(route('/edit', false)?.kind).toBe('report');
  expect(route('/edit', true)).toBeUndefined();
  expect(route(' /edit  --here ', true)?.kind).toBe('report');
  for (const line of ['/edit --here --here', '/edit file', '/edit --here file'])
    expect(route(line, false)).toBeUndefined();
});

it('searches beyond a preview and copies only the inspected safe entry', () => {
  const r = reportRig();
  const clipboard = vi.fn((text: string) => ({
    kind: 'written' as const,
    characters: text.length,
  }));
  r.open({ ...port(false), clipboard }, { kind: 'edit' });
  const list = r.content();
  if (list.kind !== 'list') throw new Error('Missing transcript list');
  expect(list.lead).toContain('scrollback');
  expect(JSON.stringify(list)).not.toContain(secret);
  expect(r.words().split('\n')[0]).toContain('Newest note');
  r.show();
  r.clock.advance(800);
  r.host.paste('Find me');
  r.show();
  r.clock.advance(800);
  r.press('', { return: true });
  expect(r.words()).toContain('First line');
  expect(r.words()).not.toMatch(/Ctrl\+Y|Original question|Newest note/u);
  r.show();
  r.clock.advance(800);
  r.press('c');
  expect(clipboard).toHaveBeenCalledTimes(1);
  const copied = clipboard.mock.calls[0]?.[0] ?? '';
  expect(copied).toContain('First line\nFind me');
  expect(copied).not.toContain(secret);
  r.press('', { escape: true });
  expect(r.step()).toBe(0);
});

it.each(['prefix\u202e' + secret, secret.slice(0, 3) + '\u200b' + secret.slice(3)])(
  'masks the original and the folded form before indexing, reading and copying',
  (text) => {
    const r = reportRig();
    const transcript = [{ role: 'assistant' as const, text }];
    const clipboard = vi.fn((value: string) => ({
      kind: 'written' as const,
      characters: value.length,
    }));
    r.open(
      { edit: { external: false, read: () => ({ transcript }) }, clipboard },
      { kind: 'edit' },
    );
    expect(JSON.stringify(r.content())).not.toContain(secret);
    r.show();
    r.clock.advance(800);
    r.press('', { return: true });
    expect(r.words()).not.toContain(secret);
    r.show();
    r.clock.advance(800);
    r.press('c');
    expect(clipboard).toHaveBeenCalledOnce();
    expect(clipboard.mock.calls[0]?.[0]).not.toContain(secret);
  },
);

it('discloses the bounded range and never shows only a fragment of an omitted entry', () => {
  const r = reportRig();
  const transcript = Array.from({ length: 501 }, (_, i) => ({
    role: 'assistant' as const,
    text: i === 0 ? 'Too old' : 'Entry ' + i,
  }));
  r.open({ edit: { external: false, read: () => ({ transcript }) } }, { kind: 'edit' });
  const list = r.content();
  if (list.kind !== 'list') throw new Error('Expected list');
  expect(list.lead).toContain('Latest 500 of 501');
  expect(r.words()).not.toContain('Too old');
});
it('points to scrollback for entries larger than the reader can hold', () => {
  const r = reportRig();
  const transcript = [{ role: 'assistant' as const, text: 'huge'.repeat(65537) }];
  r.open(
    {
      edit: {
        external: false,
        read: () => ({ transcript, viewBoundary: 'Earlier messages may be in scrollback.' }),
      },
    },
    { kind: 'edit' },
  );
  expect(r.words()).toContain('Earlier messages');
  expect(r.words()).toContain('/scrollback');
  expect(r.controls()).toEqual([]);
});
it('explains an empty chat and never requests a copy', () => {
  const r = reportRig();
  r.open({ edit: { external: false, read: () => ({ transcript: [] }) } }, { kind: 'edit' });
  expect(r.content().kind).toBe('empty');
  expect(r.controls()).toEqual([]);
});
