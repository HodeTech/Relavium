import { attemptClipboardWrite, CLIPBOARD_SENT, type ClipboardWriter } from './clipboard.js';
import { toUserFacing } from '../process/errors.js';
import { openInEditor, type EditorOutcome, type OpenInEditorDeps } from './editor.js';
import { dumpToScrollback, type DumpToScrollbackDeps } from './scrollback.js';
import { createSuspendPort, suspendFullScreen, type SuspendPort } from './suspend.js';
import { lastAssistantAnswer, transcriptDocument } from './tui/chat-projection.js';
import type { TranscriptEntry } from './tui/session-view-model.js';

/**
 * The two ADR-0068 §e **copy-and-search escape hatches**, shared verbatim by both interactive surfaces (2.6.F Step 5d):
 *
 * - **`/scrollback`** — dump the transcript into the terminal's native scrollback, where every tool the user already
 *   has (scroll, search, click-drag select, copy) works on it.
 * - **`/edit`** — open the transcript in `$EDITOR`, read-only, for search and copy.
 *
 * They exist because the alternate screen structurally removes those affordances: it has no scrollback, and mouse
 * reporting captures the click-drag the emulator would use for selection.
 *
 * WHY THIS IS SHARED, and why neither surface intercepts them. `/models` and `/effort` must be intercepted at the
 * render layer on BOTH surfaces (four call sites) because they open a React overlay. These two open nothing — they
 * need a *function*, `suspendTerminal`, which the {@link SuspendPort} carries out of the ink tree. So they are plain
 * registry commands whose `run` calls a `ReplCommandContext` capability, dispatched through the one existing slash
 * path. The standalone chat and the in-Home chat therefore cannot drift.
 *
 * Known unavailable outcomes remain one-line transcript notices. An owned surface additionally observes
 * infrastructure faults before a presentation catch consumes them. Native terminal release remains the
 * creation owner's obligation; a settled suspension alone does not acknowledge complete restoration.
 */

/** The live terminal facts, read at CALL time — a resize, or a future `--no-mouse` toggle, must never be captured. */
export interface HatchTerminal {
  /** The current column count, for wrapping the scrollback dump to the terminal the user is looking at. */
  readonly columns: number;
  /** Whether the alt buffer is currently entered. */
  readonly altActive: boolean;
  /** Whether mouse reporting (DECSET 1002+1006) is currently on. */
  readonly mouseActive: boolean;
  /** `true` on the bare Home (ink's `alternateScreen` render option owns 1049); `false` on `relavium chat`. */
  readonly inkOwnsAltScreen: boolean;
  // NOTE `mouseActive` is INDEPENDENT of `altActive` since Step 5e: `--no-mouse` / `[preferences].mouse = false`
  // leaves the alt buffer entered with mouse reporting off, so a suspension must not "restore" a mode we never set.
}

export interface HatchDeps {
  /** An owned surface observes unexpected failures before a presentation catch can consume them. */
  readonly onFailure?: (cause: unknown) => void;
  /** The React→core bridge carrying ink's `suspendTerminal`. `undefined` ⇒ no live full-screen renderer. */
  readonly suspendPort: SuspendPort;
  /** The transcript at call time (the store's CURRENT snapshot — never a stale capture). */
  readonly transcript: () => readonly TranscriptEntry[];
  /** Only a same-terminal inline rebuild drops the view's earlier rows. */
  readonly viewBoundary?: string | undefined;
  /** Surface a one-line result in the transcript (the store's sanitized notice channel). */
  readonly note: (text: string) => void;
  /** The live terminal facts, read at call time. */
  readonly terminal: () => HatchTerminal;
  /** Write a raw control sequence (the alt-buffer / mouse toggles). */
  readonly writeControl: (sequence: string) => void | Promise<void>;
  /** The scrollback dump's I/O (production: `nodeWriteOut` + `nodeWaitForContinue`). */
  readonly dump: DumpToScrollbackDeps;
  /** The `$EDITOR` ports (production: `nodeSpawnEditor` + `nodeCreateTempDocument`). */
  readonly editor: OpenInEditorDeps;
  /** Put text on the system clipboard over OSC 52 (production: `copyToClipboard` bound to `writeControl` + `env`).
   *  Shared by `/copy` and the mouse selection inside the ink tree. */
  readonly clipboard: ClipboardWriter;
}

/** The notice a hatch surfaces when no ink tree is mounted — a plain / `--json` driver has no terminal to suspend. */
export const NO_RENDERER_NOTICE = 'needs an interactive terminal.';
/** The assumed width when the terminal reports no column count (a detached / zero-sized TTY). The dump is printed to
 *  a real terminal, so a sane fallback beats refusing to print. */
export const DEFAULT_COLUMNS = 80;

