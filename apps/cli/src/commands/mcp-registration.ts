import { select } from '@clack/prompts';
import { McpServerRegistrationSchema, type McpServerRegistration } from '@relavium/shared';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { ConfigError } from '../config/errors.js';
import { resolveHomeDir } from '../config/load.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  McpRegistrationCredentialFieldsError,
  McpRegistrationRestrictedError,
  inspectMcpConfigRevision,
  prepareMcpRegistration,
  type McpRegistrationChange,
  type PreparedMcpRegistration,
} from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  describeMcpConnection,
  projectMcpRegistration,
  readMcpRegistrations,
} from '../mcp/registrations.js';
import { McpBearerEndpointError } from '../mcp/endpoint.js';
import {
  describeMcpRegistrationImpact,
  exactMcpRegistrationReview,
} from '../mcp/registration-review.js';
import { scrubPopupText } from '../popups/popup-text.js';
import { readMcpManagementView } from '../mcp/management-view.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { writeRecordLines } from '../render/records.js';
import type { McpRegistrationAction } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

function connectionCandidate(
  input: CommandInput,
  name: string,
  previous: McpServerRegistration | undefined,
): McpServerRegistration {
  const fields: Partial<McpServerRegistration> =
    previous === undefined ? { name } : { ...previous };
  const { arg, auth, bearerSecret, clear, command, connectTimeoutMs, envSecret, transport, url } =
    input.options;
  const clearable = {
    command: 'command',
    args: 'args',
    env: 'env',
    url: 'url',
    auth: 'auth',
    'local-endpoint': 'allow_local_endpoint',
    'connect-timeout': 'connect_timeout_ms',
  } as const;
  for (const field of Array.isArray(clear) ? clear : []) {
    const property = Object.entries(clearable).find(([label]) => label === field)?.[1];
    if (property === undefined)
      throw new CliError('invalid_invocation', 'Unknown connection field.');
    delete fields[property];
  }
  if (typeof command === 'string') fields.command = command;
  if (typeof url === 'string') fields.url = url;
  if (typeof transport === 'string') {
    if (
      transport !== 'stdio' &&
      transport !== 'http' &&
      transport !== 'sse' &&
      transport !== 'websocket'
    )
      throw new CliError('invalid_invocation', 'Choose a supported MCP transport.');
    fields.transport = transport;
  }
  if (Array.isArray(arg)) fields.args = arg;
  if (input.options['allowLocalEndpoint'] === true) fields.allow_local_endpoint = true;
  if (typeof connectTimeoutMs === 'string') {
    if (!/^[1-9][0-9]{0,6}$/u.test(connectTimeoutMs))
      throw new CliError('invalid_invocation', 'Provide a connection deadline in milliseconds.');
    fields.connect_timeout_ms = Number(connectTimeoutMs);
  }
  if (auth !== undefined)
    throw new CliError('invalid_invocation', 'Use a named MCP secret reference.');
  if (typeof bearerSecret === 'string') fields.auth = { mode: 'bearer', secret: bearerSecret };
  if (Array.isArray(envSecret)) {
    const variables = new Map(Object.entries(fields.env ?? {}));
    for (const item of envSecret) {
      if (typeof item !== 'string')
        throw new CliError('invalid_invocation', 'Use --env-secret VARIABLE=name.');
      const match = /^([A-Za-z_][A-Za-z0-9_]*)=([A-Za-z0-9._-]+)$/u.exec(item);
      const variable = match?.[1];
      const secret = match?.[2];
      if (variable === undefined || secret === undefined)
        throw new CliError('invalid_invocation', 'Use --env-secret VARIABLE=name.');
      variables.set(variable, `{{secrets.${secret}}}`);
    }
    fields.env = Object.fromEntries(variables);
  }
  const parsed = McpServerRegistrationSchema.safeParse(fields);
  if (!parsed.success)
    throw new CliError(
      'invalid_invocation',
      'The registration has invalid or incompatible connection fields.',
    );
  return parsed.data;
}

