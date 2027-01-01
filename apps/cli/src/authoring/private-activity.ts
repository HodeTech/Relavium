import { reviewAgentAnswer, reviewWorkflowAnswer } from './private-attachment.js';
import { privateDelivery, PRIVATE_WORKFLOW_SCOPE } from './private-delivery.js';
import { createRunHistoryReader, loadRunSnapshot, type PrivateRunReceipt } from '@relavium/db';
import { isUsageCoverageComplete, type GateDecision } from '@relavium/shared';
import { budgetApprovalDecision, budgetPromptDetails, budgetPromptLabel } from '../gate/budget.js';
import { approvalDecision, inputDecision, rejectionDecision } from '../gate/decision.js';
import { readRunUsageCoverage } from '../history/usage-coverage.js';
import type { FramedChordFlow } from '../home/framed-flow.js';
import { cardGatesOf, isBudgetGate, type RunCardGate } from '../home/run-gates.js';
import { formatUsdExact } from '../render/notation.js';
import { formatRunOutputs } from '../render/run-outputs.js';
import { redactSourceExcerpt, sanitizeUntrusted } from '../render/sanitize.js';
import { flowText } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { inspectPages } from './private-preview.js';
import { checkPrivateText } from './private-work-flow.js';
import { workflowProgress } from './standalone-launch.js';
import type { PrivateWork } from './private-work.js';
import type { KeptPrivateResult } from './private-results.js';

const label = (value: string) => clipLine(flowText(value), 44);
const back = { value: 'back', label: 'Back' };

async function decision(
  flow: FramedChordFlow,
  signal: AbortSignal,
  message: string,
  details: string[],
  allow: string,
) {
  if (signal.aborted) return false;
  const answer = await flow
    .at(2)
    .chord({ message, details, allow, deny: 'Go back', escape: 'back', signal });
  return !signal.aborted && answer === 'allow';
}

async function attachResult(
  work: PrivateWork,
  flow: FramedChordFlow,
  signal: AbortSignal,
  preview: ReturnType<typeof reviewAgentAnswer>,
) {
  if ('reason' in preview) {
    await flow.fail(2, 'Cannot attach result.', preview.reason);
    return false;
  }
  const exact = [
    'Recipient: ' + preview.destination,
    'Mode: ' + (preview.mode === 'plan' ? 'Plan' : 'Ask') + ' for this turn.',
    'Sent with a new typed instruction.',
    'Stored in local chat history. Replies may quote it.',
    'Exact untrusted attachment follows.',
    preview.excerpt,
  ].join('\n');
  if (redactSourceExcerpt(exact) !== exact) {
    await flow.fail(2, 'Cannot attach result.', 'Check for masked content.');
    return false;
  }
  if (!(await inspectPages(flow, signal, 'Review attachment', exact, true))) return false;
  if (
    !(await decision(
      flow,
      signal,
      'Attach to your next instruction?',
      [
        label(preview.destination),
        preview.clipped
          ? 'Only the reviewed excerpt will be sent.'
          : 'Only the reviewed result will be sent.',
        'You can remove it before sending.',
      ],
      'Attach result',
    ))
  )
    return false;
  const result = work.selection?.attach(preview);
  if (!result?.ok) {
    await flow.fail(2, 'Cannot attach result.', result?.reason ?? 'Reopen the original chat.');
    return false;
  }
  await flow.done({ message: 'Result attached.', lines: ['Write a new instruction to send it.'] });
  return true;
}

