import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { INGRESS_BOUNDS } from './ingress-bounds.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { STDIO_DEFAULT_MAX_BUFFER_SIZE } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { McpAbortedError } from './deadlines.js';

import {
  collectAllTools,
  MAX_TOOL_PAGES,
  openStdioConnection,
  type ToolListPage,
} from './sdk-stdio.js';

it('the installed stdio client closes on a resource beyond its receive buffer', async () => {
  expect(STDIO_DEFAULT_MAX_BUFFER_SIZE).toBe(10 * 1024 * 1024);
  const connection = await openStdioConnection('sample', {
    command: process.execPath,
    env: {},
    args: [
      fileURLToPath(new URL('../test-fixtures/binary-resource-mcp-server.mjs', import.meta.url)),
    ],
  });
  try {
    expect(connection.childPid).toBeDefined();
    expect(connection.discoveryIdentity?.()).toBeDefined();
    await expect(connection.callTool('sample', { large: false })).rejects.toMatchObject({
      reason: 'not_started',
    });
    await connection.listTools();
    expect(await connection.callTool('sample', { large: false })).toMatchObject({
      isError: false,
      content: [
        { type: 'text', text: 'Attached sample' },
        { type: 'non_text', kind: 'resource' },
      ],
    });
    await expect(connection.callTool('sample', { large: true })).rejects.toThrow();
    await vi.waitFor(
      () => {
        expect(connection.discoveryIdentity?.()).toBeUndefined();
        expect(connection.childPid).toBeUndefined();
      },
      { timeout: 5000 },
    );
  } finally {
    await connection.close();
  }
}, 20000);

describe('collectAllTools (tools/list pagination)', () => {
  it('follows nextCursor across pages and aggregates every tool (not just page 1)', async () => {
    const pages: Record<string, ToolListPage> = {
      undefined: { tools: [{ name: 'a', inputSchema: {} }], nextCursor: 'c1' },
      c1: {
        tools: [
          { name: 'b', inputSchema: {} },
          { name: 'c', inputSchema: {} },
        ],
        nextCursor: 'c2',
      },
      c2: { tools: [{ name: 'd', inputSchema: {} }] }, // no nextCursor ⇒ the last page
    };
    const { tools, complete } = await collectAllTools((cursor) =>
      Promise.resolve(pages[String(cursor)]!),
    );
    expect(tools.map((t) => t.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(complete).toBe(true);
  });

  it('maps description (omitted when absent) + inputSchema', async () => {
    const { tools, complete } = await collectAllTools(() =>
      Promise.resolve({
        tools: [{ name: 'x', description: 'hi', inputSchema: { type: 'object' } }],
      }),
    );
    expect(tools).toEqual([{ name: 'x', description: 'hi', inputSchema: { type: 'object' } }]);
    expect(complete).toBe(true);
  });

  it('records exact-limit discovery as partial when a continuation remains', async () => {
    const tools = Array.from({ length: INGRESS_BOUNDS.toolsPerServer }, (_, i) => ({
      name: 'tool_' + i,
      inputSchema: { type: 'object' },
    }));
    const list = vi.fn(() => Promise.resolve({ tools, nextCursor: 'next' }));
    await expect(collectAllTools(list)).resolves.toEqual({ tools, complete: false });
    expect(list).toHaveBeenCalledTimes(1);
    await expect(collectAllTools(() => Promise.resolve({ tools }))).resolves.toEqual({
      tools,
      complete: true,
    });
  });

  it('fails closed when a hostile server never exhausts the cursor (bounded by MAX_TOOL_PAGES)', async () => {
    await expect(
      collectAllTools(() =>
        Promise.resolve({ tools: [{ name: 'loop', inputSchema: {} }], nextCursor: 'again' }),
      ),
    ).rejects.toThrow(String(MAX_TOOL_PAGES));
  });
});

describe('the pid latch stops looking when its registration is released (ADR-0088 §1.3)', () => {
  it('releases an unused PID sampler when connect is already aborted before SDK entry', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const start = vi.spyOn(StdioClientTransport.prototype, 'start');
    const close = vi.spyOn(StdioClientTransport.prototype, 'close');
    const controller = new AbortController();
    controller.abort();
    const before = vi.getTimerCount();
    try {
      await expect(
        openStdioConnection(
          'pre-aborted',
          { command: process.execPath, env: {} },
          controller.signal,
        ),
      ).rejects.toBeInstanceOf(McpAbortedError);
      // A bounded refusal must also release the empty native owner, without spawning.
      expect(start).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(before);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      start.mockRestore();
      close.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  /**
   * **The poll had no owner, and unref'd is what hid it.** `latchPid` clears its own interval once a pid
   * appears — but a spawn that FAILS never produces one, and `ENOENT` on a typo'd `command` is the ordinary
   * case. So a failed connect left a 20 ms poller running for the life of the process, once per attempt.
   * Measured before the fix: three failed spawns, 42 poll invocations in the following 300 ms, still climbing.
   *
   * `process.getActiveResourcesInfo()` does NOT report unref'd handles, which is why the first attempt at
   * this test saw a delta of zero and looked clean. Counting the interval's own work is the observation that
   * distinguishes "stopped" from "invisible".
   */
  it('stops polling after a spawn that never produced a pid', async () => {
    vi.useFakeTimers();
    try {
      await openStdioConnection('nope', {
        command: '/nonexistent/relavium-latch-probe',
        env: {},
      }).catch(() => undefined);
      // Allow the actual failed-spawn close callback to release registration and its poll.
      await vi.advanceTimersByTimeAsync(10_000);
      const before = vi.getTimerCount();
      await vi.advanceTimersByTimeAsync(1_000);
      // A live 20 ms interval re-arms itself forever, so it is still counted after any advance.
      expect(before).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);
});
