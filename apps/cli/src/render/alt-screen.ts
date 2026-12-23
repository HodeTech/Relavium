/**
 * The DECSET-1049 alternate-screen toggle, HOISTED above the per-session ink mount (2.6.F Step 4b-3,
 * [ADR-0068](../../../../docs/decisions/0068-full-screen-tui-renderer-ink7-harness.md) §c).
 *
 * `relavium chat`'s REPL loop mounts + unmounts ink PER SESSION, and ink 7 ties the alternate-screen enter/exit
 * (DECSET 1049) to mount/unmount — so a `/clear` or `/models` re-drive flips the terminal primary→alt→primary, a
 * visible FLICKER (and the intro / clearedNotice lands on the primary buffer). ink 7 renders full-screen through
 * `log-update` (relative cursor moves), which is INDEPENDENT of the `alternateScreen` render option — so the fix is
 * to enter the alt buffer ONCE above the loop, mount every session with the ink option `alternateScreen:false` (ink
 * then toggles nothing), and exit ONCE at the end. This controller owns that toggle.
 *
 * The load-bearing guarantee is EXIT SAFETY: with the ink option false, ink's own restoration net goes inert, so this
 * `restore()` must run on EVERY termination path — the `finally`, a `process.exit` force-quit (via a `process.on('exit')`
 * net), and a SIGTERM/SIGHUP handler. It is therefore IDEMPOTENT (a `restored` latch), so calling it from several nets
 * is safe. Byte sequences are copied from ink (`ink/build/base.js` enter/exit + `cursor-helpers.js`) so the hoisted toggle is
 * indistinguishable from ink's, except that an enter is followed by the cursor home and a clear ({@link ENTER_ALT_SCREEN}: ink writes neither).
 *
 * **Which surface this serves.** `relavium chat` (`session-chat-terminal.ts`) enters here. The bare Home mounts ink with its own
 * `alternateScreen` option (`home/drive-home.tsx`), so ink writes the enter there; it is given its stdout through {@link homeAfterInkEnter}, so
 * its enter is this module's too.
 */

/** Cursor-home + erase-to-end-of-screen — clears the persistent alt buffer BETWEEN a re-drive's unmount and the next
 *  mount, so successive sessions never STACK (ink's non-fullscreen unmount `log.done()` does not erase, and a fresh
 *  mount starts at `previousLineCount=0`). It also ends every ENTER ({@link ENTER_ALT_SCREEN}). */
export const CLEAR_ALT_SCREEN = '\x1b[H\x1b[J';
/**
 * Enter the alternate screen buffer (DECSET 1049) and put the cursor at its top-left. ink's own `enterAlternativeScreen` is the first half
 * alone, and xterm's 1049 saves the cursor and clears the new buffer but LEAVES THE CURSOR WHERE THE SHELL HAD IT, so a first frame drawn after
 * it starts at the shell's row (twelve shell lines before launch: the first frame starts at row twelve) and snaps up at the next full redraw.
 * Every entry is this one sequence: the first, and the reclaim after a job-control stop or `$EDITOR` (`render/suspend.ts` writes it too).
 */
export const ENTER_ALT_SCREEN = '\x1b[?1049h' + CLEAR_ALT_SCREEN;
/** The bytes ink writes to enter the alternate screen (`ansiEscapes.enterAlternativeScreen`): its first mount and its re-entry after a suspension. */
const INK_ENTER_ALT_SCREEN = '\x1b[?1049h';
/** Ink's full-frame fallback. ED 3 would also discard saved lines. */
const INK_CLEAR_TERMINAL = '\x1b[2J\x1b[3J\x1b[H';

/** The wrapper made over each stream: ink keeps ONE renderer per stdout object (its `instances` map is keyed by the stream it is given), so a wrapper made anew per call would defeat that. */
const WRAPPERS = new WeakMap<object, object>();

/** Whether `wrapper` is the proxy {@link homeAfterInkEnter} made over `stream`: a proxy has its target's prototype, and a cache entry is keyed by its target. */
function isWrapperOf<T extends object>(wrapper: object, stream: T): wrapper is T {
  return Object.getPrototypeOf(wrapper) === Object.getPrototypeOf(stream);
}

/**
 * Home the cursor on Ink's alternate-screen enter and on width reductions. Ink
 * repaints on a narrower terminal, but its line count predates terminal reflow.
 * Erasing only those lines can strand a fragment above the new frame. Clear
 * only the visible alternate buffer, including for Ink's full-frame fallback.
 * Preserve the stream identity across mounts for Ink's single renderer guard.
 */