async function showResult(
  work: PrivateWork,
  flow: FramedChordFlow,
  signal: AbortSignal,
  row: KeptPrivateResult,
  live: boolean,
) {
  const value = row.display;
  const resultNotice = () => {
    if (value.clipped) return 'Output shortened or masked.';
    if (value.status !== 'completed' && value.text) return 'Partial untrusted answer.';
    return 'Untrusted output - local display only.';
  };
  const details = [
    label(value.provider + ' / ' + value.model + ' - ' + value.effort),
    label(value.status + ' - ' + formatUsdExact(value.costMicrocents)),
    value.usageComplete ? 'Usage recorded at finish.' : 'Usage incomplete. Check /cost.',
    resultNotice(),
  ];
  while (!signal.aborted) {
    const choice = await flow.at(2).select({
      message: live ? 'Live agent answer' : 'Kept agent answer',
      details,
      options: [
        { value: 'show', label: 'Read answer' },
        ...(work.selection &&
        value.status === 'completed' &&
        value.usageComplete &&
        !value.clipped &&
        value.transferable
          ? [{ value: 'attach', label: 'Attach result' }]
          : []),
        ...(live && work.canChange ? [{ value: 'keep', label: 'Keep answer privately' }] : []),
        ...(work.canChange ? [{ value: 'discard', label: 'Discard answer' }] : []),
        back,
      ],
      escape: 'back',
    });
    if (choice === 'attach') {
      if (await attachResult(work, flow, signal, reviewAgentAnswer(work, row, live))) return;
    } else if (choice === 'show') {
      const current = live
        ? work.result
        : work.kept.results().find((r) => r.display.operationId === value.operationId);
      if (
        !current ||
        current.digest !== row.digest ||
        current.display.operationId !== value.operationId
      ) {
        await flow.fail(2, 'Answer changed.', 'Reopen the answer list.');
        return;
      }
      await inspectPages(flow, signal, 'Untrusted output', value.text || 'No answer was received.');
    } else if (choice === 'discard' || (live && choice === 'keep')) {
      const keep = choice === 'keep';
      if (
        !(await decision(
          flow,
          signal,
          keep ? 'Keep this answer on this computer?' : 'Discard this private answer?',
          [
            label(value.operationId),
            keep ? 'Stored with this chat until discarded.' : 'The usage record stays in /cost.',
          ],
          keep ? 'Keep answer' : 'Discard',
        ))
      )
        continue;
      if (live) work.releaseAgent(row, keep);
      else work.discardKept(value.operationId, row.digest);
      await flow.done({ message: keep ? 'Private answer kept.' : 'Answer discarded.', lines: [] });
      return;
    } else return;
  }
}

async function answerGate(
  work: PrivateWork,
  flow: FramedChordFlow,
  signal: AbortSignal,
  row: PrivateRunReceipt,
  sequence: number,
  gate: RunCardGate,
) {
  const budget = isBudgetGate(gate);
  const context = budget
    ? [budgetPromptLabel(gate.allowance), ...budgetPromptDetails(gate.allowance)].join('\n')
    : gate.message;
  const title = budget ? 'Workflow budget' : 'Human decision';
  const availableDecisions = () => {
    if (work.canStart) return gate.accepts;
    if (budget && work.canResume && gate.accepts.includes('rejected')) return ['rejected'];
    return [];
  };
  const identity = [
    label(gate.nodeId),
    label(gate.gateId),
    ...(gate.expiresAt ? [label('Deadline ' + gate.expiresAt)] : []),
  ];
  const instructions = budget
    ? 'Only the exact allowance can be approved.'
    : 'The workflow supplied the question.';
  let read = false;
  const prompt = [
    gate.runId,
    gate.nodeId,
    gate.gateId,
    gate.expiresAt ?? 'No expiry',
    ...(!budget && gate.timeoutAction ? [String(gate.timeoutAction)] : []),
    context,
  ].join('\n');
  while (!signal.aborted) {
    const accepts: readonly string[] = availableDecisions();
    const selection = await flow.at(2).select({
      message: title,
      details: [
        ...identity,
        accepts.length ? instructions : 'Read only. Inspect the original question.',
      ],
      options: [
        { value: 'inspect', label: budget ? 'Inspect allowance' : 'Inspect untrusted question' },
        ...(accepts.includes('approved') ? [{ value: 'approve', label: 'Review approval' }] : []),
        ...(accepts.includes('input_provided') ? [{ value: 'input', label: 'Provide text' }] : []),
        ...(accepts.includes('rejected')
          ? [{ value: 'reject', label: budget ? 'Abort workflow' : 'Review rejection' }]
          : []),
        back,
      ],
      escape: 'back',
    });
    if (selection === 'inspect') {
      read = await inspectPages(flow, signal, title, prompt, accepts.length > 0);
      continue;
    }
    if (selection === 'back' || typeof selection !== 'string') return;
    if (!read && !(budget && selection === 'reject')) {
      read = await inspectPages(flow, signal, title, prompt, true);
      if (!read) continue;
    }
    let response: GateDecision;
    let action: string;
    if (selection === 'approve' && accepts.includes('approved')) {
      if (budget) {
        if (gate.allowance.kind !== 'amount') return;
        response = budgetApprovalDecision(gate.allowance.microcents);
        action = 'Approve ' + formatUsdExact(gate.allowance.microcents);
      } else {
        response = approvalDecision();
        action = 'Approve';
      }
    } else if (selection === 'reject' && accepts.includes('rejected')) {
      response = rejectionDecision();
      action = budget ? 'Abort run' : 'Reject';
    } else if (selection === 'input' && !budget && accepts.includes('input_provided')) {
      const input = await flow.at(2).text({
        message: 'Plaintext answer - recorded in history',
        escape: 'back',
        multilinePaste: true,
        validate: checkPrivateText,
      });
      if (typeof input !== 'string') continue;
      if (!(await inspectPages(flow, signal, 'Answer to submit', input, true))) continue;
      response = inputDecision(input);
      action = 'Send text';
    } else return;
    if (
      !(await decision(
        flow,
        signal,
        action + '?',
        [
          ...identity,
          budget && selection === 'reject'
            ? 'No provider request.'
            : 'Further model calls may incur charges.',
        ],
        'Confirm',
      ))
    )
      continue;
    work.resume(row, sequence, {
      gate: gate.gateId,
      kind: budget ? 'budget' : 'human',
      decision: response,
      ...(!budget ? { reviewedGate: gate } : {}),
    });
    await flow.done({
      message: 'Decision submitted.',
      lines: ['Open Private work for the outcome.'],
    });
    return;
  }
}

