import type { ScopedMcpReview } from '../mcp/network-review.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import { scrubPopupText } from './popup-text.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const SELECT = 0;
const REVIEW = 1;
function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

export function openMcpAutoEditor(
  parent: PopupContext,
  origin: PopupOrigin,
  selection: ScopedMcpReview,
  prepare: NonNullable<OperatorSettingsPort['mcpAuto']>,
  owner: PopupWorkOwner | undefined,
  refresh: () => void,
) {
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  let decision: ReturnType<Awaited<ReturnType<typeof prepare>>['review']> | undefined;
  const chosen = new Set<string>();
  const show = (context: PopupContext, initialRow?: string) => {
    if (!prepared) return;
    context.setContent(
      SELECT,
      {
        kind: 'list',
        initialRow,
        lead: 'Choose tools allowed without a prompt. Nothing is preselected.',
        rows: [
          ...prepared.offered.map((id) => ({
            id,
            label: prepared?.describe(id) ?? id,
            tag: chosen.has(id) ? 'selected' : undefined,
          })),
          {
            id: 'review',
            label: 'Review Auto selection',
            detail: String(chosen.size) + ' selected',
            pinned: true,
          },
        ],
      },
      [],
      'choose',
    );
  };
  const changed = (context: PopupContext) => {
    if (context.signal.aborted) return;
    context.close('Check MCP access. Review the attachment again.');
    refresh();
  };
  const opened = parent.openChild(
    {
      id: 'mcp-auto-review',
      title: 'Allow tools in Auto',
      origin,
      steps: [
        {
          name: 'Choose tools',
          content: { kind: 'loading', what: 'Reading current tools' },
          enter: 'choose',
        },
        {
          name: 'Review Auto use',
          back: SELECT,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'allow' },
          enter: 'review',
        },
      ],
    },
    {
      enter(context, row) {
        if (!prepared) return;
        if (context.stepIndex() === SELECT) {
          decision = undefined;
          if (row && prepared.offered.includes(row.id)) {
            if (chosen.has(row.id)) chosen.delete(row.id);
            else chosen.add(row.id);
            show(context, row.id);
          } else if (row?.id === 'review') {
            if (!chosen.size) {
              context.notify('Select at least one tool or go back to stop Auto use.');
              return;
            }
            try {
              decision = prepared.review([...chosen]);
              context.setContent(
                REVIEW,
                report([
                  ...prepared.lines,
                  'Allow only these tools in Auto',
                  ...decision.selected.map(prepared.describe),
                ]),
                [],
                'review',
              );
              context.goToStep(REVIEW);
            } catch {
              changed(context);
            }
          }
          return;
        }
        if (!decision || !context.reportRead()) {
          context.notify('Read the entire Auto decision first.');
          return;
        }
        context.setContent(
          REVIEW,
          report(['Allow ' + decision.selected.length + ' selected tools in Auto?']),
          [],
          false,
        );
        context.armReviewedChord();
      },
      stepChanged() {
        decision = undefined;
      },
      chord(context) {
        const reviewed = decision;
        decision = undefined;
        if (context.stepIndex() !== REVIEW || !reviewed) return;
        try {
          reviewed.publish(() => context.signal.throwIfAborted());
        } catch {
          changed(context);
          return;
        }
        context.close(
          'Saved. Use Refresh tools in open chats. Auto needs current risk acceptance.',
        );
        refresh();
      },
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
        prepared = await prepare(selection, context.signal);
        if (!context.signal.aborted) show(context);
      } catch {
        changed(context);
      }
    },
    () => changed(context),
  );
}
