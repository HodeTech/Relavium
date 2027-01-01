import { activityReference } from '../chat/session-title.js';
import { attachmentReview, exactAttachment } from './attachment-review.js';
import type { WorkerAttachmentPreview } from '../delegation/worker-activity.js';
import { workerPermissions } from './worker-permissions.js';
import { ActivityTree, refreshControl, stopControl, workerRole } from './activity-tree.js';
import { inspectWorker } from './worker-inspector.js';
import { workerCountsText } from '../delegation/worker-counts.js';
import type { DelegationSnapshot } from '@relavium/shared';
import type { StatusGlyphRole } from '../render/tui/glyphs.js';
import type { HostedActivityPort, HostedActivitySelection } from '../home/hosted-activity.js';
import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { flowText, flowLine } from '../render/tui/flow-text.js';
import { formatDateTime, formatElapsed, formatWorkerCost } from '../render/notation.js';
import type { PopupContent, PopupListRow } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { copyControlsFor, copyReport } from './popup-copy.js';
import { openReviewHistory } from './review-history-session.js';
import { openIntegration } from './integration-session.js';
import { releaseRow, openRelease } from './release-session.js';
import { comparisonRow, openComparison } from './comparison-session.js';
import { wrapPopupText } from './popup-text.js';
import { POPUP_KEYS, type PopupSpec } from './popup-reducer.js';
import { startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';
import {
  activityTokens,
  inlineNodeProgress,
  inlineWorkflowReportLines,
  inlineWorkflowStatusWord as inlineStatusWord,
} from './activity-text.js';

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

function projectOutcome(attempt: import('../chat/adaptive-project.js').ProjectUsage) {
  return (
    (attempt.outcome ? ' · ' + flowLine(attempt.outcome) : '') +
    (attempt.reason ? ' · ' + flowLine(attempt.reason) : '')
  );
}
function projectEffort(usage: import('../chat/adaptive-project.js').ProjectUsage) {
  const allowed = usage.allowedEffort ? 'Allowed effort ' + usage.allowedEffort + ' · ' : '';
  if (usage.effort === 'unsent') return allowed + 'No request sent';
  if (usage.effort === 'omitted') return allowed + 'Effort omitted · provider default unknown';
  if (usage.effort === 'unknown') return allowed + 'Sent effort unknown';
  return allowed + 'Sent effort ' + usage.effort;
}
function projectLines(project: import('../chat/adaptive-project.js').AdaptiveProject) {
  const { observation, assignments, questions, usage } = project.view;
  return [
    'Project review · ' + observation.status + ' · Revision ' + String(observation.revision),
    String(observation.requests) +
      (observation.requests === 1 ? ' request' : ' requests') +
      ' with planning · Deadline ' +
      project.deadline.slice(0, 19).replace('T', ' ') +
      ' UTC',
    ...(project.checkingResume ? ['Checking project inputs before resuming.'] : []),
    'Task totals exclude the root. Open /cost for the full conversation.',
    ...observation.jobs.flatMap((job) => {
      const a = assignments.find((task) => task.id === job.id);
      const question = questions.find((item) => item.id === job.id);
      return [
        '',
        job.role + ' · ' + job.id + ' · ' + job.state,
        ...(job.reason ? [job.reason] : []),
        ...(question ? ['Question · ' + flowLine(question.detail)] : []),
        ...(a
          ? [
              'Recipient · ' + flowLine(project.recipient(a.id) ?? 'unavailable'),
              flowLine(a.instruction),
              flowLine(a.reason),
              'Depends on · ' + (a.dependsOn.join(', ') || 'brief'),
              'Reads · ' +
                (a.inputs.map((i) => flowLine(i.kind + ' ' + i.path)).join(', ') || 'none'),
              'Requested effort · ' + (a.choice.effort ?? 'default'),
            ]
          : []),
        ...usage
          .filter((attempt) => attempt.id === job.id)
          .map(
            (attempt) =>
              'Attempt ' +
              String(attempt.attempt) +
              ' · ' +
              flowLine(attempt.recipient) +
              ' · ' +
              projectEffort(attempt) +
              projectOutcome(attempt) +
              ' · ' +
              String(attempt.requests) +
              ' requests · ' +
              (attempt.cost === undefined
                ? 'cost unknown'
                : formatWorkerCost({
                    costMicrocents: attempt.cost,
                    costComplete: attempt.costComplete === true,
                  }).full),
          ),
      ];
    }),
    ...(observation.gaps.length ? ['Gaps · ' + observation.gaps.join(', ')] : []),
    ...(observation.optionalOmissions?.length
      ? ['Optional omissions · ' + observation.optionalOmissions.join(', ')]
      : []),
    'Back for workflow controls.',
  ];
}

function inlineDetail(run: InlineWorkflowSnapshot): string {
  if (run.project) return 'Project review · ' + run.project.view.observation.status;
  const done = run.summary.filter((node) => node.status === 'completed').length;
  return [
    inlineStatusWord(run),
    `${String(done)}/${String(run.definition?.nodes.length ?? run.summary.length)} nodes`,
    formatElapsed(run.elapsedMs),
    run.status === 'running' ? 'Usage pending' : activityTokens(run.tokens, run.usageComplete),
    run.status === 'running' ? 'Cost pending' : formatWorkerCost(run).full,
  ].join(' · ');
}

/** The fixed line a restored row carries so a read-only history is never mistaken for live work. */
const INLINE_HISTORY_NOTE =
  'Recorded earlier in this session. Live node detail is not retained; this summary is read-only.';

function sameWorkflow(first: InlineWorkflowSnapshot, current: InlineWorkflowSnapshot) {
  return (
    first.id === current.id &&
    first.startedAt === current.startedAt &&
    (first.workflowId === current.workflowId ||
      (!!first.project &&
        current.status !== 'running' &&
        current.workflowId.startsWith('Project review · ')))
  );
}

function activityReport(lines: readonly string[]): PopupContent {
  return { kind: 'report', page: true, lines: lines.flatMap((line) => wrapPopupText(line)) };
}

const fixedIssues = {
  expired: 'The idle storage limit removed the fixed copy from this chat.',
  linked: 'This follow-up depends on a previous conversation.',
  session: 'A live choice, retry, answer or missing assignment requires fresh review.',
  scope: 'A fixed run cannot preserve narrower access, optional work or a continuation.',
  validation: 'Review the assignments, models and limits before creating a new workflow.',
  stale: 'The earlier model or permission is no longer available.',
};
function openInline(
  request: ReportOpenRequest,
  context: PopupContext,
  port: HostedActivityPort,
  run: InlineWorkflowSnapshot,
): void {
  const historical = port.history?.inline.has(run.id) === true;
  const current = port.inline?.detail(run.id);
  if (!current || !sameWorkflow(run, current)) {
    context.notify('This workflow is no longer available.');
    return;
  }
  const later = () => (historical ? undefined : port.inline?.actions?.(run.id));
  const attachment = port.delegations?.operator?.attachment;
  let preview: { review: WorkerAttachmentPreview; attempt: number } | undefined;
  const currentResult = (review: WorkerAttachmentPreview, attempt: number) =>
    port.delegations?.operator?.attachment === attachment &&
    later()?.results.some(
      (item) =>
        item.id === review.id &&
        item.revision === review.revision &&
        item.job === review.workflow &&
        item.attempt === attempt,
    );
  let opening = false;
  const actions = (group: ReturnType<typeof later>) => {
    if (!group) return [];
    return [
      ...(group.brief
        ? [
            {
              id: 'brief',
              label: 'Run from the brief again',
              detail: 'Read or copy the brief. Edit and submit it as a fresh request.',
            },
          ]
        : []),
      ...(group.fixed
        ? [
            {
              id: 'fixed',
              label: 'Save a fixed workflow',
              detail: 'Prepare a separate review. No existing file will be replaced.',
            },
          ]
        : []),
      ...(attachment?.workflow
        ? group.results.map((report) => ({
            id: 'result/' + report.id,
            label: 'Use result in next message · ' + report.job,
            detail: 'Review the excerpt and destination. Attaching sends nothing.',
          }))
        : []),
      ...group.reviewers.flatMap((item) => [
        ...(item.available
          ? [
              {
                id: 'follow/' + item.id,
                label: 'Continue with ' + item.id,
                detail: flowLine(item.recipient) + ' · Previous context. Review before sending.',
              },
              {
                id: 'independent/' + item.id,
                label: 'New reviewer for ' + item.id,
                detail: 'Same scope. No previous answers.',
              },
            ]
          : []),
        ...(item.release
          ? [
              {
                id: 'release/' + item.id,
                label: 'Release context · ' + item.id,
                detail: item.available
                  ? 'Review what happens before forgetting this conversation.'
                  : 'Cannot continue. You can still remove the retained conversation.',
              },
            ]
          : []),
      ]),
    ];
  };
  const linesOf = (snapshot: InlineWorkflowSnapshot, group: ReturnType<typeof later>) => {
    if (!historical && snapshot.project) return projectLines(snapshot.project);
    const report = [
      ...(!group?.fixed && group?.fixedIssue
        ? [
            'Fixed workflow unavailable',
            fixedIssues[group.fixedIssue],
            'Continue in chat or create a new workflow.',
            '',
          ]
        : []),
      ...inlineWorkflowReportLines(snapshot),
    ];
    if (historical) return [INLINE_HISTORY_NOTE, '', ...report];
    const attempts = port.inline?.projectUsage?.(snapshot.id);
    if (!attempts?.length) return report;
    return [
      ...report,
      '',
      'Assignments',
      ...attempts.flatMap((a) => [
        flowLine(a.id) +
          ' · Attempt ' +
          String(a.attempt) +
          ' · ' +
          flowLine(a.recipient) +
          ' · ' +
          projectEffort(a) +
          projectOutcome(a),
        String(a.requests) +
          ' requests · ' +
          (a.tokens ? activityTokens(a.tokens, a.usageComplete) : 'usage unknown') +
          ' · ' +
          (a.cost === undefined
            ? 'cost unknown'
            : formatWorkerCost({ costMicrocents: a.cost, costComplete: a.costComplete === true })
                .full),
      ]),
    ];
  };
  const resultStep = current.project ? 4 : 2;
  const openingGroup = later();
  let detailLines = linesOf(current, openingGroup);
  let selected: import('../chat/adaptive-project.js').ProjectGuidance | undefined;
  let pending: string | undefined;
  const projectActions = (
    project: NonNullable<InlineWorkflowSnapshot['project']>,
  ): PopupListRow[] => {
    if (project.checkingResume)
      return [
        {
          id: 'checking',
          label: 'Checking project inputs…',
          detail: 'The review stays paused during this check.',
        },
      ];
    return [{ id: 'resume', label: 'Resume waiting tasks' }];
  };
  const menu = (
    snapshot: InlineWorkflowSnapshot,
    group: ReturnType<typeof later>,
  ): PopupContent => ({
    kind: 'list',
    lead: historical ? inlineDetail(snapshot) + ' · recorded earlier' : inlineDetail(snapshot),
    heading: {
      status: inlineRole(snapshot),
      statusWord: inlineStatusWord(snapshot),
      text: flowLine(snapshot.workflowId),
    },
    rows: [
      { id: 'detail', label: 'Read detail', detail: 'Node summary, spend and bounded output.' },
      ...actions(group),
      ...(!historical && snapshot.project
        ? [
            ...(snapshot.project.view.observation.status === 'paused'
              ? projectActions(snapshot.project)
              : [
                  {
                    id: 'pause',
                    label: 'Pause new tasks',
                    detail: 'Sent calls can still finish. The deadline continues.',
                  },
                ]),
            ...snapshot.project.view.observation.jobs.flatMap((job) =>
              ['queued', 'running', 'blocked', 'question'].includes(job.state) &&
              snapshot.project?.guidance(job.id)
                ? [
                    {
                      id: 'guide/' + job.id,
                      label: 'Guide ' + job.id,
                      detail:
                        'Ask for a checkpoint or direct the next step. Review before sending.',
                    },
                  ]
                : [],
            ),
            ...snapshot.project.view.observation.jobs
              .filter((job) => ['queued', 'running', 'blocked', 'question'].includes(job.state))
              .map((job) => ({
                id: 'cancel/' + job.id,
                label: 'Stop ' + job.id,
                detail: snapshot.project?.cancelStopsRun(job.id)
                  ? 'This stops the whole review. Sent requests can still settle.'
                  : 'Cancel this branch. Dependent work may be blocked.',
              })),
          ]
        : []),
      ...(!historical && snapshot.status === 'running'
        ? [{ id: 'stop', label: 'Stop inline workflow', detail: 'Cancel the foreground run.' }]
        : []),
      { id: 'close', label: 'Close' },
    ],
  });
  // Results and idle reviewers can arrive after the popup opens. Keep
  // the step indices stable even if neither exists in the first frame.
  const releaseStep = resultStep + 1;
  let release: (() => boolean) | undefined;
  const spec: PopupSpec = {
    id: `activity-inline-${run.id}`,
    title: 'Activity',
    origin: request.origin,
    initialStep: 1,
    steps: [
      {
        name: 'Inline workflow',
        content: menu(current, openingGroup),
        enter: 'continue',
      },
      {
        name: 'Detail',
        content: activityReport(detailLines),
        back: 0,
        controls: copyControlsFor({ kind: 'report' }),
      },
      ...(current.project && !historical
        ? [
            {
              name: 'Guidance',
              back: 0,
              content: { kind: 'report' as const, lines: [] },
              filter: true as const,
              textEntry: true as const,
              entryLabel: 'Guidance',
              entryDisplay: flowLine,
              deliberateEnter: true as const,
              enter: 'review',
            },
            {
              name: 'Review',
              back: 0,
              content: { kind: 'report' as const, lines: [] },
              holds: 'chord' as const,
              chordOnDemand: true as const,
              chord: { verb: 'send', deny: 'cancel' },
              enter: 'confirm',
            },
          ]
        : []),
      ...(!historical
        ? [
            {
              name: 'Review result',
              back: 0,
              content: { kind: 'report' as const, lines: [] },
              holds: 'chord' as const,
              chordOnDemand: true as const,
              chord: { verb: 'attach', deny: 'cancel' },
              enter: 'confirm',
            },
          ]
        : []),
      ...(!historical
        ? [
            {
              name: 'Release context',
              content: { kind: 'form' as const },
              enter: 'choose',
              back: 0,
            },
          ]
        : []),
    ],
  };
  const read = (child: PopupContext) => {
    const snapshot = port.inline?.detail(run.id);
    if (
      !snapshot ||
      historical !== (port.history?.inline.has(run.id) === true) ||
      !sameWorkflow(run, snapshot)
    ) {
      child.close('This workflow is no longer available.');
      return;
    }
    return snapshot;
  };
  const refreshDetail = (child: PopupContext) => {
    const snapshot = read(child);
    if (!snapshot) return false;
    const group = later();
    detailLines = linesOf(snapshot, group);
    child.setContent(0, menu(snapshot, group));
    child.setContent(1, activityReport(detailLines));
    return true;
  };
  type WorkflowActions = NonNullable<ReturnType<typeof later>>;
  const confirmGuidance = (child: PopupContext) => {
    if (!pending || !child.reportRead()) {
      child.notify('Read all guidance before confirming.');
      return;
    }
    child.discardNotices();
    child.setContent(3, { kind: 'report', lines: ['Send this guidance?'] }, [], false);
    if (!child.armReviewedChord()) child.close('Guidance not sent.');
  };
  const confirmResult = (child: PopupContext) => {
    if (!preview || !child.reportRead()) {
      child.notify('Read the entire excerpt before confirming.');
      return;
    }
    child.discardNotices();
    child.setContent(
      resultStep,
      { kind: 'report', lines: ['Attach this result to the draft?'] },
      [],
      false,
    );
    if (!child.armReviewedChord()) child.close('Nothing attached.');
  };
  const reviewGuidance = (child: PopupContext, entry?: string) => {
    const text = entry?.trim();
    if (!selected || !text || text.length > 2000 || flowLine(text) !== text) {
      child.notify('Use one plain line of up to 2,000 characters.');
      return;
    }
    pending = text;
    child.setContent(
      3,
      activityReport([
        'Task · ' + selected.job,
        'Planner at the next update. A new attempt on this task can also receive the text.',
        'Recipient · ' + flowLine(selected.recipient),
        'This does not start another call or change sent content.',
        '',
        text,
      ]),
      [],
      'confirm',
    );
    child.goToStep(3);
  };
  const chooseTask = (child: PopupContext, row: PopupListRow) => {
    selected = read(child)?.project?.guidance(row.id.slice(6));
    pending = undefined;
    if (!selected) {
      child.close('This task changed. Reopen Activity.');
      return;
    }
    child.setContent(
      2,
      activityReport([
        'Guide ' + selected.job + ' · ' + flowLine(selected.recipient),
        'Ask for a checkpoint or guide the next assignment. No secrets.',
      ]),
    );
    child.goToStep(2);
  };
  const reviewResult = (
    child: PopupContext,
    choices: WorkflowActions,
    row: PopupListRow,
    id: string | undefined,
  ) => {
    const report = choices.results.find((item) => item.id === id);
    const prepare = attachment?.workflow;
    if (!prepare || !report || opening) return;
    opening = true;
    preview = undefined;
    startPopupWork(
      request.port.workOwner,
      async () => {
        const reviewed = await prepare(report.id, report.revision, child.signal);
        opening = false;
        if (
          child.signal.aborted ||
          child.stepIndex() !== 0 ||
          child.selectedRow?.()?.id !== row.id ||
          !read(child)
        )
          return;
        if ('reason' in reviewed) {
          child.notify(flowLine(reviewed.reason));
          return;
        }
        const content =
          exactAttachment(reviewed, {
            id: report.id,
            revision: report.revision,
            workflow: report.job,
          }) &&
          currentResult(reviewed, report.attempt) &&
          attachmentReview(report.job, reviewed);
        if (!content) {
          child.notify('An exact review is unavailable.');
          return;
        }
        preview = { review: reviewed, attempt: report.attempt };
        child.setContent(resultStep, content, [], 'confirm');
        child.goToStep(resultStep);
      },
      () => {
        opening = false;
        child.notify('Result unavailable. Reopen Activity.');
      },
    );
  };
  const reviewRelease = (child: PopupContext, choices: WorkflowActions, id: string | undefined) => {
    const reviewer = choices.reviewers.find((item) => item.id === id);
    if (!reviewer?.release || !read(child))
      return child.close('Reviewer changed. Nothing released.');
    release = reviewer.release;
    child.setContent(releaseStep, {
      kind: 'form',
      guarded: true,
      summary: 'Forget context for ' + flowLine(reviewer.id),
      radio: {
        verb: 'choose',
        label: 'Release idle conversation',
        initial: 'cancel',
        options: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'release', label: 'Release context' },
        ],
      },
      warning:
        'Run ' +
        flowLine(run.id) +
        ' · ' +
        flowLine(reviewer.recipient) +
        '. You cannot undo this or continue this reviewer. Reports follow retention limits. Chat history and costs remain.',
    });
    child.goToStep(releaseStep);
  };
  const followUp = (child: PopupContext, row: PopupListRow, choices: WorkflowActions) => {
    if (row.id === 'brief') {
      detailLines = [
        'Edit and submit this brief as a new chat request. All recipients need current permission.',
        '',
        flowLine(choices.brief),
      ];
      child.setContent(1, activityReport(detailLines));
      child.goToStep(1);
      return;
    }
    if (child.activityIdle?.() === false) {
      child.notify('Finish the current turn first.');
      return;
    }
    const [action, id] = row.id.split('/');
    if (action === 'result') return reviewResult(child, choices, row, id);
    if (action === 'release') return reviewRelease(child, choices, id);
    const mode = action === 'fixed' ? 'save' : action;
    if (mode !== 'save' && mode !== 'follow' && mode !== 'independent') return;
    if (!choices.select(id ?? '', mode)) {
      child.close('Selection changed. Reopen Activity.');
      return;
    }
    const followUpPrompt = () => {
      if (mode === 'save') return 'Type “Save fixed workflow” in chat to review the exact file.';
      if (mode === 'follow')
        return 'Send “Follow up: ” and your instruction next. Review before sending.';
      return 'Send “New reviewer: ” and your instruction next. No earlier answers.';
    };
    child.close(followUpPrompt());
  };
  const stopInline = (child: PopupContext) => {
    const stopped = read(child)?.status === 'running' && port.inline?.stop(run.id) === true;
    child.close(
      stopped
        ? 'Stop requested for the inline workflow.'
        : 'The inline workflow had already settled; nothing was stopped.',
    );
  };
  const projectAction = (child: PopupContext, row?: PopupListRow) => {
    if (row?.id === 'checking') return;
    if (row?.id === 'detail') {
      if (!refreshDetail(child)) return;
      child.goToStep(1);
      return;
    }
    if (
      !historical &&
      row &&
      (row.id === 'pause' || row.id === 'resume' || row.id.startsWith('cancel/'))
    ) {
      const live = read(child)?.project;
      const changed = row.id.startsWith('cancel/')
        ? live?.cancel(row.id.slice(7))
        : live?.pause(row.id === 'pause');
      if (!changed) child.close('The task or workflow changed. Reopen Activity.');
      else refreshDetail(child);
      return;
    }
    if (!historical && row?.id === 'stop') return stopInline(child);
    child.close();
  };
  const result = context.openChild(spec, {
    chord: (child) => {
      if (child.stepIndex() === resultStep && preview && attachment) {
        if (!read(child) || child.activityIdle?.() === false) {
          child.close('Review this result in an idle chat.');
          return;
        }
        if (!currentResult(preview.review, preview.attempt)) {
          child.close('Result changed. Reopen Activity.');
          return;
        }
        const added = attachment.attach(preview.review);
        preview = undefined;
        child.close(
          added.ok
            ? 'Result attached. Add instructions in chat before sending.'
            : flowLine(added.reason),
        );
        if (added.ok) context.close();
        return;
      }
      if (child.stepIndex() !== 3 || !selected || !pending) return;
      const ok = !!read(child)?.project && selected.submit(pending);
      pending = undefined;
      child.close(
        ok
          ? 'Guidance queued. Sent requests are unchanged.'
          : 'Guidance not queued. Check the task and input in Activity.',
      );
    },
    enter: (child, row, entry) => {
      if (current.project && child.stepIndex() === 3) return confirmGuidance(child);
      if (child.stepIndex() === resultStep) return confirmResult(child);
      if (child.stepIndex() === 2) return reviewGuidance(child, entry);
      if (!historical && row?.id.startsWith('guide/')) return chooseTask(child, row);
      if (child.stepIndex() === 1) return child.close();
      const choices = row ? later() : undefined;
      if (row && choices && actions(choices).some((item) => item.id === row.id))
        return followUp(child, row, choices);
      projectAction(child, row);
    },
    apply: (child, values) => {
      if (child.stepIndex() !== releaseStep) return;
      if (values.radio !== 'release') {
        child.goToStep(0);
        return;
      }
      if (!read(child)) return;
      const removed = child.activityIdle?.() !== false && release?.();
      child.close(
        removed
          ? 'Context released. Reports and charges unchanged.'
          : 'Reviewer changed or busy. Nothing released.',
      );
    },
    stepChanged: (_child, from) => {
      if (from === releaseStep) release = undefined;
    },
    control: (child, key) => {
      if (key !== 'c' || child.stepIndex() !== 1 || !read(child)) return;
      copyReport(child, request.port, 'Inline workflow', detailLines);
    },
  });
  if (result.opened) {
    const child = result.context;
    const redraw = () => {
      if (!child.signal.aborted) refreshDetail(child);
    };
    const unsubscribe = port.inline?.subscribe?.(redraw) ?? port.inline?.observe?.(redraw);
    if (unsubscribe) child.signal.addEventListener('abort', unsubscribe, { once: true });
  }
}

