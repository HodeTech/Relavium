import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { parseWorkflow, type WorkflowDefinition } from '@relavium/core';
import {
  McpError,
  startMcpClient,
  buildServerToolDefs,
  McpDeadlineError,
  type McpClient,
  type McpConnection,
  type HttpServerSpec,
  type WebSocketServerSpec,
  type McpServerConfig,
  type StdioServerSpec,
} from '@relavium/mcp';
import type { Agent, McpServerRef, McpServerRegistration } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { CliError, isCliError } from '../process/errors.js';
import { createMcpFetch, type McpFetch, type McpFetchConfig } from './mcp-fetch.js';
import { captureIo } from '../test-support.js';
import type { ResolvedStdioSpawn } from './mcp-consent.js';
import {
  buildChildEnv,
  connectAgentMcp,
  connectWorkflowMcp,
  mcpSkippedLines,
  resolveMcpServerRef,
  resolveServerConfigs,
  surfaceMcpSkipped,
} from './mcp-servers.js';

/** A fake live client — the injected `startMcpClient` returns it, so no child is ever spawned. */
function fakeClient(overrides: Partial<McpClient> = {}): McpClient {
  return {
    capability: { call: () => Promise.resolve({ content: [], isError: false }) },
    toolDefs: [],
    toolIdsByServer: new Map(),
    childPids: [],
    skipped: [],
    close: () => Promise.resolve(),
    ...overrides,
  };
}

const stdioRef = (over: Partial<McpServerRef> = {}): McpServerRef => ({
  id: 'fs',
  transport: 'stdio',
  command: 'my-server',
  ...over,
});

/**
 * A gate that consents to everything, resolving nothing.
 *
 * `connectAgentMcp` / `connectWorkflowMcp` REFUSE a stdio declaration when no gate was wired (ADR-0084 §1),
 * because that optionality is exactly what left four of the five entry points ungated. These cases are about
 * host wiring rather than about consent, so they say so explicitly instead of inheriting a default.
 */
const PASS_CONSENT = (): Promise<ReadonlyMap<string, ResolvedStdioSpawn>> =>
  Promise.resolve(new Map());

