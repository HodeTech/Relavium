import type { ReleasePartial, ReleaseRepair } from '@relavium/core';
import type { ReleaseHost, ReleaseView } from '../chat/release-host.js';
import type { ReleaseRun } from '../chat/release-run.js';
import { formatTimestamp, formatUsdExact } from '../render/notation.js';
import type { PopupContent, PopupListRow } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupSpec, PopupStep } from './popup-reducer.js';
import { wrapPopupText } from './popup-text.js';

const report = (lines: string[]): PopupContent => ({
  kind: 'report',
  page: true,
  lines: lines.flatMap((line) => wrapPopupText(line)),
});
const names = (items: readonly string[]) => items.join(', ') || 'none';
type Status = ReturnType<ReleaseRun['inspect']>;
const progress = (status: Status) =>
  String(status.verified) +
  '/' +
  String(status.required) +
  ' verified · ' +
  String(status.running) +
  ' running';

export function releaseRow(owner: ReleaseHost): PopupListRow {
  const status = owner.current?.inspect();
  return {
    id: 'release',
    label: 'Release review',
    enterVerb: 'open',
    detail: status ? progress(status) : 'Check original readings and independent rechecks',
  };
}
function terms(view: ReleaseView) {
  const lines = [
    'Review ' + view.operation + ' · ' + view.plan.inventory + ' · only for ' + view.recipient,
    String(view.originals) +
      ' supplied originals · ' +
      String(view.initial) +
      ' fixed readers and up to ' +
      String(view.conditional) +
      ' fresh rechecks.',
    'Each reader reads five supplied values and compares the first two. No other tools, project files or session history.',
    'One recheck per section for the first difference. Unused places go to remaining differences in order when all sections finish. Excess differences require a decision.',
    'Destination · ' + view.provider + ' / ' + view.model + ' · ' + view.effort + ' effort',
    'Up to ' +
      String(view.output) +
      ' output tokens per call. Two calls per reader. Up to ' +
      String(view.residents) +
      ' readers at once.',
    'At most ' +
      String(view.requests) +
      ' calls · ' +
      formatUsdExact(view.perReader) +
      ' per reader · ' +
      formatUsdExact(view.maximum) +
      ' total within ' +
      formatUsdExact(view.cap) +
      ' for this chat.',
    'No automatic replacement. You can pause, stop or inspect in Activity. Pausing does not extend the deadline.',
    ...(view.storage
      ? [
          'Save review results for local inspection? This decision authorizes storage and the displayed readers together.',
          'Unencrypted local session history · up to ' +
            view.storage.bytes +
            ' bytes for 24 hours or less. Only the current local operator with access to this project and chat can reopen it.',
          'Keeps original values, versions, comparison rules, reader identities, results and gaps. Activity can remove the review. Usage remains.',
          'After interruption you can inspect committed results offline. Pending work can be lost. Reopening starts no work. Any new work needs approval.',
        ]
      : []),
    'Confirm by ' +
      formatTimestamp(view.reviewBy) +
      '. Work and live inspection expire ' +
      view.liveMs / 60000 +
      ' minutes after approval or earlier on permission loss. ' +
      (view.storage
        ? 'Closing this chat ends live control.'
        : 'Closing this chat discards the evidence.') +
      ' Usage stays on this chat.',
    'The same destination can receive selected originals again. The selection can reveal a difference. No blind sample is promised.',
  ];
  for (const section of view.plan.sections) {
    lines.push('Section ' + section.id);
    for (const row of [section.source, ...section.comparisons])
      lines.push(
        (row === section.source ? 'Source ' : 'Compare ') +
          row.id +
          ' · ' +
          row.originals
            .map((o) => o.member + '@' + o.version + ' ' + o.value + ' ' + o.unit)
            .join(' · '),
      );
  }
  return lines;
}
function dashboard(s: Status): PopupContent {
  const rows: PopupListRow[] = [
    {
      id: 'summary',
      label: s.storageFailed
        ? 'Review storage failed'
        : s.complete
          ? 'Verified release'
          : s.partialAccepted
            ? 'Partial answer accepted'
            : (s.reason ?? 'Review progress'),
      detail: String(s.observations) + ' observations · ' + formatUsdExact(s.microcents),
    },
  ];
  if (s.busy && !s.reason) {
    rows.push(
      {
        id: s.startsHeld ? 'resume-starts' : 'starts',
        label: s.startsHeld ? 'Resume starts' : 'Pause new readers',
        detail: 'Active readers can still spend',
      },
      {
        id: s.spendingHeld ? 'resume-spending' : 'spending',
        label: s.spendingHeld ? 'Resume requests' : 'Pause new spending',
        detail: 'Sent calls can still incur charges',
      },
      { id: 'stop', label: 'Stop remaining work' },
    );
    for (const { section, state } of s.sections) {
      if (state === 'stopped') continue;
      const paused = state === 'paused';
      rows.push(
        {
          id: (paused ? 'resume/' : 'pause/') + section,
          label: (paused ? 'Resume ' : 'Pause ') + section,
          detail: 'Starts and spending for this section',
        },
        { id: 'stop/' + section, label: 'Stop ' + section, detail: 'Other sections can continue' },
      );
    }
  } else if (!s.reason && !s.complete && !s.partialAccepted) {
    if (s.missing.length === 1 && s.generation === 1)
      rows.push({ id: 'repair', label: 'Review one replacement' });
    if (s.verified) rows.push({ id: 'partial', label: 'Review a partial answer' });
  }
  if (!s.busy) rows.push({ id: 'discard', label: 'Discard live readings' });
  for (let i = 1; i <= s.attempts && s.required; i++)
    rows.push({
      id: 'read/' + i,
      label: 'Attempt ' + i,
      detail: s.missing.includes(i) ? 'Unresolved' : 'Inspect readings',
    });
  return { kind: 'list', lead: progress(s), rows };
}
function statusLines(s: Status) {
  return [
    progress(s),
    String(s.attempts) +
      ' of ' +
      s.ceiling +
      ' starts · ' +
      s.requests +
      ' requests · ' +
      formatUsdExact(s.microcents),
    String(s.reads) + ' successful reads · ' + s.observations + ' in supported results',
    String(Math.ceil(s.remainingMs / 1000)) +
      ' s remaining · ' +
      s.unassigned +
      ' checks unassigned',
    ...(s.storageFailed
      ? ['Storage stopped. Only committed results can be reopened.']
      : s.captured === undefined
        ? []
        : [s.captured + ' attempts committed to local history.']),
    'Sections waiting · ' + names(s.waiting),
    'Paused · ' +
      names(s.sections.filter((row) => row.state === 'paused').map((row) => row.section)),
    'Stopped · ' +
      names(s.sections.filter((row) => row.state === 'stopped').map((row) => row.section)),
    'Blocked · ' + names(s.blocked),
    'Differences · ' + names(s.differences),
    'Selected · ' + names(s.selected),
    'Independently checked · ' + names(s.checked),
    'Still unchecked · ' + names(s.uncovered),
    'Missing or disputed attempts · ' + (s.missing.join(', ') || 'none'),
  ];
}
const summary = 0,
  live = 1,
  detail = 2,
  decision = 3;
