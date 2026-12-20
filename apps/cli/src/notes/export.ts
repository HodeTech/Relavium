import { propagateFailure } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, win32 } from 'node:path';

import { byCodeUnit, sanitizeModelBoundText, type NoteScope } from '@relavium/shared';

import { isWindowsDeviceName } from '../authoring/authoring.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { isProtectedPath } from '../engine/tool-host/fs.js';
import { captureRequiredCreationMask } from '../engine/tool-host/fs-creation-mask.js';
import { loadNativeMetadataWriteAdapter } from '../engine/tool-host/fs-native-metadata.js';
import {
  nativeWriteAttentionFailure,
  runNativeStage,
} from '../engine/tool-host/fs-native-write.js';
import { normalizeNodeFsIdentity } from '../engine/tool-host/fs-stage-inventory.js';
import { namesInstructionPath } from '../instructions/write-floor.js';
import { pinnedDirectoryGuard, type DirectoryGuard } from '../process/forced-write.js';
import {
  createNativeProcessController,
  type NativeProcessController,
} from '../process/native-process-owner.js';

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
  readonly home: string;
  readonly parent: ReturnType<typeof normalizeNodeFsIdentity>;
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
    return {
      identity: normalizeNodeFsIdentity(stat),
      check: () => {
        pinned();
        const current = lstatSync(path, { bigint: true });
        if (!current.isDirectory() || current.dev !== stat.dev || current.ino !== stat.ino)
          throw new Error('The reviewed Notes export directory changed.');
      },
    };
  });
  const parent = guards.at(-1)?.identity;
  if (parent === undefined) throw new Error('The Notes export directory is unavailable.');
  const guard = (): void => {
    for (const entry of guards) entry.check();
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
    home: realpathSync.native(home),
    parent,
    guard,
    verifyPolicy,
  };
}

/** A reviewed source changed before publication. Never display an arbitrary filesystem error. */
export class NotesExportChanged extends Error {}

export async function commitNotesExport(
  intent: NotesExport,
  readCurrent: () => NotesSnapshot,
  signal?: AbortSignal,
  processes?: NativeProcessController,
): Promise<void> {
  const recheck = (): void => {
    signal?.throwIfAborted();
    const current = readCurrent();
    if (intent.scope === 'project' && intent.projectKey !== current.projectKey)
      throw propagateFailure(new NotesExportChanged('The reviewed Notes export project changed.'));
    const { content } = exportContent(current, intent.scope);
    if (notesDigest(content) !== intent.digest)
      throw propagateFailure(new NotesExportChanged('Notes changed. Open the export again.'));
    if (isProtectedPath(intent.target) || dirname(intent.target) === intent.target)
      throw new Error('The export destination is unavailable.');
    intent.verifyPolicy();
    intent.guard();
  };
  recheck();
  const adapter = await loadNativeMetadataWriteAdapter();
  if (typeof adapter.preparePrivateNewMetadata !== 'function')
    throw new Error('Private Notes export is unavailable on this filesystem.');
  const nativeProcesses = processes ?? createNativeProcessController();
  const captureMask = () =>
    captureRequiredCreationMask(
      nativeProcesses,
      adapter.requiresCreationMaskProbe() === true,
      signal,
    );
  const stageMask = await captureMask();
  recheck();
  const prepared = await adapter.preparePrivateNewMetadata(
    intent.target,
    stageMask,
    intent.parent.dev.toString(),
    intent.parent.ino.toString(),
  );
  try {
    recheck();
    await runNativeStage({
      adapter,
      prepared,
      before: null,
      after: Buffer.from(intent.content),
      home: intent.home,
      nonce: randomUUID().replaceAll('-', ''),
      stageMask,
      creationMask: captureMask,
      // A declined preflight retains its identity if stage cleanup succeeds.
      beforePublish: () => {
        recheck();
        return Promise.resolve();
      },
      ...(signal === undefined ? {} : { signal }),
    });
  } finally {
    await adapter.releaseNewMetadata(prepared).catch(() => {
      throw nativeWriteAttentionFailure();
    });
  }
}
