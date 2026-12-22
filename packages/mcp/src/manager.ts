import type { McpCallInput, McpCapability, ToolDef, ToolHostCallOptions } from '@relavium/core';
import { canonicalJson, type AbortSignalLike } from '@relavium/shared';

import { McpAbortedError } from './deadlines.js';
import { McpWorkScope } from './work-scope.js';
import type {
  DiscoveredTool,
  McpConnection,
  McpDiscoveryIdentity,
  McpStdioToolAdmission,
  McpNetworkCallOptions,
} from './connection.js';
import {
  McpConnectError,
  McpDuplicateServerError,
  McpError,
  McpNoConnectionError,
} from './errors.js';
import { buildServerToolDefs, namespacedId } from './tool-mapping.js';

/**
 * The host-facing entry point for the inbound MCP layer
 * ([ADR-0052](../../../docs/decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §2/§3).
 *
 * `startMcpClient` connects every declared server (**fail-loud** — a declared server that cannot be
 * spawned/connected or fails `tools/list` fails the whole start, never a silent capability loss), discovers +
 * shapes each server's tools into namespaced `ToolDef`s, and returns an {@link McpClient}: the aggregate
 * `toolDefs` to compose into `createToolRegistry({ tools })`, plus an `McpCapability` to wire onto
 * `ToolHost.mcp` that routes a `{ server, tool, args }` call to the owning connection. The `open` per-server
 * is injected (the stdio adapter in production; a fake in tests), so the lifecycle is testable without a live
 * server and the SDK stays fenced in `sdk-stdio.ts`.
 */

/** One server to connect: its namespace-safe routing `id`, an optional `tools_allowlist`, and how to open it. */
export interface McpServerConfig {
  readonly id: string;
  readonly toolsAllowlist?: readonly string[];
  /** Retain complete SDK discovery for an explicit management check. */
  readonly captureDiscovery?: boolean;
  /** Require a live, exact discovered definition for tool dispatch. */
  readonly authenticated?: true;
  /** Built-in chat requires an individual local decision, even without a credential. */
  readonly reviewedNetwork?: true;
  /** Retain listing evidence for review without granting either call route. */
  readonly discoveryOnly?: true;
  /**
   * Open the live connection (production: a stdio/network adapter; tests: a fake).
   *
   * **Takes the connect signal**, because a connect can be the longest thing a session does — up to
   * `stdio`'s 120 s while a cold `npx` resolves, with the terminal silent and the user reaching for Ctrl-C
   * ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.1). A first version threaded
   * the signal into every adapter and then never passed one here, which made the whole cancel path dead
   * surface: it type-checked and could not fire.
   */
  open(signal?: AbortSignalLike, options?: ToolHostCallOptions): Promise<McpConnection>;
}

/** A tool dropped at discovery, tagged with its server (allowlist / unsupported schema / collision / unsafe id). */
export interface ManagerSkippedTool {
  readonly server: string;
  readonly name: string;
  readonly reason: string;
}

export interface McpDiscovery {
  readonly identity: McpDiscoveryIdentity;
  readonly tools: readonly DiscoveredTool[];
  /** Enumeration completed, but one or more descriptors could not be admitted. */
  readonly hasUnadmittedTools?: true;
  /** Additional evidence for host management. Never retain rejected schemas. */
  readonly omittedCount?: number;
  readonly ambiguousIds?: readonly string[];
}

interface LiveMcpCapability extends McpCapability {
  callDiscovered?(
    definition: ToolDef,
    input: McpCallInput,
    signal?: AbortSignalLike,
    options?: ToolHostCallOptions,
    review?: { readonly current: () => void; readonly admit: () => void },
  ): Promise<unknown>;
}

function exactDiscovery(server: McpServerConfig) {
  // A listing never grants calls, even when discovery used a credential.
  return (
    !server.discoveryOnly && (server.authenticated === true || server.reviewedNetwork === true)
  );
}

