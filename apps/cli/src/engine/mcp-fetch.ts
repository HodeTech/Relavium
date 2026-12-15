import {
  connectValidated,
  isRedirectStatus,
  nodeEgressDeps,
  SafeEgressError,
  type EgressDeps,
  type EgressMethod,
  type EgressWorkOptions,
  type HopResponse,
  type LocalEndpoint,
} from '@relavium/db';
import { INGRESS_BOUNDS, type HttpServerSpec } from '@relavium/mcp';
import type { McpBearerHopAuthorization } from '../mcp/network-custody.js';
import {
  assertMcpResponseClean,
  inspectMcpResponseFrame,
  McpProtectedResponseError,
  type McpResponseCredentialCheck,
} from '../mcp/protected-response.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { EgressWorkScope, egressWorkEntryFailure } from './egress-work.js';
import { nativeHttpDiagnosticsEnabled } from './native-http-diagnostics.js';

/**
 * The validated `fetch` the `http` / `sse` MCP transports connect through
 * ([ADR-0088](../../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §2.1–§3).
 *
 * **Why MCP needs its own rather than reusing `validated-fetch.ts`.** Both route every request through the one
 * shared `connectValidated` hop, and neither re-implements a URL parser. They differ on the two things this
 * boundary decides differently:
 *
 * 1. **A redirect is REFUSED, not followed.** `validated-fetch.ts` never sees one (the OpenAI SDK's endpoints
 *    do not redirect); here it is a decision. An MCP server is identified by the exact url its author wrote —
 *    and, for a local endpoint, by an exact `host:port`. A redirect changes which server the session is
 *    talking to, and no range-block expresses "and it is still the one the user chose". Refusal is also
 *    provable from the outside: no hop count, no re-validation ordering, no partial state. ADR-0053 §2 had
 *    assumed per-hop re-validation; §3 of ADR-0088 records why the stricter mechanism replaced it.
 * 2. **It carries the local-endpoint policy.** `allow_local_endpoint` is per-server, so the `host:port` scope
 *    travels with the fetch rather than being a property of the process.
 *
 * **§5's transport-level byte bound lives here**, because this is the only place in the MCP path that sees raw
 * bytes before anything parses them — which is exactly what makes it a bound on peak MEMORY rather than on
 * what is admitted. §6's whole invariant ("an unbounded transport must be local and opted into") rests on
 * `http`/`sse` having it.
 */

/** The `fetch` shape the MCP transports take — structurally the SDK's `FetchLike`, in our own terms. */
export interface McpFetchWorkOptions extends EgressWorkOptions {
  readonly signal?: AbortSignal;
  readonly dispatchId?: object;
  readonly assertDispatch?: (continuation?: boolean) => string | undefined | void;
}

export interface McpFetch {
  (url: string | URL, init?: RequestInit, options?: McpFetchWorkOptions): Promise<Response>;
  readonly guarded?: NonNullable<HttpServerSpec['fetch']['guarded']>;
}

/** Only a failed first POST proves this tool did not leave the client.
 * A later continuation can fail to connect after a successful send. */
const unsentCalls = new WeakSet<object>();
export function mcpToolNotSent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && unsentCalls.has(error);
}

/** Statuses that MUST carry a null body (a `Response` with a body and one of these throws). */
const NULL_BODY_STATUS: ReadonlySet<number> = new Set([204, 205, 304]);

type McpHttpTransport = 'http' | 'sse';

/** Reset the byte bound only on a response the SDK will consume as an SSE stream. */
function usesEventFraming(
  headers: Headers,
  status: number,
  method: EgressMethod,
  transport: McpHttpTransport | undefined,
): boolean {
  // Both SDKs buffer error bodies as text. Legacy POST never reads an event stream.
  if (status >= 300 || (method === 'POST' && (status === 202 || transport === 'sse'))) return false;
  if (method !== 'GET' && method !== 'POST') return false;

  const contentType = headers.get('content-type') ?? '';
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
  const sse = mediaType === 'text/event-stream';
  const json = mediaType === 'application/json';
  // The SDK's successful POST path picks its parser with case-sensitive substring checks.
  // Require agreement on both parsers before releasing bytes to it.
  if (
    sse !== contentType.includes('text/event-stream') ||
    json !== contentType.includes('application/json')
  )
    throw new SafeEgressError('network', 'MCP response used an ambiguous content type.');
  // Successful Streamable HTTP GET is sent directly to the SSE parser.
  if (method === 'GET' && transport !== undefined && !sse)
    throw new SafeEgressError(
      'network',
      'MCP event stream response did not use the SSE content type.',
    );
  return sse;
}

