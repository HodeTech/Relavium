import type {
  ComparisonHost,
  ComparisonPreview,
  ComparisonReplacement,
} from '../chat/comparison-host.js';
import type { CheckPreview } from '../chat/comparison-check.js';
import { ComparisonRun } from '../chat/comparison-run.js';
import { compareSupplied, type ComparisonRow } from '../chat/comparison.js';
import { checkDeclaredTable } from '../chat/table-check.js';
import { formatTimestamp, formatUsdExact } from '../render/notation.js';
import type { PopupContent, PopupListRow } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupSpec, PopupStep } from './popup-reducer.js';
import { wrapPopupText } from './popup-text.js';

type Local = Extract<ReturnType<typeof compareSupplied>, { ok: true }>;
type Status = ReturnType<ComparisonRun['inspect']>;
type Owner = Pick<
  ComparisonHost,
  'review' | 'confirm' | 'decide' | 'current' | 'dismiss' | 'discard' | 'subscribe' | 'maxReaders'
>;
const report = (lines: readonly string[]): PopupContent => ({
  kind: 'report',
  page: true,
  lines: lines.flatMap((line) => wrapPopupText(line)),
});
const list = (lead: string, rows: PopupListRow[]): PopupContent => ({ kind: 'list', lead, rows });
const counts = (status: Status) =>
  String(status.supported) + '/' + String(status.required) + ' supported';
const conclusion = (row: ComparisonRow) => (row.value === row.baseline ? 'equal' : 'different');
function rowLines(row: ComparisonRow) {
  return [
    row.section + ' / ' + row.member + ' · ' + row.version + ' · ' + row.unit,
    'Expected ' +
      String(row.baseline) +
      ' · Observed ' +
      String(row.value) +
      ' · ' +
      conclusion(row),
  ];
}
const localResult = (local: Local, max: number) => [
  'Local comparison · ' +
    String(local.rows.length) +
    ' supplied · ' +
    String(local.differences.length) +
    ' different',
  'Only these supplied versions were checked. Nothing sent.',
  ...local.rows.flatMap(rowLines),
  !local.rows.length
    ? 'Empty collection. No readers required.'
    : !max
      ? 'Independent readers are off for this chat.'
      : local.rows.length > max
        ? 'Independent readings are limited to ' + String(max) + ' rows.'
        : 'Review independent readings or close to keep this local.',
];

function reviewLines(plan: ComparisonPreview, repair: boolean) {
  const count = plan.rows.length;
  return [
    repair
      ? 'Approve one extra reader for ' + String(plan.replacement) + '?'
      : 'Request independent readings?',
    plan.provider + ' · ' + plan.model + ' · official connection · effort ' + plan.effort,
    String(count) +
      ' fresh readers · one row and one call each · up to ' +
      String(plan.residents) +
      ' at once',
    'Initial ceiling ' +
      formatUsdExact(plan.initial) +
      ' · ' +
      formatUsdExact(plan.perAttempt) +
      ' per call',
    ...(plan.replacement
      ? [
          'Only if ' +
            plan.replacement +
            ' explicitly reports a missing observation with known usage, read it once more.',
          'One extra call · ' +
            formatUsdExact(plan.perAttempt) +
            ' · combined ceiling ' +
            formatUsdExact(plan.initial + plan.perAttempt),
          repair
            ? 'Cancelling takes you back to the choices. Select initial readings only to skip this extra call.'
            : 'You will review the extra call separately before starting.',
        ]
      : ['No replacements. Missing or conflicting readings stay visible.']),
    'Readers compare the supplied integers. Each sees only its own row. No tools, follow-ups or sharing with chat.',
    'Results stay here. Costs stay in /cost. Close the chat or reach the deadline to discard live results.',
    'Up to ' +
      String(plan.attemptMs) +
      ' ms each · 5 minutes total from start. The clock runs during a pause.',
    'Approve by ' + formatTimestamp(plan.expires) + '.',
    ...plan.rows.flatMap(rowLines),
  ];
}