function agentRow(worker: DelegationSnapshot): PopupListRow {
  const cost = formatWorkerCost(worker);
  const task = worker.question ?? worker.task;
  return {
    id: `delegate:${worker.id}`,
    label: flowLine(worker.name),
    detail: flowLine(task),
    estimate: worker.costMicrocents > 0 ? (cost.subtotal ?? cost.full) : undefined,
    tag: cost.tag,
    tail: {
      status: workerRole(worker),
      words: worker.question === undefined ? statusWord(worker) : 'waiting',
      after: formatElapsed(worker.elapsedMs),
    },
    enterVerb: 'open',
  };
}

function earlierReference(kind: 'worker' | 'inline_workflow', id: string, startedAt: number) {
  const time = new Date(startedAt);
  return (
    'History #' +
    activityReference(kind, id) +
    (Number.isFinite(time.getTime()) ? ' · ' + formatDateTime(time.toISOString()) : '')
  );
}

function earlierAgentRow(worker: DelegationSnapshot): PopupListRow {
  return {
    ...agentRow(worker),
    previewTitle: 'Recorded agent · ' + flowLine(worker.name),
    effect: earlierReference('worker', worker.id, worker.startedAt),
    effectDetails: [
      [statusWord(worker), formatElapsed(worker.elapsedMs), formatWorkerCost(worker).full].join(
        ' · ',
      ),
      'Task · ' + clipLine(flowLine(worker.task), 52),
    ],
  };
}

