/**
 * `/settings`: the row `auto mode risks` and its two child popups ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3). The row shows `accepted (version N)` or `not accepted`; `Enter read` opens the text read-only, and `[d] withdraw` (offered only while the
 * current text is accepted) opens a short confirmation line answered by `Ctrl+Y` through the host's chord guard, which removes the key through the
 * closed setter. **The row can never write the acceptance**: its only write is the withdrawal.
 *
 * What the withdrawal does: the live value of this process narrows at once, the chat in front (a standalone chat; the bare Home has none) is
 * moved to `ask` now, and every other chat in `auto`, in this process or another, asks the record again before its next decision and leaves `auto`
 * then. A command already running finishes.
 */

import {
  AUTO_RISKS_WITHDRAWN_NOTICE,
  AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE,
  configNotWritableNext,
  WITHDRAW_EFFECT,
  withdrawalNotSavedWhat,
  withdrawQuestion,
} from '../chat/auto-risks-text.js';
import type { AutoRisksWriteResult } from '../chat/auto-risks-text.js';
import { CHORD_REFUSAL_PHRASE } from './chord-refusal.js';
import type { PopupListRow, PopupOrigin } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { wrapPopupText } from './popup-text.js';
import { startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { rewriteLine, risksReportLines } from './risks-session.js';

/** The id of the `/settings` row. */
export const AUTO_RISKS_ROW_ID = 'auto-risks';
/** The control that withdraws it. */
export const AUTO_RISKS_WITHDRAW_KEY = 'd';

/** What `/settings` reads and does for the acceptance: the live value, and the closed withdrawal. */
export interface OperatorAutoRisksPort {
  readonly accepted: () => boolean;
  readonly stored: () => number | undefined;
  /** Remove the key through the closed setter and narrow the live value. Never throws; idempotent. */
  readonly withdraw: () => AutoRisksWriteResult;
  /** The chat in front moves to `ask` now rather than at its next turn (the chat host's per-turn step). */
  readonly afterWithdrawn?: (() => void) | undefined;
}

/** The row, built from the live value when the section's list is built. */
export function autoRisksRow(
  port: OperatorAutoRisksPort,
  controls: PopupListRow['controls'] = [],
): PopupListRow {
  const accepted = port.accepted();
  const stored = port.stored();
  return {
    id: AUTO_RISKS_ROW_ID,
    label: 'auto mode risks',
    detail: accepted ? `accepted (version ${String(stored ?? '?')})` : 'not accepted',
    effect: accepted
      ? 'Review the risks you accepted for Auto. Withdrawing makes Auto chats return to Ask.'
      : 'Review what Auto can do on its own. Accept the risks in /mode to use Auto.',
    enterVerb: 'read',
    controls: [
      ...(controls ?? []),
      ...(accepted ? [{ key: AUTO_RISKS_WITHDRAW_KEY, verb: 'withdraw' }] : []),
    ],
  };
}

/** `Enter` on the row: the text, read-only, with its version. `Esc` returns to the list; nothing is written. */
export function openAutoRisksReader(
  parent: PopupContext,
  origin: PopupOrigin,
  port: Pick<OperatorAutoRisksPort, 'accepted' | 'stored'>,
): PopupOpenResult {
  const accepted = port.accepted(); // first: it re-reads the record, and the version below is the one it found
  const stored = port.stored();
  return parent.openChild({
    id: 'auto-risks-read',
    title: '/settings',
    origin,
    steps: [
      {
        name: 'Risks',
        content: {
          kind: 'report',
          page: true,
          lines: [
            accepted
              ? `Accepted: version ${String(stored ?? '?')}`
              : 'Not accepted. Use /mode to accept.',
            '',
            ...risksReportLines(undefined),
          ],
        },
      },
    ],
  });
}

/** What the withdrawal's child needs. */
export interface AutoRisksWithdrawal {
  readonly parent: PopupContext;
  readonly origin: PopupOrigin;
  readonly port: OperatorAutoRisksPort;
  /** The config file as a person reads it. */
  readonly file: string;
  readonly workOwner: PopupWorkOwner | undefined;
  /** The notification on the host's channel once the withdrawal is published. */
  readonly announce: (text: string) => void;
  /** Called after a withdrawal that was published, for the parent to read its rows again. */
  readonly settled: () => void;
}

/** `[d]` on the row: a short line answered by `Ctrl+Y`; the write removes the key and nothing else. */
export function openAutoRisksWithdrawal(request: AutoRisksWithdrawal): PopupOpenResult {
  const { port } = request;
  let withdrawing = false;
  let savedNotice: string | undefined;
  return request.parent.openChild(
    {
      id: 'auto-risks-withdraw',
      title: '/settings',
      origin: request.origin,
      steps: [
        {
          name: 'Withdraw',
          content: {
            kind: 'report',
            lines: [
              ...wrapPopupText(withdrawQuestion(port.stored())),
              '',
              ...wrapPopupText(WITHDRAW_EFFECT),
              '',
              ...wrapPopupText(rewriteLine(request.file)),
            ],
          },
          holds: 'chord',
          chord: { verb: 'withdraw' },
        },
      ],
    },
    {
      chord: (context) => {
        if (withdrawing) return;
        withdrawing = true;
        startPopupWork(
          request.workOwner,
          () => {
            const result = port.withdraw();
            if (result.kind === 'refused') {
              withdrawing = false;
              context.setContent(0, {
                kind: 'error',
                what: withdrawalNotSavedWhat(result.reason),
                next: configNotWritableNext(request.file, result.reason),
              });
              return Promise.resolve();
            }
            // The record is gone from here on. What follows is the host's own business and must never turn into "not changed" if it faults.
            savedNotice =
              result.durability === 'unconfirmed'
                ? AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE
                : AUTO_RISKS_WITHDRAWN_NOTICE;
            // The parent reads its rows again; whatever that does, the popup closes and the chat in front narrows (the others do before their
            // next action).
            try {
              request.settled();
            } finally {
              context.close();
              port.afterWithdrawn?.();
            }
            request.announce(savedNotice);
            return Promise.resolve();
          },
          () => {
            withdrawing = false;
            if (savedNotice !== undefined) {
              // A fault AFTER the write (the parent's rows, the host's channel): the record was withdrawn, and the person is told that.
              request.announce(savedNotice);
              return;
            }
            context.setContent(0, {
              kind: 'error',
              what: 'Not changed: the withdrawal could not be saved.',
              next: configNotWritableNext(request.file),
            });
          },
        );
      },
      chordRefused: (context, reason) => {
        context.notify(`Nothing withdrawn: ${CHORD_REFUSAL_PHRASE[reason]}.`);
      },
    },
  );
}