function choices(local: Local): PopupContent {
  return list('Independent readings · choose a plan to review', [
    {
      id: 'initial',
      label: 'Initial readings only',
      detail: 'No extra calls if an observation is missing.',
    },
    ...local.rows.map((row) => ({
      id: 'replace/' + row.member,
      label: 'Allow a second reading for ' + row.member,
      detail: 'Only for an explicit omission · separate approval',
    })),
    { id: 'close', label: 'Keep local only' },
  ]);
}
function cutoff(ms: number, timeOnly = false) {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return 'unknown';
  const iso = date.toISOString();
  return iso.slice(timeOnly ? iso.indexOf('T') + 1 : 0, -1).replace('T', ' ') + ' UTC';
}
function activityDetail(status: Status) {
  const check = status.check;
  if (check?.state === 'waiting')
    return (check.held ? 'Paused ' : 'Check ') + cutoff(check.until, true);
  if (status.checkUsage?.busy) return 'Stopping model check';
  if (check?.state === 'refused') return 'No send · inspect';
  if (status.checkUsage?.unconfirmed !== undefined) return 'Inspect check result';
  return (
    status.reason ?? (status.finished ? 'View results before expiry' : 'Inspect, pause or stop')
  );
}
export function comparisonRow(owner: Owner): PopupListRow {
  const status = owner.current?.inspect();
  return status
    ? {
        id: 'comparison',
        label: 'Independent readings · ' + counts(status),
        detail: activityDetail(status),
        enterVerb: 'inspect',
      }
    : {
        id: 'comparison',
        label: 'Compare supplied values',
        detail: 'Local checks · tables and queues',
        previewTitle: 'Compare supplied values',
        effect: 'Paste expected and observed integers to check them locally.',
        effectDetails: ['Type @help for local totals and queues.'],
        enterVerb: 'open',
      };
}
function checkLines(view: CheckPreview) {
  return [
    'One extra model check · ' +
      String(view.supported) +
      '/' +
      String(view.required) +
      ' supported',
    'Send ALL supplied rows, including gaps and disputes, to the chat model. No chat history, files or tools.',
    ...(view.supported < view.required
      ? [
          'Partial · approve this exact set only. Missing or disputed readings will stay unresolved.',
        ]
      : []),
    view.provider + ' · ' + view.model + ' · effort ' + view.effort,
    'Up to ' + formatUsdExact(view.ceiling) + ' more, even if the answer fails verification.',
    String(view.inputBound) +
      ' input and ' +
      String(view.output) +
      ' output tokens at most · 30 seconds.',
    'Approve before ' +
      cutoff(view.deadline - view.timeout) +
      '. Local inspection stays available if you decline.',
    ...view.exceptions.map((row) => 'Unresolved · ' + row),
    'Fixed instruction',
    view.instruction,
    'Exact data · join wrapped lines',
    view.user,
  ];
}
function checkAction(status: Status): PopupListRow | undefined {
  const check = status.check;
  if (!check) {
    const usage = status.checkUsage;
    if (!usage) return;
    if (usage.busy)
      return {
        id: 'checkInfo',
        label: 'Stopping model check',
        detail: 'Waiting for usage and release.',
      };
    if (usage.unconfirmed !== undefined)
      return {
        id: 'checkInfo',
        label: usage.unconfirmed ? 'Model check unconfirmed' : 'Model check ended',
        detail: usage.cost === undefined ? 'See /cost' : formatUsdExact(usage.cost),
      };
    return;
  }
  const price =
    'cost' in check && check.cost !== undefined ? formatUsdExact(check.cost) : 'See /cost';
  switch (check.state) {
    case 'available':
      return {
        id: 'check',
        label: 'Review one model check',
        detail: 'Share all rows · extra charge · review first',
      };
    case 'refused':
      return {
        id: 'check',
        label: 'No send · check options',
        detail: 'Check time, route and available budget.',
      };
    case 'waiting':
      return {
        id: 'cancelCheck',
        label: 'Stop model check',
        detail: check.held
          ? 'Paused · sent calls can still settle'
          : 'One check in progress · charges may apply',
      };
    case 'settling':
      return {
        id: 'checkInfo',
        label: 'Stopping model check',
        detail: 'Waiting for usage and release.',
      };
    case 'unconfirmed':
      return { id: 'checkInfo', label: 'Model check unconfirmed', detail: 'No repeat · ' + price };
    case 'unverified':
      return {
        id: 'checkInfo',
        label: 'Sent · reply unverified',
        detail: 'All rows handed off · ' + price,
      };
    case 'agrees':
      return {
        id: 'checkInfo',
        label: 'Model agrees · ' + counts(status),
        detail: 'All rows handed off · ' + price,
      };
  }
}
function progress(status: Status): PopupContent {
  const expired = !status.positions.length;
  const reviewLabel = () => {
    if (status.complete) return 'Verified';
    if (status.finished) return 'Partial';
    if (status.stopped) return 'Stopping';
    return 'In progress';
  };
  const label = reviewLabel();
  const rows: PopupListRow[] = [
    {
      id: 'overview',
      label: label + ' · ' + counts(status),
      detail: status.reason ?? 'View limits and cost · ' + String(status.active) + ' active',
    },
  ];
  // The coverage gap set also includes readers still in flight.
  // Lead with a settled exception and a checked difference, leaving
  // room for the local controls even on a very short terminal.
  const differences = new Set(status.differences);
  const issue = (state: string) => state === 'missing' || state === 'disputed';
  const firstGap = status.positions.find((job) => issue(job.state));
  const firstChange = status.positions.find((job) => differences.has(job.id));
  const position = (job: Status['positions'][number]) => ({
    id: 'row/' + job.id,
    label: job.id,
    detail: differences.has(job.id) ? 'Checked difference' : job.state,
    enterVerb: 'inspect',
  });
  if (firstGap) rows.push(position(firstGap));
  if (firstChange) rows.push(position(firstChange));
  const extra = checkAction(status);
  if (extra) rows.push(extra);
  if (status.check?.state === 'waiting') {
    const held = status.check.held;
    rows.push({
      id: held ? 'resume-check' : 'hold-check',
      deliberateEnter: true,
      label: held ? 'Resume model check spending' : 'Pause model check spending',
      detail: 'Unsent only · ' + cutoff(status.check.until, true),
    });
  }
  if (!status.finished && !status.stopped) {
    rows.push(
      {
        id: status.paused ? 'resume-starts' : 'starts',
        deliberateEnter: true,
        label: status.paused ? 'Resume new readers' : 'Pause new readers',
        detail: 'Started readers may still send.',
      },
      {
        id: status.held ? 'resume-spending' : 'spending',
        deliberateEnter: true,
        label: status.held ? 'Resume spending' : 'Pause spending',
        detail: 'Block unsent calls. Sent calls may still settle.',
      },
      { id: 'stop', label: 'Stop comparison', detail: 'Review cancellation before stopping.' },
    );
  }
  const rest: PopupListRow[] = [];
  for (const job of status.positions) {
    if (job === firstGap || job === firstChange) continue;
    (issue(job.state) || differences.has(job.id) ? rows : rest).push(position(job));
  }
  rows.push(...rest);
  if (status.finished && !status.checkUsage?.busy)
    rows.push({
      id: 'dismiss',
      label: expired ? 'Dismiss' : 'Discard results',
      detail: 'Costs remain in /cost.',
    });
  rows.push({
    id: 'close',
    label: 'Close',
    detail: status.finished
      ? 'Live results expire automatically.'
      : 'Work continues while this view is closed.',
  });
  return list(
    (status.reason ?? label) +
      ' · ' +
      'Readers ' +
      formatUsdExact(status.spent) +
      (status.uncertain ? ' recorded · usage unknown' : ' recorded'),
    rows,
  );
}
function overview(status: Status) {
  const check = checkAction(status);
  return report([
    ...(check
      ? [
          check.label,
          check.detail ?? '',
          ...(status.check?.state === 'waiting'
            ? ['Check ends by ' + cutoff(status.check.until) + ', including pauses.']
            : []),
          'Independent readings',
        ]
      : []),
    counts(status) +
      ' · ' +
      String(status.active) +
      ' active · ' +
      String(status.attempts) +
      ' attempts',
    'Readers recorded ' +
      formatUsdExact(status.spent) +
      (status.uncertain ? ' · usage unknown. Check /cost.' : ''),
    ...(status.observations
      ? [
          String(status.observations.verified) +
            '/' +
            String(status.observations.required) +
            ' verified observations · ' +
            String(status.observations.contributors) +
            ' contributing readers',
        ]
      : []),
    'Unclaimed allowance ' + formatUsdExact(status.remaining),
    'Expires ' + formatTimestamp(status.deadline) + ' including pauses.',
    ...(status.reason ? ['Status · ' + status.reason] : []),
    'Differences · ' + (status.differences.join(', ') || 'none verified'),
    'Disputes · ' + (status.disputes.join(', ') || 'none'),
    (status.finished ? 'Missing' : 'Awaiting evidence') +
      ' · ' +
      (status.gaps.join(', ') || 'none'),
    'No result is added to chat history. Closing the chat discards the live comparison.',
  ]);
}
function detail(run: ComparisonRun, member: string, status: Status) {
  const value = run.inspectRow(member);
  if (!value) return report(['This reading is no longer available.']);
  const reading = value.report?.observations?.[0];
  return report([
    counts(status) + (status.complete ? ' · complete' : ' · incomplete'),
    'Local comparison',
    ...rowLines(value.row),
    'Independent reading',
    reading
      ? reading.member +
        ' · ' +
        reading.version +
        ' · ' +
        String(reading.value) +
        ' ' +
        reading.unit +
        ' · ' +
        String(value.report?.verdict)
      : 'No verified observation.',
    ...status.history
      .filter((h) => h.lease.position === member)
      .map(
        (h) =>
          (h.lease.repair ? 'Replacement' : 'Initial') +
          ' · ' +
          h.state +
          ' · ' +
          (h.known ? formatUsdExact(h.cost) : 'usage unknown'),
      ),
  ]);
}
const entry = 0,
  localView = 1,
  plans = 2,
  initial = 3,
  extra = 4,
  live = 5,
  inspect = 6,
  stop = 7,
  dismiss = 8,
  check = 9,
  cancelCheck = 10;
