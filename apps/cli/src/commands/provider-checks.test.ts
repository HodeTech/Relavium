import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModelDiagnosticStore } from '@relavium/db';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { globalConfigDir } from '../config/paths.js';
import { captureIo } from '../test-support.js';
import { executeLazyCommand } from './lazy-dispatch.js';
import { openLocalDb } from '../db/open.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'relavium-checks-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Unexpected network request');
    }),
  );
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

async function read(page?: string, json = true, width?: number) {
  const output = width
    ? captureIo({ TERM: 'xterm', NO_COLOR: '1', COLUMNS: String(width) })
    : captureIo();
  const code = await executeLazyCommand(
    'provider.checks',
    { positionals: [], options: { page } },
    {
      io: width ? { ...output.io, stdinIsTty: true, stdoutIsTty: true } : output.io,
      global: { cwd: home, json, color: false, configPath: undefined, verbosity: 'normal' },
    },
  );
  expect(code).toBe(0);
  expect(output.err()).toBe('');
  return output.out();
}

it('reads nothing on a new home and never creates a database', async () => {
  expect(await read()).toBe('');
  expect(await read(undefined, false)).toContain('No model checks');
  await expect(read('0')).rejects.toThrow('--page');
  await expect(read('2junk')).rejects.toThrow('--page');
  expect(existsSync(globalConfigDir(home))).toBe(false);
});

it('keeps uncertain deliveries visible after removal and separates checks from actual charges', async () => {
  const local = openLocalDb(home);
  try {
    const store = createModelDiagnosticStore(local.db);
    for (let n = 0; n < 52; n++) {
      const receipt = store.begin({
        id: randomUUID(),
        provider: 'example-ai',
        model: 'Lab/Model',
        routeKey: 'a'.repeat(64),
        operation: 'probe',
        bindingRevision: 1,
        startedAt: n + 1,
        billing: 'provider-managed',
      });
      if (n !== 0)
        store.finish(receipt, n + 2, {
          kind: 'complete',
          usage: { kind: 'complete', usage: { inputTokens: 3, outputTokens: 2 } },
        });
    }
  } finally {
    local.close();
  }
  for (const width of [80, 100]) {
    const screen = await read('1', false, width);
    expect(screen).toContain('Model');
    expect(screen).toContain('example-ai/Lab/Model');
    expect(screen).toContain('May have run');
    expect(screen).toContain('Route fingerprint');
    expect(new Set(screen.match(/1970-01-01T00:00:00\.[0-9]{3}Z/gu)).size).toBe(50);
    expect(screen).toContain('relavium provider checks --page 2');
  }
  const text = await read('1', false);
  expect(text).toContain('May have run');
  expect(text).toContain('Check the account');
  expect(text).toContain('relavium provider checks --page 2');
  const first = (await read())
    .trim()
    .split('\n')
    .map((line): unknown => JSON.parse(line));
  expect(first).toHaveLength(50);
  expect(first[0]).toMatchObject({
    status: 'pending',
    provider: 'example-ai',
    model: 'Lab/Model',
    usage: null,
    charge: null,
    nextPage: 2,
  });
  expect(first[1]).toMatchObject({
    status: 'complete',
    charge: null,
    usage: { kind: 'complete', inputTokens: 3, outputTokens: 2 },
  });
  expect(JSON.stringify(first)).not.toContain('a'.repeat(64));
  const last = (await read('2'))
    .trim()
    .split('\n')
    .map((line): unknown => JSON.parse(line));
  expect(last).toHaveLength(2);
  expect(last[0]).toMatchObject({ nextPage: null });
  expect(await read('3')).toBe('');
});
