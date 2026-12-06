import type { DelegationSnapshot } from '@relavium/shared';
import type { StatusGlyphRole } from '../render/tui/glyphs.js';
import type { HostedActivityPort, HostedActivitySelection } from '../home/hosted-activity.js';
import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';
import { flowText } from '../render/tui/flow-text.js';
import { formatElapsed, formatUsd } from '../render/notation.js';
import { wrapRows } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { copyControlsFor, copyReport } from './popup-copy.js';
import type { PopupSpec, PopupStep } from './popup-reducer.js';
import { startPopupWork } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';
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
  return [
    statusWord(worker),
    ...(worker.question === undefined ? [] : ['waiting for an answer']),
    formatElapsed(worker.elapsedMs),
    formatUsd(worker.costMicrocents),
    ...(worker.pendingMessages === 0 ? [] : [`${String(worker.pendingMessages)} queued`]),
  ].join(' · ');
}

/**
 * The report lines, pre-wrapped at the report width. The popup paints each line whole and clips one that is too
 * wide, so a result left unwrapped would be cut at the frame's edge — the only place a worker's full text can be
 * read would show one ellipsised line. Wrapping here keeps every word and lets the report's page scroll.
 */
function workerReport(worker: DelegationSnapshot, result: string | undefined): readonly string[] {
  const lines = [
    `Worker: ${worker.name}`,
    `Id: ${worker.id}`,
    `Agent: ${worker.agentId} (${worker.source})`,
    `Status: ${statusWord(worker)}`,
    ...(worker.question === undefined ? [] : [`Question: ${worker.question}`]),
    `Elapsed: ${formatElapsed(worker.elapsedMs)}`,
    `Spend: ${formatUsd(worker.costMicrocents)} · ${worker.tokens.input} input tokens · ${worker.tokens.output} output tokens`,
    ...(worker.tools === undefined ? [] : [`Tools: ${worker.tools.join(', ')}`]),
    '',
    'Task:',
    worker.task,
    ...(worker.error === undefined ? [] : ['', 'Error:', worker.error]),
    ...(result === undefined ? [] : ['', 'Result:', result]),
  ];
  return lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH));
}

