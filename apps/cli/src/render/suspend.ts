import { CliError } from '../process/errors.js';
import { suspendTerminalTitle } from '../process/terminal-title.js';
import { EgressWorkScope } from '../engine/egress-work.js';

import {
  DISABLE_MOUSE,
  ENABLE_MOUSE,
  ENTER_ALT_SCREEN,
  EXIT_ALT_SCREEN,
  HIDE_CURSOR,
  SHOW_CURSOR,
} from './alt-screen.js';

/**
 * **Suspend the full-screen renderer** and hand the raw terminal to something else — the substrate for the ADR-0068 §e
 * copy-and-search escape hatches (`/scrollback` dumps the transcript into native scrollback; `/edit` opens it in
 * `$EDITOR`). 2.6.F Step 5d.
 *
 * It wraps ink 7's `useApp().suspendTerminal(cb)`, whose contract (read from `ink@7.1.0/build/ink.js`
 * `beginSuspend`/`endSuspend`, since none of this is documented) decides everything below:
 *
 * 1. `beginSuspend()` flushes + **erases ink's current frame** (`log.clear()` + `log.done()`), then `pauseInput()` —
 *    which turns OFF raw mode and bracketed paste (DECSET 2004) and detaches ink's stdin listeners. So we must NOT
 *    touch raw mode or bracketed paste ourselves: ink owns both, symmetrically.
 * 2. It toggles the alternate screen (DECSET 1049) **only `if (this.alternateScreen)`** — ink's *render option*, not
 *    whether the terminal happens to be in the alt buffer. That option is `true` for the bare Home but HARD `false`
 *    for `relavium chat`, whose hoisted `AltScreenController` owns 1049 (Step 4b-3). Hence {@link
 *    SuspendFullScreenOptions.inkOwnsAltScreen}: on the chat surface we exit/re-enter 1049 ourselves, or `$EDITOR`
 *    would paint into the alt buffer and vanish on resume. Both halves ALSO early-return under
 *    `!interactive || isUnmounted || isUnmounting` for buffer writes. Crucially, `endSuspend()` calls
 *    `resumeInput()` BEFORE that guard in installed Ink 7.1.0: a late continuation can restore raw input even
 *    after unmount. An owned mount must seal and join entered suspension before its final unmount.
 * 3. ink writes **no mouse escapes at all** (verified: its whole build contains no `?1000`/`?1006`). Mouse reporting
 *    is entirely ours, so we suspend and restore it on both surfaces — leaving DECSET 1002 on while a child owns the
 *    TTY floods that child with `\x1b[<…M` reports.
 * 4. `endSuspend()` calls `resumeInput()` **before** re-entering the alt buffer, then forces a full redraw. So every
 *    write we make must land inside the callback, while input is still paused — never after it returns.
 *
 * ORDERING, therefore: exit the alt buffer INSIDE the callback (after ink erased its frame). Doing it earlier would
 * make ink's `log.clear()` erase the *primary* buffer — scrolling the user's shell history away.
 *
 * EXIT SAFETY, in the spirit of `withHoistedAltScreen`. Three rules, and NOT a `finally` — see below:
 *   - **Restore only what was changed.** A release write that throws part-way must not be "undone" (re-entering an
 *     alt buffer we never exited would corrupt a terminal ink left intact).
 *   - **The restores are isolated.** Each reclaim write has its own `try`, so a failing alt-buffer re-enter can
 *     never skip the mouse restore after it — a stranded DECSET-1000 is the worst state we can leave.
 *   - **The first error wins.** A `finally` cannot express this: a throw from a `finally` REPLACES the throw already
 *     unwinding out of its `try`, so a failing restore write would mask the real cause and tell the user "stdout
 *     closed" instead of "could not start $EDITOR" (`error-handling.md`). The body's error is captured into
 *     `pending` and rethrown after the reclaim; a secondary write failure is dropped.
 */

/** ink 7's `useApp().suspendTerminal` in its callback form. Rejects if the terminal is ALREADY suspended
 *  (`beginSuspend` throws), so a surface must gate re-entrancy before calling {@link suspendFullScreen}. */
export type SuspendTerminal = (callback: () => Promise<void>) => Promise<void>;

