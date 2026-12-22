import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NOTE_DEFAULTS } from '@relavium/shared';
import { afterEach, expect, it, vi } from 'vitest';

import { nativeWriteAttentionFailure } from '../engine/tool-host/fs-native-write.js';
import * as notesExport from '../notes/export.js';
import { NOTES_EXPORT_ATTENTION } from '../notes/notices.js';
import { ChatNotes } from '../notes/port.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { APPROVAL_LOCKOUT_MS } from '../render/tui/tool-review-model.js';
import { fittedLegendItems, naturalBodyRows, popupBody } from './frame-model.js';
import { popupGeometry, popupInnerWidth } from './geometry.js';
import type { NotesPort } from './notes-port.js';
import { currentStep, popupLegend } from './popup-reducer.js';
import { reportRig } from './report.test-support.js';

const folders: string[] = [];
afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup(initial?: 'unavailable' | 'recovering' | 'ready') {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'relavium-notes-popup-'));
  folders.push(root);
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  mkdirSync(cwd);
  mkdirSync(home, { mode: 0o700 });
  let now = Date.now();
  const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false, () => now);
  if (initial) vi.spyOn(notes.store, 'read').mockReturnValueOnce({ kind: initial });
  notes.ready();
  const ui = reportRig({ settleMs: 0 });
  const quote = 'Please show project decisions using short examples.';
  notes.recordSubmitted({ text: quote });
  return {
    notes,
    ui,
    cwd,
    quote,
    at: (time: number) => {
      now = time;
    },
    open: (overrides?: Pick<NotesPort, 'flow' | 'onInterruptedExport'>) =>
      ui.open(
        { notes: { notes, home, cwd, extraInstructions: () => [], ...overrides } },
        { kind: 'notes' },
      ),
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

it.each(['published', 'uncertain', 'cancelled'] as const)(
  'keeps the %s export settlement after the confirmation flow is cancelled',
  async (result) => {
    let settle = (): void => {
      throw new Error('Expected the export to be in flight.');
    };
    const commit = vi.spyOn(notesExport, 'commitNotesExport').mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = () => {
            if (result === 'published') resolve();
            else
              reject(
                nativeWriteAttentionFailure(
                  new Error(
                    result === 'uncertain'
                      ? 'RELAVIUM_NATIVE_WRITE:possibly_published:uncertain'
                      : 'RELAVIUM_NATIVE_WRITE:cancelled:proven',
                  ),
                ),
              );
          };
        }),
    );
    const native = createNativePromptChannel();
    const select = vi.fn(() => Promise.resolve('close'));
    const interrupted = vi.fn();
    const r = setup();
    try {
      r.notes.remember('project', 'Check the export receipt.');
      r.open({
        flow: {
          ...native.flow,
          text: () => Promise.resolve('notes.md'),
          chord: () => Promise.resolve('allow'),
          select,
        },
        onInterruptedExport: interrupted,
      });
      await pause();
      r.ui.show();
      r.ui.clock.advance(1);
      r.ui.press('x');
      await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce());
      native.flow.cancel();
      settle();
      await vi.waitFor(() => expect(native.ui.getSnapshot().active).toBe(false));
      expect(select).not.toHaveBeenCalled();
      if (result === 'cancelled') expect(interrupted).not.toHaveBeenCalled();
      else expect(interrupted).toHaveBeenCalledExactlyOnceWith(NOTES_EXPORT_ATTENTION[result]);
    } finally {
      native.ui.dispose();
      commit.mockRestore();
    }
  },
);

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
    expect(text).toContain('No project notes yet.');
    expect(text).not.toContain('unavailable');
  }
  r.ui.press('', { rightArrow: true });
  r.ui.show();
  r.ui.press('', { return: true });
  r.ui.show();
  r.ui.press('', { downArrow: true });
  r.ui.press('m');
  expect(r.ui.words()).toContain('Move this note to Project?');
  expect(r.notes.store.read().project?.notes).toHaveLength(0);
  expect(r.notes.store.read().global?.notes).toHaveLength(1);
  r.ui.show();
  r.ui.clock.advance(APPROVAL_LOCKOUT_MS + 1);
  r.ui.press('', { return: true });
  await pause();
  expect(r.ui.words()).toContain('Moved to Project. Removed from Global.');
  expect(r.notes.store.read().global?.notes).toHaveLength(0);
  expect(r.notes.store.read().project?.notes).toHaveLength(1);
});

