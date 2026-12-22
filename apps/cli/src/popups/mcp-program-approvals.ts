import { formatDateTime } from '../render/notation.js';
import { mcpReviewRefused } from './chord-refusal.js';
import type { ForgetApproval, readProgramApprovals } from '../mcp/program-approvals.js';
import { wrapRows, type PopupContent } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { scrubPopupText } from './popup-text.js';
import { startPopupWork } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';
import type { SettingsOpenRequest } from './settings-port.js';

const result: Record<ForgetApproval, string> = {
  absent: 'Already absent. No change made.',
  changed: 'Approvals changed. Review the current list.',
  unreadable: 'Cannot read approvals. No change made.',
  uncertain: 'Could not confirm. Check the local approval log.',
  approved: 'Approved again. Review the current approval.',
  forgotten: 'Approval forgotten on this device.',
};
function report(lines: string[]): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
  };
}

export function openMcpProgramApprovals(
  request: SettingsOpenRequest,
  parent: PopupContext,
  onBack?: () => void,
): PopupOpenResult {
  const operator = request.port.operator;
  if (!operator) return { opened: false, reason: 'closed' };
  const title = 'Local program approvals';
  const loading = { kind: 'loading' as const, what: 'Reading device approvals' };
  let entries: ReturnType<typeof readProgramApprovals>;
  let selected: NonNullable<typeof entries>[number] | undefined;
  const display = (context: PopupContext) => {
    const programsLead = () => {
      if (!entries) return 'Cannot read the approval log. Check its size and permissions.';
      if (entries.length) return 'This device · All matching declarations';
      return 'No remembered local programs on this device.';
    };
    context.setContent(
      0,
      {
        kind: 'list',
        lead: programsLead(),
        rows: [
          ...(entries ?? []).map((item) => ({
            id: item.digest,
            label: scrubPopupText(item.label),
            detail: formatDateTime(item.date) || 'Date unavailable',
            tag: item.digest.slice(3, 15),
          })),
          {
            id: 'reload',
            label: entries ? 'Reload local approvals' : 'Retry local read',
            pinned: true,
          },
        ],
      },
      [],
      'inspect',
    );
  };
  const load = (context: PopupContext, read: 'requested' | 'reconcile' = 'requested') => {
    entries = undefined;
    selected = undefined;
    context.setContent(0, loading, [], false);
    startPopupWork(
      request.port.workOwner,
      async () => {
        const { readProgramApprovals } = await import('../mcp/program-approvals.js');
        if (context.signal.aborted) return;
        operator.assertAdmitting();
        entries = readProgramApprovals(operator.home, read);
        display(context);
      },
      () => display(context),
    );
  };
  const opened = parent.openChild(
    {
      id: 'mcp-program-approvals',
      title,
      origin: request.origin,
      steps: [
        { name: title, content: loading, filter: true, enter: 'inspect' },
        { name: 'Approval details', back: 0, content: report([]), enter: 'options' },
        {
          name: 'Forget approval on this device',
          back: 1,
          content: {
            kind: 'list',
            rows: [
              { id: 'keep', label: 'Keep approval' },
              { id: 'forget', label: 'Forget approval on this device' },
            ],
          },
          enter: 'choose',
        },
        {
          name: 'Confirm withdrawal',
          back: 1,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'forget' },
          enter: 'review',
        },
      ],
    },
    {
      enter(context, row) {
        switch (context.stepIndex()) {
          case 0: {
            if (row?.id === 'reload') return load(context);
            selected = entries?.find((item) => item.digest === row?.id);
            if (!selected) return;
            context.setContent(
              1,
              report([
                'Program · ' + scrubPopupText(selected.label),
                'Approved · ' + (formatDateTime(selected.date) || 'Date unavailable'),
                'Full declaration fingerprint',
                selected.digest,
                'Comparison data may be truncated or unavailable. Check the full fingerprint.',
                'Forgetting affects future checks of every matching declaration across projects on this device.',
                'Running programs, registrations, separate invocation flags and tool permissions stay unchanged.',
              ]),
            );
            context.goToStep(1);
            break;
          }
          case 1:
            if (!context.reportRead())
              return context.notify('Read the complete fingerprint and effects.');
            context.setContent(2, loading);
            context.setContent(2, {
              kind: 'list',
              initialRow: 'keep',
              rows: [
                { id: 'keep', label: 'Keep approval' },
                { id: 'forget', label: 'Forget approval on this device' },
              ],
            });
            context.goToStep(2);
            break;
          case 2:
            if (!selected || row?.id !== 'forget') {
              context.goToStep(0);
              return;
            }
            context.setContent(
              3,
              report(['Forget approval on this device?', selected.digest]),
              [],
              'review',
            );
            context.goToStep(3);
            break;
          case 3:
            if (context.reportRead()) context.armReviewedChord();
            break;
        }
      },
      chordRefused: mcpReviewRefused,
      chord(context) {
        if (!selected || context.stepIndex() !== 3) return;
        const entry = selected;
        selected = undefined;
        const status = entry.forget(() => {
          context.signal.throwIfAborted();
          operator.assertAdmitting();
        });
        context.goToStep(0);
        // Do not report a second failure while reconciling the same
        // attempt. A later explicit retry is a separate inspection.
        load(
          context,
          status === 'uncertain' || status === 'unreadable' ? 'reconcile' : 'requested',
        );
        context.notify(result[status]);
      },
      closed(reason) {
        if (reason === 'escape') onBack?.();
      },
    },
  );
  if (opened.opened) load(opened.context);
  return opened;
}