export interface SuspendFullScreenOptions {
  /** ink's `useApp().suspendTerminal` — the only way to make ink release raw mode, bracketed paste, and its frame. */
  readonly suspendTerminal: SuspendTerminal;
  /** Write a raw control sequence to the TTY (production: `process.stdout.write`; tests: a capture). */
  readonly writeControl: (sequence: string) => void | Promise<void>;
  /**
   * `true` when ink's `alternateScreen` RENDER OPTION is on — the bare Home, where ink's own `beginSuspend`/
   * `endSuspend` exit and re-enter DECSET-1049 for us. `false` for `relavium chat` (the option is hard-`false`; the
   * hoisted controller owns 1049), where WE must toggle it. Getting this backwards either strands `$EDITOR` inside
   * the invisible alt buffer, or double-toggles 1049 and loses the frame.
   */
  readonly inkOwnsAltScreen: boolean;
  /** `true` when the alt buffer is currently entered. `false` on the inline renderer — there is no buffer to leave,
   *  and `suspendFullScreen` degrades to "ink hands over raw mode" (which `/edit` still needs). */
  readonly altActive: boolean;
  /** `true` when mouse reporting (DECSET 1002+1006) is currently on. Independent of {@link altActive} on purpose:
   *  once `--no-mouse` lands, the alt screen can be active with the mouse off. */
  readonly mouseActive: boolean;
}

/**
 * Run `body` with the terminal handed back to the user (or to a TTY-inheriting child), then restore the full-screen
 * renderer exactly as it was. Rejects with whatever `body` (or ink) threw, AFTER restoring.
 */
export async function suspendFullScreen(
  opts: SuspendFullScreenOptions,
  body: () => Promise<void>,
): Promise<void> {
  const { suspendTerminal, writeControl, inkOwnsAltScreen, altActive, mouseActive } = opts;
  const weOwnAltScreen = altActive && !inkOwnsAltScreen;

  await suspendTerminal(async () => {
    // Track what we ACTUALLY changed, so a write that throws part-way cannot leave a half-restored terminal (a
    // blind symmetric restore would, say, re-enter an alt buffer we never exited).
    let mouseSuspended = false;
    let altExited = false;
    // The FIRST error seen — the root cause. A later restore-write failure must never replace it: the user needs to
    // read "could not start $EDITOR", not "stdout closed" (error-handling.md — never swallow a root cause to
    // re-throw a vaguer one). A `finally` cannot express this: a throw from a `finally` REPLACES the pending throw.
    let pending: { readonly error: unknown } | undefined;

    // RELEASE — hand the terminal over.
    try {
      if (mouseActive) {
        await writeControl(DISABLE_MOUSE); // Delivery precedes native handoff to a child/job stop.
        mouseSuspended = true;
      }
      if (weOwnAltScreen) {
        await writeControl(EXIT_ALT_SCREEN + SHOW_CURSOR); // Ink does not own this surface's buffer.
        altExited = true;
      }
      const reclaimTitle = suspendTerminalTitle();
      try {
        await body();
      } finally {
        reclaimTitle?.();
      }
    } catch (error) {
      pending = { error };
    }

    // RECLAIM — mirror the release, innermost-first. Each write is isolated, so one failing sequence can never skip
    // the next: a stranded DECSET-1000 (mouse reporting left on) is the worst terminal state we can leave, and it is
    // restored even when re-entering the alt buffer throws.
    const reclaim = async (sequence: string): Promise<void> => {
      try {
        await writeControl(sequence);
      } catch (error) {
        pending ??= { error }; // only the root cause survives; a secondary write failure on a dead stdout is noise
      }
    };
    if (altExited) await reclaim(ENTER_ALT_SCREEN + HIDE_CURSOR);
    if (mouseSuspended) await reclaim(ENABLE_MOUSE);

    if (pending !== undefined) throw pending.error;
  });
}