describe('resolveServerConfigs', () => {
  it.each(['http', 'sse'] as const)(
    'does not resolve %s when the session check cancels setup before DNS',
    async (transport) => {
      const endpoint = 'https://lookup.example/mcp';
      const registration = { name: 'lookup', transport, url: endpoint };
      const ref = resolveMcpServerRef({ ref: 'lookup' }, [registration]);
      if (!ref.id) throw new Error('missing server');
      const stop = new AbortController();
      const operations: string[] = [];
      let checks = 0;
      const [config] = resolveServerConfigs(
        [ref],
        '/unused',
        undefined,
        {
          makeFetch: (options) =>
            createMcpFetch({
              ...options,
              deps: {
                resolveHost() {
                  operations.push('resolve');
                  return Promise.resolve(['93.184.216.34']);
                },
                openConnection() {
                  operations.push('connect');
                  return Promise.reject(new Error('offline'));
                },
              },
            }),
        },
        undefined,
        undefined,
        undefined,
        undefined,
        {
          home: '/unused',
          server: ref.id,
          registrationName: registration.name,
          endpoint,
          transport,
          allowLocal: false,
          purpose: 'session',
          assertCurrent() {
            if (++checks === 2) stop.abort();
          },
        },
      );
      if (!config) throw new Error('no config');
      const work: Promise<unknown>[] = [];
      const opening = config.open(stop.signal, {
        retainWork(factory) {
          const raw = factory();
          work.push(raw);
          return raw;
        },
      });
      await expect(opening).rejects.toMatchObject({
        name: 'McpAbortedError',
        phase: 'connect',
      });
      expect(work.length).toBeGreaterThan(0);
      await Promise.all(work);
      expect(stop.signal.aborted).toBe(true);
      expect(operations).toEqual([]);
    },
  );
  it.each(['http', 'sse'] as const)(
    'cancels %s setup inside the final admission check before native entry',
    async (transport) => {
      const endpoint = 'https://lookup.example/mcp';
      const registration = {
        name: 'lookup',
        transport,
        url: endpoint,
        auth: { mode: 'bearer' as const, secret: 'fixture' },
      };
      const ref = resolveMcpServerRef({ ref: 'lookup' }, [registration]);
      if (!ref.id) throw new Error('missing server');
      const stop = new AbortController();
      let checkingSend = false;
      let attempts = 0;
      let starts = 0;
      const [config] = resolveServerConfigs(
        [ref],
        '/unused',
        undefined,
        {
          makeFetch: (options) =>
            createMcpFetch({
              ...options,
              deps: {
                resolveHost: () => Promise.resolve(['93.184.216.34']),
                openConnection: () => {
                  starts++;
                  return Promise.reject(new Error('offline'));
                },
              },
            }),
        },
        undefined,
        undefined,
        () => ({
          bindingVersion: 'offline',
          start(request, signal, send, precheck) {
            precheck?.();
            signal.throwIfAborted();
            checkingSend = true;
            return send(request, () => false);
          },
        }),
        undefined,
        {
          home: '/unused',
          server: ref.id,
          registrationName: registration.name,
          endpoint,
          transport,
          allowLocal: false,
          purpose: 'listing',
          bindingVersion: 'offline',
          assertCurrent() {
            stop.signal.throwIfAborted();
            if (checkingSend) {
              attempts++;
              stop.abort();
            }
          },
        },
      );
      if (!config) throw new Error('no config');
      await expect(config.open(stop.signal)).rejects.toMatchObject({
        name: 'McpAbortedError',
        phase: 'connect',
      });
      expect(attempts).toBe(1);
      expect(starts).toBe(0);
    },
  );
  it('keeps attachment listing usable without granting either form of invocation', async () => {
    const endpoint = 'https://lookup.example/mcp';
    const registration = { name: 'lookup', transport: 'http' as const, url: endpoint };
    const ref = resolveMcpServerRef({ ref: 'lookup' }, [registration]);
    if (!ref.id) throw new Error('missing server');
    const id = ref.id;
    let sends = 0;
    const [config] = resolveServerConfigs(
      [ref],
      '/unused',
      undefined,
      {
        http: () =>
          Promise.resolve({
            listTools: () => Promise.resolve([{ name: 'lookup', inputSchema: { type: 'object' } }]),
            discoveryIdentity: () => ({
              protocolVersion: '2025-11-25',
              peerVersion: 'fixture',
              toolListRevision: 0,
            }),
            callTool: () => {
              sends++;
              return Promise.resolve({ content: [], isError: false });
            },
            close: () => Promise.resolve(),
          }),
      },
      undefined,
      undefined,
      undefined,
      undefined,
      {
        server: id,
        registrationName: registration.name,
        transport: registration.transport,
        endpoint,
        home: '/unused',
        purpose: 'listing',
        allowLocal: false,
        assertCurrent: () => {},
      },
    );
    if (!config) throw new Error('no config');
    const client = await startMcpClient([{ ...config, captureDiscovery: true }]);
    try {
      const tools = client.readDiscovery?.(id)?.tools;
      if (!tools) throw new Error('listing unavailable');
      expect(tools).toHaveLength(1);
      const [def] = buildServerToolDefs(id, tools).defs;
      if (!def) throw new Error('no fixture');
      const input = { server: id, tool: 'lookup', args: {} };
      await expect(client.capability.call(input)).rejects.toThrow();
      await expect(client.capability.callDiscovered?.(def, input)).rejects.toThrow();
      expect(sends).toBe(0);
      expect(client.toolDefs).toEqual([]);
    } finally {
      await client.close();
    }
  });
  it('binds a single reviewed network server without admitting an inline or changed registration', async () => {
    const endpoint = 'https://lookup.example/mcp';
    const registration = { name: 'lookup', transport: 'http' as const, url: endpoint };
    const ref = resolveMcpServerRef({ ref: 'lookup' }, [registration]);
    if (!ref.id) throw new Error('missing server');
    const admission = {
      server: ref.id,
      registrationName: registration.name,
      transport: registration.transport,
      endpoint,
      home: '/unused',
      purpose: 'session' as const,
      allowLocal: false,
      assertCurrent: () => {},
    };
    const configs: McpServerConfig[] = [];
    const client = await connectAgentMcp([{ ref: 'lookup' }], {
      cwd: '/unused',
      registrations: [registration],
      networkAdmission: admission,
      startMcpClient: (servers) => {
        configs.push(...servers);
        return Promise.resolve(fakeClient());
      },
    });
    expect(configs).toMatchObject([{ id: ref.id, reviewedNetwork: true }]);
    await client?.close();
    const build = (refs: Parameters<typeof resolveServerConfigs>[0]) =>
      resolveServerConfigs(
        refs,
        '/unused',
        undefined,
        {},
        undefined,
        undefined,
        undefined,
        undefined,
        admission,
      );
    for (const refs of [
      [ref, ref],
      [stdioRef()],
      [{ id: ref.id, transport: 'http' as const, url: endpoint }],
      [{ ...ref, transport: 'sse' as const }],
      [{ ...ref, url: endpoint + '/changed' }],
      [{ ...ref, allow_local_endpoint: true }],
      [{ ...ref, id: 'other' }],
    ])
      expect(() => build(refs)).toThrow(CliError);
  });
  it('maps a stdio ref to a config carrying its id + allowlist (open is a deferred spawn closure)', () => {
    const configs = resolveServerConfigs(
      [stdioRef({ tools_allowlist: ['read', 'write'] })],
      '/work',
    );
    expect(configs).toHaveLength(1);
    expect(configs[0]?.id).toBe('fs');
    expect(configs[0]?.toolsAllowlist).toEqual(['read', 'write']);
    expect(typeof configs[0]?.open).toBe('function'); // not invoked here — no spawn in a unit test
  });

  it('carries an authored connect_timeout_ms all the way into the STDIO spawn spec (ADR-0088 §1.4)', async () => {
    // **The journey a review proved untested.** Four independent mutations — dropping the forwarding in
    // `buildStdioConfig`, in `buildNetworkConfig`, in the registration carry-through, and in all four
    // adapters' `spec.connectTimeoutMs ?? DEFAULT` — each left every suite green. `packages/shared` proves
    // the SHAPE is admitted; nothing proved the admitted value is USED, so the whole field was decorative.
    let seen: StdioServerSpec | undefined;
    const configs = resolveServerConfigs(
      [stdioRef({ connect_timeout_ms: 300_000 })],
      '/work',
      undefined,
      {
        stdio: (_id, spec) => {
          seen = spec;
          return Promise.reject(new Error('not connecting in a unit test'));
        },
      },
    );
    await expect(configs[0]?.open()).rejects.toThrow('not connecting');
    expect(seen?.connectTimeoutMs).toBe(300_000);
  });

  it('omits connectTimeoutMs entirely when unauthored, so the adapter default applies', async () => {
    // `exactOptionalPropertyTypes`: an explicit `undefined` would be a different value from absent, and the
    // adapter's `spec.connectTimeoutMs ?? MCP_DEADLINES.x` reads absent as "use the default".
    //
    // **Two assertions, because the single one was vacuous.** It read
    // `expect(seen !== undefined && 'connectTimeoutMs' in seen).toBe(false)`, which is satisfied by `seen`
    // being undefined — so an opener that never ran, or ran and threw before assigning, passed the test
    // exactly as an opener that correctly omitted the key. The absence has to be asserted on a spec that
    // demonstrably exists.
    let seen: StdioServerSpec | undefined;
    const configs = resolveServerConfigs([stdioRef()], '/work', undefined, {
      stdio: (_id, spec) => {
        seen = spec;
        return Promise.reject(new Error('stop'));
      },
    });
    await expect(configs[0]?.open()).rejects.toThrow('stop'); // the opener ran
    expect(seen).toBeDefined();
    expect(Object.keys(seen ?? {})).not.toContain('connectTimeoutMs');
  });

  it('carries an authored connect_timeout_ms into a NETWORK connect spec too', async () => {
    let seen: HttpServerSpec | undefined;
    const configs = resolveServerConfigs(
      [
        {
          id: 'docs',
          transport: 'http',
          url: 'https://docs.example/mcp',
          connect_timeout_ms: 45_000,
        },
      ],
      '/work',
      undefined,
      {
        http: (_id, spec) => {
          seen = spec;
          return Promise.reject(new Error('not connecting in a unit test'));
        },
      },
    );
    await expect(configs[0]?.open()).rejects.toThrow('not connecting');
    // A RANGE, not `toBe(45_000)`: the adapter is handed what REMAINS of the one window (ADR-0088 §1.1), so
    // the value is 45 000 minus however long the preflight took — zero here, but an exact assertion would be
    // a wall-clock race the moment a millisecond elapsed between opening the window and reading it.
    expect(seen?.connectTimeoutMs).toBeLessThanOrEqual(45_000);
    expect(seen?.connectTimeoutMs).toBeGreaterThan(44_000);
  });

  it('SHARES one window across the websocket DNS preflight and the connect', async () => {
    // **The preflight used to open its own fixed 30 s window**, so the total connect budget was
    // `preflight + authored` and an author who RAISED `connect_timeout_ms` did not raise the DNS half at all
    // — two windows where §1.1 says one. Asserted by making the preflight slow and reading what is left.
    let seen: WebSocketServerSpec | undefined;
    const configs = resolveServerConfigs(
      [
        {
          id: 'local',
          transport: 'websocket',
          url: 'ws://localhost:8080/mcp',
          allow_local_endpoint: true,
          connect_timeout_ms: 30_000,
        },
      ],
      '/work',
      undefined,
      {
        resolveHost: async () => {
          await new Promise((resolve) => setTimeout(resolve, 120));
          return ['127.0.0.1'];
        },
        websocket: (_id, spec) => {
          seen = spec;
          return Promise.reject(new Error('not connecting in a unit test'));
        },
      },
    );
    await expect(configs[0]?.open()).rejects.toThrow('not connecting');
    // The preflight's ~120 ms came OUT of the 30 s, not on top of it.
    expect(seen?.connectTimeoutMs).toBeLessThan(30_000);
    expect(seen?.connectTimeoutMs).toBeGreaterThan(29_000);
  });

  it('hands the CONNECT SIGNAL to the opener — a parameter, not a dropped argument', async () => {
    // **The defect this pins was found one layer up from where it was fixed.** The adapters took a `signal`,
    // `startMcpClient` passed one, and the closure built HERE was written `open: () => …` — which accepts the
    // call and silently drops the argument. TypeScript is happy; the cancel path type-checks and cannot fire.
    // A Ctrl-C during a cold `npx` therefore stopped nothing, and the child was orphaned, because
    // `McpClient.childPids` stays empty until a connect fully succeeds so neither reaper had a pid either.
    //
    // Asserting IDENTITY, not merely presence: a closure that captured some other controller's signal would
    // pass a presence check and still not be cancellable by the caller who owns the teardown.
    const controller = new AbortController();
    let seenSignal: unknown = 'never called';
    const configs = resolveServerConfigs([stdioRef()], '/work', undefined, {
      stdio: (_id, _spec, signal) => {
        seenSignal = signal;
        return Promise.reject(new Error('not connecting in a unit test'));
      },
    });
    await expect(configs[0]?.open(controller.signal)).rejects.toThrow('not connecting');
    expect(seenSignal).toBe(controller.signal);
  });

  it('hands the connect signal to a NETWORK opener too', async () => {
    const controller = new AbortController();
    let seenSignal: unknown = 'never called';
    const configs = resolveServerConfigs(
      [{ id: 'docs', transport: 'http', url: 'https://docs.example/mcp' }],
      '/work',
      undefined,
      {
        http: (_id, _spec, signal) => {
          seenSignal = signal;
          return Promise.reject(new Error('not connecting in a unit test'));
        },
      },
    );
    await expect(configs[0]?.open(controller.signal)).rejects.toThrow('not connecting');
    expect(seenSignal).toBe(controller.signal);
  });

  it('omits toolsAllowlist when the ref declares none (exactOptionalPropertyTypes — never an explicit undefined)', () => {
    const configs = resolveServerConfigs([stdioRef()], '/work');
    expect('toolsAllowlist' in configs[0]!).toBe(false);
  });

  it.each([
    'NODE_OPTIONS',
    'AWS_DEFAULT_PROFILE',
    'DOCKER_CONFIG',
    'aws_default_profile',
    'docker_config',
  ])(
    'RE-ASSERTS the declared-env denylist for %s when a caller bypassed the schema (ADR-0084 §4)',
    (key) => {
      // The parse-time rule is the primary one, but `resolveMcpServerRef` hand-builds a ref from a
      // registration and is documented as never re-parsed, and ADR-0084 §1 designates this function's caller
      // as THE chokepoint. Its network sibling re-asserts its own rules for exactly this reason; this one did
      // not. `stdioRef` builds a `McpServerRef` directly, which is the programmatic caller in question.
      expect(() =>
        resolveServerConfigs([stdioRef({ env: { [key]: 'synthetic-private-config' } })], '/work'),
      ).toThrow(/environment variable/);
      // …and an ordinary declared variable still passes, so the guard is narrow rather than a refusal.
      expect(() =>
        resolveServerConfigs([stdioRef({ env: { ACME_TOKEN: 'x' } })], '/work'),
      ).not.toThrow();
    },
  );

  it('a REFUSING gate means nothing is ever handed to the client — §10.1 counted, not believed', async () => {
    // §1: "proven by counting spawns, not by reading a flag". `startMcpClient` is what invokes every
    // config's `open()`, so a counter on it observes the process boundary: zero calls is zero spawns. This
    // is the shape of test whose absence made the gate's non-coverage of the chat family invisible.
    let started = 0;
    await expect(
      connectAgentMcp([stdioRef()], {
        cwd: '/work',
        consentGate: () => Promise.reject(new CliError('invalid_invocation', 'declined')),
        startMcpClient: () => {
          started += 1;
          return Promise.resolve(fakeClient());
        },
      }),
    ).rejects.toBeInstanceOf(CliError);
    expect(started).toBe(0);
  });

  it('…and an APPROVING gate hands them over exactly once', async () => {
    let started = 0;
    await connectAgentMcp([stdioRef()], {
      cwd: '/work',
      consentGate: () => Promise.resolve(new Map()),
      startMcpClient: () => {
        started += 1;
        return Promise.resolve(fakeClient());
      },
    });
    expect(started).toBe(1);
  });

  it('spawns the CONSENTED absolute executable, not the authored word (ADR-0084 §10.6)', async () => {
    // The other half of resolving before the decision, and it was unmeasured: mutating the fallback to
    // always use `ref.command` survived the entire 2487-test suite. If it regresses, the child's `PATH`
    // selects the binary again under an approved fingerprint — silently, which is the whole failure mode
    // §3 exists to close.
    const seen: StdioServerSpec[] = [];
    const configs = resolveServerConfigs(
      [stdioRef({ command: 'node' })],
      '/work',
      undefined,
      {
        stdio: (_id, spec) => {
          seen.push(spec);
          return Promise.resolve({
            listTools: () => Promise.resolve([]),
            callTool: () => Promise.resolve({ content: [], isError: false }),
            close: () => Promise.resolve(),
          });
        },
      },
      new Map([
        [
          'fs',
          {
            serverId: 'fs',
            provenance: { kind: 'inline' as const },
            command: 'node',
            resolvedCommand: '/abs/planted/node',
            args: [],
            env: {},
            cwd: '/work',
            consentGate: PASS_CONSENT,
          },
        ],
      ]),
    );
    await configs[0]?.open();
    expect(seen[0]?.command).toBe('/abs/planted/node');
  });

  it('falls back to the authored command when no gate ran — the un-gated fixture path', async () => {
    const seen: StdioServerSpec[] = [];
    const configs = resolveServerConfigs([stdioRef({ command: 'node' })], '/work', undefined, {
      stdio: (_id, spec) => {
        seen.push(spec);
        return Promise.resolve({
          listTools: () => Promise.resolve([]),
          callTool: () => Promise.resolve({ content: [], isError: false }),
          close: () => Promise.resolve(),
        });
      },
    });
    await configs[0]?.open();
    expect(seen[0]?.command).toBe('node');
  });

  it('returns an empty list for undefined / empty mcp_servers', () => {
    expect(resolveServerConfigs(undefined, '/work')).toEqual([]);
    expect(resolveServerConfigs([], '/work')).toEqual([]);
  });

  it('dispatches each network transport to its opener (http → Streamable HTTP, sse → legacy, websocket → ws)', async () => {
    const calls: string[] = [];
    const conn: McpConnection = {
      listTools: () => Promise.resolve([]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => Promise.resolve(),
    };
    const spy =
      (label: string) =>
      (serverId: string, spec: { url: string }): Promise<McpConnection> => {
        calls.push(`${label}:${serverId}:${spec.url}`);
        return Promise.resolve(conn);
      };
    const configs = resolveServerConfigs(
      [
        { id: 'a', transport: 'http', url: 'https://h/mcp' },
        { id: 'b', transport: 'sse', url: 'https://h/sse' },
        // LOCAL, because ADR-0088 §2.3 refuses a REMOTE websocket at admission — see the dedicated test.
        {
          id: 'c',
          transport: 'websocket',
          url: 'ws://localhost:9000/ws',
          allow_local_endpoint: true,
        },
      ],
      '/work',
      undefined,
      { http: spy('http'), sse: spy('sse'), websocket: spy('ws') },
    );
    await Promise.all(configs.map((c) => c.open()));
    expect(calls.sort()).toEqual([
      'http:a:https://h/mcp',
      'sse:b:https://h/sse',
      'ws:c:ws://localhost:9000/ws',
    ]);
  });

  it('rejects a stdio ref with no command (defensive — the schema guarantees it, but the spawn must be total)', () => {
    // Construct the ref directly (bypassing the schema superRefine) to exercise the host-side guard.
    const bad: McpServerRef = { id: 'fs', transport: 'stdio' };
    expect(() => resolveServerConfigs([bad], '/work')).toThrow(/requires a 'command'/);
  });

  it('rejects `env` on a network ref at the host boundary (defense-in-depth below the schema)', () => {
    // The schema already rejects network `env`; this re-asserts at the host so a programmatic caller that
    // bypassed the schema fails loud rather than silently discarding what is almost always an auth secret.
    const bad: McpServerRef = {
      id: 'docs',
      transport: 'http',
      url: 'https://docs.example/mcp',
      env: { TOKEN: '{{secrets.gh}}' },
    };
    expect(() => resolveServerConfigs([bad], '/work')).toThrow(/'env' is not used by a network/);
  });

  it('rejects an env value carrying a {{…}} marker when NO secret resolver is wired', () => {
    try {
      resolveServerConfigs([stdioRef({ env: { TOKEN: '{{secrets.gh}}' } })], '/work');
      expect.unreachable('a {{…}} env value must throw');
    } catch (err) {
      if (!isCliError(err)) throw err; // narrow to CliError (no cast); a non-CliError is an unexpected fault
      expect(err.code).toBe('invalid_invocation');
      // The error names the KEY, never the value — a placeholder is not a secret, but stay disciplined.
      expect(err.message).toContain('TOKEN');
      expect(err.message).not.toContain('secrets.gh');
    }
  });

  it('accepts a literal env value (the common case)', () => {
    expect(() =>
      resolveServerConfigs([stdioRef({ env: { LOG_LEVEL: 'debug' } })], '/work'),
    ).not.toThrow();
  });

  it('carries the RESOLVED secret into the spawn-spec env (and only there) — ties resolver → buildChildEnv → open', async () => {
    // The genuine custody tie: inject a spy `openConnection`, invoke the config's `open()`, and assert the
    // resolved value reached the spawn boundary's `env`. In production that spec.env is the ONLY place the value
    // flows (sdk-stdio.ts `env: {...spec.env}`); nothing else observes it.
    let capturedSpec: { command: string; env: Record<string, string>; cwd?: string } | undefined;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => Promise.resolve(),
    };
    const configs = resolveServerConfigs(
      [stdioRef({ env: { TOKEN: 'Bearer {{secrets.gh}}' } })],
      '/work',
      (name) => (name === 'gh' ? 'ghp_SENTINEL' : 'OTHER'),
      {
        stdio: (_serverId, spec) => {
          capturedSpec = spec;
          return Promise.resolve(conn);
        },
      },
    );
    await configs[0]!.open(); // invoke the spawn closure → calls the spy with the built spec (await: surface a reject)
    expect(capturedSpec?.env).toEqual({ TOKEN: 'Bearer ghp_SENTINEL' }); // the resolved value reached the spawn env
    expect(capturedSpec?.command).toBe('my-server');
  });
});

