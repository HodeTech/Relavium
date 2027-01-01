import type { IntegrationHost } from '../chat/integration-host.js';
import type { PopupContext } from './popup-host.js';
import type { PopupSpec } from './popup-reducer.js';
import { wrapPopupText } from './popup-text.js';

/** Record agreement with one immutable proposal only. Actual file and
 * command requests still have to pass the normal tool review cards. */
export function openIntegration(
  parent: PopupContext,
  origin: PopupSpec['origin'],
  host: IntegrationHost,
  idle: () => boolean,
) {
  const changed = 'Review changed. Reopen the integration report.';
  try {
    const view = host.open();
    if (!view) return parent.notify(changed);
    const canReview = () => idle() && parent.activityIdle?.() !== false;
    const result = parent.openChild(
      {
        id: 'activity-integration',
        title: 'Integration review',
        origin,
        steps: [
          {
            name: 'Candidate',
            content: { kind: 'report', lines: [], page: true },
            ...(view.pending
              ? ({
                  holds: 'chord',
                  chordOnDemand: true,
                  chord: { verb: 'record', deny: 'cancel', disarmOnResize: true },
                  enter: 'review',
                } as const)
              : { enter: 'close' as const }),
          },
        ],
      },
      {
        stillVisible: view.visible,
        enter: (child) => {
          if (!view.pending) return child.close();
          if (!canReview()) return child.notify('Wait for the current turn to finish.');
          if (!child.reportRead()) return child.notify('Read all pages before confirming.');
          child.setContent(
            0,
            {
              kind: 'report',
              page: true,
              lines: [
                'Record agreement with this proposal?',
                'No edit, command or publication is approved.',
              ],
            },
            [],
            false,
          );
          if (!child.armReviewedChord()) child.close('No decision recorded.');
        },
        chord: (child) => {
          try {
            if (!canReview())
              return child.close('Wait for the current turn to finish, then review again.');
            if (view.accept()) return child.close('Proposal reviewed. No operations started.');
          } catch {
            /* Failed inspection cannot establish consent. */
          }
          child.close(changed);
        },
        chordDenied: (child) => child.close('No decision recorded.'),
      },
    );
    if (!result.opened) return;
    const child = result.context;
    child.setContent(0, {
      kind: 'report',
      page: true,
      lines: view.lines.flatMap((line) => wrapPopupText(line)),
    });
    if (child.signal.aborted) return;
    const timer = setInterval(() => {
      try {
        if (view.visible()) return;
      } catch {
        /* Retire inaccessible evidence. */
      }
      child.close(changed);
    }, 1000);
    timer.unref?.();
    child.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  } catch {
    parent.notify(changed);
  }
}