export interface McpClient {
  /** The host `McpCapability` — wire onto `ToolHost.mcp`; routes `{ server, tool, args }` to the connection. */
  readonly capability: LiveMcpCapability;
  /** The aggregate namespaced `ToolDef`s across all servers — compose into `createToolRegistry({ tools })`. */
  readonly toolDefs: readonly ToolDef[];
  /**
   * The granted (post-allowlist, post-collision) namespaced tool ids **grouped by server id** — the host uses
   * this to augment the RIGHT agent's tool grant when several agents in one workflow declare different servers
   * ([ADR-0052](../../../docs/decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §3). A server
   * that contributed no usable tool still has an entry (an empty array), so a declared id is always present.
   */
  readonly toolIdsByServer: ReadonlyMap<string, readonly string[]>;
  /** Tools dropped at discovery, per server. */
  readonly skipped: readonly ManagerSkippedTool[];
  /** At least one candidate was lost for reasons other than local selection. */
  readonly partialDiscovery?: true;
  /** Whether this connected server negotiated the tools capability. */
  hasToolsCapability?(serverId: string): boolean | undefined;
  /** Available only after complete, unchanged live discovery on a capture-enabled connection. */
  readDiscovery?(serverId: string): McpDiscovery | undefined;
  /** Revalidate changed live listings only, on a host-selected safe boundary. */
  refreshDiscovery?(serverId: string, signal?: AbortSignalLike): Promise<McpDiscovery | undefined>;
  onToolListChanged?(serverId: string, invalidate: () => void): void;
  installStdioToolAdmission?(server: string, admission: McpStdioToolAdmission): boolean;
  /**
   * Tear down every connection (idempotent).
   *
   * Every concurrent/repeated close joins the same cleanup. Teardown faults are retained and
   * reported promptly once per server to each supplied `onCloseError` callback, even while
   * another close is held. Late reporters receive retained faults. Successful connections are removed
   * only after their exact close completes. Reporting is not a cleanup join; reporter exceptions
   * are returned after all entered closes settle. A budget-port infrastructure failure rejects
   * promptly while retaining unknown cleanup and every entered sibling close; rejection is no ACK.
   * The default remains best-effort reporting, not a semantic receipt or proof that a failed
   * transport acknowledged native resource closure.
   */
  close(onCloseError?: (serverId: string, cause: unknown) => void): Promise<void>;
  /**
   * The pids of the spawned `stdio` children, for a host's **synchronous** last-resort reap on
   * `process.on('exit')` ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.3).
   * {@link close} is async and an exit path that cannot await it would otherwise re-orphan them.
   * Read this current view at forced exit: positively acknowledged children disappear independently
   * while another connection's cleanup may still be pending.
   */
  readonly childPids: readonly number[];
}

/** Host-only failed-start observations and live close budget; no native handle or receipt authority. */
export interface McpStartupLifecycle {
  /** Called immediately for each actual close refusal, even while another connection is still closing. */
  readonly onCloseError?: (serverId: string, cause: unknown) => void;
  /** Applies to every actual close, including successful startup and deferred manager entry. */
  readonly budget?: { readonly remainingMs: () => number | undefined };
}

async function readToolListing(
  server: McpServerConfig,
  connection: McpConnection,
  signal?: AbortSignalLike,
) {
  const before =
    server.captureDiscovery === true || server.discoveryOnly || exactDiscovery(server)
      ? connection.discoveryIdentity?.()
      : undefined;
  if (connection.hasToolsCapability?.() === false)
    return { server, tools: [], identity: before, complete: true };
  const listing =
    connection.discoverTools === undefined
      ? { tools: await connection.listTools(signal), complete: true }
      : await connection.discoverTools(signal);
  const after = before === undefined ? undefined : connection.discoveryIdentity?.();
  const identity =
    listing.complete && after?.toolListRevision === before?.toolListRevision ? after : undefined;
  return { server, tools: listing.tools, identity, complete: listing.complete };
}