export interface GuidedReply {
  readonly onStatus: (status: number, continuation: boolean) => void;
  readonly onLimit: () => void;
}
interface GuidedAllowance extends GuidedReply {
  remaining: number;
}
const guidedLimit = 1024 * 1024;

/** Local checks for one previously reviewed server. No credential, request
 * payload or surface configuration is part of the native-entry guard. */
export interface McpNetworkAdmission {
  readonly server: string;
  readonly home: string;
  readonly endpoint: string;
  readonly purpose: 'listing' | 'session';
  /** Only the guided search profile provides a call observer. A continuation
   * cannot turn a failed read into a refusal of the original POST. */
  readonly captureGuidedReply?: () => GuidedReply | undefined;
  readonly assertCurrent: () => void;
}

export function enterMcpNetwork<T>(authority: McpNetworkAdmission, start: () => T): T {
  const listing = authority.purpose === 'listing';
  if (listing) authority.assertCurrent();
  return withMcpOperatorClaim(
    authority.home,
    (verify) => {
      authority.assertCurrent();
      verify();
      return start();
    },
    listing,
  );
}

export interface McpFetchConfig {
  readonly admission?: McpNetworkAdmission;
  /** SDK transport consuming the response. */
  readonly transport?: McpHttpTransport;
  /** The authored local endpoint this server may reach, when it opted in. Absent ⇒ remote rules apply. */
  readonly localEndpoint?: LocalEndpoint;
  /** Host-owned proof for an exact public HTTPS connection and credential revision. */
  readonly bearer?: McpBearerHopAuthorization;
  /** Injectable DNS + pinned connect (Node by default; faked in tests so the policy is deterministic). */
  readonly deps?: EgressDeps;
  /** Override the per-message byte bound (tests use a small one); defaults to §5's 4 MiB. */
  readonly maxMessageBytes?: number;
}

/**
 * Build the validated `fetch` for one MCP server.
 *
 * Deliberately does NOT impose a working deadline of its own: the connect and every request are already
 * bounded by {@link MCP_DEADLINES} one layer up, and a second timer here would make which error surfaces a
 * scheduler question — the shape §1.1 already had to correct once.
 */
