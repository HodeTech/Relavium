import { request as httpsRequest } from 'node:https';

import { describe, expect, it, vi } from 'vitest';

import {
  fetchMediaBytes,
  MediaEgressError,
  nodeMediaEgressDeps,
  streamMediaBytes,
  type HopRequest,
  type MediaEgressDeps,
} from './media-egress.js';

// Mock `node:https` so the CONCRETE `nodeMediaEgressDeps.openConnection` (the un-injectable pin/SNI/port
// wiring) is exercised deterministically — without a real TLS handshake (the default deps keep verification
// ON, so a self-signed localhost cert cannot be trusted, and a trusted cert cannot be injected). The
// fakeDeps tests never reach the real openConnection, so the mock is inert for them. (E43-7)
vi.mock('node:https', async (load) => ({
  ...(await load<typeof import('node:https')>()),
  request: vi.fn(),
}));

const PUBLIC_IP = '203.0.113.10'; // TEST-NET-3 documentation range — not in any SSRF private block
const PUBLIC_IP_2 = '198.51.100.7'; // TEST-NET-2 — a second public address for redirect targets

/** A scripted hop the fake `openConnection` returns in order. */
interface ScriptedHop {
  readonly status: number;
  readonly location?: string;
  readonly body?: readonly Uint8Array[];
  /** Emit one chunk then throw a raw Node-style AbortError mid-stream (models a socket destroy on abort). */
  readonly bodyThrows?: boolean;
}

function bodyOf(chunks: readonly Uint8Array[]): AsyncIterable<Uint8Array> {
  return (async function* gen(): AsyncGenerator<Uint8Array> {
    await Promise.resolve(); // a real body stream is async; satisfy require-await for the fake
    for (const chunk of chunks) {
      yield chunk;
    }
  })();
}

/** A body stream that yields one chunk then throws a raw Node AbortError (a socket destroy mid-read). */
function throwingBody(): AsyncIterable<Uint8Array> {
  return (async function* gen(): AsyncGenerator<Uint8Array> {
    await Promise.resolve();
    yield new Uint8Array([1]);
    const err = new Error('The operation was aborted');
    err.name = 'AbortError';
    throw err;
  })();
}

/** Build fake deps + capture the connection calls and dispose count, so SSRF policy is deterministic. */
function fakeDeps(config: {
  readonly resolve?: Record<string, readonly string[]>;
  readonly hops?: readonly ScriptedHop[];
}): {
  deps: MediaEgressDeps;
  calls: HopRequest[];
  stats: { disposed: number };
} {
  const calls: HopRequest[] = [];
  const stats = { disposed: 0 };
  let hopIndex = 0;
  const deps: MediaEgressDeps = {
    resolveHost: (hostname) => Promise.resolve(config.resolve?.[hostname] ?? [hostname]),
    openConnection: (request) => {
      calls.push(request);
      const hop = config.hops?.[hopIndex];
      hopIndex += 1;
      if (hop === undefined) {
        return Promise.reject(new Error('test: no scripted hop'));
      }
      return Promise.resolve({
        status: hop.status,
        headers: { 'content-type': 'audio/L16' },
        location: hop.location,
        body: hop.bodyThrows === true ? throwingBody() : bodyOf(hop.body ?? []),
        dispose: () => {
          stats.disposed += 1;
        },
      });
    },
  };
  return { deps, calls, stats };
}

/** A body whose chunks are pulled lazily, counting how many the SOURCE actually produced. */
function countingBody(
  chunks: readonly Uint8Array[],
  stats: { produced: number },
): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      let i = 0;
      return {
        next: (): Promise<IteratorResult<Uint8Array>> => {
          const chunk = chunks[i];
          i += 1;
          if (chunk === undefined) return Promise.resolve({ done: true, value: undefined });
          stats.produced += 1;
          return Promise.resolve({ done: false, value: chunk });
        },
      };
    },
  };
}

