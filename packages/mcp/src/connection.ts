import type { JsonSchema, ToolHostCallOptions } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

/**
 * The narrow, **SDK-type-free** seam between the inbound MCP layer and a live server connection
 * ([ADR-0052](../../../docs/decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §1). The
 * `@modelcontextprotocol/sdk` is fenced behind this interface (see `sdk-stdio.ts`), so the tool-shaping and
 * host wiring depend only on Relavium/Zod shapes and are testable against a fake connection — exactly as the
 * `@relavium/llm` seam fences the provider SDKs.
 */

/** A tool discovered from a server's `tools/list`, projected to Relavium shapes (no SDK type crosses here). */
export interface DiscoveredTool {
  readonly name: string;
  readonly description?: string;
  /** The server-reported JSON Schema for the tool's arguments — compiled to an executable validator (ADR-0052 §4). */
  readonly inputSchema: JsonSchema;
}

export interface McpToolListing {
  readonly tools: readonly DiscoveredTool[];
  readonly complete: boolean;
}

export interface McpDiscoveryIdentity {
  readonly protocolVersion: string;
  readonly peerVersion: string;
  readonly toolListRevision: number;
}

/** The request owner carries this proof outside the SDK message. Never
 * recover a local approval from a tool name or request arguments. */
export interface McpNetworkCallOptions extends ToolHostCallOptions {
  readonly checkRequest?: (
    name: string,
    args: unknown,
    continuation: boolean,
    assertTimely?: () => void,
  ) => void;
}
export type McpNetworkToolAdmission = (
  name: string,
  args?: unknown,
  check?: McpNetworkCallOptions['checkRequest'],
  continuation?: boolean,
) => void;

/** A host can narrow stdio tool sends at native transport entry. */
export type McpStdioToolAdmission = (name: string, send: () => Promise<void>) => Promise<void>;

/** A text content part of a `tools/call` result. */
export interface McpTextContent {
  readonly type: 'text';
  readonly text: string;
}
/** A non-text content part (image/audio/resource/…) — its kind is carried; bytes are not (a later concern). */
export interface McpNonTextContent {
  readonly type: 'non_text';
  readonly kind: string;
}
export type McpContentPart = McpTextContent | McpNonTextContent;

/** The Relavium-shaped result of a `tools/call`. `isError` is the server's tool-level error flag (recoverable). */
export interface McpToolResult {
  readonly content: readonly McpContentPart[];
  readonly isError: boolean;
}

/**
 * A live connection to ONE MCP server — the seam the SDK adapter implements and a fake satisfies in tests.
 *
 * **Both round-trips take an optional `signal`** ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.2).
 * It was measured absent: `McpCapability.call(input, signal)` received the engine's signal and had nowhere to
 * put it, so an aborted `tools/call` was still pending 500 ms later and the only cancellation available was
 * tearing the whole connection down — which invalidates every other call to that server for the rest of the
 * session. The parameter is `AbortSignalLike` rather than a DOM `AbortSignal` because the engine's signal is
 * platform-free; each adapter bridges it at the SDK fence.
 */
export interface McpConnection {
  /** List the server's tools (the `tools/list` round-trip), bounded and cancellable. */
  listTools(signal?: AbortSignalLike): Promise<readonly DiscoveredTool[]>;
  /** Whether initialization advertised the protocol’s tools capability. */
  hasToolsCapability?(): boolean;
  /** SDK pagination evidence, even if the admitted count lands exactly on the limit. */
  discoverTools?(signal?: AbortSignalLike): Promise<McpToolListing>;
  /** Live initialization and change-notification state. Absent on synthetic connections. */
  discoveryIdentity?(): McpDiscoveryIdentity | undefined;
  onToolListChanged?(invalidate: () => void): void;
  installStdioToolAdmission?(admission: McpStdioToolAdmission): boolean;
  /** Recheck this exact discovered tool at network send entry. */
  installNetworkToolAdmission?(assertCurrent: McpNetworkToolAdmission): boolean;
  /** Invoke one tool by its ORIGINAL (server) name with already-validated arguments. */
  callTool(
    name: string,
    args: unknown,
    signal?: AbortSignalLike,
    options?: McpNetworkCallOptions,
  ): Promise<McpToolResult>;
  /** Tear the connection down (terminate the stdio child / close the socket). Idempotent. */
  close(): Promise<void>;
  /**
   * The spawned child's pid — `stdio` only; a network connection owns no process and leaves it absent.
   *
   * Surfaced so a host can install a **synchronous** last-resort reap on `process.on('exit')`. {@link close}
   * is async, and an exit path that cannot await it — a second Ctrl-C forcing `process.exit`, an
   * `uncaughtException` net, a `process.exit` anywhere — would otherwise re-orphan the children
   * [ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.3 is about. A pid is a number,
   * not an SDK type, so it crosses the seam cleanly. SDK-backed connections keep it latched while
   * native close is owed and remove it on positive acknowledgement; hosts must read the current value
   * at forced exit rather than cache an already-acknowledged PID.
   */
  readonly childPid?: number | undefined;
}
