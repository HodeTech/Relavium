import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createClient, runMigrations, createModelSelectionStore } from '@relavium/db';
import { loadResolvedConfig } from './load.js';
import { globalConfigDir } from './paths.js';
import {
  projectModelKey,
  readProjectModelDefault,
  saveProjectModelDefault,
  modelScopeDefaults,
} from './project-model-default.js';

it('distinguishes a missing setting from an unreadable store or a protected choice', () => {
  const home = mkdtempSync(join(tmpdir(), 'project-binding-'));
  try {
    const cwd = join(home, 'project');
    mkdirSync(cwd);
    const loaded = loadResolvedConfig({ cwd, home });
    const directory = globalConfigDir(home);
    mkdirSync(directory, { recursive: true });
    const path = join(directory, 'history.db');
    expect(readProjectModelDefault(loaded)).toBe(loaded);
    writeFileSync(path, 'unreadable');
    expect(() => readProjectModelDefault(loaded)).toThrow(/Cannot verify/);
    rmSync(path);
    const client = createClient(path);
    try {
      runMigrations(client.db);
      expect(readProjectModelDefault(loaded)).toBe(loaded);
      const ownerId = projectModelKey(cwd, home);
      if (!ownerId) throw new Error('Missing identity.');
      createModelSelectionStore(client.db).compareAndSet({ scope: 'project', ownerId }, 0, {
        version: 1,
        scope: 'project',
        planRevision: 'b'.repeat(64),
        entries: [
          {
            provider: 'openai',
            model: 'gpt-5.4-mini',
            index: 0,
            maxAttempts: 2,
            deployment: {
              provider: 'openai',
              kind: 'official',
              route: 'responses',
              routeKey: 'a'.repeat(64),
              protocol: 'openai-responses',
            },
          },
        ],
      });
      expect(() => readProjectModelDefault(loaded)).toThrow(/protected model selection/);
      createModelSelectionStore(client.db).compareAndSet({ scope: 'project', ownerId }, 1, null);
      expect(readProjectModelDefault(loaded)).toBe(loaded);
      expect(modelScopeDefaults(loaded, client.db).project).toBeUndefined();
      expect(
        saveProjectModelDefault(
          client.db,
          cwd,
          home,
          { provider: 'openai', modelId: 'gpt-5' },
          undefined,
        ),
      ).toBe(false);
    } finally {
      client.sqlite.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('stops shell and Home before falling back when a migrated project store is missing', () => {
  const home = mkdtempSync(join(tmpdir(), 'project-missing-'));
  const directory = globalConfigDir(home);
  mkdirSync(directory, { recursive: true });
  const client = createClient(join(directory, 'history.db'));
  try {
    runMigrations(client.db);
    const cwd = join(home, 'project');
    mkdirSync(cwd);
    const loaded = loadResolvedConfig({ cwd, home });
    const scope = modelScopeDefaults(loaded, client.db).project;
    const selected = { provider: 'openai', modelId: 'gpt-5' };
    expect(saveProjectModelDefault(client.db, cwd, home, selected, scope)).toBe(true);
    expect(readProjectModelDefault(loaded).config.chat.defaultModel).toBe('gpt-5');
    client.sqlite.exec('DROP TABLE project_chat_model_defaults');
    expect(() => readProjectModelDefault(loaded)).toThrow(/saved project model/);
    expect(() => modelScopeDefaults(loaded, client.db)).toThrow(/saved project model/);
  } finally {
    client.sqlite.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it('refuses a replaced project directory even when the old and new defaults are both empty', () => {
  const home = mkdtempSync(join(tmpdir(), 'project-replaced-'));
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const cwd = join(home, 'project');
    mkdirSync(cwd);
    const loaded = loadResolvedConfig({ cwd, home });
    const expected = modelScopeDefaults(loaded, client.db).project;
    expect(expected).toBeDefined();
    renameSync(cwd, join(home, 'old'));
    mkdirSync(cwd);
    const choice = { provider: 'openai', modelId: 'gpt-5' };
    expect(saveProjectModelDefault(client.db, cwd, home, choice, expected)).toBe(false);
    const latest = modelScopeDefaults(loaded, client.db).project;
    expect(latest?.key).not.toEqual(expected?.key);
    expect(latest?.choice).toBeUndefined();
    expect(saveProjectModelDefault(client.db, cwd, home, choice, latest)).toBe(true);
  } finally {
    client.sqlite.close();
    rmSync(home, { recursive: true, force: true });
  }
});