function decision(name: string, back: number, verb: string): PopupStep {
  return {
    name,
    back,
    content: report([]),
    holds: 'chord',
    chordOnDemand: true,
    chord: { verb, deny: 'cancel', disarmOnResize: true },
    enter: 'confirm',
  };
}

function setReaderHold(child: PopupContext, active: ComparisonRun, status: Status, id: string) {
  if (status.finished) return child.notify('The readers have finished.');
  const mode = id === 'starts' || id === 'resume-starts' ? 'starts' : 'spending';
  const pause = id === mode;
  if ((mode === 'starts' ? status.paused : status.held) === pause)
    return child.notify('The hold changed. Review the current action.');
  if (!active.hold(mode, pause)) child.notify('The comparison has ended.');
}

const entryHelp = [
  'Paste a table or type one row. Hidden until checked locally.',
  'Type @help for local totals and queues.',
  'section member version unit expected observed',
  'Example · api latency v1 ms 40 43',
  'Use lowercase names and whole numbers. One row per line, up to 200. Use [] for no rows.',
  'Review the local comparison before sharing any rows.',
];

export function openComparison(
  parent: PopupContext,
  origin: PopupSpec['origin'],
  owner: Owner,
  idle: () => boolean,
) {
  let run = owner.current;
  let unsubscribe: (() => void) | undefined;
  let visibility: ReturnType<typeof setInterval> | undefined;
  let cleared = false;
  let rootVisible = false;
  const rootCurrent = (active: ComparisonRun) =>
    !rootVisible || active.check?.authorized() === true;
  let text = '';
  let local: Local | undefined;
  let plan: ComparisonPreview | undefined;
  let ticket: ComparisonReplacement | undefined;
  let selected: string | undefined;
  let reviewed: CheckPreview | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clean = () => {
    clearTimeout(timer);
    plan = undefined;
    ticket = undefined;
    run?.check?.discard();
    reviewed = undefined;
    owner.discard();
  };
  const spec: PopupSpec = {
    id: 'activity-comparison',
    title: 'Compare supplied values',
    rail: 'path',
    origin,
    initialStep: run ? live : entry,
    steps: [
      {
        name: 'Supply rows',
        content: report(entryHelp),
        textEntry: true,
        holds: 'secret',
        privateTable: true,
        entryLabel: 'Rows',
        filter: true,
        deliberateEnter: true,
        enter: 'compare',
      },
      { name: 'Local result', content: report([]), enter: 'options' },
      { name: 'Readings', content: report([]), enter: 'review' },
      decision('Review group', plans, 'approve'),
      decision('Extra call', plans, 'start'),
      {
        name: 'Readings',
        content: report([]),
        back: 'close',
        exitVerb: 'close',
        enter: 'select',
      },
      { name: 'Evidence', content: report([]), back: live },
      decision('Stop', live, 'stop'),
      decision('Discard', live, 'discard'),
      decision('Review model check', live, 'send'),
      decision('Stop model check', live, 'stop'),
    ],
  };
  const show = (child: PopupContext, index: number, content: PopupContent) => {
    child.setContent(index, content, undefined, spec.steps[index]?.enter);
    child.goToStep(index);
  };
  const observe = (child: PopupContext, active: ComparisonRun) => {
    let announced = false;
    let checking = false;
    const update = () => {
      if (child.signal.aborted) return;
      const status = active.inspect();
      const step = child.stepIndex();
      const lostRoot = rootVisible && !status.check;
      // Keep the visibility guard active while each setContent publishes
      // synchronously. No subscriber may see a retired preview or verdict.
      const inspection = () => {
        if (!status.positions.length) return report(['This reading is no longer available.']);
        if (selected) return detail(active, selected, status);
        return overview(status);
      };
      if (lostRoot) {
        child.discardNotices();
        clean();
        child.setContent(check, report([]));
        child.setContent(cancelCheck, report([]));
        // A temporary empty report also discards the scroll offset.
        child.setContent(inspect, step === inspect ? inspection() : report([]));
        // Scrub in place so an authorized reading retains its row.
        child.setContent(live, progress(status));
      }
      rootVisible = !!status.check;
      // Refresh on return from a decision. Off-screen updates must
      // neither reset its dwell nor retain evidence past withdrawal.
      if (!status.positions.length && !cleared) {
        clearInterval(visibility);
        selected = undefined;
        reviewed = undefined;
        for (const index of [check, inspect, cancelCheck, stop])
          child.setContent(index, report([]));
        child.setContent(live, report([]));
        cleared = true;
      }
      if (step === live || lostRoot || !status.positions.length)
        // Re-publish after the guard opens. The identical scrub above was
        // intentionally hidden from subscribers while authority changed.
        child.setContent(live, progress(status), undefined, lostRoot ? 'select' : undefined);
      const result = status.check?.state;
      const wasChecking = checking;
      checking = result === 'waiting' || result === 'settling';
      if (step === stop && !cleared && (status.finished || status.stopped)) {
        child.setContent(stop, report([]));
        child.setContent(live, progress(status));
        child.goToStep(live);
        child.notify(
          status.finished ? 'Readers finished. Inspect the results.' : 'Stopping readers.',
        );
      }
      if (step === cancelCheck && result && result !== 'waiting') {
        child.setContent(cancelCheck, report([]));
        child.setContent(live, progress(status));
        child.goToStep(live);
      }
      if (
        wasChecking &&
        result &&
        !checking &&
        (child.stepIndex() === live || child.stepIndex() === inspect)
      )
        child.notify('Model check finished. Inspect the result.');
      if (announced && !status.differences.length) {
        child.discardNotices();
        announced = false;
      }
      if (!announced && status.differences.length && (step === live || step === inspect)) {
        announced = true;
        child.notify('Checked difference available.');
      }
      if ((cleared && step === stop) || ((cleared || lostRoot) && step === cancelCheck)) {
        child.goToStep(live);
        child.notify(
          cleared
            ? 'The readings are no longer available.'
            : 'The model check is no longer available.',
        );
      }
      if (child.stepIndex() === check && !status.check) {
        clean();
        child.setContent(check, report([]));
        child.goToStep(live);
        child.notify('Review expired. Nothing sent.');
      }
      if (child.stepIndex() === inspect && (!lostRoot || cleared))
        child.setContent(inspect, inspection());
    };
    visibility = setInterval(() => {
      if (owner.current !== active) child.close('The comparison changed.');
      else if ((!active.available() && !cleared) || !rootCurrent(active)) update();
    }, 1000);
    visibility.unref?.();
    unsubscribe = active.subscribeDisplay(update);
    update();
  };
  const clearInputs = (child: PopupContext) => {
    text = '';
    local = undefined;
    for (const index of [localView, plans, initial, extra]) child.setContent(index, report([]));
  };
  const started = (child: PopupContext, active?: ComparisonRun) => {
    clean();
    if (!active) return child.close('The review expired or changed. Nothing started.');
    run = active;
    clearInputs(child);
    child.goToStep(live);
    observe(child, active);
  };
  const openPlan = (child: PopupContext, replacement?: string) => {
    clean();
    if (!idle() || child.activityIdle?.() === false)
      return child.notify('Wait for the current turn to finish.');
    const view = owner.review(text, replacement);
    if (typeof view === 'string') return child.notify(view);
    plan = view;
    show(child, initial, report(reviewLines(view, false)));
    timer = setTimeout(() => child.close('Review expired. Nothing sent.'), 300000);
    timer.unref?.();
  };

  function readComparison(child: PopupContext, input: string | undefined) {
    const answer = checkDeclaredTable(input ?? '') ?? compareSupplied(input ?? '');
    if (!answer.ok) {
      child.setContent(
        entry,
        report([answer.reason, 'Paste the complete table again. Nothing sent.', ...entryHelp]),
      );
      return;
    }
    if ('lines' in answer) {
      child.setContent(localView, report(answer.lines), undefined, 'close');
      child.goToStep(localView);
      return;
    }
    text = input ?? '';
    local = answer;
    const max = owner.maxReaders;
    child.setContent(
      localView,
      report(localResult(answer, max)),
      undefined,
      answer.rows.length && answer.rows.length <= max ? 'options' : 'close',
    );
    child.goToStep(localView);
  }

  function reviewCheck(child: PopupContext, checkOwner: NonNullable<ComparisonRun['check']>) {
    if (!idle() || child.activityIdle?.() === false)
      return child.notify('Wait for the current turn to finish.');
    const proposal = checkOwner.preview();
    if (typeof proposal === 'string') return child.notify(proposal);
    reviewed = proposal;
    return show(child, check, report(checkLines(proposal)));
  }

  function inspectLive(child: PopupContext, active: ComparisonRun, id: string | undefined) {
    const status = active.inspect();

    if (
      id === 'starts' ||
      id === 'spending' ||
      id === 'resume-starts' ||
      id === 'resume-spending'
    ) {
      return setReaderHold(child, active, status, id);
    }
    if (id === 'hold-check' || id === 'resume-check') {
      const pause = id === 'hold-check';
      if (
        status.check?.state !== 'waiting' ||
        status.check.held === pause ||
        !active.hold('spending', pause)
      )
        child.notify('The model check changed. Inspect the result.');
      return;
    }
    if (id === 'check' && active.check) return reviewCheck(child, active.check);
    if (id === 'cancelCheck')
      return show(
        child,
        cancelCheck,
        report([
          'Stop the extra model check? Sent calls may still incur charges. The readings remain available.',
        ]),
      );
    if (id === 'stop')
      return show(
        child,
        stop,
        report([
          'Stop all outstanding readers?',
          'Cancel active calls and release unused funds. Sent requests can still incur charges. Verified results remain until expiry.',
        ]),
      );
    if (id === 'dismiss' && status.finished)
      return show(
        child,
        dismiss,
        report([
          'Discard this comparison and all its live results?',
          'You cannot reopen these readings. Charges stay in /cost.',
        ]),
      );
    if (id === 'overview' || id === 'checkInfo' || id?.startsWith('row/')) {
      selected = id.startsWith('row/') ? id.slice(4) : undefined;
      return show(child, inspect, selected ? detail(active, selected, status) : overview(status));
    }
    return child.close();
  }

  const decisionPrompt = (step: number) => {
    if (step === check && reviewed)
      return (
        'Send all ' +
        String(reviewed.required) +
        ' rows with ' +
        String(reviewed.supported) +
        ' supported? Up to ' +
        formatUsdExact(reviewed.ceiling) +
        ' extra.'
      );
    if (step === cancelCheck) return 'Stop this model check?';
    if (step === dismiss) return 'Discard live results?';
    if (step === stop) return 'Stop all remaining readers?';
    if (step === extra && plan)
      return 'Start with one optional replacement for ' + String(plan.replacement) + '?';
    if (plan?.replacement) return 'Approve initial calls and review the extra call?';
    return 'Start the reviewed readers?';
  };

  function confirmComparison(child: PopupContext, step: number) {
    if (!child.reportRead()) return child.notify('Read the complete decision before confirming.');
    const prompt = decisionPrompt(step);
    child.discardNotices();
    child.setContent(step, report([prompt]), [], false);
    if (!child.armReviewedChord()) child.close('No action taken.');
  }

  const result = parent.openChild(spec, {
    stillVisible: () =>
      !run || (owner.current === run && (cleared || run.available()) && rootCurrent(run)),
    enter: (child, row, input) => {
      const step = child.stepIndex();
      if (step === entry) {
        return readComparison(child, input);
      }
      if (step === localView) {
        if (!local) return child.close();
        if (!local.rows.length || local.rows.length > owner.maxReaders) return child.close();
        return show(child, plans, choices(local));
      }
      if (step === plans && local) {
        if (row?.id === 'initial') return openPlan(child);
        if (row?.id.startsWith('replace/')) return openPlan(child, row.id.slice(8));
        return child.close();
      }
      if (step === live && run && owner.current === run) {
        return inspectLive(child, run, row?.id);
      }
      if (
        step === initial ||
        step === extra ||
        step === stop ||
        step === dismiss ||
        step === check ||
        step === cancelCheck
      ) {
        return confirmComparison(child, step);
      }
    },
    chord: (child) => {
      const step = child.stepIndex();
      if (!child.reportRead()) return child.close('Review changed. No action taken.');
      if (run && owner.current === run) {
        if (step === check) {
          const approved = reviewed;
          reviewed = undefined;
          child.setContent(check, report([]));
          child.setContent(live, progress(run.inspect()));
          child.goToStep(live);
          if (
            !approved ||
            !idle() ||
            child.activityIdle?.() === false ||
            !run.check?.confirm(approved)
          ) {
            run.check?.discard();
            child.notify('Review changed. No model check started.');
          }
        } else if (step === cancelCheck) {
          run.check?.stop();
          child.setContent(live, progress(run.inspect()));
          child.goToStep(live);
        } else if (step === stop) {
          run.stop();
          child.setContent(live, progress(run.inspect()));
          child.goToStep(live);
        } else if (step === dismiss) {
          unsubscribe?.();
          const removed = owner.dismiss(run.operation);
          child.close(removed ? 'Comparison discarded.' : 'The comparison changed.');
        }
        return;
      }
      if (!plan || !idle() || child.activityIdle?.() === false)
        return child.close('The chat changed. Nothing started.');
      if (step === initial) {
        const choice = owner.confirm(plan);
        if (!choice || choice instanceof ComparisonRun) return started(child, choice);
        ticket = choice;
        return show(child, extra, report(reviewLines(plan, true)));
      }
      if (step === extra && ticket) started(child, owner.decide(ticket, true));
    },
    stepChanged: (_child, from, to) => {
      if (from === inspect) {
        selected = undefined;
        _child.setContent(inspect, report([]));
      }
      if (to === live && run) _child.setContent(live, progress(run.inspect()));
      if (from === initial || from === extra || from === check) clean();
      if (to === entry) clearInputs(_child);
    },
    chordDenied: (child) => child.notify('Cancelled. No action taken.'),
    closed: () => {
      clearInterval(visibility);
      clean();
      unsubscribe?.();
    },
  });
  if (result.opened && run) observe(result.context, run);
}
