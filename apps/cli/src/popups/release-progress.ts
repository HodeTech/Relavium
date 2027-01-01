/** ADR-0291. Both hosts display the same complete, revisioned local
 * snapshot. A skipped update never requires a model turn. */
import type { ReleaseRun } from '../chat/release-run.js';
import { formatUsdExact } from '../render/notation.js';
import type { PopupListRow } from './frame-model.js';

export type ReleaseStatus = ReturnType<ReleaseRun['inspect']>;
type Reading = ReleaseStatus['history'][number];
const disputeLabels = {
  reads: 'Invalid or repeated read',
  report: 'Missing or invalid reader report',
  observations: 'Reported values or identities conflict with the originals',
  coverage: 'Incomplete or inconsistent coverage',
  verdict: 'Verdict conflicts with the first two values',
} as const;
function activeLimit(ms?: number) {
  return ms === undefined ? '' : ' · active limit ' + ms + ' ms';
}
function disputeLabel(row: Reading) {
  const reason = row.settlement?.dispute;
  if (!reason) return row.state;
  if (row.settlement?.missing.length === 1) {
    if (reason === 'verdict') return 'One read missing · expected an incomplete verdict';
    if (reason === 'coverage') return 'Reported gap does not match the missing read';
  }
  return disputeLabels[reason];
}
const gap = (row: Reading) =>
  row.current && ['missing', 'disputed', 'uncertain'].includes(row.state);
const finding = (row: Reading) =>
  row.current && row.role === 'recheck' && row.state === 'different';
function priorStatus(row: Reading) {
  if (row.displaced) return ' · no longer selected';
  return row.current ? '' : ' · replaced';
}
function priority(row: Reading) {
  if (gap(row)) return 0;
  return finding(row) ? 1 : 2;
}

export function repairLabel(s: ReleaseStatus) {
  return s.missing.length === 1
    ? 'Review one replacement'
    : 'Review ' + s.missing.length + ' replacements';
}
const repairReasons = {
  disputed: 'Disputed evidence needs inspection. A new reading cannot resolve it.',
  capacity: 'The replacements and remaining checks would exceed 201 starts.',
  limit: 'More than four readings are missing. Inspect the partial results.',
  used: 'The replacement round is spent. Inspect the remaining gaps.',
};

function nextStep(s: ReleaseStatus, first: Reading | undefined, critical: Reading | undefined) {
  if (s.unknownExposure) return 'Check /cost. Do not retry.';
  if (s.storageFailed) return 'Inspect committed results';
  if (s.reason) {
    if (s.running) return 'Wait for settlement';
    return 'Inspect the stopped work';
  }
  if (s.repairExpired) return 'Too late for a replacement';
  if (s.canRepair && !s.busy) return repairLabel(s);
  if (first) return 'Inspect the gap';
  if (s.complete) return 'Inspect the verified release';
  if (s.partialAccepted) return 'Inspect accepted omissions';
  if (s.spendingHeld || s.startsHeld) return 'Review holds';
  if (s.uncovered.length && !s.busy) return 'Review a partial answer';
  if (critical) return 'Inspect a checked difference';
  return 'Inspect progress';
}

function findingRows(
  s: ReleaseStatus,
  first: Reading | undefined,
  critical: Reading | undefined,
  confirmed: Reading | false | undefined,
  affected: number,
) {
  const failedReads = first?.settlement?.missing ?? [];
  const rows: PopupListRow[] = [];
  if (first)
    rows.push({
      id: 'gap/' + first.attempt,
      label:
        'Gap · section #' +
        (1 + s.sections.findIndex((row) => row.section === first.section)) +
        ' · attempt ' +
        first.attempt,
      detail:
        (failedReads.length
          ? (first.state === 'disputed' ? 'Disputed · ' : '') +
            'Missing read ' +
            first.firstMissingRead +
            ' · ' +
            failedReads[0] +
            (first.settlement?.dispute ? ' · ' + disputeLabel(first) : '')
          : disputeLabel(first)) +
        ' · ' +
        affected +
        ' affected',
    });
  if (critical)
    rows.push({
      id: 'finding/' + critical.attempt,
      label: 'Checked difference · ' + critical.subject,
      detail: critical.section + ' · inspect original values',
    });
  if (confirmed)
    rows.push({
      id: 'finding/' + confirmed.attempt,
      label: 'Confirmed test difference',
      detail: 'Two independent readings · inspect original values',
    });
  return rows;
}

