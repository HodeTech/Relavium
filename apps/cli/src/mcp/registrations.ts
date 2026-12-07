import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

import {
  GlobalConfigSchema,
  mcpServerNamespace,
  type McpServerRegistration,
} from '@relavium/shared';
import { scrubSecrets } from '@relavium/llm/scrub-secrets';

import { loadConfigFile, loadRepositoryConfig } from '../config/load.js';
import { resolveConfig } from '../config/resolve.js';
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

export function readMcpRegistrations(
  context: McpRegistrationContext,
): readonly LocalMcpRegistration[] {
  const home = context.home ?? homedir();
  const global = loadConfigFile(context.configPath ?? globalConfigPath(home), GlobalConfigSchema);
  const { workspace, project } = loadRepositoryConfig(context.cwd, home);
  resolveConfig({ global, workspace, project });
  const scoped = (source: RegistrationSource, rows: readonly McpServerRegistration[] | undefined) =>
    (rows ?? []).map((registration) => ({ source, registration }));
  return [
    ...scoped(
      context.configPath === undefined ? 'operator' : 'operator-alternate',
      global?.mcp_servers,
    ),
    ...scoped('workspace', workspace?.mcp_servers),
    ...scoped('project', project?.mcp_servers),
  ];
}

function safeText(value: string): string {
  return sanitizeInline(scrubSecrets(value)).slice(0, 1024);
}

export function stdioCredentialNames(registration: McpServerRegistration): readonly string[] {
  return [
    ...new Set(
      Object.values(registration.env ?? {}).flatMap((ref) => {
        const name = /^\{\{secrets\.([A-Za-z0-9._-]{1,64})\}\}$/u.exec(ref)?.[1];
        return name === undefined ? [] : [name];
      }),
    ),
  ];
}

/** A local selection identifier for legacy names whose spelling must stay private. */
export function mcpRegistrationSelectionNamespace(name: string): string {
  const namespace = mcpServerNamespace(name);
  return namespace.length > 128 || containsCredentialText([name, namespace])
    ? 'legacy/' + createHash('sha256').update(name).digest('hex')
    : namespace;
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