it('explains a dismissal without offering to delete a saved note', async () => {
  const r = setup();
  r.pending('project');
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { return: true });
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('n');
  await pause();
  expect(r.ui.words()).toContain(
    'Proposal dismissed. Its fingerprint is saved to prevent repeats.',
  );
  expect(r.notes.store.read().project?.notes).toHaveLength(0);
});

it('opens pending Notes first, merges inbox ages, and restores each tab selection', async () => {
  const r = setup();
  const now = Date.now();
  r.at(now - 4 * 60_000);
  r.pending('project');
  r.notes.remember('project', 'The older, pinned note.');
  const older = r.notes.store
    .read()
    .project?.notes.find(({ record }) => record.status === 'active');
  if (older === undefined) throw new Error('Expected the active project note.');
  expect(r.notes.store.change(older, { kind: 'pin' }).kind).toBe('saved');
  r.at(now - 2 * 60_000);
  r.pending('global');
  r.notes.remember('project', 'The newer, unpinned note.');
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  const inbox = r.ui.content();
  if (inbox.kind !== 'list') throw new Error('Expected the Notes inbox.');
  expect(inbox.tabs).toEqual({ labels: ['Inbox 2', 'Project 2', 'Global 0'], selected: 0 });
  expect(inbox.rows[0]?.tag).toMatch(/^global · /u);
  expect(inbox.rows[1]?.tag).toMatch(/^\d+m ago$/u);
  r.ui.press('', { downArrow: true });
  r.ui.press('', { rightArrow: true });
  expect(r.ui.content()).toMatchObject({
    tabs: { selected: 1 },
    rows: [
      { label: 'The older, pinned note.', tag: 'pinned' },
      { label: 'The newer, unpinned note.' },
    ],
  });
  r.ui.press('', { leftArrow: true });
  expect(r.ui.host.getSnapshot().frame?.steps[0]?.selected).toBe(1);
  r.ui.press('', { rightArrow: true });
  expect(r.ui.host.getSnapshot().frame?.steps[0]?.selected).toBe(0);
});

it('fits all applicable note actions at 80 columns even when the detail must scroll', async () => {
  const r = setup();
  r.at(Date.now() - 100 * 86_400_000);
  r.notes.remember('project', 'Review the decisions. '.repeat(21));
  const native = createNativePromptChannel();
  try {
    r.open({ flow: native.flow });
    await pause();
    r.ui.show();
    r.ui.clock.advance(1);
    r.ui.press('', { return: true });
    expect(r.ui.step()).toBe(1);
    const frame = r.ui.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('Expected the Notes detail.');
    const width = popupInnerWidth(80, 'standard');
    const drawn = fittedLegendItems(popupLegend(frame, 4, width), width);
    const letters = drawn.flatMap((item) =>
      'keys' in item && typeof item.keys === 'string' && /^[a-z]$/u.test(item.keys)
        ? [item.keys]
        : [],
    );
    expect(letters).toEqual(['p', 'k', 'e', 'm', 'd']);
    expect(currentStep(frame).spec.controls?.map(({ key }) => key)).toEqual(letters);
    r.ui.show();
    r.ui.clock.advance(1);
    r.ui.press('d');
    expect(r.ui.step()).toBe(2);
    expect(r.notes.store.read().project?.notes).toHaveLength(1);
  } finally {
    native.ui.dispose();
  }
});

it('lets the operator delete an edited Global proposal without activating it', async () => {
  const r = setup();
  r.pending('global');
  const proposal = r.notes.store.read().global?.notes[0];
  if (proposal === undefined) throw new Error('Expected a Global proposal.');
  const edited = r.notes.store.change(proposal, { kind: 'edit', summary: 'A private draft.' });
  expect(edited).toMatchObject({
    kind: 'saved',
    note: { record: { status: 'inbox', origin: 'user' } },
  });
  r.open();
  await pause();
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('', { return: true });
  expect(r.ui.controls()).toEqual(['a', 'd']);
  r.ui.show();
  r.ui.clock.advance(1);
  r.ui.press('d');
  expect(r.ui.step()).toBe(2);
  expect(r.notes.store.read().global?.notes[0]?.record.status).toBe('inbox');
  r.ui.show();
  r.ui.clock.advance(APPROVAL_LOCKOUT_MS + 1);
  r.ui.press('', { return: true });
  await pause();
  expect(r.ui.step()).toBe(3);
  expect(r.notes.store.read().global?.notes).toEqual([]);
  expect(r.ui.words()).toContain('Entry deleted.');
});

