import { McpLifetimeError, McpWorkScope } from './work-scope.js';
import type { ToolHostCallOptions } from '@relavium/core';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

import type { AbortSignalLike } from '@relavium/shared';

import type { McpConnection } from './connection.js';
import type { McpFetch } from './sdk-http.js';
import { MCP_DEADLINES } from './deadlines.js';
import { McpConnectError } from './errors.js';
import { connectSdkTransport } from './sdk-stdio.js';
import { SdkTransportOwner } from './sdk-work.js';

/**
 * The **legacy HTTP+SSE** (`sse`) transport adapter — one of the SDK-fenced files
 * ([ADR-0052](../../../docs/decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §5). `sse` is a
 * **deprecated alias** of `http`: the MCP spec replaced HTTP+SSE with Streamable HTTP, but a server declaring
 * `sse` speaks the legacy wire protocol, so it connects via the SDK's `SSEClientTransport` (over global `fetch`).
 * New servers should declare `http`. **SSRF is the host's gate** (the `http(s)`/`allow_local_endpoint`
 * validation runs before this — `sse` uses an `http(s)` url like `http`).
 */

/** The explicit spec for a legacy HTTP+SSE MCP server — a host-validated absolute `http(s)` url. */
export interface SseServerSpec {
  readonly url: string;
  /** The authored `connect_timeout_ms` (ADR-0088 §1.4). Absent ⇒ {@link MCP_DEADLINES.networkConnectMs}. */
  readonly connectTimeoutMs?: number;
  /** The host's validated `fetch` — REQUIRED; see `HttpServerSpec.fetch` for why it may not be optional. */
  readonly fetch: McpFetch;
}

/** EventSource silently drops errors on close. Before the endpoint event
 * the SDK still owes start(), which only settles on an endpoint or an error.
 * Stop the validated GET first. Keep its error listener in place until the
 * real SDK promise settles. Its native work remains in the owner's scope. */
class LegacyTransport extends SSEClientTransport {
  readonly stream = new AbortController();
  #starting: Promise<void> | undefined;

  override async start(): Promise<void> {
    this.#starting = super.start();
    try {
      await this.#starting;
    } finally {
      this.#starting = undefined;
    }
  }

  override async close(): Promise<void> {
    const starting = this.#starting;
    // A refused status or media type closes EventSource without stopping
    // the GET. Its body still belongs to this transport in that case.
    this.stream.abort();
    if (starting) {
      try {
        await starting;
      } catch {
        // The start caller owns this refusal. Still close the EventSource.
      }
    }
    await super.close();
  }
}

/** A validated GET can also abort after headers. Forward each read with
 * backpressure, translating body failures to a content-free stream error
 * that EventSource reports to the SDK even when the reader saw AbortError. */
function endpointStream(response: Response): Response {
  if (
    response.status !== 200 ||
    !response.headers.get('content-type')?.startsWith('text/event-stream') ||
    !response.body
  )
    return response;
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) controller.close();
          else if (chunk.value instanceof Uint8Array) controller.enqueue(chunk.value);
          else controller.error(new McpLifetimeError('unreadable'));
        } catch {
          controller.error(new McpLifetimeError('unreadable'));
        }
      },
      cancel: () => reader.cancel(),
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { headers: response.headers });
}

/** Connect a legacy HTTP+SSE MCP server and run the initialize handshake; returns the live connection. */
export async function openSseConnection(
  serverId: string,
  spec: SseServerSpec,
  signal?: AbortSignalLike,
  options?: ToolHostCallOptions,
): Promise<McpConnection> {
  let endpoint: URL;
  try {
    endpoint = new URL(spec.url);
  } catch (err) {
    throw new McpConnectError(serverId, { cause: err });
  }
  const timeoutMs = spec.connectTimeoutMs ?? MCP_DEADLINES.networkConnectMs;
  const work = new McpWorkScope(options);
  try {
    const transport: LegacyTransport = new LegacyTransport(endpoint, {
      fetch: async (url, init) => {
        const fetch = spec.fetch.bind(spec);
        if (init?.method?.toUpperCase() === 'POST') return owner.legacyFetch(fetch, url, init);
        const stop = transport.stream.signal;
        const signal = init?.signal ? AbortSignal.any([init.signal, stop]) : stop;
        try {
          return endpointStream(await owner.legacyFetch(fetch, url, { ...init, signal }));
        } catch (error) {
          // EventSource ignores AbortError even while start is waiting.
          if (stop.aborted || owner.handshakeSignal?.aborted) throw new McpLifetimeError('closed');
          throw error;
        }
      },
    });
    const owner: SdkTransportOwner = new SdkTransportOwner(
      transport,
      work,
      undefined,
      undefined,
      spec.fetch.guarded?.bind(spec.fetch),
    );
    return connectSdkTransport(
      serverId,
      transport,
      {
        timeoutMs,
        ...(signal === undefined ? {} : { signal }),
      },
      owner,
    );
  } catch (error) {
    work.seal();
    throw error;
  }
}
