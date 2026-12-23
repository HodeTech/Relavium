import { classified, incident, CLI_FAILURE_SITE } from '../diagnostics/source.js';
import { shellDetails, shellTableLine } from '../render/shell-table.js';
import { interactiveReport } from '../process/terminal-display.js';
import { select } from '@clack/prompts';
import {
  MCP_CONNECT_TIMEOUT_CEILING_MS,
  McpServerRegistrationSchema,
  permitsMcpNetworkBearer,
  type McpServerRegistration,
} from '@relavium/shared';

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
  isMcpLegacySelection,
  projectMcpRegistration,
  readMcpRegistrationInventory,
  readMcpRegistrations,
} from '../mcp/registrations.js';
import {
  McpNetworkEndpointError,
  McpBearerEndpointError,
  RemoteMcpWebSocketError,
} from '../mcp/endpoint.js';
import {
  describeMcpRegistrationImpact,
  exactMcpRegistrationReview,
  mcpRegistrationNotice,
  publishMcpChange,
} from '../mcp/registration-review.js';
import { scrubPopupText } from '../popups/popup-text.js';
import { MCP_MANAGEMENT_PAGE_SIZE, readMcpManagementView } from '../mcp/management-view.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { writeRecordLines } from '../render/records.js';
import type { McpRegistrationAction } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

const ENDPOINT_REPAIR = {
  malformed: 'Use a valid HTTPS URL for a remote MCP server.',
  credentials: 'Remove credentials from the URL and use a named MCP secret reference.',
  private:
    'This address is private. Use a public HTTPS URL or pass --allow-local-endpoint for a trusted local server.',
  metadata: 'Link-local and cloud metadata addresses are blocked. Choose a different server.',
  insecure: 'Remote HTTP and SSE servers require an HTTPS URL.',
} satisfies Record<McpNetworkEndpointError['reason'], string>;

type InputIssue =
  | 'timeout'
  | 'transport'
  | 'url'
  | 'command'
  | 'args'
  | 'env'
  | 'auth'
  | 'allow_local_endpoint'
  | 'fields';

function registrationIssue(field: unknown): InputIssue {
  switch (field) {
    case 'transport':
    case 'url':
    case 'command':
    case 'args':
    case 'env':
    case 'auth':
    case 'allow_local_endpoint':
      return field;
    case 'connect_timeout_ms':
      return 'timeout';
    default:
      return 'fields';
  }
}

// Never forward raw schema text. Some invalid fields contain credentials.
function registrationRepair(fields: Partial<McpServerRegistration>, issue: InputIssue): string {
  switch (issue) {
    case 'timeout':
      return `Set --connect-timeout-ms to a whole number from 1 to ${MCP_CONNECT_TIMEOUT_CEILING_MS}.`;
    case 'transport':
      return 'Choose a transport with --transport.';
    case 'command':
      return fields.transport === 'stdio'
        ? 'Specify a nonempty --command for stdio.'
        : 'Remove --command. It is only available for stdio.';
    case 'args':
      return 'Remove --arg. Arguments are only available for stdio.';
    case 'env':
      return fields.transport === 'stdio'
        ? 'Check the environment names in --env-secret.'
        : 'Remove --env-secret. Environment variables are only available for stdio.';
    case 'allow_local_endpoint':
      return 'Remove --allow-local-endpoint for stdio.';
    case 'url':
      if (fields.transport === 'stdio') return 'Remove --url for stdio.';
      return fields.transport === 'websocket'
        ? 'Use a local ws:// or wss:// URL and pass --allow-local-endpoint.'
        : 'Provide a valid --url. Remote HTTP and SSE servers require HTTPS.';
    case 'auth':
      return fields.transport === 'stdio' || fields.transport === 'websocket'
        ? 'Remove --bearer-secret. Bearer authentication requires HTTP or SSE over public HTTPS.'
        : 'For Bearer authentication, use a named secret with a public HTTPS endpoint.';
    case 'fields':
      return 'Check the MCP registration fields.';
  }
}

class McpRegistrationInputError extends CliError {
  constructor(repair: string) {
    super('invalid_invocation', repair);
  }
}

function parseConnectionTimeout(fields: Partial<McpServerRegistration>, connectTimeoutMs: string) {
  if (
    connectTimeoutMs.length > String(MCP_CONNECT_TIMEOUT_CEILING_MS).length ||
    !/^[1-9]\d*$/u.test(connectTimeoutMs) ||
    Number(connectTimeoutMs) > MCP_CONNECT_TIMEOUT_CEILING_MS
  )
    throw new McpRegistrationInputError(registrationRepair(fields, 'timeout'));
  return Number(connectTimeoutMs);
}

