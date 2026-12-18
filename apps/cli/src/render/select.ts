import { CliError } from '../process/cli-error.js';
import type { RendererCreationOwner } from '../commands/workflow-terminal.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { headlessRenderer } from './headless.js';
import { createInkRenderer } from './tui/ink-renderer.js';
import type { RunRenderer } from './renderer.js';

/**
 * Pick the {@link RunRenderer} for a `relavium run` from the resolved output mode (the "Output modes" table
 * in [commands.md](../../../../docs/reference/cli/commands.md)): the `ink` TUI when an interactive TTY is
 * attached, the NDJSON renderer under `--json`, and the plain line renderer otherwise (no-TTY / `CI=true`).
 * All three are the same `onEvent` seam over one bus — "renderer, not a fork" (2.F / 2.K).
 */
export function selectRenderer(
  io: CliIo,
  global: GlobalOptions,
  creation?: RendererCreationOwner,
): RunRenderer {
  const headless = headlessRenderer(io, global);
  if (headless) return headless(io, global, creation);
  if (io.nativeStdout === undefined || io.nativeStdin === undefined) {
    creation?.acknowledgeNoAcquisition();
    throw new CliError('cli_internal', '');
  }
  // The ink renderer takes the real stdout stream directly (not the CliIo text seam): ink needs a
  // NodeJS.WriteStream for cursor control / raw mode / terminal dimensions, which `writeOut(text)` cannot
  // represent. Production reaches this only in TUI mode; native fixtures supply their own inert TTY ports.
  return createInkRenderer({
    color: global.color,
    display: global.display,
    stdout: io.nativeStdout,
    stdin: io.nativeStdin,
    ...(creation === undefined ? {} : { creation }),
    writeTerminalNotice: (text) => io.writeErr(text),
  });
}