/**
 * The **suspend port** — the repo's first React→core capability bridge, and the reason the hatches need no
 * surface-specific interception at all.
 *
 * `suspendTerminal` exists ONLY inside a mounted ink tree (`useApp()`), but the slash-command dispatch that must call
 * it lives outside React: `relavium chat`'s `ReplCommandContext` is built before `driveInk` mounts, and the Home's
 * `createHomeController` is built before `RootApp` mounts. Every existing port (`runShellCommand`, `models`,
 * `mentionReader`) flows the other way — built outside React, consumed inside. This one inverts that: the non-React
 * layer creates an empty port, hands it to both the command context and the component; the component `attach`es its
 * `suspendTerminal` on mount and detaches on unmount.
 *
 * `current()` is therefore the honest answer to "is there a live full-screen renderer right now?" — `undefined` on a
 * plain / `--json` driver (no ink at all), and between a session's unmount and the next mount. A hatch that reads
 * `undefined` surfaces an actionable notice instead of failing.
 */
export interface SuspendPort {
  /** Called by the ink tree: the live `suspendTerminal` on mount, `undefined` on unmount. */
  readonly attach: (suspend: SuspendTerminal | undefined) => void;
  /** The live `suspendTerminal`, or `undefined` when no ink tree is mounted. Read at CALL time, never captured. */
  readonly current: () => SuspendTerminal | undefined;
  /**
   * `true` for exactly as long as a suspension obtained from {@link current} is in flight.
   *
   * LOAD-BEARING, not diagnostic. During a suspension ink has turned raw mode OFF, so a keyboard **Ctrl-C is no
   * longer swallowed by `useInput`** — the tty line discipline delivers it as a REAL process SIGINT. The chat's
   * `process.on('SIGINT')` handler would then run its cooperative `/cancel`, unmount ink, and exit the hoisted alt
   * buffer *behind the suspension's back* — while the suspension is still awaiting `$EDITOR` or the "press Enter"
   * prompt. Its reclaim would later re-enter the alt buffer and re-enable the mouse on the user's SHELL. A signal
   * handler must therefore ask this before acting (Step-5d-3 Sonnet review).
   */
  readonly isSuspended: () => boolean;
  /** Publish and acknowledge a notice while Ink owns the terminal, excluding suspension until completion. */
  readonly withActiveTerminal: (publish: () => Promise<void>) => Promise<void>;
  /** Reserve a mount-specific attachment before rendering; an old effect cannot detach its successor. */
  readonly reserveAttachment: () => SuspendAttachment;
}

export interface SuspendAttachment {
  readonly port: SuspendPort;
  /** Synchronously stop future entry, then join full entered suspension/publication continuations. */
  readonly sealAndJoin: () => Promise<void>;
}

/**
 * The flag is maintained by the PORT, wrapped around the ink call it hands out — not by the caller. A caller cannot
 * forget to set it, and it is impossible for `isSuspended()` to disagree with what the terminal is actually doing.
 */
