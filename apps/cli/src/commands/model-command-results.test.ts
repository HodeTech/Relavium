import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadResolvedConfig } from '../config/load.js';
import { createModelSelectionStore } from '@relavium/db';
import { projectModelKey, readProjectModelDefault } from '../config/project-model-default.js';
import { openSessionStore } from '../history/session-open.js';
import { captureIo } from '../test-support.js';
import { executeLazyCommand } from './lazy-dispatch.js';
import type { CommandInput } from './input.js';

describe('headless model management', () => {
  let home: string, cwd: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'model-management-'));
    cwd = join(home, 'project');
    mkdirSync(join(cwd, '.git'), { recursive: true });
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });
  async function run(id: string, positionals: string[], options: CommandInput['options'] = {}) {
    const captured = captureIo({
      OPENAI_API_KEY: 'synthetic-fixture-key',
      GEMINI_API_KEY: 'synthetic-fixture-key',
    });
    const code = await executeLazyCommand(
      id,
      { positionals, options },
      {
        io: captured.io,
        global: { cwd, json: true, configPath: undefined, color: false, verbosity: 'normal' },
      },
    );
    expect(captured.out()).not.toContain('synthetic-fixture-key');
    const lines = captured.out().trim().split('\n');
    expect(lines).toHaveLength(1);
    const result: unknown = JSON.parse(lines[0] ?? '');
    return { code, result };
  }
  it('returns one record for invalid references, missing routes and successful preference changes', async () => {
    for (const id of [
      'models.alias',
      'models.favorite',
      'models.add',
      'models.default',
      'models.hide',
      'models.show',
    ]) {
      expect(await run(id, ['not-qualified'])).toMatchObject({
        code: 2,
        result: { status: 'refused', reason: 'invalid_invocation' },
      });
    }
    expect(await run('provider.add', ['local-demo'], { protocol: 'openai-chat' })).toMatchObject({
      code: 2,
      result: { action: 'provider add', status: 'refused', reason: 'invalid_invocation' },
    });
    expect(await run('models.favorite', ['missing-connection/model'])).toMatchObject({
      code: 2,
      result: { status: 'refused' },
    });
    const value = 'openai/gpt-5';
    for (const remove of [false, true]) {
      expect(await run('models.favorite', [value], { remove })).toMatchObject({
        code: 0,
        result: { status: 'ok', favorite: !remove },
      });
    }
    expect(await run('models.alias', [value, 'local'])).toMatchObject({
      code: 0,
      result: { alias: 'local' },
    });
    expect(await run('models.alias', [value, ''])).toMatchObject({
      code: 0,
      result: { alias: null },
    });
    expect(await run('models.default', ['inherit'], { scope: 'project' })).toMatchObject({
      code: 0,
      result: { inherited: true },
    });
  });
  it('keeps a cleared protected revision distinct from a missing project identity', async () => {
    const ownerId = projectModelKey(cwd, home);
    if (!ownerId) throw new Error('Missing project identity');
    const opened = openSessionStore(home);
    try {
      createModelSelectionStore(opened.db).compareAndSet({ scope: 'project', ownerId }, 0, null);
    } finally {
      opened.close();
    }
    for (const choice of ['openai/gpt-5', 'inherit']) {
      expect(await run('models.default', [choice], { scope: 'project' })).toMatchObject({
        code: 2,
        result: { status: 'refused', reason: 'invalid_preference' },
      });
    }
  });
  it.each(['user', 'project'])(
    'rejects an incompatible official tool protocol for the %s default',
    async (scope) => {
      expect(await run('models.default', ['openai/gpt-5'], { scope })).toMatchObject({ code: 0 });
      for (const model of ['openai/gpt-6.1-terra', 'gemini/gemini-3.5-live-translate-preview']) {
        expect(await run('models.default', [model], { scope })).toMatchObject({
          code: 2,
          result: { status: 'refused', reason: 'tools_unsupported' },
        });
        const loaded = readProjectModelDefault(loadResolvedConfig({ cwd, configPath: undefined }));
        expect(loaded.config.chat).toMatchObject({
          defaultModel: 'gpt-5',
          defaultProvider: 'openai',
        });
      }
    },
  );
  it('routes clear to the custom default route before approval', async () => {
    const provider = 'local-demo';
    const file = join(cwd, 'local.toml');
    writeFileSync(
      file,
      `schema_version = 1
id = "local-demo"
name = "Demo"
protocol = "openai-chat"
base_url = "http://127.0.0.1:18088/v1"
[auth]
mode = "none"
[[models]]
id = "demo"
kind = "chat"
`,
      { mode: 0o600 },
    );
    expect(await run('provider.import', [file])).toMatchObject({ code: 0 });
    expect(await run('models.pricing', ['demo'], { provider, clear: true })).toMatchObject({
      code: 2,
      result: { reason: 'route_not_approved' },
    });
  });
  it('reports the shipped-only catalog truth and refuses an unconfigured update', async () => {
    expect(await run('catalog.status', [])).toMatchObject({
      code: 0,
      result: { status: 'partial', reason: 'unconfigured' },
    });
    expect(await run('catalog.update', [])).toMatchObject({
      code: 2,
      result: { status: 'refused', reason: 'unconfigured' },
    });
  });
});