export function releaseProgress(s: ReleaseStatus) {
  const ordered = s.history.toSorted((a, b) => priority(a) - priority(b) || a.attempt - b.attempt);
  const first = ordered.find(gap);
  const gaps = ordered.filter(gap);
  const critical = ordered.find(finding);
  const confirmed = s.testDifference && ordered.find((r) => r.current && r.role === 'blind');
  const spare = s.ceiling - s.attempts;
  const extra = s.missing.length;
  const needed = spare + extra;
  const affected = gaps.reduce((sum, r) => sum + r.affected, 0);
  const next = nextStep(s, first, critical);
  const lead =
    s.verified +
    '/' +
    s.required +
    ' verified · ' +
    s.running +
    ' running · ' +
    s.unassigned +
    ' undecided';
  const spending =
    formatUsdExact(s.microcents) +
    (s.unknownExposure ? ' known · ' : ' settled · ') +
    (s.unknownExposure
      ? 'unknown exposure'
      : 'up to ' + formatUsdExact(s.remainingExposure) + ' open');
  const rows = findingRows(s, first, critical, confirmed, affected);
  const counts =
    s.attempts +
    '/' +
    s.ceiling +
    ' starts · ' +
    s.requests +
    (s.unknownExposure ? ' calls recorded · settlement uncertain' : ' settled calls');
  const compact = s.unknownExposure ? 'Recorded calls ' + s.requests : counts;
  const summary = [{ id: 'cost', label: spending, detail: compact }, ...rows];
  const detail = [
    'Review ' + s.operation + ' · revision ' + s.revision,
    lead,
    next,
    ...(s.unknownExposure
      ? [
          'The total may increase. Check provider usage for unresolved calls.',
          'Do not repeat a request until you know its outcome.',
        ]
      : []),
    ...s.pendingReaders.map(
      (reader) =>
        'Reader ' +
        reader.assignment +
        ' · ' +
        (reader.stopping ? 'stop requested · ' : '') +
        reader.phase +
        ' ' +
        reader.phaseMs +
        ' ms · total ' +
        reader.elapsedMs +
        ' ms' +
        activeLimit(reader.allowanceMs),
    ),
    'Original plan · ' +
      (s.primary - (s.testsAdded ? 2 : 0)) +
      ' fixed and up to ' +
      s.conditional +
      ' conditional positions',
    ...(s.testReserve
      ? [
          'Pause new readers to add tests. ' +
            formatUsdExact(s.testReserve) +
            ' held until the option closes.',
        ]
      : []),
    ...(s.testsAdded ? ['Two test readings added. Both are required.'] : []),
    ...(s.testDifference ? ['Two independent test readings confirm a difference.'] : []),
    'Current requirement · ' +
      s.primary +
      ' fixed + ' +
      s.differences.length +
      ' extra. Each original comparison difference adds one required check.',
    'Elapsed · ' + Math.floor(s.elapsedMs / 1000) + ' s · completion estimate unavailable',
    spending,
    counts,
    s.running + ' active · sections waiting ' + s.waiting.length + ' · blocked ' + s.blocked.length,
    'Gaps ' +
      gaps.length +
      ' · disputed ' +
      gaps.filter((r) => r.state === 'disputed').length +
      ' · affected positions ' +
      affected,
    ...(s.repairBlock ? [repairReasons[s.repairBlock]] : []),
    ...(s.canRepair
      ? [
          needed +
            ' further starts at most · ' +
            spare +
            ' available · short by ' +
            Math.max(0, needed - spare),
          'Start limit · ' + s.ceiling + ' now · ' + (s.ceiling + extra) + ' proposed',
          (extra === 1 ? 'One extra start adds up to ' : extra + ' extra starts add up to ') +
            formatUsdExact(s.perReader * extra) +
            ' to the limit.',
          (extra === 1 ? 'Replacement' : 'Replacements') +
            ' and remaining work together · up to ' +
            formatUsdExact(s.perReader * needed),
          ...(s.unassigned ? ['Conditional checks awaiting selection · ' + s.unassigned] : []),
        ]
      : []),
  ];
  const attempts = ordered.map((row) => ({
    id: 'read/' + row.attempt,
    label: 'Attempt ' + row.attempt + ' · ' + row.section + ' · ' + row.subject,
    detail: row.role + ' · ' + row.state + priorStatus(row),
  }));
  return { lead, summary, ordered, detail, attempts, next, needed, spare };
}

export function releaseAttempt(
  s: ReleaseStatus,
  n: number,
  timing: ReturnType<ReleaseRun['timing']> = [],
) {
  const row = s.history.find((r) => r.attempt === n);
  if (!row) return;
  const m = row.settlement;
  return [
    ...(s.unknownExposure ? ['Review cost uncertain. Check /cost and provider usage.'] : []),
    row.section + ' · ' + row.subject + ' · ' + row.role + ' · ' + row.state,
    'Attempt ' +
      row.attempt +
      ' · generation ' +
      row.generation +
      ' · occurrence ' +
      row.occurrence +
      priorStatus(row),
    s.provider + ' / ' + s.model + ' · ' + s.effort + ' effort',
    'One read_file call reads five supplied originals. Compare the first two integers. No other tool or skill.',
    m
      ? (m.requests ?? 'Unknown') +
        ' requests · ' +
        (m.microcents === undefined ? 'cost unresolved' : formatUsdExact(m.microcents)) +
        (row.state === 'uncertain' ? ' known · unknown exposure' : '')
      : 'Active reader. Sent requests can still incur charges.',
    ...(m?.dispute ? [disputeLabel(row)] : []),
    ...(m?.missing.length ? ['Missing · ' + m.missing.join(', ')] : []),
    ...(gap(row)
      ? ['Affects ' + row.affected + ' positions. The gap cannot support a complete answer.']
      : []),
    ...timing.map(
      ({ phase, at, allowanceMs }) => '+' + at + ' ms · ' + phase + activeLimit(allowanceMs),
    ),
  ];
}
