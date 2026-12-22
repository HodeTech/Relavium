import { classified, incident } from '../diagnostics/source.js';
import { multiselect } from '@clack/prompts';
import { isOwnedStorageFailure, McpAuthorityDatabaseError } from '@relavium/db';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  withMcpOperatorClaim,
} from '../config/write.js';
import { createConsentGate } from '../engine/mcp-consent-gate.js';
import { fingerprint, isMcpConsentDigest, StdioResolutionError } from '../engine/mcp-consent.js';
import {
  closePreparedMcp,
  connectAgentMcp,
  McpConnectionFailedError,
} from '../engine/mcp-servers.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  assertMcpAttachmentPurpose,
  McpDetachRequired,
  approveMcpAttachment,
  McpListingUnavailable,
  McpAttachmentTooLargeError,
  inspectMcpAttachment,
  mcpLiveToolProofs,
  mcpAttachmentVersion,
  withdrawMcpAttachment,
  type McpAttachedTool,
} from '../mcp/attachment-authority.js';
import {
  currentMcpAttachmentTarget,
  prepareNetworkAttachmentTarget,
  prepareMcpAttachmentTarget,
} from '../mcp/attachment-target.js';
import { createBoundConsentPrompter } from '../mcp/consent-prompt.js';
import { prepareMcpAttachmentReview, prepareMcpReplacement } from '../mcp/attachment-review.js';
import { networkAutoPermission, withdrawNetworkAuto } from '../mcp/network-permission.js';
import { mcpRegistrationSelectionNamespace, readMcpRegistrations } from '../mcp/registrations.js';
import { mcpToolRetirements } from '../mcp/tool-retirement.js';
import { installedNetworkProfiles } from '../web/installed-profiles.js';
import { mcpInspectionProfiles } from '../mcp/management-view.js';
import { mcpInteractiveTerminal, reviewMcpDecision } from '../mcp/terminal-review.js';
import { CliError } from '../process/cli-error.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { createNativeProcessController } from '../process/native-process-owner.js';
import { writeRecordLines } from '../render/records.js';
import { createMcpSecretResolver } from '../secrets/mcp-secret.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import type { McpAttachmentAction } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

async function selectTools(
  tty: NonNullable<ReturnType<typeof mcpInteractiveTerminal>>,
  tools: readonly Pick<McpAttachedTool, 'id'>[],
  summary?: (id: string) => string | undefined,
): Promise<readonly string[]> {
  const { lifetime, input, output } = tty;
  const { work, terminalIo } = lifetime;
  const result = await runSessionPrompt(
    work.invocation,
    terminalIo,
    work.assertAdmitting,
    work.failure,
    (signal) =>
      multiselect({
        message: 'Choose the tools to attach',
        options: tools.map(({ id }) => ({
          value: id,
          label: summary?.(id) ? id + ' · ' + summary(id) : id,
        })),
        required: true,
        maxItems: Math.max(2, Math.min(12, (output.rows || 14) - 10)),
        input,
        output,
        signal,
      }),
    work.signal,
  );
  return Array.isArray(result) ? result : [];
}