recordingCase(
  'records one failed Notes read and one unavailable manual save across repaints',
  async () => {
    const { notes, ui, open } = setup();
    await verifyRecording(['storage_failed', 'persistence_failed'], async () => {
      vi.spyOn(notes.store, 'read').mockReturnValueOnce({ kind: 'unavailable' });
      open();
      await pause();
      ui.show();
      ui.show();
      vi.spyOn(notes.store, 'save').mockReturnValueOnce({ kind: 'unavailable' });
      expect(notes.remember('global', 'PRIVATE_NOTE')).toContain('Not saved');
    });
  },
);

recordingCase(
  'distinguishes a failed initial manual save and a missing scope from empty Notes',
  async () => {
    await verifyRecording(
      ['persistence_failed', 'write_uncertain', 'history_partial', 'history_partial'],
      async () => {
        for (const kind of ['unavailable', 'recovering'] as const) {
          const { notes } = setup(kind);
          expect(notes.remember('project', 'PRIVATE_NOTE')).toContain('Not saved');
        }
        expect(setup('ready').notes.remember('project', 'PRIVATE_NOTE')).toContain('no project');
        for (const scope of ['global', 'project', undefined] as const) {
          const { notes, open, ui } = setup();
          const snapshot = notes.store.read();
          expect(snapshot.projectKey).toBeDefined();
          if (scope)
            vi.spyOn(notes.store, 'read').mockReturnValueOnce({ ...snapshot, [scope]: undefined });
          open();
          await pause();
          ui.show();
          ui.show();
        }
      },
    );
  },
);

recordingCase('separates failed export reads from a stale review or decline', async () => {
  for (const mode of [
    'prepare',
    'confirm',
    'stale',
    'decline',
    'late-read',
    'late-change',
  ] as const) {
    const { notes, open, ui, cwd } = setup();
    const native = createNativePromptChannel();
    const read = vi.spyOn(notes.store, 'read');
    const select = vi.fn(() => Promise.resolve('close'));
    const chord = vi.fn(() => {
      if (mode === 'late-read' || mode === 'late-change') {
        // The first three rechecks pass. Change only the last one,
        // after staging, immediately before native publication.
        const view = notes.store.read(false);
        if (!view.project) throw new Error('Expected project Notes.');
        for (let i = 0; i < 3; i++) read.mockReturnValueOnce(view);
        read.mockReturnValueOnce(
          mode === 'late-read'
            ? { kind: 'unavailable' }
            : { ...view, project: { ...view.project, notes: [] } },
        );
      }
      if (mode === 'confirm') read.mockReturnValueOnce({ kind: 'unavailable' });
      if (mode === 'stale')
        expect(notes.remember('project', 'PRIVATE_CHANGED')).toContain('Note saved');
      return Promise.resolve<'deny' | 'allow'>(mode === 'decline' ? 'deny' : 'allow');
    });
    try {
      await verifyRecording(
        mode === 'prepare' || mode === 'confirm' || mode === 'late-read' ? ['storage_failed'] : [],
        async () => {
          expect(notes.remember('project', 'PRIVATE_NOTE')).toContain('Note saved');
          open({
            flow: {
              ...native.flow,
              text: () => {
                if (mode === 'prepare') read.mockReturnValueOnce({ kind: 'unavailable' });
                return Promise.resolve('PRIVATE_export.md');
              },
              chord,
              select,
            },
          });
          await pause();
          ui.show();
          ui.clock.advance(1);
          ui.press('x');
          await vi.waitFor(() => expect(mode === 'decline' ? chord : select).toHaveBeenCalled(), {
            timeout: 5000,
          });
          await pause();
          expect(chord).toHaveBeenCalledTimes(mode === 'prepare' ? 0 : 1);
          if (mode === 'stale' || mode === 'late-change')
            expect(select).toHaveBeenCalledWith(
              expect.objectContaining({ message: 'Notes changed. Nothing exported.' }),
            );
          expect(existsSync(join(cwd, 'PRIVATE_export.md'))).toBe(false);
        },
      );
    } finally {
      native.ui.dispose();
    }
  }
});