/**
 * The terminal facts for **`relavium chat`**: ink mounts with `alternateScreen: false`, so the HOISTED
 * `AltScreenController` owns DECSET-1049 and the suspension must toggle it itself. Mouse reporting is enabled with
 * the buffer (alt-screen.ts bundles them), so both read the SAME live predicate — never the mode resolved at startup.
 */
export const hoistedTerminal =
  (altEntered: () => boolean, mouseEnabled: () => boolean, columns: () => number | undefined) =>
  (): HatchTerminal => ({
    columns: columns() ?? DEFAULT_COLUMNS,
    altActive: altEntered(),
    mouseActive: mouseEnabled(),
    inkOwnsAltScreen: false,
  });

/**
 * The terminal facts for the **bare Home**: ink mounts with `alternateScreen: true`, so ink's own begin/endSuspend
 * exit and re-enter DECSET-1049 — the suspension must NOT touch it. Only the mouse is ours.
 *
 * The two factories exist so `inkOwnsAltScreen` is chosen ONCE per surface, by a name that says which surface it is
 * for. Inverting it strands or garbles the terminal, and a bare boolean at a call site is exactly the kind of thing
 * a future edit gets backwards (Step-5d-3 Opus review).
 */
export const inkOwnedTerminal =
  (altActive: () => boolean, mouseEnabled: () => boolean, columns: () => number | undefined) =>
  (): HatchTerminal => ({
    columns: columns() ?? DEFAULT_COLUMNS,
    altActive: altActive(),
    mouseActive: mouseEnabled(),
    inkOwnsAltScreen: true,
  });

/**
 * Ports for a caller with NO full-screen renderer (a plain / `--json` driver, or a unit test). The suspend port is
 * empty, so {@link createHatches} short-circuits on {@link NO_RENDERER_NOTICE} and never reaches the dump/editor
 * ports. They exist to satisfy the type — and this is why there is no second, drifting "unavailable" string anywhere.
 */
export function inertHatchPorts(): Omit<HatchDeps, 'transcript' | 'note'> {
  const unreachable = (): Promise<never> =>
    Promise.reject(new Error('no full-screen renderer is attached'));
  return {
    suspendPort: createSuspendPort(),
    writeControl: () => undefined,
    terminal: () => ({
      columns: DEFAULT_COLUMNS,
      altActive: false,
      mouseActive: false,
      inkOwnsAltScreen: false,
    }),
    dump: { writeOut: () => undefined, waitForContinue: () => Promise.resolve() },
    editor: { env: {}, spawnEditor: unreachable, createTempDocument: unreachable },
    clipboard: () => ({ kind: 'empty' }),
  };
}
/** The notice a hatch surfaces before a single turn has completed — nothing to dump or edit yet. */
export const EMPTY_TRANSCRIPT_NOTICE = 'the transcript is empty.';

/** Render an {@link EditorOutcome} as the one line the user sees. A successful close is silent: the user just came back from
 *  their editor and does not need to be told that they did. */
function editorNotice(outcome: EditorOutcome): string | undefined {
  switch (outcome.kind) {
    case 'closed':
      return outcome.exitCode === 0
        ? undefined
        : `/edit: editor exited with code ${outcome.exitCode}. Read here with /edit --here.`;
    case 'unavailable':
      return '/edit: set $EDITOR (or $VISUAL) to open the transcript in your editor.';
    case 'failed':
      return `/edit: ${outcome.message}. Read here with /edit --here.`;
  }
}

export interface Hatches {
  readonly dumpScrollback: () => Promise<void>;
  readonly editTranscript: () => Promise<void>;
  readonly copyTranscript: () => Promise<void>;
  readonly copyLastAnswer: () => Promise<void>;
}

/**
 * Build the two hatches over a surface's ports. The `busy` latch makes ink's `beginSuspend()` "already suspended"
 * throw unreachable: input is paused for the whole suspension, so a second invocation should be impossible — but the
 * cost of being sure is one boolean, and the failure it prevents is a rejected promise mid-terminal-handover.
 */