export function mcpAttachmentCommand(
  action: McpAttachmentAction,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, async (owned) => {
    const { global, io, commandLifetime } = owned;
    const scope = input.options['scope'];
    const name = input.positionals[0];
    const work = commandLifetime?.work;
    const assertAdmitting = () => work?.assertAdmitting();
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
    const refuse = (reason: string, message: string, conflict = false) => {
      if (
        reason === 'invalid_scope' ||
        reason === 'invalid_name' ||
        reason === 'invalid_stdio_digest' ||
        reason === 'selection_too_large'
      )
        incident('invocation_refused');
      return report(
        { status: 'refused', reason, ...(conflict ? { outcome: 'conflict' } : {}) },
        message,
        EXIT_CODES.invalidInvocation,
      );
    };
    const cancelled = () =>
      report({ status: 'ok', outcome: 'cancelled' }, 'MCP attachment review cancelled.');
    const committed = (revision: string, message: string) =>
      report(
        { status: 'ok', outcome: 'committed', scope, revision },
        message + '\nAttachment revision: ' + revision,
      );
    if (scope !== 'operator' && scope !== 'project')
      return refuse('invalid_scope', 'Choose --scope operator or --scope project.');
    if (
      name === undefined ||
      name.length === 0 ||
      name.length > 128 ||
      /[\p{Cc}\p{Cf}]/u.test(name)
    )
      return refuse('invalid_name', 'Choose a valid MCP registration name.');
    if (global.configPath !== undefined)
      return refuse(
        'operator_target_required',
        'Use the canonical operator state for MCP attachments.',
      );
    const home = resolveHomeDir({});
    const context = { home, cwd: global.cwd };
    const tty = mcpInteractiveTerminal(owned);
    try {
      await preparePermissionState();
      assertAdmitting();
      const existing = inspectMcpAttachment(context, name, scope);
      if (action === 'detach') {
        if (existing?.state === 'repair_required')
          return refuse(
            'attachment_repair_required',
            'Review the attachment again to repair local state.',
          );
        if (existing === undefined)
          return refuse('attachment_unknown', 'No attachment is recorded for that name and scope.');
        const auto =
          input.options['autoOnly'] === true
            ? networkAutoPermission(context, name, scope)
            : undefined;
        if (
          auto &&
          (existing.state !== 'approved' ||
            !existing.payload.networkPurpose ||
            auto.state === 'off')
        )
          return refuse('auto_unknown', 'No current Auto decision for this scope.');
        const supplied = input.options['ifRevision'];
        if (supplied !== undefined && supplied !== (auto?.version ?? existing.token))
          return refuse('revision_changed', 'Refresh the attachment revision and retry.', true);
        if (tty === undefined && (supplied === undefined || input.options['force'] !== true))
          return refuse(
            'confirmation_required',
            'Use --force and the current --if-revision in headless use.',
          );
        if (tty !== undefined) {
          const reviewed = await reviewMcpDecision(
            tty,
            [
              'Registration: ' + name,
              'Attachment scope: ' + scope,
              ...(auto
                ? ['Stop Auto use only. Keep the attachment.', ...(auto.value?.ids ?? [])]
                : [
                    ...existing.payload.tools.map(({ id }) => id),
                    ...(existing.payload.networkPurpose
                      ? ['Any dependent Auto access ends too.']
                      : []),
                  ]),
            ],
            {
              title: 'MCP attachment review',
              question: auto
                ? 'Stop Auto use for this attachment?'
                : 'Detach these tools from built-in chat?',
              label: auto ? 'Stop Auto' : 'Detach tools',
            },
          );
          if (reviewed === 'terminal_changed')
            return refuse('terminal_changed', 'Resize the terminal and review again.');
          if (reviewed !== 'approved') return cancelled();
        }
        if (auto) {
          const revision = withdrawNetworkAuto(context, name, scope, auto.version, () => {
            assertAdmitting();
            const latest = inspectMcpAttachment(context, name, scope);
            if (latest?.state !== 'approved' || latest.token !== existing.token)
              throw new McpAuthorityDatabaseError('conflict');
          });
          return report(
            { status: 'ok', outcome: 'committed', scope, revision, autoOnly: true },
            'MCP Auto use stopped. The attachment is unchanged.',
          );
        }
        return committed(
          withdrawMcpAttachment(context, name, scope, existing.token, assertAdmitting),
          'MCP tools detached.',
        );
      }
      const entry = readMcpRegistrations(context).find(
        ({ registration }) => registration.name === name,
      );
      if (entry === undefined || entry.registration.disabled === true)
        return refuse('registration_unavailable', 'Choose an enabled MCP registration.');
      // A non-interactive caller can only compare an exact existing
      // decision locally. Discovery requires the live, same-terminal gate.
      const profiles = tty
        ? installedNetworkProfiles(io, global).networkProfiles
        : mcpInspectionProfiles();
      if (entry.registration.transport !== 'stdio' && !profiles?.current())
        return refuse('network_activation_gated', 'Network tools unavailable for built-in chat.');
      const target =
        entry.registration.transport === 'stdio'
          ? await prepareMcpAttachmentTarget(context, entry, scope)
          : profiles && prepareNetworkAttachmentTarget(context, entry, scope, profiles, 'tools');
      if (target === undefined)
        return refuse(
          'attachment_target_unavailable',
          'Review the registration and choose its applicable scope.',
        );
      if (existing?.state === 'approved')
        assertMcpAttachmentPurpose(target, existing.payload.networkPurpose);
      const suppliedTools = input.options['tool'];
      const tools = Array.isArray(suppliedTools)
        ? [...new Set(suppliedTools.filter((id): id is string => typeof id === 'string'))]
        : [];
      if (tty === undefined) {
        if (
          existing?.state === 'approved' &&
          existing.current &&
          existing.payload.proof === target.proof &&
          existing.payload.registrationRevision === target.registrationRevision &&
          tools.length === existing.payload.tools.length &&
          existing.payload.tools.every(({ id }) => tools.includes(id))
        ) {
          const current = withMcpOperatorClaim(home, (verify) => {
            assertAdmitting();
            verify();
            return (
              currentMcpAttachmentTarget(target) &&
              mcpAttachmentVersion(target) === existing.token &&
              !mcpToolRetirements(context, existing)
                .read()
                .some((id) => tools.includes(id))
            );
          });
          if (!current)
            return refuse(
              'review_required',
              'Review the current tool selection in an interactive terminal.',
            );
          return committed(existing.token, 'The exact MCP attachment is already approved.');
        }
        return refuse(
          'interactive_approval_required',
          'Approve an exact tool selection in an interactive terminal.',
        );
      }
      if ('network' in target) {
        const signal = tty.lifetime.work.signal;
        let warned = false;
        const operation = await prepareMcpAttachmentReview(
          context,
          { source: entry.source, namespace: mcpRegistrationSelectionNamespace(name) },
          scope,
          {
            assertAdmitting,
            work: tty.lifetime.work.work,
            onCleanupUnconfirmed(warning) {
              if (!global.json && !warned) io.writeErr(warning + '\n');
              warned = true;
            },
          },
          profiles,
        );
        const connect = await reviewMcpDecision(tty, operation.lines, {
          title: 'Network MCP discovery',
          question: 'Connect and list available tools?',
          label: 'Discover tools',
        });
        if (connect === 'terminal_changed')
          return refuse('terminal_changed', 'Resize the terminal and review again.');
        if (connect !== 'approved') return cancelled();
        const offered = await operation.discover(signal);
        const chosen = tools.length
          ? tools
          : await selectTools(
              tty,
              offered.map((id) => ({ id })),
              operation.summary,
            );
        if (!chosen.length) return cancelled();
        if (chosen.some((id) => !offered.includes(id)))
          return refuse('tool_unavailable', 'Choose only current supported tools.');
        const approve = await reviewMcpDecision(
          tty,
          [
            ...operation.attachLines,
            'Unavailable or outside scope · ' + operation.omitted(),
            ...chosen.map((id) => id + ' · ' + (operation.summary(id) ?? '')),
          ],
          {
            title: 'Network MCP attachment',
            question: 'Check again and attach this selection?',
            label: 'Attach tools',
          },
        );
        if (approve === 'terminal_changed')
          return refuse('terminal_changed', 'Resize the terminal and review again.');
        if (approve !== 'approved') return cancelled();
        return committed(
          await operation.publish(chosen, signal),
          'MCP attachment saved. Review Auto separately in /mcp.',
        );
      }
      const replacement = prepareMcpReplacement(target);
      const supplied = input.options['allowMcpStdio'];
      const allowed = Array.isArray(supplied) ? supplied.filter(isMcpConsentDigest) : [];
      if (Array.isArray(supplied) && supplied.length !== allowed.length)
        return refuse(
          'invalid_stdio_digest',
          'Use the exact stdio consent digest from a connection review.',
        );
      const prompt = createBoundConsentPrompter(tty.lifetime.terminalIo);
      const gate = createConsentGate({
        homeDir: home,
        global,
        io,
        allowedDigests: allowed,
        signal: tty.lifetime.work.signal,
        prompt: (subject, options) =>
          runSessionPrompt(
            tty.lifetime.invocation,
            tty.lifetime.terminalIo,
            tty.lifetime.work.assertAdmitting,
            tty.lifetime.work.failure,
            () => prompt(subject, options),
            tty.lifetime.work.signal,
          ),
      });
      const client = await connectAgentMcp([{ ref: name }], {
        cwd: context.cwd,
        registrations: [entry.registration],
        captureDiscovery: true,
        connectSignal: tty.lifetime.work.signal,
        assertAdmitting,
        work: tty.lifetime.work.work,
        nativeProcesses: createNativeProcessController(owned.invocation?.registry),
        resolveSecret: (secret) => createMcpSecretResolver(io.env, createOsKeychainStore())(secret),
        guardStdioStart: (_serverId, start) =>
          withMcpOperatorClaim(
            home,
            (verify) => {
              assertAdmitting();
              verify();
              if (!currentMcpAttachmentTarget(target))
                throw new McpAuthorityDatabaseError('conflict');
              start();
            },
            true,
          ),
        consentGate: async (...args) => {
          const allowedSpawns = await gate(...args);
          const actual = allowedSpawns.get(target.id);
          if (actual === undefined || fingerprint(actual) !== fingerprint(target.spawn))
            throw new McpAuthorityDatabaseError('conflict');
          return allowedSpawns;
        },
      });
      if (client === undefined)
        return refuse('discovery_unavailable', 'Test the registration and retry attachment.');
      try {
        const live = client.readDiscovery?.(target.id);
        if (live === undefined)
          return refuse('discovery_unavailable', 'A complete, unchanged tool listing is required.');
        const available = mcpLiveToolProofs(target.id, live);
        if (available.length === 0) return refuse('no_tools', 'This server has no eligible tools.');
        const chosen = tools.length === 0 ? await selectTools(tty, available) : tools;
        if (chosen.length === 0) return cancelled();
        if (chosen.some((id) => !available.some((tool) => tool.id === id)))
          return refuse('tool_unknown', 'Choose tool IDs from the current live listing.');
        const review = await reviewMcpDecision(
          tty,
          [
            'Registration: ' + target.name + ' (' + entry.source + ')',
            'Attachment scope: ' + scope,
            'Executable: ' + target.spawn.resolvedCommand,
            'Working directory: ' + target.spawn.cwd,
            'Stdio consent: ' + fingerprint(target.spawn),
            ...replacement.lines,
            'Selected tool IDs:',
            ...chosen,
          ],
          {
            title: 'MCP attachment review',
            question: 'Attach these tools to built-in chat?',
            label: 'Attach tools',
          },
        );
        if (review === 'terminal_changed')
          return refuse('terminal_changed', 'Resize the terminal and review again.');
        if (review !== 'approved') return cancelled();
        const revision = approveMcpAttachment(target, live, chosen, replacement.version, () => {
          assertAdmitting();
          replacement.assertCurrent();
          if (client.readDiscovery?.(target.id) !== live)
            throw new McpAuthorityDatabaseError('conflict');
        });
        return committed(revision, 'MCP tools attached for the next eligible chat session.');
      } finally {
        await closePreparedMcp(client, (_server, cause) => work?.cleanupUncertain(cause));
      }
    } catch (error) {
      if (work?.signal.aborted === true) return cancelled();
      if (error instanceof StdioResolutionError) {
        classified('mcp_failed', error);
        return refuse(
          'stdio_unavailable',
          'Check the local MCP program path and permissions, then try again.',
        );
      }
      if (
        error instanceof ConfigRevisionChangedError ||
        (error instanceof McpAuthorityDatabaseError && error.reason === 'conflict')
      )
        return refuse(
          'revision_changed',
          'Refresh the attachment and live discovery before retrying.',
          true,
        );
      if (error instanceof McpDetachRequired) return refuse('detach_required', error.message);
      if (error instanceof McpListingUnavailable)
        return report(
          {
            status: 'refused',
            reason: error.reason,
            ...(error.reason === 'no_eligible_tools' ? { omitted: error.omitted } : {}),
          },
          error.message,
          EXIT_CODES.invalidInvocation,
        );
      if (error instanceof McpAttachmentTooLargeError)
        return refuse('selection_too_large', error.message);
      if (error instanceof McpConnectionFailedError)
        return refuse(
          error.timedOut ? 'connection_timeout' : 'connection_failed',
          error.timedOut
            ? 'The MCP connection timed out. Test the server and review its timeout.'
            : 'The MCP connection failed. Test the server before retrying.',
        );
      if (error instanceof CliError && error.code === 'invalid_invocation')
        return refuse(
          'attachment_unavailable',
          'Review the stdio program, consent and requested scope.',
        );
      if (
        error instanceof McpAuthorityDatabaseError ||
        error instanceof ConfigWriteRefusedError ||
        isOwnedStorageFailure(error)
      ) {
        classified(
          error instanceof ConfigWriteRefusedError ? 'access_failed' : 'storage_failed',
          error,
        );
        return report(
          { status: 'failed', reason: 'authority_unavailable', outcome: 'failed' },
          'Repair the local MCP authority store and retry.',
          EXIT_CODES.workflowFailed,
        );
      }
      throw error;
    }
  });
}