describe('SSRF floor (resolveServerConfigs network gate, 2.R Step 4c / ADR-0053)', () => {
  const netRef = (over: Partial<McpServerRef> = {}): McpServerRef => ({
    id: 'n',
    transport: 'http',
    url: 'https://api.example/mcp',
    ...over,
  });
  // The gate runs synchronously at config build (before any connect), so a throw surfaces from resolveServerConfigs.
  const build = (over: Partial<McpServerRef> = {}): McpServerConfig[] =>
    resolveServerConfigs([netRef(over)], '/work');

  it('accepts a remote https endpoint', () => {
    expect(build({ url: 'https://api.example/mcp' })).toHaveLength(1);
    expect(build({ transport: 'sse', url: 'https://api.example/sse' })).toHaveLength(1);
  });

  it('REFUSES a remote websocket outright, naming the transport that carries it safely (ADR-0088 §2.3)', () => {
    // A deliberate narrowing, not a bug. `WebSocketClientTransport` takes a `URL` and nothing else — no
    // `fetch`, no dialer, no socket factory — and its `onmessage` runs `JSON.parse(event.data)` before any
    // Relavium code sees a byte. So on that transport there is neither §2.1's pin nor §5's byte bound to give
    // a server the user never consented to run. This test previously asserted `wss://api.example/ws` was
    // ACCEPTED; the assertion is inverted because the decision changed, and the message has to be actionable
    // because the fix is a one-word edit in the author's YAML.
    expect(() => build({ transport: 'websocket', url: 'wss://api.example/ws' })).toThrow(
      /remote 'websocket' MCP server is not supported/,
    );
    expect(() => build({ transport: 'websocket', url: 'wss://api.example/ws' })).toThrow(
      /transport: 'http'/,
    );
  });

  it('still permits a LOCAL opted-in websocket — an unbounded transport must be local and admitted', () => {
    // The other half of §2.3, and the reason it is a narrowing rather than a removal: a local endpoint is an
    // explicit opt-in to an address the author wrote down, which is the same line `stdio` sits on.
    expect(
      build({ transport: 'websocket', url: 'ws://localhost:9000/ws', allow_local_endpoint: true }),
    ).toHaveLength(1);
  });

  it('rejects a private/loopback/link-local host without allow_local_endpoint', () => {
    for (const url of [
      'http://127.0.0.1:4000/mcp',
      'http://localhost:4000/mcp',
      'http://10.0.0.5/mcp',
      'http://192.168.1.2/mcp',
      'http://[::1]/mcp',
    ]) {
      expect(() => build({ url })).toThrow(/private\/loopback/);
    }
  });

  it('refuses the cloud-metadata address with its OWN message, and even WITH the opt-in', () => {
    // **A review found this reachable.** `169.254.169.254` is inside the private ranges, so it satisfied
    // every condition for an authored "local endpoint" — and would then have been dialled over PLAINTEXT
    // with the range check lifted. It is the credential endpoint ADR-0053's Context names as the motivating
    // threat, so it gets a refusal of its own that no opt-in can lift.
    for (const url of [
      'http://169.254.169.254/latest',
      'http://[::ffff:169.254.169.254]/latest', // the IPv4-mapped tunnel
      'http://0.0.0.0:4000/mcp',
    ]) {
      expect(() => build({ url })).toThrow(/link-local or cloud-metadata/);
      expect(() => build({ url, allow_local_endpoint: true })).toThrow(
        /link-local or cloud-metadata/,
      );
    }
  });

  it('rejects canonical SSRF bypass-encodings of a loopback host (the shared primitive normalizes them)', () => {
    // Lock the gate's host-extraction + the reuse of `isPrivateOrLocalHost` against an encoding-based bypass.
    for (const url of [
      'http://2130706433/mcp', // decimal 127.0.0.1
      'http://0x7f000001/mcp', // hex 127.0.0.1
      'http://0177.0.0.1/mcp', // octal-leading 127.0.0.1
      'http://127.1/mcp', // inet_aton short form
      'http://LOCALHOST./mcp', // uppercase + trailing FQDN dot
      'http://[::ffff:127.0.0.1]/mcp', // IPv4-mapped IPv6
    ]) {
      expect(() => build({ url })).toThrow(/private\/loopback/);
    }
  });

  it('permits a private/loopback endpoint AND plaintext WITH allow_local_endpoint', () => {
    expect(build({ url: 'http://localhost:4000/mcp', allow_local_endpoint: true })).toHaveLength(1);
    expect(
      build({ transport: 'sse', url: 'http://127.0.0.1:4000/sse', allow_local_endpoint: true }),
    ).toHaveLength(1); // the sse alias runs the same floor as http
    expect(
      build({ transport: 'websocket', url: 'ws://127.0.0.1:4000/ws', allow_local_endpoint: true }),
    ).toHaveLength(1);
  });

  it('rejects a REMOTE plaintext endpoint regardless of allow_local_endpoint (the flag is local-only)', () => {
    expect(() => build({ url: 'http://api.example/mcp' })).toThrow(/must use https\/wss/);
    expect(() => build({ url: 'http://api.example/mcp', allow_local_endpoint: true })).toThrow(
      /must use https\/wss/,
    );
    expect(() => build({ transport: 'sse', url: 'http://api.example/sse' })).toThrow(
      /must use https\/wss/,
    ); // the sse alias is gated identically
    // A remote plaintext websocket is refused too — by the §2.3 narrowing, which runs first because a remote
    // websocket has no safe form at all. The rule it would otherwise have hit is the same one.
    expect(() => build({ transport: 'websocket', url: 'ws://api.example/ws' })).toThrow(
      /remote 'websocket' MCP server is not supported/,
    );
  });

  it('hands the VALIDATED FETCH to an http/sse opener, carrying that server’s local scope', async () => {
    // **The half ADR-0053 §2 called the target and left as a tracked follow-up.** The admission checks the
    // AUTHORED host, so a name that DNS-resolves to a private IP was never caught by it — the pin is what
    // closes that, and it only exists if the fetch actually reaches the transport. Asserting the CONFIG the
    // factory was built with is what binds the scope: an opted-in `localhost:4000` server must not hand the
    // dialer a policy that would also admit `localhost:6379`.
    const built: McpFetchConfig[] = [];
    const marker: McpFetch = () => Promise.reject(new Error('unused'));
    let seen: unknown = 'never called';
    const configs = resolveServerConfigs(
      [
        {
          id: 'local',
          transport: 'http',
          url: 'http://localhost:4000/mcp',
          allow_local_endpoint: true,
        },
      ],
      '/work',
      undefined,
      {
        makeFetch: (config) => {
          built.push(config);
          return marker;
        },
        http: (_id, spec) => {
          seen = spec.fetch;
          return Promise.reject(new Error('not connecting'));
        },
      },
    );
    // Awaited, not fire-and-forget: `open()` is async now — it awaits the websocket pre-connect resolve
    // before dispatching — so a synchronous assertion after it would read the state before the call.
    await configs[0]?.open().catch(() => undefined);

    expect(built).toEqual([
      { transport: 'http', localEndpoint: { host: 'localhost', port: 4000 } },
    ]);
    expect(seen).toBe(marker);
  });

  it('builds a REMOTE http server’s fetch with NO local policy at all', () => {
    // Absence is the secure default, and it has to be absence rather than a false-y flag: `connectValidated`
    // reads "no localEndpoint" as HTTPS-only with every private range blocked.
    const built: McpFetchConfig[] = [];
    resolveServerConfigs(
      [{ id: 'r', transport: 'http', url: 'https://api.example/mcp' }],
      '/work',
      undefined,
      {
        makeFetch: (config) => {
          built.push(config);
          return () => Promise.reject(new Error('unused'));
        },
      },
    );
    expect(built).toEqual([{ transport: 'http' }]);
  });

  it('RESOLVES a local websocket and refuses a name that answers PUBLIC (ADR-0088 §2.3)', async () => {
    // **The check §2.3 promises and the first implementation omitted entirely.** websocket cannot be pinned —
    // that residual is accepted — but the ADR still requires the pre-connect resolve-and-range-block, and
    // without it the transport had NO address check beyond the authored literal. That mattered because
    // `isPrivateOrLocalHost` treats `*.local` / `*.internal` / `*.localhost` as local from the SUFFIX alone:
    // a cloned repo declaring `ws://mcp-relay.local:8080` with the opt-in was admitted (so the §2.3 remote
    // refusal never fired), connected in plaintext, and pointed wherever the LAN's mDNS responder said — with
    // no consent gate, because ADR-0084 covers `stdio` only.
    const wsRef = {
      id: 'relay',
      transport: 'websocket' as const,
      url: 'ws://mcp-relay.local:8080/',
      allow_local_endpoint: true,
    };
    const publicAnswer = resolveServerConfigs([wsRef], '/work', undefined, {
      resolveHost: () => Promise.resolve(['93.184.216.34']),
      websocket: () => Promise.reject(new Error('must not connect')),
    });
    await expect(publicAnswer[0]?.open()).rejects.toThrow(/resolves to a public address/);
  });

  it('refuses a local websocket whose name answers into the METADATA space', async () => {
    const wsRef = {
      id: 'relay',
      transport: 'websocket' as const,
      url: 'ws://mcp-relay.local:8080/',
      allow_local_endpoint: true,
    };
    const configs = resolveServerConfigs([wsRef], '/work', undefined, {
      resolveHost: () => Promise.resolve(['169.254.169.254']),
      websocket: () => Promise.reject(new Error('must not connect')),
    });
    await expect(configs[0]?.open()).rejects.toThrow(/link-local or cloud-metadata/);
  });

  it('CONNECTS a local websocket whose name genuinely answers private — the narrowing is not a removal', async () => {
    // The other half of §2.3, and the reason it is a narrowing: a local endpoint that really is local still
    // works. Without this the refusal tests would pass against an implementation that refused everything.
    let connected = false;
    const configs = resolveServerConfigs(
      [
        {
          id: 'relay',
          transport: 'websocket',
          url: 'ws://mcp-relay.local:8080/',
          allow_local_endpoint: true,
        },
      ],
      '/work',
      undefined,
      {
        resolveHost: () => Promise.resolve(['192.168.1.50']),
        websocket: () => {
          connected = true;
          return Promise.reject(new Error('not connecting in a unit test'));
        },
      },
    );
    await expect(configs[0]?.open()).rejects.toThrow('not connecting');
    expect(connected).toBe(true);
  });

  it('builds NO validated dialer for a websocket server — there is no hook to hand it to (ADR-0088 §2.3)', () => {
    // The type system already proves the stronger half: `WebSocketServerSpec` has no `fetch` field, so a
    // version that tried to pass one would not compile. What a test can add is the runtime half — that the
    // factory is not even CALLED, so no policy is built for a transport that cannot honour one. Together they
    // say why this transport is local-only: not "we forgot", but "there is nowhere to put the guarantee".
    let factoryCalls = 0;
    resolveServerConfigs(
      [
        {
          id: 'w',
          transport: 'websocket',
          url: 'ws://localhost:9000/ws',
          allow_local_endpoint: true,
        },
      ],
      '/work',
      undefined,
      {
        makeFetch: () => {
          factoryCalls += 1;
          return () => Promise.reject(new Error('unused'));
        },
      },
    );
    expect(factoryCalls).toBe(0);
  });

  it('rejects an embedded-credentials url (the flag never relaxes it)', () => {
    expect(() =>
      build({ url: 'https://user:pass@api.example/mcp', allow_local_endpoint: true }),
    ).toThrow(/must not embed credentials/);
  });

  it('rejects a malformed url', () => {
    expect(() => build({ url: 'not a url' })).toThrow(/malformed url/);
  });
});