export function createHatches(deps: HatchDeps): Hatches {
  let busy = false;

  function currentView(): readonly TranscriptEntry[] {
    // Snapshot first so this action's notice never changes the source we hand over.
    const transcript = deps.transcript();
    if (deps.viewBoundary !== undefined) deps.note(deps.viewBoundary);
    return transcript;
  }

  async function copyDocument(
    command: string,
    document: string,
    emptyNotice: string,
  ): Promise<void> {
    if (document.length === 0) {
      deps.note(`${command}: ${emptyNotice}`);
      return;
    }
    const outcome = await attemptClipboardWrite(deps.clipboard, document);
    switch (outcome.kind) {
      case 'written':
        // `'written'`, never `'copied'`: OSC 52 has no acknowledgement, so a terminal that drops it (VS Code Remote
        // SSH) is indistinguishable from one that honoured it. Say what we did, not what we cannot know.
        deps.note(`${command}: ${CLIPBOARD_SENT}`);
        return;
      case 'failed':
        deps.note(`${command}: clipboard request failed locally — use /scrollback or /edit.`);
        return;
      case 'too-large':
        deps.note(
          `${command}: the ${command === '/copy' ? 'transcript' : 'answer'} is too large for the terminal's clipboard escape (${String(Math.ceil(outcome.base64Length / 1024))} KB) — use /scrollback or /edit.`,
        );
        return;
      case 'empty':
        deps.note(`${command}: ${emptyNotice}`);
        return;
    }
  }

  /** Run `body` with the full-screen renderer suspended, funnelling every fault into a notice. */
  const withSuspension = async (label: string, body: () => Promise<void>): Promise<boolean> => {
    const suspend = deps.suspendPort.current();
    if (suspend === undefined) {
      deps.note(`${label}: ${NO_RENDERER_NOTICE}`);
      return false;
    }
    if (busy) return false; // a suspension is already in flight; ink would throw
    busy = true;
    const term = deps.terminal();
    const observed = new Set<unknown>();
    const reportFailure = (cause: unknown): void => {
      if (observed.has(cause)) return;
      observed.add(cause);
      try {
        deps.onFailure?.(cause);
      } catch {
        // The owner observation cannot replace the primary operation fault or skip its notice.
      }
    };
    try {
      await suspendFullScreen(
        {
          suspendTerminal: suspend,
          writeControl: async (sequence) => {
            try {
              await deps.writeControl(sequence);
            } catch (cause) {
              reportFailure(cause);
              throw cause;
            }
          },
          inkOwnsAltScreen: term.inkOwnsAltScreen,
          altActive: term.altActive,
          mouseActive: term.mouseActive,
        },
        async () => {
          try {
            await body();
          } catch (cause) {
            reportFailure(cause);
            throw cause;
          }
        },
      );
      return true;
    } catch (error) {
      reportFailure(error);
      // Preserve the owned failure before its notice. Native release/ACK remains separate from presentation.
      const message =
        deps.onFailure === undefined
          ? error instanceof Error
            ? error.message
            : String(error)
          : toUserFacing(error).message;
      deps.note(`${label}: ${message}`);
      return false;
    } finally {
      busy = false;
    }
  };

  return {
    dumpScrollback: async () => {
      const transcript = currentView();
      if (transcript.length === 0) {
        deps.note(`/scrollback: ${EMPTY_TRANSCRIPT_NOTICE}`);
        return;
      }
      // Wrapped to the LIVE width, because it is printed to that terminal (unlike `/edit`, which the editor re-flows).
      // The primary terminal owns wrapping. Hatches receive faithful sanitized
      // source (including tabs), never styled grids or inserted display indents.
      const lines = transcriptDocument(transcript).split('\n');
      await withSuspension('/scrollback', () => dumpToScrollback(deps.dump, lines));
    },

    /**
     * `/copy` — request a copy of this view’s transcript (2.6.F Step 6e). Unlike its two siblings it suspends
     * nothing: OSC 52 is one control write, and the renderer never has to give up the terminal.
     *
     * It copies the UNWRAPPED document (`transcriptDocument`), not the wrapped display rows a mouse selection yields:
     * a paragraph the viewport folded across four rows comes back as one line, which is what a user pasting into a
     * bug report or a chat wants. The visual fidelity of a selection is the selection's job.
     */
    copyTranscript: async () => {
      const transcript = currentView();
      await copyDocument('/copy', transcriptDocument(transcript), EMPTY_TRANSCRIPT_NOTICE);
    },
    copyLastAnswer: async () =>
      copyDocument(
        '/copy-last',
        lastAssistantAnswer(currentView()) ?? '',
        'No assistant answer in this view.',
      ),

    editTranscript: async () => {
      const transcript = currentView();
      if (transcript.length === 0) {
        deps.note(`/edit: ${EMPTY_TRANSCRIPT_NOTICE}`);
        return;
      }
      const contents = transcriptDocument(transcript);
      let outcome: EditorOutcome | undefined;
      // The outcome is noted AFTER the suspension: ink's frame is erased and its render loop paused for the whole
      // window, so a notice pushed mid-suspension would never be painted (and the editor owns the screen anyway).
      const ran = await withSuspension('/edit', async () => {
        outcome = await openInEditor(deps.editor, contents);
      });
      if (!ran || outcome === undefined) return;
      const notice = editorNotice(outcome);
      if (notice !== undefined) deps.note(notice);
    },
  };
}
