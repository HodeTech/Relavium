import { setImmediate } from 'node:timers/promises';

import { select } from '@clack/prompts';

import { runSessionPrompt } from '../chat/session-prompt.js';
import type { DispatchContext } from '../commands/input.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { isSameSecretTerminal } from '../secrets/terminal-secret.js';

export function mcpInteractiveTerminal(ctx: DispatchContext) {
  const lifetime = ctx.commandLifetime;
  const input = lifetime?.terminalIo.nativeStdin;
  const output = lifetime?.terminalIo.nativeStdout;
  if (
    lifetime === undefined ||
    input === undefined ||
    output === undefined ||
    !isInteractiveTerminal({
      stdoutIsTty: ctx.io.stdoutIsTty,
      stdinIsTty: ctx.io.stdinIsTty,
      env: ctx.io.env,
      json: ctx.global.json,
    }) ||
    !isSameSecretTerminal(input, output)
  )
    return undefined;
  return { lifetime, input, output };
}

async function confirm(
  tty: NonNullable<ReturnType<typeof mcpInteractiveTerminal>>,
  message: string,
  label: string,
): Promise<boolean> {
  const { lifetime, input, output } = tty;
  const { work, terminalIo } = lifetime;
  return (
    (await runSessionPrompt(
      work.invocation,
      terminalIo,
      work.assertAdmitting,
      work.failure,
      (signal) =>
        select({
          message,
          initialValue: 'cancel',
          options: [
            { value: 'cancel', label: 'Cancel' },
            { value: 'apply', label },
          ],
          input,
          output,
          signal,
        }),
      work.signal,
    )) === 'apply'
  );
}

export async function reviewMcpDecision(
  tty: NonNullable<ReturnType<typeof mcpInteractiveTerminal>>,
  details: readonly string[],
  action: { readonly title: string; readonly question: string; readonly label: string },
): Promise<'approved' | 'cancelled' | 'terminal_changed'> {
  const { output, lifetime } = tty;
  const { columns, rows } = output;
  if (!Number.isInteger(columns) || columns < 36 || !Number.isInteger(rows) || rows < 13)
    return 'terminal_changed';
  const width = columns - 1;
  const pageSize = rows - 10;
  const lines = details.flatMap((line) => {
    // Use explicit code points for characters whose rendering changes terminal width.
    const printable = line.replace(
      /[^ -~]/gu,
      (value) => '\\u{' + (value.codePointAt(0) ?? 0).toString(16) + '}',
    );
    const result: string[] = [];
    for (let offset = 0; offset < printable.length; offset += width)
      result.push(printable.slice(offset, offset + width));
    return result;
  });
  let resized = false;
  const resize = () => {
    resized = true;
  };
  const changed = () => resized || columns !== output.columns || rows !== output.rows;
  output.on('resize', resize);
  try {
    const count = Math.ceil(lines.length / pageSize);
    for (let index = 0; index < count; index += 1) {
      if (changed()) return 'terminal_changed';
      const page = lines.slice(index * pageSize, (index + 1) * pageSize);
      await lifetime.io.writeOutAcknowledged(
        `${action.title} ${index + 1}/${count}\n${page.join('\n')}\n`,
      );
      if (changed()) return 'terminal_changed';
      const last = index === count - 1;
      const answer = await confirm(
        tty,
        last ? action.question : 'Continue reviewing?',
        last ? action.label : 'Continue review',
      );
      await setImmediate();
      lifetime.work.assertAdmitting();
      if (changed()) return 'terminal_changed';
      if (!answer) return 'cancelled';
    }
    return 'approved';
  } finally {
    output.off('resize', resize);
  }
}