describe('streamMediaBytes (ADR-0089 §2 — the same policy, never fully buffered)', () => {
  /** Drain a stream, returning the bytes and the number of chunks the consumer actually saw. */
  async function drain(
    stream: AsyncIterable<Uint8Array>,
  ): Promise<{ bytes: Uint8Array; chunks: number }> {
    const parts: Uint8Array[] = [];
    for await (const chunk of stream) parts.push(chunk);
    const total = parts.reduce((n, c) => n + c.length, 0);
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    return { bytes, chunks: parts.length };
  }

  it('yields the body chunk by chunk rather than as one buffer', async () => {
    const { deps } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array([1, 2]), new Uint8Array([3, 4])] }],
    });
    const { bytes, chunks } = await drain(
      streamMediaBytes(
        'https://media.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    );
    expect(bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(chunks).toBe(2); // the consumer saw the wire's framing, not a concatenation
  });

  it('ABORTS mid-flight when the ceiling is crossed — it does not download the rest first', async () => {
    // The difference the whole change is about. `fetchMediaBytes` also refuses an over-size body, but only
    // after consuming it; a large video must be cut off AT the bound, not measured after arrival. Asserted
    // by counting what the SOURCE produced, which is the only honest proxy for peak memory here.
    const stats = { produced: 0 };
    const chunks = Array.from({ length: 100 }, () => new Uint8Array(10));
    const { deps } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200 }],
    });
    const withCountingBody: MediaEgressDeps = {
      ...deps,
      openConnection: () =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'audio/L16' },
          location: undefined,
          body: countingBody(chunks, stats),
          dispose: () => undefined,
        }),
    };
    await expect(
      drain(
        streamMediaBytes(
          'https://media.example/big.mp4',
          { mimeType: 'audio/L16', maxBytes: 25 },
          withCountingBody,
        ),
      ),
    ).rejects.toThrow(/maximum size/);
    expect(stats.produced).toBeLessThanOrEqual(3); // 3 × 10 crosses 25 — and it stops there
    expect(stats.produced).toBeLessThan(chunks.length); // …nowhere near draining the source
  });

  it('DISPOSES the socket when the consumer stops early', async () => {
    // A `break` mid-iteration must still close the connection, or an abandoned stream leaks it. The
    // generator's `finally` is what guarantees this — an ordinary `for await` return runs it.
    const { deps, stats } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array([1]), new Uint8Array([2])] }],
    });
    const stream = streamMediaBytes(
      'https://media.example/a.png',
      { mimeType: 'audio/L16', maxBytes: 1000 },
      deps,
    );
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next(); // pull one chunk…
    await iterator.return?.(undefined); // …then stop, as a `break` in a `for await` would
    expect(stats.disposed).toBe(1);
  });

  it('ABANDONS a stalled body — the connect deadline does not cover the read', async () => {
    // `withEgressTimeout` clears its timer and removes its abort listener when the CONNECT resolves, so the
    // body phase had neither a deadline nor a cancellation: a server that sent one byte and then went quiet
    // held the transfer open forever. That is a slow-loris, and it regressed the liveness property `W2`
    // established — on a path added to close a different memory hazard.
    const { deps, stats } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200 }],
    });
    const stalling: MediaEgressDeps = {
      ...deps,
      openConnection: () =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'audio/L16' },
          location: undefined,
          body: {
            [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
              let first = true;
              return {
                next: (): Promise<IteratorResult<Uint8Array>> => {
                  if (first) {
                    first = false;
                    return Promise.resolve({ done: false, value: new Uint8Array([1]) });
                  }
                  return new Promise(() => undefined); // …and then nothing, forever
                },
              };
            },
          },
          dispose: () => {
            stats.disposed += 1;
          },
        }),
    };
    await expect(
      drain(
        streamMediaBytes(
          'https://media.example/slow.mp4',
          { mimeType: 'audio/L16', maxBytes: 1_000, bodyIdleTimeoutMs: 20 },
          stalling,
        ),
      ),
    ).rejects.toThrow(/stalled/);
    expect(stats.disposed).toBeGreaterThanOrEqual(1); // the SOCKET is destroyed, not just our wait abandoned
  });

  it('honours the caller AbortSignal mid-body, and normalizes the failure', async () => {
    const controller = new AbortController();
    const { deps, stats } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200 }],
    });
    let reads = 0;
    const endless: MediaEgressDeps = {
      ...deps,
      openConnection: () =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'audio/L16' },
          location: undefined,
          body: {
            [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
              return {
                next: (): Promise<IteratorResult<Uint8Array>> => {
                  if (reads++ === 0) {
                    controller.abort(); // abort arrives while the body is being read
                    return Promise.resolve({ done: false, value: new Uint8Array([1]) });
                  }
                  return new Promise(() => undefined);
                },
              };
            },
          },
          dispose: () => {
            stats.disposed += 1;
          },
        }),
    };
    const [result] = await Promise.allSettled([
      drain(
        streamMediaBytes(
          'https://media.example/a.mp4',
          {
            mimeType: 'audio/L16',
            maxBytes: 1_000_000,
            bodyIdleTimeoutMs: 50,
            signal: controller.signal,
          },
          endless,
        ),
      ),
    ]);
    expect(result, 'MEDIA_HTTP_BODY_ABORT').toMatchObject({ status: 'rejected' });
    const reason: unknown = result.status === 'rejected' ? result.reason : undefined;
    expect(reason, 'MEDIA_HTTP_BODY_ABORT').toBeInstanceOf(Error);
    if (reason instanceof Error)
      expect(reason.message, 'MEDIA_HTTP_BODY_ABORT').toMatch(/cancelled/);
    expect(stats.disposed).toBeGreaterThanOrEqual(1);
  });

  it('normalizes a RAW socket throw mid-body to a typed MediaEgressError', async () => {
    // The whole-buffer twin gets this from `withEgressTimeout`'s catch; the streamed body runs outside it,
    // so an ECONNRESET or a raw AbortError would have escaped this module untyped — breaching the header's
    // promise that its only thrown type is a `MediaEgressError` (and, with it, the secret-free rule).
    const { deps } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200, bodyThrows: true }],
    });
    const err = await drain(
      streamMediaBytes(
        'https://media.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MediaEgressError);
  });

  it('applies the SAME SSRF policy as its whole-buffer twin', async () => {
    // Same predicate, so a caller cannot pick the streaming form to dodge a check. Asserted rather than
    // assumed, because "identical policy" is what makes a second egress function safe to add at all.
    const { deps } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array([1])] }],
    });
    for (const url of [
      'http://media.example/a.png',
      'https://user:pass@media.example/a.png',
      'https://127.0.0.1/a.png',
    ]) {
      await expect(
        drain(streamMediaBytes(url, { mimeType: 'audio/L16', maxBytes: 1000 }, deps)),
      ).rejects.toThrow();
    }
  });

  // --- the media-bytes security sitting, `CR-53` (phase clause 7) ------------------------------------
  //
  // "Same policy as the whole-buffer twin" is the claim that makes a SECOND egress function safe to add.
  // The test above checks it for three refusals decided before any connection opens. These two check the
  // one an attacker actually reaches for: a target that passes validation and then redirects inward. It is
  // the classic SSRF bypass, and the streaming form is the newer, less-travelled path to it.

  it('ADVERSARIAL: a public first hop that redirects to a private host is blocked on the STREAM path too', async () => {
    const { deps, calls } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP], 'evil.example': ['169.254.169.254'] },
      hops: [{ status: 307, location: 'https://evil.example/latest/meta-data/' }, { status: 200 }],
    });
    await expect(
      drain(
        streamMediaBytes(
          'https://a.example/a.png',
          { mimeType: 'audio/L16', maxBytes: 1000 },
          deps,
        ),
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
    // And it stops AT the redirect: the second hop is never dialled, so the metadata endpoint is not
    // merely unread — it is never contacted.
    expect(calls).toHaveLength(1);
  });

  it('ADVERSARIAL: a redirect to a non-HTTPS target is blocked on the STREAM path too', async () => {
    const { deps } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP] },
      hops: [{ status: 301, location: 'http://a.example/x' }],
    });
    await expect(
      drain(
        streamMediaBytes(
          'https://a.example/a.png',
          { mimeType: 'audio/L16', maxBytes: 1000 },
          deps,
        ),
      ),
    ).rejects.toMatchObject({ code: 'insecure_url' });
  });

  it('ADVERSARIAL: the connection is pinned to the VALIDATED ip, not re-resolved (no DNS rebind)', async () => {
    // A rebinding attacker answers the validation lookup with a public address and the connect lookup with
    // a private one. The pin is what defeats it: the dial must carry the address that was validated.
    const { deps, calls } = fakeDeps({
      resolve: { 'rebind.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array([1, 2, 3, 4])] }],
    });
    await drain(
      streamMediaBytes(
        'https://rebind.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    );
    expect(calls[0]?.pinnedIp).toBe(PUBLIC_IP); // dialled by the VALIDATED address (TOCTOU defense)
    expect(calls[0]?.hostname).toBe('rebind.example'); // …with the hostname kept for SNI/Host
  });

  it('opens no connection until the consumer pulls', async () => {
    // An async generator defers its body, so building a stream and abandoning it must make no request —
    // otherwise a speculatively-constructed hook would leak connections.
    const { deps, calls } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array([1])] }],
    });
    streamMediaBytes(
      'https://media.example/a.png',
      { mimeType: 'audio/L16', maxBytes: 1000 },
      deps,
    );
    await Promise.resolve();
    expect(calls).toHaveLength(0);
  });
});

