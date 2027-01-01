import { effortMappings, reasoningFacts, reasoningLabel } from '../chat/effort-notice.js';
import type { DelegationSnapshot } from '@relavium/shared';
import type {
  ActivityWorker,
  LaunchEffort,
  WorkerAssignment,
  WorkerStopPreview,
  WorkerAttachmentPreview,
} from '../delegation/worker-activity.js';
import { displayText } from '../delegation/worker-assignment.js';
import type { HostedActivityPort } from '../home/hosted-activity.js';
import { flowLine } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { workerChatLines, workerReportLines, workerSummaryLines } from './activity-text.js';
import {
  completedDirectWorker,
  attachmentForm,
  attachmentOffer,
  attachmentReview,
} from './attachment-review.js';
import {
  branchProgress,
  callCount,
  recordedParent,
  liveWorkerElapsed,
  refreshControl,
  stopControl,
  workerParent,
  workerStatus,
  workerRole,
} from './activity-tree.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import { copyReport } from './popup-copy.js';
import type { PopupContext } from './popup-host.js';
import { POPUP_TEXT_COLUMNS } from './popup-text.js';
import { formatElapsed, formatTimestamp, formatWorkerCost } from '../render/notation.js';
import { intentLabels } from '../delegation/report-selection.js';
import type { ReportOpenRequest } from './report-port.js';

function block(name: string, text: string): string[] {
  return [
    name,
    ...displayText(text)
      .split('\n')
      .flatMap((line) => wrapRows(flowLine(line), POPUP_TEXT_COLUMNS - 2).map((row) => '  ' + row)),
  ];
}

function omitted(bytes: number | undefined): string[] {
  return bytes === undefined ? [] : [String(bytes) + ' UTF-8 bytes omitted'];
}

export function assignmentLines(assignment: WorkerAssignment): string[] {
  return [
    assignment.sent ? 'Sent to the worker session' : 'Submitted · not sent to the worker session',
    'No inherited chat, instructions, skills or Notes.',
    ...(assignment.truncated ? ['Display incomplete'] : []),
    ...block('Task', assignment.task),
    ...omitted(assignment.omittedTaskBytes),
    ...(assignment.omittedRoleBytes !== undefined
      ? ['Role', ...omitted(assignment.omittedRoleBytes)]
      : block('Role', assignment.role ?? 'None')),
    ...(assignment.omittedContextBytes !== undefined
      ? ['Context', ...omitted(assignment.omittedContextBytes)]
      : block('Context', assignment.context ?? 'None')),
    'Workspace files',
    ...assignment.files.flatMap((file) => block('', file).slice(1)),
    ...(assignment.omittedFiles ? [String(assignment.omittedFiles) + ' references omitted'] : []),
    ...(!assignment.files.length && !assignment.omittedFiles ? ['  None'] : []),
    ...(assignment.omittedFollowUps
      ? [String(assignment.omittedFollowUps) + ' earlier follow-ups omitted']
      : []),
    ...assignment.followUps.flatMap((item) =>
      block(
        'Follow-up ' +
          String(item.order) +
          ' · ' +
          item.status +
          (item.sender ? ' · ' + (item.sender === 'operator' ? 'Operator' : 'Parent agent') : ''),
        item.omitted ? 'Text omitted' : item.text,
      ),
    ),
  ];
}

function facts(
  row: ActivityWorker,
  parent: string,
  known: boolean,
  launch?: LaunchEffort,
): string[] {
  const before = row.turns - row.turnModels.length;
  // Historical receipts contain no endpoint. Only a fixed provider
  // identifies a catalog without a live launch observation.
  const reasoning =
    launch?.reasoningFacts ??
    (row.provider === 'anthropic' || row.provider === 'gemini'
      ? reasoningFacts(row.model, row.provider)
      : { reasoning: 'unknown' as const });
  return [
    ...block('Immediate parent', parent),
    'Level ' + String(row.depth) + ' · revision ' + String(row.revision),
    ...block('Launch model', row.provider + ' / ' + row.model),
    'Catalog · ' + reasoningLabel(reasoning),
    ...effortMappings(row.model, row.provider).map((alias) => 'Adapter mapping · ' + alias),
    'Effort requested · ' + (launch?.requested ?? (launch ? 'omitted' : 'unknown')),
    'At launch · ' +
      (row.effort ?? 'unset') +
      (launch ? ' · ' + launch.source : '') +
      (known ? '' : ' · sent unknown'),
    ...(before > 0 ? [String(before) + ' earlier turns omitted'] : []),
    ...row.turnModels.flatMap((model, i) =>
      block('Turn ' + String(before + i + 1) + ' model', model ?? 'unknown'),
    ),
    'Observed tool calls ' +
      String(row.calls) +
      ' · ' +
      String(row.successes) +
      ' OK · ' +
      String(row.errors) +
      ' errors',
    'Refusal count unknown. A successful call can return a refusal.',
    'Provider effort unverified.',
    'Worker usage only. Root totals already include this work.',
  ];
}