function inlineRow(run: InlineWorkflowSnapshot, historical = false): PopupListRow {
  const done = run.summary.filter((node) => node.status === 'completed').length;
  const { full, subtotal, tag } = formatWorkerCost(run);
  return {
    id: `inline:${run.id}`,
    previewTitle: (historical ? 'Recorded workflow · ' : 'Workflow · ') + flowLine(run.workflowId),
    effect: [
      inlineStatusWord(run),
      formatElapsed(run.elapsedMs),
      run.status === 'running' ? 'Cost pending' : full,
    ].join(' · '),
    effectDetails: [
      ...(historical ? [earlierReference('inline_workflow', run.id, run.startedAt)] : []),
      ...(run.historyNote !== undefined
        ? ['History · ' + clipLine(flowLine(run.historyNote), 118)]
        : run.summary.length
          ? [
              String(done) +
                ' completed · ' +
                String(run.summary.filter((node) => node.status === 'failed').length) +
                ' failed',
            ]
          : []),
    ],
    label: flowLine(run.workflowId),
    estimate: run.costMicrocents > 0 && run.status !== 'running' ? (subtotal ?? full) : undefined,
    tag: run.status === 'running' ? undefined : tag,
    detail:
      run.summary.length === 0 && run.status === 'running'
        ? 'waiting for its first node'
        : inlineNodeProgress(run),
    tail: {
      status: inlineRole(run),
      words: inlineStatusWord(run),
      after: formatElapsed(run.elapsedMs),
    },
    enterVerb: 'details',
    ...(!historical && run.status === 'running'
      ? {
          controls: [
            { key: 'r', verb: 'refresh' },
            { key: 's', verb: 'stop' },
          ],
        }
      : {}),
  };
}

