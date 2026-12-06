import type { DelegationSnapshot } from '@relavium/shared';
import type { StatusGlyphRole } from '../render/tui/glyphs.js';
import type { HostedActivityPort, HostedActivitySelection } from '../home/hosted-activity.js';
import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';
import { flowText } from '../render/tui/flow-text.js';
import { formatElapsed, formatUsd } from '../render/notation.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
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

function hostedRole(
  disposition: import('../home/hosted-run-terminal.js').HostedRunDisposition,
): StatusGlyphRole {
  switch (disposition) {
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'paused':
      return 'paused';
    case 'uncertain':
      return 'warning';
    case 'taken_over':
      return 'ended';
    case 'completed':
    case 'settled':
      return 'completed';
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
  const definition =
    run.definition === undefined
      ? []
      : [
          '',
          'Definition:',
          'Agents:',
          ...(run.definition.agents.length === 0
            ? ['  none']
            : run.definition.agents.map(
                (agent) =>
                  `  ${agent.id} · ${agent.provider}/${agent.model}${agent.tools.length === 0 ? ' · no tools' : ` · ${agent.tools.join(', ')}`}`,
              )),
          'Nodes:',
          ...(run.definition.nodes.length === 0
            ? ['  none']
            : run.definition.nodes.map(
                (node) =>
                  `  ${node.id} · ${node.type}${node.agentRef === undefined ? '' : ` · ${node.agentRef}`}`,
              )),
          `Edges: ${String(run.definition.edgeCount)}`,
        ];
  const lines = [
    `Workflow: ${run.workflowId}`,
    `Id: ${run.id}`,
    `Status: ${inlineStatusWord(run)}`,
    `Elapsed: ${formatElapsed(run.elapsedMs)}`,
    `Spend: ${formatUsd(run.costMicrocents)} · ${String(run.tokens.input)} input tokens · ${String(run.tokens.output)} output tokens`,
    ...(run.reason === undefined ? [] : ['Reason:', run.reason]),
    ...definition,
    '',
    'Node status:',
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
  // The detail step can be refreshed after the popup opened; keep the lines its copy control uses in step with
  // the report it draws, so `[c]` copies the completed output and spend, not the first snapshot.
  let detailLines = lines;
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
        detailLines = inlineReport(current);
        child.setContent(1, { kind: 'report', lines: detailLines, page: true });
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
      copyReport(child, request.port, 'Inline workflow', detailLines);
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

type ActivityTab = 0 | 1;
const AGENTS_TAB: ActivityTab = 0;
const WORKFLOWS_TAB: ActivityTab = 1;

/** One operator-only view of this chat's work: its delegated agents and its workflows, as two tabs of a sheet. */
export function openHostedActivityPopup(
  request: ReportOpenRequest,
  port: HostedActivityPort,
): PopupOpenResult {
  let state = port.snapshot();
  let workers = port.delegations?.list() ?? [];
  let inlineRuns = port.inline?.list() ?? [];
  // Open on the tab that has work; an empty chat opens on Agents, where the empty state explains how to start.
  let tab: ActivityTab = workers.length > 0 ? AGENTS_TAB : WORKFLOWS_TAB;
  if (
    workers.length === 0 &&
    inlineRuns.length === 0 &&
    state.active === undefined &&
    state.last === undefined &&
    !state.launching
  )
    tab = AGENTS_TAB;
  const positions = new Map<ActivityTab, string | undefined>();

  const selectionOf = (): HostedActivitySelection | undefined => {
    const shown = state.active ?? (state.launching ? undefined : state.last);
    return shown?.runId === undefined ? undefined : { runId: shown.runId, leg: shown.leg };
  };
  const running = (): boolean => state.active !== undefined;
  const workflowCount = (): number =>
    inlineRuns.length + (selectionOf() === undefined && !state.launching ? 0 : 1);

  const selectable = (rows: readonly PopupListRow[]): boolean =>
    rows.some((row) => row.section !== true && row.enabled !== false);

  const emptyRow = (id: string, label: string, detail: string): PopupListRow => ({
    id,
    label,
    detail,
    section: true,
    enabled: false,
  });

  const sectionRow = (id: string, label: string): PopupListRow => ({
    id,
    label,
    section: true,
    enabled: false,
  });

  const agentRows = (): PopupListRow[] => {
    const ordered = [...workers].sort((left, right) => {
      const live = (worker: DelegationSnapshot): number =>
        worker.status === 'running' || worker.status === 'starting' ? 0 : 1;
      return live(left) - live(right) || right.startedAt - left.startedAt;
    });
    const live = ordered.filter(
      (worker) => worker.status === 'running' || worker.status === 'starting',
    );
    const settled = ordered.filter(
      (worker) => worker.status !== 'running' && worker.status !== 'starting',
    );
    const row = (worker: DelegationSnapshot): PopupListRow => ({
      id: `delegate:${worker.id}`,
      label: worker.name,
      detail: worker.question ?? worker.task,
      tail: {
        status: statusRole(worker),
        words: worker.question === undefined ? statusWord(worker) : 'waiting',
        after:
          worker.costMicrocents > 0
            ? `${formatElapsed(worker.elapsedMs)} · ${formatUsd(worker.costMicrocents)}`
            : formatElapsed(worker.elapsedMs),
      },
      enterVerb: 'open',
      ...(worker.status === 'running' || worker.status === 'starting'
        ? {
            controls: [
              { key: 'r', verb: 'refresh' },
              { key: 's', verb: 'stop' },
            ],
          }
        : {}),
    });
    const rows: PopupListRow[] = [];
    if (live.length > 0) {
      rows.push(sectionRow('agents-live', 'Live'));
      rows.push(...live.map(row));
    }
    if (settled.length > 0) {
      rows.push(sectionRow('agents-settled', 'Settled'));
      rows.push(...settled.map(row));
    }
    if (rows.length === 0)
      rows.push(
        emptyRow(
          'empty-agents',
          'No delegated workers in this chat.',
          request.turnInFlight()
            ? 'This turn is running in the foreground; it has not delegated a worker.'
            : 'The model can start one with delegate_task or invoke_agent.',
        ),
      );
    rows.push({ id: 'close', label: 'Close', enterVerb: 'close' });
    return rows;
  };

  const workflowRows = (): PopupListRow[] => {
    const rows: PopupListRow[] = [];
    const selection = selectionOf();
    if (state.launching) {
      rows.push(sectionRow('workflows-starting', 'Saved run'));
      rows.push({
        id: 'workflow-launching',
        label: 'Saved workflow · starting',
        detail: 'The launch is being prepared; reopen when it names the run.',
        tail: { status: 'starting', words: 'starting' },
        enabled: false,
      });
    }
    if (selection !== undefined) {
      if (!state.launching) rows.push(sectionRow('workflows-saved', 'Saved run'));
      const disposition = state.last?.terminal.disposition ?? 'settled';
      const status = running()
        ? state.active?.cancelling === true
          ? 'cancelling'
          : 'running'
        : disposition.replaceAll('_', ' ');
      rows.push({
        id: 'workflow-watch',
        label: `Saved workflow · ${status}`,
        detail: `workflow ${flowText(selection.runId)} · ${running() ? 'closing this view leaves it running' : 'read its recorded outcome'}`,
        tail: { status: running() ? 'running' : hostedRole(disposition), words: status },
        enterVerb: running() ? 'watch' : 'read',
        ...(running() && state.active?.cancelling !== true
          ? {
              controls: [
                { key: 'r', verb: 'refresh' },
                { key: 's', verb: 'stop' },
              ],
            }
          : {}),
      });
      if (running() && state.active?.cancelling !== true)
        rows.push({
          id: 'workflow-stop',
          label: 'Stop saved workflow',
          detail: 'Review the confirmation before cancelling.',
          tail: { status: 'cancelled', words: 'stop' },
          enterVerb: 'review',
        });
    }
    const inline = [...inlineRuns].sort((left, right) => right.startedAt - left.startedAt);
    if (inline.length > 0) {
      rows.push(sectionRow('workflows-inline', 'Inline runs'));
      for (const run of inline) {
        const done = run.summary.filter((node) => node.status === 'completed').length;
        rows.push({
          id: `inline:${run.id}`,
          label: run.workflowId,
          detail:
            run.summary.length === 0
              ? 'waiting for its first node'
              : `${String(done)}/${String(run.summary.length)} nodes${
                  run.costMicrocents > 0 ? ` · ${formatUsd(run.costMicrocents)}` : ''
                }`,
          tail: {
            status: inlineRole(run),
            words: inlineStatusWord(run),
            after: formatElapsed(run.elapsedMs),
          },
          enterVerb: 'details',
          ...(run.status === 'running'
            ? {
                controls: [
                  { key: 'r', verb: 'refresh' },
                  { key: 's', verb: 'stop' },
                ],
              }
            : {}),
        });
      }
    }
    if (rows.length === 0)
      rows.push(
        emptyRow(
          'empty-workflows',
          'No workflows in this chat.',
          request.turnInFlight()
            ? 'This turn is running; an inline workflow will appear here when it starts.'
            : 'Ask the model to create and run one, or open /workflows to launch a saved workflow.',
        ),
      );
    rows.push({ id: 'close', label: 'Close', enterVerb: 'close' });
    return rows;
  };

  const rowsFor = (which: ActivityTab): PopupListRow[] =>
    which === AGENTS_TAB ? agentRows() : workflowRows();

  const leadFor = (which: ActivityTab): string => {
    if (which === AGENTS_TAB) {
      if (workers.length === 0)
        return request.turnInFlight()
          ? 'This turn is running in the foreground; no delegated workers.'
          : 'No delegated workers.';
      const live = workers.filter(
        (worker) => worker.status === 'running' || worker.status === 'starting',
      ).length;
      const waiting = workers.filter((worker) => worker.question !== undefined).length;
      return `${String(live)} live · ${String(waiting)} waiting · ${String(workers.length - live)} settled`;
    }
    if (workflowCount() === 0) return 'No workflows.';
    const saved = workflowCount() - inlineRuns.length;
    const savedStatus =
      selectionOf() !== undefined
        ? running()
          ? state.active?.cancelling === true
            ? 'Cancelling'
            : 'Running'
          : (state.last?.terminal.disposition ?? 'Not started')
        : state.launching
          ? 'Starting'
          : undefined;
    const inlineWord = inlineRuns.length === 1 ? 'inline workflow' : 'inline workflows';
    const savedWord = saved === 1 ? 'saved workflow' : 'saved workflows';
    return `${String(inlineRuns.length)} ${inlineWord} · ${String(saved)} ${savedWord}${savedStatus === undefined ? '' : ` · ${savedStatus}`}`;
  };

  const contentFor = (which: ActivityTab): PopupContent => {
    const rows = rowsFor(which);
    const remembered = positions.get(which);
    return {
      kind: 'list',
      tabs: {
        labels: [`Agents ${String(workers.length)}`, `Workflows ${String(workflowCount())}`],
        selected: which,
        verb: 'tabs',
      },
      lead: leadFor(which),
      rows,
      ...(remembered === undefined ? {} : { initialRow: remembered }),
    };
  };

  const refresh = (context: PopupContext): void => {
    state = port.snapshot();
    workers = port.delegations?.list() ?? [];
    inlineRuns = port.inline?.list() ?? [];
    context.setContent(
      0,
      contentFor(tab),
      [{ key: 'r', verb: 'refresh' }],
      selectable(rowsFor(tab)) ? 'details' : false,
    );
  };

  const selectedWorkerId = (rowId: string): string | undefined =>
    rowId.startsWith('delegate:') ? rowId.slice('delegate:'.length) : undefined;
  const selectedInlineId = (rowId: string): string | undefined =>
    rowId.startsWith('inline:') ? rowId.slice('inline:'.length) : undefined;

  const stopRow = (context: PopupContext, rowId: string): boolean => {
    const workerId = selectedWorkerId(rowId);
    if (workerId !== undefined) {
      const worker = workers.find((candidate) => candidate.id === workerId);
      if (worker === undefined) return false;
      const stopped = port.delegations?.stop(workerId) === true;
      context.notify(
        stopped
          ? `Stop requested for ${worker.name} · its recorded result is retained.`
          : `${worker.name} had already settled; nothing was stopped.`,
      );
      refresh(context);
      return true;
    }
    const inlineId = selectedInlineId(rowId);
    if (inlineId !== undefined) {
      const run = inlineRuns.find((candidate) => candidate.id === inlineId);
      const stopped = port.inline?.stop(inlineId) === true;
      context.notify(
        stopped
          ? `Stop requested for ${run?.workflowId ?? 'the inline workflow'} · its recorded result is retained.`
          : 'The inline workflow had already settled; nothing was stopped.',
      );
      refresh(context);
      return true;
    }
    return false;
  };

  const result = request.host.openForUser(
    {
      id: 'activity',
      title: '/activity',
      origin: request.origin,
      // The operator inspects background work while the conversation continues; a bottom sheet leaves that
      // conversation visible above it instead of covering it with a centred box.
      presentation: 'bottom',
      steps: [
        {
          name: 'Work',
          content: contentFor(tab),
          controls: [{ key: 'r', verb: 'refresh' }],
          enter: selectable(rowsFor(tab)) ? 'details' : undefined,
        },
      ],
    },
    {
      switchList: (context, direction, row) => {
        if (row !== undefined) positions.set(tab, row.id);
        const raw = tab + direction;
        if (raw < AGENTS_TAB || raw > WORKFLOWS_TAB) return;
        const next: ActivityTab = raw === AGENTS_TAB ? AGENTS_TAB : WORKFLOWS_TAB;
        if (next === tab) return;
        tab = next;
        refresh(context);
      },
      control: (context, key, row) => {
        if (key === 'r') {
          refresh(context);
          return;
        }
        if (key === 's' && row !== undefined) {
          if (row.id === 'workflow-stop' || row.id === 'workflow-watch') {
            const selection = selectionOf();
            if (selection === undefined || request.turnInFlight()) return;
            context.close();
            startPopupWork(
              request.port.workOwner,
              () => port.stop(selection),
              (cause) => request.port.workOwner?.failure(cause),
            );
            return;
          }
          stopRow(context, row.id);
        }
      },
      enter: (context, row) => {
        if (row === undefined || row.id === 'close') return context.close();
        const workerId = selectedWorkerId(row.id);
        if (workerId !== undefined) {
          const worker = workers.find((candidate) => candidate.id === workerId);
          if (worker !== undefined) openWorker(request, context, port, worker);
          else context.notify('The worker is no longer available.');
          return;
        }
        const inlineId = selectedInlineId(row.id);
        if (inlineId !== undefined) {
          const run = inlineRuns.find((candidate) => candidate.id === inlineId);
          if (run !== undefined) openInline(request, context, port, run);
          else context.notify('The inline workflow is no longer available.');
          return;
        }
        if (row.id !== 'workflow-watch' && row.id !== 'workflow-stop') return;
        const selection = selectionOf();
        if (selection === undefined || request.turnInFlight()) return;
        context.close();
        startPopupWork(
          request.port.workOwner,
          () => (row.id === 'workflow-watch' ? port.watch(selection) : port.stop(selection)),
          (cause) => request.port.workOwner?.failure(cause),
        );
      },
    },
    { allowTurn: true },
  );
  return result;
}