function inlineStatusWord(run: InlineWorkflowSnapshot): string {
  switch (run.status) {
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

function inlineRole(run: InlineWorkflowSnapshot): StatusGlyphRole {
  switch (run.status) {
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

function inlineDetail(run: InlineWorkflowSnapshot): string {
  const done = run.summary.filter((node) => node.status === 'completed').length;
  return [
    inlineStatusWord(run),
    `${String(done)}/${String(run.summary.length)} nodes`,
    formatElapsed(run.elapsedMs),
    formatUsd(run.costMicrocents),
  ].join(' · ');
}

function inlineReport(run: InlineWorkflowSnapshot): readonly string[] {
  const rawOutputs = run.outputs === undefined ? '' : JSON.stringify(run.outputs, null, 2);
  const boundedOutputs =
    rawOutputs.length <= 24_000 ? rawOutputs : `${rawOutputs.slice(0, 23_999)}…`;
  const outputs = run.outputs === undefined ? [] : ['', 'Outputs:', ...boundedOutputs.split('\n')];
  const lines = [
    `Workflow: ${run.workflowId}`,
    `Id: ${run.id}`,
    `Status: ${inlineStatusWord(run)}`,
    `Elapsed: ${formatElapsed(run.elapsedMs)}`,
    `Spend: ${formatUsd(run.costMicrocents)} · ${String(run.tokens.input)} input tokens · ${String(run.tokens.output)} output tokens`,
    ...(run.reason === undefined ? [] : ['Reason:', run.reason]),
    '',
    'Nodes:',
    ...(run.summary.length === 0
      ? ['No node has reported yet.']
      : run.summary.map(
          (node) =>
            `${node.status === 'completed' ? '+' : node.status === 'failed' ? 'x' : '-'} ${node.nodeId}`,
        )),
    ...outputs,
  ];
  return lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH));
}

function openInline(
  request: ReportOpenRequest,
  context: PopupContext,
  port: HostedActivityPort,
  run: InlineWorkflowSnapshot,
): PopupOpenResult {
  // The `/activity` row carried a list snapshot; the detail view starts from the host's current record.
  const current = port.inline?.detail(run.id) ?? run;
  const lines = inlineReport(current);
  const rows = [
    { id: 'detail', label: 'Read detail', detail: 'Node summary, spend and bounded output.' },
    ...(current.status === 'running'
      ? [{ id: 'stop', label: 'Stop inline workflow', detail: 'Cancel the foreground run.' }]
      : []),
    { id: 'close', label: 'Close' },
  ];
  const spec: PopupSpec = {
    id: `activity-inline-${run.id}`,
    title: '/activity',
    origin: request.origin,
    initialStep: 1,
    steps: [
      {
        name: 'Inline workflow',
        content: {
          kind: 'list',
          lead: inlineDetail(current),
          heading: {
            status: inlineRole(current),
            statusWord: inlineStatusWord(current),
            text: current.workflowId,
          },
          rows,
        },
        enter: 'continue',
      },
      {
        name: 'Detail',
        content: { kind: 'report', lines, page: true },
        back: 0,
        controls: copyControlsFor({ kind: 'report' }),
      },
    ],
  };
  return context.openChild(spec, {
    enter: (child, row) => {
      if (child.stepIndex() === 1) {
        child.close();
        return;
      }
      if (row?.id === 'detail') {
        // The popup opened on a list snapshot; the detail step must show the run as it is NOW (a foreground
        // workflow can finish while the sheet is open). Re-read before entering the step.
        const current = port.inline?.detail(run.id) ?? run;
        child.setContent(1, { kind: 'report', lines: inlineReport(current), page: true });
        child.goToStep(1);
        return;
      }
      if (row?.id === 'stop') {
        const stopped = port.inline?.stop(run.id) === true;
        child.close(
          stopped
            ? 'Stop requested for the inline workflow.'
            : 'The inline workflow had already settled; nothing was stopped.',
        );
        return;
      }
      child.close();
    },
    control: (child, key) => {
      if (key !== 'c' || child.stepIndex() !== 1) return;
      copyReport(child, request.port, 'Inline workflow', lines);
    },
  });
}

function openWorker(
  request: ReportOpenRequest,
  context: PopupContext,
  port: HostedActivityPort,
  worker: DelegationSnapshot,
): PopupOpenResult {
  const read = port.delegations?.result(worker.id);
  // The list row that opened this popup was a snapshot; the read is newer. Render the read's worker so the
  // report's status/spend/tokens and the actions' initial condition agree with the freshest disposition the
  // host has. `stop` re-reads again below — an operator pressing it later must still see the LIVE row.
  const shown = read?.status === 'ok' ? read.worker : worker;
  const result = read?.status === 'ok' ? read.result : undefined;
  const reportLines = workerReport(shown, result);
  const transcript = port.delegations?.transcript?.(worker.id);
  const chatLines =
    transcript === undefined
      ? undefined
      : transcript.length === 0
        ? ['No messages recorded yet.']
        : transcript.flatMap((entry) => {
            switch (entry.role) {
              case 'assistant':
                return [`Assistant:`, ...entry.text.split('\n')];
              case 'tool':
                return [
                  `→ ${entry.toolId ?? 'tool'}${entry.text === '' ? '' : ` · ${entry.text}`}`,
                ];
              case 'tool_result':
                return [
                  `← ${entry.toolId ?? 'tool'} ${entry.ok === false ? 'failed' : 'ok'}${entry.text === '' ? '' : ` · ${entry.text}`}`,
                ];
              case 'question':
                return [`? ${entry.text}`];
              case 'answer':
                return [`> ${entry.text}`];
              case 'notice':
                return [`· ${entry.text}`];
              case 'error':
                return [`! ${entry.text}`];
              default:
                return [];
            }
          });
  const wrappedChat = chatLines?.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH));
  const hasChat = wrappedChat !== undefined;
  const chatStep = hasChat ? 1 : undefined;
  const resultStep = hasChat ? 2 : 1;
  const rows = [
    ...(wrappedChat === undefined
      ? []
      : [
          {
            id: 'chat',
            label: 'Chat flow',
            detail:
              transcript?.length === 0
                ? 'No messages recorded yet.'
                : `${String(transcript?.length ?? 0)} recorded entries · assistant text, tool calls and results.`,
          },
        ]),
    ...(result === undefined && shown.error === undefined && shown.question === undefined
      ? []
      : [
          {
            id: 'read',
            label: result === undefined ? 'Read details' : 'Read result',
            detail:
              result === undefined
                ? 'The worker’s recorded disposition, question or error.'
                : 'The worker’s bounded, authorized output.',
          },
        ]),
    ...(shown.status === 'running' || shown.status === 'starting'
      ? [
          {
            id: 'stop',
            label: 'Stop worker',
            detail: 'Keep its recorded result in this chat.',
          },
        ]
      : []),
    { id: 'close', label: 'Close' },
  ];
  // The child popup is one popup over the activity list (the host allows depth two). Its first step is the
  // worker's identity and actions; a chat flow and a result are readable steps within the SAME child.
  const steps: PopupStep[] = [
    {
      name: 'Worker',
      content: {
        kind: 'list' as const,
        lead: workerDetail(shown),
        heading: {
          status: statusRole(shown),
          statusWord: statusWord(shown),
          text: worker.name,
        },
        rows,
      },
      enter: 'continue' as const,
    },
    ...(wrappedChat === undefined
      ? []
      : [
          {
            name: 'Chat',
            content: { kind: 'report' as const, lines: wrappedChat, page: true as const },
            back: 0,
            controls: copyControlsFor({ kind: 'report' }),
          },
        ]),
    {
      name: 'Result',
      content: { kind: 'report' as const, lines: reportLines, page: true as const },
      back: 0,
      controls: copyControlsFor({ kind: 'report' }),
    },
  ];
  const spec: PopupSpec = {
    id: `activity-worker-${worker.id}`,
    title: '/activity',
    origin: request.origin,
    // The worker view is inspection over the conversation, like the Activity sheet that opened it.
    presentation: 'bottom',
    // A click on an agent opens its chat flow, not a second menu: the worker step stays one Esc away.
    ...(hasChat ? { initialStep: 1 } : {}),
    steps,
  };
  return context.openChild(spec, {
    enter: (child, row) => {
      if (child.stepIndex() === chatStep || child.stepIndex() === resultStep) {
        child.close();
        return;
      }
      if (row?.id === 'chat' && chatStep !== undefined) {
        child.goToStep(chatStep);
        return;
      }
      if (row?.id === 'read') {
        child.goToStep(resultStep);
        return;
      }
      if (row?.id === 'stop') {
        // `stop` is a request on the live worker, never a claim that its cancellation has already settled. Read
        // the LIVE row first: the popup's list was a snapshot taken when it opened, and a worker that finished
        // behind it must not be relabelled stopped.
        const live = port.delegations?.result(worker.id);
        const current = live?.status === 'ok' ? live.worker : worker;
        if (current.status !== 'running' && current.status !== 'starting') {
          child.close(`${worker.name} had already settled; nothing was stopped.`);
          return;
        }
        if (port.delegations?.stop(worker.id) === true)
          child.close(
            `Stop requested for ${worker.name} · its recorded result stays available in this chat.`,
          );
        else child.close('The worker was no longer running.');
        return;
      }
      child.close();
    },
    control: (child, key) => {
      if (key !== 'c') return;
      if (child.stepIndex() === chatStep && wrappedChat !== undefined) {
        copyReport(child, request.port, 'Worker chat', wrappedChat);
        return;
      }
      if (child.stepIndex() === resultStep)
        copyReport(child, request.port, 'Worker result', reportLines);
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
  const inlineRuns = port.inline?.list() ?? [];
  const shown = state.active ?? (state.launching ? undefined : state.last);
  const selection: HostedActivitySelection | undefined =
    shown?.runId === undefined ? undefined : { runId: shown.runId, leg: shown.leg };
  const running = state.active !== undefined;
  const rows = [
    ...workers.map((worker) => ({
      id: `delegate:${worker.id}`,
      label: `${worker.name} · ${statusWord(worker)}${worker.question === undefined ? '' : ' · waiting'}`,
      detail: worker.question ?? worker.task,
      tail: {
        status: statusRole(worker),
        words: worker.question === undefined ? statusWord(worker) : 'waiting',
        after: formatElapsed(worker.elapsedMs),
      },
    })),
    ...inlineRuns.map((run) => ({
      id: `inline:${run.id}`,
      label: `${run.workflowId} · ${inlineStatusWord(run)}`,
      detail: inlineDetail(run),
      tail: {
        status: inlineRole(run),
        words: inlineStatusWord(run),
        after: formatElapsed(run.elapsedMs),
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
  if (inlineRuns.length > 0)
    pieces.push(`${inlineRuns.length} inline workflow${inlineRuns.length === 1 ? '' : 's'}`);
  if (selection !== undefined) pieces.push(`workflow ${flowText(selection.runId)} · ${status}`);
  const lead =
    pieces.length > 0
      ? pieces.join(' · ')
      : state.launching
        ? 'Workflow is starting. Reopen /activity when it starts.'
        : request.turnInFlight()
          ? 'This turn is running in the foreground; no background workers.'
          : 'No background work in this chat.';
  const selectedWorkerId = (rowId: string): string | undefined =>
    rowId.startsWith('delegate:') ? rowId.slice('delegate:'.length) : undefined;
  const selectedInlineId = (rowId: string): string | undefined =>
    rowId.startsWith('inline:') ? rowId.slice('inline:'.length) : undefined;
  return request.host.openForUser(
    {
      id: 'activity',
      title: '/activity',
      origin: request.origin,
      // The operator inspects background work while the conversation continues; a bottom sheet leaves that
      // conversation visible above it instead of covering it with a centred box.
      presentation: 'bottom',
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
        const inlineId = selectedInlineId(row?.id ?? '');
        if (inlineId !== undefined) {
          const run = inlineRuns.find((candidate) => candidate.id === inlineId);
          if (run !== undefined) openInline(request, context, port, run);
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
    { allowTurn: true },
  );
}
