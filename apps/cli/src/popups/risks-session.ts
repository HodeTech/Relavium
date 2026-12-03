/**
 * `Risks`: the text a person reads and accepts before `auto` acts on its own ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3; [command-permissions.md](../../../../docs/reference/cli/command-permissions.md#the-acceptance)), drawn as a CHILD of the `/mode` popup (the
 * host's `openChild`, so the one-step list keeps no rail). It is the pattern of the undo plan (`undo-session.ts`): the text as a scrolling report, a
 * short confirmation line the host arms only after it is shown, and, for the chat's `Enter`, the result.
 *
 * - **`use`** (the chat's `Enter` on `auto`, a typed `/mode auto`): `Risks` → `Accept`, a short line that passes `lineFitsPage` and answers only
 *   `Ctrl+Y` through the host's chord guard (settle, quiet gap, lockout from the line's appearance, a 10 s window that starts on the line and not
 *   on the long page). `Enter` before the end of the text says `Read the whole text first.`. The answer writes the record through the closed
 *   setter, THEN applies `auto` to this chat (the session's one mode setter); a failed save applies nothing and names its closed reason on the
 *   line itself. `Esc` on the line goes back to the text, and on the text back to the list; neither writes anything.
 * - **`startup`** (`[s]` on `auto` in a chat, `Enter` on `auto` on the Home): `Risks` alone (legend `Enter continue`, no chord); once the whole
 *   text is read, `Enter` hands the popup over to the startup-default flow, whose ONE confirmation writes the acceptance together with the default.
 *   The text writes nothing.
 *
 * Every word is the product's own: the text is the closed constant of `chat/auto-risks-text.ts`; no stored text is drawn.
 */

import { AUTO_RISKS_VERSION } from '@relavium/shared';

import {
  ACCEPTED_NOT_APPLIED_NOTICE,
  AUTO_RISKS_TEXT,
  acceptAndUseQuestion,
  acceptanceNotSavedWhat,
  configNotWritableNext,
  READ_WHOLE_TEXT_FIRST,
  textChangedLine,
  type AutoRisksMember,
  type AutoRisksText,
} from '../chat/auto-risks-text.js';
import { glyph } from '../render/tui/glyphs.js';
import { CHORD_REFUSAL_PHRASE } from './chord-refusal.js';
import type { PopupContent, PopupOrigin } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { POPUP_TEXT_COLUMNS, wrapHanging, wrapPopupText } from './popup-text.js';
import { startPopupWork, type PopupWorkOwner } from './popup-work.js';

/** What the acceptance is for: the chat's `Enter` (use `auto` here now) or the startup default (the card that follows writes both keys). */
export type RisksPurpose = 'use' | 'startup';

const RISKS = 0;
const ACCEPT = 1;
/** The hang of a bullet's continuation lines: under its first word. */
const BULLET_HANG = 5;

/** What the line says about the file it rewrites (the writer discloses it again on its own frame where there is one). */
export function rewriteLine(file: string): string {
  return `Saving rewrites ${file}: its comments and ordering are not kept.`;
}

/** The text as the popup's report lines: wrapped to the popup, a bullet in the surface language's glyph, and the changed-text line first when an older version is stored. */
export function risksReportLines(
  stored: number | undefined,
  text: AutoRisksText = AUTO_RISKS_TEXT,
  columns: number = POPUP_TEXT_COLUMNS,
): string[] {
  const bullets = (items: readonly string[]): string[] =>
    items.flatMap((item) => wrapHanging(`   ${glyph('bullet')} ${item}`, columns, BULLET_HANG));
  return [
    ...(stored !== undefined && stored < AUTO_RISKS_VERSION
      ? [...wrapPopupText(textChangedLine(stored), columns), '']
      : []),
    text.title,
    '',
    ...wrapPopupText(text.intro, columns),
    '',
    text.acceptLead,
    ...bullets(text.risks),
    '',
    text.stopsLead,
    ...bullets(text.stops),
    '',
    text.closing,
  ];
}