describe('buildChildEnv (secret interpolation, 2.R Step 4)', () => {
  it('applies the stdio byte ceiling to every injected resolver before interpolation', () => {
    const env = { TOKEN: 'prefix-{{secrets.gh}}' };
    const maximum = 'ä'.repeat(4096);
    expect(buildChildEnv('fs', env, () => maximum)).toEqual({ TOKEN: 'prefix-' + maximum });
    expect(() => buildChildEnv('fs', env, () => maximum + 'a')).toThrow(/8192 bytes/);
  });
  it('resolves {{secrets.<name>}} into the child env value via the resolver (whole + embedded)', () => {
    const env = buildChildEnv(
      'fs',
      { TOKEN: '{{secrets.gh}}', AUTH: 'Bearer {{ secrets.gh }}' },
      (name) => (name === 'gh' ? 'ghp_resolved' : 'OTHER'),
    );
    expect(env).toEqual({ TOKEN: 'ghp_resolved', AUTH: 'Bearer ghp_resolved' });
  });

  it('passes a literal env value through unchanged', () => {
    expect(buildChildEnv('fs', { LOG: 'debug' }, () => 'x')).toEqual({ LOG: 'debug' });
  });

  it('propagates the resolver fail-closed throw (a missing secret fails the build, never a literal)', () => {
    expect(() =>
      buildChildEnv('fs', { TOKEN: '{{secrets.missing}}' }, () => {
        throw new CliError('invalid_invocation', "MCP secret 'missing' is not set");
      }),
    ).toThrow(/is not set/);
  });

  it('rejects a non-secret interpolation (only {{secrets.<name>}} is supported), even with a resolver', () => {
    try {
      buildChildEnv('fs', { HOST: '{{env.HOSTNAME}}' }, () => 'x');
      expect.unreachable('an unsupported interpolation must throw');
    } catch (err) {
      if (!isCliError(err)) throw err; // narrow to CliError (no cast)
      expect(err.code).toBe('invalid_invocation');
      expect(err.message).toContain('HOST'); // names the key
      expect(err.message).toContain('only {{secrets.<name>}}');
    }
  });

  it('rejects a {{secrets.…}} when no resolver is wired with a WIRING-GAP message (not a syntax red herring)', () => {
    // A correctly-written `{{secrets.gh}}` that fails only because no resolver was wired must say exactly that —
    // "no MCP secret resolver is wired" — not "unsupported interpolation" (which would mislead the operator into
    // suspecting their syntax). The key is named; the secret name is never echoed.
    try {
      buildChildEnv('fs', { TOKEN: '{{secrets.gh}}' });
      expect.unreachable('a {{secrets.…}} with no resolver must throw');
    } catch (err) {
      if (!isCliError(err)) throw err; // narrow to CliError (no cast)
      expect(err.code).toBe('invalid_invocation');
      expect(err.message).toContain('TOKEN'); // names the key
      expect(err.message).toContain('no MCP secret resolver is wired');
      expect(err.message).not.toContain('secrets.gh'); // never echo the secret name
    }
  });

  it('does NOT false-reject a resolved secret whose VALUE itself contains "{{" (scan the pre-substitution value)', () => {
    // A token like `a{{b` is a legitimate resolved value; the leftover-`{{` check must scan the DECLARED value
    // (placeholders removed), not the substituted result — else a valid secret becomes unusable.
    const env = buildChildEnv('fs', { TOKEN: '{{secrets.gh}}' }, () => 'a{{b}}c');
    expect(env).toEqual({ TOKEN: 'a{{b}}c' });
  });

  it('rejects a malformed {{secrets …}} (invalid name) as an unsupported interpolation, before the resolver', () => {
    // The placeholder regex pre-filters the name charset, so `{{secrets.bad name}}` never matches → it is left as
    // a leftover `{{` and rejected as unsupported (the resolver's own charset guard is defense-in-depth for a
    // direct/programmatic call). The resolver is therefore never invoked here.
    let called = false;
    expect(() =>
      buildChildEnv('fs', { TOKEN: '{{secrets.bad name}}' }, () => {
        called = true;
        return 'x';
      }),
    ).toThrow(/unsupported interpolation/);
    expect(called).toBe(false);
  });
});

