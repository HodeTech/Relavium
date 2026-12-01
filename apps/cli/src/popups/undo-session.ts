import { ToolPreparationError } from '@relavium/core';
import { UNDO_SCOPE } from '../undo/session.js';
import { UndoApplyRefusal, type UndoPlan } from '../undo/plan.js';
import { glyph } from '../render/tui/glyphs.js';

import { CHORD_REFUSAL_PHRASE } from './chord-refusal.js';
import type { PopupContent } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { scrubPopupText, wrapPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';
import type { UndoPort } from './undo-port.js';

const CHECK = 0;
const CONFIRM = 1;
const DONE = 2;
const LOADING: PopupContent = { kind: 'loading', what: 'Reading undo history' };
const TURN_TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const OPERATIONS = new Map([
  ['write', 'edited'],
  ['create', 'new'],
  ['move', 'moved'],
  ['delete', 'deleted'],
  ['mkdir', 'folders'],
]);

export function openUndoPopup(request: ReportOpenRequest, port: UndoPort): PopupOpenResult {
  const owner = request.port.workOwner;
  const pause = request.yieldToLoop ?? macrotask;
  const session = port.session;
  let plan: UndoPlan | undefined;
  let checking: AbortController | undefined;
  let applying = false;

  const failure = (context: PopupContext, step: number, what: string) => {
    context.setContent(step, { kind: 'error', what, next: 'Close this popup to return to chat.' });
  };

  function done(context: PopupContext, content: PopupContent) {
    context.setContent(DONE, content);
    context.goToStep(DONE);
  }

  const opened = request.host.openForUser(
    {
      id: 'undo',
      title: '/undo',
      origin: request.origin,
      steps: [
        { name: 'Check', content: LOADING, enter: 'check changes' },
        {
          name: 'Confirm',
          content: LOADING,
          enter: 'prepare confirmation',
          chordOnDemand: true,
          holds: 'chord',
          back: CHECK,
          chord: { verb: 'revert files', deny: 'keep files' },
        },
        { name: 'Done', content: LOADING, back: CONFIRM, final: true, waitForResult: true },
      ],
    },
    {
      enter: (context, row) => {
        if (applying) return;
        if (context.stepIndex() === CONFIRM && plan !== undefined) {
          if (!context.reportRead()) {
            context.notify('Scroll through the whole undo plan before confirming.');
            return;
          }
          const changes = plan.rows.filter(
            (item) =>
              item.main !== 'kept' &&
              (typeof item.main !== 'string' || item.directories.length > 0),
          ).length;
          context.setContent(CONFIRM, {
            kind: 'report',
            lines: [
              `Revert recorded changes from turn #${plan.from} onward?`,
              `${changes} entries can change · ${plan.rows.length} checked`,
              ...wrapPopupText(UNDO_SCOPE),
            ],
          });
          context.armReviewedChord();
          return;
        }
        if (context.stepIndex() !== CHECK || row === undefined || row.enabled === false) return;
        const turn = Number(row.id);
        if (!Number.isSafeInteger(turn) || turn < 1) return;
        plan = undefined;
        checking?.abort();
        const activeCheck = new AbortController();
        checking = activeCheck;
        const signal = AbortSignal.any([activeCheck.signal, context.signal]);
        context.setContent(CONFIRM, { kind: 'loading', what: 'Checking current files' }, [], false);
        context.goToStep(CONFIRM);
        startPopupWork(
          owner,
          async () => {
            await pause();
            if (signal.aborted) return;
            const result = await session.preview(turn, signal);
            if (signal.aborted) return;
            plan = result;
            const lines = result.rows.flatMap(({ entry, main, directories, why }) => {
              const label =
                typeof main === 'string'
                  ? main.replaceAll('_', ' ')
                  : main.kind.replaceAll('_', ' ');
              return [
                ...wrapPopupText(
                  `${label} · ${scrubPopupText(session.displayPath(entry.path))}${why === undefined ? '' : ` · ${why}`}`,
                ),
                ...(typeof main !== 'string' && main.kind === 'move_back'
                  ? wrapPopupText(`To · ${scrubPopupText(session.displayPath(main.to))}`)
                  : []),
                ...directories.flatMap(({ path }) =>
                  wrapPopupText(`Remove folder · ${scrubPopupText(session.displayPath(path))}`),
                ),
              ];
            });
            context.setContent(
              CONFIRM,
              { kind: 'report', page: true, lines: [...wrapPopupText(UNDO_SCOPE), '', ...lines] },
              [],
              result.rows.length === 0 ? false : 'prepare confirmation',
            );
          },
          () => {
            if (!signal.aborted) failure(context, CONFIRM, 'The undo plan could not be checked.');
          },
        );
      },
      chord: (context) => {
        const approved = plan;
        if (applying || approved === undefined || request.turnInFlight()) {
          failure(context, CONFIRM, 'Nothing was reverted. Wait for the active turn to finish.');
          return;
        }
        applying = true;
        plan = undefined;
        context.setContent(DONE, { kind: 'loading', what: 'Reverting checked file changes' });
        context.goToStep(DONE);
        startPopupWork(
          owner,
          async () => {
            const result = await session.revert(approved, port.markMutation, port.beginPublication);
            port.applied(result);
            done(context, {
              kind: 'report',
              page: true,
              lines: [
                `${result.restored} restored · ${result.deleted} removed · ${result.skipped} kept`,
                ...result.rows.flatMap((row) => [
                  ...wrapPopupText(
                    `${glyph(row.status === 'kept' ? 'held' : 'completed')} ${row.status.replaceAll('_', ' ')} · ${scrubPopupText(session.displayPath(row.entry.path))}${row.why === undefined ? '' : ` · ${row.why}`}${row.entry.op === 'delete' && row.status === 'restored' ? ' · verified permissions' : ''}`,
                  ),
                  ...(row.status === 'moved_back' && row.entry.from !== undefined
                    ? wrapPopupText(`To · ${scrubPopupText(session.displayPath(row.entry.from))}`)
                    : []),
                  ...row.removedDirectories.flatMap((path) =>
                    wrapPopupText(`Removed folder · ${scrubPopupText(session.displayPath(path))}`),
                  ),
                ]),
                ...(result.needsInspection
                  ? ['Check changes marked for inspection before retrying.']
                  : []),
                ...(port.canSendNotice === true && result.restored + result.deleted > 0
                  ? ['', 'The agent is told in your next message.']
                  : []),
              ],
            });
          },
          (cause) => {
            if (
              cause instanceof ToolPreparationError &&
              cause.reason === 'permission_state_unavailable'
            ) {
              done(context, {
                kind: 'error',
                what: 'Nothing was reverted.',
                next: 'The permission store could not protect the file change.',
              });
              return;
            }
            if (cause instanceof UndoApplyRefusal) {
              done(context, {
                kind: 'error',
                what: 'Nothing was reverted.',
                next:
                  cause.reason === 'gone now'
                    ? 'Reopen Undo to check the current changes.'
                    : 'The undo journal could not reserve this revert.',
              });
              return;
            }
            port.needsInspection();
            done(context, {
              kind: 'error',
              what: 'Could not confirm all undo effects.',
              next: 'Check the affected files before repeating the revert.',
            });
          },
        );
      },
      chordRefused: (context, reason) =>
        context.notify(`Nothing reverted: ${CHORD_REFUSAL_PHRASE[reason]}.`),
      chordDenied: (context) => context.notify('Nothing reverted.'),
      stepChanged: (_context, from) => {
        if (from === CONFIRM) {
          checking?.abort();
          checking = undefined;
          plan = undefined;
        }
      },
    },
  );
  if (!opened.opened) return opened;
  const context = opened.context;
  startPopupWork(
    owner,
    async () => {
      await pause();
      if (context.signal.aborted) return;
      if (!session.enabled) {
        failure(context, CHECK, 'Undo is off for this chat.');
        return;
      }
      const turns = await session.list();
      if (turns.length === 0) {
        context.setContent(
          CHECK,
          {
            kind: 'report',
            lines: [
              ...wrapPopupText(UNDO_SCOPE),
              '',
              session.journal.indexFull
                ? 'Undo history is full. No covered changes are available.'
                : "No file changes by the agent's tools in this session yet.",
            ],
          },
          [],
          false,
        );
        return;
      }
      context.setContent(CHECK, {
        kind: 'list',
        ...(session.journal.indexFull
          ? { lead: 'Undo history is full. Older covered changes remain available.' }
          : {}),
        rows: turns.map((item) => ({
          id: String(item.turn),
          label: `#${item.turn} · ${TURN_TIME.format(item.at)} · ${item.count} ${item.count === 1 ? 'change' : 'changes'}`,
          detail:
            [...item.operations]
              .map(([op, count]) => `${count} ${OPERATIONS.get(op) ?? op}`)
              .join(' · ') + (item.label === undefined ? '' : ` · ${scrubPopupText(item.label)}`),
          enabled: !item.released,
          ...(item.released ? { reason: 'no longer undoable (size)' } : {}),
          effect: `Choosing turn #${item.turn} includes all later recorded turns. ${UNDO_SCOPE}`,
        })),
      });
    },
    () => {
      if (!context.signal.aborted)
        failure(context, CHECK, 'The undo record for this session cannot be read.');
    },
  );
  return opened;
}
