import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

import { describe, expect, it, vi } from 'vitest';

import {
  connectValidated,
  nodeEgressDeps,
  readBounded,
  streamBounded,
  SafeEgressError,
  withEgressTimeout,
  type EgressDeps,
  type HopRequest,
} from './safe-egress.js';

// Mock `node:https` so the CONCRETE `nodeEgressDeps.openConnection` (the un-injectable pin/SNI/headers/body
// wiring) is asserted without a real socket. The fake-deps tests below never reach the real openConnection.
vi.mock('node:https', () => ({ request: vi.fn() }));
// `node:http` is mocked for the SAME reason, and it is newly load-bearing: ADR-0088 §4's plaintext
// relaxation exists so `http://localhost:4000/mcp` works, and the scheme dispatch below is the ONLY place
// that connection is actually made. Shipped inverted, every local-endpoint MCP server would attempt TLS
// against a plaintext port — and a review measured that inverting it broke no test at all.
vi.mock('node:http', () => ({ request: vi.fn() }));

/**
 * safe-egress.ts is THE single connect-by-validated-IP SSRF primitive shared by media + CLI tool egress
 * (ADR-0029(d)/0043/0057). These tests pin its OWN contract directly (the media wrapper covers the media
 * policy on top): URL validation, range-blocking every resolved IP, connect-pinning, the size bound, the
 * timeout/abort normalization, and the concrete Node POST/body/headers-on-the-wire path.
 */

const sig = (): AbortSignal => new AbortController().signal;

/** A deterministic fake `EgressDeps`: a host→IPs map + a single 200 response, capturing the pinned HopRequest. */
function fakeDeps(opts: {
  resolve?: Record<string, readonly string[]>;
  onOpen?: (request: HopRequest) => void;
}): EgressDeps {
  return {
    resolveHost: (host) => Promise.resolve(opts.resolve?.[host] ?? [host]),
    openConnection: (request) => {
      opts.onOpen?.(request);
      return Promise.resolve({
        status: 200,
        location: undefined,
        body: (async function* empty(): AsyncGenerator<Uint8Array> {
          await Promise.resolve();
          for (const chunk of [] as readonly Uint8Array[]) yield chunk; // an empty body stream
        })(),
        dispose: () => undefined,
      });
    },
  };
}

async function* bytes(...chunks: readonly number[][]): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) {
    await Promise.resolve();
    yield new Uint8Array(chunk);
  }
}