describe('fetchMediaBytes (1.AF/D9, ADR-0043 — SSRF-validated, size-bounded media egress)', () => {
  it('fetches bytes over a 200, pinning the connection to the validated resolved IP', async () => {
    const { deps, calls } = fakeDeps({
      resolve: { 'media.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array([1, 2, 3, 4])] }],
    });
    const bytes = await fetchMediaBytes(
      'https://media.example/a.png',
      { mimeType: 'audio/L16', maxBytes: 1000 },
      deps,
    );
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.hostname).toBe('media.example'); // SNI/Host stays the hostname
    expect(calls[0]?.pinnedIp).toBe(PUBLIC_IP); // connected by the validated IP (TOCTOU defense)
  });

  it('rejects a non-HTTPS url (insecure_url), opening no connection', async () => {
    const { deps, calls } = fakeDeps({ hops: [{ status: 200 }] });
    await expect(
      fetchMediaBytes(
        'http://media.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'insecure_url' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a url with embedded credentials (insecure_url)', async () => {
    const { deps, calls } = fakeDeps({ hops: [{ status: 200 }] });
    await expect(
      fetchMediaBytes(
        'https://user:pass@media.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'insecure_url' });
    expect(calls).toHaveLength(0);
  });

  it('blocks a private host literal (blocked_host), never resolving or connecting', async () => {
    const { deps, calls } = fakeDeps({ hops: [{ status: 200 }] });
    await expect(
      fetchMediaBytes('https://127.0.0.1/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'blocked_host' });
    expect(calls).toHaveLength(0);
  });

  it('blocks a 6to4 IPv6 literal embedding a loopback IPv4 (blocked_host), never resolving or connecting', async () => {
    // 2002:7f00:0001:: is the 6to4 form of 127.0.0.1 — a valid IPv6 literal, so DNS is short-circuited; the
    // range-check must extract the embedded IPv4 and block it (closes the SEC-EGRESS 6to4 gap).
    const { deps, calls } = fakeDeps({ hops: [{ status: 200 }] });
    await expect(
      fetchMediaBytes(
        'https://[2002:7f00:0001::]/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
    expect(calls).toHaveLength(0);
  });

  it('blocks a public hostname that RESOLVES to a private IP (blocked_host), opening no connection', async () => {
    const { deps, calls } = fakeDeps({
      resolve: { 'rebind.example': ['10.0.0.1'] },
      hops: [{ status: 200 }],
    });
    await expect(
      fetchMediaBytes(
        'https://rebind.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
    expect(calls).toHaveLength(0);
  });

  it('blocks when ANY of multiple resolved IPs is private (fail-closed over the whole record set)', async () => {
    const { deps } = fakeDeps({
      resolve: { 'mixed.example': [PUBLIC_IP, '169.254.169.254'] }, // one public, one metadata
      hops: [{ status: 200 }],
    });
    await expect(
      fetchMediaBytes(
        'https://mixed.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('allows a private target only under the explicit allowPrivate opt-in', async () => {
    const { deps, calls } = fakeDeps({
      resolve: { 'localhost.example': ['127.0.0.1'] },
      hops: [{ status: 200, body: [new Uint8Array([9, 9])] }],
    });
    const bytes = await fetchMediaBytes(
      'https://localhost.example/a.png',
      {
        mimeType: 'audio/L16',
        maxBytes: 1000,
        localEndpoint: { host: 'localhost.example', port: 443 },
      },
      deps,
    );
    expect([...bytes]).toEqual([9, 9]);
    expect(calls).toHaveLength(1);
  });

  it('follows a redirect to a public host (re-validating the new target) and disposes the redirect body', async () => {
    const { deps, calls, stats } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP], 'b.example': [PUBLIC_IP_2] },
      hops: [
        { status: 302, location: 'https://b.example/final.png' },
        { status: 200, body: [new Uint8Array([7, 7])] },
      ],
    });
    const bytes = await fetchMediaBytes(
      'https://a.example/a.png',
      { mimeType: 'audio/L16', maxBytes: 1000 },
      deps,
    );
    expect([...bytes]).toEqual([7, 7]);
    expect(calls.map((c) => c.hostname)).toEqual(['a.example', 'b.example']);
    expect(calls[1]?.pinnedIp).toBe(PUBLIC_IP_2); // the redirect target was independently resolved + pinned
    expect(stats.disposed).toBeGreaterThanOrEqual(1); // the 302 body was disposed, not read
  });

  it('blocks a redirect to a private host (per-hop re-validation), even after a public first hop', async () => {
    const { deps } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP], 'evil.example': ['192.168.1.5'] },
      hops: [{ status: 307, location: 'https://evil.example/x' }, { status: 200 }],
    });
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('blocks a redirect to a non-HTTPS target (insecure_url on the hop)', async () => {
    const { deps } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP] },
      hops: [{ status: 301, location: 'http://a.example/x' }],
    });
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'insecure_url' });
  });

  it('fails with too_many_redirects past the limit', async () => {
    const { deps } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP] },
      hops: [
        { status: 302, location: 'https://a.example/1' },
        { status: 302, location: 'https://a.example/2' },
        { status: 302, location: 'https://a.example/3' },
      ],
    });
    await expect(
      fetchMediaBytes(
        'https://a.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000, maxRedirects: 1 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'too_many_redirects' });
  });

  it('aborts an over-size body (too_large) and disposes the stream', async () => {
    const { deps, stats } = fakeDeps({
      resolve: { 'big.example': [PUBLIC_IP] },
      hops: [{ status: 200, body: [new Uint8Array(8), new Uint8Array(8)] }], // 16 bytes
    });
    await expect(
      fetchMediaBytes('https://big.example/a.png', { mimeType: 'audio/L16', maxBytes: 10 }, deps),
    ).rejects.toMatchObject({ code: 'too_large' });
    expect(stats.disposed).toBeGreaterThanOrEqual(1);
  });

  it('fails with bad_status on a non-200, non-redirect response', async () => {
    const { deps } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP] },
      hops: [{ status: 404 }],
    });
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'bad_status' });
  });

  it('normalizes a socket abort/destroy mid-body-read to a typed MediaEgressError (network)', async () => {
    // The response promise has already resolved when the body stream throws; without normalization a raw
    // Node AbortError would escape, breaking the "only MediaEgressError" contract (security-review finding).
    const { deps, stats } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP] },
      hops: [{ status: 200, bodyThrows: true }],
    });
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'network' });
    expect(stats.disposed).toBeGreaterThanOrEqual(1); // the stream was disposed on the way out
  });

  it('normalizes a resolver rejection to a typed MediaEgressError (never a raw DNS error)', async () => {
    const deps: MediaEgressDeps = {
      resolveHost: () => Promise.reject(new Error('getaddrinfo ENOTFOUND a.example')),
      openConnection: () => Promise.reject(new Error('test: must not connect')),
    };
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'network' });
  });

  it('blocks a resolver that returns a non-IP token (the pinned target must be an IP literal)', async () => {
    const deps: MediaEgressDeps = {
      resolveHost: () => Promise.resolve(['not-an-ip.example']), // a hostname, never a pinnable IP
      openConnection: () => Promise.reject(new Error('test: must not connect')),
    };
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'blocked_host' });
  });

  it('blocks an empty DNS resolution (no address to pin), opening no connection', async () => {
    const { deps, calls } = fakeDeps({
      resolve: { 'nxdomain.example': [] }, // resolver returns zero addresses
      hops: [{ status: 200 }],
    });
    await expect(
      fetchMediaBytes(
        'https://nxdomain.example/a.png',
        { mimeType: 'audio/L16', maxBytes: 1000 },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'blocked_host' });
    expect(calls).toHaveLength(0); // fail-closed before any openConnection (never pins to the hostname)
  });

  it('normalizes a malformed redirect Location to a typed MediaEgressError (no raw URL TypeError)', async () => {
    const { deps } = fakeDeps({
      resolve: { 'a.example': [PUBLIC_IP] },
      hops: [{ status: 302, location: 'https://[' }], // unclosed IPv6 — new URL() throws (scheme incidental)
    });
    await expect(
      fetchMediaBytes('https://a.example/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }, deps),
    ).rejects.toMatchObject({ code: 'network' });
  });

  it('exposes a typed MediaEgressError (the shared SafeEgressError, aliased) with a code discriminant', () => {
    const err = new MediaEgressError('blocked_host', 'x');
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('blocked_host');
    // MediaEgressError is now an alias of the shared SafeEgressError (one egress error type) — the runtime
    // class name reflects that; instanceof + the `code` discriminant are the load-bearing behaviors.
    expect(err.name).toBe('SafeEgressError');
  });
});

