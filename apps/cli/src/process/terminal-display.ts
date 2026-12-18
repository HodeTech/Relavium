import type { CliIo } from './io.js';
import type { GlobalOptions } from './options.js';
import { isInteractiveTerminal } from './output-mode.js';

export type Palette = 'terminal' | 'pastel-dark' | 'pastel-light';

export interface TerminalDisplay {
  readonly cursor: boolean;
  readonly unicode: boolean;
  readonly trueColor: boolean;
}

type DisplaySignals = Pick<CliIo, 'env' | 'verifiedConsole'>;

/** Passive only. An absent descriptor requires positive host evidence.
 * Neither a colour flag nor a colour-depth claim establishes cursor control.
 */
export function terminalDisplay({ env, verifiedConsole }: DisplaySignals): TerminalDisplay {
  const term = env['TERM']?.trim().toLowerCase();
  const cursor = term ? term !== 'dumb' && term !== 'unknown' : verifiedConsole === true;
  const locale = env['LC_ALL'] || env['LC_CTYPE'] || env['LANG'];
  const unicode = locale ? /(?:^|[.])utf-?8(?:@.*)?$/iu.test(locale) : true;
  const trueColor =
    /^(?:24bit|truecolor)$/iu.test(env['COLORTERM'] ?? '') || term?.endsWith('-direct') === true;
  return { cursor, unicode, trueColor };
}

/** Human detail on a live terminal only. Call after the JSON branch has
 * returned. Redirection and CI retain the command's plain output contract. */
export function interactiveReport(io: CliIo): boolean {
  return (
    isInteractiveTerminal({
      stdinIsTty: io.stdinIsTty,
      stdoutIsTty: io.stdoutIsTty,
      env: io.env,
      json: false,
    }) && terminalDisplay(io).cursor
  );
}

/**
 * Record the capabilities before loading a renderer. A scripted invocation
 * retains its original options and must never receive a screen advisory.
 */
export function admitScreen(io: CliIo, global: GlobalOptions): GlobalOptions | undefined {
  if (
    !isInteractiveTerminal({
      stdinIsTty: io.stdinIsTty,
      stdoutIsTty: io.stdoutIsTty,
      env: io.env,
      json: global.json,
    })
  )
    return global;
  const terminal = terminalDisplay(io);
  if (terminal.cursor) return Object.freeze({ ...global, terminal });
  io.writeErr('Use a terminal with cursor positioning or run relavium --help.\n');
  return undefined;
}
