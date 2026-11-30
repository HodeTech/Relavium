import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NOTE_DEFAULTS } from '@relavium/shared';
import { afterEach, expect, it } from 'vitest';

import { ChatNotes } from '../notes/port.js';
import { naturalBodyRows, popupBody } from './frame-model.js';
import { popupGeometry, popupInnerWidth } from './geometry.js';
import { reportRig } from './report.test-support.js';

const folders: string[] = [];
afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'relavium-notes-popup-'));
  folders.push(root);
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  mkdirSync(cwd);
  mkdirSync(home, { mode: 0o700 });
  const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false);
  notes.ready();
  const ui = reportRig({ settleMs: 0 });
  const quote = 'Please show project decisions using short examples.';
  notes.recordSubmitted({ text: quote });
  return {
    notes,
    ui,
    quote,
    open: () =>
      ui.open({ notes: { notes, home, cwd, extraInstructions: () => [] } }, { kind: 'notes' }),
    pending: (scope: 'project' | 'global', body?: string) => {
      const tool = notes.beginTurn().noteProposal;
      expect(tool?.admit()).toBe(true);
      expect(
        tool?.propose({
          scope,
          summary: 'The user prefers short decision examples.',
          quote,
          ...(body === undefined ? {} : { body }),
        }),
      ).toBe('inbox');
    },
  };
}

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

it('requires the rendered proposal details, then arms Global acceptance on its own confirmation frame', async () => {
  const r = setup();
  r.pending('global');
  expect(r.open().opened).toBe(true);
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { return: true });
  expect(r.ui.step()).toBe(1);
  r.ui.press('a');
  expect(r.ui.step()).toBe(1);
  expect(r.notes.reload().global?.notes[0]?.record.status).toBe('inbox');
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { downArrow: true });
  r.ui.press('a');
  expect(r.ui.step()).toBe(2);
  expect(r.ui.words()).toContain('every project and every model');
  r.ui.press('', { return: true });
  await pause();
  expect(r.notes.reload().global?.notes[0]?.record.status).toBe('inbox');
});

it('acknowledges each page of proposal details before project acceptance', async () => {
  const r = setup();
  r.pending('project', 'An example follows. '.repeat(23));
  r.ui.host.bindPageRows(() => 3);
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { return: true });
  r.ui.show();
  r.ui.press('', { downArrow: true });
  r.ui.press('a');
  expect(r.ui.step()).toBe(1);
  for (let i = 0; i < 30; i += 1) {
    r.ui.show();
    r.ui.press('', { downArrow: true });
  }
  r.ui.show();
  r.ui.press('a');
  await pause();
  expect(r.ui.step()).toBe(3);
  expect(r.notes.reload().project?.notes[0]?.record.status).toBe('active');
});

it('requires the evidence rows that the first and last page markers cover', async () => {
  const r = setup();
  r.pending('project', 'An example follows. '.repeat(9));
  r.ui.host.bindPageRows(() => 4);
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { return: true });
  r.ui.show();
  expect(r.ui.words()).toContain('Summary · The user prefers short decision examples.');
  expect(r.ui.words()).toContain('Body · An example follows.');
  expect(r.ui.words()).toContain('From your words:');
  r.ui.press('', { end: true });
  r.ui.show();
  r.ui.press('a');
  await pause();
  expect(r.ui.step()).toBe(1);
  expect(r.notes.store.read().project?.notes[0]?.record.status).toBe('inbox');
  for (let i = 0; i < 12; i += 1) {
    r.ui.press('', { upArrow: true });
    r.ui.show();
  }
  r.ui.press('a');
  await pause();
  expect(r.ui.step()).toBe(3);
  expect(r.notes.store.read().project?.notes[0]?.record.status).toBe('active');
});

it('keeps tab navigation local and exposes an explicit Global disclosure before moving a project note', async () => {
  const r = setup();
  r.notes.remember('project', 'Review tests before merging changes.');
  r.notes.remember('global', 'Use plain language in the final summary.');
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { rightArrow: true });
  expect(r.ui.words()).toContain('Review tests before merging changes.');
  r.ui.press('', { rightArrow: true });
  expect(r.ui.words()).toContain('Use plain language');
  r.ui.press('', { leftArrow: true });
  r.ui.show();
  r.ui.press('', { return: true });
  r.ui.show();
  r.ui.press('', { downArrow: true });
  r.ui.press('m');
  expect(r.ui.words()).toContain('Move this note to Global?');
  expect(r.ui.words()).toContain('every project and every model');
});

it('shows the Notes disclosure before managing either scope and arms the move to Project', async () => {
  const r = setup();
  r.notes.remember('global', 'Use plain language in the final summary.');
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  const content = r.ui.content();
  const state = { offset: 0, selected: 0 };
  for (const [columns, rows] of [
    [80, 24],
    [100, 30],
  ] as const) {
    const innerWidth = popupInnerWidth(columns, 'standard');
    const bodyRows = naturalBodyRows(content, state, undefined, innerWidth);
    const geometry = popupGeometry({
      columns,
      rows,
      kind: 'standard',
      bodyRows,
      rail: true,
      placement: 'overlay',
    });
    if (!geometry.fits) throw new Error('The Notes list should fit');
    const text = popupBody(content, state, geometry)
      .lines.map((line) => line.text.trim())
      .join(' ');
    expect(text).toContain('sent to the model you chat with');
    expect(text).toContain('Nothing is waiting for you.');
  }
  r.ui.press('', { rightArrow: true });
  r.ui.press('', { rightArrow: true });
  r.ui.show();
  r.ui.press('', { return: true });
  r.ui.show();
  r.ui.press('', { downArrow: true });
  r.ui.press('m');
  expect(r.ui.words()).toContain('Move this note to Project?');
  expect(r.notes.store.read().project?.notes).toHaveLength(0);
  expect(r.notes.store.read().global?.notes).toHaveLength(1);
});
