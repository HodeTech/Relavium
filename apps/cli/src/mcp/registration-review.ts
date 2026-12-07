import {
  McpServerRegistrationSchema,
  mcpServerNamespace,
  type McpServerRegistration,
} from '@relavium/shared';

import { resolveHomeDir } from '../config/load.js';
import {
  ConfigWriteRefusedError,
  inspectMcpConfigRevision,
  prepareMcpRegistration,
  type McpRegistrationChange,
} from '../config/write.js';
import { CliError } from '../process/cli-error.js';
import {
  describeMcpConnection,
  projectMcpRegistration,
  readMcpRegistrations,
  type McpRegistrationContext,
} from './registrations.js';

export interface McpRegistrationSelection {
  readonly namespace: string;
  readonly source: string;
}

export type McpRegistrationDraftRequest =
  | {
      readonly action: 'add';
      readonly name: string;
      readonly transport: McpServerRegistration['transport'];
      readonly target: string;
      readonly args?: readonly string[];
    }
  | {
      readonly action: 'edit';
      readonly selection: McpRegistrationSelection;
      readonly target: string;
      readonly args?: readonly string[];
    }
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
      source === selection.source && mcpServerNamespace(registration.name) === selection.namespace,
  );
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
    'selection' in request ? findMcpSelection(context, request.selection) : undefined;
  if ('selection' in request && previous?.source !== 'operator')
    throw new ConfigWriteRefusedError();
  let change: McpRegistrationChange;
  if (request.action === 'add' || request.action === 'edit') {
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
    const current = request.action === 'add' ? {} : (previous?.registration ?? {});
    const candidate = McpServerRegistrationSchema.safeParse({
      ...current,
      name,
      transport,
      ...(transport === 'stdio'
        ? { command: request.target, ...(request.args === undefined ? {} : { args: request.args }) }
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
  return {
    namespace: safe.namespace,
    lines: [
      `${request.action} · ${safe.serverId} · operator · ${safe.transport}`,
      describeMcpConnection(row),
      ...(prepared.rewriteNeeded
        ? ['Saving reserializes the operator TOML and removes its comments.']
        : []),
      ...(prepared.previous === undefined
        ? []
        : ['Existing approvals for changed registration details require review.']),
      'Connection testing, credential review and tool attachment are separate actions.',
    ],
    publish: (admit?: () => void) => prepared.publish(admit),
  };
}