describe('connectValidated — the one validated hop (URL policy + range-block + pin)', () => {
  it('pins the FIRST validated IP and forwards method/headers/body to the hop', async () => {
    let captured: HopRequest | undefined;
    const deps = fakeDeps({
      resolve: { 'api.example.com': ['203.0.113.5', '203.0.113.6'] },
      onOpen: (request) => (captured = request),
    });
    await connectValidated(
      'https://api.example.com/p?q=1',
      {
        method: 'POST',
        headers: { authorization: 'Bearer X' },
        body: '{"a":1}',
      },
      deps,
      sig(),
    );
    expect(captured?.pinnedIp).toBe('203.0.113.5'); // the first range-checked IP — no re-resolve TOCTOU
    expect(captured?.hostname).toBe('api.example.com');
    expect(captured?.method).toBe('POST');
    expect(captured?.headers?.['authorization']).toBe('Bearer X');
    expect(captured?.body).toBe('{"a":1}');
  });

  it('carries the VALIDATED port onto the hop — the same number the local-endpoint match used', async () => {
    // **One reading of the url, not two.** The dialer used to re-parse `request.url` and re-apply the scheme
    // default itself, so the port the opt-in was scoped to (`LocalEndpoint`'s `host:port`) and the port
    // actually dialled came from two independent parses of one string. They agreed; a divergence would connect
    // somewhere admission never approved. The port now travels with the request that was validated.
    const cases: readonly (readonly [string, number])[] = [
      ['https://api.example.com:8443/a', 8443], // explicit, non-default
      ['https://api.example.com/a', 443], // scheme default, made explicit at admission
    ];
    for (const [url, port] of cases) {
      let captured: HopRequest | undefined;
      const deps = fakeDeps({
        resolve: { 'api.example.com': ['203.0.113.5'] },
        onOpen: (request) => (captured = request),
      });
      await connectValidated(url, { method: 'GET' }, deps, sig());
      expect(captured?.port).toBe(port);
    }
  });

  it('STRIPS a caller-supplied Host / :authority header (virtual-host-confusion SSRF defense)', async () => {
    let captured: HopRequest | undefined;
    const deps = fakeDeps({
      resolve: { 'api.example.com': ['203.0.113.5'] },
      onOpen: (request) => (captured = request),
    });
    await connectValidated(
      'https://api.example.com/x',
      {
        method: 'GET',
        // A model could set these to reroute an allowlisted, correctly-pinned request to a DIFFERENT vhost at
        // the same shared IP — the mechanism must drop them so the wire Host derives from the validated host.
        headers: {
          Host: 'internal-admin.example',
          host: 'evil.example',
          ':authority': 'evil2.example',
          'x-keep': 'ok',
          authorization: 'Bearer X',
        },
      },
      deps,
      sig(),
    );
    expect(captured?.headers?.['Host']).toBeUndefined();
    expect(captured?.headers?.['host']).toBeUndefined();
    expect(captured?.headers?.[':authority']).toBeUndefined();
    expect(captured?.headers?.['x-keep']).toBe('ok'); // unrelated headers pass through
    expect(captured?.headers?.['authorization']).toBe('Bearer X'); // the legit credential is untouched
  });

  it('STRIPS caller-supplied framing / hop-by-hop headers (HTTP request-smuggling defense)', async () => {
    let captured: HopRequest | undefined;
    const deps = fakeDeps({
      resolve: { 'api.example.com': ['203.0.113.5'] },
      onOpen: (request) => (captured = request),
    });
    await connectValidated(
      'https://api.example.com/x',
      {
        method: 'POST',
        // A model-set Content-Length that MISMATCHES the body length is a request-smuggling primitive (the
        // surplus body bytes are parsed as a second, forged request on a keep-alive socket) — the mechanism must
        // drop it (+ the other framing/hop-by-hop headers) so Node computes the framing from the real body.
        headers: {
          'Content-Length': '3',
          'Transfer-Encoding': 'chunked',
          Connection: 'keep-alive',
          'Keep-Alive': 'timeout=5',
          'Proxy-Connection': 'keep-alive',
          'Proxy-Authorization': 'Basic xxx',
          'Proxy-Authenticate': 'Basic',
          TE: 'trailers',
          Trailer: 'X-Checksum',
          Upgrade: 'websocket',
          Expect: '100-continue',
          'x-keep': 'ok',
        },
        body: 'a much longer body than three bytes',
      },
      deps,
      sig(),
    );
    for (const stripped of [
      'Content-Length',
      'Transfer-Encoding',
      'Connection',
      'Keep-Alive',
      'Proxy-Connection',
      'Proxy-Authorization',
      'Proxy-Authenticate',
      'TE',
      'Trailer',
      'Upgrade',
      'Expect',
    ]) {
      expect(captured?.headers?.[stripped]).toBeUndefined();
    }
    expect(captured?.headers?.['x-keep']).toBe('ok');
  });

  it('DROPS a non-token header name and a CR/LF/NUL-carrying value (request-splitting defense, transport-independent)', async () => {
    let captured: HopRequest | undefined;
    const deps = fakeDeps({
      resolve: { 'api.example.com': ['203.0.113.5'] },
      onOpen: (request) => (captured = request),
    });
    await connectValidated(
      'https://api.example.com/x',
      {
        method: 'GET',
        headers: {
          'X-Forwarded-Host': 'evil-backend.example', // forwarding header → vhost reroute
          'X-Forwarded-For': '10.0.0.1',
          'X-Forwarded-Proto': 'http',
          Forwarded: 'for=10.0.0.1',
          'X-Inject': 'ok\r\nHost: evil.example', // CRLF in value would splice a second header line
          'Bad Name': 'v', // a space makes it a non-token name
          'X-Good': 'keep',
        },
      },
      deps,
      sig(),
    );
    for (const stripped of [
      'X-Forwarded-Host',
      'X-Forwarded-For',
      'X-Forwarded-Proto',
      'Forwarded',
      'X-Inject', // CR/LF value dropped
      'Bad Name', // non-token name dropped
    ]) {
      expect(captured?.headers?.[stripped]).toBeUndefined();
    }
    expect(captured?.headers?.['X-Good']).toBe('keep');
  });

  it('rejects a non-HTTPS url and a credentialed url with insecure_url (before any DNS)', async () => {
    let resolved = false;
    const deps: EgressDeps = {
      resolveHost: (h) => {
        resolved = true;
        return Promise.resolve([h]);
      },
      openConnection: () => Promise.reject(new Error('must not connect')),
    };
    await expect(
      connectValidated('http://api.example.com/x', { method: 'GET' }, deps, sig()),
    ).rejects.toMatchObject({ code: 'insecure_url' });
    await expect(
      connectValidated('https://u:p@api.example.com/x', { method: 'GET' }, deps, sig()),
    ).rejects.toMatchObject({ code: 'insecure_url' });
    expect(resolved).toBe(false); // the url gate runs before the resolver
  });

  it('blocks a private IP among MANY resolved answers (one bad answer fails the whole fetch)', async () => {
    const deps = fakeDeps({ resolve: { 'evil.example.com': ['203.0.113.5', '127.0.0.1'] } });
    await expect(
      connectValidated('https://evil.example.com/x', { method: 'GET' }, deps, sig()),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('blocks a resolver that returns a NON-IP (it would defeat connect-by-validated-IP)', async () => {
    const deps = fakeDeps({ resolve: { 'evil.example.com': ['cdn.internal.corp'] } });
    await expect(
      connectValidated('https://evil.example.com/x', { method: 'GET' }, deps, sig()),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('blocks an empty DNS result (fail-closed — never pins the unvalidated hostname)', async () => {
    const deps = fakeDeps({ resolve: { 'nx.example.com': [] } });
    await expect(
      connectValidated('https://nx.example.com/x', { method: 'GET' }, deps, sig()),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('a localEndpoint permits exactly its own host:port (the BYOK local-endpoint opt-in)', async () => {
    let opened = false;
    const deps = fakeDeps({ resolve: { localhost: ['127.0.0.1'] }, onOpen: () => (opened = true) });
    await connectValidated(
      'https://localhost:4000/x',
      { method: 'GET', localEndpoint: { host: 'localhost', port: 4000 } },
      deps,
      sig(),
    );
    expect(opened).toBe(true);
  });

  it('refuses a SIBLING PORT on the permitted host — the SEC-EGRESS-3 decision, made', async () => {
    // The reason the opt-in is a `host:port` and not a boolean. An `allowPrivate: true` that meant "private
    // is fine" would have let a server opted in for `localhost:4000` reach `localhost:6379` (Redis),
    // `:5432` (Postgres), `:22` or a container socket — the hole ADR-0053 §3 requires any wiring of this to
    // close before it ships.
    const deps = fakeDeps({ resolve: { localhost: ['127.0.0.1'] } });
    await expect(
      connectValidated(
        'https://localhost:6379/x',
        { method: 'GET', localEndpoint: { host: 'localhost', port: 4000 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('permits PLAINTEXT for the authored local endpoint, and only for it', async () => {
    // The two relaxations lift together. A local-dev MCP server is typically `http://localhost:4000`, which
    // is why plaintext is needed at all — and it is scoped to that one endpoint.
    const deps = fakeDeps({ resolve: { localhost: ['127.0.0.1'] } });
    const hop = await connectValidated(
      'http://localhost:4000/mcp',
      { method: 'GET', localEndpoint: { host: 'localhost', port: 4000 } },
      deps,
      sig(),
    );
    expect(hop.status).toBeGreaterThan(0);
    // A DIFFERENT plaintext host is still refused, opt-in or not — the rule ADR-0053 §3 states and a pair of
    // independent flags would have inverted: a remote endpoint is always https.
    await expect(
      connectValidated(
        'http://public.example/x',
        { method: 'GET', localEndpoint: { host: 'localhost', port: 4000 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'insecure_url' });
  });

  it('refuses embedded credentials on the PLAINTEXT local-endpoint path too', async () => {
    // **The arm `urlHasCredentials` does not cover.** That helper is HTTPS-only — it answers `false` for an
    // `http` url whatever its authority — and it was the whole credential story until ADR-0088 §4 admitted a
    // plaintext local endpoint. What catches this is the second check: `hasCredentials` off the scheme-
    // agnostic `extractEgressAuthority`. Untested until now, on a path that carries a user's dev-server
    // password to a socket, so the refusal rested on a helper that cannot see it.
    const deps = fakeDeps({ resolve: { localhost: ['127.0.0.1'] } });
    await expect(
      connectValidated(
        'http://user:pass@localhost:4000/mcp',
        { method: 'GET', localEndpoint: { host: 'localhost', port: 4000 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'insecure_url' });
  });

  it('refuses a local endpoint that NAMES the cloud-metadata space, opt-in or not', async () => {
    // **A review found this reachable, and a mutation found the check unbound.** `169.254.169.254` sits
    // INSIDE the private ranges, so it satisfied every condition for an authored "local endpoint" — and
    // would then have been dialled over plaintext with the range check lifted. It is the cloud-credential
    // endpoint ADR-0053's own Context names as the motivating threat.
    const deps = fakeDeps({ resolve: { '169.254.169.254': ['169.254.169.254'] } });
    await expect(
      connectValidated(
        'http://169.254.169.254/latest',
        { method: 'GET', localEndpoint: { host: '169.254.169.254', port: 80 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('refuses a metadata LITERAL even when the resolver would answer something else', async () => {
    // **The site a review proved unbound, and why it is not dead code.** With the real `nodeEgressDeps`, an
    // IP literal short-circuits to itself, so the pre-DNS guard and the resolved-IP guard always fire on the
    // same value and only the second is observable — which made the fold's claim that "both redden" false.
    // `resolveHost` is an INJECTED seam, though, so a host (or a test) can supply one that answers
    // differently; this fixture is that host, and it is the only way to see the pre-DNS guard alone.
    const deps = fakeDeps({ resolve: { '169.254.169.254': ['10.0.0.1'] } });
    await expect(
      connectValidated(
        'http://169.254.169.254/latest',
        { method: 'GET', localEndpoint: { host: '169.254.169.254', port: 80 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('refuses a TUNNELED metadata address in a resolver answer — the real rebind shape', async () => {
    // The dialer's site, with the form an admission-layer test cannot reach: a name admitted as an ordinary
    // local endpoint whose resolver later answers `::ffff:169.254.169.254`. The IPv4-mapped unwrap in
    // `isMetadataOrLinkLocal` is what catches it, and it had no test at this layer at all.
    const deps = fakeDeps({ resolve: { 'dev.local': ['::ffff:169.254.169.254'] } });
    await expect(
      connectValidated(
        'http://dev.local:4000/mcp',
        { method: 'GET', localEndpoint: { host: 'dev.local', port: 4000 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('refuses a local endpoint whose NAME resolves into the metadata space', async () => {
    // The half that matters more, because a name is what an attacker steers: `isPrivateOrLocalHost` treats
    // `*.local` as local from the SUFFIX alone, and an mDNS responder on the same LAN chooses the address.
    const deps = fakeDeps({ resolve: { 'dev.local': ['169.254.169.254'] } });
    await expect(
      connectValidated(
        'http://dev.local:4000/mcp',
        { method: 'GET', localEndpoint: { host: 'dev.local', port: 4000 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('refuses a declared local endpoint that RESOLVES PUBLIC, rather than downgrading it', async () => {
    // The opt-in narrows; it never widens. Without this, an author (or a hostile registry entry) could point
    // `allow_local_endpoint` at a name that resolves to a public address and get a plaintext, range-unchecked
    // connection to it — the inversion the bound policy exists to prevent.
    const deps = fakeDeps({ resolve: { 'not-really-local': ['93.184.216.34'] } });
    await expect(
      connectValidated(
        'http://not-really-local:4000/x',
        { method: 'GET', localEndpoint: { host: 'not-really-local', port: 4000 } },
        deps,
        sig(),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });
});

describe('streamBounded (ADR-0089 §2 — the streaming twin, tested directly)', () => {
  /** An `AsyncIterable` over a chunk list. */
  function chunks(list: readonly Uint8Array[]): AsyncIterable<Uint8Array> {
    return {
      [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        let i = 0;
        return {
          next: (): Promise<IteratorResult<Uint8Array>> => {
            const chunk = list[i];
            i += 1;
            return Promise.resolve(
              chunk === undefined
                ? { done: true, value: undefined }
                : { done: false, value: chunk },
            );
          },
        };
      },
    };
  }

  async function collect(stream: AsyncIterable<Uint8Array>): Promise<number> {
    let total = 0;
    for await (const chunk of stream) total += chunk.length;
    return total;
  }

  it('yields a body EXACTLY at maxBytes and disposes — the boundary is `>`, not `>=`', async () => {
    // The twin has this test (`readBounded`); the streaming one did not, and its only caller used 10-byte
    // chunks against a 25-byte cap, so no chunk ever landed on the boundary. Mutating `>` to `>=` left that
    // suite green — an off-by-one that would refuse every exactly-sized body.
    let disposed = 0;
    const total = await collect(
      streamBounded(chunks([new Uint8Array(4), new Uint8Array(4)]), 8, () => {
        disposed += 1;
      }),
    );
    expect(total).toBe(8);
    expect(disposed).toBe(1);
  });

  it('refuses one byte over, and disposes', async () => {
    let disposed = 0;
    await expect(
      collect(
        streamBounded(chunks([new Uint8Array(4), new Uint8Array(5)]), 8, () => {
          disposed += 1;
        }),
      ),
    ).rejects.toThrow(/maximum size/);
    expect(disposed).toBe(1);
  });

  it('disposes exactly once even when the consumer stops early', async () => {
    let disposed = 0;
    const stream = streamBounded(chunks([new Uint8Array(1), new Uint8Array(1)]), 100, () => {
      disposed += 1;
    });
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await iterator.return?.(undefined);
    expect(disposed).toBe(1);
  });
});

describe('readBounded — the size bound', () => {
  it('returns the body at EXACTLY maxBytes and disposes', async () => {
    let disposed = false;
    const out = await readBounded(bytes([1, 2, 3]), 3, () => (disposed = true));
    expect(Array.from(out)).toEqual([1, 2, 3]);
    expect(disposed).toBe(true);
  });

  it('throws too_large ONE byte over the cap and still disposes', async () => {
    let disposed = false;
    await expect(
      readBounded(bytes([1, 2], [3, 4]), 3, () => (disposed = true)),
    ).rejects.toMatchObject({
      code: 'too_large',
    });
    expect(disposed).toBe(true); // the finally disposes even on the over-size throw
  });
});

describe('withEgressTimeout — timeout + abort + error normalization', () => {
  it('normalizes a raw throw to SafeEgressError(network) and preserves a typed SafeEgressError', async () => {
    await expect(
      withEgressTimeout(undefined, 1000, () => Promise.reject(new Error('raw boom (host leak)'))),
    ).rejects.toMatchObject({ name: 'SafeEgressError', code: 'network' });
    await expect(
      withEgressTimeout(undefined, 1000, () =>
        Promise.reject(new SafeEgressError('too_large', 'x')),
      ),
    ).rejects.toMatchObject({ code: 'too_large' });
  });

  it('refuses an already-aborted caller before entering the raw factory', async () => {
    const ac = new AbortController();
    ac.abort();
    let calls = 0;
    await expect(
      withEgressTimeout(ac.signal, 1000, () => {
        calls++;
        return Promise.resolve('ok');
      }),
    ).rejects.toMatchObject({ code: 'network', message: 'egress request cancelled' });
    expect(calls).toBe(0);
  });

  it('fires the timeout: the inner signal aborts and the call rejects (normalized to network)', async () => {
    const result = withEgressTimeout(
      undefined,
      5,
      (inner) =>
        new Promise<string>((_resolve, reject) => {
          inner.addEventListener('abort', () => reject(new Error('aborted by the timeout')));
        }),
    );
    await expect(result).rejects.toMatchObject({ code: 'network' });
  });

  it('times out a fn that IGNORES its signal — the deadline race rejects, never hangs', async () => {
    // A fn that never resolves and never observes `inner` (a signal-ignoring transport). The timeout must win
    // the race and reject deterministically rather than hanging the caller forever.
    const result = withEgressTimeout(undefined, 5, () => new Promise<string>(() => undefined));
    await expect(result).rejects.toMatchObject({ name: 'SafeEgressError', code: 'network' });
  });
});

/* --- the concrete Node mechanism (nodeEgressDeps.openConnection) — the body/headers-on-the-wire path --- */

interface CapturedHttpsOptions {
  readonly hostname?: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly servername?: string;
  readonly agent?: false;
  readonly rejectUnauthorized?: boolean;
  readonly family?: number;
  readonly lookup?: (
    hostname: string,
    options: unknown,
    callback: (err: unknown, address: string, family: number) => void,
  ) => void;
}

type FakeIncoming = AsyncIterable<Uint8Array> & {
  readonly statusCode: number;
  readonly headers: { readonly location?: string };
  readonly rawHeaders: readonly string[];
  readonly destroy: () => void;
};

function fakeIncoming(status: number, chunks: readonly Uint8Array[] = []): FakeIncoming {
  const stream = (async function* gen(): AsyncGenerator<Uint8Array> {
    await Promise.resolve();
    for (const chunk of chunks) yield chunk;
  })();
  return Object.assign(stream, {
    statusCode: status,
    headers: {},
    rawHeaders: [],
    destroy: () => undefined,
  });
}

/**
 * A ClientRequest stub: openConnection calls `.on('error',…)`, optionally `.write(body)`, then `.end()`, and
 * `dispose()` (via the response) calls `.destroy()` — the stub carries all four so it matches the lifecycle
 * `nodeEgressDeps.openConnection` actually drives.
 */
function stubClientRequest(): {
  on: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
} {
  return { on: vi.fn(), write: vi.fn(), end: vi.fn(), destroy: vi.fn() };
}

/** The plaintext sibling of {@link lastHttpsCall} — same narrowing, `node:http` instead of `node:https`. */
function lastHttpCallOptions(): CapturedHttpsOptions {
  const call = vi.mocked(httpRequest).mock.calls.at(-1);
  if (call === undefined) throw new Error('expected http.request to have been called');
  const [options] = call;
  if (typeof options !== 'object' || options === null || options instanceof URL) {
    throw new Error('expected http.request(optionsObject, …)');
  }
  return options;
}

function lastHttpsCall(): {
  options: CapturedHttpsOptions;
  onResponse: (incoming: FakeIncoming) => void;
} {
  const call = vi.mocked(httpsRequest).mock.calls.at(-1);
  if (call === undefined) throw new Error('expected https.request to have been called');
  const [options, onResponse] = call;
  if (
    typeof options !== 'object' ||
    options === null ||
    options instanceof URL ||
    typeof onResponse !== 'function'
  ) {
    throw new Error('expected https.request(optionsObject, responseCallback)');
  }
  return { options, onResponse: onResponse as (incoming: FakeIncoming) => void };
}

describe('nodeEgressDeps.openConnection — the concrete body/headers wire path (2.5.E)', () => {
  it('forwards method + headers AND writes the body for a POST', async () => {
    const client = stubClientRequest();
    vi.mocked(httpsRequest).mockReturnValue(client as unknown as ReturnType<typeof httpsRequest>);
    const request: HopRequest = {
      url: 'https://api.example.com/p',
      hostname: 'api.example.com',
      scheme: 'https',
      port: 443,
      pinnedIp: '203.0.113.5',
      method: 'POST',
      headers: { authorization: 'Bearer SECRET-VALUE' },
      body: '{"q":1}',
    };
    const pending = nodeEgressDeps.openConnection(request, sig());
    const { options, onResponse } = lastHttpsCall();
    onResponse(fakeIncoming(200));
    await pending;
    expect(options.method).toBe('POST');
    expect(options.headers?.['authorization']).toBe('Bearer SECRET-VALUE'); // the host-resolved credential header
    expect(client.write).toHaveBeenCalledWith('{"q":1}'); // the body actually reaches the wire
  });

  it('pins the connection to the validated IP via the lookup callback and keeps the hostname as SNI', async () => {
    const client = stubClientRequest();
    vi.mocked(httpsRequest).mockReturnValue(client as unknown as ReturnType<typeof httpsRequest>);
    const pending = nodeEgressDeps.openConnection(
      {
        url: 'https://api.example.com/x',
        hostname: 'api.example.com',
        scheme: 'https',
        port: 443,
        pinnedIp: '203.0.113.5',
        method: 'GET',
      },
      sig(),
    );
    const { options, onResponse } = lastHttpsCall();
    // SNI + certificate host stay the validated hostname (TLS verification is against api.example.com), while
    // the socket is pinned to the pre-validated IP — the lookup callback returns pinnedIp, never re-resolving.
    expect(options.servername).toBe('api.example.com');
    expect(options.agent).toBe(false);
    expect(options.rejectUnauthorized).toBe(true);
    expect(options.family).toBe(4);
    expect(options.hostname).toBe('api.example.com');
    let pinnedTo: string | undefined;
    let pinnedFamily: number | undefined;
    options.lookup?.('api.example.com', {}, (_err: unknown, address: string, family: number) => {
      pinnedTo = address;
      pinnedFamily = family;
    });
    expect(pinnedTo).toBe('203.0.113.5');
    expect(pinnedFamily).toBe(4); // an IPv4 pin resolves family 4
    onResponse(fakeIncoming(200));
    await pending;
  });

  it('pins an IPv6 target with family 6', async () => {
    const client = stubClientRequest();
    vi.mocked(httpsRequest).mockReturnValue(client as unknown as ReturnType<typeof httpsRequest>);
    const pending = nodeEgressDeps.openConnection(
      {
        url: 'https://api.example.com/x',
        hostname: 'api.example.com',
        scheme: 'https',
        port: 443,
        pinnedIp: '2606:2800:220:1:248:1893:25c8:1946',
        method: 'GET',
      },
      sig(),
    );
    const { options, onResponse } = lastHttpsCall();
    let pinnedFamily: number | undefined;
    options.lookup?.('api.example.com', {}, (_e: unknown, _a: string, family: number) => {
      pinnedFamily = family;
    });
    expect(pinnedFamily).toBe(6);
    onResponse(fakeIncoming(200));
    await pending;
  });

  it('does NOT write a body for a GET with no body', async () => {
    const client = stubClientRequest();
    vi.mocked(httpsRequest).mockReturnValue(client as unknown as ReturnType<typeof httpsRequest>);
    const pending = nodeEgressDeps.openConnection(
      {
        url: 'https://api.example.com/x',
        hostname: 'api.example.com',
        scheme: 'https',
        port: 443,
        pinnedIp: '203.0.113.5',
        method: 'GET',
      },
      sig(),
    );
    lastHttpsCall().onResponse(fakeIncoming(200));
    await pending;
    expect(client.write).not.toHaveBeenCalled();
    expect(client.end).toHaveBeenCalled();
  });
});

describe('nodeEgressDeps.openConnection — the plaintext branch (ADR-0088 §4)', () => {
  it('dials node:http for a validated `http` target, and NOT node:https', () => {
    const client = stubClientRequest();
    vi.mocked(httpRequest).mockReturnValue(client as unknown as ReturnType<typeof httpRequest>);
    vi.mocked(httpsRequest).mockClear();

    const request: HopRequest = {
      url: 'http://localhost:4000/mcp',
      hostname: 'localhost',
      scheme: 'http',
      port: 4000,
      pinnedIp: '127.0.0.1',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    };
    void nodeEgressDeps.openConnection(request, new AbortController().signal);

    expect(vi.mocked(httpRequest)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(httpsRequest)).not.toHaveBeenCalled();
    const options = lastHttpCallOptions();
    expect(options).toMatchObject({ protocol: 'http:', hostname: 'localhost', port: 4000 });
    // **The pin still applies on this branch — plaintext relaxes the SCHEME, never the address.** That
    // sentence sat above an assertion about the request BODY, which proves nothing about pinning: the
    // plaintext dialer could have dropped `lookup` entirely and re-resolved `localhost` and this test stayed
    // green. Asserted through the lookup itself, which is the only place the pin exists.
    let pinned: string | undefined;
    options.lookup?.('localhost', {}, (_err, address) => {
      pinned = address;
    });
    expect(pinned).toBe('127.0.0.1');
    expect(client.write).toHaveBeenCalledWith('{}');
  });

  it('defaults an unported plaintext url to port 80, not 443', () => {
    const client = stubClientRequest();
    vi.mocked(httpRequest).mockReturnValue(client as unknown as ReturnType<typeof httpRequest>);
    void nodeEgressDeps.openConnection(
      {
        url: 'http://dev.internal/mcp',
        hostname: 'dev.internal',
        scheme: 'http',
        port: 80,
        pinnedIp: '10.0.0.5',
        method: 'GET',
      },
      new AbortController().signal,
    );
    expect(vi.mocked(httpRequest).mock.calls.at(-1)?.[0]).toMatchObject({ port: 80 });
  });

  it('still strips the hop headers on the plaintext branch', async () => {
    // `sanitizeHopHeaders` runs before the dispatch, so both branches get it — asserted rather than assumed,
    // because "the new branch inherits the old branch's guarantees" is exactly the kind of claim that rots.
    const client = stubClientRequest();
    vi.mocked(httpRequest).mockReturnValue(client as unknown as ReturnType<typeof httpRequest>);
    // NOT awaited: the stubbed client never fires its response callback, so the hop promise never settles —
    // the assertion is about what reached `node:http`, which happens before that.
    void connectValidated(
      'http://localhost:4000/mcp',
      {
        method: 'GET',
        localEndpoint: { host: 'localhost', port: 4000 },
        headers: { host: 'evil.example', 'content-length': '999', 'x-ok': 'kept' },
      },
      { ...nodeEgressDeps, resolveHost: () => Promise.resolve(['127.0.0.1']) },
      new AbortController().signal,
    ).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0)); // let the resolve+dispatch microtasks run
    const options = vi.mocked(httpRequest).mock.calls.at(-1)?.[0];
    // Narrowed by a guard rather than an assertion — the project forbids an unsafe `as`, and a mocked call
    // argument is genuinely `string | URL | object` until it is checked.
    if (typeof options !== 'object' || options === null || !('headers' in options)) {
      throw new TypeError(
        'expected node:http to be called with an options object carrying headers',
      );
    }
    const sent = options.headers as Readonly<Record<string, string>>;
    expect(sent).toMatchObject({ 'x-ok': 'kept' });
    expect(Object.keys(sent)).not.toContain('host'); // vhost-confusion strip applies on BOTH branches
    expect(Object.keys(sent)).not.toContain('content-length');
  });
});