const SUMMARY = 0;
const REPORT = 1;
const CONFIRM = 2;
const REVIEW = 3;
const ATTACH = 4;
const FORGET = 5;
const SCOPE = 6;

/** One child popup. Loading a report never calls a model delegate or grants
 * ownership. In particular, a restored id can never become a live target. */
export function inspectWorker(
  request: ReportOpenRequest,
  context: PopupContext,
  port: HostedActivityPort,
  worker: DelegationSnapshot,
  historical: boolean,
  reviewStop: boolean,
  children: (fold: boolean) => void,
): void {
  const id = worker.id;
  const host = port.delegations;
  const op = historical ? undefined : host?.operator;
  const attachment = op?.attachment;
  const idle = () =>
    !request.turnInFlight() &&
    context.activityIdle?.() === true &&
    port.delegations?.operator === op &&
    op?.attachment === attachment;
  const saved = historical ? port.history?.workerEvidence?.get(id) : undefined;
  // Hold the recorded view still, even if a new live worker reuses its id.
  const recorded = historical ? host?.result(id) : undefined;
  const detail = () => {
    const live = op?.worker(id);
    const evidence = live ?? saved?.activity;
    const workerResult = () => {
      if (historical) return recorded;
      if (op) return op.result(id);
      return host?.result(id);
    };
    const read = workerResult();
    const ok = read?.status === 'ok' && read.worker.id === id ? read : undefined;
    const shown = live
      ? { ...live, elapsedMs: liveWorkerElapsed(live) }
      : (saved?.activity ?? ok?.worker ?? worker);
    const result = ok?.result === undefined ? undefined : displayText(ok.result);
    const workerTranscript = () => {
      if (historical) return undefined;
      if (op) return op.transcript(id);
      return host?.transcript?.(id);
    };
    const transcript = workerTranscript();
    const assignment = op?.inspect(id);
    const parentName = () => {
      if (evidence === undefined) return 'Parent unavailable';
      if (historical && evidence.parentId !== undefined)
        return recordedParent(port, evidence)?.name ?? 'Parent unavailable';
      return workerParent(op, evidence);
    };
    const parent = parentName();
    // Keep the complete reference in Result. Do not spend the summary on an opaque id.
    const parentLabel = live?.parentId
      ? (op?.worker(live.parentId)?.name ?? 'Parent unavailable')
      : parent;
    const owner = clipLine(flowLine(parentLabel), 21);
    const delivery = live ? op?.delivery?.(id, live.revision) : saved?.delivery;
    const status = workerStatus(shown);
    const task = clipLine(flowLine(shown.task), 48);
    const source = shown.source === 'catalog' ? 'Catalog agent' : 'One-off worker';
    const history = op?.history?.(id) ?? [];
    const timing = op?.time?.(id);
    const attempts = op?.attempts?.(id) ?? [];
    const omittedRequests = (attempts[0]?.ordinal ?? 1) - 1;
    const availability = op?.contextStatus?.(id);
    const describeWorker = () => {
      const context =
        availability &&
        (op?.continuationRefusal?.(id) ??
          {
            idle: 'Same agent available',
            partial: 'Earlier conversation trimmed',
            summary: 'Earlier conversation summarized',
            pending: 'Report delivery pending',
            released: 'Earlier context unavailable',
            'no-history': 'Same agent · no earlier conversation',
          }[availability]);
      return [
        ...(historical ? ['Recorded earlier · read-only'] : []),
        ...(shown.question && !historical ? ['Awaiting relay through ' + owner] : []),
        evidence ? 'Level ' + String(evidence.depth) + ' · from ' + owner + ' · ' + source : source,
        'Task · ' + task,
        ...(evidence
          ? [
              clipLine(flowLine(evidence.model), 30) +
                ' · Launch effort ' +
                (evidence.effort ?? 'unset'),
              [
                callCount(evidence),
                formatElapsed(shown.elapsedMs),
                formatWorkerCost(evidence).full,
              ].join(' · '),
            ]
          : []),
        ...(availability && shown.status === 'completed'
          ? ['Earlier findings are historical. Recheck current inputs.']
          : []),
        ...(context ? [context] : []),
      ];
    };
    const rows: PopupListRow[] = [];
    const assignmentStatus = () => {
      if (assignment) {
        if (assignment.sent) return 'Sent to worker session';
        return 'Submitted · not sent';
      }
      return 'Live copy unavailable';
    };
    if (op)
      rows.push({
        id: 'assignment',
        label: 'Assignment',
        detail: assignmentStatus(),
      });
    if (transcript !== undefined)
      rows.push({
        id: 'chat',
        label: 'Chat flow',
        detail:
          String(transcript.length) +
          (transcript.length === 1 ? ' recorded entry' : ' recorded entries'),
      });
    rows.push({
      id: 'read',
      label: historical && result !== undefined ? 'Read recorded result' : 'Result',
      detail: clipLine(flowLine(delivery ?? 'Delivery unknown'), 40),
    });
    if (history.length)
      rows.push({
        id: 'history',
        label: 'Earlier reports',
        detail: String(history.length) + ' retained · Read only',
      });
    if (op)
      rows.push({
        id: 'actions',
        label: 'Actions',
        section: true,
        sectionStyle: 'divider',
        enabled: false,
      });
    if (op?.previewForget?.(id))
      rows.push({ id: 'forget', label: 'Forget context', detail: 'Review scope and consequences' });
    const addReuseRows = () => {
      const offer = attachment && idle() ? attachmentOffer(op, live) : undefined;
      if (offer?.review)
        rows.push({
          id: 'reuse',
          label: 'Use result in next message',
          detail: 'Review revision ' + String(offer.review.revision),
        });
      else if (offer?.reason)
        rows.push({
          id: 'unavailable',
          label: 'Reuse unavailable',
          enabled: false,
          reason: offer.reason,
        });
      if (
        (offer?.review ||
          (attachment && idle() && attachmentOffer(op, live, 'independent')?.review)) &&
        attachment &&
        op?.contextStatus
      ) {
        for (const intent of ['continue', 'independent', 'handoff'] as const) {
          const label = intentLabels[intent];
          const refusalReason = () => {
            if (intent === 'handoff') return op.shareRefusal?.(id);
            if (intent === 'continue')
              return (
                op.continuationRefusal?.(id) ??
                (availability === 'released' || availability === 'no-history'
                  ? 'Earlier conversation unavailable. Start fresh or use a handoff.'
                  : undefined)
              );
            return undefined;
          };
          const reason = refusalReason();
          rows.push({
            id: intent,
            label,
            ...(reason ? { enabled: false, reason } : { detail: 'Review and prepare a draft' }),
          });
        }
      }
      return offer;
    };
    const offer = addReuseRows();
    const addControlRows = () => {
      if (live?.descendants.current && op?.branch)
        rows.push(
          {
            id: 'children',
            label: 'Children',
            detail: branchProgress(live, true),
          },
          { id: 'fold', label: 'Fold or expand branch' },
        );
      const canStop = op?.previewStop(id) !== undefined;
      if (canStop) rows.push({ id: 'stop', label: 'Stop worker', detail: 'Review affected work' });
      const alert = op?.alert?.(id);
      if (alert)
        rows.push({
          id: 'acknowledge',
          label: 'Mark alert seen',
          detail: alert.reason,
          deliberateEnter: true,
        });
      if (op) rows.push({ id: 'refresh', label: 'Refresh' });
      rows.push({ id: 'close', label: 'Back to Activity' });
      return { canStop, alert };
    };
    const { canStop, alert } = addControlRows();
    const summary: PopupContent = {
      kind: 'list',
      heading: {
        status: workerRole(shown),
        statusWord: status,
        text: clipLine(flowLine(shown.name), 46) + ' · ' + status,
      },
      leadDetails: describeWorker(),
      rows: [
        {
          id: 'inspection',
          label: 'Inspect',
          section: true,
          sectionStyle: 'divider',
          enabled: false,
        },
        ...rows,
      ],
    };
    const readResult = () => {
      const resultHeading = () => {
        if (result === undefined) return ['Result unavailable'];
        if (result === '') return ['Empty result'];
        if (shown.status === 'stopped') return ['Previous result · worker stopped'];
        if (shown.status === 'completed') return ['Final result'];
        return ['Partial result'];
      };
      return [
        ...(historical
          ? [
              'Recorded earlier in this session · read-only',
              'Earlier context unavailable. Start fresh with a new task.',
            ]
          : []),
        ...(op?.recipient?.(id) ? block('Worker destination', op.recipient(id) ?? '') : []),
        ...block('Delivery', delivery ?? 'Delivery unknown'),
        ...(timing
          ? [
              'Active ' +
                formatElapsed(timing.activeMs) +
                ' · Waiting ' +
                formatElapsed(timing.waitingMs) +
                ' · Since launch ' +
                formatElapsed(timing.elapsedMs),
            ]
          : []),
        ...(omittedRequests > 0
          ? [
              String(omittedRequests) +
                (omittedRequests === 1 ? ' earlier request omitted' : ' earlier requests omitted'),
            ]
          : []),
        ...attempts.flatMap(
          ({
            purpose,
            effort,
            ordinal,
            model,
            provider,
            revision,
            maxTokens,
            stopReason,
            controls,
          }) => [
            ...(model && provider
              ? block(
                  'Assignment ' + String(revision ?? 'unknown') + ' · Request ' + String(ordinal),
                  displayText(provider + ' / ' + model),
                )
              : []),
            ...wrapRows(
              'Request ' + String(ordinal) + ' · ' + purpose + ' · Client effort ' + effort,
              POPUP_TEXT_COLUMNS,
            ),
            maxTokens
              ? '  Client output limit · ' + maxTokens + ' tokens'
              : '  Client output limit not recorded',
            '  Terminal · ' + (stopReason ?? 'unconfirmed'),
            ...(controls
              ? [
                  '  Adapter effort · ' + controls.effort,
                  '  Adapter output limit · ' +
                    (controls.outputTokens === 'omitted'
                      ? 'omitted'
                      : controls.outputTokens + ' tokens'),
                ]
              : ['  Adapter settings unavailable']),
            '  Provider setting unverified',
          ],
        ),
        ...(offer?.reason ? block('Reuse unavailable', offer.reason) : []),
        ...(evidence
          ? facts(evidence, parent, attempts.length > 0, op?.launchEffort?.(id))
          : ['Parent unavailable', 'Model and effort unavailable.']),
        ...resultHeading(),
        ...(ok?.truncated ? ['Result truncated at capture'] : []),
        ...workerReportLines(shown, result, status),
      ];
    };
    const report = (section: string): readonly string[] => {
      if (section === 'history')
        return history.length
          ? history.flatMap((item) => [
              'Earlier report ' + String(item.revision) + ' · Historical',
              ...block('Completed', formatTimestamp(item.endedAt)),
              ...block('Assignment', item.task),
              ...block('Delivery', item.delivery),
              ...block(item.truncated ? 'Excerpt' : 'Report', item.result),
              '',
            ])
          : ['Earlier reports are no longer available.'];
      if (section === 'assignment')
        return assignment
          ? [...block('Worker', shown.name), ...assignmentLines(assignment)]
          : ['Assignment unavailable. The live copy was not retained.'];
      if (section === 'chat' && transcript === undefined) return ['Live chat flow unavailable.'];
      if (section === 'chat' && transcript !== undefined)
        return [
          ...workerSummaryLines(shown, status),
          '',
          ...(transcript.length === 0
            ? ['No messages recorded yet.']
            : workerChatLines(transcript)),
        ];
      return readResult();
    };
    return { summary, report, canStop, transcript, offer, alert };
  };
  let view = detail();
  let section = !op && view.transcript !== undefined ? 'chat' : 'read';
  let lines: readonly string[] = !op ? view.report(section) : [];
  let preview: WorkerStopPreview | undefined;
  let forgetting: import('../delegation/worker-activity.js').ForgetPreview | undefined;
  function reviewForget(child: PopupContext) {
    forgetting = op?.previewForget?.(id);
    if (!forgetting) return unavailable(child);
    const identities = forgetting.scope.map(
      (row) => flowLine(row.id) + ' · revision ' + String(row.revision),
    );
    const list = identities.join(', ');
    const paged = list.length > 120;
    if (paged)
      child.setContent(SCOPE, {
        kind: 'report',
        page: true,
        lines: [
          'Forget context for these agents',
          ...identities.flatMap((text) => block('Agent', text)),
        ],
      });
    child.setContent(FORGET, {
      kind: 'form',
      guarded: true,
      summary: 'Forget ' + clipLine(flowLine(worker.name), 24),
      radio: {
        verb: 'choose',
        label: 'Release idle conversations',
        initial: 'cancel',
        options: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'forget', label: 'Forget context' },
        ],
      },
      warning:
        'Cannot continue these agents. Reports follow retention limits. Chat history and costs remain. ' +
        (paged ? String(identities.length) + ' agents in the reviewed list.' : list),
    });
    child.goToStep(paged ? SCOPE : FORGET);
  }
  let unpin: (() => void) | undefined;
  function releaseReview() {
    const release = unpin;
    unpin = undefined;
    reviewed = undefined;
    release?.();
  }
  let reviewed: WorkerAttachmentPreview | undefined;
  function current(review: WorkerAttachmentPreview): boolean {
    const row = op?.worker(id);
    return idle() && completedDirectWorker(row) && row.revision === review.revision;
  }
  function unavailable(child: PopupContext, reason = 'Work or chat changed. Review again.'): void {
    releaseReview();
    child.goToStep(SUMMARY);
    refresh(child);
    child.notify(flowLine(displayText(reason)));
  }
  function reviewResult(
    child: PopupContext,
    intent?: import('../delegation/worker-activity.js').WorkerIntent,
  ): void {
    const offer = intent ? attachmentOffer(op, op?.worker(id), intent) : view.offer;
    if (offer?.reason) return unavailable(child, offer.reason);
    if (!offer?.review || !current(offer.review)) return unavailable(child);
    const content = attachmentReview(offer.name, offer.review);
    if (!content) return unavailable(child, 'An exact review is unavailable.');
    if (op?.holdReview) {
      unpin = op.holdReview(id, offer.review.revision);
      if (!unpin)
        return unavailable(child, 'Review capacity reached. Finish a pending review first.');
    }
    reviewed = offer.review;
    child.setContent(REVIEW, content);
    child.goToStep(REVIEW);
  }
  function chooseAttachment(child: PopupContext): void {
    if (!reviewed || !current(reviewed)) return unavailable(child);
    if (!child.reportRead()) return child.notify('Read the entire review before choosing.');
    child.discardNotices();
    child.setContent(ATTACH, attachmentForm(reviewed));
    child.goToStep(ATTACH);
  }
  function attach(child: PopupContext): void {
    const review = reviewed;
    reviewed = undefined;
    if (!attachment || !review || !current(review)) return unavailable(child);
    const result = attachment.attach(review);
    if (!result.ok) return unavailable(child, result.reason);
    context.close(
      review.intent
        ? 'Target selected. Write a new instruction. Nothing sent.'
        : 'Result attached to draft. Nothing sent.',
    );
  }
  const controls = () => (view.canStop ? [refreshControl, stopControl] : [refreshControl]);
  function show(child: PopupContext): void {
    lines = view.report(section);
    child.setContent(REPORT, { kind: 'report', lines, page: true });
    child.goToStep(REPORT);
  }
  function refresh(child: PopupContext): void {
    view = detail();
    child.setContent(SUMMARY, view.summary, controls());
    if (child.stepIndex() === REPORT) show(child);
  }
  function acknowledgeAlert(child: PopupContext) {
    if (view.alert && op?.acknowledge?.(view.alert))
      child.notify('Alert seen. Result and delivery unchanged.');
    else child.notify('This alert changed. Review it again.');
    return refresh(child);
  }
  function confirm(child: PopupContext, changed = false): void {
    preview = op?.previewStop(id);
    if (!preview) {
      child.close('Already finished.');
      return;
    }
    const count = preview.activeDescendants;
    const warning =
      String(count) +
      ' active descendant' +
      (count === 1 ? '' : 's') +
      ' affected. Other branches keep running.';
    child.goToStep(SUMMARY);
    child.setContent(CONFIRM, {
      kind: 'form',
      guarded: true,
      summary: 'Stop ' + clipLine(flowLine(worker.name), 24) + ' · ' + clipLine(flowLine(id), 25),
      radio: {
        verb: 'choose',
        label: 'Revision ' + String(preview.revision),
        initial: 'cancel',
        options: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'stop', label: 'Stop worker' },
        ],
      },
      warning:
        (changed ? 'Work changed. Review again. ' : '') + warning + ' Worker ID · ' + flowLine(id),
    });
    child.goToStep(CONFIRM);
  }
  const opened = context.openChild(
    {
      id: 'activity-worker-' + id,
      title: 'Activity',
      origin: request.origin,
      presentation: 'bottom',
      rail: 'path',
      initialStep: !op && view.transcript !== undefined ? REPORT : SUMMARY,
      steps: [
        { name: 'Worker', content: view.summary, controls: controls(), enter: 'open' },
        {
          name: 'Inspect',
          content: { kind: 'report', lines, page: true },
          back: SUMMARY,
          controls: [{ key: 'c', verb: 'copy', firstPressOnly: true }, refreshControl],
        },
        { name: 'Stop', content: { kind: 'form' }, enter: 'choose', back: SUMMARY },
        {
          name: 'Review',
          content: { kind: 'report', lines: [], page: true },
          enter: 'continue',
          back: SUMMARY,
        },
        { name: 'Attach', content: { kind: 'form' }, enter: 'choose', back: REVIEW },
        { name: 'Forget', content: { kind: 'form' }, enter: 'choose', back: SUMMARY },
        {
          name: 'Scope',
          content: { kind: 'report', lines: [], page: true },
          enter: 'continue',
          back: SUMMARY,
        },
      ],
    },
    {
      enter: (child, row) => {
        if (child.stepIndex() === SCOPE) {
          if (!forgetting) return unavailable(child);
          if (!child.reportRead()) return child.notify('Read the complete list before confirming.');
          child.goToStep(FORGET);
          return;
        }
        if (child.stepIndex() === REVIEW) return chooseAttachment(child);
        if (row?.id === 'continue' || row?.id === 'handoff' || row?.id === 'independent')
          return reviewResult(child, row.id);
        if (row?.id === 'forget') return reviewForget(child);
        if (row?.id === 'reuse') return reviewResult(child);
        if (row?.id === 'stop') return confirm(child);
        if (row?.id === 'acknowledge') return acknowledgeAlert(child);
        if (row?.id === 'refresh') return refresh(child);
        if (row?.id === 'children' || row?.id === 'fold') {
          child.close();
          children(row.id === 'fold');
          return;
        }
        if (!row || row.id === 'close') return child.close();
        section = row.id;
        view = detail();
        show(child);
      },
      control: (child, key) => {
        if (key === 's') confirm(child);
        else if (key === 'r') refresh(child);
        else if (key === 'c' && child.stepIndex() === REPORT)
          copyReport(child, request.port, 'Worker ' + section, lines);
      },
      apply: (child, values) => {
        if (child.stepIndex() === FORGET) {
          if (values.radio !== 'forget') return child.goToStep(SUMMARY);
          if (!forgetting || !op?.confirmForget?.(forgetting)) return unavailable(child);
          child.goToStep(SUMMARY);
          child.notify('Context forgotten. Reports and charges unchanged.');
          return;
        }
        if (child.stepIndex() === ATTACH) {
          if (values.radio === 'attach') return attach(child);
          child.goToStep(REVIEW);
          return;
        }
        if (values.radio !== 'stop') return child.goToStep(SUMMARY);
        if (!preview || !op) return unavailable(child);
        const result = op.confirmStop(preview);
        preview = undefined;
        if (result === 'changed') return confirm(child, true);
        child.close(result === 'requested' ? 'Stop requested.' : 'Already finished.');
      },
      closed: () => releaseReview(),
      stepChanged: (child, from, to) => {
        if ((from === REVIEW || from === ATTACH) && to !== ATTACH && to !== REVIEW) releaseReview();
        if (from === CONFIRM) preview = undefined;
        if (from === FORGET) forgetting = undefined;
        if (to === SUMMARY) refresh(child);
      },
    },
  );
  if (!opened.opened) return;
  if (reviewStop) confirm(opened.context);
  if (opened.context.signal.aborted) return;
  const unsubscribe = op?.subscribe(() => {
    if (opened.context.stepIndex() === SUMMARY) refresh(opened.context);
  });
  if (unsubscribe) opened.context.signal.addEventListener('abort', unsubscribe, { once: true });
}
