import { historyFailure, historyRefreshed } from './history-observer.js';
import { tryCall } from '../process/attempt.js';
import {
  HistoryArchiveError,
  type HistoryArchive,
  type HistoryArchiveCounts,
  type HistoryArchiveResult,
} from '@relavium/db';

import { wrapRows, type PopupContent } from './frame-model.js';
import type { HistoryMaintenancePort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { concisePath, pathLines, SETTINGS_REPORT_WIDTH } from './settings-path.js';

const ARCHIVE = 'Archive local history';
const RESTORE = 'Restore archived history';

interface Confirmation extends HistoryArchiveCounts {
  readonly archivedAt?: number;
  publish(): HistoryArchiveResult;
}

function countsText({ sessionCount, runCount }: HistoryArchiveCounts): string {
  return `${String(sessionCount)} ${sessionCount === 1 ? 'conversation' : 'conversations'} · ${String(runCount)} ${runCount === 1 ? 'run' : 'runs'}`;
}

function timestamp(time: number): string {
  return new Date(time).toISOString().replace('T', ' ').replace('Z', ' UTC');
}

function report(lines: readonly string[], page = true): PopupContent {
  return {
    kind: 'report',
    ...(page ? { page: true as const } : {}),
    lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
  };
}

function problem(cause: unknown): PopupContent {
  if (cause instanceof HistoryArchiveError && cause.code === 'busy')
    return {
      kind: 'error',
      what: 'Local history is open elsewhere.',
      next: 'Close other Relavium instances and retry.',
    };
  if (cause instanceof HistoryArchiveError && cause.code === 'changed')
    return {
      kind: 'error',
      what: 'The selection changed before it could be saved.',
      next: 'Open a fresh preview and retry.',
    };
  return {
    kind: 'error',
    what: 'Local history maintenance could not complete.',
    next: 'Check local storage and open a fresh preview.',
  };
}

export function openHistoryMaintenance(
  parent: PopupContext,
  port: HistoryMaintenancePort,
  kind: 'archive' | 'restore',
  admit: () => void,
  owner?: PopupWorkOwner,
): void {
  const isArchive = kind === 'archive';
  const title = isArchive ? ARCHIVE : RESTORE;
  const confirm = isArchive ? 0 : 1;
  const done = confirm + 1;
  const loading: PopupContent = { kind: 'loading', what: 'Reading local history' };
  let selection: Confirmation | undefined;
  let savedArchives: readonly HistoryArchive[] = [];

  function preview(context: PopupContext, choice: Confirmation, details: readonly string[]): void {
    selection = choice;
    context.setContent(
      confirm,
      report([
        title,
        countsText(choice),
        ...details,
        'Project',
        ...pathLines(port.projectRoot),
        'Database',
        ...pathLines(port.database),
      ]),
      [],
      'review',
    );
    context.goToStep(confirm);
  }

  const opened = parent.openChild(
    {
      id: `history-maintenance-${kind}`,
      title,
      origin: 'home',
      steps: [
        ...(isArchive ? [] : [{ name: 'Archives', content: loading }]),
        {
          name: 'Confirm',
          content: loading,
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: isArchive ? 'archive history' : 'restore history' },
          ...(isArchive ? {} : { back: 0 }),
        },
        { name: 'Result', content: loading, final: true },
      ],
    },
    {
      enter: (context, row) => {
        if (!isArchive && context.stepIndex() === 0) {
          const archive = savedArchives.find(({ id }) => row?.id === id);
          if (archive !== undefined)
            preview(context, { ...archive, publish: () => port.restore(archive) }, [
              `Archived ${timestamp(archive.archivedAt)}`,
              'Return these entries to History and Resume.',
            ]);
          return;
        }
        if (context.stepIndex() !== confirm || selection === undefined) return;
        if (!context.reportRead()) {
          context.notify('Scroll through the complete preview before confirming.');
          return;
        }
        context.setContent(
          confirm,
          report(
            [
              title,
              countsText(selection),
              ...(selection.archivedAt === undefined
                ? []
                : [`Archived ${timestamp(selection.archivedAt)}`]),
              `Project ${concisePath(port.projectRoot, 48)}`,
              `Database ${concisePath(port.database, 48)}`,
            ],
            false,
          ),
          [],
          false,
        );
        context.armReviewedChord();
      },
      chord: (context) => {
        const change = selection;
        selection = undefined;
        if (change === undefined || context.stepIndex() !== confirm) return;
        context.setContent(done, {
          kind: 'loading',
          what: isArchive ? 'Archiving history' : 'Restoring history',
        });
        context.goToStep(done);
        startPopupWork(
          owner,
          async () => {
            await macrotask();
            if (context.signal.aborted || context.stepIndex() !== done) return;
            try {
              admit();
              const { archive, connectionVerified } = change.publish();
              const refreshed = tryCall(() => port.changed());
              historyRefreshed(connectionVerified && refreshed.ok);
              context.setContent(
                done,
                report([
                  `${isArchive ? 'Archived' : 'Restored'} ${countsText(archive)}.`,
                  ...(isArchive
                    ? [
                        'Use Restore archived history to bring back this archive.',
                        'Entries remain on disk.',
                      ]
                    : []),
                  ...(!refreshed.ok ? ['Reopen Home to refresh the list.'] : []),
                  ...(!connectionVerified
                    ? [
                        'Database access could not be rechecked. Reopen Relavium before retrying maintenance.',
                      ]
                    : []),
                  'Project',
                  ...pathLines(port.projectRoot),
                  `Archive created ${timestamp(archive.archivedAt)}`,
                ]),
              );
            } catch (cause) {
              if (!context.signal.aborted) historyFailure(cause);
              context.setContent(done, problem(cause));
            }
          },
          (cause) => {
            if (!context.signal.aborted) historyFailure(cause);
            context.setContent(done, problem(cause));
          },
        );
      },
      stepChanged: (_context, from) => {
        if (from === confirm) selection = undefined;
      },
      chordRefused: (context) => context.notify('History was unchanged. Review the preview again.'),
    },
  );
  if (!opened.opened) return;
  const { context } = opened;
  startPopupWork(
    owner,
    async () => {
      await macrotask();
      if (context.signal.aborted) return;
      try {
        admit();
        if (isArchive) {
          const prepared = await port.prepare(context.signal);
          if (context.signal.aborted) return;
          if (prepared.runCount + prepared.sessionCount === 0) {
            context.setContent(confirm, {
              kind: 'empty',
              what: 'No settled history is ready to archive.',
              next: 'Close this view to return to Maintenance.',
            });
            return;
          }
          preview(context, prepared, [
            'Hide these entries from History and Resume.',
            'You can restore them. Archiving keeps the data on disk.',
            ...(prepared.excluded > 0
              ? [
                  `${String(prepared.excluded)} entries stay visible because they are active or unsettled.`,
                ]
              : []),
          ]);
          return;
        }
        savedArchives = port.list();
        if (savedArchives.length === 0) {
          context.setContent(0, {
            kind: 'empty',
            what: 'No archives for this project.',
            next: 'Close this view to return to Maintenance.',
          });
          return;
        }
        context.setContent(
          0,
          {
            kind: 'list',
            rows: savedArchives.map((archive) => ({
              id: archive.id,
              label: timestamp(archive.archivedAt),
              detail: countsText(archive),
              enterVerb: 'review restore',
            })),
          },
          [],
          'review restore',
        );
      } catch (cause) {
        if (!context.signal.aborted) historyFailure(cause);
        context.setContent(0, problem(cause));
      }
    },
    (cause) => {
      if (!context.signal.aborted) historyFailure(cause);
      context.setContent(0, problem(cause));
    },
  );
}
