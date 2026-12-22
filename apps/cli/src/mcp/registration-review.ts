import { MCP_DEADLINES } from '@relavium/mcp';
import { retireMcpDisplay } from './discovery-cache.js';
import { soleMcpSecretName } from './secret-reference.js';
import {
  McpServerRegistrationSchema,
  mcpServerNamespace,
  type McpServerRegistration,
} from '@relavium/shared';

import { loadRepositoryConfig, resolveHomeDir } from '../config/load.js';
import {
  ConfigWriteRefusedError,
  inspectMcpConfigRevision,
  prepareMcpRegistration,
  type McpRegistrationChange,
  type PreparedMcpRegistration,
} from '../config/write.js';
import { discoverMcpRegistrationReferences } from '../workflows/catalog.js';
import { mcpAttachmentSubject } from './attachment-target.js';
import { readMcpWithdrawalTarget } from './network-custody.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { CliError } from '../process/cli-error.js';
import { scrubPopupText } from '../popups/popup-text.js';
import {
  describeMcpConnection,
  isMcpLegacySelection,
  mcpRegistrationSelectionNamespace,
  projectMcpRegistration,
  readMcpRegistrationInventory,
  readMcpRegistrations,
  stdioCredentialNames,
  type McpRegistrationContext,
  type LocalMcpRegistration,
} from './registrations.js';

export interface McpRegistrationSelection {
  readonly namespace: string;
  readonly source: string;
  /** Recheck the original Search handoff before focusing a management page. */
  readonly isSearchCurrent?: () => boolean;
}

export type McpRegistrationDraftRequest =
  | {
      readonly action: 'add';
      readonly name: string;
      readonly transport: McpServerRegistration['transport'];
      readonly target: string;
      readonly args?: readonly string[];
      readonly bearerSecret?: string | null;
      readonly stdioEnvironment?: Readonly<Record<string, string>>;
      readonly allowLocalEndpoint?: boolean;
      readonly connectTimeoutMs?: number | null;
    }
  | {
      readonly action: 'edit';
      readonly selection: McpRegistrationSelection;
      readonly target?: string;
      readonly args?: readonly string[];
      readonly bearerSecret?: string | null;
      readonly stdioEnvironment?: Readonly<Record<string, string>>;
      readonly allowLocalEndpoint?: boolean;
      readonly connectTimeoutMs?: number | null;
    }
  | { readonly action: 'copy'; readonly selection: McpRegistrationSelection; readonly name: string }
  | {
      readonly action: 'enable' | 'disable' | 'remove';
      readonly selection: McpRegistrationSelection;
    };

export function findMcpSelection(
  context: McpRegistrationContext,
  selection: McpRegistrationSelection,
) {
  return readMcpRegistrations(context).find(
    ({ source, registration }) =>
      source === selection.source &&
      mcpRegistrationSelectionNamespace(registration.name) === selection.namespace,
  );
}