export function createMcpFetch(config: McpFetchConfig = {}): McpFetch {
  const native = config.deps ?? nodeEgressDeps;
  const { bearer, localEndpoint, admission } = config;
  if (bearer !== undefined && localEndpoint !== undefined)
    throw new SafeEgressError('insecure_url', 'MCP Bearer authentication requires public HTTPS.');
  const maxMessageBytes = config.maxMessageBytes ?? INGRESS_BOUNDS.transportMessageBytes;
  // The SDK reuses the call's dispatch guard for resumptions. A single
  // allowance follows the initial guided POST and every continuation GET.
  const bodies = new WeakMap<object, GuidedAllowance>();
  const fetch: McpFetch = async (input, init, options) => {
    let work: EgressWorkScope | undefined;
    try {
      const caller = toAbortSignal(init?.signal);
      const signal =
        options?.signal === undefined ? caller : AbortSignal.any([caller, options.signal]);
      assertActive(signal);
      if (bearer !== undefined && native === nodeEgressDeps && nativeHttpDiagnosticsEnabled())
        throw new SafeEgressError(
          'network',
          'Disable native HTTP and stream diagnostics before using MCP Bearer authentication.',
        );
      work = new EgressWorkScope(options);
      const scope = work;
      const raw = scope.retainWork(async () => {
        const url = typeof input === 'string' ? input : input.href;
        const method = normalizeMethod(init?.method);
        const headers = headersToRecord(init?.headers);
        const body = await scope.retainWork(() => bodyToString(init?.body));
        assertActive(signal);
        if (admission) {
          admission.assertCurrent();
          assertActive(signal);
          const target = new URL(url);
          const endpoint = new URL(admission.endpoint);
          const continuation =
            config.transport === 'sse' && method === 'POST' && target.origin === endpoint.origin;
          if (
            (!continuation && target.href !== endpoint.href) ||
            target.hash ||
            (admission.purpose === 'listing' && options?.assertDispatch)
          )
            throw new SafeEgressError('network', 'MCP request outside the reviewed connection.');
        }
        let responseCheck: McpResponseCredentialCheck | undefined;
        const deps: EgressDeps = {
          resolveHost(hostname) {
            // The native resolver cannot be interrupted once started.
            assertActive(signal);
            return native.resolveHost(hostname);
          },
          openConnection(request, requestSignal, work) {
            const checkDispatch = () => {
              assertActive(requestSignal);
              const envelope = options?.assertDispatch?.(request.method === 'GET');
              assertActive(requestSignal);
              return typeof envelope === 'string' ? envelope : request.body;
            };
            const open = (hop: typeof request) =>
              native.openConnection(hop, requestSignal, work).catch((error: unknown) => {
                if (
                  options?.dispatchId &&
                  request.method === 'POST' &&
                  error instanceof SafeEgressError &&
                  error.failedBeforeConnect
                )
                  unsentCalls.add(error);
                throw error;
              });
            // Bearer custody already owns the operator claim through send.
            if (bearer)
              return bearer.start(
                request,
                requestSignal,
                (admitted, check) => {
                  admission?.assertCurrent();
                  const body = checkDispatch();
                  responseCheck = check;
                  return open({ ...admitted, body });
                },
                admission?.assertCurrent.bind(admission),
              );
            const start = () => {
              const body = checkDispatch();
              return open({ ...request, body });
            };
            return admission ? enterMcpNetwork(admission, start) : start();
          },
        };
        const guard = options?.dispatchId ?? options?.assertDispatch;
        let allowance: GuidedAllowance | undefined;
        if (guard && admission?.captureGuidedReply) {
          allowance = bodies.get(guard);
          if (!allowance) {
            const reply = admission.captureGuidedReply();
            if (!reply || method !== 'POST')
              throw new SafeEgressError('network', 'No active search request.');
            allowance = { ...reply, remaining: guidedLimit };
            bodies.set(guard, allowance);
          }
          if (allowance.remaining <= 0) {
            allowance.onLimit();
            throw new McpMessageTooLargeError(guidedLimit);
          }
        }
        const hop = await scope.retainWork(() =>
          connectValidated(
            url,
            {
              method,
              ...(config.localEndpoint === undefined
                ? {}
                : { localEndpoint: config.localEndpoint }),
              ...(headers === undefined ? {} : { headers }),
              ...(body === undefined ? {} : { body }),
            },
            deps,
            signal,
            scope,
          ),
        );
        if (signal.aborted) {
          hop.dispose();
          assertActive(signal);
        }
        if (isRedirectStatus(hop.status)) {
          hop.dispose();
          throw new SafeEgressError(
            'insecure_url',
            'an MCP endpoint may not redirect — declare the final url',
          );
        }
        if (bearer !== undefined && responseCheck === undefined) {
          hop.dispose();
          throw new SafeEgressError(
            'network',
            'MCP response credential protection was unavailable.',
          );
        }
        try {
          allowance?.onStatus(hop.status, method === 'GET');
          assertActive(signal);
        } catch (error) {
          hop.dispose();
          throw error;
        }
        return toResponse(
          hop,
          maxMessageBytes,
          scope,
          signal,
          method,
          config.transport,
          responseCheck,
          allowance,
        );
      });
      return await raceCancellation(raw, signal);
    } catch (error) {
      const entry = egressWorkEntryFailure(error);
      if (entry !== undefined) throw entry.error;
      throw error instanceof SafeEgressError
        ? error
        : new SafeEgressError('network', 'MCP egress request failed');
    } finally {
      work?.seal();
    }
  };
  return Object.assign(fetch, { guarded: fetch });
}

/** The four methods the shared hop supports; anything else is refused loudly rather than downgraded. */
const EGRESS_METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const satisfies readonly EgressMethod[];

function normalizeMethod(raw: string | undefined): EgressMethod {
  const method = (raw ?? 'GET').toUpperCase();
  if (!(EGRESS_METHODS as readonly string[]).includes(method)) {
    throw new SafeEgressError('network', `unsupported egress method '${method}'`);
  }
  // The `includes` above narrows nothing for the compiler, so re-derive by lookup rather than by assertion —
  // the project forbids an unsafe `as`, and a `find` keeps the value the union's own member.
  const known = EGRESS_METHODS.find((candidate) => candidate === method);
  if (known === undefined) {
    throw new SafeEgressError('network', `unsupported egress method '${method}'`);
  }
  return known;
}

