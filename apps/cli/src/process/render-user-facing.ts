import { shellGuidance } from '../commands/shell-guidance.js';
import { interactiveReport } from './terminal-display.js';
import type { UserFacingError } from './cli-error.js';
import type { CliIo } from './io.js';
import {
  sanitizeInline,
  sanitizeUntrusted,
  sanitizeUntrustedInline,
  stringifyJsonLine,
} from '../render/sanitize.js';

/** Pure diagnostic rendering: classification belongs to the owning boundary. */
export function renderUserFacing(
  userFacing: UserFacingError,
  value: unknown,
  opts: { readonly json: boolean; readonly verbose: boolean },
  io: CliIo,
): void {
  // The error boundary is shared by every command, including JSON diagnostics and verbose stacks. Keep the
  // structured envelope valid while also removing terminal/bidi controls before it reaches stderr.
  const code = sanitizeInline(userFacing.code);
  // The message can carry a provider/MCP/tool string, so it is redacted as well as control-stripped.
  const message = sanitizeUntrustedInline(userFacing.message);
  if (opts.json) {
    io.writeErr(stringifyJsonLine({ type: 'error', code, message }) + '\n');
  } else {
    const missing =
      userFacing.code === 'invalid_invocation' && message.startsWith('no run found with id ');
    io.writeErr(`relavium: ${missing && interactiveReport(io) ? shellGuidance.run : message}\n`);
  }
  // The raw stack is a human-mode debugging affordance only — never under `--json`, where it would
  // mix non-JSON text into the structured stderr diagnostic (error-handling.md: a stack is not machine
  // output). Under `--json` the `{ type: 'error', … }` envelope is the whole stderr diagnostic.
  if (opts.verbose && !opts.json) {
    const stack = ownErrorStack(value);
    if (stack !== undefined) io.writeErr(sanitizeUntrusted(stack) + '\n');
  }
}

/** A foreign throwable can trap prototype or descriptor inspection; never invoke a stack accessor. */
function ownErrorStack(value: unknown): string | undefined {
  try {
    if (!(value instanceof Error)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, 'stack');
    return descriptor !== undefined && 'value' in descriptor && typeof descriptor.value === 'string'
      ? descriptor.value
      : undefined;
  } catch {
    return undefined;
  }
}
