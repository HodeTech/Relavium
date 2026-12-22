import { terminalDisplay } from '../process/terminal-display.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import type { RendererCreationOwner } from '../commands/workflow-terminal.js';
import { createJsonRenderer, createPlainRenderer, type RunRenderer } from './renderer.js';

type RendererSelector = (
  io: CliIo,
  global: GlobalOptions,
  creation?: RendererCreationOwner,
) => RunRenderer;

/** Choose a synchronous factory without acquiring a terminal or importing its renderer. */
export function headlessRenderer(io: CliIo, global: GlobalOptions): RendererSelector | undefined {
  const interactive = isInteractiveTerminal({
    stdinIsTty: io.stdinIsTty,
    stdoutIsTty: io.stdoutIsTty,
    json: global.json,
    env: io.env,
  });
  if (interactive && terminalDisplay(io).cursor) return undefined;
  return (output, options, creation) => {
    creation?.acknowledgeNoAcquisition();
    return options.json ? createJsonRenderer(output) : createPlainRenderer(output);
  };
}