export function createSuspendPort(): SuspendPort {
  interface Reservation {
    readonly work: EgressWorkScope;
    readonly generation: number;
    sealed: boolean;
  }
  interface Attached {
    readonly reservation: Reservation;
    readonly suspend: SuspendTerminal;
  }
  let attached: Attached | undefined;
  let legacy: SuspendAttachment | undefined;
  let legacySealed = false;
  let suspended = false;
  let occupied = false;
  let generation = 0;
  let latestActivated = 0;
  const waiters = new Set<() => void>();
  const changed = (): void => {
    const pending = [...waiters];
    waiters.clear();
    for (const wake of pending) wake();
  };
  const live = (expected: Attached): boolean =>
    attached === expected && !expected.reservation.sealed;
  const unavailable = (): CliError =>
    new CliError('internal', 'The terminal renderer is no longer active.');
  const exclusive = async (expected: Attached, body: () => Promise<void>): Promise<void> => {
    while (occupied) {
      if (!live(expected)) throw unavailable();
      await new Promise<void>((resolve) => waiters.add(resolve));
    }
    if (!live(expected)) throw unavailable();
    occupied = true;
    try {
      await body();
    } finally {
      occupied = false;
      changed();
    }
  };
  const enter = (expected: Attached, body: () => Promise<void>): Promise<void> => {
    if (!live(expected)) return Promise.reject(unavailable());
    return expected.reservation.work.retainWork(() => exclusive(expected, body));
  };
  const current = (): SuspendTerminal | undefined => {
    const expected = attached;
    if (expected === undefined || !live(expected)) return undefined;
    return (callback) => {
      if (suspended)
        return Promise.reject(new CliError('internal', 'The terminal is already suspended.'));
      return enter(expected, async () => {
        suspended = true;
        try {
          await expected.suspend(callback);
        } finally {
          suspended = false;
        }
      });
    };
  };
  const withActiveTerminal = (publish: () => Promise<void>): Promise<void> => {
    const expected = attached;
    return expected === undefined ? Promise.reject(unavailable()) : enter(expected, publish);
  };
  const reserveAttachment = (): SuspendAttachment => {
    const reservation: Reservation = {
      work: new EgressWorkScope(),
      generation: ++generation,
      sealed: false,
    };
    const port: SuspendPort = Object.freeze({
      attach: (next: SuspendTerminal | undefined) => {
        if (next === undefined) {
          if (attached?.reservation === reservation) attached = undefined;
        } else if (!reservation.sealed && reservation.generation >= latestActivated) {
          const predecessor = attached?.reservation;
          if (predecessor !== undefined && predecessor !== reservation) {
            predecessor.sealed = true;
            predecessor.work.seal();
          }
          latestActivated = reservation.generation;
          attached = { reservation, suspend: next };
        }
        changed();
      },
      current: () => (attached?.reservation === reservation ? current() : undefined),
      isSuspended: () => suspended,
      withActiveTerminal: (publish: () => Promise<void>) =>
        attached?.reservation === reservation
          ? withActiveTerminal(publish)
          : Promise.reject(unavailable()),
      reserveAttachment,
    });
    return Object.freeze({
      port,
      sealAndJoin: () => {
        reservation.sealed = true;
        reservation.work.seal();
        changed(); // Queued, not-entered work rejects; actual entered continuations remain owed.
        return reservation.work.done;
      },
    });
  };
  return Object.freeze({
    attach: (next: SuspendTerminal | undefined) => {
      // The legacy embedding API keeps working; owned surfaces reserve their exact mount explicitly.
      if (legacy === undefined || (next !== undefined && legacySealed)) {
        if (legacy !== undefined) void legacy.sealAndJoin();
        legacy = reserveAttachment();
        legacySealed = false;
      }
      legacy.port.attach(next);
      if (next === undefined) {
        legacySealed = true;
        void legacy.sealAndJoin();
      }
    },
    current,
    isSuspended: () => suspended,
    withActiveTerminal,
    reserveAttachment,
  });
}

/**
 * How long after `suspendSelf()` has returned a suspension waits for SIGCONT before it continues on its own. Under a job-control shell the self-stop
 * returns only once the process runs again, and the SIGCONT event follows within a loop turn. When the process group is ORPHANED (no job-control
 * shell: `ssh -t host relavium`, a tmux window command, `exec relavium`, a container's PID 1) POSIX has the kernel DISCARD the default stop, so
 * `suspendSelf()` returns at once and SIGCONT never comes: without this the held loop handle keeps a released, suspended renderer alive for ever.
 */
export const ORPHANED_STOP_GRACE_MS = 400;

/**
 * The named, POSIX-only job-control signal seam. `SIGTSTP`/`SIGCONT` are deliberately NOT folded into the normal
 * termination callbacks: stopping a foreground job is reversible, whereas SIGINT/TERM/HUP/QUIT tear the command
 * down, close its database, and exit. Keeping the names here also avoids treating platform-specific signal numbers
 * as a public contract.
 */
export interface JobControlLifecycle {
  /** `false` on platforms without POSIX job control (notably Windows): no listeners are installed and Ctrl-Z is inert. */
  readonly supported: boolean;
  /** Register the catchable stop request; returns its exact remover. */
  readonly onSuspend: (listener: () => void) => () => void;
  /** Register the continuation notification; it remains installed while the process is stopped. */
  readonly onContinue: (listener: () => void) => () => void;
  /** Re-deliver SIGTSTP to this process after our listener has released terminal state and removed itself. */
  readonly suspendSelf: () => void;
  /**
   * Hold the event loop open and return what lets it go. While a stop is pending the loop would otherwise hold NOTHING: a signal handle is
   * unref'd, stdin is paused for the handoff, a Home's frame timer is unref'd. The process is stopped inside {@link suspendSelf}, and after
   * SIGCONT the continuation is delivered by the loop, which finds nothing to wait for and ends the process (exit 0 for the Home, 4 for a
   * chat that "ended") before the signal's own callback runs. Absent (a test's lifecycle): nothing is held.
   */
  readonly keepAlive?: () => () => void;
  /**
   * Bring the terminal's size up to date after a continuation. A resize while the process was stopped goes to the shell (the foreground job),
   * never to this process, so the stream still says the old size and the layout stays at it until the next resize. Run when the suspension has
   * settled and the renderer owns the terminal again; production raises the SIGWINCH the process missed, so the stream reads the window and says
   * `'resize'` when the size is different. Absent: nothing is done.
   */
  readonly refreshSize?: () => void;
}

