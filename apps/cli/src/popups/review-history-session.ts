import { isDeepStrictEqual } from 'node:util';
import { recoveryHistory } from '../chat/review-recovery.js';
import type { ReleaseHost } from '../chat/release-host.js';
import { formatTimestamp, formatUsdExact } from '../render/notation.js';
import type { PopupContent, PopupListRow } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupSpec } from './popup-reducer.js';
import { wrapPopupText } from './popup-text.js';

const report = (lines: string[]): PopupContent => ({
  kind: 'report',
  page: true,
  lines: lines.flatMap((line) => wrapPopupText(line)),
});
type History = ReturnType<typeof recoveryHistory>;
type Group = ReturnType<History['list']>[number];
type Review = ReturnType<History['inspect']>;
function overview(review: Review): PopupContent {
  const { report: r, cost, uncertain, attempts, expiresAt } = review;
  const rows: PopupListRow[] = [
    {
      id: 'summary',
      label: 'Historical coverage',
      detail: r.supported + ' supported · ' + r.observations + ' observations',
    },
    { id: 'remove', label: 'Remove this review', detail: 'Keeps usage records' },
  ];
  for (const result of r.results)
    rows.push({
      id: 'item/' + result.position,
      label: 'Position ' + result.position,
      detail: result.state,
    });
  return {
    kind: 'list',
    lead:
      attempts +
      ' attempts · ' +
      formatUsdExact(cost) +
      (uncertain ? ' · ' + uncertain + ' unresolved' : '') +
      ' · expires ' +
      formatTimestamp(expiresAt),
    rows,
  };
}
export function openReviewHistory(
  parent: PopupContext,
  origin: PopupSpec['origin'],
  owner: ReleaseHost,
) {
  const storage = owner.storage;
  if (!storage)
    return parent.notify('Review history is unavailable. Check access to this chat and project.');
  const history = recoveryHistory(storage.db, storage.access);
  let after: string | undefined;
  let list: Group[];
  let more: string | undefined;
  try {
    ({ entries: list, next: more } = history.page());
  } catch {
    return parent.notify('Review history is unavailable. Check access to this chat and project.');
  }
  if (!list.length && !more) return parent.notify('No saved reviews are available for this chat.');
  const choices = (): PopupContent => {
    const rows: PopupListRow[] = list.map((e) => ({
      id: e.key.operation,
      label: formatTimestamp(e.admittedAt) + ' · ' + e.positions + ' positions',
      detail: 'Review ' + e.key.operation,
    }));
    if (more) rows.push({ id: 'more', label: 'More reviews' });
    if (after) rows.push({ id: 'first', label: 'First page' });
    return { kind: 'list', lead: 'Local inspection only. Opening a review starts no work.', rows };
  };
  const spec: PopupSpec = {
    id: 'review-history',
    origin,
    title: 'Saved reviews',
    steps: [
      { name: 'Reviews', content: choices(), enter: 'open' },
      {
        name: 'Positions',
        content: report([]),
        enter: 'open',
        controls: [{ key: 'd', verb: 'remove', firstPressOnly: true }],
      },
      { name: 'Evidence', content: report([]), back: 1 },
      {
        name: 'Remove',
        content: report([]),
        back: 1,
        holds: 'chord',
        chordOnDemand: true,
        chord: { verb: 'confirm', deny: 'cancel', disarmOnResize: true },
        enter: 'review',
      },
    ],
  };
  let selected: { entry: Group; review: Review } | undefined;
  let removal: { positions: readonly number[] | undefined } | undefined;
  const timers = new Set<ReturnType<typeof setInterval>>();
  const current = () => {
    if (!selected) return isDeepStrictEqual({ entries: list, next: more }, history.page(after));
    if (selected.review.unchanged()) return true;
    const fresh = history.inspect(selected.entry.key);
    if (
      fresh.policy !== selected.review.policy ||
      fresh.revision !== selected.review.revision ||
      !isDeepStrictEqual(fresh.report, selected.review.report)
    )
      return false;
    selected.review = fresh;
    return true;
  };
  const unavailable = 'The saved review changed or is no longer available.';
  function remove(child: PopupContext, position?: number) {
    if (!selected || child.stepIndex() !== 1) return;
    if (owner.current) return child.notify('Close the live review before removing saved results.');
    const { entry, review } = selected;
    if (position && review.report.results[position - 1]?.state === 'withdrawn')
      return child.notify('This position was already removed.');
    const positions = position ? review.affected(position) : undefined;
    removal = { positions };
    child.setContent(
      3,
      report([
        'Review ' + entry.key.operation + ' · ' + formatTimestamp(entry.admittedAt),
        positions
          ? 'Remove these positions and their readings? ' + positions.join(', ')
          : 'Remove all ' + entry.positions + ' positions and their readings?',
        'This is permanent. Usage and uncertain charges stay in chat history. Other reviews are unchanged.',
      ]),
    );
    child.goToStep(3);
  }
  const result = parent.openChild(spec, {
    control: (child, key, row) => {
      if (key !== 'd' || child.stepIndex() !== 1) return;
      if (!row?.id.startsWith('item/')) return child.notify('Select a position to remove.');
      try {
        remove(child, Number(row.id.slice(5)));
      } catch {
        child.notify('Check access to the selected position and its dependants.');
      }
    },
    stillVisible: current,
    enter: (child, row) => {
      try {
        if (child.stepIndex() === 3) {
          if (!child.reportRead())
            return child.notify('Read the removal details before confirming.');
          child.setContent(3, report(['Remove the reviewed evidence permanently?']), [], false);
          if (!child.armReviewedChord()) child.close('Nothing removed.');
          return;
        }
        if (!row) return;
        if (child.stepIndex() === 0) {
          if (row.id === 'more' || row.id === 'first') {
            const cursor = row.id === 'more' ? more : undefined;
            const next = history.page(cursor);
            if (!next.entries.length && !next.next) return child.notify('No more saved reviews.');
            after = cursor;
            list = next.entries;
            more = next.next;
            child.setContent(0, choices());
            return;
          }
          const entry = list.find((e) => e.key.operation === row.id);
          if (!entry) return child.close(unavailable);
          const review = history.inspect(entry.key);
          selected = { entry, review };
          child.setContent(1, overview(review));
          child.goToStep(1);
          return;
        }
        if (!selected || child.stepIndex() !== 1) return;
        const { review } = selected;
        if (row.id === 'remove') return remove(child);
        const r = review.report;
        if (row.id === 'summary') {
          child.setContent(
            2,
            report([
              'Saved observations only. This review cannot resume or establish current source versions.',
              r.supported +
                ' supported · ' +
                r.observations +
                ' observations · ' +
                (r.complete ? 'complete' : 'incomplete'),
              'Outstanding checks · ' + (r.unchecked.join(', ') || 'none'),
              'Recorded cost · ' +
                formatUsdExact(review.cost) +
                ' · ' +
                review.uncertain +
                ' unresolved attempts',
              ...(review.uncertain
                ? [
                    'Usage · ' +
                      review.exposure.pending +
                      ' pending · ' +
                      review.exposure.unknown +
                      ' unknown · ' +
                      review.exposure.unpriced +
                      ' unpriced calls',
                    'Attempts without a usage record · ' + review.exposure.unlinked,
                    'Check /cost and provider usage. Do not resend to resolve a missing receipt.',
                  ]
                : []),
              'Available until ' + formatTimestamp(review.expiresAt),
            ]),
          );
        } else {
          const n = Number(row.id.slice(5));
          const capture = review.evidence(n);
          const lines = ['Position ' + n + ' · ' + r.results[n - 1]?.state];
          if (capture)
            lines.push(
              'Attempt ' +
                capture.attempt +
                ' · revision ' +
                capture.revision +
                ' · ' +
                capture.verdict,
              ...capture.observations.map(
                (o) => o.member + '@' + o.version + ' · ' + o.value + ' ' + o.unit,
              ),
            );
          else lines.push('No current verified reading is available.');
          child.setContent(2, report(lines));
        }
        child.goToStep(2);
      } catch {
        child.close(unavailable);
      }
    },
    stepChanged: (child, from, to) => {
      if (from === 2) child.setContent(2, report([]));
      if (from === 3) {
        removal = undefined;
        child.setContent(3, report([]));
      }
      if (to === 0) {
        selected = undefined;
        child.setContent(1, report([]));
      }
    },
    chord: (child) => {
      try {
        if (
          !selected ||
          !removal ||
          child.stepIndex() !== 3 ||
          !child.reportRead() ||
          owner.current
        )
          return child.close('Nothing removed.');
        const removed = history.remove(
          selected.entry.key,
          selected.review.revision,
          removal.positions,
          current,
        );
        child.close(removed ? 'Saved evidence removed. Usage retained.' : 'Nothing removed.');
      } catch {
        child.close(unavailable);
      }
    },
    chordDenied: (child) => child.notify('Nothing removed.'),
    closed: () => {
      for (const timer of timers) clearInterval(timer);
      timers.clear();
      selected = undefined;
      removal = undefined;
      list = [];
    },
  });
  if (!result.opened || result.context.signal.aborted) return;
  const timer = setInterval(() => {
    try {
      if (current()) return;
    } catch {
      /* Close the entire cached view. */
    }
    result.context.close(unavailable);
  }, 1000);
  timers.add(timer);
  timer.unref?.();
}
