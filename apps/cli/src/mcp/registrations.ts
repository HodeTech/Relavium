import { soleMcpSecretName } from './secret-reference.js';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

import {
  GlobalConfigSchema,
  mcpServerNamespace,
  type McpServerRegistration,
} from '@relavium/shared';
import { scrubSecrets } from '@relavium/llm/scrub-secrets';

import { loadConfigFile, loadRepositoryConfig } from '../config/load.js';
import { McpRegistrationCollisionError, resolveConfig } from '../config/resolve.js';
import { globalConfigPath } from '../config/write.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { sanitizeInline } from '../render/sanitize.js';
import { isMcpCredentialOption } from './registration-field-safety.js';

export interface McpRegistrationContext {
  readonly cwd: string;
  readonly home?: string;
  readonly configPath?: string;
}

type RegistrationSource = 'operator' | 'operator-alternate' | 'workspace' | 'project';

export interface LocalMcpRegistration {
  readonly source: RegistrationSource;
  readonly registration: McpServerRegistration;
}

function readRegistrationLayers(context: McpRegistrationContext) {
  const home = context.home ?? homedir();
  const global = loadConfigFile(context.configPath ?? globalConfigPath(home), GlobalConfigSchema);
  const { workspace, project } = loadRepositoryConfig(context.cwd, home);
  const scoped = (source: RegistrationSource, rows: readonly McpServerRegistration[] | undefined) =>
    (rows ?? []).map((registration) => ({ source, registration }));
  return {
    layers: { global, workspace, project },
    registrations: [
      ...scoped(
        context.configPath === undefined ? 'operator' : 'operator-alternate',
        global?.mcp_servers,
      ),
      ...scoped('workspace', workspace?.mcp_servers),
      ...scoped('project', project?.mcp_servers),
    ],
  };
}

export function readMcpRegistrations(
  context: McpRegistrationContext,
): readonly LocalMcpRegistration[] {
  const { layers, registrations } = readRegistrationLayers(context);
  resolveConfig(layers);
  return registrations;
}

/** A collision-only inventory for local inspection and restrictive operator repair. */
export function readMcpRegistrationInventory(context: McpRegistrationContext) {
  const { layers, registrations } = readRegistrationLayers(context);
  try {
    resolveConfig(layers);
    return {
      conflicted: false,
      entries: registrations.map((row) => ({
        ...row,
        namespace: mcpRegistrationSelectionNamespace(row.registration.name),
        ambiguous: false,
      })),
    };
  } catch (error) {
    if (!(error instanceof McpRegistrationCollisionError)) throw error;
    const entries = new Map<
      string,
      LocalMcpRegistration & { namespace: string; ambiguous: boolean }
    >();
    for (const row of registrations) {
      const namespace = opaqueRegistrationSelection(
        JSON.stringify(['mcp-registration-repair', row.source, row.registration.name]),
      );
      const key = row.source + '/' + namespace;
      const previous = entries.get(key);
      entries.set(
        key,
        previous === undefined
          ? { ...row, namespace, ambiguous: false }
          : { ...previous, ambiguous: true },
      );
    }
    return { conflicted: true, entries: [...entries.values()] };
  }
}

function safeText(value: string): string {
  return sanitizeInline(scrubSecrets(value)).slice(0, 1024);
}

export function stdioCredentialNames(registration: McpServerRegistration): readonly string[] {
  return [
    ...new Set(
      Object.values(registration.env ?? {}).flatMap((ref) => {
        const name = soleMcpSecretName(ref);
        return name === undefined ? [] : [name];
      }),
    ),
  ];
}

/** A local selection identifier for legacy names whose spelling must stay private. */
export function mcpRegistrationSelectionNamespace(name: string): string {
  const namespace = mcpServerNamespace(name);
  return namespace.length > 128 ||
    isMcpLegacySelection(name) ||
    containsCredentialText([name, namespace])
    ? opaqueRegistrationSelection(name)
    : namespace;
}

function opaqueRegistrationSelection(name: string): string {
  return 'legacy/' + createHash('sha256').update(name).digest('hex');
}

export function isMcpLegacySelection(value: string): boolean {
  return /^legacy\/[0-9a-f]{64}$/u.test(value);
}

export function projectMcpRegistration({ source, registration }: LocalMcpRegistration) {
  const { name, transport, disabled, auth, env } = registration;
  const namespace = mcpRegistrationSelectionNamespace(name);
  return {
    serverId: namespace.startsWith('legacy/') ? 'Registration name withheld' : safeText(name),
    namespace,
    source,
    transport,
    state: disabled === true ? 'disabled' : 'registered',
    credential:
      auth?.mode === 'bearer'
        ? 'binding_required'
        : env !== undefined && Object.keys(env).length > 0
          ? 'stdio_reference'
          : 'none',
    attachment: 'detached',
    lastCheck: 'never',
    unattended: 'none',
  };
}

export function describeMcpConnection(registration: McpServerRegistration): string {
  if (registration.url !== undefined) {
    const [destination] = registration.url.split(/[?#]/u, 1);
    return (
      safeText(destination ?? '') + (destination === registration.url ? '' : ' (query omitted)')
    );
  }
  const args = registration.args ?? [];
  const safeArgs = args.map((argument, index) => {
    const previous = args[index - 1];
    if (previous !== undefined && !previous.includes('=') && isMcpCredentialOption(previous))
      return '[redacted]';
    return isMcpCredentialOption(argument) && argument.includes('=')
      ? argument.split('=', 1)[0] + '=[redacted]'
      : argument;
  });
  return [registration.command ?? '', ...safeArgs]
    .map((argument) => JSON.stringify(safeText(argument)))
    .join(' ');
}