const approval = (name: string, back: number): PopupStep => ({
  name,
  back,
  content: report([]),
  holds: 'chord',
  chordOnDemand: true,
  chord: { verb: 'confirm', deny: 'cancel', disarmOnResize: true },
  enter: 'review',
});

export function openRelease(
  parent: PopupContext,
  origin: PopupSpec['origin'],
  owner: ReleaseHost,
  idle: () => boolean,
) {
  let run = owner.current;
  let offer: ReleaseView | undefined;
  if (!run) {
    if (!idle() || parent.activityIdle?.() === false)
      return parent.notify('Wait for the current turn to finish.');
    offer = owner.review();
    if (!offer)
      return parent.notify('Check the release inputs, read permissions and remaining budget.');
  }
  let action:
    | 'stop'
    | { readonly stop: string }
    | 'discard'
    | ReleaseRepair
    | ReleasePartial
    | undefined;
  const spec: PopupSpec = {
    id: 'release-review',
    origin,
    title: 'Release review',
    initialStep: run ? live : summary,
    steps: [
      {
        ...approval('Original inputs', 0),
        content: report(offer ? terms(offer) : []),
        exitVerb: 'close',
      },
      {
        name: 'Progress',
        content: run ? dashboard(run.inspect()) : report([]),
        exitVerb: 'close',
        enter: 'select',
      },
      { name: 'Readings', content: report([]), back: live },
      approval('Decision', live),
    ],
  };
  const show = (child: PopupContext, index: number, lines: string[]) => {
    child.setContent(index, report(lines), undefined, spec.steps[index]?.enter);
    child.goToStep(index);
  };
  const cleanup: (() => void)[] = [];
  const result = parent.openChild(spec, {
    enter: (child, row) => {
      const step = child.stepIndex();
      if (step === summary || step === decision) {
        if (!child.reportRead()) return child.notify('Read all pages before confirming.');
        const text =
          step === summary
            ? offer?.storage
              ? 'Save the reviewed results locally and start the readers?'
              : 'Start the reviewed readers?'
            : action === 'stop'
              ? 'Stop all remaining readers?'
              : action === 'discard'
                ? 'Discard the live evidence?'
                : action && 'stop' in action
                  ? 'Stop section ' + action.stop + '?'
                  : action && 'pending' in action
                    ? 'Authorize up to ' + action.required + ' total starts?'
                    : 'Accept the listed omissions?';
        child.discardNotices();
        child.setContent(step, report([text]), [], false);
        if (!child.armReviewedChord()) child.close('No action taken.');
        return;
      }
      if (step !== live || !run || run !== owner.current || !row) return;
      const id = row.id;
      const state = run.inspect();
      if (id === 'summary') return show(child, detail, statusLines(state));
      if (id.startsWith('read/')) {
        const result = run.evidence(Number(id.slice(5)));
        if (!result) return child.notify('No current verified result for this attempt.');
        const { lease, verdict } = result;
        return show(child, detail, [
          lease.section + ' · ' + lease.subject + ' · ' + lease.role + ' · ' + verdict,
          'Attempt ' + lease.assignment + ' · generation ' + lease.generation,
          ...lease.originals.map(
            (o) => o.member + '@' + o.version + ' · ' + o.value + ' ' + o.unit,
          ),
        ]);
      }
      if (
        id === 'starts' ||
        id === 'spending' ||
        id === 'resume-starts' ||
        id === 'resume-spending'
      ) {
        const scope = id.endsWith('starts') ? 'starts' : 'spending';
        run.hold(scope, !id.startsWith('resume'));
        child.setContent(live, dashboard(run.inspect()));
        return;
      }
      if (id.startsWith('pause/') || id.startsWith('resume/')) {
        const section = id.slice(id.indexOf('/') + 1);
        run.branch(section, id.startsWith('pause/') ? 'paused' : 'active');
        child.setContent(live, dashboard(run.inspect()));
        return;
      }
      if (id.startsWith('stop/')) {
        const section = id.slice(5);
        action = { stop: section };
        return show(child, decision, [
          'Stop ' + section + ' and cancel its remaining readers?',
          'Sent calls can still incur charges. Unfinished comparisons can prevent other sections from using spare checks. Other sections keep their own checks.',
        ]);
      }
      if (id === 'repair') {
        const repair = run.repair();
        if (!repair) return child.notify('This gap is not eligible for a replacement.');
        action = repair;
        return show(child, decision, [
          ...statusLines(state),
          'Replace attempt ' +
            repair.failed +
            ' · ' +
            repair.subject +
            ' · occurrence ' +
            repair.occurrence +
            '.',
          'The same provider, original values and expiry apply. Keep every earlier charge.',
          'Up to ' +
            repair.pending +
            ' further starts, including any remaining checks · ' +
            formatUsdExact(run.perReader * repair.pending) +
            '.',
          'Approve ' + repair.required + ' total starts instead of ' + state.ceiling + '?',
        ]);
      }
      if (id === 'partial') {
        const partial = run.partial();
        if (!partial) return child.notify('No partial answer is available.');
        action = partial;
        return show(child, decision, [
          'Accept only the supported observations for ' + partial.recipient + '?',
          partial.operation + ' · ' + partial.inventory + ' · revision ' + partial.revision,
          'Missing · ' + names(partial.missing),
          'Checks still owed · ' + names(partial.unchecked),
          'Undecided sections · ' + names(partial.undecided),
          'Accepting ends this review. It does not mark missing work complete.',
        ]);
      }
      if (id === 'stop' || id === 'discard') {
        action = id;
        return show(child, decision, [
          id === 'stop'
            ? 'Stop every outstanding reader? Sent requests can still incur charges.'
            : 'Discard the live readings and results? The usage records remain.',
        ]);
      }
    },
    chord: (child) => {
      if (!child.reportRead()) return child.close('Review changed. No action taken.');
      const allowed = idle() && child.activityIdle?.() !== false;
      if (child.stepIndex() === summary) {
        if (!offer || !allowed) return child.close('No readers started.');
        run = owner.confirm(offer, offer.storage);
        offer = undefined;
        child.setContent(summary, report([]));
        if (!run) return child.close('The review changed. No readers started.');
        child.setContent(live, dashboard(run.inspect()));
        child.goToStep(live);
        return;
      }
      const choice = action;
      action = undefined;
      if (child.stepIndex() !== decision || !run || owner.current !== run || !choice)
        return child.close();
      if (choice === 'discard') {
        void owner.dismiss(run);
        return child.close();
      }
      if (choice === 'stop') run.stop();
      else if ('stop' in choice) run.branch(choice.stop, 'stopped');
      else if (
        !allowed ||
        !('pending' in choice ? run.approve(choice, choice.required) : run.acceptPartial(choice))
      )
        child.notify('The terms changed. No action taken.');
      child.setContent(live, dashboard(run.inspect()));
      child.goToStep(live);
    },
    stepChanged: (child, from, to) => {
      if (from === live && to !== decision && to !== detail) return child.close();
      if (from === decision) {
        action = undefined;
        child.setContent(decision, report([]));
      }
      if (from === detail) child.setContent(detail, report([]));
    },
    chordDenied: (child) => child.close('Cancelled. No action taken.'),
    closed: () => {
      for (const stop of cleanup.splice(0)) stop();
      if (offer) owner.discard();
    },
  });
  if (!result.opened) {
    if (offer) owner.discard();
    return;
  }
  const child = result.context;
  const update = (draw: boolean) => {
    if (child.signal.aborted) return;
    if (offer && !owner.currentView(offer)) return child.close('Release review expired.');
    if (!run) return;
    const status = run.inspect();
    if (run !== owner.current || !status.remainingMs)
      return child.close('The live evidence is no longer available.');
    if (draw) child.setContent(live, dashboard(status));
  };
  if (child.signal.aborted) return;
  cleanup.push(owner.subscribe(() => update(true)));
  const timer = setInterval(() => update(false), 1000);
  timer.unref?.();
  cleanup.push(() => clearInterval(timer));
}