const noop = (): void => undefined;

/** Production process binding for {@link JobControlLifecycle}. No unsupported Windows signal is ever registered. */
export const defaultJobControlLifecycle: JobControlLifecycle = {
  supported: process.platform !== 'win32',
  onSuspend: (listener) => {
    if (process.platform === 'win32') return noop;
    process.on('SIGTSTP', listener);
    return () => process.removeListener('SIGTSTP', listener);
  },
  onContinue: (listener) => {
    if (process.platform === 'win32') return noop;
    process.on('SIGCONT', listener);
    return () => process.removeListener('SIGCONT', listener);
  },
  suspendSelf: () => {
    if (process.platform === 'win32') return;
    // Also cover the gap between Ink mounts. A full-screen handoff already
    // released the title, so it alone reclaims it when Ink resumes.
    const reclaimTitle = suspendTerminalTitle();
    try {
      process.kill(process.pid, 'SIGTSTP');
    } finally {
      reclaimTitle?.();
    }
  },
  keepAlive: () => {
    // A ref'd timer that never fires in practice (the largest delay Node takes, about 24 days): it is a handle and nothing else.
    const timer = setInterval(noop, 2 ** 31 - 1);
    return () => clearInterval(timer);
  },
  refreshSize: () => {
    // `tty.WriteStream` keeps `columns` and `rows` (and `getWindowSize()`, which only returns them) from SIGWINCH alone, and `process.stdout`
    // re-reads the window and says `'resize'` when that signal arrives. A process that was stopped missed it, so it is raised here, by the
    // process itself: the same signal the terminal would have sent, handled by Node's own code, with ink and the hosts hearing an ordinary resize.
    if (process.platform !== 'win32' && process.stdout.isTTY) process.kill(process.pid, 'SIGWINCH');
  },
};

/**
 * Perform an Ink-aware terminal release and wait for a matching SIGCONT. `run` must use {@link suspendFullScreen}
 * (rather than calling Ink directly), preserving each surface's proven alt-screen and mouse ownership rules.
 */
export type JobControlRun = (
  suspendTerminal: SuspendTerminal,
  waitForContinue: () => Promise<void>,
) => Promise<void>;

/** The reversible job-control binding returned by {@link wireJobControl}. */
export interface JobControlBinding {
  /** Request a stop from either a process SIGTSTP or the raw-mode Ctrl-Z input byte. */
  readonly requestSuspend: () => void;
  /** Remove the process listeners; safe to call more than once. */
  readonly dispose: () => void;
  /** Drain an already-entered handoff while Ink is still mounted, before final unmount/restore. */
  readonly finish: () => Promise<void>;
  /** Positive listener removal and entered-work acknowledgement, never supplied by dispose alone. */
  readonly released: Promise<void>;
}

/**
 * Bind POSIX job control to one mounted Ink surface.
 *
 * The critical ordering is enforced in one place:
 *
 * 1. `run` enters Ink's suspension window and releases mouse/alt state.
 * 2. only inside that released window do we remove our SIGTSTP listener and re-deliver SIGTSTP to the process;
 * 3. SIGCONT re-arms SIGTSTP before resolving the wait, after which Ink restores raw input and redraws. A second
 *    stop received while that reclaim is in flight is remembered and replayed only after Ink has finished its redraw;
 *    it is never silently swallowed.
 *
 * A hatch may already own `SuspendPort` (`/scrollback`/`/edit`), and a chat rebuild has a brief interval with no Ink
 * tree at all. Those paths deliberately do not nest Ink suspension: they release/reclaim only the optional hoisted
 * terminal state around the real stop, then let the existing owner resume normally.
 */
