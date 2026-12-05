import { mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NOTE_DEFAULTS, type NoteScope } from '@relavium/shared';
import { expect, it } from 'vitest';

import { encodeNote, localNoteDay } from './format.js';
import { proposalContent } from './gate.js';
import { ChatNotes } from './port.js';

const BENCHMARK = process.env['RELAVIUM_NOTES_PERF'] === '1';
const NOW = Date.parse('2026-11-30T12:00:00Z');
const STAMP = new Date(NOW).toISOString();
const QUOTE = 'For this fixture I always review the audit results.';

function temporaryRoot() {
  return mkdtempSync(join(realpathSync.native(tmpdir()), 'relavium-notes-perf-'));
}

function chatAt(root: string) {
  const home = join(root, 'home');
  const cwd = join(root, 'project');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(cwd);
  return { home, open: () => new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false, () => NOW) };
}

function seed(folder: string, scope: NoteScope) {
  for (let i = 0; i < 99; i += 1) {
    const id = `${scope === 'project' ? 'p' : 'g'}-${i.toString(16).padStart(8, '0')}`;
    const summary = `Test fixture note number ${i}, with a competing projection priority.`;
    const body = (summary + ' This is an ordinary project decision. ')
      .repeat(3)
      .slice(0, 40 + i * 2);
    writeFileSync(
      join(folder, `${id}.md`),
      encodeNote({
        id,
        scope,
        origin: 'user',
        status: 'active',
        summary,
        body,
        created: STAMP,
        updated: STAMP,
        touched: localNoteDay(NOW),
      }),
      { mode: 0o600 },
    );
  }
}

function elapsed(samples: number[], work: () => unknown): void {
  const start = performance.now();
  work();
  samples.push(performance.now() - start);
}

function requireP95(label: string, samples: readonly number[], limit: number): void {
  const p95 = samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
  if (p95 === undefined) throw new Error('Expected measured samples');
  process.stdout.write(`Notes ${label}: p95 ${p95.toFixed(3)} ms (${samples.length} samples)\n`);
  expect(p95, label).toBeLessThanOrEqual(limit);
}

it('fits 200 notes across two scopes without file access in projection', () => {
  const root = temporaryRoot();
  try {
    const { home, open } = chatAt(root);
    const notes = open();
    expect(notes.remember('project', 'Project Notes from a controlled fixture.')).toContain(
      'Note saved',
    );
    expect(notes.remember('global', 'Global Notes from a controlled fixture.')).toContain(
      'Note saved',
    );
    const store = join(home, '.relavium/notes-v1');
    const projects = join(store, 'projects');
    const key = readdirSync(projects)[0];
    if (key === undefined) throw new Error('Expected a project scope');
    const folder = join(projects, key);
    seed(folder, 'project');
    seed(join(store, 'global'), 'global');
    const loaded = notes.reload();
    expect(loaded.project?.notes).toHaveLength(100);
    expect(loaded.global?.notes).toHaveLength(100);
    if (BENCHMARK) {
      const warm: number[] = [];
      const cold: number[] = [];
      const capture: number[] = [];
      const recall: number[] = [];
      for (let i = 0; i < 50; i += 1) {
        const fresh = open();
        elapsed(cold, () => fresh.reload());
        elapsed(capture, () => fresh.projection());
        elapsed(warm, () => notes.reload());
        elapsed(recall, () => notes.beginTurn().noteRecall?.({ query: 'test fixture' }));
      }
      requireP95('warm load, 200 split across two scopes', warm, 5);
      requireP95('cold in-process load, warm OS cache', cold, 15);
      requireP95('memoised region capture', capture, 1);
      requireP95('lookup', recall, 5);
    }
    rmSync(store, { recursive: true });
    const held = notes.projection();
    expect(held.tokens).toBeLessThanOrEqual(2_000);
    expect(held.project + held.global + held.omitted).toBe(200);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

it.skipIf(!BENCHMARK)(
  'meets the initial and initialized Notes publication budgets',
  () => {
    const root = temporaryRoot();
    try {
      const first: number[] = [];
      const automatic: number[] = [];
      const inbox: number[] = [];
      const contentGate: number[] = [];
      for (let i = 0; i < 40; i += 1) {
        const fixture = mkdtempSync(join(root, 'sample-'));
        const { open } = chatAt(fixture);
        const notes = open();
        notes.ready();
        notes.recordSubmitted({ text: QUOTE });
        const propose = (summary: string) => {
          const delegate = notes.beginTurn().noteProposal;
          if (delegate === undefined || !delegate.admit())
            throw new Error('Missing admitted proposal');
          return () => delegate.propose({ scope: 'project', summary, quote: QUOTE });
        };
        notes.setMode('auto');
        const initial = propose('The first review preference is simple.');
        let result: ReturnType<typeof initial> | undefined;
        if (i < 25)
          elapsed(first, () => {
            result = initial();
          });
        else result = initial();
        expect(result).toBe('saved');
        const later = propose('The project records audit settings.');
        elapsed(automatic, () => {
          result = later();
        });
        expect(result).toBe('saved');
        notes.setMode('ask');
        const pending = propose('Review results use a fixed format.');
        elapsed(inbox, () => {
          result = pending();
        });
        expect(result).toBe('inbox');
        elapsed(contentGate, () =>
          proposalContent(
            'The project records audit settings.',
            'Stable documentation. '.repeat(26),
            QUOTE,
          ),
        );
      }
      requireP95('first publication', first, 80);
      requireP95('initialized automatic save', automatic, 45);
      requireP95('initialized inbox save', inbox, 45);
      requireP95('content gate', contentGate, 1);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  },
  30_000,
);
