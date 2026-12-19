import { classified, incident } from '../diagnostics/source.js';
import { shellProgress } from '../process/terminal-display.js';
import { isOwnedStorageFailure, McpAuthorityDatabaseError } from '@relavium/db';

import { createConsentGate } from '../engine/mcp-consent-gate.js';
import { fingerprint, isMcpConsentDigest, StdioResolutionError } from '../engine/mcp-consent.js';
import type { StdioConsentGate } from '../engine/mcp-servers.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { currentMcpAttachmentTarget, prepareMcpStdioTestTarget } from '../mcp/attachment-target.js';
import { createBoundConsentPrompter } from '../mcp/consent-prompt.js';
import { mcpDiscoveryKey, retainMcpDiscovery } from '../mcp/discovery-cache.js';
import {
  inspectMcpNetworkCredential,
  mcpNetworkAuthorization,
  readMcpNetworkTarget,
} from '../mcp/network-custody.js';
import { hasUnsafeMcpRegistrationFields } from '../mcp/registration-field-safety.js';
import { mcpRegistrationSelectionNamespace, readMcpRegistrations } from '../mcp/registrations.js';
import { testMcpConnection } from '../mcp/test-connection.js';
import { resolveHomeDir } from '../config/load.js';
import { globalConfigPath, withMcpOperatorClaim } from '../config/write.js';
import { CliError } from '../process/cli-error.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { createNativeProcessController } from '../process/native-process-owner.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { runSessionPrompt } from '../chat/session-prompt.js';
import { createMcpSecretResolver } from '../secrets/mcp-secret.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

class McpTestConsentRefused extends Error {}

function classifyTestConsent(gate: StdioConsentGate): StdioConsentGate {
  return async (...args) => {
    try {
      return await gate(...args);
    } catch (error) {
      if (error instanceof CliError && error.code === 'invalid_invocation')
        throw new McpTestConsentRefused();
      throw error;
    }
  };
}