export function homeAfterInkEnter<T extends object>(stream: T): T {
  const known = WRAPPERS.get(stream);
  if (known !== undefined && isWrapperOf(known, stream)) return known;
  let active = false;
  let width: number | undefined;
  let reflow = false;
  const frame = (chunk: unknown): unknown => {
    if (chunk === EXIT_ALT_SCREEN) active = false;
    if (chunk === INK_ENTER_ALT_SCREEN) active = true;
    if (!active || typeof chunk !== 'string') return chunk;
    const cols: unknown = Reflect.get(stream, 'columns', stream);
    const previous = width;
    width = typeof cols === 'number' && cols > 0 ? cols : undefined;
    if (chunk === INK_ENTER_ALT_SCREEN) {
      reflow = false;
      return ENTER_ALT_SCREEN;
    }
    if (chunk.startsWith(INK_CLEAR_TERMINAL))
      return CLEAR_ALT_SCREEN + chunk.slice(INK_CLEAR_TERMINAL.length);
    // Ink erases first, then can redraw the OLD layout before React receives
    // the new width. Home the first replacement frame too. A bare erase
    // ends in cursor-to-column-one and is not yet that replacement.
    if (width !== undefined && previous !== undefined && width < previous) {
      reflow = true;
      return CLEAR_ALT_SCREEN + chunk;
    }
    if (reflow && chunk.startsWith('\x1b[2K') && !chunk.endsWith('\x1b[G')) {
      reflow = false;
      return CLEAR_ALT_SCREEN + chunk;
    }
    return chunk;
  };
  const wrapper = new Proxy(stream, {
    get: (target, property): unknown => {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (property !== 'write') return value.bind(target);
      return (chunk: unknown, ...rest: unknown[]): unknown =>
        Reflect.apply(value, target, [frame(chunk), ...rest]);
    },
  });
  WRAPPERS.set(stream, wrapper);
  return wrapper;
}
/** Leave the alternate screen buffer, restoring the primary buffer + its scrollback (DECRST 1049). */
export const EXIT_ALT_SCREEN = '\x1b[?1049l';
/** Hide the cursor (paired with enter, as ink pairs them). */
export const HIDE_CURSOR = '\x1b[?25l';
/** Show the cursor (paired with exit — never leave the cursor invisibly hidden after the chat ends). */
export const SHOW_CURSOR = '\x1b[?25h';
/**
 * Enable terminal mouse reporting — **DECSET 1002** (button-event tracking: press, release, wheel, and motion ONLY
 * while a button is held) + SGR extended coordinates (1006, so columns past 223 report correctly).
 *
 * 1002, not 1000: the drag reports are what let the app implement TEXT SELECTION itself (2.6.F Step 6). A terminal
 * either reports mouse events or performs its own click-drag selection — never both — so with reporting on, giving
 * selection back to the user means owning it. NOT 1003 (any-motion), which reports every pointer move even with no
 * button held and floods the input stream for nothing.
 */
export const ENABLE_MOUSE = '\x1b[?1002h\x1b[?1006h';
/**
 * Disable mouse reporting — restore the emulator's native text-selection. Paired with the alt-buffer exit on every
 * path. It disables **1000 as well as 1002**: a disable of a mode that was never enabled is a no-op, and an earlier
 * Relavium (or any other program in this terminal) may have left 1000 armed.
 */
export const DISABLE_MOUSE = '\x1b[?1006l\x1b[?1002l\x1b[?1000l';

export interface AltScreenController {
  /** Enter the alt buffer + hide the cursor, exactly ONCE (a repeat call and the inactive case are no-ops). */
  enter(): void;
  /** Whether mouse reporting is currently ON — `enter()` ran AND the `mouse` option was set (2.6.F Step 5e,
   *  ADR-0068 §e). The `/scrollback` + `/edit` suspension asks this so it suspends the mouse only if we enabled it. */
  readonly isMouseEnabled: () => boolean;
  /** Exit the alt buffer + show the cursor, exactly ONCE — IDEMPOTENT, so the `finally`, the `process.on('exit')`
   *  net, and a signal handler can all call it without a double toggle. A no-op if `enter()` never ran. */
  restore(): void;
  /** Clear the persistent alt buffer between sessions (see {@link CLEAR_ALT_SCREEN}). No-op once restored / inactive. */
  clearBetween(): void;
  /**
   * Temporarily give the terminal back for POSIX job control while a chat re-drive has no mounted Ink tree. Unlike
   * {@link restore}, this is reversible: SIGCONT calls {@link reclaimAfterSuspend} and the REPL remains alive.
   * Returns `false` only when the release write itself failed or a second release is already in flight.
   */
  releaseForSuspend(): boolean;
  /** Re-enter the buffer after {@link releaseForSuspend}; no-op unless this controller released it successfully. */
  reclaimAfterSuspend(): void;
  /** Whether the alt buffer is currently entered (and not yet restored) — for a caller that must know the live state. */
  readonly isEntered: () => boolean;
}

