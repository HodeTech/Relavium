import { hasMcpUrlCredentialFields, parseMcpUrl } from './registration-field-safety.js';
import type { LocalEndpoint } from '@relavium/db';
import {
  extractEgressAuthority,
  isMetadataOrLinkLocal,
  isPrivateOrLocalHost,
  permitsMcpNetworkBearer,
  urlHasCredentials,
} from '@relavium/shared';

import { CliError } from '../process/cli-error.js';

export class RemoteMcpWebSocketError extends CliError {
  constructor() {
    super(
      'invalid_invocation',
      "A remote 'websocket' MCP server is not supported. WebSocket is local only. Use Streamable HTTP over HTTPS (transport: 'http').",
    );
  }
}

type EndpointRefusal = 'malformed' | 'credentials' | 'metadata' | 'private' | 'insecure';

/** Registration can give a fixed remedy without rendering the authored destination. */
export class McpNetworkEndpointError extends CliError {
  readonly reason: EndpointRefusal;

  constructor(reason: EndpointRefusal, message: string) {
    super('invalid_invocation', message);
    this.reason = reason;
  }
}

type NetworkTransport = 'http' | 'sse' | 'websocket';

/**
 * **Admission** for a network MCP `url` — what may be declared at all
 * ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §2.2–§4,
 * [ADR-0053](../../../docs/decisions/0053-mcp-network-transport-egress-security.md)). Reuses the ONE shared
 * `isPrivateOrLocalHost` range-block primitive (never re-implemented), and returns the authored `host:port`
 * when the server opted into a local endpoint — the scope the dialer then enforces on every resolved address.
 *
 * It is no longer the whole story, and that is the point of §2.1: this checks the AUTHORED host, so a name
 * that DNS-resolves to a private IP is caught by the **dialer**, not here. What stays here is what can only be
 * decided from the declaration:
 *
 * - **no embedded credentials**, which the opt-in never relaxes;
 * - **the scheme family**, rejected before any relaxation so an opted-in local endpoint can never wave through
 *   a `file:`/`javascript:` scheme;
 * - **a remote endpoint is `https`/`wss`**, always — the rule two independent relaxation flags would have
 *   inverted (ADR-0088 §4);
 * - **a remote `websocket` is refused outright** (§2.3). `WebSocketClientTransport` takes a `URL` and nothing
 *   else and parses each frame before Relavium sees a byte, so on that transport there is neither a pin nor a
 *   byte bound to give a server the user never consented to run. A local opted-in one is permitted: an
 *   unbounded transport must be local and explicitly admitted, which is the same line `stdio` sits on.
 */
export function assertSafeNetworkEndpoint(
  serverId: string,
  url: string,
  transport: NetworkTransport,
  allowLocal: boolean,
): LocalEndpoint | undefined {
  const parsed = extractEgressAuthority(url);
  // Only the shared authority parser sets the dialer's scope. The URL
  // object supplies query and fragment fields for the credential check.
  const fields = parseMcpUrl(url);
  if (parsed === null || fields === undefined) {
    throw new McpNetworkEndpointError(
      'malformed',
      `MCP server '${serverId}': malformed url or unsupported scheme (http/https/ws/wss only).`,
    );
  }
  if (parsed.hasCredentials || urlHasCredentials(url) || hasMcpUrlCredentialFields(fields)) {
    throw new McpNetworkEndpointError(
      'credentials',
      `MCP server '${serverId}': the url must not embed credentials. Use a reviewed credential reference.`,
    );
  }
  if (isMetadataOrLinkLocal(parsed.host)) {
    // Refused before the opt-in is even consulted. `169.254.169.254` is inside the private ranges, so it
    // would otherwise satisfy every condition for an "authored local endpoint" — and ADR-0053's own Context
    // names a registry pointing a server there as the motivating threat.
    throw new McpNetworkEndpointError(
      'metadata',
      `MCP server '${serverId}': '${parsed.host}' is a link-local or cloud-metadata address, which no ` +
        `'allow_local_endpoint' opt-in may name.`,
    );
  }
  const isLocalHost = isPrivateOrLocalHost(parsed.host);
  if (isLocalHost && !allowLocal) {
    throw new McpNetworkEndpointError(
      'private',
      `MCP server '${serverId}': '${parsed.host}' is a private/loopback/link-local address. ` +
        `Set 'allow_local_endpoint: true' on the server to permit a local MCP endpoint.`,
    );
  }
  if (transport === 'websocket' && !isLocalHost) throw new RemoteMcpWebSocketError();
  if (!isLocalHost && parsed.scheme !== 'https' && parsed.scheme !== 'wss') {
    throw new McpNetworkEndpointError(
      'insecure',
      `MCP server '${serverId}': a remote MCP url must use https/wss (got '${parsed.scheme}').`,
    );
  }
  // A local endpoint's scope: exactly this `host:port`, which is what lets the dialer refuse a sibling port
  // on the same permitted host (`:6379`, `:5432`, `:22`, a container socket) — SEC-EGRESS-3's requirement.
  return isLocalHost ? { host: parsed.host, port: parsed.port } : undefined;
}

/** The exact HTTPS endpoint whose full destination can be reviewed for Bearer custody. */
export function reviewableMcpBearerEndpoint(
  transport: string,
  url: string | undefined,
  local: boolean | undefined,
): string | undefined {
  if (url === undefined || !permitsMcpNetworkBearer(transport, url, local)) return undefined;
  const endpoint = parseMcpUrl(url)?.href;
  if (endpoint === undefined) return undefined;
  return /[?#]/u.test(endpoint) ? undefined : endpoint;
}

export class McpBearerEndpointError extends CliError {
  constructor() {
    super(
      'invalid_invocation',
      'Use public HTTPS without a query or fragment, or remove the Bearer reference.',
    );
  }
}
