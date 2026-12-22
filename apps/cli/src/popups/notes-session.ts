import { observeNotesChange } from '../notes/port.js';
import { classified, incident, propagateFailure } from '../diagnostics/source.js';
import type { NoteScope } from '@relavium/shared';

import { nativeWriteFailureFacts } from '../engine/tool-host/fs-native-write.js';
import { framedFlow } from '../home/framed-flow.js';
import { commitNotesExport, NotesExportChanged, prepareNotesExport } from '../notes/export.js';
import { isNoteStale, localNoteDay } from '../notes/format.js';
import { manualNote } from '../notes/gate.js';
import { NOTE_HOLD_TEXT, NOTES_EXPORT_ATTENTION, notesPrivacy } from '../notes/notices.js';
import type {
  AbandonedNotesScope,
  BadNote,
  NotesAction,
  NotesChange,
  NotesSnapshot,
  OpenNote,
} from '../notes/store.js';

import type { PopupContent, PopupListRow } from './frame-model.js';
import type { NotesOpenRequest } from './notes-port.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import type { PopupControl, PopupSpec } from './popup-reducer.js';
import { scrubPopupText, wrapPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';

const TABS = ['Inbox', 'Project', 'Global'] as const;
type Tab = (typeof TABS)[number];
const STEP = { list: 0, details: 1, confirm: 2, done: 3 } as const;
const LOADING: PopupContent = { kind: 'loading', what: 'Reading Notes' };
const SKIPPED_REASON = {
  format: 'invalid note format',
  oversized: 'file exceeds the Notes limit',
  unreadable: 'file is unreadable',
  unsafe: 'file owner, permissions or type could not be verified',
} as const;
const GLOBAL_EFFECT = 'Applies to every project and every model you chat with.';
const editControl: PopupControl = { key: 'e', verb: 'edit' };
const exportControl: PopupControl = { key: 'x', verb: 'export' };
const actionControls = {
  accept: { key: 'a', verb: 'accept' },
  dismiss: { key: 'n', verb: 'dismiss' },
  delete: { key: 'd', verb: 'delete' },
  move: { key: 'm', verb: 'move' },
  pin: { key: 'p', verb: 'pin' },
  keep: { key: 'k', verb: 'keep' },
  adopt: { key: 'a', verb: 'adopt' },
} as const satisfies Record<string, PopupControl>;

type Row =
  | {
      readonly kind: 'note';
      readonly note: OpenNote;
      readonly tag: string;
      readonly canKeep: boolean;
    }
  | { readonly kind: 'skipped'; readonly scope: NoteScope; readonly skipped: BadNote }
  | { readonly kind: 'abandoned'; readonly opened: AbandonedNotesScope };
type Action = Exclude<NotesAction['kind'], 'edit'> | 'edit' | 'adopt';

function scopeOf(tab: Tab): NoteScope | undefined {
  return tab === 'Project' ? 'project' : tab === 'Global' ? 'global' : undefined;
}

function displayText(value: string): string {
  return scrubPopupText(value);
}

function rowLabel(row: Row): string {
  if (row.kind === 'skipped')
    return `Skipped ${row.skipped.id} · ${SKIPPED_REASON[row.skipped.reason]}`;
  if (row.kind === 'abandoned')
    return row.opened.count === 0
      ? 'Empty saved scope · remove'
      : `Missing project folder · ${row.opened.count} notes`;
  return displayText(row.note.record.summary);
}

function controlsOf(
  row: Row,
  canEdit: boolean,
  canMoveToProject: boolean,
): readonly PopupControl[] {
  if (row.kind === 'abandoned')
    return row.opened.canAdopt && row.opened.targetProject !== undefined
      ? [actionControls.adopt]
      : row.opened.count === 0
        ? [actionControls.delete]
        : [];
  if (row.kind === 'skipped') return row.skipped.proof === undefined ? [] : [actionControls.delete];
  const { record } = row.note;
  const edit = canEdit ? [editControl] : [];
  if (record.status === 'inbox')
    return [
      actionControls.accept,
      ...(record.origin === 'model' && record.touched === undefined
        ? [actionControls.dismiss]
        : []),
      ...edit,
      actionControls.delete,
    ];
  return [
    { ...actionControls.pin, verb: record.status === 'pinned' ? 'unpin' : 'pin' },
    ...(row.canKeep ? [actionControls.keep] : []),
    ...edit,
    ...(record.scope === 'project' || canMoveToProject ? [actionControls.move] : []),
    actionControls.delete,
  ];
}

function detail(row: Row): PopupContent {
  if (row.kind === 'abandoned') {
    return {
      kind: 'report',
      page: true,
      lines: [
        ...wrapPopupText(rowLabel(row)),
        ...(row.opened.root === undefined ? [] : wrapPopupText(displayText(row.opened.root))),
      ],
    };
  }
  if (row.kind === 'skipped')
    return {
      kind: 'report',
      page: true,
      lines: [
        ...wrapPopupText(rowLabel(row)),
        ...(row.skipped.proof === undefined
          ? wrapPopupText('Check the file in your local Notes folder before trying again.')
          : []),
      ],
    };
  const { record } = row.note;
  return {
    kind: 'report',
    page: true,
    lines: [
      `${record.scope === 'global' ? 'Global' : 'Project'} · ${record.id} · ${record.origin === 'user' ? 'Written by you' : 'Proposed by the assistant'}`,
      '',
      ...wrapPopupText(`Summary · ${displayText(record.summary)}`),
      ...(record.body === undefined || record.body === record.summary
        ? []
        : ['', ...wrapPopupText(`Body · ${displayText(record.body)}`)]),
      ...(record.quote === undefined
        ? []
        : ['', ...wrapPopupText(`From your words: ${displayText(record.quote)}`)]),
      ...(record.held === undefined
        ? []
        : ['', ...wrapPopupText(`Held for review: ${NOTE_HOLD_TEXT[record.held]}`)]),
    ],
  };
}

function doneText(result: NotesChange, action: Action): string {
  if (result.kind === 'saved') {
    if (action === 'accept') return 'Note accepted.';
    if (action === 'keep') return 'Note kept.';
    if (action === 'move')
      return result.note.record.scope === 'project'
        ? 'Moved to Project. Removed from Global.'
        : 'Moved to Global. Removed from Project.';
    if (action === 'pin')
      return result.note.record.status === 'pinned' ? 'Note pinned.' : 'Note unpinned.';
    return 'Note saved.';
  }
  if (result.kind === 'removed')
    return action === 'adopt'
      ? 'Notes adopted.'
      : action === 'dismiss'
        ? 'Proposal dismissed. Its fingerprint is saved to prevent repeats.'
        : 'Entry deleted.';
  if (result.kind === 'changed') return 'This entry changed since you opened it. Reopen Notes.';
  if (result.kind === 'duplicate') return 'A matching note already exists in that scope.';
  if (result.kind === 'limit') return 'This scope has reached its Notes limit.';
  if (result.kind === 'wrong_scope') return 'There is no project scope here.';
  if (result.kind === 'recovering') return 'The change is awaiting recovery. Reopen Notes.';
  return 'Notes are unavailable. Reopen Notes to try again.';
}

function noteRow(note: OpenNote, staleDays: number, now: number): Row {
  const { record } = note;
  if (record.status === 'inbox') {
    const minutes = Math.max(0, Math.floor((now - Date.parse(record.created)) / 60_000));
    const age =
      minutes < 60
        ? `${minutes}m ago`
        : minutes < 1440
          ? `${Math.floor(minutes / 60)}h ago`
          : `${Math.floor(minutes / 1440)}d ago`;
    const tag = record.scope === 'global' ? `global · ${age}` : age;
    return { kind: 'note', note, tag, canKeep: false };
  }
  const stale = isNoteStale(record, staleDays, now);
  const untouched =
    record.status === 'active' && record.origin === 'model' && record.touched === undefined;
  const tag = record.status === 'pinned' ? 'pinned' : stale ? 'stale' : untouched ? 'new' : '';
  return { kind: 'note', note, tag, canKeep: stale || untouched };
}

function noteOrder(a: OpenNote, b: OpenNote): number {
  return (
    Number(b.record.status === 'pinned') - Number(a.record.status === 'pinned') ||
    b.record.updated.localeCompare(a.record.updated) ||
    a.record.id.localeCompare(b.record.id)
  );
}

function rowsOf(snapshot: NotesSnapshot, tab: Tab, staleDays: number, now: number): Row[] {
  const scope = scopeOf(tab);
  const source = scope === undefined ? undefined : snapshot[scope];
  const notes =
    scope === undefined
      ? [...(snapshot.project?.notes ?? []), ...(snapshot.global?.notes ?? [])]
      : (source?.notes ?? []);
  return [
    ...notes
      .filter(({ record }) => (record.status === 'inbox') === (tab === 'Inbox'))
      .sort(noteOrder)
      .map((note) => noteRow(note, staleDays, now)),
    ...(source?.skipped.map(
      (skipped): Row => ({ kind: 'skipped', scope: source.scope, skipped }),
    ) ?? []),
  ];
}

function defaultListText(snapshot: NotesSnapshot, tab: Tab): string {
  if (snapshot.kind === 'recovering') return 'A Notes change is awaiting recovery.';
  if (snapshot.kind !== 'ready') return 'Notes are not available.';
  const scope = scopeOf(tab);
  if (scope !== undefined && snapshot[scope] === undefined)
    return tab === 'Project' && snapshot.projectKey === undefined
      ? 'No project notes here.'
      : 'This scope is not available here.';
  if (tab === 'Inbox') return 'Nothing is waiting for you.';
  if (tab === 'Project') return 'No project notes yet. Say “remember that…” or use /remember.';
  return 'No global notes yet. Use /remember --global in a chat.';
}

function specFor(origin: NotesOpenRequest['origin']): PopupSpec {
  return {
    id: 'notes',
    title: '/notes',
    origin,
    steps: [
      { name: 'Notes', content: LOADING, legendKeep: ['Enter', 'x', '←/→'] },
      {
        name: 'Details',
        content: LOADING,
        back: STEP.list,
        closeGivesWay: true,
        legendKeep: ['a', 'n', 'p', 'k', 'e', 'm', 'd'],
      },
      {
        name: 'Confirm',
        content: LOADING,
        back: STEP.details,
        holds: 'chord',
        chord: { key: 'enter', verb: 'confirm', armedBy: ['a', 'd', 'm'] },
      },
      { name: 'Done', content: LOADING, back: STEP.list, enter: 'back to Notes' },
    ],
  };
}

export function openNotesPopup(request: NotesOpenRequest): PopupOpenResult {
  const { host, notes: port, origin, turnInFlight } = request;
  const { notes } = port;
  let tab: Tab = request.tab ?? 'Project';
  let snapshot: NotesSnapshot | undefined;
  let rows = new Map<string, Row>();
  let selected: Row | undefined;
  let abandoned: readonly AbandonedNotesScope[] = [];
  let pending: { readonly row: Row; readonly action: Exclude<Action, 'edit'> } | undefined;
  let running = false;
  let lastImmediate: { readonly action: Action; readonly at: number } | undefined;
  const positions = new Map<Tab, string>();

  function list(context: PopupContext): void {
    if (snapshot === undefined) return;
    const scope = scopeOf(tab);
    const now = Date.now();
    const entries = rowsOf(snapshot, tab, notes.staleDays, now);
    if (tab === 'Project' && snapshot.kind === 'ready') {
      for (const opened of abandoned) entries.push({ kind: 'abandoned', opened });
    }
    rows = new Map(
      entries.map((row) => [
        row.kind === 'note'
          ? `${row.note.record.scope}/${row.note.record.id}`
          : row.kind === 'skipped'
            ? `skipped/${row.scope}/${row.skipped.id}`
            : `abandoned/${row.opened.key}`,
        row,
      ]),
    );
    const display: PopupListRow[] = Array.from(rows, ([id, row]) => ({
      id,
      label: rowLabel(row),
      ...(row.kind === 'note' && row.tag ? { tag: row.tag } : {}),
    }));
    const counts = { Inbox: 0, Project: 0, Global: 0 };
    let stale = 0;
    for (const [scopeTab, source] of [
      ['Project', snapshot.project],
      ['Global', snapshot.global],
    ] as const) {
      for (const { record } of source?.notes ?? []) {
        counts[record.status === 'inbox' ? 'Inbox' : scopeTab]++;
        if (isNoteStale(record, notes.staleDays, now)) stale++;
      }
    }
    const lead = [
      notesPrivacy(port.modelContextEnabled ?? notes.modelContextEnabled),
      ...(tab === 'Project' && snapshot.project?.meta?.rootKind === 'cwd'
        ? ['Project notes apply to this folder.']
        : []),
      ...(stale === 0 ? [] : [`${stale} stale · not sent`]),
    ].join(' ');
    if (display.length === 0)
      display.push({
        id: 'empty',
        label: defaultListText(snapshot, tab),
        section: true,
        enabled: false,
      });
    context.setContent(
      STEP.list,
      {
        kind: 'list',
        rows: display,
        tabs: {
          labels: TABS.map((name) => `${name} ${counts[name]}`),
          selected: TABS.indexOf(tab),
        },
        initialRow: positions.get(tab),
        lead,
      },
      scope !== undefined && snapshot[scope] !== undefined && port.flow !== undefined
        ? [exportControl]
        : [],
      rows.size === 0 ? false : 'details',
    );
  }

  function refresh(context: PopupContext): void {
    startPopupWork(
      request.workOwner,
      async () => {
        await macrotask();
        if (context.signal.aborted) return;
        snapshot = notes.store.read();
        if (snapshot.kind === 'unavailable') incident('storage_failed');
        else if (snapshot.kind === 'recovering') incident('write_uncertain');
        else if (
          snapshot.global === undefined ||
          (snapshot.projectKey !== undefined && snapshot.project === undefined) ||
          snapshot.indexFaults?.length ||
          snapshot.project?.skipped.length ||
          snapshot.global?.skipped.length
        )
          incident('history_partial');
        if (
          request.tab === undefined &&
          [snapshot.project, snapshot.global].some((source) =>
            source?.notes.some(({ record }) => record.status === 'inbox'),
          )
        )
          tab = 'Inbox';
        const projectKey = snapshot.projectKey;
        abandoned = notes.store.abandoned();
        list(context);
        port.changed?.();
        await macrotask();
        if (!context.signal.aborted) notes.store.maintainProject(projectKey);
      },
      (cause) => {
        if (!context.signal.aborted) classified('storage_failed', cause);
        context.setContent(STEP.list, {
          kind: 'error',
          what: 'Notes could not be loaded.',
          next: 'Reopen Notes to try again.',
        });
      },
    );
  }

  function finish(context: PopupContext, result: NotesChange, action: Action): void {
    snapshot = notes.store.read();
    notes.refreshAfterWrite();
    abandoned = notes.store.abandoned();
    port.changed?.();
    observeNotesChange(result);
    const ok = result.kind === 'saved' || result.kind === 'removed';
    context.setContent(STEP.done, {
      kind: 'done',
      tone: ok ? 'ok' : 'failed',
      message: doneText(result, action),
      lines: [],
      close: 'Back to Notes',
    });
    context.goToStep(STEP.done);
  }

  function change(context: PopupContext, row: Row, action: Exclude<Action, 'edit'>): void {
    if (turnInFlight() || context.signal.aborted || running) return;
    running = true;
    startPopupWork(
      request.workOwner,
      async () => {
        await macrotask();
        try {
          if (turnInFlight() || context.signal.aborted) return;
          let result: NotesChange = { kind: 'changed' };
          if (row.kind === 'note' && action !== 'adopt')
            result = notes.store.change(
              row.note,
              action === 'move'
                ? { kind: 'move', targetProject: snapshot?.projectKey }
                : { kind: action },
            );
          if (row.kind === 'skipped' && action === 'delete')
            result = notes.store.deleteSkipped(row.scope, row.skipped, snapshot?.projectKey);
          if (row.kind === 'abandoned' && (action === 'adopt' || action === 'delete'))
            result = notes.store.recoverScope(row.opened, action === 'adopt' ? 'adopt' : 'remove');
          finish(context, result, action);
        } finally {
          running = false;
        }
      },
      () => {
        running = false;
        if (!context.signal.aborted) finish(context, { kind: 'unavailable' }, action);
      },
    );
  }

  function handOff(context: PopupContext, action: 'edit' | 'export', row?: OpenNote): void {
    const native = port.flow;
    if (native === undefined || turnInFlight() || running) return;
    const from = tab;
    const projectKey = snapshot?.projectKey;
    context.close();
    startPopupWork(
      request.workOwner,
      async () => {
        const flow = framedFlow(native, {
          title: '/notes',
          origin,
          stepNames: action === 'edit' ? ['Edit', 'Done'] : ['Check', 'Confirm', 'Done'],
          progress: 'manual',
        });
        const signal = flow.begin();
        try {
          if (action === 'edit' && row !== undefined) {
            const typed = await flow.at(0).text({
              message: 'Replace this note with your own words.',
              validate: (value) => {
                const content = manualNote(value);
                return content.kind === 'ready'
                  ? undefined
                  : content.kind === 'secret'
                    ? 'The text looks like a secret.'
                    : 'Enter a note of up to 600 characters and 2,048 bytes.';
              },
            });
            if (typeof typed !== 'string' || signal.aborted || turnInFlight()) return;
            const content = manualNote(typed);
            if (content.kind !== 'ready') return;
            const result = notes.store.change(row, {
              kind: 'edit',
              summary: content.summary,
              ...(content.body === undefined ? {} : { body: content.body }),
            });
            observeNotesChange(result);
            notes.refreshAfterWrite();
            port.changed?.();
            await flow.done({
              message: doneText(result, 'edit'),
              tone: result.kind === 'saved' ? 'ok' : 'failed',
            });
          } else if (action === 'export') {
            const scope = scopeOf(from);
            if (scope === undefined) return;
            const suggest = `relavium-notes-${scope}-${localNoteDay(Date.now())}.md`;
            const typed = await flow
              .at(0)
              .text({ message: `Markdown path (empty uses ${suggest})` });
            if (typeof typed !== 'string' || signal.aborted || turnInFlight()) return;
            const readForExport = () => {
              let current: NotesSnapshot;
              try {
                current = notes.store.read(false);
              } catch (cause) {
                throw classified('storage_failed', cause);
              }
              if (current.kind !== 'ready')
                throw classified(
                  current.kind === 'recovering' ? 'write_uncertain' : 'storage_failed',
                  new Error('Notes are unavailable.'),
                );
              if (
                current[scope] === undefined &&
                (scope === 'global' || current.projectKey !== undefined)
              )
                throw classified('history_partial', new Error('This scope is unavailable.'));
              return current;
            };
            let intent;
            try {
              const current = readForExport();
              if (scope === 'project' && current.projectKey !== projectKey)
                throw new Error('The Notes export project changed.');
              intent = prepareNotesExport(
                current,
                scope,
                typed.trim() || suggest,
                port.cwd,
                port.home,
                port.extraInstructions,
              );
            } catch {
              await flow.fail(
                0,
                'Cannot prepare the Notes export.',
                'Choose a new Markdown file in an existing, unprotected directory.',
              );
              return;
            }
            const answer = await flow.at(1).chord({
              message: 'Write these Notes to a new file?',
              details: [
                displayText(intent.relative),
                `${intent.count} ${intent.count === 1 ? 'note' : 'notes'} · ${scope} · the file will contain note text`,
              ],
              allow: 'Export Notes',
              deny: 'Write nothing',
              signal,
            });
            if (answer !== 'allow' || signal.aborted || turnInFlight()) return;
            let done: Parameters<typeof flow.done>[0];
            let attention: keyof typeof NOTES_EXPORT_ATTENTION | undefined;
            try {
              await commitNotesExport(
                intent,
                () => {
                  if (turnInFlight())
                    throw propagateFailure(new Error('A chat turn is in progress.'));
                  return readForExport();
                },
                signal,
                port.nativeProcesses,
              );
              done = { message: 'Notes exported.', target: displayText(intent.relative) };
              attention = 'published';
            } catch (error) {
              const facts = nativeWriteFailureFacts(error);
              if (facts?.primary === 'possibly_published' || facts?.cleanup === 'uncertain')
                attention = 'uncertain';
              if (attention === 'uncertain') classified('write_uncertain', error);
              else if (
                !signal.aborted &&
                facts?.primary !== 'cancelled' &&
                facts?.primary !== 'changed'
              )
                classified('access_failed', error);
              done = {
                tone: 'failed',
                message:
                  error instanceof NotesExportChanged && attention !== 'uncertain'
                    ? 'Notes changed. Nothing exported.'
                    : 'Could not confirm the Notes export.',
                lines:
                  error instanceof NotesExportChanged && attention !== 'uncertain'
                    ? ['Open the export again to review the current Notes.']
                    : ['Check the destination and reopen the export before trying again.'],
              };
            }
            try {
              if (!signal.aborted) await flow.done(done);
            } finally {
              if (signal.aborted && attention !== undefined)
                port.onInterruptedExport?.(NOTES_EXPORT_ATTENTION[attention]);
            }
          }
        } finally {
          await flow.end();
          if (!signal.aborted && !turnInFlight()) openNotesPopup({ ...request, tab: from });
        }
      },
      () => undefined,
    );
  }

  const opened = host.openForUser(specFor(origin), {
    switchList: (context, direction, row) => {
      const next = TABS[TABS.indexOf(tab) + direction];
      if (next === undefined || running) return;
      if (row !== undefined) positions.set(tab, row.id);
      tab = next;
      list(context);
    },
    enter: (context, row) => {
      if (context.stepIndex() === STEP.done) {
        context.goToStep(STEP.list);
        list(context);
        return;
      }
      if (context.stepIndex() !== STEP.list || row === undefined) return;
      selected = rows.get(row.id);
      if (selected === undefined) return;
      context.setContent(
        STEP.details,
        detail(selected),
        controlsOf(selected, port.flow !== undefined, snapshot?.project !== undefined),
      );
      context.goToStep(STEP.details);
    },
    control: (context, key) => {
      if (turnInFlight() || running) return;
      const step = context.stepIndex();
      if (step === STEP.list && key === exportControl.key) {
        handOff(context, 'export');
        return;
      }
      if (step !== STEP.details || selected === undefined) return;
      const row = selected;
      const action = Object.entries(actionControls).find(
        ([name, control]) =>
          key === control.key && (name === 'adopt') === (row.kind === 'abandoned' && key === 'a'),
      )?.[0];
      if (key === editControl.key && row.kind === 'note') {
        handOff(context, 'edit', row.note);
        return;
      }
      if (
        action !== 'accept' &&
        action !== 'dismiss' &&
        action !== 'delete' &&
        action !== 'move' &&
        action !== 'pin' &&
        action !== 'keep' &&
        action !== 'adopt'
      )
        return;
      if ((action === 'accept' || action === 'adopt') && !context.reportRead()) {
        context.notify('Read all the details before confirming.');
        return;
      }
      if (
        action === 'delete' ||
        action === 'adopt' ||
        (row.kind === 'note' &&
          (action === 'move' || (action === 'accept' && row.note.record.scope === 'global')))
      ) {
        pending = { row, action };
        const reviewQuestion = () => {
          if (action === 'adopt') return 'Adopt these notes into this project?';
          if (action === 'delete') {
            if (row.kind === 'note')
              return (
                'Delete this ' +
                (row.note.record.scope === 'global' ? 'Global' : 'Project') +
                ' note?'
              );
            return 'Delete this entry?';
          }
          if (action === 'accept') return 'Accept this global proposal?';
          if (row.kind === 'note' && row.note.record.scope === 'global')
            return 'Move this note to Project?';
          return 'Move this note to Global?';
        };
        const text = reviewQuestion();
        context.setContent(STEP.confirm, {
          kind: 'report',
          lines: [
            text,
            ...wrapPopupText(rowLabel(row)),
            ...(row.kind === 'note' &&
            (action === 'accept' || (action === 'move' && row.note.record.scope === 'project'))
              ? [GLOBAL_EFFECT]
              : []),
          ],
        });
        context.goToStep(STEP.confirm);
      } else {
        const at = performance.now();
        if (lastImmediate?.action === action && at - lastImmediate.at < 400) return;
        lastImmediate = { action, at };
        change(context, row, action);
      }
    },
    chord: (context) => {
      const armed = pending;
      pending = undefined;
      if (armed !== undefined) change(context, armed.row, armed.action);
    },
    stepChanged: (context, from, to) => {
      if (from === STEP.done && to === STEP.list) list(context);
      if (from === STEP.confirm) {
        pending = undefined;
        if (selected !== undefined)
          context.setContent(
            STEP.details,
            detail(selected),
            controlsOf(selected, port.flow !== undefined, snapshot?.project !== undefined),
          );
      }
    },
  });
  if (opened.opened) refresh(opened.context);
  return opened;
}
