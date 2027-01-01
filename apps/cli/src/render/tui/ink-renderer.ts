import { classified, incident } from '../../diagnostics/source.js';
import { render } from 'ink';
import { createElement } from 'react';

import type { RendererCreationOwner } from '../../commands/workflow-terminal.js';
import type { RunRenderer } from '../renderer.js';
import type { SurfaceDisplay } from '../surface-display.js';
import { paintRoot } from './text.js';
import { RunApp } from './RunApp.js';
import { createRunStore, type RunStore } from './run-store.js';
import { FRAME_MS } from './tui-constants.js';

/**
 * The `ink` streaming-TUI renderer (workstream **2.E**) — the third {@link RunRenderer} over the one event
 * bus (alongside the `--json` and plain renderers), so the surfaces never fork
 * ([ADR-0047](../../../../../docs/decisions/0047-cli-framework-commander-ink-clack.md)). It is a thin mount
 * wrapper: the throttle / reduction / summary logic lives in the ink-free {@link createRunStore} (unit-tested
 * without React); here we only run the frame loop and own the `ink` lifecycle.
 *
 * This module is the ONLY place `ink`/React are imported on the run path, and `createInkRenderer` is built
 * solely in the `tui` output mode (a real TTY — never `--json`/CI/no-TTY, per `detectOutputMode`), so unit
 * tests, which run without a TTY, never mount it via the production path.
 */

export { FRAME_MS }; // re-exported for existing importers; the value lives in the pure tui-constants module

/** The subset of `ink`'s render instance this renderer drives — also the shape a test's `mount` returns. */
export interface InkMountInstance {
  unmount: () => void;
  // ink's `waitUntilExit()` resolves `Promise<unknown>`; we only await it, never read the value.
  waitUntilExit: () => Promise<unknown>;
}

export interface InkRendererOptions {
  readonly creation?: RendererCreationOwner;
  /** Whether to render with color (`false` under `--no-color`). */
  readonly color: boolean;
  readonly display?: SurfaceDisplay | undefined;
  /** The TTY stream `ink` renders to — defaults to `process.stdout` (a real terminal in the `tui` path). */
  readonly stdout?: NodeJS.WriteStream;
  readonly stdin?: NodeJS.ReadStream;
  /** Where the persistent final summary is written after unmount — defaults to `stdout`. Injectable for tests. */
  readonly writeSummary?: (text: string) => void;
  /** Immediate fixed human outcome on stderr; independent of input and host-cleanup ACKs. */
  readonly writeTerminalNotice?: (text: string) => void;
  /** Mounts the `ink` app — defaults to `ink`'s `render`. Injectable so finalize is tested without a real mount. */
  readonly mount?: (store: RunStore) => InkMountInstance;
}

/**
 * Build the `ink` TUI renderer. Returns a {@link RunRenderer} whose `finalize` unmounts the live view —
 * restoring the terminal — and writes the persistent summary; `run.ts` awaits it after the event loop.
 */