export function describeMcpRegistrationImpact(
  context: McpRegistrationContext,
  draft: PreparedMcpRegistration,
  action: McpRegistrationChange['action'],
): readonly string[] {
  const row = draft.previous ?? draft.candidate;
  if (!row || (!draft.previous && !draft.affected.length && !draft.affectsDestination)) return [];
  const home = resolveHomeDir(context);
  const project = loadRepositoryConfig(context.cwd, home).projectConfigDir;
  const referenceLines =
    project === undefined
      ? []
      : discoverMcpRegistrationReferences(
          { projectConfigDir: project, cwd: context.cwd, homeDir: home },
          row.name,
        ).map((path) => 'Project reference: ' + path);
  const scoped = draft.affected;
  const privateRegistration = mcpRegistrationSelectionNamespace(row.name).startsWith('legacy/');
  const here = scoped.length ? mcpAttachmentSubject(context, row.name, 'project') : undefined;
  const otherCount = scoped.filter(
    ({ subject, payload }) => payload.scope === 'project' && subject !== here,
  ).length;
  const attachments = scoped.map(({ payload, subject, autoState }) => {
    const tools = payload.tools.map(({ id }) => id);
    const details =
      privateRegistration || containsCredentialText(tools)
        ? 'Tool names withheld'
        : tools.join(', ');
    const scope =
      payload.scope === 'operator'
        ? 'Operator'
        : !here || payload.scope !== 'project'
          ? 'Unverified scope'
          : subject === here
            ? 'This project'
            : 'Other project';
    const impact =
      draft.withdrawsAuto && autoState && autoState !== 'off' ? ' · Auto will stop' : '';
    return (
      scope +
      ' attachment: ' +
      details +
      impact +
      (payload.networkPurpose === 'guided-search'
        ? ' · Review Search separately. No fallback.'
        : '')
    );
  });
  const custody =
    !draft.previous || row.auth === undefined
      ? undefined
      : readMcpWithdrawalTarget(context, row.name, row.auth.secret, 'operator');
  const stdio = draft.previous ? stdioCredentialNames(row) : [];
  return [
    ...referenceLines,
    ...(draft.changed && otherCount && here ? ['Other projects affected: ' + otherCount] : []),
    ...attachments,
    ...(draft.affectsDestination ? ['A saved network destination will require fresh review.'] : []),
    ...(draft.withdrawsAuto
      ? ['This change also withdraws dependent Auto decisions where present.']
      : []),
    ...(!draft.previous || row.auth === undefined
      ? []
      : [
          containsCredentialText(row.auth.secret)
            ? 'Previous authentication reference withheld. Review the credential reference.'
            : 'Previous authentication reference: ' + row.auth.secret,
        ]),
    ...stdio
      .filter((name) => !containsCredentialText(name))
      .map((name) => 'Shared stdio credential reference: ' + name),
    ...(action === 'remove' && scoped.length > 0
      ? ['Removing withdraws the listed attachments.']
      : []),
    ...(!draft.changed || scoped.length === 0 || action === 'remove'
      ? []
      : ['Changing the registration suspends its reviewed tools pending a new approval.']),
    ...(custody === undefined && stdio.length === 0
      ? []
      : ['Credential withdrawal is a separate action.']),
  ];
}

export function validMcpRegistrationName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 128 &&
    !/[\p{Cc}\p{Cf}]/u.test(name) &&
    !isMcpLegacySelection(name) &&
    !containsCredentialText(name)
  );
}

export function mcpNameIssue(context: McpRegistrationContext, name: string) {
  try {
    const namespace = mcpServerNamespace(name);
    const { entries } = readMcpRegistrationInventory(context);
    const duplicate = entries.find(
      (row) => mcpServerNamespace(row.registration.name) === namespace,
    );
    return duplicate ? 'Name in use · ' + duplicate.source + '. Choose another name.' : undefined;
  } catch {
    return 'Cannot check names. Reload local records.';
  }
}

const REVIEW_UNAVAILABLE =
  'The connection fields cannot be shown exactly for review. Check the registration.';

function escapeCodeUnit(character: string): string {
  return '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0');
}

export function exactMcpReviewValue(value: string): string {
  // JSON quoting preserves original code units. Escape spaces inside the value so
  // line wrapping cannot trim a meaningful space between or at the ends of arguments.
  if (containsCredentialText(value)) throw new CliError('invalid_invocation', REVIEW_UNAVAILABLE);
  const quoted = JSON.stringify(value).replace(/[ \u007f-\uffff]/g, escapeCodeUnit);
  if (scrubPopupText(quoted) === quoted) return quoted;
  // Encode the original punctuation so brackets and chord spellings stay literal JSON data.
  const inert = '"' + value.replace(/[^A-Za-z0-9]/g, escapeCodeUnit) + '"';
  if (scrubPopupText(inert) !== inert) throw new CliError('invalid_invocation', REVIEW_UNAVAILABLE);
  return inert;
}