export function wireJobControl(opts: {
  readonly suspendPort: SuspendPort;
  readonly lifecycle: JobControlLifecycle;
  readonly run: JobControlRun;
  /** Optional reversible release for an interval with no Ink tree (the chat hoist's rebuild window). */
  readonly releaseWithoutInk?: () => boolean;
  /** Mirrors {@link releaseWithoutInk} after the stopped process is foregrounded again. */
  readonly reclaimWithoutInk?: () => void;
  /** Owned delivery-before-stop path; the synchronous embedding ports above retain compatibility. */
  readonly releaseWithoutInkAcknowledged?: () => Promise<boolean>;
  readonly reclaimWithoutInkAcknowledged?: () => Promise<void>;
  /** Transfer cleanup before any potentially allocating signal registration. */
  readonly adopt?: (binding: JobControlBinding) => void;
  readonly onFailure?: (cause: unknown) => void;
}): JobControlBinding {
  if (!opts.lifecycle.supported) {
    const released = Promise.resolve();
    const binding = Object.freeze({
      requestSuspend: noop,
      dispose: noop,
      finish: () => released,
      released,
    });
    opts.adopt?.(binding);
    return binding;
  }

  let disposed = false;
  let suspending = false;
  let pendingSuspend = false;
  let resolveContinue: (() => void) | undefined;
  let removeSuspend: (() => void) | undefined;
  let removeContinue: (() => void) | undefined;
  let constructing = true;
  let unknownRegistration = false;
  let registrations = 0;
  let finishing: Promise<void> | undefined;
  const work = new EgressWorkScope();
  let acknowledge: () => void = () => undefined;
  let rejectRelease: (cause: unknown) => void = () => undefined;
  const released = new Promise<void>((resolve, reject) => {
    acknowledge = resolve;
    rejectRelease = reject;
  });
  void released.catch(noop); // Embeddings may observe later; rejection supplies no positive native ACK.
  const report = (cause: unknown): void => {
    try {
      opts.onFailure?.(cause);
    } catch (observer) {
      rejectRelease(new CliError('cli_internal', '', { cause: { primary: cause, observer } }));
    }
  };

  // The ONE handle that keeps the event loop open while a stop is pending (see `JobControlLifecycle.keepAlive`): taken before the process stops,
  // let go when the suspension has settled (the renderer redrawn and its own input handle back) or the binding is disposed. Never more than one.
  let releaseLoop: (() => void) | undefined;
  // The fallback for a stop the kernel DISCARDED (see {@link ORPHANED_STOP_GRACE_MS}): armed when `suspendSelf()` has returned, cleared by any continuation.
  let orphanGuard: ReturnType<typeof setTimeout> | undefined;
  const clearOrphanGuard = (): void => {
    if (orphanGuard === undefined) return;
    clearTimeout(orphanGuard);
    orphanGuard = undefined;
  };
  const holdLoop = (): void => {
    if (releaseLoop !== undefined) return;
    try {
      releaseLoop = opts.lifecycle.keepAlive?.();
    } catch (cause) {
      report(cause);
    }
  };
  const letLoopGo = (): void => {
    const release = releaseLoop;
    releaseLoop = undefined;
    if (release === undefined) return;
    try {
      release();
    } catch (cause) {
      report(cause);
    }
  };

  const removeSuspendListener = (): void => {
    const remove = removeSuspend;
    if (remove === undefined) return;
    removeSuspend = undefined;
    registrations += 1;
    try {
      remove();
    } catch (cause) {
      removeSuspend = remove;
      throw cause;
    } finally {
      registrations -= 1;
    }
  };

  const installSuspendListener = (): void => {
    if (disposed || removeSuspend !== undefined) return;
    registrations += 1;
    let acquired = false;
    try {
      removeSuspend = opts.lifecycle.onSuspend(requestSuspend);
      acquired = true;
      if (disposed) removeSuspendListener();
    } catch (cause) {
      if (!acquired) unknownRegistration = true;
      throw cause;
    } finally {
      registrations -= 1;
    }
  };

  const continueSuspension = (): void => {
    if (disposed) return;
    const resolve = resolveContinue;
    if (resolve === undefined) return; // a stray SIGCONT must not perturb an active surface
    clearOrphanGuard();
    // Re-arm BEFORE Ink resumes input/redraws. A fast second Ctrl-Z is then captured by our handler rather than
    // falling through to a default stop while the terminal is still being reclaimed.
    installSuspendListener();
    if (disposed) return;
    resolveContinue = undefined;
    resolve();
  };

  /** Remove our handler just long enough for the OS default SIGTSTP action to stop the process. */
  const forwardSuspend = (): void => {
    if (disposed) return;
    removeSuspendListener();
    if (disposed) return;
    try {
      opts.lifecycle.suspendSelf();
    } catch (cause) {
      report(cause);
      // A failed self-signal means there was no stop/continuation. Resolve a pending release so Ink can reclaim;
      // the finally below restores our SIGTSTP listener too.
      continueSuspension();
    } finally {
      // `suspendSelf()` returns once the process runs again: after SIGCONT under a job-control shell, and AT ONCE when the kernel discarded the
      // stop (an orphaned process group: see {@link ORPHANED_STOP_GRACE_MS}). This is the re-arm for the no-Ink and hatch-owned paths, which
      // continue by returning; the Ink-owned path already re-arms in `continueSuspension` before it resolves the deferred, so this is a no-op.
      installSuspendListener();
    }
  };

  const settle = (): void => {
    resolveContinue = undefined;
    suspending = false;
    clearOrphanGuard();
    letLoopGo();
    // The renderer has the terminal back and has redrawn at the size it last knew: bring that size up to date (a resize during the stop was
    // delivered to the shell, not to us), so it redraws again if the size changed.
    if (!disposed) {
      try {
        opts.lifecycle.refreshSize?.();
      } catch (cause) {
        report(cause);
      }
    }
    installSuspendListener();
    // `SIGCONT` deliberately re-arms before Ink starts reclaiming terminal state: an external SIGTSTP can otherwise
    // default-stop the process in the tiny interval after 1049/raw input has been restored but before the mouse/
    // redraw have completed. The coordinator is still busy, so retain ONE request and replay it after the terminal is
    // coherent again. `queueMicrotask` also keeps the signal callback itself synchronous and side-effect bounded.
    queueMicrotask(() => {
      if (disposed || suspending || !pendingSuspend) return;
      pendingSuspend = false;
      requestSuspend();
    });
  };

  function performSuspend(): void {
    if (disposed) return;
    if (suspending) {
      // Coalesce a burst into one real follow-up stop. Dropping it would make a fast Ctrl-Z / SIGTSTP after `fg`
      // appear to succeed (the listener consumed it) while leaving the process running.
      pendingSuspend = true;
      return;
    }

    // A hatch has already released Ink's input and its terminal modes. Nesting `suspendTerminal` would throw
    // "already suspended" and could reclaim the hatch's terminal behind its back, so just perform genuine POSIX job
    // control and let the still-pending hatch resume after foregrounding.
    if (opts.suspendPort.isSuspended()) {
      forwardSuspend();
      return;
    }

    const suspendTerminal = opts.suspendPort.current();
    if (disposed) return;
    if (suspendTerminal === undefined) {
      if (opts.releaseWithoutInkAcknowledged !== undefined) {
        suspending = true;
        try {
          const raw = work.retainWork(async () => {
            if (!(await opts.releaseWithoutInkAcknowledged?.()) || disposed) return;
            forwardSuspend();
            if (!disposed) await opts.reclaimWithoutInkAcknowledged?.();
          });
          void raw
            .then(settle, (cause: unknown) => {
              report(cause);
              settle();
            })
            .catch(report);
        } catch (cause) {
          report(cause);
          settle();
        }
        return;
      }
      // Before Home mounts (onboarding) there is no Ink state to release. In the chat's rebuild window there can be
      // a live hoisted alt buffer, supplied by the reversible hooks below.
      if (opts.releaseWithoutInk !== undefined && !opts.releaseWithoutInk()) return;
      if (disposed) return;
      forwardSuspend();
      if (disposed) return;
      opts.reclaimWithoutInk?.();
      return;
    }

    suspending = true;
    const waitForContinue = (): Promise<void> =>
      new Promise((resolve) => {
        if (disposed) {
          resolve();
          return;
        }
        resolveContinue = resolve;
        // Before the process stops: after SIGCONT the continuation is delivered by the loop, which must have something to wait for.
        holdLoop();
        forwardSuspend();
        // `suspendSelf()` has returned. Under a job-control shell the process was stopped and has been continued, and SIGCONT is the continuation
        // (it reaches the loop next tick and clears this guard). When the process group is ORPHANED (`ssh -t host relavium`, a tmux window
        // command, `exec relavium`, a container's PID 1) the kernel discards the default stop: no SIGCONT will ever come, and the held loop handle
        // would keep a released, suspended renderer alive for ever (the terminal erased and in cooked mode). The guard continues after a grace.
        if (!disposed && resolveContinue !== undefined) {
          clearOrphanGuard();
          orphanGuard = setTimeout(() => {
            orphanGuard = undefined;
            continueSuspension();
          }, ORPHANED_STOP_GRACE_MS);
        }
      });
    // Signals cannot await a promise. Absorb a terminal-write/Ink failure here: `suspendFullScreen` has already
    // performed its own partial-state reclaim, and an unhandled rejection from a signal handler is strictly worse.
    // We intentionally do not re-raise after a failed release because terminal release never reached the safe point.
    try {
      const raw = work.retainWork(() => opts.run(suspendTerminal, waitForContinue));
      void raw
        .then(settle, (cause: unknown) => {
          try {
            report(cause);
          } finally {
            settle();
          }
        })
        .catch(report);
    } catch (cause) {
      try {
        report(cause);
      } finally {
        settle();
      }
    }
  }

  function requestSuspend(): void {
    if (constructing) {
      pendingSuspend = true;
      return;
    }
    try {
      performSuspend();
    } catch (cause) {
      report(cause);
    }
  }

  const dispose = (): void => {
    disposed = true;
    pendingSuspend = false;
    clearOrphanGuard();
    letLoopGo();
    // BOTH listeners, not just SIGCONT: `wireJobControl` installs the SIGTSTP one at construction, so
    // removing only the continue handler leaked a suspend handler per binding. Every session rebuild — a
    // `/clear`, a `/model` reseat, the onboarding→Home handoff — added another, so one Ctrl-Z eventually ran
    // several handlers and Node warned about a listener leak.
    let failed: { readonly cause: unknown } | undefined;
    try {
      removeSuspendListener();
    } catch (cause) {
      failed = { cause };
    }
    const remove = removeContinue;
    if (remove !== undefined) {
      removeContinue = undefined;
      registrations += 1;
      try {
        remove();
      } catch (cause) {
        removeContinue = remove;
        failed ??= { cause };
      } finally {
        registrations -= 1;
      }
    }
    if (failed !== undefined) throw failed.cause;
  };
  const finish = (): Promise<void> => {
    if (finishing !== undefined) return finishing;
    finishing = released;
    let failed: { readonly cause: unknown } | undefined;
    try {
      dispose();
    } catch (cause) {
      failed = { cause };
    }
    // Synchronous exit fallback deliberately leaves this waiter held. An owned asynchronous
    // finish instead drains the full reclaim BEFORE its caller unmounts/restores the terminal.
    const resume = resolveContinue;
    resolveContinue = undefined;
    resume?.();
    work.seal();
    if (failed !== undefined) report(failed.cause);
    void work.done.then(() => {
      if (
        !constructing &&
        registrations === 0 &&
        !unknownRegistration &&
        removeSuspend === undefined &&
        removeContinue === undefined
      )
        acknowledge();
    });
    return released;
  };
  const binding = Object.freeze({ requestSuspend, dispose, finish, released });
  opts.adopt?.(binding);
  let primary: { readonly cause: unknown } | undefined;
  try {
    if (!disposed) {
      registrations += 1;
      let acquired = false;
      try {
        removeContinue = opts.lifecycle.onContinue(() => {
          try {
            continueSuspension();
          } catch (cause) {
            report(cause);
          }
        });
        acquired = true;
      } catch (cause) {
        if (!acquired) unknownRegistration = true;
        throw cause;
      } finally {
        registrations -= 1;
      }
      if (disposed) dispose();
      else installSuspendListener();
    }
  } catch (cause) {
    primary = { cause };
    try {
      dispose();
    } catch (cleanup) {
      report(cleanup);
    }
  } finally {
    constructing = false;
  }
  if (primary !== undefined) throw primary.cause;
  if (pendingSuspend && !disposed) {
    pendingSuspend = false;
    queueMicrotask(requestSuspend);
  }
  return binding;
}
