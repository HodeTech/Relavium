import { shouldEmitCategory } from './diagnostic-policy.js';
import type { CliIo } from './io.js';
import type { GlobalOptions } from './options.js';
import { interactiveReport } from './terminal-display.js';

const progress = {
  catalog: 'Refreshing the public model catalog from models.dev...',
  accounts: 'Checking available models with connected providers...',
  provider: 'Checking the selected provider connection...',
  batch: 'Checking the authorized provider connections...',
  network: 'Discovering tools on the configured MCP server...',
  local: 'Checking tools on the local MCP server...',
};
export function showShellProgress(io: CliIo, global: GlobalOptions) {
  return (
    shouldEmitCategory(global, 'decoration') &&
    interactiveReport(io) &&
    (io.nativeStderr === undefined || io.nativeStderr.isTTY === true)
  );
}

/** One notice per operation. The caller decides when the first request
 * is eligible. Never interpolate a provider ID, destination or secret. */
export function shellProgress(io: CliIo, global: GlobalOptions) {
  let sent = false;
  return (step: keyof typeof progress) => {
    if (sent || !showShellProgress(io, global)) return;
    sent = true;
    io.writeErr(progress[step] + '\n');
  };
}