/** Approval uses the complete proposal. The compact list projection is only for inspection. */
export function exactMcpRegistrationReview(
  row: McpServerRegistration,
  restrictOnly: boolean,
  options: { readonly allowLiteralEnvironment?: boolean } = {},
): readonly string[] {
  if (restrictOnly) return [describeMcpConnection(row)];
  const environment = Object.entries(row.env ?? {}).map(([variable, reference]) => {
    const secret = soleMcpSecretName(reference);
    if (secret === undefined && options.allowLiteralEnvironment !== true)
      throw new CliError('invalid_invocation', REVIEW_UNAVAILABLE);
    return (
      'Environment ' +
      exactMcpReviewValue(variable) +
      ' = ' +
      (secret === undefined
        ? exactMcpReviewValue(reference)
        : 'secret ' + exactMcpReviewValue(secret))
    );
  });
  return [
    'Registration name: ' + exactMcpReviewValue(row.name),
    ...(row.command === undefined ? [] : ['Executable: ' + exactMcpReviewValue(row.command)]),
    ...(row.url === undefined ? [] : ['Server URL: ' + exactMcpReviewValue(row.url)]),
    ...(row.args ?? []).map(
      (arg, index) => 'Argument ' + String(index + 1) + ': ' + exactMcpReviewValue(arg),
    ),
    ...environment,
    ...(row.allow_local_endpoint === true ? ['Allow the reviewed local endpoint.'] : []),
    ...(row.connect_timeout_ms === undefined
      ? [
          'Default timeout · ' +
            (row.transport === 'stdio'
              ? MCP_DEADLINES.stdioConnectMs
              : MCP_DEADLINES.networkConnectMs) +
            ' ms',
        ]
      : ['Connection deadline: ' + row.connect_timeout_ms + ' ms']),
    ...(row.auth !== undefined
      ? ['Authentication: Bearer', 'Secret reference: ' + exactMcpReviewValue(row.auth.secret)]
      : row.transport === 'stdio'
        ? []
        : ['Authentication: none']),
  ];
}