function registrationPreview(draft: PreparedMcpRegistration, impact: readonly string[]) {
  const row = draft.candidate ?? draft.previous;
  if (row === undefined) return undefined;
  const projection = projectMcpRegistration({ source: 'operator', registration: row });
  return {
    ...projection,
    connection: describeMcpConnection(row),
    reserializes: draft.rewriteNeeded,
    impact,
  };
}

function writeOutcome(
  ctx: DispatchContext,
  action: McpRegistrationAction,
  fields: Record<string, unknown>,
  text: string,
  code: ExitCode,
): ExitCode {
  if (ctx.global.json)
    writeRecordLines(ctx.io, [{ schemaVersion: 1, action: 'mcp ' + action, ...fields }]);
  else if (code === EXIT_CODES.success) ctx.io.writeOut(text + '\n');
  else ctx.io.writeErr(text + '\n');
  return code;
}

async function confirmMcpWrite(
  ctx: DispatchContext,
  preview: ReturnType<typeof registrationPreview>,
  review: readonly string[],
) {
  const lifetime = ctx.commandLifetime;
  const terminal = lifetime?.terminalIo;
  const input = terminal?.nativeStdin;
  const output = terminal?.nativeStdout;
  if (
    preview === undefined ||
    lifetime === undefined ||
    terminal === undefined ||
    input === undefined ||
    output === undefined
  )
    return false;
  const { work } = lifetime;
  await ctx.io.writeOutAcknowledged(
    `${preview.serverId} · ${preview.transport}\n` +
      review.join('\n') +
      '\n' +
      (preview.reserializes
        ? 'Saving rewrites the operator TOML and removes comments and key ordering.\n'
        : '') +
      (preview.impact.length === 0 ? '' : preview.impact.join('\n') + '\n'),
  );
  return (
    (await runSessionPrompt(
      work.invocation,
      terminal,
      work.assertAdmitting,
      work.failure,
      (signal) =>
        select({
          message: 'Publish this registration change?',
          initialValue: 'cancel',
          options: [
            { value: 'cancel', label: 'Cancel' },
            { value: 'apply', label: 'Publish' },
          ],
          input,
          output,
          signal,
        }),
      work.signal,
    )) === 'apply'
  );
}

