import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  renameSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpDiscovery } from '@relavium/mcp';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { prepareMcpRegistration, withMcpOperatorClaim } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  mcpDiscoveryInvalidation,
  mcpDiscoveryKey,
  readMcpToolDisplay,
  readMcpDiscoverySummaries,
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
  it.each([false, true])(
    'does not let a late complete check revive an earlier result after partial discovery (prior %s)',
    async (prior) => {
      const t = Date.now() - 100;
      const partial: McpDiscovery = { ...live, tools: [], hasUnadmittedTools: true };
      if (prior) expect(await save(t + 1)).toBe(true);
      const invalidate = mcpDiscoveryInvalidation(home, key, t + 2);
      const confirmed = invalidate('docs', partial);
      expect(await save(t + 2, partial)).toBe(false);
      expect(await save(t)).toBe(false);
      expect(await save(t + 1)).toBe(false);
      expect(await save(t + 2)).toBe(false);
      expect(confirmed).toBe(true);
      expect(await read()).toBeUndefined();
      expect(await readMcpDiscoverySummaries(home)(context(), row)).toBeUndefined();
      expect(readFileSync(join(folder, 'v1', key), 'utf8')).not.toMatch(
        /lookup|protocolVersion|peer|tools|privateParam/u,
      );
      expect(await save(t + 3)).toBe(true);
      expect((await read())?.rows).toHaveLength(4);
    },
  );
  it('reports uncertain cleanup and withholds names and counts under contention', async () => {
    const t = Date.now() - 100;
    expect(await save(t)).toBe(true);
    const before = readMcpDiscoverySummaries(home);
    const invalidate = mcpDiscoveryInvalidation(home, key, t + 1);
    const confirmed = withMcpOperatorClaim(home, () =>
      invalidate('docs', { ...live, tools: [], hasUnadmittedTools: true }),
    );
    expect(await read()).toBeUndefined();
    expect(await readMcpDiscoverySummaries(home)(context(), row)).toBeUndefined();
    expect(await before(context(), row)).toBeUndefined();
    expect(confirmed).toBe(false);
    expect(await save(t + 1)).toBe(false);
    expect(await save(t + 2)).toBe(true);
    expect((await read())?.rows).toHaveLength(4);
  });
  it('remembers a partial locally while the first complete writer is in flight and publication is busy', async () => {
    const now = Date.now() - 50;
    const observe = mcpDiscoveryInvalidation(home, key, now);
    const result = withMcpOperatorClaim(home, () =>
      observe('docs', { ...live, tools: [], hasUnadmittedTools: true }),
    );
    expect(result).toBe(false);
    expect(await save(now - 1)).toBe(false);
    expect(await read()).toBeUndefined();
    expect(await save(now + 1)).toBe(true);
  });
  it('does not evict a live retirement to admit a late check, then reclaims expired slots', async () => {
    const now = Date.now();
    const target = join(folder, 'v1');
    expect(await save(now - 10)).toBe(true);
    rmSync(join(target, key));
    for (let i = 0; i < 64; i++) {
      const connection = i.toString(16).padStart(64, '0');
      writeFileSync(
        join(target, connection),
        JSON.stringify({ v: 'retired-v1', connection, startedAt: now - 1, observedAt: now }),
        { mode: 0o600 },
      );
    }
    expect(await save(now)).toBe(false);
    expect(readdirSync(target)).toHaveLength(64);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now + 3_601_000);
    expect(await save(now)).toBe(false);
    expect(await save()).toBe(true);
    expect(readdirSync(target)).toEqual([key]);
    expect((await read())?.rows).toHaveLength(4);
  });
  recordingCase(
    'retains local retirement and reports a blocked live publication once',
    async () => {
      expect(await save()).toBe(true);
      const notify = vi.fn(() => {
        throw new Error('unavailable notice');
      });
      const observe = mcpDiscoveryInvalidation(home, key, notify);
      if (!observe) throw new Error('Expected a cache generation');
      const invalidate = observe('docs', live);
      expect(notify).not.toHaveBeenCalled();
      await verifyRecording(['cleanup_failed'], () => {
        withMcpOperatorClaim(home, () => {
          invalidate();
          invalidate();
        });
      });
      expect(notify).toHaveBeenCalledExactlyOnceWith(
        'Older MCP check may appear elsewhere. Test again.',
      );
      expect(await read()).toBeUndefined();
      expect(await readMcpDiscoverySummaries(home)(context(), row)).toBeUndefined();
      // The original observer can still retry and retire that generation on disk.
      invalidate();
      expect(readFileSync(join(folder, 'v1', key), 'utf8')).toContain('retired-v1');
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
