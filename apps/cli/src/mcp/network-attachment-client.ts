import type { AbortSignalLike } from '@relavium/shared';
import { McpNoConnectionError, type McpClient, type McpDiscovery } from '@relavium/mcp';
import { resolveHomeDir } from '../config/load.js';
import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import { projectSearch, selectedSearchCurrent } from '../web/project-search.js';
import type { AttachedServer } from './attached-client.js';
import {
  prepareNetworkAttachmentTarget,
  type McpAttachmentScope,
  type NetworkMcpPurpose,
} from './attachment-target.js';
import { mcpDiscoveryInvalidation, mcpDiscoveryKey } from './discovery-cache.js';
import { readMcpNetworkTarget, mcpNetworkAuthorization } from './network-custody.js';
import {
  compatibleNetworkId,
  effectiveNetworkAttachment,
  networkAutoPermission,
  permittedNetworkTools,
} from './network-permission.js';
import type { NetworkSession } from './network-session.js';
import type { LocalMcpRegistration, McpRegistrationContext } from './registrations.js';
import { mcpToolRetirements, reconcileMcpToolRetirements } from './tool-retirement.js';

export async function openNetworkAttachment(
  context: McpRegistrationContext,
  row: LocalMcpRegistration,
  scope: McpAttachmentScope,
  purpose: NetworkMcpPurpose,
  revision: string,
  connect: ConnectAgentMcpOptions,
  session: NetworkSession,
): Promise<AttachedServer | undefined> {
  const { registration } = row;
  const { name, transport } = registration;
  if (transport === 'stdio' || !session.mode()) return undefined;
  const target = prepareNetworkAttachmentTarget(context, row, scope, session.profiles, purpose);
  if (!target) return undefined;
  const approval = effectiveNetworkAttachment(target);
  if (approval?.token !== revision) return undefined;
  const { id, network } = target;
  if (!approval.payload.tools.some((tool) => compatibleNetworkId(tool.id))) {
    session.failed.set(id, { incompatible: approval.payload.tools.length });
    return undefined;
  }
  const { bindingVersion, endpoint } = network;
  const home = resolveHomeDir(context);
  const refuse = () => new McpNoConnectionError(id);
  const credential = bindingVersion ? readMcpNetworkTarget(context, name, row) : undefined;
  if (bindingVersion && !credential) return undefined;
  const selection = purpose === 'guided-search' ? projectSearch(context).version : undefined;
  const auto = networkAutoPermission(context, name, scope);
  const autoProof = { version: auto.version, recipients: session.recipients.proof };
  let retired = false;
  let retire: (() => void) | undefined;
  // An empty Auto subset suspends this mode only. Losing the underlying
  // attachment (or the selected route) retires the client permanently.
  const permitted = (): readonly string[] | undefined => {
    if (retired) return undefined;
    const mode = session.mode();
    if (!mode) return undefined;
    if (
      selection &&
      !selectedSearchCurrent(
        context,
        selection,
        { route: 'exa-mcp', target, attachment: revision },
        session.recipients,
      )
    )
      return undefined;
    const allowed = permittedNetworkTools(
      target,
      revision,
      mode === 'auto' ? autoProof : undefined,
    );
    if (allowed.length) return allowed;
    return mode === 'auto' && permittedNetworkTools(target, revision).length ? [] : undefined;
  };
  const assertCurrent = () => {
    if (session.suspended()) throw refuse();
    let allowed: readonly string[] | undefined;
    try {
      allowed = permitted();
    } catch {
      // A failed read cannot retain a connection on previously observed authority.
    }
    if (allowed?.length) return;
    if (!allowed) retire?.();
    throw refuse();
  };
  assertCurrent();
  const observeCache = await mcpDiscoveryKey(context, row)
    .then((key) => key && mcpDiscoveryInvalidation(home, key, connect.onCacheCleanupUnconfirmed))
    .catch(() => undefined);
  const options = { ...connect };
  delete options.authoredContext;
  delete options.onFailure;
  delete options.authorizeBearer;
  delete options.networkRegistrationHome;
  session.failed.set(id, {});
  const live = await connectAgentMcp([{ ref: name }], {
    ...options,
    captureDiscovery: true,
    registrations: [registration],
    networkAdmission: {
      home,
      server: id,
      registrationName: name,
      endpoint,
      transport,
      allowLocal: registration.allow_local_endpoint === true,
      purpose: 'session',
      ...(selection ? { captureGuidedReply: session.captureGuidedReply } : {}),
      ...(bindingVersion ? { bindingVersion } : {}),
      assertCurrent,
    },
    ...(credential && bindingVersion
      ? {
          authorizeBearer: () => mcpNetworkAuthorization(context, credential, bindingVersion),
        }
      : {}),
    assertAdmitting() {
      connect.assertAdmitting?.();
      assertCurrent();
    },
  });
  if (!live) return undefined;
  let accepted = false;
  try {
    const first = live.readDiscovery?.(id);
    if (!first || !live.capability.callDiscovered) return undefined;
    assertCurrent();
    let invalidateCache: (() => void) | undefined;
    try {
      if (observeCache) invalidateCache = observeCache(id, first);
    } catch {
      // Cache cleanup is independent of the live approval lifecycle.
    }
    if (!live.onToolListChanged) return undefined;
    live.onToolListChanged(id, () => {
      session.invalidate(id);
      invalidateCache?.();
    });
    const retirement = mcpToolRetirements(context, approval);
    const reconcile = (snapshot: McpDiscovery) =>
      reconcileMcpToolRetirements(retirement, approval.payload, id, snapshot, () => {
        assertCurrent();
        if (live.readDiscovery?.(id) !== snapshot) throw refuse();
      });
    let discovery = first;
    const initial = reconcile(first);
    let ids = new Set([...initial].filter(compatibleNetworkId));
    const incompatible = initial.size - ids.size;
    const hidden = new Set<string>();
    let observed: ReadonlySet<string> | undefined;
    let closing: Promise<void> | undefined;
    let running = 0;
    const close: McpClient['close'] = (report) => {
      if (!closing) {
        closing = Promise.resolve().then(() => live.close(report));
        // The aggregate close still awaits the original result on teardown.
        void closing.catch(() => undefined);
      }
      return closing;
    };
    const available = () => {
      observed = undefined;
      if (retired || session.suspended()) return hidden;
      try {
        const allowed = permitted();
        if (!allowed || !ids.size) {
          retire?.();
          return hidden;
        }
        if (live.readDiscovery?.(id) !== discovery) return hidden;
        observed = new Set(allowed.filter((tool) => ids.has(tool)));
        return observed;
      } catch {
        retire?.();
        return hidden;
      }
    };
    const observedTools = () => (live.readDiscovery?.(id) === discovery ? observed : undefined);
    const refresh = async (signal: AbortSignalLike) => {
      if (
        retired ||
        session.suspended() ||
        signal.aborted ||
        live.readDiscovery?.(id) === discovery
      )
        return;
      assertCurrent();
      const next = await live.refreshDiscovery?.(id, signal);
      if (signal.aborted || !next || live.readDiscovery?.(id) !== next) return;
      const remaining = reconcile(next);
      ids = new Set([...ids].filter((tool) => remaining.has(tool)));
      discovery = next;
      available();
    };
    if (!available().size) return undefined;
    const definitions = live.toolDefs.filter((def) => ids.has(def.id));
    if (!definitions.length) return undefined;
    const client: McpClient = {
      ...live,
      close,
      toolDefs: definitions,
      toolIdsByServer: new Map([[id, definitions.map((def) => def.id)]]),
      // Only the wrapped original definition can invoke this client.
      capability: { call: () => Promise.reject(refuse()) },
    };
    const wrap = (original: McpClient['toolDefs'][number]) => {
      const descriptor = approval.payload.tools.find((tool) => tool.id === original.id);
      if (!descriptor) throw refuse();
      return session.register({
        target,
        original,
        ...(selection ? { selection } : {}),
        live,
        name: descriptor.name,
        available: () => available().has(original.id),
        retain() {
          if (retired) throw refuse();
          running++;
          return () => {
            running--;
            if (retired && !running) void close(connect.onCloseError);
          };
        },
      });
    };
    retire = () => {
      if (retired) return;
      retired = true;
      session.invalidate(id);
      observed = undefined;
      if (!running) void close(connect.onCloseError);
    };
    session.watch(() => {
      available();
    });
    session.failed.delete(id);
    accepted = true;
    return {
      client,
      target,
      available: () => (selection && !session.searchAvailable() ? hidden : available()),
      observedTools,
      ...(incompatible ? { incompatible } : {}),
      refresh,
      retire,
      wrap,
    };
  } finally {
    if (!accepted) await closePreparedMcp(live, connect.onCloseError, connect.budget);
  }
}
