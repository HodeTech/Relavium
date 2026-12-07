import { realpathSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';

import { select } from '@clack/prompts';
import { isOwnedStorageFailure, McpAuthorityDatabaseError } from '@relavium/db';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import { ConfigRevisionChangedError, ConfigWriteRefusedError } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  approveMcpNetworkDestination,
  inspectMcpNetworkCredential,
  mcpCredentialRevision,
  McpNetworkCustodyError,
  provisionMcpNetworkCredential,
  readMcpNetworkTarget,
  readMcpWithdrawalTarget,
  withdrawMcpNetworkCredential,
} from '../mcp/network-custody.js';
import { inspectStdioSecret, writeStdioSecret } from '../mcp/stdio-custody.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeInline } from '../render/sanitize.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import {
  isSameSecretTerminal,
  readTerminalSecret,
  TERMINAL_SECRET_CANCELLED,
} from '../secrets/terminal-secret.js';
import type { McpSecretAction } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

function interactiveTerminal(ctx: DispatchContext) {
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
  tty: NonNullable<ReturnType<typeof interactiveTerminal>>,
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

async function reviewCredential(
  tty: NonNullable<ReturnType<typeof interactiveTerminal>>,
  details: readonly string[],
  remove: boolean,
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
        `MCP credential review ${index + 1}/${count}\n${page.join('\n')}\n`,
      );
      if (changed()) return 'terminal_changed';
      const last = index === count - 1;
      const answer = await confirm(
        tty,
        last
          ? remove
            ? 'Withdraw this credential?'
            : 'Approve this HTTPS destination?'
          : 'Continue reviewing?',
        last ? (remove ? 'Remove credential' : 'Approve destination') : 'Continue review',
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

export function mcpSecretCommand(
  action: McpSecretAction,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, async (owned) => {
    const { global, io, commandLifetime } = owned;
    const report = (
      fields: Record<string, unknown>,
      message: string,
      code: ExitCode = EXIT_CODES.success,
    ) => {
      if (global.json)
        writeRecordLines(io, [{ schemaVersion: 1, action: 'mcp ' + action, ...fields }]);
      else if (code === EXIT_CODES.success) io.writeOut(message + '\n');
      else io.writeErr(message + '\n');
      return code;
    };
    const refuse = (reason: string, message: string, outcome?: 'conflict') =>
      report(
        { status: 'refused', reason, ...(outcome === undefined ? {} : { outcome }) },
        message,
        EXIT_CODES.invalidInvocation,
      );
    const cancelled = () =>
      report({ status: 'ok', outcome: 'cancelled' }, 'MCP credential change cancelled.');
    const name = input.positionals[0];
    if (name === undefined || !/^[a-zA-Z0-9._-]{1,64}$/u.test(name))
      return refuse('invalid_secret_name', 'Choose a valid MCP secret name.');
    if (global.configPath !== undefined)
      return refuse(
        'operator_target_required',
        'Manage credentials from the canonical operator config.',
      );
    const home = resolveHomeDir({});
    const context = { home, cwd: global.cwd };
    const server = input.options['server'];
    const remove = action === 'remove-secret';
    const scope = input.options['scope'];
    if (
      scope !== undefined &&
      (server === undefined ||
        (scope !== 'operator' && scope !== 'workspace' && scope !== 'project'))
    )
      return refuse(
        'invalid_scope',
        'Choose operator, workspace or project scope for the named server.',
      );
    const tty = interactiveTerminal(owned);
    const work = commandLifetime?.work;
    const assertAdmitting = () => work?.assertAdmitting();
    try {
      await preparePermissionState();
      assertAdmitting();
      const target =
        typeof server !== 'string'
          ? undefined
          : remove
            ? readMcpWithdrawalTarget(context, server, name, scope)
            : readMcpNetworkTarget(context, server);
      if (typeof server === 'string' && (target === undefined || target.secretName !== name))
        return refuse(
          'binding_required',
          'Choose a declared HTTPS server and its exact secret name.',
        );
      const state = target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
      const previous =
        target === undefined
          ? (inspectStdioSecret(home, name)?.revision ?? 0)
          : (state?.revision ?? 0);
      const revisionOf = (revision: number) =>
        mcpCredentialRevision(target?.subject ?? name, revision);
      const expected = input.options['ifRevision'];
      if (expected !== undefined && expected !== revisionOf(previous))
        return refuse(
          'revision_changed',
          'Read the current credential revision and retry.',
          'conflict',
        );
      if (
        remove &&
        tty === undefined &&
        (input.options['force'] !== true || expected === undefined)
      )
        return refuse(
          'confirmation_required',
          'Use --force and the current --if-revision for headless removal.',
        );
      if (remove && tty === undefined && previous === 0 && state?.cleanupPending !== true)
        return refuse(
          'credential_unavailable',
          'Review the credential in an interactive terminal.',
        );
      if (remove && target !== undefined && previous === 0 && state?.cleanupPending !== true)
        return refuse('credential_unavailable', 'No credential is recorded for this destination.');
      if (tty !== undefined && (target !== undefined || remove)) {
        const details =
          target === undefined
            ? ['Local stdio credential']
            : [
                `Server: ${sanitizeInline(target.name)}`,
                `Source: ${target.source}`,
                ...(target.configFile !== undefined
                  ? [`Configuration: ${target.configFile}`]
                  : target.source === 'operator'
                    ? []
                    : [`Reviewed from: ${realpathSync.native(context.cwd)}`]),
                `HTTPS destination: ${target.endpoint}`,
              ];
        const reviewed = await reviewCredential(tty, [...details, `Secret name: ${name}`], remove);
        if (reviewed === 'terminal_changed')
          return refuse(
            'terminal_changed',
            'Use a stable terminal of at least 36 columns and 13 rows, then retry.',
          );
        if (reviewed !== 'approved') return cancelled();
      }
      if (
        !remove &&
        target !== undefined &&
        state?.destinationApproved !== true &&
        tty === undefined
      )
        return refuse(
          'binding_required',
          'Review this HTTPS destination in an interactive terminal first.',
        );
      let secret: string | undefined;
      if (!remove) {
        const entered =
          tty === undefined
            ? await readSecretFromStdin(
                undefined,
                io.nativeStdin,
                work === undefined ? undefined : { signal: work.signal, onFailure: work.failure },
              )
            : await runSessionPrompt(
                tty.lifetime.invocation,
                tty.lifetime.terminalIo,
                tty.lifetime.work.assertAdmitting,
                tty.lifetime.work.failure,
                (signal) => readTerminalSecret(tty.input, tty.lifetime.terminalIo, name, signal),
                tty.lifetime.work.signal,
              );
        if (entered === TERMINAL_SECRET_CANCELLED) return cancelled();
        if (typeof entered !== 'string' || (secret = entered.trim()).length === 0)
          return refuse(
            'credential_invalid',
            'Provide the credential through masked input or bounded stdin.',
          );
      }
      assertAdmitting();
      let revision: number;
      let cleanupPending = false;
      if (target === undefined) {
        revision = writeStdioSecret(
          home,
          name,
          secret,
          previous,
          createOsKeychainStore(),
          assertAdmitting,
        );
      } else {
        if (secret !== undefined && state?.destinationApproved !== true)
          approveMcpNetworkDestination(context, target);
        const result =
          secret === undefined
            ? withdrawMcpNetworkCredential(context, target, previous, assertAdmitting)
            : provisionMcpNetworkCredential(context, target, secret, previous, assertAdmitting);
        ({ revision, cleanupPending } = result);
      }
      const revisionToken = revisionOf(revision);
      return report(
        { status: 'ok', outcome: 'committed', revision: revisionToken, cleanupPending },
        (remove ? 'MCP credential withdrawn.' : 'MCP credential stored.') +
          (cleanupPending ? ' Keychain cleanup is pending.' : '') +
          `\nCredential revision: ${revisionToken}`,
      );
    } catch (error) {
      if (work?.signal.aborted === true) return cancelled();
      if (
        error instanceof ConfigRevisionChangedError ||
        (error instanceof McpAuthorityDatabaseError && error.reason === 'conflict')
      )
        return refuse(
          'revision_changed',
          'Refresh the MCP credential review and retry.',
          'conflict',
        );
      if (error instanceof McpNetworkCustodyError && error.reason === 'binding_ambiguous')
        return refuse(
          error.reason,
          'Choose the exact operator, workspace or project source with --scope.',
        );
      if (error instanceof McpNetworkCustodyError)
        return refuse(error.reason, 'Review the MCP destination and credential.');
      if (
        error instanceof ConfigWriteRefusedError ||
        error instanceof McpAuthorityDatabaseError ||
        error instanceof KeychainUnavailableError ||
        isOwnedStorageFailure(error)
      )
        return report(
          { status: 'failed', reason: 'custody_unavailable', outcome: 'failed' },
          'MCP credential custody is unavailable. Check the local keychain and operator state.',
          EXIT_CODES.workflowFailed,
        );
      if (error instanceof CliError && error.code === 'invalid_invocation')
        return refuse('invalid_input', 'Review the registration or bounded credential input.');
      throw error;
    }
  });
}
