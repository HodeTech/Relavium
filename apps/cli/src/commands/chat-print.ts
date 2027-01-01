import type { SessionHandle, SessionStreamHandleEvent } from '@relavium/core';

import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { readAllStdin } from '../process/read-stdin.js';
import {
  sanitizeUntrustedInline,
  stringifyJsonLine,
  stripTerminalControls,
} from '../render/sanitize.js';
import { addReceipt, meterForms, type Meter } from '../render/usage-summary.js';
import { keyToken } from '../render/tui/legend.js';
import { blockedReply, replyProgress } from '../render/tui/chat-recovery.js';
import {
  sessionJsonEvent,
  ownSessionOutput,
  ownSessionSubscriber,
} from '../chat/session-presentation.js';
import type { SessionWorkOwner } from '../chat/session-work-owner.js';

export const EMPTY_PRINT_PROMPT =
  'chat: --print needs a prompt. Pass it as the value of -p, or use "-p -" to read it from standard input.';

export async function readPrintPrompt(
  value: string,
  io: CliIo,
  owner?: SessionWorkOwner,
): Promise<string> {
  if (value !== '-') {
    if (value.trim().length === 0) throw new CliError('invalid_invocation', EMPTY_PRINT_PROMPT);
    return value;
  }
  if (io.stdinIsTty)
    await io.writeErrAcknowledged(
      `reading the prompt from stdin — finish with ${keyToken('Ctrl+D')} (${keyToken('Ctrl+Z')}, ${keyToken('Enter')} on Windows); for an interactive session run \`relavium chat\`\n`,
    );
  const result = await readAllStdin(
    io.stdin,
    owner === undefined ? undefined : { signal: owner.signal, onFailure: owner.failure },
    {
      bytes: 1024 * 1024,
      exceeded: () =>
        new CliError('invalid_invocation', 'chat: the prompt from standard input exceeds 1 MiB.'),
    },
  );
  if (result.trim().length === 0)
    throw new CliError('invalid_invocation', 'chat: standard input did not contain a prompt.');
  return result;
}

type Completed = Extract<SessionStreamHandleEvent, { type: 'session:turn_completed' }>;

function failureCode(event: Completed): string | undefined {
  if (event.interruption?.reason === 'denied' || event.interruption?.reason === 'turn_limit')
    return event.interruption.reason;
  if (event.error !== undefined) return event.error.code;
  if (event.stopReason !== 'stop') return event.stopReason;
  return undefined;
}

// Only a fixed host diagnostic can add advice. Provider text stays out of stderr.
export function printFailure(
  code: string,
  message: string | undefined,
  verbosity: GlobalOptions['verbosity'],
  toolsRan = false,
  completed?: Completed,
): string {
  const summary = 'turn failed: ' + code + '\n';
  if (verbosity !== 'quiet' && code === 'turn_limit' && completed?.interruption?.responseLimit) {
    const line = blockedReply(completed.interruption.responseLimit, replyProgress(completed));
    if (line) return summary + line + ' Check earlier effects before requesting smaller groups.\n';
  }
  if (
    verbosity === 'quiet' ||
    code !== 'validation' ||
    message !== 'The request exceeds the approved route limit.'
  )
    return summary;
  return (
    summary +
    'The request exceeds the approved route limit. Shorten the input or review /models in interactive chat.\n' +
    (toolsRan ? 'Check earlier tool effects before repeating this turn.\n' : '')
  );
}

function footer(event: Completed, model: string | undefined, meter: Meter): string {
  const usage = meterForms(
    meter,
    event.usageCoverage,
    event.cumulativeCostMicrocents ?? Number.NaN,
    event.cumulativeUnpricedCalls ?? 0,
  );
  const prefix = model === undefined ? '' : `${sanitizeUntrustedInline(model).slice(0, 120)} · `;
  return `${prefix}${usage.full} · session ${sanitizeUntrustedInline(event.sessionId)}\n`;
}

export async function drivePrint(args: {
  readonly handle: SessionHandle;
  readonly start: () => void;
  readonly activate: () => void | Promise<void>;
  readonly send: () => Promise<void>;
  readonly finalize: () => void;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly owner?: SessionWorkOwner;
  readonly subscribeInterrupt?: (listener: () => void) => () => void;
}): Promise<ExitCode> {
  const io = ownSessionOutput(args.io, args.owner);
  let meter: Meter = { tokens: 0, calls: 0, incomplete: false };
  let completed: Completed | undefined;
  let toolsRan = false;
  let model: string | undefined;
  let text = '';
  const unsubscribe = args.handle.subscribe(
    ownSessionSubscriber(args.owner, (event) => {
      if (event.type === 'session:turn_completed') completed = event;
      if (args.global.json) {
        io.writeOut(`${stringifyJsonLine(sessionJsonEvent(event))}\n`);
        return;
      }
      if (event.type === 'cost:updated') meter = addReceipt(meter, event);
      if (event.type === 'session:started') model = event.model;
      if (event.type === 'agent:token') text += event.token;
      if (event.type === 'agent:tool_call') {
        toolsRan = true;
        text = '';
        if (args.global.verbosity === 'verbose')
          io.writeErr(`tool: ${sanitizeUntrustedInline(event.toolId).slice(0, 120)}\n`);
      }
    }),
  );
  let removeInterrupt: (() => void) | undefined;
  try {
    removeInterrupt = args.subscribeInterrupt?.(() => {
      try {
        args.finalize();
      } finally {
        args.owner?.invocation.finiteExit.signal(2);
      }
    });
    args.owner?.assertAdmitting();
    args.start();
    await args.activate();
    args.owner?.assertAdmitting();
    await args.send();
    args.owner?.assertAdmitting();
    if (completed === undefined) throw new CliError('cli_internal', '');
    const failure = failureCode(completed);
    if (!args.global.json) {
      if (failure !== undefined) {
        await io.writeErrAcknowledged(
          printFailure(
            failure,
            completed.error?.message,
            args.global.verbosity,
            toolsRan || Boolean(completed.toolHistory?.length || completed.toolStop),
            completed,
          ),
        );
      } else {
        const reply = stripTerminalControls(text).replace(/\n+$/u, '');
        if (reply.length > 0) await io.writeOutAcknowledged(`${reply}\n`);
        else await io.writeErrAcknowledged('note: the turn ended without reply text\n');
      }
      if (args.global.verbosity !== 'quiet')
        await io.writeErrAcknowledged(
          footer(completed, args.global.verbosity === 'verbose' ? model : undefined, meter),
        );
    }
    return failure === undefined ? EXIT_CODES.success : EXIT_CODES.workflowFailed;
  } catch (cause) {
    if (args.owner?.isStoppedFailure(cause) === true) return EXIT_CODES.chatEnded;
    throw cause;
  } finally {
    try {
      args.finalize();
    } finally {
      removeInterrupt?.();
      unsubscribe();
    }
  }
}