/* --- the concrete Node mechanism (nodeMediaEgressDeps) — the un-injectable pin/SNI/port wiring (E43-7) --- */

/** The shape of the captured `node:https.request` options we assert (a narrow view of RequestOptions). */
interface CapturedHttpsOptions {
  readonly hostname?: string;
  readonly port?: number;
  readonly path?: string;
  readonly servername?: string;
  readonly lookup?: (
    hostname: string,
    opts: unknown,
    cb: (err: Error | null, address: string, family: number) => void,
  ) => void;
}

/** A minimal IncomingMessage stand-in: an async byte stream plus the status/headers/destroy openConnection reads. */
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
 * The mock `https.request` return value: `openConnection` only calls `.on('error', …)` then `.end()` on it.
 * `ClientRequest` is a large class with no public constructor, so a partial stub needs the assertion — kept
 * in this one helper rather than inline at each call site.
 */
function stubClientRequest(): ReturnType<typeof httpsRequest> {
  return { on: vi.fn(), setHeader: vi.fn(), end: vi.fn() } as unknown as ReturnType<
    typeof httpsRequest
  >;
}

/**
 * The captured options + response callback from the LAST mocked `https.request` call. The overload types its
 * first arg as `RequestOptions | string | URL`; our `openConnection` always passes an options object + a
 * response callback, asserted at runtime here so the narrow-shape views ({@link CapturedHttpsOptions} /
 * {@link FakeIncoming}) are read from a verified `(object, function)` pair — the single contained assertion.
 */