type ActivityTab = 0 | 1 | 2;
const JOBS_TAB: ActivityTab = 2;
const AGENTS_TAB: ActivityTab = 0;
const WORKFLOWS_TAB: ActivityTab = 1;

const lastTab = new WeakMap<HostedActivityPort, ActivityTab>();

/** One operator-only view of this chat's work: its delegated agents and its workflows, as two tabs of a sheet. */
export function openHostedActivityPopup(
  request: ReportOpenRequest,
  port: HostedActivityPort,
): PopupOpenResult {
  let state = port.activitySnapshot?.() ?? port.snapshot();
  const tree = new ActivityTree(port);
  const privateWork = request.port.author?.work;
  let operation = privateWork?.active;
  const privateCount = (kind: 'agent' | 'workflow') => (operation?.kind === kind ? 1 : 0);
  const privateRows = (kind: 'agent' | 'workflow'): PopupListRow[] => {
    if (!operation || operation.kind !== kind) return [];
    return [
      {
        id: 'private-' + operation.id,
        label: 'Private ' + kind + (operation.stopping ? ' · stopping' : ' · running'),
        detail: 'Results and decisions in /author',
        enterVerb: 'inspect',
        controls: operation.stopping ? [refreshControl] : [refreshControl, stopControl],
      },
    ];
  };
  let inlineRuns = port.inline?.list() ?? [];
  const countInline = () => inlineRuns.filter((run) => !port.history?.inline.has(run.id)).length;
  const countSaved = () => (state.active || state.last || state.launching ? 1 : 0);
  const workflowCount = () => countInline() + countSaved() + privateCount('workflow');
  let decision = port.decision?.();
  const jobs = () => port.offline?.() ?? [];
  const chooseTab = (): ActivityTab => {
    if (operation) return operation.kind === 'agent' ? AGENTS_TAB : WORKFLOWS_TAB;
    const operator = port.delegations?.operator;
    if (operator?.integration || operator?.release?.current || operator?.comparison?.current)
      return AGENTS_TAB;
    if (jobs().length && !tree.counts.current && !workflowCount()) return JOBS_TAB;
    if (!workflowCount())
      return !tree.counts.current && !tree.earlier.length && inlineRuns.length
        ? WORKFLOWS_TAB
        : AGENTS_TAB;
    if (!tree.counts.current) return WORKFLOWS_TAB;
    const pending = decision === 'pending';
    if (pending !== Boolean(tree.counts.waiting)) return pending ? WORKFLOWS_TAB : AGENTS_TAB;
    return lastTab.get(port) ?? AGENTS_TAB;
  };
  let tab = chooseTab();
  const positions = new Map<ActivityTab, string | undefined>();

  const selectionOf = (): HostedActivitySelection | undefined => {
    const shown = state.active ?? (state.launching ? undefined : state.last);
    return shown?.runId === undefined
      ? undefined
      : {
          runId: shown.runId,
          leg: shown.leg,
          ...(state.generation === undefined ? {} : { generation: state.generation }),
        };
  };
  const running = (): boolean => state.active !== undefined;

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
    sectionStyle: 'divider',
    enabled: false,
  });

  const operator = port.delegations?.operator;
  const comparison = operator?.comparison;
  const release = operator?.release;
  const integration = operator?.integration;
  const wait = operator?.wait;
  // Freeze the assignments shown when the action was rendered. Rows
  // from older sessions or nested owners are never direct dependencies.
  let offer: { id: string; targets: readonly { id: string; revision: number }[] } | undefined;
  let generation = 0;
  const waitRows = (): PopupListRow[] => {
    if (!wait || !operator) return [];
    const watching = wait.current();
    if (watching) {
      offer = undefined;
      const detail = watching.questions
        ? String(watching.questions) + ' waiting for an answer'
        : String(watching.pending) + ' of ' + String(watching.count) + ' pending';
      return [
        {
          id: 'leave-wait-' + String(watching.token),
          label: 'Leave wait',
          detail: detail + ' · workers continue',
          previewTitle: 'Waiting for updates',
          effect: 'Leave this wait without stopping any workers.',
          enterVerb: 'leave',
        },
      ];
    }
    const targets = tree.current.flatMap(({ id }) => {
      const row = operator.worker(id);
      return row &&
        row.depth === 1 &&
        !row.parentId &&
        (row.status === 'starting' || row.status === 'running')
        ? [{ id, revision: row.revision }]
        : [];
    });
    if (!targets.length) {
      offer = undefined;
      return [];
    }
    if (
      !offer ||
      offer.targets.length !== targets.length ||
      targets.some(
        (row, i) => row.id !== offer?.targets[i]?.id || row.revision !== offer.targets[i]?.revision,
      )
    )
      offer = { id: 'start-wait-' + String(++generation), targets };
    return [
      {
        id: offer.id,
        label:
          'Wait for ' +
          String(targets.length) +
          (targets.length === 1 ? ' direct worker' : ' direct workers'),
        detail: 'This page · 30s · chat stays open',
        previewTitle: 'Wait for updates',
        effect: 'Watch the direct workers on this page for up to 30s.',
        effectDetails: ['Leave the wait at any time. Workers continue in the background.'],
        enterVerb: 'wait',
      },
    ];
  };
  const agentRows = (): PopupListRow[] => {
    const rows: PopupListRow[] = privateRows('agent');
    // The pinned overview already identifies the only group. Leave room
    // for all ten top-level agents on a standard 24-row terminal.
    const overviewOnly =
      tree.current.length > 0 &&
      !tree.earlier.length &&
      !tree.previous &&
      !tree.next &&
      !rows.length &&
      !integration &&
      !release?.current &&
      !comparison?.current &&
      !wait?.current();
    if (tree.current.length && !overviewOnly)
      rows.push(sectionRow('agents-current', tree.pageLabel || 'Current'));
    if (tree.previous)
      rows.push({ id: 'previous-workers', label: 'Previous workers', enterVerb: 'previous' });
    const action = waitRows();
    const active = wait?.current();
    if (active) rows.unshift(...action);
    rows.push(...(tree.live ? tree.rows() : tree.current.map(agentRow)));

    if (tree.next) rows.push({ id: 'next-workers', label: 'Next workers', enterVerb: 'next' });
    if (tree.earlier.length)
      rows.push(
        sectionRow(
          'agents-history',
          'Earlier in this session · ' + String(tree.earlier.length) + ' recorded',
        ),
        ...tree.earlierRows(earlierAgentRow),
      );
    if (integration)
      rows.unshift({
        id: 'integration',
        label: 'Integration review',
        detail: 'Inspect the candidate, conflicts, edits and checks',
        enterVerb: 'inspect',
      });
    if (rows.length === 0 && !release?.current && !comparison?.current)
      rows.push(
        emptyRow(
          'empty-agents',
          'No delegated workers in this chat.',
          request.turnInFlight()
            ? 'This turn is running in the foreground; it has not delegated a worker.'
            : 'The model can start one with delegate_task or invoke_agent.',
        ),
      );
    const actions: PopupListRow[] = active ? [] : [...action];
    if (release) {
      const review = [releaseRow(release)];
      // Deadline counts survive dismissal, even beside an unsettled charge.
      if (release.expired) review.push(emptyRow('release-expired', release.expired, ''));
      if (release.current) rows.unshift(...review);
      else actions.push(...review);
      if (release.storage && !release.current)
        actions.push({
          id: 'release-save',
          label: 'Release review with history · fixed scope only',
          previewTitle: 'Release review with history',
          effect: 'For optional tests, choose Release review.',
        });
      if (release.storage)
        actions.push({
          id: 'review-history',
          label: 'Saved reviews',
          detail: 'Inspect or remove local results',
        });
    }
    if (comparison) {
      if (comparison.current) rows.unshift(comparisonRow(comparison));
      else actions.push(comparisonRow(comparison));
    }
    if (port.delegations?.operator?.choices)
      actions.push({
        id: 'worker-permissions',
        label: 'Model permissions',
        detail: 'Inspect or withdraw for this chat',
        previewTitle: 'Model permissions',
        effect: 'Review which models can be used for assignments in this chat.',
      });
    if (actions.length) rows.push(sectionRow('agents-actions', 'Actions'), ...actions);
    rows.push({ id: 'close', label: 'Close', enterVerb: 'close' });
    return rows;
  };

  const savedWorkflowRows = (): PopupListRow[] => {
    const rows: PopupListRow[] = [];
    const selection = selectionOf();
    if (state.launching)
      rows.push(sectionRow('workflows-starting', 'Saved run'), {
        id: 'workflow-launching',
        label: 'Saved workflow · starting',
        detail: 'The launch is being prepared.',
        tail: { status: 'starting', words: 'starting' },
        enabled: false,
      });
    if (selection !== undefined) {
      if (!state.launching) rows.push(sectionRow('workflows-saved', 'Saved run'));
      const disposition = state.last?.terminal.disposition ?? 'settled';
      const liveStatus = state.active?.cancelling === true ? 'cancelling' : 'running';
      const status = running() ? liveStatus : disposition.replaceAll('_', ' ');
      const decisionSuffix = () => {
        if (decision === 'pending') return ' · decision pending';
        if (decision === 'unavailable') return ' · decision status unavailable';
        return '';
      };
      const decisionText = decisionSuffix();
      if (request.turnInFlight()) {
        rows.push({
          id: 'workflow-watch',
          label: `Saved workflow · ${status}${decisionText}`,
          detail: 'Wait for the current turn to finish, then refresh.',
          enterVerb: 'refresh',
        });
        return rows;
      }
      rows.push({
        id: 'workflow-watch',
        label: `Saved workflow · ${status}${decisionText}`,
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
    return rows;
  };

  const workflowRows = (): PopupListRow[] => {
    const rows = [...privateRows('workflow'), ...savedWorkflowRows()];
    const inline = [...inlineRuns].sort((left, right) => right.startedAt - left.startedAt);
    const omitted = port.inline?.omitted?.() ?? 0;
    const inlineCurrent = inline.filter((run) => port.history?.inline.has(run.id) !== true);
    const inlineHistory = inline.filter((run) => port.history?.inline.has(run.id) === true);
    if (inlineCurrent.length > 0)
      rows.push(
        sectionRow(
          'workflows-inline',
          omitted
            ? 'Inline · ' +
                String(inlineCurrent.length) +
                ' recent · ' +
                String(omitted) +
                ' omitted'
            : 'Inline runs',
        ),
        ...inlineCurrent.map((run) => inlineRow(run)),
      );
    if (inlineHistory.length > 0)
      rows.push(
        sectionRow(
          'workflows-history',
          'Earlier in this session · ' + String(inlineHistory.length) + ' recorded',
        ),
        ...inlineHistory.map((run) => inlineRow(run, true)),
      );
    if (rows.length === 0)
      rows.push(
        emptyRow(
          'empty-workflows',
          'No workflows in this chat.',
          request.turnInFlight()
            ? 'This turn is running; an inline workflow will appear here when it starts.'
            : 'Ask the model to create and run an inline workflow.',
        ),
      );
    rows.push({ id: 'close', label: 'Close', enterVerb: 'close' });
    return rows;
  };

  const rowsFor = (which: ActivityTab): PopupListRow[] => {
    if (which === JOBS_TAB)
      return [
        ...jobs().map((job) => ({
          id: 'job-' + String(job.id),
          label: job.title,
          enterVerb: 'details',
        })),
        { id: 'close', label: 'Close', enterVerb: 'close' },
      ];
    if (which === AGENTS_TAB) return agentRows();
    return workflowRows();
  };

  const agentsLead = (): string => {
    if (operation?.kind === 'agent') return 'Private agent · inspect or stop';
    if (release?.current || comparison?.current) return 'Inspect progress, pause or stop';
    if (!tree.counts.current && !tree.earlier.length)
      return request.turnInFlight()
        ? 'This turn is running in the foreground; no delegated workers.'
        : 'No delegated workers.';
    const earlier = tree.earlier.length;
    return [
      workerCountsText(tree.counts, ' · '),
      tree.overview,
      ...(tree.unresolved
        ? [String(tree.unresolved) + (tree.unresolved === 1 ? ' alert' : ' alerts')]
        : []),
      ...(earlier ? [String(earlier) + ' earlier'] : []),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const workflowsLead = (): string => {
    if (operation?.kind === 'workflow') return 'Private workflow · inspect or stop';
    const current = countInline();
    const activity = new Map<string, number>();
    for (const run of inlineRuns) {
      if (port.history?.inline.has(run.id)) continue;
      const status = inlineStatusWord(run);
      activity.set(status, (activity.get(status) ?? 0) + 1);
    }
    const earlier = inlineRuns.length - current;
    const workflowStatus = () => {
      if (state.launching) return 'Starting';
      if (running()) {
        if (state.active?.cancelling) return 'Cancelling';
        return 'Running';
      }
      return state.last?.terminal.disposition.replaceAll('_', ' ');
    };
    const savedStatus = workflowStatus();
    return (
      [
        ...(current
          ? [String(current) + (current === 1 ? ' inline workflow' : ' inline workflows')]
          : []),
        ...Array.from(activity, ([status, count]) => String(count) + ' ' + status),
        ...(savedStatus ? ['Saved run · ' + savedStatus] : []),
        ...(earlier ? [String(earlier) + ' earlier'] : []),
      ].join(' · ') || 'No workflows.'
    );
  };

  const leadFor = (which: ActivityTab): string => {
    if (which === JOBS_TAB) return 'Offline tools in this chat. Newest first.';
    if (which === AGENTS_TAB) return agentsLead();
    return workflowsLead();
  };

  const contentFor = (which: ActivityTab, focusRow?: string): PopupContent => {
    const rows = rowsFor(which);
    const remembered = positions.get(which);
    return {
      kind: 'list',
      tabs: {
        labels: [
          `Agents ${String(tree.counts.current + privateCount('agent'))}`,
          `Workflows ${String(workflowCount())}`,
          ...(jobs().length ? ['Offline ' + String(jobs().length)] : []),
        ],
        selected: which,
        verb: 'tabs',
        inlineKey: POPUP_KEYS.adjust,
        inlineControl: 'n',
      },
      lead: [
        leadFor(which),
        ...(port.history?.note ? [clipLine(flowLine(port.history.note), 100)] : []),
      ].join(' · '),
      focusRow,
      rows,
      ...(remembered === undefined ? {} : { initialRow: remembered }),
    };
  };

  const render = (context: PopupContext, focusRow?: string): void => {
    context.setContent(0, contentFor(tab, focusRow), [refreshControl], 'details');
  };
  const refresh = (context: PopupContext, checkDecision = true): void => {
    if (context.signal.aborted) return;
    if (checkDecision) {
      state = port.activitySnapshot?.() ?? port.snapshot();
      decision = port.decision?.();
    }
    const selected = context.selectedRow?.()?.id;
    const focus = tree.refreshKeeping(
      selected === undefined ? undefined : selectedWorkerId(selected),
    );
    inlineRuns = port.inline?.list() ?? [];
    operation = privateWork?.active;
    render(context, tab === AGENTS_TAB ? focus : undefined);
  };

  const selectedWorkerId = (rowId: string): string | undefined =>
    rowId.startsWith('delegate:') ? rowId.slice('delegate:'.length) : undefined;
  const selectedInlineId = (rowId: string): string | undefined =>
    rowId.startsWith('inline:') ? rowId.slice('inline:'.length) : undefined;

  const inspect = (context: PopupContext, id: string, stop: boolean): void => {
    const current = tree.current.find((row) => row.id === id);
    const worker = current ?? tree.earlier.find((row) => row.id === id);
    if (!worker || (!current && port.delegations?.operator?.worker(id))) {
      refresh(context);
      context.notify('Worker changed. Review the updated list.');
      return;
    }
    if (stop && !current) return;
    inspectWorker(request, context, port, worker, !current, stop, (fold) => {
      const focus = fold ? tree.toggle(id) : tree.children(id);
      render(context, focus);
    });
  };

  const inspectPrivate = (context: PopupContext, id: string) => {
    const selected = operation;
    if (
      !privateWork ||
      !selected ||
      id !== 'private-' + selected.id ||
      privateWork.active?.id !== selected.id
    )
      return refresh(context);
    context.openChild(
      {
        id: 'private-status',
        title: 'Private ' + selected.kind,
        origin: request.origin,
        steps: [
          {
            name: 'Status',
            content: {
              kind: 'list',
              lead: (selected.stopping ? 'Stopping' : 'Running') + ' · ' + selected.id,
              rows: [
                {
                  id: 'back',
                  label: 'Go back without changes',
                  detail: 'Inspect results and charges in /author.',
                  enterVerb: 'back',
                },
                ...(!selected.stopping
                  ? [
                      {
                        id: 'stop',
                        label: 'Stop this private ' + selected.kind,
                        detail: 'Usage is retained. The parent chat continues.',
                        enterVerb: 'stop',
                      },
                    ]
                  : []),
              ],
            },
            enter: 'back',
          },
        ],
      },
      {
        enter: (child, row) => {
          if (row?.id === 'stop') {
            const active = privateWork.active;
            if (!active || active.id !== selected.id || active.stopping)
              return child.close('This operation has changed.');
            privateWork.stop(selected.id);
            child.close('Private work stop requested.');
          } else child.close();
          refresh(context);
        },
      },
    );
  };
  const stopRow = (context: PopupContext, rowId: string): boolean => {
    if (rowId.startsWith('private-')) {
      inspectPrivate(context, rowId);
      return true;
    }
    const workerId = selectedWorkerId(rowId);
    if (workerId !== undefined) {
      inspect(context, workerId, true);
      return true;
    }
    const inlineId = selectedInlineId(rowId);
    if (inlineId !== undefined && !port.history?.inline.has(inlineId)) {
      const run = inlineRuns.find((candidate) => candidate.id === inlineId);
      const active = port.inline?.detail(inlineId);
      const stopped =
        run?.status === 'running' &&
        active?.status === 'running' &&
        active.startedAt === run.startedAt &&
        active.workflowId === run.workflowId &&
        port.inline?.stop(inlineId) === true;
      context.notify(
        stopped
          ? 'Stop requested for the inline workflow.'
          : 'The inline workflow had already settled; nothing was stopped.',
      );
      refresh(context);
      return true;
    }
    return false;
  };

  const showJob = (context: PopupContext, row: PopupListRow) => {
    const job = port.offline?.().find((item) => 'job-' + String(item.id) === row.id);
    if (!job) return context.notify('That job is no longer available.');
    context.openChild(
      {
        id: row.id,
        title: 'Offline tools',
        origin: request.origin,
        steps: [
          {
            name: 'Details',
            content: activityReport([job.title, ...job.details.filter(Boolean)]),
            enter: 'close',
          },
        ],
      },
      { enter: (child) => child.close() },
    );
  };
  const showInline = (context: PopupContext, inlineId: string) => {
    const run = inlineRuns.find((candidate) => candidate.id === inlineId);
    if (run !== undefined) openInline(request, context, port, run);
    else context.notify('The inline workflow is no longer available.');
  };
  const result = request.host.openForUser(
    {
      id: 'activity',
      title: 'Activity',
      origin: request.origin,
      // The operator inspects background work while the conversation continues; a bottom sheet leaves that
      // conversation visible above it instead of covering it with a centred box.
      presentation: 'bottom',
      steps: [
        {
          name: 'Activity',
          legendKeep: ['Enter', 'Space', '↑', '←/→', 'n'],
          content: contentFor(tab),
          controls: [{ key: 'r', verb: 'refresh' }],
          enter: 'details',
        },
      ],
    },
    {
      previousWorkers: (context) => render(context, tree.movePage(-1)),
      switchList: (context, direction, row) => {
        if (row !== undefined) positions.set(tab, row.id);
        const raw = tab + direction;
        if (raw < AGENTS_TAB || raw > (jobs().length ? JOBS_TAB : WORKFLOWS_TAB)) return;
        const activityTab = (): ActivityTab => {
          if (raw === JOBS_TAB) return JOBS_TAB;
          if (raw === AGENTS_TAB) return AGENTS_TAB;
          return WORKFLOWS_TAB;
        };
        const next: ActivityTab = activityTab();
        if (next === tab) return;
        tab = next;
        lastTab.set(port, tab);
        refresh(context);
      },
      control: (context, key, row) => {
        if (key === 'n' && tab === AGENTS_TAB && row) {
          const id = selectedWorkerId(row.id);
          const next = id && tree.nextIssue(id);
          if (next) render(context, next);
          else refresh(context);
          return;
        }
        if (key === ' ' && row) {
          const id = selectedWorkerId(row.id);
          if (id) render(context, tree.toggle(id));
          return;
        }
        if (key === 'r') {
          refresh(context);
          return;
        }
        if (key === 's' && row !== undefined) {
          if (row.id === 'workflow-stop' || row.id === 'workflow-watch') {
            const selection = selectionOf();
            if (request.turnInFlight())
              return context.notify('Wait for the current turn to finish.');
            if (selection === undefined) return;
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
        if (row.id === 'integration' && integration)
          return openIntegration(
            context,
            request.origin,
            integration,
            () => !request.turnInFlight(),
          );
        if (row.id === 'review-history' && release)
          return openReviewHistory(context, request.origin, release);
        if ((row.id === 'release' || row.id === 'release-save') && release)
          return openRelease(
            context,
            request.origin,
            release,
            () => !request.turnInFlight(),
            row.id === 'release-save',
          );
        if (row.id === 'comparison' && comparison)
          return openComparison(context, request.origin, comparison, () => !request.turnInFlight());
        if (row.id.startsWith('start-wait-') || row.id.startsWith('leave-wait-')) {
          const active = wait?.current();
          const changed = active
            ? row.id === 'leave-wait-' + String(active.token) && wait?.leave(active.token)
            : offer?.id === row.id && wait?.start(offer.targets);
          if (!changed) context.notify('The wait changed. Check the current workers.');
          const current = wait?.current();
          render(context, current ? 'leave-wait-' + String(current.token) : 'close');
          return;
        }
        if (row.id.startsWith('private-')) return inspectPrivate(context, row.id);
        if (row.id.startsWith('job-')) return showJob(context, row);
        if (row.id === 'worker-permissions' && port.delegations?.operator?.choices)
          return workerPermissions(request, context, port.delegations.operator.choices);
        if (row.id === 'next-workers' || row.id === 'previous-workers') {
          render(context, tree.movePage(row.id === 'next-workers' ? 1 : -1));
          return;
        }
        const workerId = selectedWorkerId(row.id);
        if (workerId !== undefined) return inspect(context, workerId, false);
        const inlineId = selectedInlineId(row.id);
        if (inlineId !== undefined) return showInline(context, inlineId);
        if (row.id !== 'workflow-watch' && row.id !== 'workflow-stop') return;
        const selection = selectionOf();
        if (row.enterVerb === 'refresh') return refresh(context);
        if (request.turnInFlight()) return context.notify('Wait for the current turn to finish.');
        if (selection === undefined) return;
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
  if (result.opened) {
    const redraw = () => refresh(result.context, false);
    for (const unsubscribe of [
      privateWork?.subscribe(redraw),
      wait?.subscribe(redraw),
      comparison?.subscribe(redraw),
      release?.subscribe(redraw),
      port.delegations?.operator?.subscribe(redraw),
      port.inline?.subscribe?.(redraw) ?? port.inline?.observe?.(redraw),
      port.subscribe?.(() => refresh(result.context)),
    ]) {
      if (unsubscribe) result.context.signal.addEventListener('abort', unsubscribe, { once: true });
    }
  }
  return result;
}