export function mcpTestCommand(input: CommandInput, ctx: DispatchContext): Promise<ExitCode> {
  return withCommandLifetime(ctx, async (owned) => {
    const { global, io, commandLifetime } = owned;
    const report = (details: Record<string, unknown>, message: string, code: ExitCode) => {
      if (global.json) writeRecordLines(io, [{ schemaVersion: 1, action: 'mcp test', ...details }]);
      else if (code === EXIT_CODES.success) io.writeOut(message + '\n');
      else io.writeErr(message + '\n');
      return code;
    };
    const home = resolveHomeDir({});
    const work = commandLifetime?.work;
    const name = input.positionals[0];
    const allowed = input.options['allowMcpStdio'];
    const allowedDigests: readonly string[] = Array.isArray(allowed) ? allowed : [];
    if (allowedDigests.some((value) => !isMcpConsentDigest(value))) {
      incident('invocation_refused');
      return report(
        { status: 'refused', reason: 'invalid_stdio_digest' },
        'Use an exact stdio consent digest from a connection review.',
        EXIT_CODES.invalidInvocation,
      );
    }
    const context = {
      home,
      cwd: global.cwd,
      ...(global.configPath === undefined ? {} : { configPath: global.configPath }),
    };
    const entry = readMcpRegistrations(context).find(
      ({ registration }) => registration.name === name,
    );
    if (entry === undefined || entry.registration.disabled === true)
      return report(
        { status: 'refused', reason: 'registration_unavailable' },
        'Choose an enabled MCP registration from the local list.',
        EXIT_CODES.invalidInvocation,
      );
    if (
      mcpRegistrationSelectionNamespace(entry.registration.name).startsWith('legacy/') ||
      hasUnsafeMcpRegistrationFields(entry.registration, { allowLiteralEnvironment: true })
    )
      return report(
        { status: 'refused', reason: 'credential_fields', transport: entry.registration.transport },
        'Review the registration name and replace credential values with named MCP secret references.',
        EXIT_CODES.invalidInvocation,
      );
    const tty =
      commandLifetime !== undefined &&
      isInteractiveTerminal({
        stdoutIsTty: io.stdoutIsTty,
        stdinIsTty: io.stdinIsTty,
        env: io.env,
        json: global.json,
      });
    const prompt =
      tty && commandLifetime !== undefined
        ? createBoundConsentPrompter(commandLifetime.terminalIo)
        : undefined;
    try {
      const startedAt = Date.now();
      await preparePermissionState();
      work?.assertAdmitting();
      const target =
        entry.registration.auth === undefined
          ? undefined
          : readMcpNetworkTarget(context, entry.registration.name, entry);
      const binding = target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
      if (entry.registration.auth !== undefined && binding?.ready !== true)
        return report(
          {
            status: 'refused',
            reason: 'credential_binding_required',
            transport: entry.registration.transport,
          },
          'Review the destination and store an MCP credential before testing.',
          EXIT_CODES.invalidInvocation,
        );
      const program =
        entry.registration.transport === 'stdio' && entry.source !== 'operator-alternate'
          ? await prepareMcpStdioTestTarget(context, entry)
          : undefined;
      if (
        entry.registration.transport === 'stdio' &&
        entry.source !== 'operator-alternate' &&
        program === undefined
      )
        return report(
          { status: 'refused', reason: 'registration_unavailable' },
          'Review the local MCP program and its credential references.',
          EXIT_CODES.invalidInvocation,
        );
      const cacheKey = await mcpDiscoveryKey(context, entry).catch(() => undefined);
      const consent = classifyTestConsent(
        createConsentGate({
          homeDir: home,
          global,
          io,
          allowedDigests,
          ...(work === undefined ? {} : { signal: work.signal }),
          ...(prompt === undefined || commandLifetime === undefined
            ? {}
            : {
                prompt: (subject, options) =>
                  runSessionPrompt(
                    commandLifetime.invocation,
                    commandLifetime.terminalIo,
                    commandLifetime.work.assertAdmitting,
                    commandLifetime.work.failure,
                    () => prompt(subject, options),
                    commandLifetime.work.signal,
                  ),
              }),
        }),
      );
      const progress = shellProgress(io, global);
      const result = await testMcpConnection(
        entry,
        {
          cwd: global.cwd,
          ...(target === undefined || binding === undefined
            ? {}
            : {
                authorizeBearer: (ref) =>
                  ref.registrationName === target.name &&
                  ref.auth?.secret === target.secretName &&
                  ref.url !== undefined &&
                  new URL(ref.url).href === target.endpoint
                    ? mcpNetworkAuthorization(context, target, binding.bindingVersion)
                    : undefined,
              }),
          ...(work === undefined
            ? {}
            : {
                connectSignal: work.signal,
                assertAdmitting: work.assertAdmitting,
                work: work.work,
              }),
          nativeProcesses: createNativeProcessController(owned.invocation?.registry),
          resolveSecret: (secret) =>
            createMcpSecretResolver(io.env, createOsKeychainStore())(secret),
          ...(entry.source === 'operator' ? { artifact: globalConfigPath(home) } : {}),
          consentGate: async (...args) => {
            const approvals = await consent(...args);
            const spawn = program === undefined ? undefined : approvals.get(program.id);
            if (
              program !== undefined &&
              (spawn === undefined || fingerprint(spawn) !== fingerprint(program.spawn))
            )
              throw new McpTestConsentRefused();
            progress(entry.registration.transport === 'stdio' ? 'local' : 'network');
            return approvals;
          },
          ...(program === undefined
            ? {}
            : {
                guardStdioStart: (_serverId, start) => {
                  withMcpOperatorClaim(
                    home,
                    (verify) => {
                      work?.assertAdmitting();
                      verify();
                      if (!currentMcpAttachmentTarget(program)) throw new McpTestConsentRefused();
                      start();
                    },
                    true,
                  );
                },
              }),
          onCloseError: (_server, cause) => work?.cleanupUncertain(cause),
        },
        cacheKey === undefined
          ? undefined
          : (live, current, unsupported) =>
              retainMcpDiscovery(
                context,
                entry,
                cacheKey,
                live,
                startedAt,
                () => work?.assertAdmitting(),
                current,
                unsupported,
              ),
        program,
        context,
        binding?.bindingVersion,
        {
          key: cacheKey,
          startedAt,
          onCleanupUnconfirmed(warning) {
            if (!global.json) io.writeErr(warning + '\n');
          },
        },
      );
      return report(
        {
          status: result.discovery === 'partial' ? 'partial' : 'ok',
          ...(result.discovery === 'partial' ? { reason: 'partial_discovery' } : {}),
          ...result,
          transport: entry.registration.transport,
        },
        result.discovery === 'not_supported'
          ? 'MCP connection succeeded. The server offers no tool capability.'
          : `MCP discovery ${result.discovery}. ${result.tools} tools available. ${result.skipped} skipped.`,
        result.discovery === 'partial' ? EXIT_CODES.workflowFailed : EXIT_CODES.success,
      );
    } catch (error) {
      if (work?.signal.aborted === true)
        return report(
          { status: 'ok', outcome: 'cancelled' },
          'MCP connection test cancelled.',
          EXIT_CODES.success,
        );
      if (error instanceof McpAuthorityDatabaseError || isOwnedStorageFailure(error)) {
        classified('storage_failed', error);
        return report(
          {
            status: 'failed',
            reason: 'custody_unavailable',
            transport: entry.registration.transport,
          },
          'MCP credential custody is unavailable. Check the local keychain and operator state.',
          EXIT_CODES.workflowFailed,
        );
      }
      if (error instanceof McpTestConsentRefused)
        return report(
          {
            status: 'refused',
            reason: 'stdio_consent_required',
            transport: entry.registration.transport,
          },
          'Review the stdio program or supply its exact consent digest before testing.',
          EXIT_CODES.invalidInvocation,
        );
      if (error instanceof StdioResolutionError) {
        classified('mcp_failed', error);
        return report(
          {
            status: 'refused',
            reason: 'stdio_unavailable',
            transport: entry.registration.transport,
          },
          'Review the local MCP executable and working directory.',
          EXIT_CODES.invalidInvocation,
        );
      }
      if (!(error instanceof CliError)) throw error;
      classified('mcp_failed', error);
      return report(
        { status: 'failed', reason: 'connection_refused', transport: entry.registration.transport },
        'MCP connection could not complete. Review the server and its consent.',
        EXIT_CODES.workflowFailed,
      );
    }
  });
}