/** The short line of the `use` route: the question, and what saving does to the file when it exists. */
export function acceptLineContent(
  risks: Pick<AutoRisksMember, 'file' | 'fileExists'>,
): PopupContent {
  return {
    kind: 'report',
    lines: [
      ...wrapPopupText(acceptAndUseQuestion()),
      ...(risks.fileExists() ? ['', ...wrapPopupText(rewriteLine(risks.file()))] : []),
    ],
  };
}

/** What a request for the `Risks` child is given. */
export interface RisksRequest {
  /** The `/mode` popup's context: `Risks` opens over it, and the answer closes both. */
  readonly parent: PopupContext;
  readonly origin: PopupOrigin;
  readonly purpose: RisksPurpose;
  readonly risks: AutoRisksMember;
  readonly workOwner: PopupWorkOwner | undefined;
  /** The notification on the host's channel, for what is said after the popup has closed. */
  readonly announce: (text: string) => void;
  /**
   * `use`: the record is published; close the popup and apply `auto` to this chat (the session's one mode setter says what it did on the host's
   * channel). `startup`: the whole text was read; close the popup and hand over to the startup-default confirmation.
   */
  readonly proceed: () => void;
}

/** Open `Risks` over the `/mode` popup. A refused open is the host's to say (its gate says why in one notification). */
export function openRisks(request: RisksRequest): PopupOpenResult {
  const { parent, risks, purpose } = request;
  const lines = risksReportLines(risks.stored());
  const withLine = purpose === 'use';
  let saving = false;
  let saved = false;

  const failure = (context: PopupContext, reason: string | undefined): void => {
    saving = false;
    context.setContent(ACCEPT, {
      kind: 'error',
      what:
        reason === undefined
          ? 'Not changed: your acceptance could not be saved.'
          : acceptanceNotSavedWhat(reason),
      next: configNotWritableNext(risks.file(), reason),
    });
  };

  return parent.openChild(
    {
      id: 'risks',
      title: '/mode',
      origin: request.origin,
      steps: [
        {
          name: 'Risks',
          content: { kind: 'report', page: true, lines },
          enter: 'continue',
        },
        ...(withLine
          ? [
              {
                name: 'Accept',
                content: { kind: 'report', lines: [] } satisfies PopupContent,
                chordOnDemand: true as const,
                holds: 'chord' as const,
                back: RISKS,
                chord: { verb: 'accept and use auto' },
              },
            ]
          : []),
      ],
    },
    {
      enter: (context) => {
        if (context.stepIndex() !== RISKS) return;
        // Before the end: the text is what is accepted, so it is read to its last line first.
        if (!context.reportRead()) {
          context.notify(READ_WHOLE_TEXT_FIRST);
          return;
        }
        if (!withLine) {
          request.proceed();
          return;
        }
        context.setContent(ACCEPT, acceptLineContent(risks));
        context.goToStep(ACCEPT);
        context.armReviewedChord();
      },
      chord: (context) => {
        if (saving) return;
        saving = true;
        context.setContent(ACCEPT, { kind: 'loading', what: 'Saving your acceptance' });
        startPopupWork(
          request.workOwner,
          () => {
            const result = risks.accept();
            if (result.kind === 'refused') {
              failure(context, result.reason);
              return Promise.resolve();
            }
            saving = false;
            saved = true; // from here a fault is the follow-up's, never "not changed": the record is written
            request.proceed();
            return Promise.resolve();
          },
          () => {
            if (saved) {
              request.announce(ACCEPTED_NOT_APPLIED_NOTICE);
              return;
            }
            failure(context, undefined);
          },
        );
      },
      chordRefused: (context, reason) => {
        context.notify(`Nothing saved: ${CHORD_REFUSAL_PHRASE[reason]}.`);
      },
    },
  );
}