/**
 * A real `AbortSignal` for the hop.
 *
 * `connectValidated` takes one, and the SDK hands us whatever it put on the `RequestInit` — which is the
 * bridged, per-request signal `packages/mcp` built, so it is already real. An absent one becomes a never-
 * aborting controller rather than being faked away: the deadlines one layer up are what bound this call.
 */
function toAbortSignal(signal: AbortSignal | null | undefined): AbortSignal {
  return signal ?? new AbortController().signal;
}

/** Flatten a `RequestInit['headers']` to a plain record; `connectValidated` re-sanitizes it. */
function headersToRecord(
  headers: RequestInit['headers'],
): Readonly<Record<string, string>> | undefined {
  if (headers === undefined) return undefined;
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    if (key === 'authorization' || key === 'proxy-authorization')
      throw new SafeEgressError('insecure_url', 'MCP authentication must use host-owned custody.');
    // Never negotiate compression: this fetch does not auto-decompress, so a gzip'd body would reach the SDK
    // as bytes it cannot parse. Same reason the provider-side validated fetch drops it.
    if (key === 'accept-encoding') return;
    out[key] = value;
  });
  return out;
}

/** Read a request body to a string — the MCP wire is JSON, so this is the whole shape in practice. */
async function bodyToString(body: RequestInit['body']): Promise<string | undefined> {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  return await new Response(body).text();
}

/** Map a validated hop to a `Response` with a backpressure-aware, byte-bounded streaming body. */
function toResponse(
  hop: HopResponse,
  maxMessageBytes: number,
  work: EgressWorkScope,
  signal: AbortSignal,
  method: EgressMethod,
  transport: McpHttpTransport | undefined,
  check?: McpResponseCredentialCheck,
  allowance?: GuidedAllowance,
): Response {
  if (hop.status < 200 || hop.status > 599) {
    hop.dispose();
    throw new SafeEgressError('network', 'egress returned an out-of-range HTTP status');
  }
  let prepared: ReturnType<typeof hopBodyToStream> | undefined;
  try {
    const headers = new Headers(hop.headers ?? {});
    if (check !== undefined) {
      assertMcpResponseClean(check, [hop.status, hop.location, hop.headers]);
      const encoding = headers.get('content-encoding');
      if (encoding !== null && encoding.toLowerCase() !== 'identity')
        throw new SafeEgressError(
          'network',
          'MCP authenticated response must use identity encoding.',
        );
    }
    if (NULL_BODY_STATUS.has(hop.status) || headers.get('content-length') === '0') {
      hop.dispose();
      return new Response(null, { status: hop.status, headers });
    }
    const eventStream = usesEventFraming(headers, hop.status, method, transport);
    // Protected event framing emits canonical delimiters and fields.
    if (check !== undefined && eventStream) headers.delete('content-length');
    const requireJson =
      hop.status < 300 &&
      hop.status !== 202 &&
      method === 'POST' &&
      transport !== 'sse' &&
      headers.get('content-type')?.includes('application/json') === true;
    prepared = hopBodyToStream(
      hop,
      maxMessageBytes,
      eventStream,
      work,
      signal,
      check,
      requireJson,
      allowance,
    );
    return new Response(prepared.stream, { status: hop.status, headers });
  } catch (error) {
    prepared?.close();
    hop.dispose();
    throw error instanceof SafeEgressError
      ? error
      : new SafeEgressError('network', 'egress response could not be mapped');
  }
}