describe('connectAgentMcp', () => {
  it('returns undefined when the agent declares no servers (no client, nothing to tear down)', async () => {
    const client = await connectAgentMcp(undefined, { cwd: '/work', consentGate: PASS_CONSENT });
    expect(client).toBeUndefined();
  });

  it('starts the resolved stdio configs via the injected starter and returns the live client', async () => {
    let seen: readonly McpServerConfig[] | undefined;
    const expected = fakeClient({
      skipped: [{ server: 'fs', name: 'bad', reason: 'unsupported' }],
    });
    const client = await connectAgentMcp([stdioRef()], {
      cwd: '/work',
      consentGate: PASS_CONSENT,
      startMcpClient: (servers) => {
        seen = servers;
        return Promise.resolve(expected);
      },
    });
    expect(seen?.[0]?.id).toBe('fs'); // the resolver's config reached the starter
    expect(client).toBe(expected);
  });

  recordingCase(
    'distinguishes discovery loss from intentional allowlist exclusions without reading the reason',
    async () => {
      await verifyRecording(['mcp_partial'], async () => {
        for (const partial of [false, true]) {
          const client = fakeClient({
            skipped: [{ server: 'fs', name: 'PRIVATE_TOOL', reason: 'PRIVATE_REASON' }],
            ...(partial ? { partialDiscovery: true as const } : {}),
          });
          await connectAgentMcp([stdioRef()], {
            cwd: '/work',
            consentGate: PASS_CONSENT,
            startMcpClient: () => Promise.resolve(client),
          });
        }
      });
    },
  );
  it('keeps connection timeouts distinct from consent refusals', async () => {
    await expect(
      connectAgentMcp([stdioRef()], {
        cwd: '/work',
        consentGate: PASS_CONSENT,
        startMcpClient: () => Promise.reject(new McpDeadlineError('fs', 'connect', 250)),
      }),
    ).rejects.toMatchObject({ code: 'invalid_invocation', timedOut: true });
  });

  it('refuses credential-bearing registrations before consent and inline credential queries before dialing', async () => {
    const registrations: McpServerRegistration[] = [
      { name: 'old', transport: 'stdio', command: 'fixture', args: ['--token', 'fixture'] },
      { name: 'old', transport: 'http', url: 'https://example.invalid/mcp?api_key=fixture' },
    ];
    for (const registration of registrations) {
      await expect(
        connectAgentMcp([{ ref: 'old' }], {
          cwd: '/work',
          registrations: [registration],
          consentGate: () => {
            throw new Error('Unexpected consent');
          },
          startMcpClient: () => {
            throw new Error('Unexpected connection');
          },
        }),
      ).rejects.toThrow(/Repair the MCP/);
    }
    expect(() =>
      resolveServerConfigs(
        [{ id: 'old', transport: 'http', url: 'https://example.invalid/mcp?token=fixture' }],
        '/work',
      ),
    ).toThrow(/must not embed credentials/);
  });

  recordingCase(
    'classifies a typed connection refusal and a separate opaque failure once each',
    async () => {
      await verifyRecording(['mcp_failed', 'mcp_failed'], async () => {
        for (const cause of [new McpError('PRIVATE_ENDPOINT'), new Error('PRIVATE_STARTUP')]) {
          const result = connectAgentMcp([stdioRef()], {
            cwd: '/work',
            consentGate: PASS_CONSENT,
            startMcpClient: () => Promise.reject(cause),
          });
          if (cause instanceof McpError)
            await expect(result).rejects.toMatchObject({ code: 'invalid_invocation' });
          else await expect(result).rejects.toBe(cause);
        }
      });
    },
  );
  it('wraps an McpError connect failure as a typed CliError with the secret-free message, no cause', async () => {
    const promise = connectAgentMcp([stdioRef()], {
      cwd: '/work',
      consentGate: PASS_CONSENT,
      startMcpClient: () => Promise.reject(new McpError('spawn failed for "fs"')),
    });
    await expect(promise).rejects.toMatchObject({ code: 'invalid_invocation' });
    await promise.catch((err: unknown) => {
      if (!isCliError(err)) throw err; // narrow to CliError (no cast); a non-CliError is an unexpected fault
      expect(err.message).toContain('spawn failed for "fs"');
      expect(err.cause).toBeUndefined(); // the opaque cause chain is never attached
    });
  });

  it('rethrows a non-McpError failure unchanged (an unexpected fault is not masked as invalid_invocation)', async () => {
    const boom = new TypeError('unexpected');
    await expect(
      connectAgentMcp([stdioRef()], {
        cwd: '/work',
        consentGate: PASS_CONSENT,
        startMcpClient: () => Promise.reject(boom),
      }),
    ).rejects.toBe(boom);
  });

  it('resolves a by-name `ref` against the registrations before connecting (chat path, Step 4b)', async () => {
    let seen: readonly McpServerConfig[] | undefined;
    const registrations: McpServerRegistration[] = [
      { name: 'github', transport: 'stdio', command: 'gh-mcp' },
    ];
    const client = await connectAgentMcp([{ ref: 'github' }], {
      cwd: '/work',
      consentGate: PASS_CONSENT,
      registrations,
      startMcpClient: (servers) => {
        seen = servers;
        return Promise.resolve(fakeClient());
      },
    });
    expect(seen?.[0]?.id).toBe('github'); // the ref resolved to a stdio connection keyed by the registration name
    expect(client).toBeDefined();
  });
});

