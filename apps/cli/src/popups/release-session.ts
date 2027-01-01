import { releaseProgress, releaseAttempt, repairLabel } from './release-progress.js';
import type { ReleasePartial, ReleaseRepair } from '@relavium/core';
import type { ReleaseHost, ReleaseView } from '../chat/release-host.js';
import type { ReleaseRun, ReleasePriority, TestAddition } from '../chat/release-run.js';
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
const sectionName = (index: number, id: string) => '#' + (index + 1) + ' · ' + id;
const names = (items: readonly string[]) => items.join(', ') || 'none';
type Status = ReturnType<ReleaseRun['inspect']>;
const progress = (status: Status) =>
  String(status.verified) +
  '/' +
  String(status.required) +
  ' verified · ' +
  String(status.running) +
  ' running';

function closingNotice(storageFailed: boolean, uncertain: boolean) {
  if (uncertain)
    return storageFailed
      ? 'Storage failed. Cost uncertain. Check provider usage.'
      : 'Cost uncertain. Check /cost and provider usage.';
  return storageFailed
    ? 'Storage failed. Check Saved reviews and /cost.'
    : 'The live evidence is no longer available.';
}

function releaseDetail(
  owner: ReleaseHost,
  closing: boolean | undefined,
  status: Status | undefined,
) {
  if (owner.storageFailed) return 'Check Saved reviews and /cost';
  if (closing) return 'Closing readers · check /cost';
  if (status) return progress(status);
  return 'Check original readings without saving results';
}

export function releaseRow(owner: ReleaseHost): PopupListRow {
  const status = owner.current?.inspect();
  const uncertain = status?.unknownExposure ?? owner.lastCostUncertain;
  const closing = status && !status.remainingMs && status.busy;
  if (uncertain)
    return {
      id: 'release',
      label: owner.storageFailed
        ? 'Release · storage failed · cost uncertain'
        : 'Release review · cost uncertain',
      enterVerb: 'open',
      detail: closing ? 'Closing · check /cost' : 'Check provider usage',
    };
  return {
    id: 'release',
    label: owner.storageFailed ? 'Release review · storage failed' : 'Release review',
    enterVerb: 'open',
    detail: releaseDetail(owner, closing, status),
  };
}
const testLines = (tests: TestAddition['tests']) =>
  tests.map((o) => o.member + '@' + o.version + ' · ' + o.value + ' ' + o.unit);