/**
 * Wrap the hop's live `AsyncIterable` body in a pull-based, **per-message byte-bounded** `ReadableStream`.
 *
 * Pull-based rather than an eager drain because the Streamable HTTP transport's GET stream is long-lived: an
 * MCP session's server-to-client messages arrive over one response that stays open for the whole session, so
 * buffering it would be both a memory-bound violation and a session that never starts.
 *
 * **Which is exactly why the bound is per MESSAGE and not per body** (ADR-0088 §5.4). A whole-body cap would
 * kill a healthy session at whatever moment it had streamed enough — the bound would fire on success. The
 * counter therefore resets at each SSE event boundary, which yields the property that is actually wanted —
 * bounded peak memory — and not the one that cannot be had for a stream with no defined length: a bounded
 * total. A plain JSON response has no delimiter, so the whole body is one "message", which is the correct
 * reading for the POST path.
 *
 * **A boundary is a BLANK LINE, not a newline**, and a review caught the difference mattering: an earlier
 * version reset on any `\n`, and a mutation making that explicit stayed green because every fixture used
 * either no embedded newline or a doubled one. But an SSE event is legitimately multi-line — several `data:`
 * lines before the terminating blank line — so resetting per line would have let a hostile server stream an
 * arbitrarily large single logical message past this bound, one line at a time. That is precisely the bound's
 * reason to exist.
 *
 * All three SSE line terminators are honoured — `\n`, `\r\n`, and a lone `\r` — because the spec permits
 * each, and a counter that only knew `\n` would never reset against a CRLF server: the bound would then fire
 * on a perfectly healthy stream. The CR/LF state carries ACROSS chunks, so a server writing one byte at a
 * time still resets.
 */
function hopBodyToStream(
  hop: HopResponse,
  maxMessageBytes: number,
  eventStream: boolean,
  parent: EgressWorkScope,
  signal: AbortSignal,
  check: McpResponseCredentialCheck | undefined,
  requireJson: boolean,
  allowance?: GuidedAllowance,
): { readonly stream: ReadableStream<Uint8Array>; readonly close: () => void } {
  const body = parent.fork();
  let iterator: AsyncIterator<Uint8Array>;
  try {
    const ingress =
      check === undefined
        ? hop.body
        : protectedFrames(hop.body, maxMessageBytes, eventStream, check, requireJson);
    iterator = ingress[Symbol.asyncIterator]();
  } catch (error) {
    body.seal();
    hop.dispose();
    throw error;
  }
  let closed = false;
  let disposed = false;
  let returned = false;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const meter = check === undefined ? new McpFrameMeter(maxMessageBytes, eventStream) : undefined;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    hop.dispose();
  };
  const returnIterator = (): void => {
    if (returned) return;
    returned = true;
    try {
      const close = iterator.return?.bind(iterator);
      if (close !== undefined) {
        const raw = body.retainWork(() => close(undefined));
        void raw.catch(() => {
          // Cleanup is best effort; its actual settlement remains independently owed.
        });
      }
    } catch {
      // A synchronous cleanup fault settles only the operation actually entered.
    }
  };
  const finish = (): void => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', onAbort);
    try {
      dispose();
    } finally {
      returnIterator();
      body.seal();
    }
  };
  const onAbort = (): void => {
    try {
      finish();
    } catch {
      // Report only a fixed body diagnosis, without replacing the native-close obligation.
    }
    controller?.error(new SafeEgressError('network', 'MCP egress request cancelled'));
  };
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      },
      async pull(value) {
        if (closed) return;
        let finishing = false;
        try {
          const next = await body.retainWork(() => iterator.next());
          if (closed) return;
          if (next.done === true) {
            finishing = true;
            finish();
            value.close();
          } else {
            if (allowance) {
              allowance.remaining -= next.value.byteLength;
              if (allowance.remaining < 0) {
                allowance.onLimit();
                throw new McpMessageTooLargeError(guidedLimit);
              }
            }
            if (meter !== undefined) {
              for (let offset = 0; offset < next.value.length; )
                offset = meter.advance(next.value, offset).end;
            }
            value.enqueue(next.value);
          }
        } catch (error) {
          // A different path already ended the stream only when this pull did not
          // start cleanup. A throwing disposer must still settle this reader.
          if (closed && !finishing) return;
          try {
            finish();
          } catch {
            value.error(new SafeEgressError('network', 'egress response body read failed'));
            return;
          }
          value.error(
            error instanceof McpProtectedResponseError || error instanceof McpMessageTooLargeError
              ? error
              : new SafeEgressError('network', 'egress response body read failed'),
          );
        }
      },
      cancel() {
        try {
          finish();
        } catch {
          throw new SafeEgressError('network', 'egress response cleanup failed');
        }
      },
    });
    return { stream, close: finish };
  } catch (error) {
    finish();
    throw error;
  }
}

