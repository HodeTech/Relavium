import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import { instructionStateChild, instructionStateDirectory } from '../instructions/owned-state.js';

import { notesDigest, recoverNotes, type NoteRoute } from './journal.js';

const dirs: string[] = [];
function rig() {
  const home = mkdtempSync(join(realpathSync.native(tmpdir()), 'notes-crash-'));
  dirs.push(home);
  const owner = instructionStateDirectory(home, true);
  if (owner === undefined) throw new Error('Missing state directory');
  const root = instructionStateChild(owner, 'notes-v1', true);
  if (root === undefined) throw new Error('Missing Notes directory');
  const global = instructionStateChild(root, 'global', true);
  if (global === undefined) throw new Error('Missing global scope');
  const projects = instructionStateChild(root, 'projects', true);
  if (projects === undefined) throw new Error('Missing project directory');
  const key = 'a'.repeat(64);
  const project = instructionStateChild(projects, key, true);
  if (project === undefined) throw new Error('Missing project scope');
  const resolve = (route: NoteRoute) =>
    route.where === 'global' ? global : route.where === 'project' ? project : root;
  const put = (file: string, text: string) => writeFileSync(file, text, { mode: 0o600 });
  const operation = 'b'.repeat(32);
  const manifest = join(root.path, '.pending.json');
  const file = (route: NoteRoute) => join(resolve(route).path, route.name);
  return {
    home,
    root,
    resolve,
    put,
    manifest,
    key,
    file,
    journal: (
      effects: readonly { route: NoteRoute; before: string | null; after: string | null }[],
      pruneProject?: string,
    ) => put(manifest, JSON.stringify({ version: 1, operation, effects, pruneProject })),
    stage: (i: number, text: string) => put(join(root.path, `.tmp-notes-${operation}-${i}`), text),
    recover: () => withOwnedStateClaim(root, '.claim', () => recoverNotes(root, resolve)),
  };
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Notes intent recovery', () => {
  it.each([false, true])(
    'settles adoption if the source directory was removed before the intent cleared (%s)',
    (alreadyRemoved) => {
      const r = rig();
      const source = { where: 'project', key: r.key, name: 'p-0123abcd.md' } as const;
      const metadata = { ...source, name: '.meta.json' } as const;
      const target = { where: 'global', name: 'g-0123abcd.md' } as const;
      const folder = r.resolve(source).path;
      if (alreadyRemoved) {
        r.put(r.file(target), 'adopted note');
        rmdirSync(folder);
      } else {
        r.put(r.file(source), 'previous note');
        r.put(r.file(metadata), 'original metadata');
        r.stage(0, 'adopted note');
      }
      r.journal(
        [
          { route: target, before: null, after: notesDigest('adopted note') },
          { route: source, before: notesDigest('previous note'), after: null },
          { route: metadata, before: notesDigest('original metadata'), after: null },
        ],
        r.key,
      );
      const completed = withOwnedStateClaim(r.root, '.claim', () =>
        recoverNotes(
          r.root,
          (route) => {
            const current = r.resolve(route);
            return lstatSync(current.path, { throwIfNoEntry: false }) === undefined
              ? undefined
              : current;
          },
          (key) => {
            expect(key).toBe(r.key);
            expect(readFileSync(r.file(target), 'utf8')).toBe('adopted note');
            expect(lstatSync(r.file(source), { throwIfNoEntry: false })).toBeUndefined();
            expect(lstatSync(r.file(metadata), { throwIfNoEntry: false })).toBeUndefined();
            expect(lstatSync(r.manifest, { throwIfNoEntry: false })).toBeDefined();
            if (!alreadyRemoved) rmdirSync(folder);
          },
        ),
      );
      expect(completed).toBe(true);
      expect(lstatSync(r.manifest, { throwIfNoEntry: false })).toBeUndefined();
      expect(lstatSync(folder, { throwIfNoEntry: false })).toBeUndefined();
    },
  );

  it.each([0, 1, 2])('settles an interrupted move after %i publications', (published) => {
    const r = rig();
    const body = 'the private contents';
    const from = { where: 'project', key: r.key, name: 'p-0123abcd.md' } as const;
    const to = { where: 'global', name: 'g-0123abcd.md' } as const;
    if (published < 2) r.put(r.file(from), body);
    if (published > 0) r.put(r.file(to), body);
    else r.stage(0, body);
    r.journal([
      { route: to, before: null, after: notesDigest(body) },
      { route: from, before: notesDigest(body), after: null },
    ]);
    expect(r.recover()).toBe(true);
    expect(readFileSync(r.file(to), 'utf8')).toBe(body);
    expect(lstatSync(r.file(from), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(r.manifest, { throwIfNoEntry: false })).toBeUndefined();
  });

  it.each([0, 1])(
    'records dismissal before removing the pending note (%i prior publications)',
    (published) => {
      const r = rig();
      const pending = { where: 'global', name: 'g-01ab2345.md' } as const;
      const meta = { where: 'global', name: '.meta.json' } as const;
      const note = 'pending';
      const dismissed = JSON.stringify({ version: 1, dismissed: [notesDigest(note)] });
      r.put(r.file(pending), note);
      if (published === 0) r.stage(0, dismissed);
      else r.put(r.file(meta), dismissed);
      r.journal([
        { route: meta, before: null, after: notesDigest(dismissed) },
        { route: pending, before: notesDigest(note), after: null },
      ]);
      expect(r.recover()).toBe(true);
      expect(readFileSync(r.file(meta), 'utf8')).toBe(dismissed);
      expect(lstatSync(r.file(pending), { throwIfNoEntry: false })).toBeUndefined();
    },
  );

  it('retains a conflicting intent and leaves all remaining routes unchanged', () => {
    const r = rig();
    const from = { where: 'project', key: r.key, name: 'p-0123abcd.md' } as const;
    const to = { where: 'global', name: 'g-0123abcd.md' } as const;
    r.put(r.file(from), 'somebody changed the original after the write was prepared');
    r.stage(0, 'planned contents');
    r.journal([
      { route: to, before: null, after: notesDigest('planned contents') },
      { route: from, before: notesDigest('old contents'), after: null },
    ]);
    expect(r.recover()).toBe(false);
    expect(lstatSync(r.manifest, { throwIfNoEntry: false })).toBeDefined();
    expect(lstatSync(r.file(to), { throwIfNoEntry: false })).toBeUndefined();
  });

  it('uses the same kernel claim as a concurrent process and recovers after that process exits', async () => {
    const { root, recover } = rig();
    const claim = join(root.path, '.claim');
    writeFileSync(claim, '', { mode: 0o600 });
    const child = spawn(process.execPath, [
      '-e',
      [
        "const DB = require('better-sqlite3');",
        'const db = new DB(process.argv[1], { fileMustExist: true });',
        "db.exec('BEGIN EXCLUSIVE');",
        "process.stdout.write('ready\\n');",
        'process.stdin.resume();',
      ].join('\n'),
      claim,
    ]);
    const exited = once(child, 'exit');
    try {
      const ready = await Promise.race([
        once(child.stdout, 'data').then(() => true),
        exited.then(() => false),
      ]);
      expect(ready).toBe(true);
      expect(() => recover()).toThrow();
    } finally {
      child.stdin.end();
      await exited;
    }
    expect(recover()).toBe(true);
    expect(readFileSync(claim)).toHaveLength(0);
  });

  it('does not reconstruct a missing file after its stage and pending identity disappear', () => {
    const r = rig();
    const to = { where: 'global', name: 'g-0123abcd.md' } as const;
    r.journal([{ route: to, before: null, after: notesDigest('planned contents') }]);
    expect(r.recover()).toBe(false);
    unlinkSync(r.manifest);
    mkdirSync(join(r.root.path, 'unrelated'));
    expect(r.recover()).toBe(true);
    expect(lstatSync(r.file(to), { throwIfNoEntry: false })).toBeUndefined();
  });
});
