/** Interactive chat only. The parent report's catalog and clipboard never supply a grant (ADR-0222). */
import { CHORD_REFUSAL_PHRASE } from './chord-refusal.js';
import type { PopupContent } from './frame-model.js';
import type { PopupContext } from './popup-host.js';
import type { PopupControl } from './popup-reducer.js';
import { scrubPopupText, wrapHanging, wrapPopupText } from './popup-text.js';
import { macrotask, startPopupWork } from './popup-work.js';
import {
  WORKFLOW_NAME_LIMITS as limits,
  type ReportOpenRequest,
  type WorkflowNamesPort,
  type WorkflowNamesReview,
} from './report-port.js';

export const SHARE_NAMES: PopupControl = {
  key: 's',
  verb: 'Share workflow names with this chat',
  short: 'share names',
  firstPressOnly: true,
};

const CHOOSE = 0;
const REVIEW = 1;
const DONE = 2;
const LOADING: PopupContent = { kind: 'loading', what: 'Checking eligible workflow names' };
const UNAVAILABLE: PopupContent = {
  kind: 'error',
  what: 'Workflow name sharing is unavailable.',
  next: 'Reopen /workflows to check again.',
};

// A scrub that changes an identifier would make the review ambiguous.
function exact(view: WorkflowNamesReview): boolean {
  const { destination, names, selected } = view;
  if (
    destination.length > limits.destination ||
    !destination.trim() ||
    scrubPopupText(destination) !== destination ||
    names.length > limits.names ||
    selected.length > limits.selected
  )
    return false;
  const eligible = new Set(names);
  return (
    eligible.size === names.length &&
    new Set(selected).size === selected.length &&
    (view.unavailable ? names.length === 0 : selected.every((name) => eligible.has(name))) &&
    [...names, ...selected].every(
      (name) =>
        name.length <= limits.slug &&
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name) &&
        scrubPopupText(name) === name,
    )
  );
}

function reviewLines(view: WorkflowNamesReview, chosen: readonly string[]): string[] {
  const withdrawn = view.selected.filter((name) => !chosen.includes(name));
  return [
    ...wrapHanging(`Receiver · ${view.destination}`),
    ...wrapPopupText(
      'The model can request these names in this project and chat only. Launch still needs separate confirmation.',
    ),
    ...wrapPopupText(
      'Withdrawal stops future listings. Names already seen may remain in chat history.',
    ),
    '',
    `Shared after confirmation · ${chosen.length}`,
    ...chosen.flatMap((name) => wrapHanging(`  ${name}`)),
    `Withdraw · ${withdrawn.length}`,
    ...withdrawn.flatMap((name) => wrapHanging(`  ${name}`)),
  ];
}