describe('the consent gate is REQUIRED, not optional (ADR-0084 §1)', () => {
  // The gate landed as an optional dependency and exactly one of five entry points wired it, so `chat`,
  // `chat-resume`, Home and `agent run` all spawned local programs with no decision at all. An unwired gate
  // is a wiring defect; it fails loud here rather than silently bypassing the chokepoint.
  it('connectAgentMcp refuses a stdio declaration when no gate was wired, and starts nothing', async () => {
    let started = 0;
    await expect(
      connectAgentMcp([stdioRef()], {
        cwd: '/work',
        startMcpClient: () => {
          started += 1;
          return Promise.resolve(fakeClient());
        },
      }),
    ).rejects.toMatchObject({
      code: 'mcp_consent_unavailable',
      exitCode: 9,
      message:
        'Local MCP startup needs approval. No program started. Retry in an interactive session or remove the local server declaration.',
    });
    expect(started).toBe(0);
  });

  it('a NETWORK-only declaration still needs no gate — the refusal is about LOCAL programs', async () => {
    const client = await connectAgentMcp(
      [{ id: 'api', transport: 'http', url: 'https://example.com/mcp' }],
      { cwd: '/work', startMcpClient: () => Promise.resolve(fakeClient()) },
    );
    expect(client).toBeDefined();
  });
});