/**
 * Build an {@link AltScreenController} over a `write` sink (production: `process.stdout.write`; tests: a capture).
 * `active` is the resolved alt-mode decision — when `false` (inline / non-TTY / `--json` / CI), every method is a
 * no-op and NOTHING is written, so the machine / opt-out paths stay byte-identical (ADR-0068 §e).
 */
export function createAltScreenController(opts: {
  readonly write: (sequence: string) => void;
  readonly active: boolean;
  /** Enable mouse reporting with the buffer (2.6.F Step 5e, ADR-0068 §e). `false` (`--no-mouse` /
   *  `[preferences].mouse = false`) keeps the wheel inert and leaves the emulator's native click-drag selection
   *  working. Defaults to `true` so every existing caller/test keeps the Step-5b behaviour. */
  readonly mouse?: boolean;
}): AltScreenController {
  const { write, active } = opts;
  const mouse = opts.mouse ?? true;
  let entered = false;
  let restored = false;
  let temporarilyReleased = false;
  return {
    enter: (): void => {
      if (!active || entered) return;
      // Latch AFTER the write, for the same reason as `restore` below: a `write` that throws did not enter anything,
      // and pretending it did would make `restore` emit a DECRST-1049 for a buffer the terminal is not in.
      write(ENTER_ALT_SCREEN + HIDE_CURSOR + (mouse ? ENABLE_MOUSE : ''));
      entered = true;
    },
    restore: (): void => {
      if (!entered || restored) return; // never exit a buffer we never entered; never exit twice
      // A job-control stop already wrote the exact exit sequence and left the terminal on its primary buffer. Mark
      // the controller final without writing it again: a SIGTERM delivered while the process is stopped must not
      // double-toggle 1049 back INTO the alt buffer on its way out.
      if (temporarilyReleased) {
        restored = true;
        return;
      }
      // Disable mouse reporting FIRST (restore native selection), then exit the alt buffer + show the cursor. The
      // DISABLE is UNCONDITIONAL even when `mouse` is off: a disable of a mode that was never enabled is a no-op, and
      // an unconditional teardown can never strand DECSET-1002 if the option is ever mis-threaded.
      //
      // The idempotence latch is set only AFTER the write SUCCEEDS. It used to be set first, so a single transient
      // write fault (an EIO on a half-dead TTY, an EPIPE) marked the terminal "restored" and every later net — the
      // `finally`, the `process.on('exit')` net, the signal handlers — silently declined to try again. The user was
      // left on the alt buffer with mouse reporting on, permanently (Step-6h Sonnet review). This is the same
      // "track what actually changed" discipline `suspend.ts`'s `suspendFullScreen` already applies.
      //
      // BEST-EFFORT, and it never throws: this runs from a `finally`, from an `'exit'` listener (where a throw is an
      // uncaught exception) and from signal handlers. The latch staying DOWN is how a failure is reported — the next
      // net retries.
      try {
        write(DISABLE_MOUSE + EXIT_ALT_SCREEN + SHOW_CURSOR);
      } catch {
        return; // a later net gets another chance at the terminal
      }
      restored = true;
    },
    clearBetween: (): void => {
      if (!entered || restored || temporarilyReleased) return;
      write(CLEAR_ALT_SCREEN);
    },
    releaseForSuspend: (): boolean => {
      if (!entered || restored) return true; // inline / inactive: no terminal state belongs to this controller
      if (temporarilyReleased) return false; // the coordinator gates this; a duplicate must not write 1049 twice
      try {
        write(DISABLE_MOUSE + EXIT_ALT_SCREEN + SHOW_CURSOR);
      } catch {
        return false; // never claim a release we could not complete — no phantom reclaim on SIGCONT
      }
      temporarilyReleased = true;
      return true;
    },
    reclaimAfterSuspend: (): void => {
      if (!temporarilyReleased || restored) return;
      try {
        write(ENTER_ALT_SCREEN + HIDE_CURSOR + (mouse ? ENABLE_MOUSE : ''));
      } catch {
        return; // leave the latch up so a later recovery opportunity can retry the exact missing reclaim
      }
      temporarilyReleased = false;
    },
    isEntered: (): boolean => entered && !restored && !temporarilyReleased,
    isMouseEnabled: (): boolean => mouse && entered && !restored && !temporarilyReleased,
  };
}