function outputs(runId: string, encoded: string | null) {
  if (encoded === null) return 'No displayable output. Inspect the original run history.';
  try {
    const value: unknown = JSON.parse(encoded);
    if (typeof value === 'object' && value && !Array.isArray(value))
      return (
        formatRunOutputs(
          Object.fromEntries(Object.entries(value)),
          '',
          runId,
          sanitizeUntrusted,
        ).join('\n') || 'No output recorded.'
      );
  } catch {
    /* Leave the original record available. */
  }
  return 'Cannot display this result. Inspect the original run history.';
}

function retirementAction(row: PrivateRunReceipt) {
  if (row.state === 'retiring') return 'finish-retirement';
  if (row.state === 'pending') return 'cancel-start';
  return 'discard-result';
}

async function showWorkflow(
  work: PrivateWork,
  flow: FramedChordFlow,
  signal: AbortSignal,
  row: PrivateRunReceipt,
) {
  const { runId } = row;
  const { detail, parked, released, afterRelease, cancellable, unsafe, lastSequenceNumber } =
    work.inspect(row);
  const gates = unsafe || parked?.degraded || !parked ? [] : cardGatesOf(parked);
  const hold = parked?.dispatchHold;
  const terminal = detail && ['failed', 'cancelled', 'completed'].includes(detail.status);
  const reader = createRunHistoryReader(work.db);
  const usage = detail ? readRunUsageCoverage(reader, runId) : undefined;
  const delivery = detail ? privateDelivery(reader, runId) : undefined;
  const totals = usage
    ? [
        formatUsdExact(usage.totalCostMicrocents) +
          (usage.unpricedCalls || !isUsageCoverageComplete(usage.usageCoverage)
            ? ' - usage incomplete'
            : ' - usage recorded'),
      ]
    : [];
  const workflowNote = () => {
    if (row.state === 'pending') return 'No durable start. Cancel before retrying.';
    if (row.state === 'retiring') return 'File cleanup is pending.';
    if (hold) return 'Dispatch blocked - ' + hold.reason;
    if (unsafe) return 'Request may have been sent. Check usage.';
    if (released) return 'Interrupted after release. Check before continuing.';
    if (detail?.status === 'paused' && !parked) return 'Restore the original workspace to review.';
    if (parked?.degraded) return 'Pending decisions unavailable.';
    if (gates.length) return String(gates.length) + ' pending decisions';
    if (terminal) return 'History remains after closing delivery.';
    return 'Refresh to check the original run.';
  };
  const note = workflowNote();
  const releaseLabel = () => {
    if (terminal) return 'Close result delivery';
    if (row.state === 'retiring') return 'Finish cleanup';
    return 'Cancel pending start';
  };
  const workflowActions = (writable: boolean) => [
    ...(writable && cancellable
      ? [
          {
            value: 'abandon',
            label: afterRelease ? 'Cancel interrupted workflow' : 'Cancel paused workflow',
          },
        ]
      : []),
    ...(work.canStart && released
      ? [{ value: 'continue', label: 'Resume interrupted dispatch' }]
      : []),
    ...(work.canStart && hold ? [{ value: 'continue', label: 'Review continuation' }] : []),
    ...(writable && hold ? [{ value: 'abandon', label: 'Abandon blocked run' }] : []),
    ...(writable && (terminal || row.state !== 'entered')
      ? [
          {
            value: 'release',
            label: releaseLabel(),
          },
        ]
      : []),
  ];
  const chooseAction = () => {
    const writable = work.canChange && !work.active;
    return flow.at(2).select({
      message: label('Workflow - ' + (detail?.status ?? row.state)),
      details: [
        label(runId),
        ...totals,
        label(note),
        ...(hold ? PRIVATE_WORKFLOW_SCOPE : []),
        ...(delivery?.warning ? [label(delivery.warning)] : []),
      ],
      options: [
        ...(detail
          ? [
              { value: 'inspect', label: 'Inspect run and routes' },
              { value: 'progress', label: 'Inspect steps' },
            ]
          : []),
        ...(terminal ? [{ value: 'output', label: 'Read result' }] : []),
        ...(work.selection &&
        detail?.status === 'completed' &&
        detail.outputJson &&
        !delivery?.warning
          ? [{ value: 'attach', label: 'Attach result' }]
          : []),
        ...gates.map((gate, i) => ({
          value: 'gate-' + String(i),
          label: label((isBudgetGate(gate) ? 'Budget - ' : 'Question - ') + gate.nodeId),
        })),
        ...workflowActions(writable),
        back,
      ],
      escape: 'back',
    });
  };
  const inspectResult = async (selected: string) => {
    if (selected === 'inspect') {
      const snapshot = loadRunSnapshot(work.db, runId);
      if (snapshot)
        await inspectPages(
          flow,
          signal,
          'Frozen workflow',
          [
            ...PRIVATE_WORKFLOW_SCOPE,
            runId,
            snapshot.projectRoot ?? 'Unknown workspace',
            snapshot.workflowDefinitionSnapshot,
          ].join('\n'),
        );
      return;
    }
    if (selected === 'progress') {
      const steps = reader.listStepSummaries(runId);
      await inspectPages(
        flow,
        signal,
        'Recorded steps',
        [
          steps
            .map((s) => s.nodeId + ' - ' + String(s.attemptNumber) + ' - ' + s.status)
            .join('\n') || 'No steps recorded.',
          ...(delivery?.warning ? [delivery.warning] : []),
          ...(delivery?.lines ?? []),
        ].join('\n'),
      );
    } else if (selected === 'output' && detail) {
      await inspectPages(
        flow,
        signal,
        'Untrusted output',
        [delivery?.warning, outputs(runId, detail.outputJson)].filter(Boolean).join('\n'),
      );
    }
  };
  const releaseTemporaryData = async () => {
    if (
      !(await decision(
        flow,
        signal,
        'Release temporary data?',
        [
          label(runId),
          terminal ? 'Run history and charges stay available.' : 'This cannot start a run.',
          'Any separately kept draft stays available.',
        ],
        'Release',
      ))
    )
      return false;
    await work.finish(row, retirementAction(row));
    await flow.done({ message: 'Temporary files released.', lines: [] });
    return true;
  };
  const changeDispatch = async (selected: string, sequence: number) => {
    const stop = selected === 'abandon';
    if (
      !(await decision(
        flow,
        signal,
        stop ? 'End this workflow?' : 'Resume this workflow?',
        [
          label(runId),
          label(
            hold?.reason ??
              (afterRelease ? 'Interrupted after release.' : 'Waiting for a decision.'),
          ),
          stop ? 'Ends the run without a model call.' : 'Original inputs, routes and limits apply.',
          ...(stop ? [] : ['More model calls may incur charges.']),
        ],
        stop ? 'Abandon' : 'Continue',
      ))
    )
      return false;
    if (stop) await work.abandon(row, sequence, signal, cancellable);
    else work.resume(row, sequence, { kind: 'private-dispatch' });
    await flow.done({
      message: stop ? 'Workflow cancelled.' : 'Continuation submitted.',
      lines: ['Reopen Private work to check delivery.'],
    });
    return true;
  };
  while (!signal.aborted) {
    const selected = await chooseAction();
    if (typeof selected !== 'string' || selected === 'back') return;
    if (selected === 'attach' && detail) {
      if (
        await attachResult(work, flow, signal, reviewWorkflowAnswer(work, row, detail.outputJson))
      )
        return;
      continue;
    }
    if (selected === 'release' && (terminal || row.state !== 'entered')) {
      if (await releaseTemporaryData()) return;
      continue;
    }
    if (selected === 'inspect' || selected === 'progress' || selected === 'output') {
      await inspectResult(selected);
      continue;
    }
    if (lastSequenceNumber === undefined) continue;
    if (
      (selected === 'abandon' && (hold || cancellable)) ||
      (selected === 'continue' && (hold || released))
    ) {
      if (await changeDispatch(selected, lastSequenceNumber)) return;
      continue;
    }
    const gate = gates.find((_, i) => 'gate-' + String(i) === selected);
    if (gate) return answerGate(work, flow, signal, row, lastSequenceNumber, gate);
  }
}

