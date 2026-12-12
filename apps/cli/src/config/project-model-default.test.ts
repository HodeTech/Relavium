import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createClient, runMigrations, createModelSelectionStore } from '@relavium/db';
import { loadResolvedConfig } from './load.js';
import { globalConfigDir } from './paths.js';
import { projectModelKey, readProjectModelDefault } from './project-model-default.js';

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
    } finally {
      client.sqlite.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
