/**
 * What the completeness guard (`legend-completeness.test.ts`) reads: the files that may write a hint-shaped string, how many each
 * writes, and the strings it is allowed not to cover. The shape is {@link isHintShaped} (`hint-shape.ts`).
 *
 * **This is the list the conversion to the builder shrinks.** Step 3 moves a producer onto `legend()`, and the literals of its file
 * disappear: the guard then fails until the count here is lowered (and the entry deleted at zero), so the ledger can only get shorter
 * and a hint written by hand in a file that was already converted is caught. Adding a literal to a file that is listed fails too, until a
 * recorder says what it emits.
 */

/** Production files that write hint-shaped strings by hand, and how many such strings each writes (`apps/cli/src`, `/` separators). */
export const HINT_LITERAL_FILES: Readonly<Record<string, number>> = {
  // Later actions in /context. Neither key answers the current consent sheet.
  'render/tui/instruction-consent-card.ts': 1,
  'render/tui/tab-host-history.ts': 1,
  // `Any other key cancels`: a sentence that says what every key but the listed ones does. It names no key to bracket, so it stays prose
  // beside the legend (ADR-0145 §3: free text between the keys); the handler is the one `any other key` branch of the card it sits on.
  'render/tui/tool-review-card.ts': 1,
  'render/tui/tool-review-screen.ts': 2,
  // The compact newline key label the legend builder receives, not a sentence of its own.
  'render/tui/chat-ink.tsx': 1,
  'render/tui/discard-review-view.tsx': 1,
};

/**
 * A place that may hold a hint-shaped string without being a producer of one, and why. `file` is a path under `apps/cli/src`; a path
 * that ends in `/` is a directory and covers everything under it. `contains` narrows an entry to the one string that contains it, and
 * such an entry fails when it no longer matches anything, so a stale allowance cannot hide a real hint later.
 */
export interface NotALegend {
  readonly file: string;
  readonly contains?: string;
  readonly reason: string;
}

export const NOT_A_LEGEND: readonly NotALegend[] = [
  {
    file: 'authoring/draft-sample.ts',
    contains: 'Enter supplied sample text in 1–4,096 characters.',
    reason: 'input validation prose; Enter is a verb, not a key',
  },
  {
    file: 'authoring/flow.ts',
    contains: 'Enter sample text in 1–4,096 characters.',
    reason: 'input validation prose; Enter is a verb, not a key',
  },
  {
    file: 'chat/text-perspective-turn.ts',
    contains: 'current text only · Esc stop',
    reason:
      'content-free transcript progress/disclosure, not a key legend; the real chat cancellation callback is tested',
  },
  {
    file: 'commands/chat.ts',
    contains: 'draft… · Esc stop',
    reason:
      'foreground authoring progress notice, not a key legend; the mounted authoring flow tests Escape',
  },
  {
    file: 'render/tui/chat-keys.ts',
    contains: 'Ctrl+X then r',
    reason: 'the shortcut label in the /help table, tested on both mounted chat hosts',
  },
  {
    file: 'render/tui/chat-keys.ts',
    contains: 'Ctrl+X then q',
    reason: 'the key sequence label in the /help table, with its description in the next column',
  },
  {
    file: 'render/tui/chat-keys.ts',
    contains: 'Shift+Enter / Ctrl+J',
    reason: 'the key sequence label in the /help table, with its description in the next column',
  },

  {
    file: 'popups/doctor-confinement.ts',
    contains: 'Press Esc, then [r] to check again.',
    reason: 'Recovery text in the local diagnosis report. The Checks list owns the retry control.',
  },
  {
    file: 'popups/updates-session.ts',
    contains: 'Checking for updates · Esc cancels',
    reason: 'Registry check progress inside the popup body. The host owns the footer.',
  },
  {
    file: 'popups/updates-session.ts',
    contains: '· Esc requests cancellation',
    reason: 'Installation progress describes the request to stop before the launcher switch.',
  },
  {
    file: 'popups/node-setup-session.ts',
    contains: 'Enter completes a unique match or checks the selected file.',
    reason:
      'Explanatory prose inside file entry. The popup host draws the current action separately.',
  },
  {
    file: 'popups/page-session.ts',
    contains: 'Select new domains with Space, then review the selection.',
    reason:
      'a transient validation message after selecting an unmarked result, outside the shortcut legend',
  },
  {
    file: 'chat/auto-risks-text.ts',
    contains: 'Esc stops a turn at any time',
    reason:
      'a sentence of the text a person reads before accepting `auto` (ADR-0174 §3); it names a key in prose and is not a legend',
  },
  {
    file: 'commands/init.ts',
    contains: 'Type yes to create the checkout, or press Enter to cancel.',
    reason: 'the line-based managed checkout confirmation asks for a yes reply',
  },
  {
    file: 'render/tui/legend-golden/',
    reason:
      'this directory: the recorders drive the producers and quote what they say, and the guard’s own tables and tests name keys; none of it is shown to a person',
  },
  {
    file: 'render/tui/surface-matrix/',
    reason:
      'the surface matrix harness (MVP-11 Step 3): test support whose rows are fixtures describing surfaces, not a producer of a legend',
  },
];
