import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, win32 } from 'node:path';

import { byCodeUnit, sanitizeModelBoundText, type NoteScope } from '@relavium/shared';

import { isWindowsDeviceName } from '../authoring/authoring.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { isProtectedPath } from '../engine/tool-host/fs.js';
import { namesInstructionPath } from '../instructions/write-floor.js';
import {
  createReviewedExclusive,
  pinnedDirectoryGuard,
  type DirectoryGuard,
} from '../process/forced-write.js';

import { notesDigest } from './journal.js';
import { modelNoteText } from './projection.js';
import type { NotesSnapshot } from './store.js';

export interface NotesExport {
  readonly scope: NoteScope;
  readonly projectKey?: string | undefined;
  readonly relative: string;
  readonly target: string;
  readonly content: string;
  readonly digest: string;
  readonly count: number;
  readonly guard: DirectoryGuard;
  readonly verifyPolicy: () => void;
}

function relativeParts(value: string): string[] {
  const parts = value.split('/');
  if (
    value === '' ||
    value.length > 512 ||
    isAbsolute(value) ||
    win32.isAbsolute(value) ||
    !/\.md$/iu.test(value) ||
    sanitizeModelBoundText(value, { singleLine: true }).findings.length ||
    parts.some(
      (part) =>
        !part ||
        part.length > 200 ||
        /[\\:*?"<>|]/u.test(part) ||
        /[ .]$/u.test(part) ||
        part === '.' ||
        part === '..' ||
        isWindowsDeviceName(part.split('.')[0] ?? part),
    )
  )
    throw new Error('Choose a relative Markdown file in this directory.');
  return parts;
}

function exportContent(
  snapshot: NotesSnapshot,
  scope: NoteScope,
): { readonly content: string; readonly count: number } {
  const selected = snapshot[scope];
  if (snapshot.kind !== 'ready' || selected === undefined)
    throw new Error('This scope is unavailable.');
  const rows = selected.notes
    .filter(({ record }) => record.status !== 'inbox')
    .toSorted(
      (a, b) =>
        byCodeUnit(b.record.updated, a.record.updated) || byCodeUnit(a.record.id, b.record.id),
    )
    .map(
      ({ record }) =>
        // Markdown's punctuation escapes keep links, images, tags, headings and formatting literal.
        '- ' + modelNoteText(record.body ?? record.summary).replace(/[!-/:-@[-`{-~]/gu, '\\$&'),
    );
  return {
    content: [scope === 'global' ? '# Global notes' : '# Project notes', '', ...rows, ''].join(
      '\n',
    ),
    count: rows.length,
  };
}

export function prepareNotesExport(
  snapshot: NotesSnapshot,
  scope: NoteScope,
  value: string,
  cwd: string,
  home: string,
  extras: () => readonly string[],
): NotesExport {
  const parts = relativeParts(value);
  const root = realpathSync.native(cwd);
  const target = join(root, ...parts);
  const work = resolveWorkRoot(cwd, home);
  const verifyPolicy = (): void => {
    const current = resolveWorkRoot(cwd, home);
    if (current.root !== work.root || current.via !== work.via || current.cwd !== work.cwd)
      throw new Error('The reviewed Notes export work root changed.');
    if (
      isProtectedPath(target) ||
      namesInstructionPath(target, current.via === 'none' ? undefined : current.root, extras())
    )
      throw new Error('Choose a file outside protected and instruction paths.');
  };
  verifyPolicy();

  const chain = [root];
  for (const part of parts.slice(0, -1)) chain.push(join(chain.at(-1) ?? root, part));
  const guards = chain.map((path) => {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isDirectory() || realpathSync.native(path) !== path)
      throw new Error('Choose an existing directory without symbolic links.');
    const pinned = pinnedDirectoryGuard(path);
    return () => {
      pinned();
      const current = lstatSync(path, { bigint: true });
      if (!current.isDirectory() || current.dev !== stat.dev || current.ino !== stat.ino)
        throw new Error('The reviewed Notes export directory changed.');
    };
  });
  const guard = (): void => {
    for (const check of guards) check();
  };
  guard();
  if (lstatSync(target, { throwIfNoEntry: false }) !== undefined)
    throw new Error('That file already exists. Choose a new path.');
  const { content, count } = exportContent(snapshot, scope);
  return {
    scope,
    projectKey: scope === 'project' ? snapshot.projectKey : undefined,
    relative: value,
    target,
    content,
    digest: notesDigest(content),
    count,
    guard,
    verifyPolicy,
  };
}

export function commitNotesExport(intent: NotesExport, current: NotesSnapshot): void {
  if (intent.scope === 'project' && intent.projectKey !== current.projectKey)
    throw new Error('The reviewed Notes export project changed.');
  const { content } = exportContent(current, intent.scope);
  if (notesDigest(content) !== intent.digest)
    throw new Error('Notes changed. Open the export again.');
  if (isProtectedPath(intent.target) || dirname(intent.target) === intent.target)
    throw new Error('The export destination is unavailable.');
  intent.verifyPolicy();
  createReviewedExclusive(intent.target, intent.content, intent.guard, 0o600, intent.verifyPolicy);
}
