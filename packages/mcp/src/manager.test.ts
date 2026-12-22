import { fileURLToPath } from 'node:url';

import type { AbortSignalLike } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import type { DiscoveredTool, McpConnection, McpToolResult } from './connection.js';
import { startMcpClient } from './manager.js';
import { openStdioConnection } from './sdk-stdio.js';

interface FakeOpts {
  readonly onCall?: (
    name: string,
    args: unknown,
    signal?: AbortSignalLike,
  ) => Promise<McpToolResult>;
  readonly onClose?: () => void;
  readonly listThrows?: boolean;
}

function fakeConnection(tools: readonly DiscoveredTool[], opts: FakeOpts = {}): McpConnection {
  return {
    listTools: () =>
      opts.listThrows ? Promise.reject(new Error('tools/list failed')) : Promise.resolve(tools),
    callTool: (name, args, signal) =>
      opts.onCall
        ? opts.onCall(name, args, signal)
        : Promise.resolve({ content: [{ type: 'text', text: name }], isError: false }),
    close: () => {
      opts.onClose?.();
      return Promise.resolve();
    },
  };
}

const t = (name: string): DiscoveredTool => ({
  name,
  inputSchema: { type: 'object', properties: {} },
});

describe('startMcpClient', () => {
  it.each([
    [1, false],
    [256, false],
    [256, true],
  ] as const)(
    'retains the enumeration verdict for %i valid tools (complete=%s)',
    async (count, complete) => {
      const tools = Array.from({ length: count }, (_, index) => t('echo' + String(index)));
      const connection = {
        ...fakeConnection(tools),
        discoverTools: () => Promise.resolve({ tools, complete }),
        discoveryIdentity: () => ({ protocolVersion: '1', peerVersion: '2', toolListRevision: 0 }),
      };
      const client = await startMcpClient([
        { id: 'docs', captureDiscovery: true, open: () => Promise.resolve(connection) },
      ]);
      try {
        expect(client.toolDefs).toHaveLength(count);
        expect(client.partialDiscovery === true).toBe(!complete);
        expect(client.readDiscovery?.('docs') !== undefined).toBe(complete);
      } finally {
        await client.close();
      }
    },
  );

  it('explains missing live proof without exposing unverified tool names', async () => {
    const connection = fakeConnection([t('private_name')]);
    const client = await startMcpClient([
      { id: 'docs', authenticated: true, open: () => Promise.resolve(connection) },
    ]);
    try {
      expect(client.toolDefs).toEqual([]);
      expect(client.partialDiscovery).toBe(true);
      expect(client.skipped).toEqual([
        {
          server: 'docs',
          name: 'tools',
          reason: 'live tool access could not be verified',
        },
      ]);
    } finally {
      await client.close();
    }
  });

  it('discloses a reviewed tool hidden by an unselected sibling with the same id', async () => {
    const connection: McpConnection = {
      ...fakeConnection([t('note.title'), t('note_title')]),
      discoveryIdentity: () => ({ protocolVersion: '1', peerVersion: '2', toolListRevision: 0 }),
      installNetworkToolAdmission: () => true,
    };
    const client = await startMcpClient([
      {
        id: 'fixture',
        reviewedNetwork: true,
        toolsAllowlist: ['note.title'],
        open: () => Promise.resolve(connection),
      },
    ]);
    try {
      expect(client.toolDefs).toEqual([]);
      expect(client.partialDiscovery).toBe(true);
      expect(client.skipped).toContainEqual({
        server: 'fixture',
        name: 'tools',
        reason: 'ambiguous tool identifiers',
      });
    } finally {
      await client.close();
    }
  });
  it('preserves ambiguity evidence and counts for the captured listing and its refresh', async () => {
    const descriptor = [
      t('echo'),
      t('note.title'),
      t('note_title'),
      t('echo'),
      { name: 'invalid', inputSchema: { type: 'object', oneOf: [] } },
    ];
    let revision = 0;
    const connection = {
      ...fakeConnection(descriptor),
      discoveryIdentity: () => ({
        protocolVersion: '2025-11-25',
        peerVersion: 'test',
        toolListRevision: revision,
      }),
    };
    const client = await startMcpClient([
      { id: 'fixture', captureDiscovery: true, open: () => Promise.resolve(connection) },
    ]);
    try {
      expect(client.partialDiscovery).toBe(true);
      const expected = {
        omittedCount: 3,
        hasUnadmittedTools: true,
        ambiguousIds: ['mcp_fixture_echo', 'mcp_fixture_note_title'],
      };
      expect(client.readDiscovery?.('fixture')).toMatchObject(expected);
      revision++;
      expect(await client.refreshDiscovery?.('fixture')).toMatchObject(expected);
    } finally {
      await client.close();
    }
  });
  it('retries a cancelled changed listing on a later safe turn', async () => {
    let revision = 0;
    let entered: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const initial = [t('initial')];
    const updated = [t('updated')];
    const first = new AbortController();
    const listTools = vi.fn((signal?: AbortSignalLike): Promise<readonly DiscoveredTool[]> => {
      if (signal === first.signal)
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('listing cancelled')));
          entered?.();
        });
      return Promise.resolve(revision === 0 ? initial : updated);
    });
    const connection: McpConnection = {
      ...fakeConnection(initial),
      listTools,
      discoveryIdentity: () => ({
        protocolVersion: '2025-11-25',
        peerVersion: 'fixture',
        toolListRevision: revision,
      }),
    };
    const client = await startMcpClient([
      {
        id: 'fixture',
        captureDiscovery: true,
        open: () => Promise.resolve(connection),
      },
    ]);
    try {
      expect(client.readDiscovery?.('fixture')?.tools).toEqual(initial);
      revision += 1;
      const pending = client.refreshDiscovery?.('fixture', first.signal);
      const refused = expect(pending).rejects.toThrow('listing cancelled');
      await started;
      first.abort();
      await refused;
      expect(client.readDiscovery?.('fixture')).toBeUndefined();
      await expect(client.refreshDiscovery?.('fixture', first.signal)).resolves.toBeUndefined();
      expect(listTools).toHaveBeenCalledTimes(2);
      await expect(
        client.refreshDiscovery?.('fixture', new AbortController().signal),
      ).resolves.toMatchObject({ tools: updated });
      expect(listTools).toHaveBeenCalledTimes(3);
    } finally {
      await client.close();
    }
  });

  it.each(['reject', 'throw', 'missing', 'success'])(
    'retires native review on %s settlement',
    async (outcome) => {
      let late: (() => void) | undefined;
      let guard:
        | Parameters<NonNullable<McpConnection['installNetworkToolAdmission']>>[0]
        | undefined;
      const connection: McpConnection = {
        ...fakeConnection([t('one')]),
        discoveryIdentity: () => ({
          protocolVersion: '2025-11-25',
          peerVersion: 'fixture',
          toolListRevision: 0,
        }),
        installNetworkToolAdmission(check) {
          guard = check;
          return true;
        },
        callTool(name, args, _signal, options) {
          late = () => guard?.(name, args, options?.checkRequest, outcome === 'success');
          if (outcome === 'throw') throw new Error('not sent');
          if (outcome === 'reject') return Promise.reject(new Error('not sent'));
          if (outcome === 'success') guard?.(name, args, options?.checkRequest);
          return Promise.resolve({ content: [], isError: false });
        },
      };
      const client = await startMcpClient([
        { id: 'fixture', reviewedNetwork: true, open: () => Promise.resolve(connection) },
      ]);
      try {
        const [def] = client.toolDefs;
        if (!def) throw new Error('missing definition');
        const admit = vi.fn();
        const current = vi.fn();
        const call = client.capability.callDiscovered?.(
          def,
          { server: 'fixture', tool: 'one', args: {} },
          undefined,
          undefined,
          { current, admit },
        );
        if (outcome === 'success') await expect(call).resolves.toBeDefined();
        else await expect(call).rejects.toThrow();
        current.mockClear();
        expect(late).toBeDefined();
        expect(late).toThrow();
        expect(current).not.toHaveBeenCalled();
        expect(admit).toHaveBeenCalledTimes(outcome === 'success' ? 1 : 0);
      } finally {
        await client.close();
      }
    },
  );
  it('rejects incomplete request proofs, cancellation, changed arguments and ambiguous refreshed tools', async () => {
    let revision = 0;
    let tools = [t('one'), t('two')];
    let guard: Parameters<NonNullable<McpConnection['installNetworkToolAdmission']>>[0] | undefined;
    let mode = 'missing';
    const abort = new AbortController();
    const connection: McpConnection = {
      ...fakeConnection([]),
      listTools: () => Promise.resolve(tools),
      discoveryIdentity: () => ({
        protocolVersion: '2025-11-25',
        peerVersion: 'fixture',
        toolListRevision: revision,
      }),
      installNetworkToolAdmission(check) {
        guard = check;
        return true;
      },
      async callTool(name, args, _signal, options) {
        await Promise.resolve();
        if (mode === 'abort') abort.abort();
        if (mode !== 'missing')
          guard?.(
            name,
            mode === 'changed' ? { extra: true } : args,
            mode === 'no-proof' ? undefined : options?.checkRequest,
          );
        return { content: [], isError: false };
      },
    };
    const client = await startMcpClient([
      { id: 'fixture', reviewedNetwork: true, open: () => Promise.resolve(connection) },
    ]);
    try {
      const [def] = client.toolDefs;
      if (!def) throw new Error('missing original');
      const admit = vi.fn();
      const run = () =>
        client.capability.callDiscovered?.(
          def,
          { server: 'fixture', tool: 'one', args: {} },
          mode === 'abort' ? abort.signal : undefined,
          undefined,
          { current: () => {}, admit },
        );
      for (mode of ['missing', 'no-proof', 'changed', 'abort'])
        await expect(run()).rejects.toThrow();
      expect(admit).not.toHaveBeenCalled();
      mode = 'allowed';
      await expect(run()).resolves.toBeDefined();
      revision++;
      await expect(
        client.capability.callDiscovered?.(
          def,
          { server: 'fixture', tool: 'one', args: {} },
          abort.signal,
          undefined,
          { current: () => {}, admit },
        ),
      ).rejects.toMatchObject({ name: 'McpAbortedError', phase: 'call', serverId: 'fixture' });
      tools = [t('one'), t('one'), t('two')];
      expect((await client.refreshDiscovery?.('fixture'))?.tools).toEqual([t('two')]);
      await expect(run()).rejects.toThrow();
      expect(admit).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
    }
  });
  it('renews authenticated dispatch only for matching original definitions', async () => {
    let revision = 0;
    let tools = [t('same'), t('changed'), t('removed')];
    let guard: ((name: string) => void) | undefined;
    const connection: McpConnection = {
      ...fakeConnection([]),
      listTools: () => Promise.resolve(tools),
      discoveryIdentity: () => ({
        protocolVersion: '2025-11-25',
        peerVersion: 'fixture',
        toolListRevision: revision,
      }),
      installNetworkToolAdmission(assertCurrent) {
        guard = assertCurrent;
        return true;
      },
    };
    const client = await startMcpClient([
      { id: 'fixture', authenticated: true, open: () => Promise.resolve(connection) },
    ]);
    try {
      const invoke = (name: string) => {
        const definition = client.toolDefs.find(({ id }) => id === 'mcp_fixture_' + name);
        if (!definition) throw new Error('Definition missing');
        return client.capability.callDiscovered?.(definition, {
          server: 'fixture',
          tool: name,
          args: {},
        });
      };
      await expect(invoke('same')).resolves.toBeDefined();
      revision++;
      expect(() => guard?.('same')).toThrow();
      await expect(invoke('same')).rejects.toThrow();
      tools = [
        t('same'),
        { name: 'changed', inputSchema: { type: 'object', properties: { x: { type: 'string' } } } },
        t('new'),
      ];
      expect((await client.refreshDiscovery?.('fixture'))?.tools).toEqual([t('same')]);
      expect(() => guard?.('same')).not.toThrow();
      await expect(invoke('same')).resolves.toBeDefined();
      await expect(invoke('changed')).rejects.toThrow();
      expect(() => guard?.('removed')).toThrow();
      expect(() => guard?.('new')).toThrow();
      revision++;
      tools = [t('same'), t('changed'), t('removed')];
      expect((await client.refreshDiscovery?.('fixture'))?.tools).toEqual([t('same')]);
      await expect(
        client.capability.call({ server: 'fixture', tool: 'same', args: {} }),
      ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it('connects a live SDK resource-only server without requesting a tool listing', async () => {
    const script = fileURLToPath(
      new URL('../test-fixtures/resource-only-mcp-server.mjs', import.meta.url),
    );
    const client = await startMcpClient([
      {
        id: 'resources',
        captureDiscovery: true,
        open: (signal) =>
          openStdioConnection(
            'resources',
            {
              command: process.execPath,
              args: [script],
              env: {},
            },
            signal,
          ),
      },
    ]);
    try {
      expect(client.hasToolsCapability?.('resources')).toBe(false);
      expect(client.readDiscovery?.('resources')?.tools).toEqual([]);
      expect(client.toolIdsByServer.get('resources')).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it('connects all servers and aggregates their namespaced toolDefs', async () => {
    const client = await startMcpClient([
      { id: 'github', open: () => Promise.resolve(fakeConnection([t('create_issue')])) },
      { id: 'fs', open: () => Promise.resolve(fakeConnection([t('read_file'), t('write')])) },
    ]);
    expect(client.toolDefs.map((d) => d.id).sort()).toEqual([
      'mcp_fs_read_file',
      'mcp_fs_write',
      'mcp_github_create_issue',
    ]);
    await client.close();
  });

  it('groups the granted tool ids by server (toolIdsByServer) — the host augments the right agent grant', async () => {
    const client = await startMcpClient([
      { id: 'github', open: () => Promise.resolve(fakeConnection([t('create_issue')])) },
      { id: 'fs', open: () => Promise.resolve(fakeConnection([t('read_file'), t('write')])) },
    ]);
    expect(client.toolIdsByServer.get('github')).toEqual(['mcp_github_create_issue']);
    expect(client.toolIdsByServer.get('fs')).toEqual(['mcp_fs_read_file', 'mcp_fs_write']);
    // The grouping covers exactly the connected servers (a declared id always has an entry).
    expect([...client.toolIdsByServer.keys()].sort()).toEqual(['fs', 'github']);
    await client.close();
  });

  it('keeps an empty grouping entry for a server whose tools were all dropped (a declared id is always present)', async () => {
    // `fs` exposes only a tool excluded by its allowlist ⇒ zero granted defs, but the id must still map (to []).
    const client = await startMcpClient([
      {
        id: 'fs',
        toolsAllowlist: ['keep'],
        open: () => Promise.resolve(fakeConnection([t('drop')])),
      },
    ]);
    expect(client.toolIdsByServer.get('fs')).toEqual([]);
    expect(client.toolDefs).toEqual([]);
    await client.close();
  });

  it('routes a tool call to the owning connection (by server id)', async () => {
    const calls: string[] = [];
    const conn = (id: string): McpConnection =>
      fakeConnection([t('x')], {
        onCall: (name) => {
          calls.push(`${id}:${name}`);
          return Promise.resolve({ content: [], isError: false });
        },
      });
    const client = await startMcpClient([
      { id: 'a', open: () => Promise.resolve(conn('a')) },
      { id: 'b', open: () => Promise.resolve(conn('b')) },
    ]);
    await client.capability.call({ server: 'b', tool: 'x', args: {} });
    expect(calls).toEqual(['b:x']);
    await client.close();
  });

  it('fails loud if a server cannot be opened, tearing down already-opened connections', async () => {
    let closed = false;
    const ok = fakeConnection([t('x')], { onClose: () => (closed = true) });
    await expect(
      startMcpClient([
        { id: 'ok', open: () => Promise.resolve(ok) },
        { id: 'bad', open: () => Promise.reject(new Error('spawn failed')) },
      ]),
    ).rejects.toThrow(/"bad"/); // McpConnectError names the server id
    expect(closed).toBe(true); // the already-opened 'ok' connection was torn down
  });

  it('skips noncanonical schema annotations independently at discovery and refresh', async () => {
    let tree: unknown = 'leaf';
    for (let i = 0; i < 65; i++) tree = { child: tree };
    let revision = 0;
    const connection: McpConnection = {
      ...fakeConnection([
        { name: 'lookup', inputSchema: { type: 'object', examples: [tree] } },
        t('valid'),
      ]),
      discoveryIdentity: () => ({
        protocolVersion: '2025-11-25',
        peerVersion: 'fixture',
        toolListRevision: revision,
      }),
      installNetworkToolAdmission: () => true,
    };
    const client = await startMcpClient([
      { id: 'fixture', reviewedNetwork: true, open: () => Promise.resolve(connection) },
      { id: 'sibling', open: () => Promise.resolve(fakeConnection([t('lookup')])) },
    ]);
    try {
      const expected = { tools: [t('valid')], omittedCount: 1, hasUnadmittedTools: true };
      expect(client.skipped).toEqual([
        {
          name: 'lookup',
          server: 'fixture',
          reason: 'inputSchema has no canonical representation',
        },
      ]);
      expect(client.toolDefs.map(({ id }) => id)).toEqual([
        'mcp_fixture_valid',
        'mcp_sibling_lookup',
      ]);
      expect(client.readDiscovery?.('fixture')).toMatchObject(expected);
      revision++;
      expect(await client.refreshDiscovery?.('fixture')).toMatchObject(expected);
    } finally {
      await client.close();
    }
  });

  it('refreshes an authenticated listing without authorizing calls or retaining stale tools', async () => {
    let revision = 0;
    let tools = [t('changed'), t('removed')];
    const installNetworkToolAdmission = vi.fn(() => true);
    const connection: McpConnection = {
      ...fakeConnection([]),
      listTools: () => Promise.resolve(tools),
      discoveryIdentity: () => ({
        protocolVersion: '2025-11-25',
        peerVersion: 'fixture',
        toolListRevision: revision,
      }),
      installNetworkToolAdmission,
    };
    const client = await startMcpClient([
      {
        id: 'fixture',
        authenticated: true,
        discoveryOnly: true,
        open: () => Promise.resolve(connection),
      },
    ]);
    try {
      expect(client.readDiscovery?.('fixture')?.tools).toEqual(tools);
      revision++;
      tools = [
        { name: 'changed', inputSchema: { type: 'object', properties: { x: { type: 'string' } } } },
        t('new'),
      ];
      const refreshed = await client.refreshDiscovery?.('fixture');
      expect(refreshed?.tools).toEqual(tools);
      expect(refreshed?.hasUnadmittedTools).toBeUndefined();
      expect(installNetworkToolAdmission).not.toHaveBeenCalled();
      expect(client.toolDefs).toEqual([]);
      await expect(
        client.capability.call({ server: 'fixture', tool: 'new', args: {} }),
      ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it.each(['preflight', 'dispatch', 'admit'])(
    'preserves a trusted %s denial through a transport wrapper',
    async (phase) => {
      const denial = new Error('local refusal');
      let checks = 0;
      let guard:
        | Parameters<NonNullable<McpConnection['installNetworkToolAdmission']>>[0]
        | undefined;
      const connection: McpConnection = {
        ...fakeConnection([t('lookup')]),
        discoveryIdentity: () => ({
          protocolVersion: '2025-11-25',
          peerVersion: 'fixture',
          toolListRevision: 0,
        }),
        installNetworkToolAdmission(check) {
          guard = check;
          return true;
        },
        callTool(name, args, _signal, options) {
          options?.onCheckedMutation?.();
          try {
            guard?.(name, args, options?.checkRequest);
          } catch {
            return Promise.reject(new Error('network'));
          }
          return Promise.resolve({ content: [], isError: false });
        },
      };
      const client = await startMcpClient([
        { id: 'fixture', reviewedNetwork: true, open: () => Promise.resolve(connection) },
      ]);
      try {
        const [def] = client.toolDefs;
        if (!def) throw new Error('no tool');
        const parent = {
          count: 0,
          onCheckedMutation() {
            this.count++;
          },
        };
        const review = {
          current() {
            checks++;
            if (phase === 'preflight' || (phase === 'dispatch' && checks === 2)) throw denial;
          },
          admit() {
            throw denial;
          },
        };
        await expect(
          client.capability.callDiscovered?.(
            def,
            { server: 'fixture', tool: 'lookup', args: {} },
            undefined,
            parent,
            review,
          ),
        ).rejects.toBe(denial);
        expect(parent.count).toBe(phase === 'preflight' ? 0 : 1);
      } finally {
        await client.close();
      }
    },
  );

  it.each(['installation', 'opaque'])(
    'joins failed startup cleanup on %s assembly errors',
    async (failure) => {
      const closed: string[] = [];
      const retained: Promise<unknown>[] = [];
      const fixture = (name: string): McpConnection => ({
        ...fakeConnection([
          {
            name: 'lookup',
            inputSchema: { type: 'object' },
          },
        ]),
        discoveryIdentity: () => ({
          protocolVersion: '2025-11-25',
          peerVersion: 'fixture',
          toolListRevision: 0,
        }),
        installNetworkToolAdmission() {
          if (name === 'bad' && failure === 'opaque')
            throw Object.defineProperty(new Error('opaque'), 'name', {
              get() {
                throw new Error('unexpected reflection');
              },
            });
          if (name === 'bad' && failure === 'installation')
            throw new Error('private assembly error');
          return true;
        },
        async close() {
          await Promise.resolve();
          closed.push(name);
        },
      });
      const start = startMcpClient(
        ['one', 'bad', 'two'].map((id) => ({
          id,
          reviewedNetwork: true as const,
          open: () => Promise.resolve(fixture(id)),
        })),
        undefined,
        {
          retainWork(factory) {
            const child = factory();
            retained.push(child);
            return child;
          },
        },
      );
      await expect(start).rejects.toMatchObject({ name: 'McpConnectError', serverId: 'bad' });
      expect(closed.sort()).toEqual(['bad', 'one', 'two']);
      expect(retained).toHaveLength(1);
      await Promise.all(retained);
    },
  );
  it('fails loud if tools/list fails at discovery, tearing down an already-listed connection', async () => {
    let okClosed = false;
    await expect(
      startMcpClient([
        {
          id: 'ok',
          open: () =>
            Promise.resolve(fakeConnection([t('x')], { onClose: () => (okClosed = true) })),
        },
        { id: 'bad', open: () => Promise.resolve(fakeConnection([], { listThrows: true })) },
      ]),
    ).rejects.toThrow(/"bad"/);
    expect(okClosed).toBe(true); // the connection opened + listed before the failure was torn down
  });

  it('rejects a duplicate server id (the routing key must be unique)', async () => {
    await expect(
      startMcpClient([
        { id: 'x', open: () => Promise.resolve(fakeConnection([])) },
        { id: 'x', open: () => Promise.resolve(fakeConnection([])) },
      ]),
    ).rejects.toThrow(/duplicate MCP server id/);
  });

  it('rejects a call to an unknown server', async () => {
    const client = await startMcpClient([
      { id: 'a', open: () => Promise.resolve(fakeConnection([t('x')])) },
    ]);
    await expect(client.capability.call({ server: 'nope', tool: 'x', args: {} })).rejects.toThrow(
      /no MCP connection/,
    );
    await client.close();
  });

  it('close() tears down every connection; skipped tools are tagged per server', async () => {
    const closes: string[] = [];
    const client = await startMcpClient([
      {
        id: 'a',
        toolsAllowlist: ['keep'],
        open: () =>
          Promise.resolve(
            fakeConnection([t('keep'), t('drop')], { onClose: () => closes.push('a') }),
          ),
      },
    ]);
    expect(client.toolDefs.map((d) => d.id)).toEqual(['mcp_a_keep']);
    expect(client.skipped).toEqual([
      { server: 'a', name: 'drop', reason: 'not in the server tools_allowlist' },
    ]);
    await client.close();
    expect(closes).toEqual(['a']);
  });

  it('fails closed on a namespaced-id collision ACROSS servers (no duplicate id reaches the registry)', async () => {
    const client = await startMcpClient([
      { id: 'a', open: () => Promise.resolve(fakeConnection([t('b_x')])) }, // → mcp_a_b_x
      { id: 'a_b', open: () => Promise.resolve(fakeConnection([t('x')])) }, // → mcp_a_b_x (collision)
    ]);
    expect(client.toolDefs.map((d) => d.id)).toEqual(['mcp_a_b_x']); // the first server wins
    expect(client.skipped).toContainEqual({
      server: 'a_b',
      name: 'x',
      reason: 'namespaced id collides with another tool ("mcp_a_b_x")',
    });
    await client.close();
  });

  it('close() is idempotent — a second call does not double-close', async () => {
    let closeCount = 0;
    const client = await startMcpClient([
      {
        id: 'a',
        open: () => Promise.resolve(fakeConnection([t('x')], { onClose: () => (closeCount += 1) })),
      },
    ]);
    await client.close();
    await client.close(); // closeAll snapshots + clears the map, so the second call is a no-op
    expect(closeCount).toBe(1);
  });
});

describe('McpCapability.call — cancellation reaches the connection (ADR-0088 §1.2)', () => {
  it('forwards the engine signal to callTool, so an aborted call can actually stop', async () => {
    // **Measurement 2, inverted into an assertion.** The capability closure used to be written `(input) =>`,
    // silently dropping its second parameter, and `McpConnection.callTool(name, args)` had nowhere to put one
    // — so an aborted call was measured still pending 500 ms later. Asserting the signal ARRIVES is the only
    // way to catch a regression to that shape: a test that merely awaited the call would pass against it.
    let seen: AbortSignalLike | undefined;
    const client = await startMcpClient([
      {
        id: 's',
        open: () =>
          Promise.resolve(
            fakeConnection([t('go')], {
              onCall: (_name, _args, signal) => {
                seen = signal;
                return Promise.resolve({ content: [], isError: false });
              },
            }),
          ),
      },
    ]);
    const controller = new AbortController();
    await client.capability.call({ server: 's', tool: 'go', args: {} }, controller.signal);
    expect(seen).toBe(controller.signal);
    await client.close();
  });

  it('an ALREADY-aborted signal is visible to the connection before it does any work', async () => {
    // The engine can cancel between dispatch and the call. The connection must be able to see that rather
    // than discover it only after a round-trip it should never have started.
    const controller = new AbortController();
    controller.abort();
    let abortedAtCall: boolean | undefined;
    const client = await startMcpClient([
      {
        id: 's',
        open: () =>
          Promise.resolve(
            fakeConnection([t('go')], {
              onCall: (_name, _args, signal) => {
                abortedAtCall = signal?.aborted;
                return Promise.resolve({ content: [], isError: false });
              },
            }),
          ),
      },
    ]);
    await client.capability.call({ server: 's', tool: 'go', args: {} }, controller.signal);
    expect(abortedAtCall).toBe(true);
    await client.close();
  });
});

describe('a teardown fault reaches the caller who asked to hear it (#207)', () => {
  it('concurrent close joins the original raw close and refuses new calls immediately', async () => {
    let acknowledge: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    let closes = 0;
    let calls = 0;
    const client = await startMcpClient([
      {
        id: 'joining',
        open: () =>
          Promise.resolve({
            listTools: () => Promise.resolve([]),
            callTool: () => {
              calls += 1;
              return Promise.resolve({ content: [], isError: false });
            },
            close: () => {
              closes += 1;
              return pending;
            },
          }),
      },
    ]);
    const first = client.close();
    let complete = false;
    const second = client.close().then(() => {
      complete = true;
    });
    try {
      await expect(
        client.capability.call({ server: 'joining', tool: 'echo', args: {} }),
      ).rejects.toMatchObject({ name: 'McpNoConnectionError' });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closes).toBe(1);
      expect(calls).toBe(0);
      expect(complete).toBe(false);
      acknowledge();
      await Promise.all([first, second]);
      expect(complete).toBe(true);
    } finally {
      acknowledge();
      await Promise.all([first, second]);
    }
  });

  it('removes each acknowledged child PID while another exact cleanup is still pending', async () => {
    let firstAck: () => void = () => {};
    let secondAck: () => void = () => {};
    const firstClose = new Promise<void>((resolve) => {
      firstAck = resolve;
    });
    const secondClose = new Promise<void>((resolve) => {
      secondAck = resolve;
    });
    const entries = [
      { id: 'first', pid: 111, raw: firstClose },
      { id: 'second', pid: 222, raw: secondClose },
    ];
    const calls: string[] = [];
    const client = await startMcpClient(
      entries.map((entry) => ({
        id: entry.id,
        open: () =>
          Promise.resolve({
            childPid: entry.pid,
            listTools: () => Promise.resolve([]),
            callTool: () => Promise.resolve({ content: [], isError: false }),
            close: () => {
              calls.push(entry.id);
              return entry.raw;
            },
          }),
      })),
    );
    let quiet = false;
    const closing = client.close().then(() => {
      quiet = true;
    });
    try {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      expect(client.childPids).toEqual([111, 222]);
      expect(calls).toEqual(['first', 'second']);
      firstAck();
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      expect(client.childPids).toEqual([222]);
      expect(quiet).toBe(false);
      secondAck();
      await closing;
      expect(quiet).toBe(true);
      expect(client.childPids).toEqual([]);
      await client.close();
      expect(calls).toEqual(['first', 'second']);
    } finally {
      firstAck();
      secondAck();
      await closing;
    }
  });

  it.each(['throw', 'reject'])(
    'retains a %s cleanup fault for later reporters without double-closing',
    async (mode) => {
      const fault = new Error('cleanup refused');
      let closes = 0;
      const client = await startMcpClient([
        {
          id: 'fault',
          open: () =>
            Promise.resolve({
              childPid: 123,
              listTools: () => Promise.resolve([]),
              callTool: () => Promise.resolve({ content: [], isError: false }),
              close: () => {
                closes += 1;
                if (mode === 'throw') throw fault;
                return Promise.reject(fault);
              },
            }),
        },
      ]);
      await client.close();
      const seen: { server: string; fault: unknown }[] = [];
      const reporter = (server: string, cause: unknown): void => {
        seen.push({ server, fault: cause });
      };
      await client.close(reporter);
      await client.close(reporter);
      expect(closes).toBe(1);
      expect(seen).toEqual([{ server: 'fault', fault }]);
      expect(client.childPids).toEqual([123]);
      await expect(
        client.capability.call({ server: 'fault', tool: 'echo', args: {} }),
      ).rejects.toMatchObject({ name: 'McpNoConnectionError' });
    },
  );

  it('reports a rejecting close through onCloseError', async () => {
    // **The callback existed and was unreachable.** `SdkConnection.close()` routed through `safeClose`, which
    // swallows — so no REAL adapter could ever trigger the reporter the manager offered and the host could
    // pass. Wired end to end, dead in the middle. `safeClose` now belongs to the connect-failure path only,
    // where an original error must not be masked.
    const boom = new Error('transport wedged');
    const client = await startMcpClient([
      {
        id: 'bad',
        open: () =>
          Promise.resolve({
            listTools: () => Promise.resolve([]),
            callTool: () => Promise.resolve({ content: [], isError: false }),
            close: () => Promise.reject(boom),
          }),
      },
    ]);
    const seen: { id: string; cause: unknown }[] = [];
    await client.close((id, cause) => seen.push({ id, cause }));
    expect(seen).toEqual([{ id: 'bad', cause: boom }]);
  });

  it('still resolves when no reporter is supplied — the default stays best-effort', async () => {
    const client = await startMcpClient([
      {
        id: 'bad',
        open: () =>
          Promise.resolve({
            listTools: () => Promise.resolve([]),
            callTool: () => Promise.resolve({ content: [], isError: false }),
            close: () => Promise.reject(new Error('wedged')),
          }),
      },
    ]);
    await expect(client.close()).resolves.toBeUndefined();
  });
});