export async function privateActivity(
  work: PrivateWork,
  flow: FramedChordFlow,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    await work.refreshHistory();
    if (signal.aborted) return;
    const active = work.active;
    const result = work.result;
    const progress =
      active?.kind === 'workflow'
        ? workflowProgress(createRunHistoryReader(work.db).listStepSummaries(active.id))
        : undefined;
    const selected = await flow.at(1).select({
      message: 'Private work',
      details: active
        ? [
            label(active.stopping ? 'Stopping…' : (progress?.headline ?? 'Private agent running…')),
            label(progress?.note ?? 'You can keep chatting.'),
          ]
        : [
            work.canChange
              ? 'This chat only. Sharing needs review.'
              : 'Read only. You can inspect private work.',
          ],
      options: [
        ...(active && !active.stopping ? [{ value: 'stop', label: 'Stop ' + active.kind }] : []),
        ...(result ? [{ value: 'answer', label: 'Read live agent answer' }] : []),
        { value: 'workflows', label: 'Workflows and decisions' },
        { value: 'kept', label: 'Kept agent answers' },
        ...(work.canChange && !active
          ? [{ value: 'loose', label: 'Unstarted private definitions' }]
          : []),
        { value: 'refresh', label: 'Refresh status' },
        back,
      ],
      escape: 'back',
    });
    if (selected === 'refresh') continue;
    if (selected === 'answer' && result) return showResult(work, flow, signal, result, true);
    if (selected === 'stop' && active) {
      if (
        await decision(
          flow,
          signal,
          'Stop temporary ' + active.kind + '?',
          [label(active.id), 'Sent requests may still be charged.'],
          'Stop',
        )
      )
        work.stop(active.id);
      continue;
    }
    if (selected === 'kept') {
      const rows = work.kept.results();
      const id = await flow.at(1).select({
        message: rows.length ? 'Kept agent answers' : 'No kept answers',
        options: [
          ...rows.map(({ display: v }) => ({
            value: v.operationId,
            label: label(v.status + ' - ' + v.model),
            hint: v.operationId,
          })),
          back,
        ],
        escape: 'back',
      });
      const item = rows.find((r) => r.display.operationId === id);
      if (item) return showResult(work, flow, signal, item, false);
    } else if (selected === 'workflows') {
      const rows = work.pending().filter((r) => r.runId !== work.active?.id);
      const id = await flow.at(1).select({
        message: rows.length ? 'Workflow delivery' : 'No pending deliveries',
        options: [
          ...rows.map((r) => ({
            value: r.runId,
            label: label(r.runId),
            hint: r.state === 'entered' ? 'Inspect result or decision' : 'Check setup or cleanup',
          })),
          back,
        ],
        escape: 'back',
      });
      const row = rows.find((r) => r.runId === id);
      if (row) return showWorkflow(work, flow, signal, row);
    } else if (selected === 'loose') {
      const { items, incomplete } = work.unlaunched();
      const id = await flow.at(1).select({
        ...(incomplete
          ? { details: ['Some items could not be verified. Showing checked items only.'] }
          : {}),
        message: items.length ? 'Unstarted definitions' : 'No unstarted definitions',
        options: [...items.map((r) => ({ value: r.artifactId, label: r.artifactId })), back],
        escape: 'back',
      });
      const item = items.find((r) => r.artifactId === id);
      if (
        item &&
        (await decision(
          flow,
          signal,
          'Discard unstarted temporary data?',
          [item.artifactId, 'Keeps drafts and existing history.'],
          'Discard',
        ))
      ) {
        work.discardUnlaunched(item);
        await flow.done({ message: 'Unstarted definition discarded.', lines: [] });
        return;
      }
    } else return;
  }
}
