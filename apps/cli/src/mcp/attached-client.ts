import { McpAuthorityDatabaseError } from '@relavium/db';
import {
  McpNoConnectionError,
  namespacedId,
  type McpClient,
  type McpDiscovery,
} from '@relavium/mcp';
import type { AbortSignalLike } from '@relavium/shared';

import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { fingerprint } from '../engine/mcp-consent.js';
import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import { inspectMcpAttachment, mcpLiveToolProofs } from './attachment-authority.js';
import {
  currentMcpAttachmentTarget,
  prepareMcpAttachmentTarget,
  type McpAttachmentTarget,
} from './attachment-target.js';
import { withLocalMcpAuthority } from './authority-store.js';
import { mcpToolRetirements } from './tool-retirement.js';
import { mcpDiscoveryInvalidation, mcpDiscoveryKey } from './discovery-cache.js';
import {
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';

interface AttachedServer {
  readonly target: McpAttachmentTarget;
  readonly client: McpClient;
  readonly available: () => ReadonlySet<string>;
  readonly observedTools: () => ReadonlySet<string> | undefined;
  readonly refresh: (signal: AbortSignalLike) => Promise<void>;
}

export interface McpAttachmentObservation {
  readonly server: string;
  readonly tools?: number;
}

export interface AttachedMcpClient extends McpClient {
  /** The live checked tool subset that may be offered for a new turn. */
  availableToolIds(): ReadonlySet<string>;
  /** Diagnostics only. Never checks persistent authority or starts a discovery request. */
  readonly attachmentObservations: () => readonly McpAttachmentObservation[];
  refreshToolDiscovery(signal: AbortSignalLike): Promise<void>;
}

function attachmentDecision(context: McpRegistrationContext, row: LocalMcpRegistration) {
  const { name } = row.registration;
  const project = inspectMcpAttachment(context, name, 'project');
  if (project !== undefined) return { scope: 'project' as const, row: project };
  const operator =
    row.source === 'operator' ? inspectMcpAttachment(context, name, 'operator') : undefined;
  return operator === undefined ? undefined : { scope: 'operator' as const, row: operator };
}

async function openAttachedServer(
  context: McpRegistrationContext,
  row: LocalMcpRegistration,
  connect: ConnectAgentMcpOptions,
): Promise<AttachedServer | undefined> {
  const { registration } = row;
  if (registration.transport !== 'stdio' || registration.disabled === true) return undefined;
  const decision = attachmentDecision(context, row);
  if (decision?.row.state !== 'approved' || !decision.row.current) return undefined;
  const target = await prepareMcpAttachmentTarget(context, row, decision.scope);
  if (
    target === undefined ||
    decision.row.payload.proof !== target.proof ||
    decision.row.payload.registrationRevision !== target.registrationRevision
  )
    return undefined;

  const refuse = () => new McpNoConnectionError(target.id);
  const home = resolveHomeDir(context);
  const approval = decision.row;
  const sameAuthority = (): boolean => {
    try {
      const current = attachmentDecision(context, row);
      return (
        current?.row.state === 'approved' &&
        current.row.current &&
        current.row.subject === approval.subject &&
        current.row.token === approval.token &&
        currentMcpAttachmentTarget(target)
      );
    } catch {
      return false;
    }
  };
  const consent = connect.consentGate;
  if (consent === undefined) return undefined;
  const options = {
    ...connect,
    captureDiscovery: true,
    registrations: [registration],
  };
  // A registration that is offline or stale does not cancel the chat's other host acquisition.
  delete options.onFailure;
  const live = await connectAgentMcp([{ ref: target.name }], {
    ...options,
    guardStdioStart: (_serverId: string, start: () => void) =>
      withMcpOperatorClaim(home, (verify) => {
        verify();
        if (!sameAuthority()) throw refuse();
        start();
      }),
    consentGate: async (...args) => {
      const spawns = await consent(...args);
      const spawn = spawns.get(target.id);
      if (
        spawn === undefined ||
        fingerprint(spawn) !== fingerprint(target.spawn) ||
        !sameAuthority()
      )
        throw refuse();
      return spawns;
    },
  });
  if (live === undefined) return undefined;
  let accepted = false;
  try {
    const key = await mcpDiscoveryKey(context, row).catch(() => undefined);
    let discovery = live.readDiscovery?.(target.id);
    if (key !== undefined && discovery !== undefined) {
      try {
        const invalidate = mcpDiscoveryInvalidation(home, key, target.id, discovery);
        live.onToolListChanged?.(target.id, invalidate);
      } catch {
        // Local cache I/O cannot grant or deny a live tool.
      }
    }
    const names = new Map(approval.payload.tools.map((tool) => [tool.name, tool]));
    const matching = (snapshot: McpDiscovery | undefined): ReadonlySet<string> => {
      if (snapshot?.identity.protocolVersion !== approval.payload.protocolVersion) return new Set();
      return new Set(
        mcpLiveToolProofs(target.id, snapshot).flatMap(({ name, id, schema }) => {
          const approved = names.get(name);
          return approved?.id === id && approved.schema === schema ? [id] : [];
        }),
      );
    };
    const retirement = mcpToolRetirements(context, approval);
    const revalidate = (snapshot: McpDiscovery): Set<string> => {
      const current = matching(snapshot);
      retirement.record(
        approval.payload.tools.filter(({ id }) => !current.has(id)).map(({ id }) => id),
        () => {
          if (!sameAuthority() || live.readDiscovery?.(target.id) !== snapshot)
            throw new McpAuthorityDatabaseError('conflict');
        },
      );
      const retired = new Set(retirement.read());
      return new Set([...current].filter((id) => !retired.has(id)));
    };
    if (discovery === undefined || !sameAuthority()) return undefined;
    let ids = revalidate(discovery);
    if (ids.size === 0) return undefined;
    const hidden = new Set<string>();
    let observed: ReadonlySet<string> | undefined = ids;
    const available = (): ReadonlySet<string> => {
      if (
        discovery === undefined ||
        live.readDiscovery?.(target.id) !== discovery ||
        !sameAuthority()
      ) {
        observed = undefined;
        return hidden;
      }
      try {
        const retired = new Set(retirement.read());
        observed = retired.size === 0 ? ids : new Set([...ids].filter((id) => !retired.has(id)));
        return observed;
      } catch {
        observed = undefined;
        return hidden;
      }
    };
    const observedTools = () =>
      live.readDiscovery?.(target.id) === discovery ? observed : undefined;
    const refresh = async (signal: AbortSignalLike) => {
      if (signal.aborted || !sameAuthority() || live.readDiscovery?.(target.id) === discovery)
        return;
      const next = await live.refreshDiscovery?.(target.id, signal).catch(() => undefined);
      if (signal.aborted || next === undefined || live.readDiscovery?.(target.id) !== next) return;
      const current = revalidate(next);
      ids = new Set([...ids].filter((id) => current.has(id)));
      discovery = next;
      observed = ids;
    };
    const definitions = live.toolDefs.filter((tool) => ids.has(tool.id));
    const allowedDefinitions = new Map(definitions.map((tool) => [tool.id, tool]));
    if (
      live.installStdioToolAdmission?.(target.id, (name, dispatch) =>
        withMcpOperatorClaim(home, (verify) => {
          verify();
          const proof = names.get(name);
          if (proof === undefined || !available().has(proof.id)) return Promise.reject(refuse());
          return dispatch();
        }),
      ) !== true
    )
      return undefined;
    const client: McpClient = {
      ...live,
      get childPids() {
        return live.childPids;
      },
      toolDefs: definitions,
      toolIdsByServer: new Map([[target.id, [...ids]]]),
      capability: {
        call(input, signal, work) {
          const proof = names.get(input.tool);
          const tool = proof === undefined ? undefined : allowedDefinitions.get(proof.id);
          if (
            input.server !== target.id ||
            tool === undefined ||
            !available().has(tool.id) ||
            signal?.aborted === true
          )
            return Promise.reject(refuse());
          try {
            const args = tool.parseArgs(input.args ?? {});
            return live.capability.call({ ...input, args }, signal, work);
          } catch {
            return Promise.reject(refuse());
          }
        },
      },
    };
    accepted = true;
    return { client, target, available, observedTools, refresh };
  } finally {
    if (!accepted) await closePreparedMcp(live, connect.onCloseError, connect.budget);
  }
}

/** Compose separately approved stdio servers. This host path never opens a network registration. */
export async function connectAttachedMcp(
  context: McpRegistrationContext,
  options: ConnectAgentMcpOptions,
): Promise<AttachedMcpClient | undefined> {
  if (options.consentGate === undefined || context.configPath !== undefined) return undefined;
  const home = resolveHomeDir(context);
  let rows: readonly LocalMcpRegistration[];
  try {
    if (withLocalMcpAuthority(home, false, () => true) !== true) return undefined;
    rows = readMcpRegistrations(context);
  } catch {
    return undefined;
  }
  const clients = new Map<string, AttachedServer>();
  // Keep stdio approval prompts and connection starts ordered. A denied server cannot consume another row's prompt.
  for (const row of rows) {
    if (options.connectSignal?.aborted === true) break;
    try {
      const server = await openAttachedServer(context, row, options);
      if (server !== undefined) clients.set(server.target.id, server);
    } catch {
      // The operator can inspect or test this registration separately in MCP management.
    }
  }
  const close = async (report?: Parameters<McpClient['close']>[0]): Promise<void> => {
    const results = await Promise.allSettled(
      [...clients.values()].map(({ client }) => client.close(report)),
    );
    const failure = results.find((result) => result.status === 'rejected');
    if (failure !== undefined) throw failure.reason;
  };
  try {
    options.assertAdmitting?.();
    if (options.connectSignal?.aborted === true) {
      await close(options.onCloseError);
      return undefined;
    }
  } catch (error) {
    await close(options.onCloseError);
    throw error;
  }
  if (clients.size === 0) return undefined;
  const connected = [...clients.values()];
  const capabilities = new Map(
    connected.map(({ client, target }) => [target.id, client.capability]),
  );
  const unique = new Set<string>();
  const collisions = new Set<string>();
  for (const { client } of connected)
    for (const { id } of client.toolDefs) {
      if (unique.has(id)) collisions.add(id);
      unique.add(id);
    }
  return {
    toolDefs: connected.flatMap(({ client }) =>
      client.toolDefs.filter(({ id }) => !collisions.has(id)),
    ),
    toolIdsByServer: new Map(
      connected.flatMap(({ client }) =>
        [...client.toolIdsByServer].map(
          ([id, tools]) => [id, tools.filter((tool) => !collisions.has(tool))] as const,
        ),
      ),
    ),
    skipped: [],
    get childPids() {
      return connected.flatMap(({ client }) => [...client.childPids]);
    },
    capability: {
      call(input, signal, work) {
        const capability = capabilities.get(input.server);
        return capability === undefined ||
          collisions.has(namespacedId(input.server, input.tool) ?? '')
          ? Promise.reject(new McpNoConnectionError(input.server))
          : capability.call(input, signal, work);
      },
    },
    availableToolIds: () =>
      new Set(
        connected.flatMap(({ available }) => [...available()].filter((id) => !collisions.has(id))),
      ),
    attachmentObservations: () =>
      connected.map(({ target, observedTools }) => {
        const ids = observedTools();
        return ids === undefined
          ? { server: target.id }
          : { server: target.id, tools: [...ids].filter((id) => !collisions.has(id)).length };
      }),
    async refreshToolDiscovery(signal) {
      await Promise.all(
        connected.map(async ({ refresh }) => {
          try {
            await refresh(signal);
          } catch {
            // A failed or unavailable listing stays fenced until a new live proof is observed.
          }
        }),
      );
    },
    close,
  };
}