function completeDiscovery(
  serverId: string,
  tools: readonly DiscoveredTool[],
  identity: McpDiscoveryIdentity | undefined,
  shaped: ReturnType<typeof buildServerToolDefs>,
): McpDiscovery | undefined {
  if (identity === undefined) return undefined;
  if (shaped.admitted.size === tools.length) return { identity, tools };
  // Bound memory by the admitted definitions. A rejected sibling may
  // share a model-visible ID, including through punctuation normalization.
  const counts = new Map<string, number>();
  for (const def of shaped.admitted.keys()) counts.set(def.id, 0);
  for (const tool of tools) {
    const id = namespacedId(serverId, tool.name);
    if (id === undefined) continue;
    const n = counts.get(id);
    if (n !== undefined) counts.set(id, n + 1);
  }
  const ambiguousIds = [...counts].flatMap(([id, n]) => (n > 1 ? [id] : []));
  return {
    identity,
    tools: [...shaped.admitted.values()],
    hasUnadmittedTools: true,
    omittedCount: tools.length - shaped.admitted.size,
    ...(ambiguousIds.length ? { ambiguousIds } : {}),
  };
}

export async function startMcpClient(
  servers: readonly McpServerConfig[],
  /** Cancels the connect AND the discovery walk — see {@link McpServerConfig.open}. */
  signal?: AbortSignalLike,
  options?: ToolHostCallOptions,
  lifecycle?: McpStartupLifecycle,
): Promise<McpClient> {
  const connections = new Map<string, McpConnection>();
  const closeFailures = new Map<string, unknown>();
  type CloseReporter = NonNullable<Parameters<McpClient['close']>[0]>;
  interface ReportState {
    readonly servers: Set<string>;
    failure?: { readonly cause: unknown };
  }
  const reported = new WeakMap<CloseReporter, ReportState>();
  const activeReporters = new Map<CloseReporter, ReportState>();
  const toolDefs: ToolDef[] = [];
  const toolIdsByServer = new Map<string, readonly string[]>();
  const skipped: ManagerSkippedTool[] = [];
  let partialDiscovery = false;
  const discoveries = new Map<string, McpDiscovery>();
  const listings = new Set(servers.filter((server) => server.discoveryOnly).map(({ id }) => id));
  const restricted = new Set(servers.filter(exactDiscovery).map(({ id }) => id));
  const reviewed = new Set(servers.filter((server) => server.reviewedNetwork).map(({ id }) => id));
  const verified = new Map<string, ReadonlyMap<ToolDef, DiscoveredTool>>();
  const verifiedNames = new Map<string, Map<string, string>>();
  // Shared ACROSS servers so a namespaced id colliding across two servers (e.g. server `a`+tool `b_x` and
  // server `a_b`+tool `x` both → `mcp_a_b_x`) fails closed — never a duplicate id reaching `createToolRegistry`.
  const seenToolIds = new Set<string>();

  // The routing key must be unique (it disambiguates connections AND namespaces the tools).
  const seenServerIds = new Set<string>();
  for (const server of servers) {
    if (seenServerIds.has(server.id)) {
      throw new McpDuplicateServerError(server.id);
    }
    seenServerIds.add(server.id);
  }

  // Connect every server CONCURRENTLY: a slow/hung server no longer serializes startup to N×(its connect bound)
  // — total startup is now bounded by the SLOWEST single server, not their sum. Each task registers its
  // connection as soon as `open()` resolves, so a later `listTools()` failure still has it in `connections` for
  // the fail-loud teardown; and each wraps its own failure into a typed, secret-free error carrying the server id.
  const startup = new McpWorkScope(options);
  // Transfer failed-start cleanup before any producer enters. Its raw closes can outlive an
  // unexpected reporter failure without disappearing from the caller's actual lifetime join.
  const failedCleanup = startup.fork();
  let failedStartup = false;
  let startupFailure: { readonly cause: unknown } | undefined;
  let closing: Promise<void> | undefined;
  let closeFinished = false;
  let rejectObserver: (cause: Error) => void = () => undefined;
  const observerFailure = new Promise<never>((_resolve, reject) => {
    rejectObserver = reject;
  });
  void observerFailure.catch(() => undefined);
  const deliver = (
    report: CloseReporter,
    state: ReportState,
    serverId: string,
    cause: unknown,
  ): void => {
    if (state.servers.has(serverId)) return;
    // Mark before entering caller code: a reporter may reenter close with the same identity.
    state.servers.add(serverId);
    try {
      report(serverId, cause);
    } catch (observerCause) {
      // A callback cannot abandon sibling cleanup or erase its own original failure.
      state.failure ??= { cause: observerCause };
    }
  };
  const reportCloseFailure = (serverId: string, cause: unknown): void => {
    for (const [report, state] of [...activeReporters]) deliver(report, state, serverId, cause);
  };
  const close = (onCloseError?: (serverId: string, cause: unknown) => void): Promise<void> => {
    // Publish the shared join before entering custom close factories, including reentry.
    // Successful clients keep the same live budget across this deferred entry. Their reporter
    // still belongs to close(onCloseError), separately from the failed-start lifecycle observer.
    closing ??= Promise.resolve()
      .then(() =>
        closeAll(
          connections,
          closeFailures,
          failedStartup ? failedCleanup : undefined,
          failedStartup
            ? lifecycle
            : {
                ...(lifecycle?.budget === undefined ? {} : { budget: lifecycle.budget }),
                onCloseError: reportCloseFailure,
              },
          (cause) =>
            rejectObserver(
              new Error(
                failedStartup
                  ? 'MCP startup cleanup observation failed.'
                  : 'MCP cleanup observation failed.',
                {
                  cause: { primary: startupFailure?.cause, observer: cause },
                },
              ),
            ),
        ),
      )
      .finally(() => {
        closeFinished = true;
        activeReporters.clear();
      });
    let state: ReportState | undefined;
    if (onCloseError !== undefined) {
      state = reported.get(onCloseError);
      if (state === undefined) {
        state = { servers: new Set() };
        reported.set(onCloseError, state);
      }
      if (!closeFinished) activeReporters.set(onCloseError, state);
      // A caller attaching during a held sibling close must see earlier faults now too.
      for (const [serverId, cause] of closeFailures) deliver(onCloseError, state, serverId, cause);
    }
    return Promise.race([closing, observerFailure]).then(() => {
      if (state?.failure !== undefined) throw state.failure.cause;
    });
  };
  const settled = await Promise.allSettled(
    servers.map(async (server) => {
      const work = startup.fork();
      try {
        const connection = await server.open(signal, work);
        connections.set(server.id, connection);
        return await readToolListing(server, connection, signal);
      } catch (err) {
        throw err instanceof McpError ? err : new McpConnectError(server.id, { cause: err });
      } finally {
        work.seal();
      }
    }),
  ).finally(() => startup.seal());
  // Discovery has not finished startup until every definition, proof and
  // native hook is installed. Keep the existing cleanup owner open until then.
  const failStartup = async (cause: unknown): Promise<never> => {
    startupFailure = { cause };
    failedStartup = true;
    try {
      await Promise.race([close(), observerFailure]);
    } finally {
      failedCleanup.seal();
    }
    throw cause;
  };
  const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failure) return failStartup(failure.reason);

  const assemble = ({
    server,
    tools,
    identity,
    complete,
  }: Awaited<ReturnType<typeof readToolListing>>) => {
    const shaped = buildServerToolDefs(server.id, tools, server.toolsAllowlist, seenToolIds);
    const discovery = completeDiscovery(server.id, tools, identity, shaped);
    if (
      (server.captureDiscovery === true || server.discoveryOnly || exactDiscovery(server)) &&
      discovery !== undefined
    )
      discoveries.set(server.id, discovery);
    const connection = connections.get(server.id);
    const filterAmbiguousTools = () => {
      let admitted = shaped.defs;
      const ambiguous = new Set(reviewed.has(server.id) ? discovery?.ambiguousIds : []);
      if (ambiguous.size) {
        admitted = admitted.filter((tool) => !ambiguous.has(tool.id));
        if (admitted.length < shaped.defs.length) {
          partialDiscovery = true;
          skipped.push({ server: server.id, name: 'tools', reason: 'ambiguous tool identifiers' });
        }
      }

      return { admitted, ambiguous };
    };
    const { admitted: filtered, ambiguous } = filterAmbiguousTools();
    let admitted = filtered;
    if (exactDiscovery(server)) {
      const approvedNames = new Map(
        [...shaped.admitted.entries()]
          .filter(([def]) => !ambiguous.has(def.id))
          .map(([, { name, inputSchema }]) => [name, canonicalJson(inputSchema)]),
      );
      verifiedNames.set(server.id, approvedNames);
      const accepts =
        identity !== undefined &&
        connection?.installNetworkToolAdmission?.((name, args, check, continuation) => {
          const current = connection.discoveryIdentity?.();
          const proof = discoveries.get(server.id)?.identity;
          if (
            !approvedNames.has(name) ||
            closing !== undefined ||
            proof === undefined ||
            current?.toolListRevision !== proof.toolListRevision ||
            current.protocolVersion !== identity.protocolVersion ||
            current.peerVersion !== identity.peerVersion
          )
            throw new McpNoConnectionError(server.id);
          if (reviewed.has(server.id)) {
            if (!check) throw new McpNoConnectionError(server.id);
            check(name, args, continuation === true);
          }
        }) === true;
      if (accepts) verified.set(server.id, shaped.admitted);
      else {
        if (admitted.length > 0) {
          partialDiscovery = true;
          skipped.push({
            server: server.id,
            name: 'tools',
            reason: 'live tool access could not be verified',
          });
        }
        admitted = [];
      }
    }
    if (listings.has(server.id)) admitted = [];
    toolDefs.push(...admitted);
    toolIdsByServer.set(
      server.id,
      admitted.map((def) => def.id),
    );
    partialDiscovery ||= !complete || shaped.partialDiscovery === true;
    for (const s of shaped.skipped) {
      skipped.push({ server: server.id, name: s.name, reason: s.reason });
    }
  };
  // Declaration order keeps cross-server namespacing deterministic.
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    try {
      assemble(result.value);
    } catch (cause) {
      // The hook can throw an opaque value. Classify our own error without
      // reading a property that could throw again before teardown starts.
      const fault = new Error('MCP tool assembly failed.', { cause });
      return failStartup(new McpConnectError(result.value.server.id, { cause: fault }));
    }
  }
  failedCleanup.seal();

  const call = (input: McpCallInput, signal?: AbortSignalLike, options?: McpNetworkCallOptions) => {
    if (closing !== undefined) return Promise.reject(new McpNoConnectionError(input.server));
    const connection = connections.get(input.server);
    if (connection === undefined || connection.hasToolsCapability?.() === false) {
      return Promise.reject(new McpNoConnectionError(input.server));
    }
    return options === undefined
      ? connection.callTool(input.tool, input.args, signal)
      : connection.callTool(input.tool, input.args, signal, options);
  };

  const capability: LiveMcpCapability = {
    /**
     * The engine's `signal` reaches the in-flight `tools/call`
     * ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.2).
     *
     * It was measured dropped: this closure took `(input)` and ignored its second parameter, and
     * `McpConnection.callTool(name, args)` had nowhere to put one — so an aborted call was still pending
     * 500 ms later and the only cancellation available was tearing the whole connection down, which
     * invalidates every other call to that server for the rest of the session. The adapter bridges the
     * platform-free signal to the SDK's `AbortSignal` at the fence.
     */
    call(input, signal, options) {
      return listings.has(input.server) || restricted.has(input.server)
        ? Promise.reject(new McpNoConnectionError(input.server))
        : call(input, signal, options);
    },
    async callDiscovered(definition, input, signal, options, review) {
      const { server, tool } = input;
      if (listings.has(server) || !!review !== reviewed.has(server))
        return Promise.reject(new McpNoConnectionError(server));
      if (!restricted.has(server)) return call(input, signal, options);
      if (review && signal?.aborted) return Promise.reject(new McpAbortedError(server, 'call'));
      const snapshot = readDiscovery(server);
      if (
        verified.get(input.server)?.get(definition)?.name !== input.tool ||
        !verifiedNames.get(input.server)?.has(input.tool) ||
        snapshot === undefined
      )
        return Promise.reject(new McpNoConnectionError(input.server));
      const refusal = () =>
        review && signal?.aborted
          ? new McpAbortedError(server, 'call')
          : new McpNoConnectionError(server);
      let args: unknown;
      let expected: string;
      try {
        args = definition.parseArgs(input.args);
        if (!review) return call({ server, tool, args }, signal, options);
        expected = canonicalJson(args);
        if (signal?.aborted || expected !== canonicalJson(input.args)) throw refusal();
      } catch {
        // Do not expose invalid arguments or validator diagnostics.
        throw refusal();
      }
      let settled = false;
      let sent = false;
      const current = review.current.bind(review);
      const admit = review.admit.bind(review);
      const assertLive = () => {
        if (settled || signal?.aborted || snapshot !== readDiscovery(server)) throw refusal();
      };
      current();
      assertLive();
      // A transport can replace a thrown denial with a generic I/O failure.
      // Preserve only the local callback's own fault, never a peer-supplied cause.
      let denied: { error: unknown } | undefined;
      try {
        const result = await call({ server, tool, args }, signal, {
          // Keep the trusted parent's own receiver and getter semantics when
          // McpWorkScope transfers the request before SDK entry.
          retainWork<T>(factory: () => Promise<T>): Promise<T> {
            const retain = options?.retainWork?.bind(options);
            return retain ? retain(factory) : factory();
          },
          ...(options?.onCheckedMutation
            ? { onCheckedMutation: options.onCheckedMutation.bind(options) }
            : {}),
          checkRequest(name, actual, continuation, assertTimely) {
            if (
              denied ||
              settled ||
              signal?.aborted ||
              name !== tool ||
              snapshot !== readDiscovery(server) ||
              expected !== canonicalJson(actual) ||
              continuation !== sent
            )
              throw refusal();
            try {
              current();
              assertLive();
              assertTimely?.();
              if (!continuation) {
                admit();
                assertLive();
                sent = true;
              }
            } catch (error) {
              denied = { error };
              throw error;
            }
          },
        });
        if (!sent || denied) throw refusal();
        return result;
      } catch (error) {
        if (denied) throw denied.error;
        throw error;
      } finally {
        settled = true;
      }
    },
  };

  const readDiscovery = (serverId: string): McpDiscovery | undefined => {
    const discovery = discoveries.get(serverId);
    const current = connections.get(serverId)?.discoveryIdentity?.();
    return discovery !== undefined &&
      current !== undefined &&
      closing === undefined &&
      current.peerVersion === discovery.identity.peerVersion &&
      current.protocolVersion === discovery.identity.protocolVersion &&
      current.toolListRevision === discovery.identity.toolListRevision
      ? discovery
      : undefined;
  };
  const serverById = new Map(servers.map((server) => [server.id, server]));
  const refreshes = new Map<string, Promise<McpDiscovery | undefined>>();
  const attemptedRefresh = new Map<
    string,
    { readonly revision: number; readonly signal: AbortSignalLike | undefined }
  >();

  return {
    capability,
    toolDefs,
    toolIdsByServer,
    skipped,
    ...(partialDiscovery ? { partialDiscovery: true as const } : {}),
    readDiscovery,
    hasToolsCapability(serverId) {
      return connections.get(serverId)?.hasToolsCapability?.();
    },
    refreshDiscovery(serverId, refreshSignal) {
      const current = readDiscovery(serverId);
      if (current !== undefined) return Promise.resolve(current);
      const pending = refreshes.get(serverId);
      if (pending !== undefined) return pending;
      const server = serverById.get(serverId);
      const connection = connections.get(serverId);
      const revision = connection?.discoveryIdentity?.()?.toolListRevision;
      const attempted = attemptedRefresh.get(serverId);
      if (
        server === undefined ||
        (server.captureDiscovery !== true && !server.discoveryOnly && !exactDiscovery(server)) ||
        connection === undefined ||
        revision === undefined ||
        closing !== undefined ||
        connection.hasToolsCapability?.() === false ||
        (attempted?.revision === revision && attempted.signal === refreshSignal) ||
        refreshSignal?.aborted === true
      )
        return Promise.resolve(undefined);
      attemptedRefresh.set(serverId, { revision, signal: refreshSignal });
      const refresh = readToolListing(server, connection, refreshSignal)
        .then(({ tools, identity }) => {
          if (closing !== undefined || refreshSignal?.aborted === true) return undefined;
          const discovery = completeDiscovery(
            server.id,
            tools,
            identity,
            buildServerToolDefs(server.id, tools, server.toolsAllowlist),
          );
          if (discovery === undefined) return undefined;
          const approved = verifiedNames.get(serverId);
          if (approved === undefined) discoveries.set(serverId, discovery);
          else {
            // A refresh renews proof for the original definitions only. Changed or missing
            // tools stay retired for this client even if a later listing restores them.
            const previous = discoveries.get(serverId)?.identity;
            if (
              previous?.peerVersion !== discovery.identity.peerVersion ||
              previous.protocolVersion !== discovery.identity.protocolVersion
            )
              return undefined;
            const ambiguous = new Set(reviewed.has(serverId) ? discovery.ambiguousIds : []);
            const retained = discovery.tools.filter(
              ({ name, inputSchema }) =>
                !ambiguous.has(namespacedId(serverId, name) ?? '') &&
                approved.get(name) === canonicalJson(inputSchema),
            );
            const names = new Set(retained.map(({ name }) => name));
            for (const name of approved.keys()) if (!names.has(name)) approved.delete(name);
            const omittedCount =
              (discovery.omittedCount ?? 0) + discovery.tools.length - retained.length;
            discoveries.set(serverId, {
              ...discovery,
              tools: retained,
              ...(omittedCount ? { omittedCount, hasUnadmittedTools: true } : {}),
            });
          }
          return readDiscovery(serverId);
        })
        .finally(() => refreshes.delete(serverId));
      refreshes.set(serverId, refresh);
      return refresh;
    },
    onToolListChanged(serverId, invalidate) {
      connections.get(serverId)?.onToolListChanged?.(invalidate);
    },
    installStdioToolAdmission(server, admission) {
      return connections.get(server)?.installStdioToolAdmission?.(admission) === true;
    },
    // Keep pending/failed handles visible, but never retain an acknowledged stale PID.
    get childPids() {
      return [...connections.values()]
        .map((connection) => connection.childPid)
        .filter((pid): pid is number => pid !== undefined);
    },
    close: async (onCloseError) => {
      await close(onCloseError);
      await startup.done;
    },
  };
}

