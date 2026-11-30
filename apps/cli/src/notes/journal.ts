import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import {
  appendStateFile,
  assertStateFilePath,
  readStateFile,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';

import { decodeNotesJson, encodeNotesJson } from './format.js';

const INTENT = '.pending.json';
const DIGEST = z.string().regex(/^[0-9a-f]{64}$/u);
const ROUTE = z.discriminatedUnion('where', [
  z.object({ where: z.literal('state'), name: z.literal('.state.json') }).strict(),
  z
    .object({
      where: z.literal('global'),
      name: z.string().regex(/^(?:[pg]-[a-f0-9]{8}\.md|\.meta\.json)$/u),
    })
    .strict(),
  z
    .object({
      where: z.literal('project'),
      key: DIGEST,
      name: z.string().regex(/^(?:[pg]-[a-f0-9]{8}\.md|\.meta\.json)$/u),
    })
    .strict(),
]);
const INTENT_EFFECT = z
  .object({ route: ROUTE, before: DIGEST.nullable(), after: DIGEST.nullable() })
  .strict()
  .refine(({ before, after }) => before !== after);
const INTENT_SCHEMA = z
  .object({
    version: z.literal(1),
    operation: z.string().regex(/^[0-9a-f]{32}$/u),
    effects: z.array(INTENT_EFFECT).min(1).max(2_004),
    pruneProject: DIGEST.optional(),
  })
  .strict();

export type NoteRoute = z.infer<typeof ROUTE>;
type Intent = z.infer<typeof INTENT_SCHEMA>;

export interface NoteEffect {
  readonly route: NoteRoute;
  readonly before: string | null;
  readonly bytes: Uint8Array | undefined;
}

export type NotePublication = 'settled' | 'unavailable' | 'recovering';
type StateDirectory = InstructionStateDirectory;
type ScopeLocation = (route: NoteRoute) => StateDirectory | undefined;
type PruneProject = (key: string) => void;
type Stored = NonNullable<ReturnType<typeof readPrivate>>;

const MAX_INTENT_BYTES = 1_048_576;
const MAX_PRIVATE_BYTES = 65_536;
export const STAGED_NOTE_FILE = /^\.tmp-notes-[a-f0-9]{32}-(?:\d{1,4}|intent|index)$/u;

export function notesDigest(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function readPrivate(folder: StateDirectory, name: string, maxBytes = MAX_PRIVATE_BYTES) {
  return withStateFile(folder, name, 'read', (file) => {
    const { bytes, stat } = readStateFile(file, maxBytes);
    return { bytes, stat, digest: notesDigest(bytes) };
  });
}

function createStage(folder: StateDirectory, name: string, bytes: Uint8Array): void {
  withStateFile(folder, name, 'new', (file) => appendStateFile(file, file.stat, [bytes]));
}

function assertUnchanged(
  folder: StateDirectory,
  name: string,
  stored: Pick<Stored, 'stat'> | undefined,
  maxBytes?: number,
): void {
  if (stored === undefined) {
    if (readPrivate(folder, name, maxBytes) !== undefined) throw new Error('Notes route occupied.');
    return;
  }
  const current = assertStateFilePath(folder, join(folder.path, name), stored.stat);
  if (!sameStateFileSnapshot(stored.stat, current)) throw new Error('Notes route changed.');
}

function handledRoutes(intent: Intent): void {
  const unique = new Set<string>();
  for (const { route, after } of intent.effects) {
    const identity = route.where === 'project' ? route.key : route.where;
    const key = `${identity}/${route.name}`;
    if (unique.has(key)) throw new Error('Duplicate Notes route.');
    unique.add(key);
    if (route.where === 'project' && route.key === intent.pruneProject && after !== null)
      throw new Error('A removed Notes scope cannot receive new entries.');
  }
  if (intent.pruneProject !== undefined && !unique.has(`${intent.pruneProject}/.meta.json`))
    throw new Error('The removed Notes scope has no checked metadata.');
}

function stageName(operation: string, index: number | 'intent' | 'index'): string {
  return `.tmp-notes-${operation}-${index}`;
}

function settle(
  folder: StateDirectory,
  intent: Intent,
  journal: Stored,
  location: ScopeLocation,
  pruneProject?: PruneProject,
): void {
  handledRoutes(intent);
  const pendingFlush = new Map<string, StateDirectory>();
  // Verify every pre-image and stage before making any further changes.
  const effects = intent.effects.flatMap<{
    readonly target: StateDirectory;
    readonly route: NoteRoute;
    readonly current: Stored | undefined;
    readonly stage: { readonly name: string; readonly source: Stored } | undefined;
  }>(({ route, before, after }, index) => {
    const target = location(route);
    if (
      target === undefined &&
      route.where === 'project' &&
      route.key === intent.pruneProject &&
      after === null
    )
      return [];
    if (target === undefined) throw new Error('Notes scope is unavailable.');
    const current = readPrivate(target, route.name);
    const observed = current?.digest ?? null;
    if (observed === after) {
      // The previous process may have died before flushing the finished effect.
      pendingFlush.set(target.path, target);
      return [];
    }
    if (observed !== before) throw new Error('Notes route changed.');
    if (after === null) return [{ target, route, current, stage: undefined }];
    const name = stageName(intent.operation, index);
    const source = readPrivate(folder, name);
    if (source?.digest !== after) throw new Error('Notes stage changed.');
    return [{ target, route, current, stage: { name, source } }];
  });
  const flush = (): void => {
    for (const target of pendingFlush.values()) syncStateDirectory(target);
    pendingFlush.clear();
  };
  let writesSinceFlush = pendingFlush.size !== 0;
  for (const { target, route, current, stage } of effects) {
    assertUnchanged(target, route.name, current);
    const destination = join(target.path, route.name);
    if (stage === undefined) {
      if (writesSinceFlush) {
        // Move, adoption and dismissal make the replacement durable before removing the source.
        flush();
        writesSinceFlush = false;
        assertUnchanged(target, route.name, current);
      }
      unlinkSync(destination);
    } else {
      assertUnchanged(folder, stage.name, stage.source);
      renameSync(join(folder.path, stage.name), destination);
      writesSinceFlush = true;
    }
    pendingFlush.set(target.path, target);
  }
  flush();
  if (intent.pruneProject !== undefined) {
    if (pruneProject === undefined) throw new Error('Notes scope retirement is unavailable.');
    pruneProject(intent.pruneProject);
  }
  assertUnchanged(folder, INTENT, journal);
  unlinkSync(join(folder.path, INTENT));
  syncStateDirectory(folder);
}

/** The caller holds the owner claim. False indicates a durable intent that needs attention. */
export function recoverNotes(
  folder: StateDirectory,
  location: ScopeLocation,
  pruneProject?: PruneProject,
): boolean {
  try {
    const journal = readPrivate(folder, INTENT, MAX_INTENT_BYTES);
    if (journal === undefined) return true;
    const intent = INTENT_SCHEMA.parse(decodeNotesJson(journal.bytes));
    // A previous process can die after the rename but before making the intent durable.
    syncStateDirectory(folder);
    settle(folder, intent, journal, location, pruneProject);
    return true;
  } catch {
    return false;
  }
}

export function publishNotes(
  folder: StateDirectory,
  location: ScopeLocation,
  changes: readonly NoteEffect[],
  prune?: { readonly key: string; readonly remove: PruneProject },
): NotePublication {
  const operation = randomBytes(16).toString('hex');
  const staged = changes.flatMap(({ route, before, bytes }) => {
    const after = bytes === undefined ? null : notesDigest(bytes);
    return before === after ? [] : [{ route, before, after, bytes }];
  });
  if (staged.length === 0) return 'settled';
  let committed = false;
  try {
    const intent = INTENT_SCHEMA.parse({
      version: 1,
      operation,
      effects: staged.map(({ route, before, after }) => ({ route, before, after })),
      ...(prune === undefined ? {} : { pruneProject: prune.key }),
    });
    handledRoutes(intent);
    assertUnchanged(folder, INTENT, undefined, MAX_INTENT_BYTES);
    for (const [index, { route, before, bytes }] of staged.entries()) {
      const target = location(route);
      if (target === undefined || (readPrivate(target, route.name)?.digest ?? null) !== before)
        throw new Error('Notes route changed.');
      if (bytes !== undefined) createStage(folder, stageName(operation, index), bytes);
    }
    const manifest = encodeNotesJson(intent);
    if (manifest.length > MAX_INTENT_BYTES) throw new Error('Notes intent is over its limit.');
    const stage = stageName(operation, 'intent');
    createStage(folder, stage, manifest);
    syncStateDirectory(folder);
    const expected = readPrivate(folder, stage, MAX_INTENT_BYTES);
    if (expected?.digest !== notesDigest(manifest)) throw new Error('Notes stage changed.');
    assertUnchanged(folder, INTENT, undefined, MAX_INTENT_BYTES);
    assertUnchanged(folder, stage, expected, MAX_INTENT_BYTES);
    renameSync(join(folder.path, stage), join(folder.path, INTENT));
    committed = true;
    syncStateDirectory(folder);
    const journal = readPrivate(folder, INTENT, MAX_INTENT_BYTES);
    if (journal?.digest !== expected.digest) throw new Error('Notes intent changed.');
    settle(folder, intent, journal, location, prune?.remove);
    return 'settled';
  } catch {
    return committed ? 'recovering' : 'unavailable';
  }
}

/** Derived data has no bearing on the transaction outcome. */
export function refreshNotesIndex(folder: StateDirectory, bytes: Buffer): boolean {
  if (bytes.length > MAX_PRIVATE_BYTES) return false;
  try {
    const digest = notesDigest(bytes);
    const path = join(folder.path, 'index.md');
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    const previous =
      current !== undefined && current.size > MAX_PRIVATE_BYTES
        ? { stat: assertStateFilePath(folder, path, current), digest: undefined }
        : readPrivate(folder, 'index.md');
    if (previous?.digest === digest) return true;
    const stage = stageName(randomBytes(16).toString('hex'), 'index');
    // This is a cache. A power failure may discard the new index and the next read rebuilds it.
    withStateFile(folder, stage, 'new', (file) => writeFileSync(file.fd, bytes));
    const staged = readPrivate(folder, stage);
    if (staged?.digest !== digest) return false;
    assertUnchanged(folder, stage, staged);
    assertUnchanged(folder, 'index.md', previous);
    renameSync(join(folder.path, stage), path);
    return true;
  } catch {
    // Readers use the underlying note files even when the derived index cannot be updated.
    return false;
  }
}