export function openWorkflowNames(
  parent: PopupContext,
  request: ReportOpenRequest,
  port: WorkflowNamesPort,
): void {
  const owner = request.port.workOwner;
  const pause = request.yieldToLoop ?? macrotask;
  let view: WorkflowNamesReview | undefined;
  const selected = new Set<string>();
  let pending: readonly string[] | undefined;

  function list(context: PopupContext, review: WorkflowNamesReview) {
    const changed =
      review.selected.length !== selected.size ||
      review.selected.some((name) => !selected.has(name));
    context.setContent(
      CHOOSE,
      {
        kind: 'list',
        page: true,
        lead: `${selected.size} of ${limits.selected} selected. Changes take effect after confirmation.`,
        rows: review.names.map((name) => ({
          id: name,
          label: name,
          tag: selected.has(name) ? 'selected' : 'off',
          effect: `${review.selected.includes(name) ? 'Currently shared' : 'Currently off'} · ${name}`,
        })),
      },
      [
        ...(changed ? [{ key: 'r', verb: 'review' }] : []),
        ...(selected.size > 0 ? [{ key: 'x', verb: 'clear', firstPressOnly: true as const }] : []),
      ],
      'toggle',
    );
  }

  function check(context: PopupContext, review: WorkflowNamesReview) {
    pending = review.names.filter((name) => selected.has(name));
    context.setContent(REVIEW, { kind: 'report', page: true, lines: reviewLines(review, pending) });
    context.goToStep(REVIEW);
  }

  const opened = parent.openChild(
    {
      id: 'workflow-names',
      title: SHARE_NAMES.verb,
      origin: 'workflows',
      steps: [
        {
          name: 'Choose',
          content: LOADING,
          legendKeep: ['r', 'Enter', 'x'],
        },
        {
          name: 'Review',
          content: LOADING,
          enter: 'prepare confirmation',
          chordOnDemand: true,
          holds: 'chord',
          chord: { verb: 'apply', deny: 'cancel' },
        },
        { name: 'Done', content: LOADING, final: true, waitForResult: true },
      ],
    },
    {
      enter(context, row) {
        if (view === undefined) return;
        if (context.stepIndex() === REVIEW && pending !== undefined) {
          if (!context.reportRead())
            return context.notify('Read the whole selection before confirming.');
          const noun = pending.length === 1 ? 'name' : 'names';
          context.setContent(REVIEW, {
            kind: 'report',
            lines: [
              pending.length === 0
                ? 'Withdraw all shared workflow names from this chat?'
                : `Share only the ${pending.length} reviewed workflow ${noun} with this chat?`,
              'Names already seen may remain in chat history.',
            ],
          });
          context.armReviewedChord();
          return;
        }
        if (context.stepIndex() !== CHOOSE) return;
        if (view.unavailable) return check(context, view);
        if (!row || !view.names.includes(row.id)) return;
        if (!selected.delete(row.id)) {
          if (selected.size === limits.selected)
            return context.notify(`Choose at most ${limits.selected} names.`);
          selected.add(row.id);
        }
        list(context, view);
      },
      control(context, key) {
        if (context.stepIndex() !== CHOOSE || !view) return;
        if (key === 'r') check(context, view);
        if (key === 'x') {
          selected.clear();
          list(context, view);
        }
      },
      chord(context) {
        const reviewed = view;
        const names = pending;
        if (reviewed === undefined || names === undefined || context.stepIndex() !== REVIEW) return;
        pending = undefined;
        view = undefined;
        context.setContent(DONE, { kind: 'loading', what: 'Updating shared workflow names' });
        context.goToStep(DONE);
        startPopupWork(
          owner,
          async () => {
            await pause();
            if (context.signal.aborted) return;
            const applied =
              !request.turnInFlight() && (await port.apply(reviewed, names, context.signal));
            if (context.signal.aborted) return;
            context.setContent(
              DONE,
              applied
                ? {
                    kind: 'report',
                    lines: [
                      names.length === 0
                        ? 'Workflow name sharing is off.'
                        : `Shared workflow names in this chat · ${names.length}`,
                    ],
                  }
                : {
                    kind: 'error',
                    what: 'The selection could not be applied.',
                    next: 'Reopen /workflows and review the current names.',
                  },
            );
          },
          () => {
            context.setContent(DONE, {
              kind: 'error',
              what: 'Could not verify the change.',
              next: 'Reopen /workflows to check sharing.',
            });
          },
        );
      },
      chordDenied: (context) => context.notify('Sharing unchanged.'),
      chordRefused: (context, reason) =>
        context.notify(`Sharing unchanged · ${CHORD_REFUSAL_PHRASE[reason]}.`),
    },
  );
  if (!opened.opened) return;
  const { context } = opened;
  startPopupWork(
    owner,
    async () => {
      await pause();
      if (context.signal.aborted) return;
      const review = await port.review();
      if (context.signal.aborted) return;
      if (review === undefined || !exact(review)) {
        context.setContent(CHOOSE, UNAVAILABLE);
        return;
      }
      view = review;
      if (review.unavailable) {
        context.setContent(
          CHOOSE,
          review.selected.length
            ? {
                kind: 'report',
                lines: [
                  'The project catalog is unavailable.',
                  'You can still withdraw all previously selected names.',
                ],
              }
            : UNAVAILABLE,
          [],
          'review withdrawal',
        );
      } else if (review.names.length === 0) {
        context.setContent(CHOOSE, {
          kind: 'empty',
          what: 'No eligible project workflows.',
          next: 'Reopen /workflows after adding a valid workflow.',
        });
      } else {
        for (const name of review.selected) selected.add(name);
        list(context, review);
      }
    },
    () => {
      context.setContent(CHOOSE, UNAVAILABLE);
    },
  );
}