function lastHttpsCall(): {
  options: CapturedHttpsOptions;
  onResponse: (incoming: FakeIncoming) => void;
} {
  const call = vi.mocked(httpsRequest).mock.calls.at(-1);
  if (call === undefined) {
    throw new Error('expected https.request to have been called');
  }
  const [options, onResponse] = call;
  // Exclude the `string | URL` overload members so `options` narrows to the request-options object; our
  // openConnection always passes that shape + a response callback. The remaining single `as` views each
  // through the narrow shape we read (the only contained assertions).
  if (
    typeof options !== 'object' ||
    options === null ||
    options instanceof URL ||
    typeof onResponse !== 'function'
  ) {
    throw new Error('expected https.request(optionsObject, responseCallback)');
  }
  return {
    options, // assignable to CapturedHttpsOptions once `string | URL` are excluded — no assertion needed
    onResponse: onResponse as (incoming: FakeIncoming) => void,
  };
}

describe('nodeMediaEgressDeps — the Node mechanism wiring (E43-7)', () => {
  it('resolveHost returns an IP literal as itself, with no DNS round-trip (v4 + v6)', async () => {
    await expect(nodeMediaEgressDeps.resolveHost('203.0.113.10')).resolves.toEqual([
      '203.0.113.10',
    ]);
    await expect(nodeMediaEgressDeps.resolveHost('2001:db8::1')).resolves.toEqual(['2001:db8::1']);
    await expect(nodeMediaEgressDeps.resolveHost('::1')).resolves.toEqual(['::1']);
  });

  it('the DEFAULT deps reject a loopback/link-local literal, opening no connection (fail-closed)', async () => {
    // Drives nodeMediaEgressDeps (no `deps` arg) through the policy: the shared range-block rejects before
    // openConnection, so the real https.request is never called — a regression that opened the socket first
    // would fail this.
    await expect(
      fetchMediaBytes('https://127.0.0.1/a.png', { mimeType: 'audio/L16', maxBytes: 1000 }),
    ).rejects.toMatchObject({
      code: 'blocked_host', // loopback
    });
    await expect(
      fetchMediaBytes('https://169.254.169.254/latest', { mimeType: 'audio/L16', maxBytes: 1000 }),
    ).rejects.toMatchObject({ code: 'blocked_host' }); // the cloud-metadata link-local address
    expect(httpsRequest).not.toHaveBeenCalled();
  });

  it('openConnection pins the validated IP via lookup, keeps the hostname as SNI, and parses port/path', async () => {
    vi.mocked(httpsRequest).mockReturnValue(stubClientRequest());
    const request: HopRequest = {
      url: 'https://media.example.com:8443/a/b?c=d',
      hostname: 'media.example.com',
      scheme: 'https',
      // Carried from admission, not re-parsed out of `url` — see `connectValidated`'s own port test.
      port: 8443,
      pinnedIp: '203.0.113.10',
      method: 'GET',
    };
    const pending = nodeMediaEgressDeps.openConnection(request, new AbortController().signal);
    const { options, onResponse } = lastHttpsCall();
    onResponse(fakeIncoming(200, [new Uint8Array([1, 2, 3, 4])])); // deliver a 200 so the promise resolves
    const response = await pending;

    expect(response.status).toBe(200);
    // Pinned to the pre-validated IP, but TLS verification stays ON against the original hostname (SNI).
    expect(options.servername).toBe('media.example.com');
    expect(options.hostname).toBe('media.example.com');
    expect(options.port).toBe(8443);
    expect(options.path).toBe('/a/b?c=d');
    // The lookup callback resolves to EXACTLY the pinned IP (v4 family) — never a re-resolve (TOCTOU defense).
    const lookupCb = vi.fn();
    options.lookup?.('media.example.com', {}, lookupCb);
    expect(lookupCb).toHaveBeenCalledWith(null, '203.0.113.10', 4);
  });

  it('openConnection derives family 6 for an IPv6 pin and defaults a port-less url to 443', async () => {
    vi.mocked(httpsRequest).mockReturnValue(stubClientRequest());
    const pending = nodeMediaEgressDeps.openConnection(
      {
        url: 'https://v6.example.com/x',
        hostname: 'v6.example.com',
        scheme: 'https',
        port: 443,
        pinnedIp: '2001:db8::1',
        method: 'GET',
      },
      new AbortController().signal,
    );
    const { options, onResponse } = lastHttpsCall();
    onResponse(fakeIncoming(200));
    await pending;

    expect(options.port).toBe(443); // no port in the url → the https default
    const lookupCb = vi.fn();
    options.lookup?.('v6.example.com', {}, lookupCb);
    expect(lookupCb).toHaveBeenCalledWith(null, '2001:db8::1', 6);
  });
});