class McpMessageTooLargeError extends SafeEgressError {
  constructor(maxMessageBytes: number) {
    super('too_large', `an MCP message exceeded the maximum of ${maxMessageBytes} bytes`);
  }
}

const CR = 0x0d;
const LF = 0x0a;
const UTF8_BOM = [0xef, 0xbb, 0xbf];

/** Both streaming and protected ingress use the same byte and SSE boundary accounting. */
class McpFrameMeter {
  #messageBytes = 0;
  #lineStart = true;
  #bomOffset = 0;
  #pendingCr = false;
  readonly #max: number;
  readonly #eventStream: boolean;

  constructor(max: number, eventStream: boolean) {
    this.#max = max;
    this.#eventStream = eventStream;
  }

  advance(chunk: Uint8Array, start: number): { end: number; boundary: boolean } {
    if (!this.#eventStream) {
      this.#messageBytes += chunk.length - start;
      if (this.#messageBytes > this.#max) throw new McpMessageTooLargeError(this.#max);
      return { end: chunk.length, boundary: false };
    }
    for (let offset = start; offset < chunk.length; offset++) {
      const byte = chunk[offset];
      const isCr = byte === CR;
      const isLf = byte === LF;
      this.#messageBytes += 1;
      if (this.#messageBytes > this.#max) throw new McpMessageTooLargeError(this.#max);
      // The response decoder consumes exactly one initial BOM, even across chunks.
      if (this.#bomOffset < UTF8_BOM.length) {
        if (byte === UTF8_BOM[this.#bomOffset]) {
          this.#bomOffset++;
          continue;
        }
        if (this.#bomOffset > 0) this.#lineStart = false;
        this.#bomOffset = UTF8_BOM.length;
      }
      if (isLf && this.#pendingCr) {
        this.#pendingCr = false;
        continue;
      }
      if (isCr || isLf) {
        this.#pendingCr = isCr;
        if (this.#lineStart) {
          this.#messageBytes = 0;
          return { end: offset + 1, boundary: true };
        }
        this.#lineStart = true;
      } else {
        this.#pendingCr = false;
        this.#lineStart = false;
      }
    }
    return { end: chunk.length, boundary: false };
  }
}

/** Hold one bounded JSON body or SSE event until both wire and decoded views have been inspected. */
async function* protectedFrames(
  body: AsyncIterable<Uint8Array>,
  maxMessageBytes: number,
  eventStream: boolean,
  check: McpResponseCredentialCheck,
  requireJson: boolean,
): AsyncGenerator<Uint8Array> {
  const meter = new McpFrameMeter(maxMessageBytes, eventStream);
  let frame = new Uint8Array(0);
  let used = 0;
  let firstFrame = true;
  let completedCrDelimiter = false;
  const admitFrame = (): Uint8Array => {
    const bytes = inspectMcpResponseFrame(
      check,
      frame.subarray(0, used),
      eventStream,
      firstFrame,
      requireJson,
    );
    firstFrame = false;
    frame = new Uint8Array(0);
    used = 0;
    return bytes;
  };
  for await (const chunk of body) {
    for (let offset = 0; offset < chunk.length; ) {
      if (completedCrDelimiter) {
        completedCrDelimiter = false;
        if (chunk[offset] === LF) {
          // The equivalent delimiter already reached the SDK. Still charge the wire byte.
          meter.advance(chunk.subarray(offset, offset + 1), 0);
          offset += 1;
          continue;
        }
      }
      const { end, boundary } = meter.advance(chunk, offset);
      const bytes = chunk.subarray(offset, end);
      const required = used + bytes.length;
      if (required > frame.length) {
        const grown = new Uint8Array(
          Math.min(maxMessageBytes, Math.max(1024, frame.length * 2, required)),
        );
        grown.set(frame.subarray(0, used));
        frame = grown;
      }
      frame.set(bytes, used);
      used = required;
      offset = end;
      if (boundary) {
        yield admitFrame();
        completedCrDelimiter = chunk[end - 1] === CR;
      }
    }
  }
  if (used > 0 && !eventStream) yield admitFrame();
}

function assertActive(signal: AbortSignal): void {
  if (signal.aborted) throw new SafeEgressError('network', 'MCP egress request cancelled');
}

async function raceCancellation<T>(raw: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void = () => {};
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new SafeEgressError('network', 'MCP egress request cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    return await Promise.race([raw, cancelled]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