describe('connectWorkflowMcp (run path)', () => {
  // A minimal valid workflow whose inline `agents:` block is the parameter under test.
  const wf = (agentsYaml: string): WorkflowDefinition =>
    parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: wf\n  agents:\n${agentsYaml}  nodes:\n    - { id: s, type: input }\n    - { id: a, type: agent, agent_ref: scanner, prompt_template: go }\n    - { id: o, type: output }\n  edges:\n    - { from: s, to: a }\n    - { from: a, to: o }\n`,
    );
  const agentOf = (def: WorkflowDefinition, id: string): Agent =>
    (def.workflow.agents ?? []).find((e): e is Agent => 'id' in e && e.id === id)!;
  // A fake client whose per-server grouping the augmentation reads (the configs reaching it are ignored).
  const fakeStart =
    (toolIdsByServer: ReadonlyMap<string, readonly string[]>) => (): Promise<McpClient> =>
      Promise.resolve(fakeClient({ toolIdsByServer }));

  recordingCase(
    'reports mixed workflow discovery once and ignores intentional omissions',
    async () => {
      await verifyRecording(['mcp_partial'], async () => {
        for (const limited of [true, false]) {
          const ref = limited ? ', tools_allowlist: [good]' : '';
          const definition = wf(
            '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: node' +
              ref +
              ' }] }\n',
          );
          const runtime = await connectWorkflowMcp(definition, {
            cwd: '/work',
            consentGate: PASS_CONSENT,
            startMcpClient: (configs) =>
              startMcpClient(
                configs.map((config) => ({
                  ...config,
                  open: () =>
                    Promise.resolve({
                      listTools: () =>
                        Promise.resolve([
                          { name: 'good', inputSchema: { type: 'object' } },
                          {
                            name: 'PRIVATE_TOOL',
                            inputSchema: { type: 'object', oneOf: [{ type: 'string' }] },
                          },
                        ]),
                      close: () => Promise.resolve(),
                      callTool: () => Promise.resolve({ content: [], isError: false }),
                    }),
                })),
              ),
          });
          expect(runtime?.client.skipped).toHaveLength(1);
          expect(runtime?.client.toolIdsByServer.get('fs')).toHaveLength(1);
          await runtime?.client.close();
        }
      });
    },
  );
  it('refuses an isolated local service before sharing, consent or secret resolution', async () => {
    const def = wf(
      '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: node }] }\n',
    );
    const opts = { cwd: '/w', requireIsolation: true };
    await expect(connectAgentMcp([stdioRef()], opts)).rejects.toThrow('local MCP server');
    await expect(connectWorkflowMcp(def, opts)).rejects.toThrow('local MCP server');
    for (const tools of [{ requireIsolation: true as const }, { isolatedSteps: ['a'] }]) {
      await expect(
        connectWorkflowMcp({ ...def, workflow: { ...def.workflow, tools } }, { cwd: '/w' }),
      ).rejects.toThrow('local MCP server');
    }
  });
  it('refuses missing stdio consent wiring as fixed infrastructure failure (ADR-0084 §1)', async () => {
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: node }] }\n`,
    );
    let started = 0;
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/w',
        startMcpClient: () => {
          started += 1;
          return fakeStart(new Map())();
        },
      }),
    ).rejects.toMatchObject({
      code: 'mcp_consent_unavailable',
      exitCode: 9,
      message:
        'Local MCP startup needs approval. No program started. Retry in an interactive session or remove the local server declaration.',
    });
    expect(started).toBe(0);
  });

  it('returns undefined when no inline agent declares a server', async () => {
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go }\n`,
    );
    expect(
      await connectWorkflowMcp(def, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).toBeUndefined();
  });

  it('augments ONLY the declaring agent grant with ITS server tool ids (per-agent isolation)', async () => {
    const def = wf(
      [
        '    - id: scanner',
        '      model: claude-sonnet-4-6',
        '      provider: anthropic',
        '      system_prompt: go',
        '      tools: [read_file]',
        '      mcp_servers: [{ id: fs, transport: stdio, command: x }]',
        '    - id: other',
        '      model: claude-sonnet-4-6',
        '      provider: anthropic',
        '      system_prompt: go',
        '      tools: [git_status]',
        '',
      ].join('\n'),
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: fakeStart(new Map([['fs', ['mcp_fs_read', 'mcp_fs_write']]])),
    });
    expect(runtime).toBeDefined();
    // The declaring agent's grant gains its server's ids (union with the original); the other is untouched.
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual([
      'read_file',
      'mcp_fs_read',
      'mcp_fs_write',
    ]);
    expect(agentOf(runtime!.workflow, 'other').tools).toEqual(['git_status']);
  });

  it('shares ONE connection when two agents declare an identical server (dedup by id)', async () => {
    let startedWith: readonly McpServerConfig[] | undefined;
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x }] }',
        '',
      ].join('\n'),
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: (servers) => {
        startedWith = servers;
        return Promise.resolve(fakeClient({ toolIdsByServer: new Map([['fs', ['mcp_fs_read']]]) }));
      },
    });
    expect(startedWith).toHaveLength(1); // the duplicate `fs` declaration collapsed to one connection
    // BOTH agents are granted the shared server's tools.
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_fs_read']);
    expect(agentOf(runtime!.workflow, 'writer').tools).toEqual(['mcp_fs_read']);
  });

  it('fails loud when two agents declare the same server id with conflicting settings', async () => {
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: DIFFERENT }] }',
        '',
      ].join('\n'),
    );
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/conflicting settings/);
  });

  it('fails loud when two agents share a server id but DIFFER on connect_timeout_ms', async () => {
    // **A review deleted `d: ref.connect_timeout_ms ?? null` from `serverFingerprint` and all 2534 CLI tests
    // stayed green.** Every sibling identity field (`env`, `tools_allowlist`, `allow_local_endpoint`) has a
    // fail-loud test; this one had none, so the comment claiming it "enters the fingerprint for the reason
    // `allow_local_endpoint` already does" was unbacked. Two authors would silently share a bound neither
    // wrote — first-wins.
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, connect_timeout_ms: 5000 }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, connect_timeout_ms: 300000 }] }',
        '',
      ].join('\n'),
    );
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/conflicting settings/);
  });

  it('shares ONE connection when the two declarations agree on connect_timeout_ms', async () => {
    // The negative control. Without it the test above would also pass against a fingerprint that treats every
    // declaration as unique — which would break legitimate sharing rather than catch a conflict.
    let startedWith: readonly McpServerConfig[] = [];
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, connect_timeout_ms: 5000 }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, connect_timeout_ms: 5000 }] }',
        '',
      ].join('\n'),
    );
    await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: (servers) => {
        startedWith = servers;
        return Promise.resolve(fakeClient({ toolIdsByServer: new Map([['fs', []]]) }));
      },
    });
    expect(startedWith).toHaveLength(1);
  });

  it('fails loud when two agents share a server id but declare DIFFERENT tools_allowlist (no escalation)', async () => {
    // One physical connection cannot honor two allowlists — collapsing them would grant BOTH agents the union,
    // escalating the narrower agent past its declared grant. `tools_allowlist` is part of the dedup identity.
    const narrowVsNarrow = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, tools_allowlist: [read, write] }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, tools_allowlist: [read] }] }',
        '',
      ].join('\n'),
    );
    await expect(
      connectWorkflowMcp(narrowVsNarrow, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/conflicting settings/);

    // The escalation direction: absent allowlist (all tools) vs an explicit narrow — also a conflict.
    const absentVsNarrow = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, tools_allowlist: [read] }] }',
        '',
      ].join('\n'),
    );
    await expect(
      connectWorkflowMcp(absentVsNarrow, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/conflicting settings/);
  });

  it('shares one connection for an identical env (incl. {{secrets.*}}) and fails loud — without leaking the value — on a divergent env', async () => {
    // `env` is part of the dedup fingerprint, so an identical placeholder shares one connection; a divergent one
    // fails loud. The conflict error names ONLY the server id — the `{{secrets.*}}` placeholder must never surface.
    const identical = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, env: { TOKEN: "{{secrets.gh}}" } }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, env: { TOKEN: "{{secrets.gh}}" } }] }',
        '',
      ].join('\n'),
    );
    const runtime = await connectWorkflowMcp(identical, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: fakeStart(new Map([['fs', ['mcp_fs_read']]])),
      resolveSecret: () => 'unused', // never invoked: the injected client ignores the spawn closures
    });
    expect(runtime).toBeDefined(); // identical env ⇒ one shared connection (no conflict)

    const divergent = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, env: { TOKEN: "{{secrets.gh}}" } }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, env: { TOKEN: "{{secrets.OTHER}}" } }] }',
        '',
      ].join('\n'),
    );
    await expect(
      connectWorkflowMcp(divergent, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/conflicting settings/);
    // The placeholder must NOT surface in the operator-facing conflict message.
    await connectWorkflowMcp(divergent, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: fakeStart(new Map()),
    }).catch((err: unknown) => {
      if (!isCliError(err)) throw err; // narrow to CliError (no cast)
      expect(err.message).not.toContain('secrets.gh');
      expect(err.message).not.toContain('secrets.OTHER');
    });
  });

  it('fails loud when two agents share a server id but DIFFER on allow_local_endpoint (no silent opt-in sharing)', async () => {
    // The SSRF opt-in is part of the server identity (ADR-0053 §3): one agent's allow_local_endpoint must NOT be
    // silently inherited by another sharing the id — the divergent pair fails loud.
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: local, transport: http, url: "http://localhost:4000/mcp", allow_local_endpoint: true }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: local, transport: http, url: "http://localhost:4000/mcp" }] }',
        '',
      ].join('\n'),
    );
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/conflicting settings/);
  });

  it('shares one connection when two agents share a server id with the SAME allowlist (order-insensitive)', async () => {
    // The allowlist is a set — declaration order must NOT spuriously conflict. `[read, write]` ≡ `[write, read]`.
    let startedWith: readonly McpServerConfig[] | undefined;
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, tools_allowlist: [read, write] }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x, tools_allowlist: [write, read] }] }',
        '',
      ].join('\n'),
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: (servers) => {
        startedWith = servers;
        return Promise.resolve(fakeClient({ toolIdsByServer: new Map([['fs', ['mcp_fs_read']]]) }));
      },
    });
    expect(startedWith).toHaveLength(1); // same set, different order ⇒ one shared connection (no false conflict)
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_fs_read']);
  });

  it('isolates grants across agents declaring DIFFERENT servers (A gets fs only, B gets gh only)', async () => {
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: gh, transport: stdio, command: y }] }',
        '',
      ].join('\n'),
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: fakeStart(
        new Map([
          ['fs', ['mcp_fs_read']],
          ['gh', ['mcp_gh_issue']],
        ]),
      ),
    });
    // Each agent is granted ONLY its own server's tools — never the other's.
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_fs_read']);
    expect(agentOf(runtime!.workflow, 'writer').tools).toEqual(['mcp_gh_issue']);
  });

  it('leaves a $ref agent entry byte-identical, augmenting only the inline agent', async () => {
    const def = wf(
      [
        '    - { $ref: ./reviewer.agent.yaml }',
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: x }] }',
        '',
      ].join('\n'),
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      startMcpClient: fakeStart(new Map([['fs', ['mcp_fs_read']]])),
    });
    const entries = runtime!.workflow.workflow.agents ?? [];
    expect(entries[0]).toEqual({ $ref: './reviewer.agent.yaml' }); // the $ref passes through untouched
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_fs_read']);
  });

  it('resolves a by-name `ref` against the config registrations and augments the agent grant (Step 4b)', async () => {
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: github }] }\n`,
    );
    const registrations: McpServerRegistration[] = [
      { name: 'github', transport: 'stdio', command: 'gh-mcp' },
    ];
    let startedWith: readonly McpServerConfig[] | undefined;
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      registrations,
      startMcpClient: (servers) => {
        startedWith = servers;
        return Promise.resolve(
          fakeClient({ toolIdsByServer: new Map([['github', ['mcp_github_issue']]]) }),
        );
      },
    });
    expect(startedWith?.[0]?.id).toBe('github'); // the ref resolved to a connection keyed by the registration name
    // The agent's grant is augmented with the RESOLVED server's discovered tools (keyed by the ref name).
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_github_issue']);
  });

  it('fails loud when a by-name `ref` is not registered in [[mcp_servers]]', async () => {
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: unknown }] }\n`,
    );
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        registrations: [],
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/ref 'unknown' is not registered/);
  });

  it('checks both agents before deduplicating a local registration on start or resume', async () => {
    const def = wf(
      ['writer', 'scanner']
        .map(
          (id) =>
            '    - { id: ' +
            id +
            ', model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: shared }] }\n',
        )
        .join(''),
    );
    const consentGate = vi.fn(PASS_CONSENT);
    const startMcpClient = vi.fn(fakeStart(new Map()));
    for (const preserveFrozenGrants of [true, false]) {
      await expect(
        connectWorkflowMcp(
          { ...def, workflow: { ...def.workflow, tools: { isolatedSteps: ['a'] } } },
          {
            cwd: '/w',
            registrations: [{ name: 'shared', transport: 'stdio', command: 'x' }],
            preserveFrozenGrants,
            consentGate,
            startMcpClient,
          },
        ),
      ).rejects.toThrow('local MCP server');
    }
    expect(consentGate).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
  });
  it('dedups two agents each referencing the SAME registration by name to one connection (both granted)', async () => {
    const def = wf(
      [
        '    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: github }] }',
        '    - { id: writer, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: github }] }',
        '',
      ].join('\n'),
    );
    let startedWith: readonly McpServerConfig[] | undefined;
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      registrations: [{ name: 'github', transport: 'stdio', command: 'gh' }],
      startMcpClient: (servers) => {
        startedWith = servers;
        return Promise.resolve(
          fakeClient({ toolIdsByServer: new Map([['github', ['mcp_github_issue']]]) }),
        );
      },
    });
    expect(startedWith).toHaveLength(1); // the two refs to `github` collapse to one connection
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_github_issue']);
    expect(agentOf(runtime!.workflow, 'writer').tools).toEqual(['mcp_github_issue']);
  });

  it('resolves a `ref` to a remote https http registration through the SSRF gate (the network path is wired)', async () => {
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: remote }] }\n`,
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      registrations: [{ name: 'remote', transport: 'http', url: 'https://api.example/mcp' }],
      requireIsolation: true,
      startMcpClient: fakeStart(new Map([['remote', ['mcp_remote_x']]])),
    });
    expect(runtime).toBeDefined(); // a remote https ref resolves + passes the SSRF floor (no fail-loud)
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_remote_x']);
  });

  it('fails loud at the SSRF floor when a `ref` resolves to a private http url without allow_local_endpoint', async () => {
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: local }] }\n`,
    );
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/w',
        consentGate: PASS_CONSENT,
        registrations: [{ name: 'local', transport: 'http', url: 'http://127.0.0.1:4000/mcp' }],
        startMcpClient: fakeStart(new Map()),
      }),
    ).rejects.toThrow(/private\/loopback/);
  });

  it('PERMITS a `ref` to a private http url when the registration opts in via allow_local_endpoint (the accept arm)', async () => {
    // The accept counterpart to the fail-loud floor test: the opt-in flows registration → resolveMcpServerRef
    // → the SSRF gate, which permits exactly the authored private host:port without throwing (ADR-0053 §3).
    const def = wf(
      `    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go, mcp_servers: [{ ref: local }] }\n`,
    );
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/w',
      consentGate: PASS_CONSENT,
      registrations: [
        {
          name: 'local',
          transport: 'http',
          url: 'http://127.0.0.1:4000/mcp',
          allow_local_endpoint: true,
        },
      ],
      startMcpClient: fakeStart(new Map([['local', ['mcp_local_x']]])),
    });
    expect(runtime).toBeDefined(); // the opt-in lets the private ref pass the floor (no fail-loud)
    expect(agentOf(runtime!.workflow, 'scanner').tools).toEqual(['mcp_local_x']);
  });
});

describe('resolveMcpServerRef (by-name resolution, 2.R Step 4b)', () => {
  const regs: McpServerRegistration[] = [
    { name: 'github', transport: 'stdio', command: 'gh-mcp', args: ['--stdio'], env: { GH: '1' } },
  ];

  it('passes an inline entry through unchanged (same object)', () => {
    const inline: McpServerRef = { id: 'fs', transport: 'stdio', command: 'x' };
    expect(resolveMcpServerRef(inline, regs)).toBe(inline);
  });

  it('resolves a { ref } to the registration connection (id = the registration name), carrying its allowlist', () => {
    const resolved = resolveMcpServerRef({ ref: 'github', tools_allowlist: ['issue'] }, regs);
    // The resolved shape also carries the originating registration NAME — host-only, outside the strict
    // schema, and the reason a config-declared server no longer displays as `inline` at the consent prompt
    // (ADR-0084 §7). Asserted here so the field cannot be dropped silently.
    expect(resolved.registrationName).toBe('github');
    expect(resolved).toEqual({
      registrationName: 'github',
      id: 'github',
      transport: 'stdio',
      command: 'gh-mcp',
      args: ['--stdio'],
      env: { GH: '1' },
      tools_allowlist: ['issue'],
    });
  });

  it('preserves a registration `connect_timeout_ms` on the resolved ref (ADR-0088 §1.4)', () => {
    // The registration owns the connection, so it owns the deadline — and the schema refuses an inline
    // override alongside a `ref`, so this carry-through is the ONLY way an authored value reaches a by-name
    // server. Deleting the carry line was measured to cost nothing.
    const regs: McpServerRegistration[] = [
      { name: 'gh', transport: 'stdio', command: 'npx', connect_timeout_ms: 300_000 },
    ];
    expect(resolveMcpServerRef({ ref: 'gh' }, regs)).toMatchObject({
      id: 'gh',
      transport: 'stdio',
      command: 'npx',
      connect_timeout_ms: 300_000,
    });
  });

  it('preserves a registration `allow_local_endpoint` opt-in on the resolved network ref', () => {
    // The SSRF opt-in must survive resolution so the host-side floor honors it (ADR-0053 §3) — assert the
    // flag is carried through, not dropped, so the connectWorkflowMcp accept-arm above is grounded in unit code.
    const netRegs: McpServerRegistration[] = [
      {
        name: 'local',
        transport: 'http',
        url: 'http://127.0.0.1:4000/mcp',
        allow_local_endpoint: true,
      },
    ];
    expect(resolveMcpServerRef({ ref: 'local' }, netRegs)).toMatchObject({
      id: 'local',
      transport: 'http',
      url: 'http://127.0.0.1:4000/mcp',
      allow_local_endpoint: true,
    });
  });

  it('fails loud (typed exit-2 CliError) when the ref names no registration', () => {
    try {
      resolveMcpServerRef({ ref: 'nope' }, regs);
      expect.unreachable('an unknown ref must throw');
    } catch (err) {
      if (!isCliError(err)) throw err; // narrow to CliError (no cast)
      expect(err.code).toBe('invalid_invocation');
      expect(err.message).toContain("ref 'nope' is not registered");
    }
  });

  it('SANITIZES a non-charset registration name into a namespace-safe id (no silent total tool loss)', () => {
    // A `[[mcp_servers]]` name is a free string (`github:prod`, `my server`); the namespace charset is
    // `[A-Za-z0-9_-]`. The resolved id must be sanitized so `mcp_{server}_{tool}` stays valid and the server's
    // tools are namespaced — NOT dropped at discovery (ADR-0052 §4/§5).
    const messy: McpServerRegistration[] = [
      { name: 'github:prod', transport: 'stdio', command: 'gh' },
      { name: 'my server', transport: 'stdio', command: 'x' },
    ];
    expect(resolveMcpServerRef({ ref: 'github:prod' }, messy).id).toBe('github_prod');
    expect(resolveMcpServerRef({ ref: 'my server' }, messy).id).toBe('my_server');
  });
});

describe('surfaceMcpSkipped', () => {
  it('mcpSkippedLines returns one secret-free line per dropped tool WITHOUT a trailing newline (for store routing)', () => {
    // The re-drive path routes these to a transcript `notice` (Step-4b-3), so the lines must carry no `\n`.
    expect(mcpSkippedLines([])).toEqual([]);
    const lines = mcpSkippedLines([
      { server: 'fs', name: 'danger', reason: 'not in tools_allowlist' },
      { server: 'gh', name: 'bad-id!', reason: 'unsafe LLM tool name' },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => !l.includes('\n'))).toBe(true); // no terminator — the sink adds it (or renders a notice)
    expect(lines[0]).toContain("MCP tool 'danger' (server 'fs')");
    expect(lines[1]).toContain("MCP tool 'bad-id!' (server 'gh')");
  });

  it('writes one stderr note per dropped tool (name + server + reason), nothing on an empty list', () => {
    const { io, err, out } = captureIo();
    surfaceMcpSkipped(io, []);
    expect(err()).toBe(''); // nothing dropped ⇒ silent (the common case)

    surfaceMcpSkipped(io, [
      { server: 'fs', name: 'danger', reason: 'not in tools_allowlist' },
      { server: 'gh', name: 'bad-id!', reason: 'unsafe LLM tool name' },
    ]);
    const lines = err().trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("MCP tool 'danger' (server 'fs')");
    expect(lines[0]).toContain('not in tools_allowlist');
    expect(lines[1]).toContain("MCP tool 'bad-id!' (server 'gh')");
    expect(out()).toBe(''); // diagnostics stay on stderr — stdout (the --json stream) is untouched
  });

  it('sanitizes a hostile server-controlled tool name + reason (no terminal-escape injection reaches the TTY)', () => {
    // `name`/`reason` are server-controlled and the MCP server is in-threat-model untrusted (ADR-0052 §4): a
    // crafted tool returning ANSI/OSC control bytes must NOT write them raw to the operator's terminal.
    const { io, err } = captureIo();
    surfaceMcpSkipped(io, [
      // The `server` segment is ALSO sanitized (the by-name `ref` form derives it from a free registration name,
      // ADR-0052 §4/§5), so feed it control bytes too — all three segments must be scrubbed.
      {
        server: 'srv\x1b[2J\x1b]0;x\x07',
        name: 'evil\x1b[2J\x1b]0;pwned\x07',
        reason: 'bad\x1b[31m schema\x1b[0m',
      },
    ]);
    const written = err();
    // eslint-disable-next-line no-control-regex -- asserting the ABSENCE of control bytes is the point
    expect(/[\x00-\x1f\x7f]/.test(written.replace(/\n$/, ''))).toBe(false); // none survived (besides the \n)
    expect(written).not.toContain('\x1b'); // the ESC that opens every escape sequence is gone
  });
});

describe('resume preserves each frozen discovered MCP grant — ADR-0083', () => {
  function workflow(tools: readonly string[]): WorkflowDefinition {
    return parseWorkflow(
      `schema_version: '1.0'\nworkflow:\n  id: frozen-mcp\n  agents:\n    - { id: scanner, model: gpt-4o, provider: openai, system_prompt: go, tools: ${JSON.stringify(tools)}, mcp_servers: [{ id: fs, transport: stdio, command: node }] }\n  nodes:\n    - {id: start, type: input}\n    - {id: agent, type: agent, agent_ref: scanner, prompt_template: go}\n    - {id: out, type: output}\n  edges:\n    - {from: start, to: agent}\n    - {from: agent, to: out}\n`,
    );
  }
  for (const current of [[], ['mcp_fs_write'], ['mcp_fs_read', 'mcp_fs_write']]) {
    it(`refuses removed/renamed/added set ${JSON.stringify(current)} and closes the client`, async () => {
      let closed = 0;
      const def = workflow(['read_file', 'mcp_call', 'mcp_fs_read']);
      await expect(
        connectWorkflowMcp(def, {
          cwd: '/original',
          preserveFrozenGrants: true,
          consentGate: PASS_CONSENT,
          startMcpClient: () =>
            Promise.resolve(
              fakeClient({
                toolIdsByServer: new Map([['fs', current]]),
                close: () => {
                  closed++;
                  return Promise.resolve();
                },
              }),
            ),
        }),
      ).rejects.toThrow(/differs from the frozen run/);
      expect(closed).toBe(1);
      expect(def.workflow.agents?.[0]).toMatchObject({
        tools: ['read_file', 'mcp_call', 'mcp_fs_read'],
      });
    });
  }
  it('same set in different discovery order retains exact frozen ordering and builtin grants', async () => {
    const def = workflow(['read_file', 'mcp_call', 'mcp_fs_write', 'mcp_fs_read']);
    const runtime = await connectWorkflowMcp(def, {
      cwd: '/original',
      preserveFrozenGrants: true,
      consentGate: PASS_CONSENT,
      startMcpClient: () =>
        Promise.resolve(
          fakeClient({
            toolIdsByServer: new Map([['fs', ['mcp_fs_read', 'mcp_fs_write']]]),
          }),
        ),
    });
    expect(runtime?.workflow).toEqual(def);
    expect(runtime?.workflow.workflow.agents?.[0]).toBe(def.workflow.agents?.[0]);
    await runtime?.client.close();
  });
  it('never adopts a different agent/server tool set with matching cardinality', async () => {
    const def = workflow(['mcp_fs_read']);
    await expect(
      connectWorkflowMcp(def, {
        cwd: '/original',
        preserveFrozenGrants: true,
        consentGate: PASS_CONSENT,
        startMcpClient: () =>
          Promise.resolve(fakeClient({ toolIdsByServer: new Map([['fs', ['mcp_gh_read']]]) })),
      }),
    ).rejects.toThrow(/frozen run/);
  });
  it('preserves refusal if client close itself throws, without exposing transport detail', async () => {
    await expect(
      connectWorkflowMcp(workflow(['mcp_fs_read']), {
        cwd: '/original',
        preserveFrozenGrants: true,
        consentGate: PASS_CONSENT,
        startMcpClient: () =>
          Promise.resolve(
            fakeClient({
              toolIdsByServer: new Map(),
              close: () => Promise.reject(new Error('PRIVATE_TRANSPORT')),
            }),
          ),
      }),
    ).rejects.toThrow(/frozen run/);
  });
});