export function prepareMcpRegistrationReview(
  context: McpRegistrationContext,
  request: McpRegistrationDraftRequest,
) {
  if (context.configPath !== undefined) throw new ConfigWriteRefusedError();
  const home = resolveHomeDir(context);
  const ifRevision = inspectMcpConfigRevision(home);
  const policy = { home, cwd: context.cwd, ifRevision };
  const previous =
    request.action === 'disable' || request.action === 'remove'
      ? readMcpRegistrationInventory(context).entries.find(
          ({ source, namespace, ambiguous }) =>
            source === request.selection.source &&
            namespace === request.selection.namespace &&
            !ambiguous,
        )
      : 'selection' in request
        ? findMcpSelection(context, request.selection)
        : undefined;
  if ('selection' in request && request.action !== 'copy' && previous?.source !== 'operator')
    throw new ConfigWriteRefusedError();
  if ('name' in request && !validMcpRegistrationName(request.name))
    throw new CliError('invalid_invocation', 'Use a visible, non-empty MCP registration name.');
  let change: McpRegistrationChange;
  if (request.action === 'copy') {
    if (
      previous === undefined ||
      previous.source === 'operator' ||
      previous.source === 'operator-alternate'
    )
      throw new ConfigWriteRefusedError();
    const fields = { ...previous.registration };
    delete fields.env;
    delete fields.auth;
    change = { action: 'add', registration: { ...fields, name: request.name } };
  } else if (request.action === 'add' || request.action === 'edit') {
    const name = request.action === 'add' ? request.name : previous?.registration.name;
    const transport =
      request.action === 'add' ? request.transport : previous?.registration.transport;
    if (
      name === undefined ||
      name.length === 0 ||
      name.length > 128 ||
      /[\p{Cc}\p{Cf}]/u.test(name)
    )
      throw new CliError('invalid_invocation', 'Use a visible, non-empty MCP registration name.');
    const fields: Partial<McpServerRegistration> =
      request.action === 'add' ? {} : (previous?.registration ?? {});
    const { auth: previousAuth, ...current } = fields;
    const auth =
      request.bearerSecret === undefined
        ? previousAuth
        : request.bearerSecret === null
          ? undefined
          : { mode: 'bearer', secret: request.bearerSecret };
    if (request.allowLocalEndpoint === false) delete current.allow_local_endpoint;
    if (request.connectTimeoutMs === null) delete current.connect_timeout_ms;
    const candidate = McpServerRegistrationSchema.safeParse({
      ...current,
      name,
      transport,
      ...(auth === undefined ? {} : { auth }),
      ...(request.allowLocalEndpoint === true ? { allow_local_endpoint: true } : {}),
      ...(typeof request.connectTimeoutMs === 'number'
        ? { connect_timeout_ms: request.connectTimeoutMs }
        : {}),
      ...(request.stdioEnvironment === undefined ? {} : { env: request.stdioEnvironment }),
      ...(transport === 'stdio'
        ? {
            ...(request.target === undefined ? {} : { command: request.target }),
            ...(request.args === undefined ? {} : { args: request.args }),
          }
        : request.target === undefined
          ? {}
          : { url: request.target }),
    });
    if (!candidate.success)
      throw new CliError('invalid_invocation', 'Review the MCP registration fields.');
    change = { action: request.action, registration: candidate.data };
  } else {
    const name = previous?.registration.name;
    if (name === undefined) throw new ConfigWriteRefusedError();
    change = { action: request.action, name };
  }
  const prepared = prepareMcpRegistration(policy, change);
  const row = prepared.candidate ?? prepared.previous;
  if (row === undefined) throw new ConfigWriteRefusedError();
  const safe = projectMcpRegistration({ source: 'operator', registration: row });
  const changeNotes = () => {
    if (change.action === 'remove')
      return [
        'Removes this operator registration. No undo. Running calls may finish. History, credentials and local program approvals remain. Withdraw shared keys separately before removal.',
      ];
    if (change.action === 'disable')
      return [
        'Disabled names stay reserved. Enabling later requires new access reviews. Running calls may finish.',
      ];
    if (change.action === 'add') return ['Save only. No connection or tools will run.'];
    return [];
  };
  return {
    namespace: safe.namespace,
    lines: [
      `${request.action} · ${safe.serverId} · operator · ${safe.transport}`,
      ...(request.action === 'edit' &&
      previous &&
      describeMcpConnection(previous.registration) !== describeMcpConnection(row)
        ? [
            'Previous destination · ' + describeMcpConnection(previous.registration),
            'New connection',
          ]
        : []),
      ...exactMcpRegistrationReview(row, change.action === 'disable' || change.action === 'remove'),
      ...(request.action === 'copy'
        ? [
            'Operator copy from the ' +
              previous?.source +
              ' registration. Review its credentials and tools separately.',
          ]
        : []),
      ...(prepared.rewriteNeeded
        ? ['Saving reserializes the operator TOML and removes its comments.']
        : []),
      ...describeMcpRegistrationImpact(context, prepared, change.action),
      ...changeNotes(),
    ],
    publish: (admit?: () => void) => publishMcpChange(home, previous, prepared, admit),
  };
}

/** Registration authority commits first. A display cleanup fault cannot roll it back. */
export function publishMcpChange(
  home: string,
  previous: LocalMcpRegistration | undefined,
  prepared: PreparedMcpRegistration,
  admit?: () => void,
) {
  const result = prepared.publish(admit);
  const changed = previous?.source === 'operator' && prepared.changed;
  return { ...result, ...(changed ? { cleanupPending: !retireMcpDisplay(home, previous) } : {}) };
}

/** Display cleanup and durable publication are independent outcomes. */
export function mcpRegistrationNotice(
  action: McpRegistrationDraftRequest['action'],
  result: ReturnType<typeof publishMcpChange>,
) {
  const removed = action === 'remove';
  if (result.cleanupPending) {
    const change = removed ? 'Removed.' : 'Saved.';
    return result.durability === 'confirmed'
      ? change + ' Local display cleanup unconfirmed.'
      : change + ' Disk sync and display cleanup unconfirmed.';
  }
  const notice = removed ? 'MCP registration removed.' : 'MCP registration saved.';
  return result.durability === 'confirmed' ? notice : notice + ' Disk sync unconfirmed.';
}