/** Join all exact close operations; retain failed handles/faults for the manager's reporters. */
async function closeAll(
  connections: Map<string, McpConnection>,
  failures: Map<string, unknown>,
  scope?: McpWorkScope,
  lifecycle?: McpStartupLifecycle,
  observerFailed: (cause: unknown) => void = () => undefined,
): Promise<void> {
  const all = [...connections.entries()];
  await Promise.all(
    all.map(async ([serverId, connection]) => {
      const enter = <T>(factory: () => Promise<T>): Promise<T> =>
        scope === undefined ? factory() : scope.retainWork(factory);
      try {
        if (lifecycle?.budget?.remainingMs() === 0) {
          await enter(() => new Promise<never>(() => {}));
          return;
        }
      } catch (cause) {
        observerFailed(cause);
        await enter(() => new Promise<never>(() => {}));
        return;
      }
      try {
        await enter(() => connection.close());
        if (connections.get(serverId) === connection) connections.delete(serverId);
      } catch (cause) {
        // Preserve the opaque fault before any caller can catch/ignore its reporting result.
        // Native acknowledgement, where available, belongs to the connection's own raw scope.
        failures.set(serverId, cause);
        try {
          lifecycle?.onCloseError?.(serverId, cause);
        } catch (observerCause) {
          // The caller sees this independent infrastructure fault promptly, while the scope still
          // retains every actual sibling close. Never turn reporter failure into a clean startup refusal.
          observerFailed(observerCause);
        }
      }
    }),
  );
}