function registrationEnvironment(
  fields: Partial<McpServerRegistration>,
  envSecret: readonly unknown[],
) {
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
  return Object.fromEntries(variables);
}

// [--clear name, configuration field, option binding]. An edit overlays a
// stored row. Omitting a flag cannot remove an inherited field.
const CLEARABLE = [
  ['command', 'command', 'command'],
  ['args', 'args', 'arg'],
  ['env', 'env', 'envSecret'],
  ['url', 'url', 'url'],
  ['auth', 'auth', 'bearerSecret'],
  ['local-endpoint', 'allow_local_endpoint', 'allowLocalEndpoint'],
  ['connect-timeout', 'connect_timeout_ms', 'connectTimeoutMs'],
] as const;

// A changed destination can invalidate an otherwise valid saved credential.
// Point at the conflicting endpoint setting before proposing any field removal.
function bearerEndpointRepair(
  fields: Partial<McpServerRegistration>,
  options: CommandInput['options'],
): string | undefined {
  const { transport, url, auth, allow_local_endpoint: local } = fields;
  if (!auth || (transport !== 'http' && transport !== 'sse')) return undefined;
  if (!permitsMcpNetworkBearer(transport, url, false))
    return 'Use a public HTTPS --url for Bearer authentication.';
  if (local !== true) return undefined;
  return options['allowLocalEndpoint'] === true
    ? 'Remove --allow-local-endpoint to use Bearer authentication.'
    : 'Use --clear local-endpoint to enable Bearer authentication on this public HTTPS endpoint.';
}

function validateRegistration(
  fields: Partial<McpServerRegistration>,
  options: CommandInput['options'],
) {
  const parsed = McpServerRegistrationSchema.safeParse(fields);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues;
  // Keep the schema authoritative even for userinfo the endpoint parser
  // rejects before it can return an authority.
  if (
    issues.some((issue) => issue.code === 'custom' && issue.params?.['mcpUrlCredentials'] === true)
  )
    throw new McpRegistrationInputError('Remove credentials from the URL.');
  const invalid = new Set(issues.map((issue) => issue.path[0]));
  if (invalid.has('url') && fields.transport !== 'stdio')
    throw new McpRegistrationInputError(registrationRepair(fields, 'url'));
  if (invalid.has('auth')) {
    const repair = bearerEndpointRepair(fields, options);
    if (repair) throw new McpRegistrationInputError(repair);
  }
  const inherited = CLEARABLE.filter(
    ([, field, option]) =>
      invalid.has(field) && fields[field] !== undefined && options[option] === undefined,
  ).map(([label]) => '--clear ' + label);
  if (inherited.length)
    throw new McpRegistrationInputError(
      'Remove incompatible saved fields with ' + inherited.join(' ') + '.',
    );
  throw new McpRegistrationInputError(
    registrationRepair(fields, invalid.has('url') ? 'url' : registrationIssue(issues[0]?.path[0])),
  );
}

