import { mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NOTE_DEFAULTS } from '@relavium/shared';
import { expect, it } from 'vitest';

import { localNoteDay, encodeNote } from './format.js';
import { ChatNotes } from './port.js';

it('reuses checked note bytes across warm snapshots and fits 200 notes without file access in projection', () => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'relavium-notes-perf-'));
  try {
    const home = join(root, 'home');
    const cwd = join(root, 'project');
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(cwd);
    const now = Date.parse('2026-11-30T12:00:00Z');
    const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false, () => now);
    expect(notes.remember('project', 'Notes from a controlled fixture.')).toContain('Note saved');
    const scopes = join(home, '.relavium/notes-v1/projects');
    const key = readdirSync(scopes)[0];
    if (key === undefined) throw new Error('Expected a project scope');
    const folder = join(scopes, key);
    for (let i = 0; i < 199; i += 1) {
      const id = `p-${i.toString(16).padStart(8, '0')}`;
      const bytes = encodeNote({
        id,
        scope: 'project',
        origin: 'user',
        status: 'active',
        summary: `Test fixture note number ${i}, with a competing projection priority.`,
        created: new Date(now).toISOString(),
        updated: new Date(now).toISOString(),
        touched: localNoteDay(now),
      });
      writeFileSync(join(folder, id + '.md'), bytes, { mode: 0o600 });
    }
    expect(notes.reload().project?.notes).toHaveLength(200);
    const samples: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      const start = performance.now();
      notes.reload();
      samples.push(performance.now() - start);
    }
    const p95 = samples.toSorted((a, b) => a - b)[Math.floor(samples.length * 0.95)];
    if (process.env['RELAVIUM_NOTES_PERF'] === '1') {
      process.stdout.write(`Notes warm read (200): p95 ${p95?.toFixed(2)} ms\n`);
      expect(p95).toBeLessThanOrEqual(5);
    }
    rmSync(folder, { recursive: true });
    expect(notes.projection().tokens).toBeLessThanOrEqual(2_000);
    expect(notes.projection().project + notes.projection().omitted).toBe(200);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
