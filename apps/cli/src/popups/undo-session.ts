import { UNDO_SCOPE } from '../undo/session.js';
import type { UndoPlan } from '../undo/plan.js';

import { CHORD_REFUSAL_PHRASE } from './chord-refusal.js';
import type { PopupContent } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { scrubPopupText, wrapPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';
import type { UndoPort } from './undo-port.js';

const CHECK = 0;
const REVIEW = 1;
const CONFIRM = 2;
const DONE = 3;
const LOADING: PopupContent = { kind: 'loading', what: 'Reading undo history' };

export function openUndoPopup(request: ReportOpenRequest, port: UndoPort): PopupOpenResult {
  const owner = request.port.workOwner;
  const pause = request.yieldToLoop ?? macrotask;
  const session = port.session;
  let plan: UndoPlan | undefined;
  let nonce = 0;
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
        { name: 'Confirm', content: LOADING, enter: 'review confirmation', back: CHECK },
        {
          name: 'Confirm',
          content: LOADING,
          holds: 'chord',
          back: CHECK,
          chord: { verb: 'revert files', deny: 'keep files' },
        },
        { name: 'Done', content: LOADING, back: CONFIRM, final: true, enter: 'close' },
      ],
    },
    {
      enter: (context, row) => {
        if (applying) return;
        if (context.stepIndex() === REVIEW && plan !== undefined) {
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
          context.goToStep(CONFIRM);
          return;
        }
        if (context.stepIndex() !== CHECK || row === undefined || row.enabled === false) return;
        const turn = Number(row.id);
        if (!Number.isSafeInteger(turn) || turn < 1) return;
        plan = undefined;
        const selected = ++nonce;
        context.setContent(REVIEW, { kind: 'loading', what: 'Checking current files' }, [], false);
        context.goToStep(REVIEW);
        startPopupWork(
          owner,
          async () => {
            await pause();
            if (context.signal.aborted || selected !== nonce) return;
            const result = await session.preview(turn, context.signal);
            if (context.signal.aborted || selected !== nonce) return;
            plan = result;
            const lines = result.rows.flatMap(({ entry, main, directories, why }) => {
              const label =
                typeof main === 'string'
                  ? main.replaceAll('_', ' ')
                  : main.kind.replaceAll('_', ' ');
              return wrapPopupText(
                `${scrubPopupText(session.displayPath(entry.path))} · ${label}${directories.length === 0 ? '' : ` · ${directories.length} folder(s)`}${why === undefined ? '' : ` · ${why}`}`,
              );
            });
            context.setContent(
              REVIEW,
              { kind: 'report', lines: [...wrapPopupText(UNDO_SCOPE), '', ...lines] },
              [],
              result.rows.length === 0 ? false : 'review confirmation',
            );
          },
          () => {
            if (!context.signal.aborted && selected === nonce)
              failure(context, REVIEW, 'The undo plan could not be checked.');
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
            const result = await session.revert(approved);
            port.applied(result);
            done(context, {
              kind: 'report',
              lines: [
                `${result.restored} restored · ${result.deleted} removed · ${result.skipped} kept`,
                ...result.rows.flatMap((row) =>
                  wrapPopupText(
                    `${scrubPopupText(session.displayPath(row.entry.path))} · ${row.status.replaceAll('_', ' ')}${row.why === undefined ? '' : ` · ${row.why}`}`,
                  ),
                ),
              ],
            });
          },
          () => {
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
        if (from === REVIEW || from === CONFIRM) {
          nonce++;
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
            lines: [...wrapPopupText(UNDO_SCOPE), '', 'No recorded file changes in this chat yet.'],
          },
          [],
          false,
        );
        return;
      }
      context.setContent(CHECK, {
        kind: 'list',
        rows: turns.map((item) => ({
          id: String(item.turn),
          label: `#${item.turn} · ${item.count} change(s)`,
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
