import { stdioSecretTooLong, MAX_STDIO_SECRET_BYTES } from '../secrets/mcp-secret.js';
import { classified, incident } from '../diagnostics/source.js';
import { realpathSync } from 'node:fs';

import { isOwnedStorageFailure, McpAuthorityDatabaseError } from '@relavium/db';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import { ConfigRevisionChangedError, ConfigWriteRefusedError } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  approvedMcpSsePath,
  inspectMcpNetworkCredential,
  McpNetworkCustodyError,
  provisionMcpNetworkCredential,
  readMcpNetworkTarget,
  readMcpWithdrawalTarget,
  withdrawMcpNetworkCredential,
} from '../mcp/network-custody.js';
import { inspectStdioSecret, writeStdioSecret } from '../mcp/stdio-custody.js';
import { mcpInteractiveTerminal, reviewMcpDecision } from '../mcp/terminal-review.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeInline } from '../render/sanitize.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import { readTerminalSecret, TERMINAL_SECRET_CANCELLED } from '../secrets/terminal-secret.js';
import type { McpSecretAction } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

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
    const refuse = (reason: string, message: string, outcome?: 'conflict') => {
      if (
        reason === 'invalid_scope' ||
        reason === 'invalid_secret_name' ||
        reason === 'invalid_input' ||
        reason === 'credential_invalid'
      )
        incident('invocation_refused');
      return report(
        { status: 'refused', reason, ...(outcome === undefined ? {} : { outcome }) },
        message,
        EXIT_CODES.invalidInvocation,
      );
    };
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
    const privateName = containsCredentialText(name);
    if (privateName && !remove)
      return refuse('invalid_secret_name', 'Use a named reference for the credential.');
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
    const tty = mcpInteractiveTerminal(owned);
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
      const declaredPath = input.options['sseContinuationPath'];
      const continuationPath =
        typeof declaredPath === 'string' && target?.transport === 'sse'
          ? approvedMcpSsePath(declaredPath, target.endpoint)
          : state?.continuationPath;
      if (
        declaredPath !== undefined &&
        (target?.transport !== 'sse' ||
          continuationPath === undefined ||
          (tty === undefined && continuationPath !== state?.continuationPath))
      )
        return refuse(
          'sse_continuation_review_required',
          'Review the exact same-origin SSE continuation path in an interactive terminal.',
        );
      const expected = input.options['ifRevision'];
      const stdio = target === undefined ? inspectStdioSecret(home, name) : undefined;
      const reviewedVersion = state?.mutationVersion ?? stdio?.token;
      if (reviewedVersion === undefined)
        return refuse('credential_unavailable', 'Review this credential.');
      const credentialRecorded =
        state === undefined ? stdio?.state !== undefined : state.revision > 0;
      if (expected !== undefined && expected !== reviewedVersion)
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
      if (remove && tty === undefined && !credentialRecorded && state?.cleanupPending !== true)
        return refuse(
          'credential_unavailable',
          'Review the credential in an interactive terminal.',
        );
      if (remove && target !== undefined && !credentialRecorded && state?.cleanupPending !== true)
        return refuse('credential_unavailable', 'No credential is recorded for this destination.');
      if (tty !== undefined && (target !== undefined || remove)) {
        const details =
          target === undefined
            ? ['Local stdio credential']
            : [
                containsCredentialText(target.name)
                  ? 'Server name withheld'
                  : 'Server: ' + sanitizeInline(target.name),
                `Source: ${target.source}`,
                ...(target.configFile !== undefined
                  ? [`Configuration: ${target.configFile}`]
                  : target.source === 'operator'
                    ? []
                    : [`Reviewed from: ${realpathSync.native(context.cwd)}`]),
                `HTTPS destination: ${target.endpoint}`,
                ...(continuationPath === undefined
                  ? target.transport === 'sse'
                    ? ['SSE POST · Exact stream URL only.']
                    : []
                  : [`Approved POST path: ${continuationPath}`]),
              ];
        const reviewed = await reviewMcpDecision(
          tty,
          [...details, privateName ? 'Credential reference withheld' : 'Secret name: ' + name],
          {
            title: 'MCP credential review',
            question: remove ? 'Withdraw this credential?' : 'Approve this HTTPS destination?',
            label: remove ? 'Remove credential' : 'Approve destination',
          },
        );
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
      if (target === undefined && secret !== undefined && stdioSecretTooLong(secret))
        return refuse(
          'credential_invalid',
          `Use a credential of at most ${MAX_STDIO_SECRET_BYTES} bytes.`,
        );
      let revisionToken: string;
      let cleanupPending = false;
      if (target === undefined) {
        revisionToken = writeStdioSecret(
          home,
          name,
          secret,
          reviewedVersion,
          createOsKeychainStore(),
          assertAdmitting,
        );
      } else {
        const approval =
          tty === undefined
            ? undefined
            : continuationPath === undefined
              ? {}
              : { continuationPath };
        const result =
          secret === undefined
            ? withdrawMcpNetworkCredential(context, target, reviewedVersion, assertAdmitting)
            : provisionMcpNetworkCredential(
                context,
                target,
                secret,
                reviewedVersion,
                assertAdmitting,
                undefined,
                approval,
              );
        revisionToken = result.mutationVersion;
        cleanupPending = result.cleanupPending;
      }
      if (cleanupPending) incident('cleanup_pending');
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
      ) {
        const failureSite = () => {
          if (error instanceof KeychainUnavailableError) return 'credential_failed';
          if (error instanceof ConfigWriteRefusedError) return 'access_failed';
          return 'storage_failed';
        };
        classified(failureSite(), error);
        return report(
          { status: 'failed', reason: 'custody_unavailable', outcome: 'failed' },
          'MCP credential custody is unavailable. Check the local keychain and operator state.',
          EXIT_CODES.workflowFailed,
        );
      }
      if (error instanceof CliError && error.code === 'invalid_invocation')
        return refuse('invalid_input', 'Review the registration or bounded credential input.');
      throw error;
    }
  });
}
