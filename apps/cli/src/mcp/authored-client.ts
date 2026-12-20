import { McpNoConnectionError, namespacedId, type McpClient } from '@relavium/mcp';
import {
  canonicalJson,
  mcpServerNamespace,
  type AbortSignalLike,
  type McpServerRef,
  type McpServerRegistration,
} from '@relavium/shared';

import { CliError } from '../process/cli-error.js';
import { operatorMcpRegistrationVersion } from './registration-version.js';
import {
  readMcpRegistrations,
  stdioCredentialNames,
  type McpRegistrationContext,
} from './registrations.js';
import { inspectStdioSecret } from './stdio-custody.js';

type Context = McpRegistrationContext & { readonly home: string };

/** Pin source, declaration, operator generation and named-secret revisions before consent. */
export function authoredRegistrationChecks(
  context: Context,
  registrations: readonly McpServerRegistration[],
  references: readonly McpServerRef[],
) {
  const checks = new Map<string, () => boolean>();
  const changed = () =>
    new CliError('invalid_invocation', 'The MCP registration changed. Review it and reconnect.');
  const inline = new Set<string>();
  for (const { ref, id } of references) {
    if (ref === undefined) {
      // Inline declarations have no operator registration to reread.
      if (id !== undefined) inline.add(id);
      continue;
    }
    const declaration = registrations.find((row) => row.name === ref);
    if (declaration === undefined || declaration.disabled === true) throw changed();
    const expected = canonicalJson(declaration);
    const read = () => {
      const row = readMcpRegistrations(context).find(
        ({ registration }) => registration.name === ref,
      );
      if (row === undefined || canonicalJson(row.registration) !== expected) return undefined;
      const secrets = stdioCredentialNames(row.registration).map((name) =>
        inspectStdioSecret(context.home, name),
      );
      if (
        secrets.some(
          (secret) => !secret.current || secret.state === 'pending' || secret.state === 'withdrawn',
        )
      )
        return undefined;
      return canonicalJson([
        row.source,
        row.source === 'operator'
          ? operatorMcpRegistrationVersion(context.home, row.registration)
          : null,
        secrets.map(({ token }) => token),
      ]);
    };
    const version = read();
    if (version === undefined) throw changed();
    checks.set(mcpServerNamespace(ref), () => {
      try {
        return read() === version;
      } catch {
        return false;
      }
    });
  }
  const current = (server: string) => checks.get(server)?.() ?? inline.has(server);
  return {
    current,
    assertCurrent(server?: string) {
      if (server === undefined ? [...checks.values()].some((check) => !check()) : !current(server))
        throw changed();
    },
  };
}

/** Keep the registry immutable. Only a current, matching subset is visible at each turn. */
export interface LiveAuthoredMcp extends McpClient {
  availableToolIds(): ReadonlySet<string>;
  refreshToolDiscovery(signal: AbortSignalLike): Promise<void>;
}

export function liveAuthoredMcp(
  client: McpClient,
  current: (server: string) => boolean,
  authenticated: ReadonlySet<string>,
): LiveAuthoredMcp {
  const eligible = (server: string, tool: string) =>
    current(server) &&
    (!authenticated.has(server) ||
      client.readDiscovery?.(server)?.tools.some(({ name }) => name === tool) === true);
  return {
    ...client,
    get childPids() {
      return client.childPids;
    },
    capability: {
      call(input, signal, work) {
        return eligible(input.server, input.tool)
          ? client.capability.call(input, signal, work)
          : Promise.reject(new McpNoConnectionError(input.server));
      },
      callDiscovered(definition, input, signal, work) {
        if (!eligible(input.server, input.tool))
          return Promise.reject(new McpNoConnectionError(input.server));
        return client.capability.callDiscovered === undefined
          ? client.capability.call(input, signal, work)
          : client.capability.callDiscovered(definition, input, signal, work);
      },
    } satisfies McpClient['capability'],
    availableToolIds() {
      const result = new Set<string>();
      for (const [server, ids] of client.toolIdsByServer) {
        if (!current(server)) continue;
        const names = authenticated.has(server)
          ? new Set(
              client.readDiscovery?.(server)?.tools.map(({ name }) => namespacedId(server, name)),
            )
          : undefined;
        for (const id of ids) if (names === undefined || names.has(id)) result.add(id);
      }
      return result;
    },
    async refreshToolDiscovery(signal: AbortSignalLike) {
      await Promise.all(
        [...authenticated].map(async (server) => {
          if (signal.aborted || !current(server) || client.readDiscovery?.(server) !== undefined)
            return;
          await client.refreshDiscovery?.(server, signal).catch(() => undefined);
        }),
      );
    },
  };
}
