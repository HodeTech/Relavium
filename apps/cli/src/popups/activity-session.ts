import type { DelegationSnapshot } from '@relavium/shared';
import type { StatusGlyphRole } from '../render/tui/glyphs.js';
import type { HostedActivityPort, HostedActivitySelection } from '../home/hosted-activity.js';
import { flowText } from '../render/tui/flow-text.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import type { PopupSpec } from './popup-reducer.js';
import { startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';

function statusRole(worker: DelegationSnapshot): StatusGlyphRole {
  switch (worker.status) {
    case 'starting':
      return 'starting';
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'cancelled';
    case 'idle':
      return 'pending';
  }
}

function statusWord(worker: DelegationSnapshot): string {
  switch (worker.status) {
    case 'starting':
      return 'starting';
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'stopped';
    case 'idle':
      return 'ready for a follow-up';
  }
}

function workerDetail(worker: DelegationSnapshot): string {
  const elapsed = `${Math.max(0, Math.round(worker.elapsedMs / 1000))}s`;
  return `${statusWord(worker)} · ${elapsed} · ${worker.costMicrocents} microcents${worker.pendingMessages === 0 ? '' : ` · ${worker.pendingMessages} queued`}`;
}

function workerReport(worker: DelegationSnapshot, result: string | undefined): readonly string[] {
  return [
    `Worker: ${worker.name}`,
    `Id: ${worker.id}`,
    `Agent: ${worker.agentId} (${worker.source})`,
    `Status: ${statusWord(worker)}`,
    `Elapsed: ${Math.max(0, Math.round(worker.elapsedMs / 1000))}s`,
    `Spend: ${worker.costMicrocents} microcents · ${worker.tokens.input} input tokens · ${worker.tokens.output} output tokens`,
    ...(worker.tools === undefined ? [] : [`Tools: ${worker.tools.join(', ')}`]),
    '',
    'Task:',
    worker.task,
    ...(worker.error === undefined ? [] : ['', 'Error:', worker.error]),
    ...(result === undefined ? [] : ['', 'Result:', result]),
  ];
}

function openWorker(
  request: ReportOpenRequest,
  context: PopupContext,
  port: HostedActivityPort,
  worker: DelegationSnapshot,
): PopupOpenResult {
  const read = port.delegations?.result(worker.id);
  const result = read?.status === 'ok' ? read.result : undefined;
  const rows = [
    ...(result === undefined
      ? []
      : [
          {
            id: 'read',
            label: 'Read result',
            detail: 'The worker’s bounded, authorized output.',
          },
        ]),
    ...(worker.status === 'running' || worker.status === 'starting'
      ? [
          {
            id: 'stop',
            label: 'Stop worker',
            detail: 'Keep its recorded result and lineage.',
          },
        ]
      : []),
    { id: 'close', label: 'Close' },
  ];
  // The child popup is one popup over the activity list (the host allows depth two). Its first step is the
  // worker's identity and actions; a result is a second, readable step within the SAME child.
  const spec: PopupSpec = {
    id: `activity-worker-${worker.id}`,
    title: '/activity',
    origin: request.origin,
    steps: [
      {
        name: 'Worker',
        content: {
          kind: 'list',
          lead: workerDetail(worker),
          heading: {
            status: statusRole(worker),
            statusWord: statusWord(worker),
            text: worker.name,
          },
          rows,
        },
        enter: 'continue',
      },
      {
        name: 'Result',
        content: { kind: 'report', lines: workerReport(worker, result) },
        back: 0,
      },
    ],
  };
  return context.openChild(spec, {
    enter: (child, row) => {
      if (child.stepIndex() === 1) {
        child.close();
        return;
      }
      if (row?.id === 'read') {
        child.goToStep(1);
        return;
      }
      if (row?.id === 'stop') {
        if (port.delegations?.stop(worker.id) === true) {
          child.notify(`Stop requested for ${worker.name}.`);
          child.close('Worker stopped · its recorded result is retained.');
        } else child.close('The worker was no longer running.');
        return;
      }
      child.close();
    },
  });
}

/** Operator-only view of the Home's hosted workflow and this chat's delegated workers. Neither function starts work. */
export function openHostedActivityPopup(
  request: ReportOpenRequest,
  port: HostedActivityPort,
): PopupOpenResult {
  const state = port.snapshot();
  const workers = port.delegations?.list() ?? [];
  const shown = state.active ?? (state.launching ? undefined : state.last);
  const selection: HostedActivitySelection | undefined =
    shown?.runId === undefined ? undefined : { runId: shown.runId, leg: shown.leg };
  const running = state.active !== undefined;
  const rows = [
    ...workers.map((worker) => ({
      id: `delegate:${worker.id}`,
      label: `${worker.name} · ${statusWord(worker)}`,
      detail: worker.task,
      tail: {
        status: statusRole(worker),
        words: statusWord(worker),
        after: `${Math.max(0, Math.round(worker.elapsedMs / 1000))}s`,
      },
    })),
    ...(selection === undefined
      ? []
      : [
          {
            id: 'workflow-watch',
            label: running ? 'Watch workflow' : 'Read outcome',
            detail: running
              ? 'Closing the view leaves the workflow running.'
              : 'Read the recorded outcome.',
          },
          ...(running && state.active?.cancelling !== true
            ? [{ id: 'workflow-stop', label: 'Stop workflow', detail: 'Review before cancelling.' }]
            : []),
        ]),
    { id: 'close', label: 'Close' },
  ];
  let status: string = state.last?.terminal.disposition ?? 'Not started';
  if (running) status = state.active?.cancelling === true ? 'Cancelling' : 'Running';
  const pieces: string[] = [];
  if (workers.length > 0)
    pieces.push(`${workers.length} delegated worker${workers.length === 1 ? '' : 's'}`);
  if (selection !== undefined) pieces.push(`workflow ${flowText(selection.runId)} · ${status}`);
  const lead =
    pieces.length > 0
      ? pieces.join(' · ')
      : state.launching
        ? 'Workflow is starting. Reopen /activity when it starts.'
        : 'No background work in this chat.';
  const selectedWorkerId = (rowId: string): string | undefined =>
    rowId.startsWith('delegate:') ? rowId.slice('delegate:'.length) : undefined;
  return request.host.openForUser(
    {
      id: 'activity',
      title: '/activity',
      origin: request.origin,
      steps: [
        { name: 'Background work', content: { kind: 'list', lead, rows }, enter: 'continue' },
      ],
    },
    {
      enter: (context, row) => {
        if (row?.id === 'close') return context.close();
        const workerId = selectedWorkerId(row?.id ?? '');
        if (workerId !== undefined) {
          const worker = workers.find((candidate) => candidate.id === workerId);
          if (worker !== undefined) openWorker(request, context, port, worker);
          return;
        }
        if (selection === undefined || request.turnInFlight()) return;
        const action =
          row?.id === 'workflow-watch'
            ? port.watch
            : row?.id === 'workflow-stop'
              ? port.stop
              : undefined;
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