export function createInkRenderer(options: InkRendererOptions): RunRenderer {
  const stdout = options.stdout ?? process.stdout;
  const stdin = options.stdin ?? process.stdin;
  // Standalone runs are always inline. Keep the frame loop for real token bursts only.
  const store = createRunStore(options.color, {
    plainGlyphs: options.display?.snapshot().plainGlyphs ?? !options.color,
    animate: () => false,
  });

  const mount =
    options.mount ??
    ((s: RunStore): InkMountInstance =>
      render(paintRoot(createElement(RunApp, { store: s }), options.display), {
        stdout,
        stdin,
        // The CLI selector already chose TUI mode. A second global CI detector must not change
        // that captured invocation decision or turn a live mount into a final-frame-only renderer.
        interactive: true,
        // OUR SIGINT handler (run.ts) drives the cooperative cancel — not ink's process.exit. RunApp uses no
        // `useInput`/`useFocus`, so ink stays in COOKED mode (never raw): the kernel keeps translating Ctrl-C
        // → SIGINT, which reaches run.ts. (If a future RunApp adds input, re-verify cancel on a real TTY.)
        exitOnCtrlC: false,
        patchConsole: false, // don't intercept other stdout/console writes
        // Pin ink's internal render throttle to the store's frame cadence so the two can't drift.
        maxFps: Math.max(1, Math.round(1000 / FRAME_MS)),
      }));

  // The live view is a (frame loop + ink mount) pair that can be torn down and re-created: `start` after
  // construction and on `resume`, `stop` on `suspend` and `finalize`. The store outlives every cycle, so a
  // re-mount re-projects the exact same state (2.E: ink is a thin projection of an ink-free store).
  let sealed = false;
  let unacknowledgedMount = false;
  let frame: ReturnType<typeof setInterval> | undefined;
  let instance: InkMountInstance | undefined;
  let stopping: Promise<void> | undefined;

  const start = (): void => {
    if (sealed) return;
    // The frame loop drives the throttle (coalesced repaints). unref() so a pending
    // tick never holds the process open past the run's end.
    const f = setInterval(() => {
      store.tick();
    }, FRAME_MS);
    f.unref();
    try {
      unacknowledgedMount = true;
      instance = mount(store);
      unacknowledgedMount = false;
    } catch (err) {
      classified('renderer_failed', err);
      clearInterval(f); // mount threw — don't leak the frame loop (finalize won't run)
      throw err;
    }
    frame = f; // only after a successful mount, so a mount throw leaves no dangling timer
  };

  const stop = (): Promise<void> => {
    if (stopping !== undefined) return stopping;
    if (frame !== undefined) {
      clearInterval(frame);
      frame = undefined;
    }
    const live = instance;
    if (live === undefined)
      return unacknowledgedMount ? new Promise<never>(() => {}) : Promise.resolve();
    // Retain the actual capability until BOTH native acknowledgements succeed.
    const pending = Promise.resolve().then(async () => {
      // Ink registers its beforeExit handler in waitUntilExit and removes it during unmount.
      // Acquire the ACK first; acquiring it after unmount would leak one listener per mount.
      let failed: { readonly cause: unknown } | undefined;
      let exiting: Promise<unknown> | undefined;
      try {
        exiting = live.waitUntilExit();
        void exiting.catch(() => undefined);
      } catch (cause) {
        failed = { cause };
      }
      try {
        live.unmount();
      } catch (cause) {
        failed ??= { cause };
      }
      if (failed !== undefined) throw failed.cause;
      if (exiting === undefined) return await new Promise<never>(() => {});
      await exiting;
      if (instance === live) instance = undefined;
    });
    stopping = pending;
    void pending.then(
      () => {
        if (stopping === pending) stopping = undefined;
      },
      () => {
        if (stopping === pending) stopping = undefined;
      },
    );
    return pending;
  };

  let finalized = false;
  let finalizing: Promise<void> | undefined;
  let terminalNoticed = false;

  const renderer: RunRenderer = {
    seal: () => {
      sealed = true;
      if (frame !== undefined) {
        clearInterval(frame);
        frame = undefined;
      }
    },
    onChildren: (rows) => {
      if (!sealed) store.children(rows);
    },
    onEvent: (event) => {
      if (sealed) return;
      store.apply(event);
      if (
        !terminalNoticed &&
        (event.type === 'run:completed' ||
          event.type === 'run:failed' ||
          event.type === 'run:cancelled')
      ) {
        terminalNoticed = true;
        // The live mount may already be gone, or its last frame may be throttled. State delivery is
        // not visible output. This provisional notice carries no final receipt verdict or raw error.
        const outcome =
          event.type === 'run:completed'
            ? 'completed'
            : event.type === 'run:failed'
              ? 'failed'
              : 'cancelled';
        try {
          const write =
            options.writeTerminalNotice ??
            ((text: string): void => {
              process.stderr.write(text);
            });
          write(`Run ${outcome}; run cleanup is pending.\n`);
        } catch {
          incident('output_failed');
          // A cosmetic sink fault cannot authorize teardown, change the outcome or print a final summary.
        }
      }
    },
    releaseInput: stop,
    suspend: async () => {
      // Release the terminal so a `@clack/prompts` gate card (2.G) can render. Paint the latest live frame
      // first, then unmount WITHOUT writing the summary (that is finalize's job — the run is not over).
      if (!sealed) store.flush();
      await stop();
    },
    resume: () => {
      // Re-mount the live view from the SAME store after the gate prompt. A no-op once finalized (a late
      // resume after teardown must never re-open the TUI) or while already mounted (idempotent).
      if (!finalized && instance === undefined) {
        start();
      }
    },
    finalize: (notice) => {
      if (finalized) return Promise.resolve();
      if (finalizing !== undefined) return finalizing;
      const pending = Promise.resolve().then(async () => {
        if (!sealed) store.flush();
        await stop();
        finalized = true;
        if (sealed) return;
        // Input and host-safe ACKs precede the irreversible summary. A cosmetic write fault
        // cannot revoke those ACKs or authorize a second summary attempt.
        const write =
          options.writeSummary ??
          ((text: string): void => {
            stdout.write(text);
          });
        write(store.summaryText(notice));
      });
      finalizing = pending;
      void pending.then(
        () => {
          if (finalizing === pending) finalizing = undefined;
        },
        () => {
          if (finalizing === pending) finalizing = undefined;
        },
      );
      return pending;
    },
  };
  // Transfer cleanup custody before Ink's constructor can allocate native work and then throw.
  options.creation?.adopt(renderer);
  start();
  return renderer;
}