function terms(view: ReleaseView) {
  const lines = [
    'Review ' + view.operation + ' · ' + view.plan.inventory + ' · only for ' + view.recipient,
    String(view.originals) +
      ' supplied originals · ' +
      String(view.initial) +
      ' fixed readers and up to ' +
      String(view.conditional) +
      ' fresh rechecks.',
    'Parallel readers can continue unrelated sections while one is blocked. A complete answer needs every primary reading and each required recheck.',
    'Each reader uses one read_file call to read five supplied originals and compares the first two. The source pair must agree. No other tools, project files or session history.',
    'One recheck per section for the first difference. Unused places go to remaining differences in order when all sections finish. Excess differences require a decision.',
    'Destination · ' + view.provider + ' / ' + view.model + ' · ' + view.effort + ' effort',
    'Up to ' +
      String(view.output) +
      ' output tokens per call. Two calls per reader. Up to ' +
      String(view.residents) +
      ' readers at once. ' +
      (view.readerCeilingMs === view.readerMs
        ? String(view.readerMs / 1000) + ' s per reader for both calls.'
        : String(view.readerMs / 1000) +
          '–' +
          String(view.readerCeilingMs / 1000) +
          ' s per reader for both calls. Each starts with up to half the spare time added to its base. The group deadline stays fixed.'),
    'At most ' +
      String(view.requests) +
      ' calls · ' +
      formatUsdExact(view.perReader) +
      ' per reader · ' +
      formatUsdExact(view.maximum) +
      ' total within ' +
      formatUsdExact(view.cap) +
      ' for this chat.',
    formatUsdExact(view.available) + ' available in this chat before reserving these readers.',
    'No automatic replacement. You can pause, stop or inspect in Activity. Pausing does not extend the deadline.',
    ...(view.storage
      ? [
          'Allow local storage? Confirming storage alone starts no readers. Review launch separately.',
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
    'The same destination can receive selected originals again. Targeted rechecks can reveal a difference.',
    ...(view.tests
      ? [
          'Optional test measurements · local until separate approval',
          ...testLines(view.tests),
          'The total includes a hold of ' +
            formatUsdExact(view.perReader * 2) +
            ' for two more readers and four calls. Starting the review authorizes only the original readers and their rechecks.',
          'In Activity, pause new readers before selection closes to add both test readings. Allow time for two more readers within the same deadline. The unused hold ends when the option closes.',
        ]
      : []),
  ];
  lines.push('Originals in review order · check every section before confirming.');
  for (const [index, section] of view.plan.sections.entries()) {
    const rows = [section.source, ...section.comparisons];
    const sample = section.source.originals[0];
    const common =
      sample &&
      rows.every((row) =>
        row.originals.every((o) => o.version === sample.version && o.unit === sample.unit),
      );
    lines.push(
      'Section ' +
        sectionName(index, section.id) +
        (common ? ' · all @' + sample.version + ' · unit ' + sample.unit : ''),
    );
    for (const row of rows) {
      const originals = row.originals.map((o) =>
        common
          ? o.member + '=' + o.value
          : o.member + '@' + o.version + ' ' + o.value + ' ' + o.unit,
      );
      lines.push(
        (row === section.source ? 'Source ' : 'Compare ') + row.id + ' · ' + originals.join(' · '),
      );
    }
  }
  return lines;
}
// A large release may have less than a minute of slack. Include seconds.
const deadline = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
function heldReaders(s: Status) {
  const running = new Set(
    s.history.filter((row) => row.state === 'running').map((row) => row.section),
  );
  return s.sections.flatMap((row, i) =>
    row.state === 'paused' && running.has(row.section)
      ? ['Resume ' + sectionName(i, row.section)]
      : [],
  );
}
function nextSection(state: Status) {
  const next = state.service[0];
  return next
    ? (state.moved ? 'Order updated · ' : '') +
        'Next ' +
        sectionName(
          state.sections.findIndex((row) => row.section === next.section),
          next.section,
        )
    : 'Section priority';
}
function rotationLines(state: Status) {
  if (!state.startsHeld || !state.busy || state.reason) return statusLines(state);
  return [
    nextSection(state),
    'Resume before ' + deadline(state.resumeBefore) + ' to leave time for the remaining work.',
    'One move per rotation. Pause new readers and let active readers finish.',
    ...(state.running && (state.spendingHeld || heldReaders(state).length)
      ? [
          'Holds can block active readers. Resuming can incur charges.',
          ...(state.spendingHeld ? ['Resume requests'] : []),
          ...heldReaders(state),
          'Keep new readers paused to change priority.',
          'Choose Stop remaining work to cancel.',
        ]
      : []),
    'Only ready sections still awaiting their turn can move. Resume starts separately.',
  ];
}
function startDetail(s: Status) {
  if (s.startsHeld) {
    if (s.spendingHeld) return 'New spending remains paused';
    return 'Resumes the current service order';
  }
  return 'Active readers can spend. Wait to reorder';
}

function observationDetail(s: Status) {
  if (s.unknownExposure) {
    if (s.storageFailed) return 'Storage failed';
    return 'Charges may increase';
  }
  return String(s.observations) + ' observations · ' + formatUsdExact(s.microcents);
}

function releaseLabel(s: Status, view: ReturnType<typeof releaseProgress>) {
  if (s.unknownExposure) return (s.reason ?? 'stopped') + ' · ' + view.next;
  if (s.budgetStopped) return 'Budget stop · check /cost';
  if (s.storageFailed) return 'Review storage failed';
  if (s.complete) return 'All required readings verified';
  if (s.partialAccepted) return 'Partial answer accepted';
  return s.reason ?? view.next;
}

function rotationDetail(s: Status, canMove: boolean) {
  if (s.running)
    return s.spendingHeld || heldReaders(s).length
      ? 'Holds can block active readers · inspect'
      : 'Wait for active readers to finish';
  if (s.moved) return 'One move per rotation';
  return canMove
    ? 'Choose a later ready section to move first'
    : 'No later ready section in this rotation';
}

function pausedActions(s: Status, rows: PopupListRow[]) {
  if (s.testOffer)
    rows.push({
      id: 'add-tests',
      label: 'Add tests and a blind review',
      detail: s.running
        ? 'Preview only · wait for active readers'
        : 'Review two independent readings',
      enterVerb: 'review',
    });
  const canMove = !s.moved && s.service.length > 1;
  rows.push(
    {
      id: 'rotation',
      label: nextSection(s),
      detail: rotationDetail(s, canMove),
    },
    {
      id: 'time',
      label: 'Resume before ' + deadline(s.resumeBefore),
      detail: 'Current cutoff to leave time for all readers',
    },
  );
  if (canMove)
    for (const { section, subject } of s.service.slice(1)) {
      const index = s.sections.findIndex((item) => item.section === section);
      rows.push({
        id: 'priority/' + section,
        label: 'Prioritize ' + sectionName(index, section),
        detail: 'Preview · ' + subject,
        enterVerb: 'review',
      });
    }
}

function sectionActions(s: Status, rows: PopupListRow[]) {
  for (const [index, { section, state, pending }] of s.sections.entries()) {
    const name = sectionName(index, section);
    if (state === 'stopped') continue;
    const paused = state === 'paused';
    if (!pending && !paused) continue;
    rows.push({
      deliberateEnter: true,
      id: (paused ? 'resume/' : 'pause/') + section,
      label: (paused ? 'Resume ' : 'Pause ') + name,
      detail: 'Starts and spending for this section',
    });
    if (pending)
      rows.push({
        id: 'stop/' + section,
        label: 'Stop ' + name,
        detail: 'Other sections can continue',
      });
  }
}

function runningActions(s: Status, rows: PopupListRow[]) {
  rows.push(
    {
      deliberateEnter: true,
      id: s.startsHeld ? 'resume-starts' : 'starts',
      label: s.startsHeld ? 'Resume starts' : 'Pause new readers',
      detail: startDetail(s),
    },
    {
      deliberateEnter: true,
      id: s.spendingHeld ? 'resume-spending' : 'spending',
      label: s.spendingHeld ? 'Resume requests' : 'Pause new spending',
      detail: 'Sent calls can still incur charges',
    },
    { id: 'stop', label: 'Stop remaining work' },
  );
  if (s.startsHeld) {
    pausedActions(s, rows);
  }
  sectionActions(s, rows);
}

function preservedAttempt(rows: readonly PopupListRow[], selected: string | undefined) {
  // A promoted gap or finding may move back into the ordinary list.
  // Keep the same attempt when its former priority row disappears.
  const promoted = selected && /^(?:gap|finding)\/(\d+)$/u.exec(selected)?.[1];
  const fallback = promoted && 'read/' + promoted;
  return fallback &&
    !rows.some((row) => row.id === selected) &&
    rows.some((row) => row.id === fallback)
    ? fallback
    : undefined;
}

function dashboard(s: Status, preserveChoice = false, selected?: string): PopupContent {
  const view = releaseProgress(s);
  const rows: PopupListRow[] = [
    {
      id: 'summary',
      label: releaseLabel(s, view),
      detail: observationDetail(s),
    },
    ...view.summary,
  ];
  if (s.busy && !s.reason) {
    runningActions(s, rows);
  } else if (!s.reason && !s.complete && !s.partialAccepted) {
    if (s.canRepair) rows.push({ id: 'repair', label: repairLabel(s) });
    if (s.verified) rows.push({ id: 'partial', label: 'Review a partial answer' });
  }
  if (!s.busy) rows.push({ id: 'discard', label: 'Discard live readings' });
  rows.push(...view.attempts);
  const focusRow = preservedAttempt(rows, selected);
  return {
    kind: 'list',
    lead: s.unknownExposure ? 'Cost uncertain · ' + progress(s) : view.lead,
    rows,
    ...(focusRow ? { focusRow } : {}),
    ...(preserveChoice ? { preserveChoice: true } : {}),
  };
}
function releaseNotice(status: Status) {
  if (status.unknownExposure) return closingNotice(status.storageFailed, true);
  if (status.reason || status.storageFailed || status.partialAccepted) return undefined;
  if (!status.busy && status.canRepair)
    return (
      repairLabel(status) +
      (status.missing.length === 1 ? ' for the missing reading.' : ' for the missing readings.')
    );
  if (status.missing.length && !status.canRepair) return 'Release gap available for inspection.';
  return undefined;
}

function storageLines(s: Status) {
  if (s.storageFailed) return ['Storage stopped. Only committed results can be reopened.'];
  if (s.captured === undefined) return [];
  return [s.captured + ' attempts committed to local history.'];
}

function statusLines(s: Status) {
  const sections = s.sections.map((row, index) => ({
    ...row,
    name: sectionName(index, row.section),
  }));
  return [
    ...releaseProgress(s).detail,
    String(s.reads) + ' successful reads · ' + s.observations + ' in supported results',
    String(Math.ceil(s.remainingMs / 1000)) +
      ' s remaining · ' +
      s.unassigned +
      ' checks unassigned',
    ...storageLines(s),
    'Sections waiting · ' + names(s.waiting),
    'Paused · ' + names(sections.filter((row) => row.state === 'paused').map((row) => row.name)),
    'Stopped · ' + names(sections.filter((row) => row.state === 'stopped').map((row) => row.name)),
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
  decision = 3,
  launch = 4;
const approval = (name: string, back: number): PopupStep => ({
  name,
  back,
  content: report([]),
  holds: 'chord',
  chordOnDemand: true,
  chord: { verb: 'confirm', deny: 'cancel', disarmOnResize: true },
  enter: 'review',
});

type ReleaseAction =
  | { readonly stop: string | undefined; readonly generation: number }
  | { readonly discard: number }
  | TestAddition
  | ReleasePriority
  | ReleaseRepair
  | ReleasePartial
  | undefined;

function discardReview(child: PopupContext, owner: ReleaseHost, run: ReleaseRun, revision: number) {
  const status = run.inspect();
  if (status.busy || status.revision !== revision)
    return child.close('The review changed. No action taken.');
  void owner.dismiss(run);
  return child.close();
}

function applyChoice(
  run: ReleaseRun,
  choice: Exclude<ReleaseAction, undefined | { readonly discard: number }>,
  allowed: boolean,
) {
  if ('stop' in choice) return run.stopRemaining(choice.generation, choice.stop);
  if ('before' in choice) return run.prioritize(choice);
  if (!allowed) {
    if ('tests' in choice) run.cancelTests(choice);
    if ('pending' in choice) run.cancelRepair(choice);
    return false;
  }
  if ('tests' in choice) return run.addTests(choice);
  if ('pending' in choice) return run.approve(choice, choice.required);
  return run.acceptPartial(choice);
}

function confirmationText(step: number, offer: ReleaseView | undefined, action: ReleaseAction) {
  if (step === summary || step === launch) {
    if (offer?.storage && step === summary)
      return 'Allow local storage of the reviewed originals and results?';
    return 'Start the reviewed readers?';
  }
  if (!action) return 'Accept the listed omissions?';
  if ('tests' in action) return 'Add both test readings? Keep starts paused.';
  if ('before' in action) return 'Move ' + action.section + ' first? Keep starts paused.';
  if ('discard' in action) return 'Discard the live evidence?';
  if ('stop' in action) {
    if (action.stop === undefined) return 'Stop all remaining readers?';
    return 'Stop section ' + action.stop + '?';
  }
  if ('pending' in action) return 'Authorize up to ' + action.required + ' total starts?';
  return 'Accept the listed omissions?';
}

export function openRelease(
  parent: PopupContext,
  origin: PopupSpec['origin'],
  owner: ReleaseHost,
  idle: () => boolean,
  save = false,
) {
  let run = owner.current;
  let offer: ReleaseView | undefined;
  if (!run) {
    if (!idle() || parent.activityIdle?.() === false)
      return parent.notify('Wait for the current turn to finish.');
    offer = owner.review(save);
    if (!offer)
      return parent.notify(
        owner.refusalNotice ??
          (save
            ? 'Cannot save this review. Optional tests are live only. Choose Release review or check the fixed inputs and budget.'
            : 'Check the release inputs, read permissions and remaining budget.'),
      );
  }
  const withdrawals = run?.inspect().withdrawals ?? 0;
  let consent: ReleaseView['storage'];
  let inspectedRow: string | undefined;
  let reportMode: 'summary' | 'cost' | 'rotation' | number | undefined;

  function detailLines(status: Status, mode: NonNullable<typeof reportMode>) {
    if (mode === 'summary') return statusLines(status);
    if (mode === 'cost') return releaseProgress(status).detail;
    if (mode === 'rotation') return rotationLines(status);
    return attemptLines(status, mode);
  }

  function attemptLines(status: Status, n: number) {
    const lines = releaseAttempt(status, n, run?.timing(n));
    if (!lines) return;
    const result = run?.evidence(n);
    if (result)
      for (const o of result.lease.originals)
        lines.push(o.member + '@' + o.version + ' · ' + o.value + ' ' + o.unit);
    return lines;
  }
  let action: ReleaseAction;
  const spec: PopupSpec = {
    id: 'release-review',
    origin,
    title: 'Release review · pilot',
    initialStep: run ? live : summary,
    steps: [
      {
        ...approval('Original inputs', 0),
        content: report([]),
        exitVerb: 'close',
      },
      {
        name: 'Progress',
        back: 'close',
        content: report([]),
        exitVerb: 'close',
        enter: 'select',
      },
      { name: 'Readings', content: report([]), back: live },
      approval('Decision', live),
      approval('Launch', summary),
    ],
  };
  const show = (child: PopupContext, index: number, lines: string[]) => {
    child.setContent(index, report(lines), undefined, spec.steps[index]?.enter);
    child.goToStep(index);
  };
  const cleanup: (() => void)[] = [];
  const result = parent.openChild(spec, {
    stillVisible: () => {
      if (offer) return owner.currentView(offer);
      if (!run || run !== owner.current) return false;
      const status = run.inspect();
      return (
        status.remainingMs > 0 &&
        status.withdrawals === withdrawals &&
        (!action || !('unchecked' in action) || action.revision === status.revision) &&
        (!action || !('tests' in action) || run.testsCurrent(action)) &&
        (!action || !('before' in action) || run.priorityCurrent(action)) &&
        (!action || !('pending' in action) || run.repairCurrent(action))
      );
    },
    enter: (child, row) => {
      const step = child.stepIndex();
      if (step === summary || step === decision || step === launch) {
        if (!child.reportRead()) return child.notify('Read all pages before confirming.');
        if (action && 'tests' in action && action.active)
          return child.notify('Wait for active readers. Review the updated scope again.');
        const text = confirmationText(step, offer, action);
        child.discardNotices();
        child.setContent(step, report([text]), [], false);
        if (!child.armReviewedChord()) child.close('No action taken.');
        return;
      }
      if (step !== live || !run || run !== owner.current || !row) return;
      const id = row.id;
      const state = run.inspect();
      reportMode = id === 'summary' || id === 'cost' ? id : undefined;
      if (id === 'rotation' || id === 'time') {
        reportMode = 'rotation';
        return show(child, detail, rotationLines(state));
      }
      if (id === 'summary') return show(child, detail, statusLines(state));
      if (id === 'cost') return show(child, detail, releaseProgress(state).detail);
      if (id.startsWith('read/') || id.startsWith('gap/') || id.startsWith('finding/')) {
        const n = Number(id.slice(id.indexOf('/') + 1));
        const lines = attemptLines(state, n);
        if (!lines) return child.notify('This attempt is no longer available.');
        inspectedRow = id;
        reportMode = n;
        return show(child, detail, lines);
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
      if (id === 'add-tests') {
        const view = run.proposeTests();
        if (!view) {
          child.setContent(live, dashboard(run.inspect()));
          return child.notify('Tests unavailable. Check holds and time left.');
        }
        action = view;
        return show(child, decision, [
          view.active
            ? 'Preview only · ' + view.active + ' active. Review again after delivery.'
            : 'Add tests and a blind review?',
          view.operation,
          'Review revision ' +
            view.revision +
            ' · generation ' +
            view.generation +
            ' to ' +
            (view.generation + 1),
          'Append tests to the rotation. Keep the order, all ' +
            state.verified +
            ' verified results and all earlier charges. No retired work or changes to selection.',
          'Two new readers each use read_file on the same five measurements and compare the first two. Both must verify. No peer results, selection reason, chat history or other tools.',
          ...testLines(view.tests),
          'Results only for ' + view.recipient + ' · live only.',
          'Same destination · ' +
            state.provider +
            ' / ' +
            state.model +
            ' · ' +
            state.effort +
            ' effort.',
          'Start limit · ' +
            state.ceiling +
            ' to ' +
            (state.ceiling + 2) +
            ' · four more calls at most.',
          formatUsdExact(state.microcents) +
            ' charged. Up to ' +
            formatUsdExact(state.remainingExposure) +
            ' remaining including ' +
            formatUsdExact(state.testReserve) +
            ' held for tests. No increase to the chat limit.',
          'Resume before ' +
            deadline(view.resumeBefore) +
            (view.resumeBefore === state.resumeBefore
              ? ' (unchanged)'
              : ' instead of ' + deadline(state.resumeBefore)) +
            '. Actual delay unknown.',
          'Live inspection ends ' +
            deadline(view.until) +
            '. All holds stay in force. Resume separately.',
          'Cancel to keep the original scope. The unused hold ends when the option closes.',
        ]);
      }
      if (id.startsWith('priority/')) {
        const view = run.priority(id.slice('priority/'.length));
        if (!view) {
          child.setContent(live, dashboard(run.inspect()));
          return child.notify('Order unavailable. Check holds and time left.');
        }
        action = view;
        return show(child, decision, [
          'Move ' + view.section + ' first in the remaining rotation?',
          state.operation + ' · generation ' + view.generation + ' · revision ' + view.revision,
          'Ready now',
          ...view.before,
          'Proposed order',
          ...view.after,
          'In later rotations, sections already served keep their places ahead of this group. One turn per eligible section.',
          'Keep all ' +
            state.verified +
            ' verified results. No added or retired work. Recheck selection stays in inventory order.',
          'Results for ' +
            view.recipient +
            ' · model route · ' +
            state.provider +
            ' / ' +
            state.model +
            ' · ' +
            state.effort +
            ' effort.',
          'No extra allowance. Up to ' +
            formatUsdExact(state.remainingExposure) +
            ' remaining. Timing change unknown.',
          'Resume before ' + deadline(view.resumeBefore) + ' to leave time for all readers.',
          'Live inspection ends ' +
            deadline(view.until) +
            '. All pauses stay in force. Resume starts separately.',
        ]);
      }
      if (id.startsWith('stop/')) {
        const section = id.slice(5);
        action = { stop: section, generation: state.generation };
        return show(child, decision, [
          'Stop ' + section + ' and cancel its remaining readers?',
          'Sent calls can still incur charges. Unfinished comparisons can prevent other sections from using spare checks. Other sections keep their own checks.',
        ]);
      }
      if (id === 'repair') {
        const repair = state.canRepair && state.recipient ? run.repair() : undefined;
        if (!repair) return child.notify('This gap is not eligible for a replacement.');
        action = repair;
        return show(child, decision, [
          ...statusLines(state),
          formatUsdExact(state.available) +
            ' in this chat before reserving the remaining readers. This includes the unused review allowance.',
          ...repair.replacements.map(
            ({ failed, subject, occurrence }) =>
              'Replace attempt ' + failed + ' · ' + subject + ' · occurrence ' + occurrence + '.',
          ),
          'Results only for ' + state.recipient + '.',
          state.provider + ' / ' + state.model + ' · ' + state.effort + ' effort.',
          'Approve before ' + deadline(state.repairBefore) + '.',
          'Live inspection ends ' + deadline(repair.expires) + '.',
          'Preserve ' +
            state.verified +
            ' positions and all earlier charges. Read the same originals again with read_file. Each fresh reader may send two requests.',
          'Up to ' +
            repair.pending +
            ' further starts, including any remaining checks · ' +
            formatUsdExact(run.perReader * repair.pending) +
            '.',
          repair.replacements.length === 1
            ? 'Add one replacement to the current allowance. Earlier charges remain.'
            : 'Add all ' +
              repair.replacements.length +
              ' replacements together. Earlier charges remain.',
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
        action =
          id === 'stop'
            ? { stop: undefined, generation: state.generation }
            : { discard: state.revision };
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
      if (child.stepIndex() === summary || child.stepIndex() === launch) {
        if (!offer || !allowed) return child.close('No readers started.');
        if (offer.storage && child.stepIndex() === summary) {
          consent = offer.storage;
          return show(child, launch, [
            'Local storage approved. No readers started.',
            'Start ' +
              offer.initial +
              ' fixed readers and up to ' +
              offer.conditional +
              ' rechecks with ' +
              offer.provider +
              ' / ' +
              offer.model +
              '?',
            'At most ' +
              offer.requests +
              ' calls · ' +
              formatUsdExact(offer.maximum) +
              ' · local history for up to 24 hours.',
            'Exit now to cancel both actions.',
          ]);
        }
        run = owner.confirm(offer, consent);
        offer = undefined;
        child.setContent(summary, report([]));
        if (!run)
          return child.close(owner.refusalNotice ?? 'The review changed. No readers started.');
        child.setContent(live, dashboard(run.inspect()));
        child.goToStep(live);
        return;
      }
      const choice = action;
      action = undefined;
      if (child.stepIndex() !== decision || !run || owner.current !== run || !choice)
        return child.close();
      if ('discard' in choice) return discardReview(child, owner, run, choice.discard);
      const applied = applyChoice(run, choice, allowed);
      child.setContent(live, dashboard(run.inspect()));
      child.goToStep(live);
      if (!applied) child.notify('The terms changed. No action taken.');
      else if ('stop' in choice)
        child.notify('Stop requested. Sent calls can still incur charges. Check /cost.');
    },
    stepChanged: (child, from, to) => {
      if (from === launch && to !== live) return child.close('No readers started.');
      if (from === live && to !== decision && to !== detail) return child.close();
      if (from === decision) {
        if (action && 'tests' in action) run?.cancelTests(action);
        if (action && 'before' in action) run?.cancelPriority(action);
        if (action && 'pending' in action) run?.cancelRepair(action);
        action = undefined;
        child.setContent(decision, report([]));
      }
      if (from === detail) {
        reportMode = undefined;
        child.setContent(detail, report([]));
      }
      if (to === live && run) child.setContent(live, dashboard(run.inspect(), false, inspectedRow));
      if (from === detail) inspectedRow = undefined;
    },
    chordDenied: (child) => {
      if (child.stepIndex() === live) child.notify('Cancelled. No action taken.');
      else child.close('Cancelled. No action taken.');
    },
    closed: () => {
      if (action && 'tests' in action) run?.cancelTests(action);
      if (action && 'before' in action) run?.cancelPriority(action);
      if (action && 'pending' in action) run?.cancelRepair(action);
      for (const stop of cleanup.splice(0)) stop();
      if (offer) owner.discard();
    },
  });
  if (!result.opened) {
    if (offer) owner.discard();
    return;
  }
  const child = result.context;
  let announced: string | undefined;
  let expired = false;
  const update = (draw: boolean) => {
    if (child.signal.aborted) return;
    if (offer && !owner.currentView(offer))
      return child.close(owner.refusalNotice ?? 'Release review expired.');
    if (!run) return;
    const status = run.inspect();
    if (run !== owner.current || !status.remainingMs)
      return child.close(closingNotice(status.storageFailed, status.unknownExposure));
    if (
      status.withdrawals !== withdrawals ||
      (action && 'unchecked' in action && action.revision !== status.revision)
    )
      return child.close('Review access changed. Reopen Activity for the remaining readings.');
    if (action && 'tests' in action && !run.testsCurrent(action)) {
      action = undefined;
      child.setContent(decision, report([]));
      child.setContent(live, dashboard(status));
      child.goToStep(live);
      child.notify('Test scope changed. No readers added. Review the current options.');
      return;
    }
    if (action && 'before' in action && !run.priorityCurrent(action))
      return child.close('Priority changed or expired. No move applied. Check Activity.');
    if (action && 'pending' in action && (!status.canRepair || !run.repairCurrent(action)))
      return child.close('Replacement no longer available. Check Activity.');
    if (status.repairExpired !== expired) {
      draw = true;
      expired = status.repairExpired;
    }
    if (child.stepIndex() === live || child.stepIndex() === detail) {
      const notice = releaseNotice(status);
      if (notice !== announced) {
        const previous = announced;
        announced = notice;
        if (previous) child.discardNotices();
        if (notice) child.notify(notice);
      }
    }
    // Updating a hidden step would restart the visible confirmation's
    // dwell. Refresh progress on return instead.
    if (draw && child.stepIndex() === live)
      child.setContent(live, dashboard(status, true, child.selectedRow?.()?.id));
    if (child.stepIndex() !== detail || reportMode === undefined) return;
    const lines = detailLines(status, reportMode);
    if (!lines) return child.close('This attempt is no longer available.');
    child.setContent(detail, report(lines));
  };
  if (child.signal.aborted) return;
  if (offer) child.setContent(summary, report(terms(offer)));
  else update(true);
  // Initial refresh can close an already expired view synchronously.
  if (child.signal.aborted) return;
  cleanup.push(owner.subscribe(() => update(true)));
  const timer = setInterval(() => update(false), 1000);
  timer.unref?.();
  cleanup.push(() => clearInterval(timer));
}
