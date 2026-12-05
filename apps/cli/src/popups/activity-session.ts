import type { HostedActivityPort, HostedActivitySelection } from '../home/hosted-activity.js';
import { flowText } from '../render/tui/flow-text.js';
import type { PopupOpenResult } from './popup-host.js';
import { startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';

/** This reads the existing Home host, never starts new work or exposes results to a model. */
export function openHostedActivityPopup(
  request: ReportOpenRequest,
  port: HostedActivityPort,
): PopupOpenResult {
  const state = port.snapshot();
  const shown = state.active ?? (state.launching ? undefined : state.last);
  const selection: HostedActivitySelection | undefined =
    shown?.runId === undefined ? undefined : { runId: shown.runId, leg: shown.leg };
  const running = state.active !== undefined;
  const rows =
    selection === undefined
      ? [{ id: 'close', label: 'Close' }]
      : [
          {
            id: 'watch',
            label: running ? 'Watch workflow' : 'Read outcome',
            detail: running
              ? 'Closing the view leaves the workflow running.'
              : 'Read the recorded outcome.',
          },
          ...(running && state.active?.cancelling !== true
            ? [{ id: 'stop', label: 'Stop workflow', detail: 'Review before cancelling.' }]
            : []),
          { id: 'close', label: 'Close' },
        ];
  let status: string = state.last?.terminal.disposition ?? 'Not started';
  if (running) status = state.active?.cancelling === true ? 'Cancelling' : 'Running';
  let lead = state.launching
    ? 'Workflow is starting. Reopen /activity when it starts.'
    : 'No workflow is hosted in this Home.';
  if (selection !== undefined) lead = `Workflow ${flowText(selection.runId)} · ${status}`;
  return request.host.openForUser(
    {
      id: 'activity',
      title: '/activity',
      origin: request.origin,
      steps: [
        { name: 'Workflow activity', content: { kind: 'list', lead, rows }, enter: 'continue' },
      ],
    },
    {
      enter: (context, row) => {
        if (row?.id === 'close') return context.close();
        if (selection === undefined || request.turnInFlight()) return;
        const action =
          row?.id === 'watch' ? port.watch : row?.id === 'stop' ? port.stop : undefined;
        if (action === undefined) return;
        context.close();
        startPopupWork(
          request.port.workOwner,
          () => action(selection),
          (cause) => request.port.workOwner?.failure(cause),
        );
      },
    },
  );
}