export function mcpRegistrationCommand(
  action: McpRegistrationAction,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, async (owned) => {
    const { global, io, commandLifetime } = owned;
    const home = resolveHomeDir({});
    const options = {
      home,
      cwd: global.cwd,
      ...(global.configPath === undefined ? {} : { configPath: global.configPath }),
    };
    const report = (
      fields: Record<string, unknown>,
      text: string,
      code: ExitCode = EXIT_CODES.success,
    ) => writeOutcome(owned, action, fields, text, code);
    const refuse = (reason: string, text: string, outcome?: 'conflict') =>
      report(
        { status: 'refused', reason, ...(outcome === undefined ? {} : { outcome }) },
        text,
        EXIT_CODES.invalidInvocation,
      );
    try {
      await preparePermissionState();
      if (action === 'list') {
        const registrations = await readMcpManagementView(options);
        let revision: string | undefined;
        if (global.configPath === undefined) {
          try {
            revision = inspectMcpConfigRevision(home);
          } catch {
            // A read-only listing remains available when the operator file cannot be written safely.
          }
        }
        return report(
          { status: 'ok', registrations, ...(revision === undefined ? {} : { revision }) },
          registrations.length === 0
            ? 'No MCP registrations.'
            : registrations
                .map(
                  (row) =>
                    `${row.serverId} · ${row.source} · ${row.transport} · ${row.state}` +
                    (row.credential === 'none' ? '' : ` · ${row.credential.replaceAll('_', ' ')}`) +
                    (row.lastCheck === 'never' ? '' : ` · discovery ${row.lastCheck}`) +
                    (row.credentialRevision === undefined
                      ? ''
                      : `
  Credential revision: ${row.credentialRevision}`),
                )
                .join('\n'),
        );
      }
      if (global.configPath !== undefined)
        return refuse(
          'operator_target_required',
          'Run this mutation with the default operator config.',
        );
      const name = input.positionals[0];
      if (
        name === undefined ||
        name.length === 0 ||
        name.length > 128 ||
        /[\p{Cc}\p{Cf}]/u.test(name)
      )
        return refuse('invalid_name', 'Choose a valid MCP server name.');
      const tty = isInteractiveTerminal({
        stdoutIsTty: io.stdoutIsTty,
        stdinIsTty: io.stdinIsTty,
        env: io.env,
        json: global.json,
      });
      const dryRun = input.options['dryRun'] === true;
      const supplied = input.options['ifRevision'];
      if (!dryRun && !tty && (typeof supplied !== 'string' || supplied.length === 0))
        return refuse(
          'revision_required',
          'Run with --dry-run, then supply its --if-revision value.',
        );
      if (!dryRun && !tty && action === 'remove' && input.options['force'] !== true)
        return refuse(
          'confirmation_required',
          'Pass --force with the current revision to remove this registration.',
        );
      const snapshot = inspectMcpConfigRevision(home);
      const previous = readMcpRegistrations(options).find(
        ({ source, registration }) => source === 'operator' && registration.name === name,
      )?.registration;
      const change: McpRegistrationChange =
        action === 'add' || action === 'edit'
          ? {
              action,
              registration: connectionCandidate(
                input,
                name,
                action === 'add' ? undefined : previous,
              ),
            }
          : { action, name };
      const draft = prepareMcpRegistration(
        { ...options, ifRevision: typeof supplied === 'string' ? supplied : snapshot },
        change,
      );
      const impact = describeMcpRegistrationImpact(options, draft, action).map(scrubPopupText);
      const preview = registrationPreview(draft, impact);
      const row = draft.candidate ?? draft.previous;
      const review =
        (tty || (dryRun && !global.json)) && row !== undefined
          ? exactMcpRegistrationReview(row, action === 'disable' || action === 'remove')
          : [];
      if (dryRun)
        return report(
          { status: 'ok', outcome: 'draft', revision: draft.revision, preview },
          `Revision ${draft.revision}\n${review.join('\n')}` +
            (draft.rewriteNeeded ? '\nSaving removes TOML comments and key ordering.' : '') +
            (impact.length === 0 ? '' : '\n' + impact.join('\n')),
        );
      if (tty && !(await confirmMcpWrite(owned, preview, review)))
        return report({ status: 'ok', outcome: 'cancelled' }, 'Registration change cancelled.');
      if (commandLifetime?.work.signal.aborted === true)
        return report({ status: 'ok', outcome: 'cancelled' }, 'Registration change cancelled.');
      const saved = draft.publish(commandLifetime?.work.assertAdmitting);
      return report(
        { status: 'ok', outcome: 'committed', durability: saved.durability, preview },
        'MCP registration change saved.',
      );
    } catch (error) {
      if (error instanceof McpRegistrationRestrictedError)
        return report(
          {
            status: 'failed',
            outcome: 'failed',
            reason: 'mcp_authority_restricted',
            attachmentDisposition: error.attachmentDisposition,
          },
          `Registration save failed after MCP authority was ${error.attachmentDisposition}. Reload to review it.`,
          EXIT_CODES.workflowFailed,
        );
      if (error instanceof ConfigRevisionChangedError)
        return refuse(
          'revision_conflict',
          'The operator config changed. Refresh the preview.',
          'conflict',
        );
      if (error instanceof ConfigWriteRefusedError)
        return refuse('unsafe_operator_target', 'The operator config could not be opened safely.');
      if (error instanceof McpBearerEndpointError)
        return refuse('invalid_bearer_destination', error.message);
      if (error instanceof McpRegistrationCredentialFieldsError)
        return refuse('invalid_registration', error.message);
      if (error instanceof ConfigError || error instanceof CliError)
        return refuse('invalid_registration', 'Check the MCP registration and operator config.');
      throw error;
    }
  });
}
