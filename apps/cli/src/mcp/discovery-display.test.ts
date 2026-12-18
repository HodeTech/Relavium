import { mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpDiscovery } from '@relavium/mcp';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { prepareMcpRegistration } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  mcpDiscoveryInvalidation,
  mcpDiscoveryKey,
  readMcpToolDisplay,
  retainMcpDiscovery,
} from './discovery-cache.js';
import { readMcpManagementView } from './management-view.js';
import { readMcpRegistrations, type LocalMcpRegistration } from './registrations.js';

describe.skipIf(process.platform === 'win32')('Optional MCP display index', () => {
  let home: string, key: string, folder: string, index: string, row: LocalMcpRegistration;
  const context = () => ({ home, cwd: home });
  const secret = 'sk-proj-' + 'b'.repeat(42);
  const live: McpDiscovery = {
    identity: { protocolVersion: '2025-11-25', peerVersion: 'fixture', toolListRevision: 0 },
    tools: ['lookup.page', 'show', '[Ctrl+Y]', secret].map((name) => ({
      name,
      description: 'never-persist-this',
      inputSchema: { type: 'object', properties: { privateParam: { type: 'string' } } },
    })),
  };
  const save = (start = Date.now(), snapshot = live, still = () => true) =>
    retainMcpDiscovery(context(), row, key, snapshot, start, () => undefined, still);
  const read = () => readMcpToolDisplay(context(), row);
  beforeEach(async () => {
    await preparePermissionState();
    home = mkdtempSync(join(tmpdir(), 'mcp-display-'));
    folder = join(home, '.relavium', 'mcp-cache');
    index = join(folder, 'display-v1');
    prepareMcpRegistration(context(), {
      action: 'add',
      registration: { name: 'docs', transport: 'http', url: 'https://fixture.invalid/page' },
    }).publish();
    const selected = readMcpRegistrations(context())[0];
    if (!selected) throw new Error('missing entry');
    row = selected;
    const partition = await mcpDiscoveryKey(context(), row);
    if (!partition) throw new Error('missing connection');
    key = partition;
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  });
  it('reopens only admitted safe names and leaves shell projection and v1 digest-only', async () => {
    expect(await save()).toBe(true);
    expect((await read())?.rows).toMatchObject([
      { name: 'lookup.page', id: 'mcp_docs_lookup_page' },
      { name: 'show' },
      { reason: 'withheld' },
      { reason: 'withheld' },
    ]);
    expect(statSync(index).mode & 0o777).toBe(0o600);
    expect(readFileSync(index, 'utf8')).not.toMatch(/never-persist|privateParam|Ctrl|sk-proj/u);
    expect(readFileSync(join(folder, 'v1', key), 'utf8')).not.toContain('lookup');
    expect(JSON.stringify(await readMcpManagementView(context()))).not.toContain('lookup');
    rmSync(index);
    expect(await read()).toBeUndefined();
    expect((await readMcpManagementView(context())).registrations[0]?.tools).toBe(4);
  });
  it('rejects same-id substitutions, checksum damage, and an older writer replacing identical bytes', async () => {
    expect(await save()).toBe(true);
    const data = readFileSync(index, 'utf8');
    writeFileSync(index, data.replace('lookup.page', 'lookup-page'));
    expect(await read()).toBeUndefined();
    writeFileSync(index, data);
    const file = join(folder, 'v1', key);
    writeFileSync(file + '.new', readFileSync(file), { mode: 0o600 });
    renameSync(file + '.new', file);
    expect(await read()).toBeUndefined();
  });
  it('does not report ties and late generations as saved, or refresh on failed admission', async () => {
    const now = Date.now();
    expect(await save(now)).toBe(true);
    const empty = { ...live, tools: [] };
    expect(await save(now, empty)).toBe(false);
    expect(await save(now - 1, empty)).toBe(false);
    for (const start of [now, now - 1]) {
      const observe = mcpDiscoveryInvalidation(home, key, start);
      observe?.('docs', empty);
      expect((await read())?.rows).toHaveLength(4);
    }
    expect(await save(Date.now(), empty, () => false)).toBe(false);
    expect((await read())?.rows).toHaveLength(4);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now + 3601000);
    expect(await read()).toBeUndefined();
  });
  it.each([false, true])(
    'reconciles a later partial listing with a concurrently saved check (prior cache %s)',
    async (prior) => {
      const time = Date.now() - 100;
      if (prior) expect(await save(time, { ...live, tools: [] })).toBe(true);
      const observe = mcpDiscoveryInvalidation(home, key, time + 2);
      expect(await save(time + 1)).toBe(true);
      const partial: McpDiscovery = { ...live, tools: [], hasUnadmittedTools: true };
      observe?.('docs', partial);
      expect(await save(time + 2, partial)).toBe(false);
      expect(await read()).toBeUndefined();
    },
  );
  it.each([0, 1])(
    'keeps a competing winner whose start is at or after the partial listing (delta %i)',
    async (delta) => {
      const time = Date.now() - 100;
      const observe = mcpDiscoveryInvalidation(home, key, time);
      expect(await save(time + delta)).toBe(true);
      observe?.('docs', { ...live, tools: [], hasUnadmittedTools: true });
      expect((await read())?.rows).toHaveLength(4);
    },
  );
  it('retires a changed original name even when normalization and schema agree', async () => {
    expect(await save()).toBe(true);
    const observe = mcpDiscoveryInvalidation(home, key);
    observe?.('docs', {
      ...live,
      tools: live.tools.map((t) => (t.name === 'lookup.page' ? { ...t, name: 'lookup-page' } : t)),
    });
    expect(await read()).toBeUndefined();
  });
  it('distinguishes empty discovery and loses the partition after disable', async () => {
    expect(await save(Date.now(), { ...live, tools: [] })).toBe(true);
    expect((await read())?.rows).toEqual([]);
    prepareMcpRegistration(context(), { action: 'disable', name: 'docs' }).publish();
    expect(await read()).toBeUndefined();
  });
});
