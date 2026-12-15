import { detectOutputMode, isCiEnv } from '../process/output-mode.js';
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
  const mode = detectOutputMode({
    stdoutIsTty: io.stdoutIsTty,
    json: global.json,
    ci: isCiEnv(io.env),
  });
  if (mode === 'tui') return undefined;
  return (output, options, creation) => {
    creation?.acknowledgeNoAcquisition();
    return options.json ? createJsonRenderer(output) : createPlainRenderer(output);
  };
}
