/**
 * The Home's terminal floor (ADR-0054 / §2.5.B): the smallest terminal it renders in, and the one line it shows below it. A leaf: it imports
 * nothing, so the run cards (`run-card-model.ts`, which the full text scrub `flow-text.ts` reads its author-text floor from) and the strip's
 * labels (`home-projection.ts`, which scrubs with `flow-text.ts`) can both read it without a cycle between them. `home-projection.ts`
 * re-exports it, where its callers have always found it.
 */

/** The minimum terminal the Home renders in; below it, degrade to a resize prompt (ADR-0054 / §2.5.B). */
export const HOME_MIN_COLS = 80;
export const HOME_MIN_ROWS = 24;

/** Whether the terminal is at least the Home minimum — else the caller renders {@link tooSmallMessage}. */
export function homeFitsTerminal(cols: number, rows: number): boolean {
  return (
    Number.isSafeInteger(cols) &&
    Number.isSafeInteger(rows) &&
    cols >= HOME_MIN_COLS &&
    rows >= HOME_MIN_ROWS
  );
}

/** The common resize instruction is printable ASCII even on a colour terminal. */
export const TERMINAL_TOO_SMALL_TEXT = `Enlarge to ${HOME_MIN_COLS}x${HOME_MIN_ROWS}`;

/** Only add the shell command when it fits on the existing notice row and the exit still has its own row. */
export function tooSmallMessage(cols: number, rows: number, includeSize = false): string {
  if (!Number.isSafeInteger(cols) || !Number.isSafeInteger(rows) || rows <= 1)
    return TERMINAL_TOO_SMALL_TEXT;
  const help = `${TERMINAL_TOO_SMALL_TEXT} | relavium --help`;
  const size = ' | ' + String(cols) + 'x' + String(rows);
  if (includeSize && cols >= help.length + size.length) return help + size;
  if (cols >= help.length) return help;
  if (includeSize && cols >= TERMINAL_TOO_SMALL_TEXT.length + size.length)
    return TERMINAL_TOO_SMALL_TEXT + size;
  return TERMINAL_TOO_SMALL_TEXT;
}