function connectionCandidate(
  input: CommandInput,
  name: string,
  previous: McpServerRegistration | undefined,
): McpServerRegistration {
  const fields: Partial<McpServerRegistration> =
    previous === undefined ? { name } : { ...previous };
  const { arg, auth, bearerSecret, clear, command, connectTimeoutMs, envSecret, transport, url } =
    input.options;
  for (const field of Array.isArray(clear) ? clear : []) {
    const property = CLEARABLE.find(([label]) => label === field)?.[1];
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
  if (typeof connectTimeoutMs === 'string')
    fields.connect_timeout_ms = parseConnectionTimeout(fields, connectTimeoutMs);
  if (auth !== undefined)
    throw new CliError('invalid_invocation', 'Use a named MCP secret reference.');
  if (typeof bearerSecret === 'string') fields.auth = { mode: 'bearer', secret: bearerSecret };
  if (Array.isArray(envSecret)) fields.env = registrationEnvironment(fields, envSecret);
  return validateRegistration(fields, input.options);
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
    const refuse = (reason: string, text: string, outcome?: 'conflict') => {
      if (
        reason === 'invalid_offset' ||
        reason === 'invalid_name' ||
        reason === 'invalid_bearer_destination'
      )
        incident('invocation_refused');
      return report(
        { status: 'refused', reason, ...(outcome === undefined ? {} : { outcome }) },
        text,
        EXIT_CODES.invalidInvocation,
      );
    };
    try {
      await preparePermissionState();
      if (action === 'list') {
        const requestedOffset = input.options['offset'];
        if (
          requestedOffset !== undefined &&
          (typeof requestedOffset !== 'string' || !/^[0-9]+$/u.test(requestedOffset))
        )
          return refuse('invalid_offset', 'Use an offset reported by the MCP list.');
        const offset = typeof requestedOffset === 'string' ? Number(requestedOffset) : 0;
        if (!Number.isSafeInteger(offset) || offset % MCP_MANAGEMENT_PAGE_SIZE !== 0)
          return refuse('invalid_offset', 'Use an offset reported by the MCP list.');
        const { registrations, conflicted, ...page } = await readMcpManagementView(options, {
          offset,
        });
        const line =
          !global.json && interactiveReport(io)
            ? shellTableLine(io, [
                ['Server', 26],
                ['Source', 14],
                ['Transport', 12],
                ['State', 18],
              ])
            : undefined;
        let revision: string | undefined;
        if (global.configPath === undefined) {
          try {
            revision = inspectMcpConfigRevision(home);
          } catch {
            // A read-only listing remains available when the operator file cannot be written safely.
          }
        }
        return report(
          {
            status: 'ok',
            registrations,
            ...(conflicted ? { registrationCollision: true } : {}),
            ...(requestedOffset !== undefined || registrations.length < page.total ? page : {}),
            ...(revision === undefined ? {} : { revision }),
          },
          registrations.length === 0
            ? 'No MCP registrations.'
            : registrations
                .map((row) => {
                  const transportDetails = () => {
                    if (row.transport === 'stdio') return [];
                    return [
                      row.attachmentScope ?? 'this project',
                      'Auto ' +
                        (row.unattended === 'none' ? 'off' : row.unattended.replaceAll('_', ' ')),
                    ];
                  };
                  const details = [
                    ...transportDetails(),
                    ...(row.namespace.startsWith('legacy/') ? [row.namespace] : []),
                    ...(row.credential === 'none' ? [] : [row.credential.replaceAll('_', ' ')]),
                    ...(row.lastCheck === 'never' ? [] : ['discovery ' + row.lastCheck]),
                    ...(row.attachment === 'detached' ? [] : [row.attachment.replaceAll('_', ' ')]),
                  ];
                  const attachments = row.attachments.flatMap((att) => [
                    att.scope + ' attachment revision ' + att.revision,
                    ...(att.auto
                      ? [
                          'Auto ' +
                            att.auto.state.replaceAll('_', ' ') +
                            (line ? ' - ' : ' · ') +
                            'revision ' +
                            att.auto.version,
                        ]
                      : []),
                  ]);
                  const repair = row.needsCredentialRepair ? 'repair connection' : '';
                  const revision =
                    row.credentialRevision === undefined
                      ? ''
                      : 'Credential revision: ' + row.credentialRevision;
                  const fields = [row.serverId, row.source, row.transport, row.state];
                  if (line)
                    return (
                      line(fields).trimEnd() +
                      shellDetails(io, [
                        ...details,
                        ...attachments,
                        ...(repair ? [repair] : []),
                        ...(revision ? [revision] : []),
                      ])
                    );
                  return (
                    [...fields, ...details].join(' · ') +
                    attachments.map((value) => '\n  ' + value).join('') +
                    (repair ? ' · ' + repair : '') +
                    (revision ? '\n  ' + revision : '')
                  );
                })
                .join('\n') +
                (conflicted
                  ? '\nMCP registration collision. Use an operator row to disable or remove it. Duplicate names in one file need manual repair.'
                  : '') +
                (registrations.length === page.total
                  ? ''
                  : '\nShowing ' +
                    String(page.offset + 1) +
                    '–' +
                    String(page.offset + registrations.length) +
                    ' of ' +
                    String(page.total) +
                    '.' +
                    (page.previousOffset === undefined
                      ? ''
                      : ' Previous: --offset ' + String(page.previousOffset) + '.') +
                    (page.nextOffset === undefined
                      ? ''
                      : ' Next: --offset ' + String(page.nextOffset) + '.')),
        );
      }
      if (global.configPath !== undefined)
        return refuse(
          'operator_target_required',
          'Run this mutation with the default operator config.',
        );
      const requestedName = input.positionals[0];
      if (
        requestedName === undefined ||
        requestedName.length === 0 ||
        requestedName.length > 128 ||
        /[\p{Cc}\p{Cf}]/u.test(requestedName)
      )
        return refuse('invalid_name', 'Choose a valid MCP server name.');
      const opaqueSelection = isMcpLegacySelection(requestedName);
      if (opaqueSelection && action !== 'disable' && action !== 'remove')
        return refuse(
          'invalid_name',
          'Use an opaque MCP identifier only to disable or remove a registration.',
        );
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
      // Reject a stale config before interpreting a changed or removed row.
      // A network preview also carries an action-specific decision proof,
      // compared in full below before publishing.
      if (typeof supplied === 'string' && supplied.split('.', 1)[0] !== snapshot)
        return refuse(
          'revision_conflict',
          'The registration changed. Refresh the preview.',
          'conflict',
        );
      const restrictive = action === 'disable' || action === 'remove';
      const selected = restrictive
        ? readMcpRegistrationInventory(options).entries.find(
            ({ source, registration, namespace }) =>
              source === 'operator' &&
              (opaqueSelection ? namespace === requestedName : registration.name === requestedName),
          )
        : readMcpRegistrations(options).find(
            ({ source, registration }) =>
              source === 'operator' && registration.name === requestedName,
          );
      if (selected !== undefined && 'ambiguous' in selected && selected.ambiguous === true)
        return refuse(
          'ambiguous_registration',
          'Duplicate operator names require manual config repair.',
        );
      if (opaqueSelection && selected === undefined)
        return refuse(
          'registration_unavailable',
          'Choose a registration in the operator configuration.',
        );
      const previous = selected?.registration;
      const name = previous?.name ?? requestedName;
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
      const draft = prepareMcpRegistration({ ...options, ifRevision: snapshot }, change);
      if (typeof supplied === 'string' && supplied !== draft.revision)
        return refuse(
          'revision_conflict',
          'The registration or a related approval changed. Refresh the preview.',
          'conflict',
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
      const saved = publishMcpChange(home, selected, draft, commandLifetime?.work.assertAdmitting);
      if (saved.cleanupPending) incident('cleanup_pending');
      return report(
        {
          status: 'ok',
          outcome: 'committed',
          durability: saved.durability,
          preview,
          ...(saved.cleanupPending !== undefined ? { cleanupPending: saved.cleanupPending } : {}),
        },
        mcpRegistrationNotice(action, saved),
      );
    } catch (error) {
      if (error instanceof McpRegistrationRestrictedError) {
        classified('access_failed', error);
        return report(
          {
            status: 'failed',
            outcome: 'failed',
            reason: 'mcp_authority_restricted',
            attachmentDisposition: error.attachmentDisposition,
            ...(error.autoWithdrawn ? { autoWithdrawn: true } : {}),
          },
          `Registration save failed after MCP authority was ${error.attachmentDisposition}.` +
            (error.autoWithdrawn ? ' Dependent Auto permissions were withdrawn.' : '') +
            ' Reload to review it.',
          EXIT_CODES.workflowFailed,
        );
      }
      if (error instanceof ConfigRevisionChangedError)
        return refuse(
          'revision_conflict',
          'The registration or a related approval changed. Refresh the preview.',
          'conflict',
        );
      if (error instanceof ConfigWriteRefusedError) {
        classified('access_failed', error);
        return refuse('unsafe_operator_target', 'The operator config could not be opened safely.');
      }
      if (error instanceof McpBearerEndpointError)
        return refuse('invalid_bearer_destination', error.message);
      if (error instanceof RemoteMcpWebSocketError) {
        classified('validation_failed', error);
        return refuse(
          'invalid_registration',
          'WebSocket is local only. For a remote server use Streamable HTTP over HTTPS with --transport http.',
        );
      }
      if (error instanceof McpNetworkEndpointError) {
        classified('validation_failed', error);
        return refuse('invalid_registration', ENDPOINT_REPAIR[error.reason]);
      }
      if (
        error instanceof McpRegistrationCredentialFieldsError ||
        error instanceof McpRegistrationInputError
      ) {
        classified('validation_failed', error);
        return refuse('invalid_registration', error.message);
      }
      if (error instanceof ConfigError) classified('configuration_invalid', error);
      else if (error instanceof CliError) classified(CLI_FAILURE_SITE[error.code], error);
      if (error instanceof ConfigError || error instanceof CliError)
        return refuse('invalid_registration', 'Check the MCP registration and operator config.');
      throw error;
    }
  });
}
