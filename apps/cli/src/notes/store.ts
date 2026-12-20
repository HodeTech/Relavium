import { randomBytes } from 'node:crypto';
import {
  accessSync,
  constants,
  lstatSync,
  opendirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  type BigIntStats,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { normalizeNoteText } from '@relavium/core';
import {
  NOTE_BOUNDS,
  GlobalNotesMetaSchema,
  NoteIdSchema,
  NoteStateSchema,
  ProjectNotesMetaSchema,
  byCodeUnit,
  utf8ByteLength,
  type NoteRecord,
  type NoteScope,
  type NoteState,
  type ProjectNotesMeta,
} from '@relavium/shared';

import type { ResolvedNotesConfig } from '../config/resolve.js';
import { resolveWorkRoot, type WorkRoot } from '../config/work-root.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import {
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateReadBatch,
  type ReadStateEntry,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';

import { decodeNotesJson, encodeNote, encodeNotesJson, localNoteDay, parseNote } from './format.js';
import {
  notesDigest,
  publishNotes,
  readPrivate,
  recoverNotes,
  refreshNotesIndex,
  STAGED_NOTE_FILE,
  type NoteEffect,
  type NotePublication,
  type NoteRoute,
} from './journal.js';

const CLAIM = '.claim';
const META = '.meta.json';
const STATE = '.state.json';
const PROJECT_KEY = /^[a-f0-9]{64}$/u;
const SCAN_LIMIT = 8_192;
const HOUR = 3_600_000;
const MAX_STATE_BYTES = 4_096;
const EMPTY_META = { version: 1, dismissed: [] } as const;
const EMPTY_STATE: Readonly<NoteState> = {
  version: 1,
  taught: { proposal: false },
  counters: { autoSaved: 0, autoSavedDeleted24h: 0 },
};

type Directory = InstructionStateDirectory;
type Scope = { readonly where: 'global' } | { readonly where: 'project'; readonly key: string };

export interface OpenNote {
  readonly projectKey?: string | undefined;
  readonly record: NoteRecord;
  readonly digest: string;
  readonly size?: number;
  readonly mtime?: number;
}

export interface BadNote {
  readonly id: string;
  readonly reason: 'format' | 'oversized' | 'unreadable' | 'unsafe';
  readonly proof?: { readonly kind: 'digest' | 'identity'; readonly value: string };
}

interface NotesScope {
  readonly scope: NoteScope;
  readonly folder?: Directory | undefined;
  readonly meta?: ProjectNotesMeta | undefined;
  readonly metaDigest: string | null;
  readonly dismissed: readonly string[];
  readonly notes: readonly OpenNote[];
  readonly skipped: readonly BadNote[];
}

export interface NotesSnapshot {
  readonly kind: 'ready' | 'unavailable' | 'recovering';
  readonly projectKey?: string | undefined;
  readonly project?: NotesScope | undefined;
  readonly global?: NotesScope | undefined;
  readonly indexFaults?: readonly NoteScope[];
}

type StoreStatus = 'unavailable' | 'recovering' | 'wrong_scope' | 'limit' | 'duplicate' | 'changed';

export type NotesChange =
  | { readonly kind: StoreStatus }
  | { readonly kind: 'saved'; readonly note: OpenNote; readonly taught?: boolean }
  | { readonly kind: 'removed' };

type NewNote = Omit<NoteRecord, 'id' | 'created' | 'updated'>;
export type NotesAction =
  | { readonly kind: 'edit'; readonly summary: string; readonly body?: string }
  | { readonly kind: 'move'; readonly targetProject?: string | undefined }
  | { readonly kind: 'accept' | 'dismiss' | 'delete' | 'pin' | 'keep' };

export interface AbandonedNotesScope {
  readonly key: string;
  readonly root: string | undefined;
  readonly count: number;
  readonly fingerprint: string;
  readonly canAdopt: boolean;
  readonly targetProject?: string | undefined;
}

interface StoreRoot {
  readonly folder: Directory;
  readonly location: (route: NoteRoute) => Directory | undefined;
  projectDirectory(create: boolean): Directory | undefined;
  scopeDirectory(scope: Scope, create?: boolean): Directory | undefined;
  readonly pruneProject: (key: string) => void;
}

function projectKey(root: string): string {
  return notesDigest('relavium-notes-root-v1\0' + root);
}

function boundedNames(folder: Directory): string[] {
  const names: string[] = [];
  const directory = opendirSync(folder.path);
  try {
    for (let entry = directory.readSync(); entry !== null; entry = directory.readSync()) {
      if (names.length >= SCAN_LIMIT) throw new Error('Notes directory is over its limit.');
      names.push(entry.name);
    }
  } finally {
    directory.closeSync();
  }
  return names.sort(byCodeUnit);
}

class DurableNotesDirectories {
  owner: Directory | undefined;
  readonly #synced = new Map<string, BigIntStats>();

  ensure(child: Directory, parent: Directory): void {
    const last = this.#synced.get(child.path);
    if (
      last?.ino === child.stat.ino &&
      last.dev === child.stat.dev &&
      last.birthtimeNs === child.stat.birthtimeNs
    )
      return;
    syncStateDirectory(parent);
    if (this.#synced.size >= NOTE_BOUNDS.projects + 8) this.#synced.clear();
    this.#synced.set(child.path, child.stat);
  }
}

function openRoot(
  home: string,
  create: boolean,
  durable: DurableNotesDirectories,
): StoreRoot | undefined {
  const owner = instructionStateDirectory(home, create, durable.owner);
  if (owner === undefined) {
    accessSync(realpathSync.native(home), constants.W_OK | constants.X_OK);
    return undefined;
  }
  if (create) durable.owner = owner;
  const folder = instructionStateChild(owner, 'notes-v1', create);
  if (folder === undefined) {
    accessSync(owner.path, constants.W_OK | constants.X_OK);
    return undefined;
  }
  if (create) durable.ensure(folder, owner);
  const projectDirectory = (make: boolean) => {
    const found = instructionStateChild(folder, 'projects', make);
    if (found !== undefined && make) durable.ensure(found, folder);
    return found;
  };
  const scopeDirectory = (scope: Scope, make = false) => {
    if (scope.where === 'global') {
      const found = instructionStateChild(folder, 'global', make);
      if (found !== undefined && make) durable.ensure(found, folder);
      return found;
    }
    const projects = projectDirectory(make);
    if (projects === undefined) return undefined;
    const existing = instructionStateChild(projects, scope.key, false);
    if (existing !== undefined || !make) {
      if (existing !== undefined && make) durable.ensure(existing, projects);
      return existing;
    }
    const count = boundedNames(projects).filter((name) => PROJECT_KEY.test(name)).length;
    if (count >= NOTE_BOUNDS.projects) return undefined;
    const created = instructionStateChild(projects, scope.key, true);
    if (created !== undefined) durable.ensure(created, projects);
    return created;
  };
  return {
    folder,
    projectDirectory,
    scopeDirectory,
    pruneProject: (key) => {
      const projects = projectDirectory(false);
      if (projects === undefined) throw new Error('Notes project directory is unavailable.');
      const source = scopeDirectory({ where: 'project', key });
      if (source !== undefined && !removeEmptyScope({ ...emptyScope('project'), folder: source }))
        throw new Error('The retired Notes project is no longer empty.');
      syncStateDirectory(projects);
    },
    location: (route) => (route.where === 'state' ? folder : scopeDirectory(route)),
  };
}

function readState(
  folder: Directory,
): { readonly state: NoteState; readonly digest: string | null } | undefined {
  try {
    const stored = readPrivate(folder, STATE, MAX_STATE_BYTES);
    return stored === undefined
      ? { state: EMPTY_STATE, digest: null }
      : { state: NoteStateSchema.parse(decodeNotesJson(stored.bytes)), digest: stored.digest };
  } catch {
    return undefined;
  }
}

function emptyScope(scope: NoteScope): NotesScope {
  return { scope, metaDigest: null, dismissed: [], notes: [], skipped: [] };
}

function scopeNoteCount(scope: NotesScope): number {
  return scope.notes.length + scope.skipped.length;
}

function isUnreviewed({ record }: OpenNote): boolean {
  return record.status === 'active' && record.origin === 'model' && record.touched === undefined;
}

interface MemoNote {
  readonly stat: BigIntStats;
  readonly digest: string;
  readonly data: NoteRecord | undefined;
}

class NotesFileMemo {
  readonly #files = new Map<string, MemoNote>();

  read(
    folder: Directory,
    name: string,
    id: string,
    scope: NoteScope,
    readFile: ReadStateEntry,
  ): MemoNote {
    const path = join(folder.path, name);
    const cached = this.#files.get(path);
    if (cached !== undefined) {
      const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (current !== undefined && sameStateFileSnapshot(cached.stat, current)) return cached;
      this.#files.delete(path);
    }
    const file = readFile(name, NOTE_BOUNDS.readBytes);
    if (file === undefined) throw new Error('Notes route changed.');
    const result = {
      stat: file.stat,
      digest: notesDigest(file.bytes),
      data: parseNote(file.bytes, id, scope),
    };
    if (this.#files.size >= 2_048) {
      const oldest = this.#files.keys().next().value;
      if (oldest !== undefined) this.#files.delete(oldest);
    }
    this.#files.set(path, result);
    return result;
  }
}

function inspectedIdentity(stat: BigIntStats): string {
  return notesDigest(
    [
      stat.dev,
      stat.ino,
      stat.nlink,
      stat.uid,
      stat.mode,
      stat.size,
      stat.mtimeNs,
      stat.ctimeNs,
    ].join('/'),
  );
}

function skippedFile(folder: Directory, name: string, id: string): BadNote {
  const path = join(folder.path, name);
  try {
    const stat = assertStateFilePath(folder, path, lstatSync(path, { bigint: true }));
    return {
      id,
      reason: stat.size > NOTE_BOUNDS.fileBytes ? 'oversized' : 'unreadable',
      proof: { kind: 'identity', value: inspectedIdentity(stat) },
    };
  } catch {
    return { id, reason: 'unsafe' };
  }
}

function noteNames(folder: Directory): string[] {
  return boundedNames(folder).filter(
    (name) => name.endsWith('.md') && NoteIdSchema.safeParse(name.slice(0, -3)).success,
  );
}

function readScope(
  root: StoreRoot,
  route: Scope,
  make: boolean,
  expectedRoot?: string,
  memo = new NotesFileMemo(),
): NotesScope | undefined {
  const folder = root.scopeDirectory(route, make);
  if (folder === undefined) return make ? undefined : emptyScope(route.where);
  const storedMeta = readPrivate(folder, META);
  const metaContent = storedMeta === undefined ? undefined : decodeNotesJson(storedMeta.bytes);
  const meta =
    route.where === 'project' && storedMeta !== undefined
      ? ProjectNotesMetaSchema.parse(metaContent)
      : undefined;
  if (
    route.where === 'project' &&
    meta !== undefined &&
    (!isAbsolute(meta.root) ||
      projectKey(meta.root) !== route.key ||
      (expectedRoot !== undefined && meta.root !== expectedRoot))
  )
    throw new Error('Notes root binding changed.');
  const dismissed =
    meta?.dismissed ??
    (storedMeta === undefined ? [] : GlobalNotesMetaSchema.parse(metaContent).dismissed);
  const notes: OpenNote[] = [];
  const skipped: BadNote[] = [];
  const names = noteNames(folder);
  if (names.length > 1_000) throw new Error('Notes scope exceeds the physical file limit.');
  withStateReadBatch(folder, (readFile) => {
    for (const name of names) {
      const id = name.slice(0, -3);
      try {
        const { data, digest, stat } = memo.read(folder, name, id, route.where, readFile);
        if (data === undefined) {
          skipped.push({
            id,
            reason: stat.size > NOTE_BOUNDS.fileBytes ? 'oversized' : 'format',
            proof: { kind: 'digest', value: digest },
          });
        } else {
          notes.push({
            record: data,
            digest,
            size: Number(stat.size),
            mtime: Number(stat.mtimeMs),
            projectKey: route.where === 'project' ? route.key : undefined,
          });
        }
      } catch {
        skipped.push(skippedFile(folder, name, id));
      }
    }
  });
  // An interrupted first transaction can leave a private empty directory before its intent.
  if (route.where === 'project' && meta === undefined && notes.length + skipped.length !== 0)
    throw new Error('Notes root binding is unavailable.');
  return {
    scope: route.where,
    folder,
    meta,
    metaDigest: storedMeta?.digest ?? null,
    dismissed,
    notes,
    skipped,
  };
}

function noteContent(note: Pick<NoteRecord, 'summary' | 'body'>): string {
  return note.body ?? note.summary;
}

function duplicate(
  scope: NotesScope,
  note: Pick<NoteRecord, 'summary' | 'body'>,
  model: boolean,
): boolean {
  const text = normalizeNoteText(noteContent(note));
  if (model && scope.dismissed.includes(notesDigest(text))) return true;
  return scope.notes.some(({ record }) => {
    const prior = normalizeNoteText(noteContent(record));
    return (
      prior === text ||
      (model &&
        [...prior].length >= NOTE_BOUNDS.quoteMin &&
        [...text].length >= NOTE_BOUNDS.quoteMin &&
        (prior.includes(text) || text.includes(prior)))
    );
  });
}

function randomNoteId(scope: NotesScope, allocated = new Set<string>()): string | undefined {
  const taken = new Set([
    ...scope.notes.map(({ record }) => record.id),
    ...scope.skipped.map(({ id }) => id),
    ...allocated,
  ]);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `${scope.scope === 'project' ? 'p' : 'g'}-${randomBytes(4).toString('hex')}`;
    if (!taken.has(id)) return id;
  }
  return undefined;
}

function route(scope: Scope, id: string): NoteRoute {
  return { ...scope, name: `${id}.md` };
}

function metaEffect(
  scope: Scope,
  current: NotesScope,
  now: number,
  work?: WorkRoot,
  dismissed = current.dismissed,
): NoteEffect | undefined {
  const original = current.meta;
  const iso = new Date(now).toISOString();
  const next =
    scope.where === 'global'
      ? { ...EMPTY_META, dismissed }
      : {
          version: 1,
          root: original?.root ?? work?.root,
          rootKind: work?.via ?? original?.rootKind,
          firstSeen: original?.firstSeen ?? iso,
          lastSeen:
            original !== undefined &&
            localNoteDay(Date.parse(original.lastSeen)) === localNoteDay(now)
              ? original.lastSeen
              : iso,
          dismissed,
        };
  const value =
    scope.where === 'global'
      ? GlobalNotesMetaSchema.parse(next)
      : ProjectNotesMetaSchema.parse(next);
  const bytes = encodeNotesJson(value);
  if (notesDigest(bytes) === current.metaDigest) return undefined;
  return { route: { ...scope, name: META }, before: current.metaDigest, bytes };
}

function stateEffect(digest: string | null, state: NoteState): NoteEffect {
  return {
    route: { where: 'state', name: STATE },
    before: digest,
    bytes: encodeNotesJson(NoteStateSchema.parse(state)),
  };
}

function updateIndex(scope: NotesScope & { readonly folder: Directory }): boolean {
  const lines = ['# Notes index'];
  let bytes = utf8ByteLength(lines[0] ?? '') + 1;
  for (const { record, size, mtime } of scope.notes) {
    const { id, status, origin, touched, created, summary } = record;
    const line = `${id} | ${status} | ${origin} | ${touched ?? '-'} | ${created} | ${size ?? 0} | ${mtime ?? 0} | ${summary}`;
    const cost = utf8ByteLength(line) + 1;
    if (bytes + cost > 65_536 - 64) break;
    bytes += cost;
    lines.push(line);
  }
  const omitted = scope.notes.length - (lines.length - 1);
  if (omitted > 0) lines.push(`# ${omitted} additional notes omitted from this index`);
  return refreshNotesIndex(scope.folder, Buffer.from(lines.join('\n') + '\n'));
}

function stillCanonicalDirectory(path: string): boolean {
  return (
    lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true &&
    realpathSync.native(path) === path
  );
}

function abandonedScope(key: string, scope: NotesScope): AbandonedNotesScope | undefined {
  const former = scope.meta?.root;
  if (scopeNoteCount(scope) !== 0 && former !== undefined && stillCanonicalDirectory(former))
    return undefined;
  return {
    key,
    root: former,
    count: scopeNoteCount(scope),
    fingerprint: notesDigest(
      JSON.stringify([
        scope.metaDigest,
        scope.notes.map(({ record, digest }) => [record.id, digest]),
        scope.skipped,
      ]),
    ),
    canAdopt: scope.notes.length > 0 && scope.skipped.length === 0,
  };
}

function checkedIndex(folder: Directory): BigIntStats | undefined {
  const path = join(folder.path, 'index.md');
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stat === undefined ? undefined : assertStateFilePath(folder, path, stat);
}

function removeEmptyScope(source: NotesScope): boolean {
  if (source.folder === undefined || scopeNoteCount(source) !== 0) return false;
  if (boundedNames(source.folder).some((name) => name !== 'index.md' && name !== META))
    return false;
  const index = checkedIndex(source.folder);
  if (index !== undefined) {
    const path = join(source.folder.path, 'index.md');
    if (!sameStateFileSnapshot(index, assertStateFilePath(source.folder, path, index)))
      return false;
    unlinkSync(path);
  }
  const meta = readPrivate(source.folder, META);
  if ((meta?.digest ?? null) !== source.metaDigest) return false;
  if (meta !== undefined) {
    const path = join(source.folder.path, META);
    if (!sameStateFileSnapshot(meta.stat, assertStateFilePath(source.folder, path, meta.stat)))
      return false;
    unlinkSync(path);
  }
  syncStateDirectory(source.folder);
  rmdirSync(source.folder.path);
  return true;
}

export class NotesStore {
  readonly #home: string;
  readonly #cwd: string;
  readonly #config: ResolvedNotesConfig;
  readonly #now: () => number;
  readonly #lastCleanup = new Map<string, number>();
  readonly #files = new NotesFileMemo();
  readonly #durable = new DurableNotesDirectories();

  constructor(
    home: string,
    cwd: string,
    config: ResolvedNotesConfig,
    now: () => number = Date.now,
  ) {
    this.#home = home;
    this.#cwd = cwd;
    this.#config = config;
    this.#now = now;
  }

  #project(): WorkRoot {
    const work = resolveWorkRoot(this.#cwd, this.#home);
    try {
      if (
        work.via !== 'none' &&
        stillCanonicalDirectory(work.root) &&
        (work.root === work.cwd || stillCanonicalDirectory(work.cwd))
      )
        return work;
    } catch {
      // A missing work root cannot create or open a project scope.
    }
    return { ...work, via: 'none' };
  }

  #scope(scope: NoteScope, work = this.#project()): Scope | undefined {
    if (scope === 'global') return { where: 'global' };
    return work.via === 'none' ? undefined : { where: 'project', key: projectKey(work.root) };
  }

  currentProjectKey(): string | undefined {
    const project = this.#scope('project');
    return project?.where === 'project' ? project.key : undefined;
  }

  #underClaim<T>(
    create: boolean,
    unavailable: T,
    recovering: T,
    missing: T,
    run: (root: StoreRoot) => T,
  ): T {
    try {
      const root = openRoot(this.#home, create, this.#durable);
      if (root === undefined) return missing;
      return withOwnedStateClaim(root.folder, CLAIM, () => {
        if (!recoverNotes(root.folder, root.location, root.pruneProject)) return recovering;
        if (create) this.#cleanup(root.folder);
        return run(root);
      });
    } catch {
      return unavailable;
    }
  }

  #cleanup(folder: Directory): void {
    const now = this.#now();
    if (now - (this.#lastCleanup.get(folder.path) ?? -Infinity) < HOUR) return;
    if (this.#lastCleanup.size >= NOTE_BOUNDS.projects + 8) this.#lastCleanup.clear();
    this.#lastCleanup.set(folder.path, now);
    let names: readonly string[];
    try {
      names = boundedNames(folder);
    } catch {
      return;
    }
    for (const name of names) {
      if (!STAGED_NOTE_FILE.test(name)) continue;
      try {
        const path = join(folder.path, name);
        const info = lstatSync(path, { bigint: true });
        if (now - Number(info.mtimeMs) >= HOUR) {
          const checked = assertStateFilePath(folder, path, info);
          if (sameStateFileSnapshot(info, checked)) unlinkSync(path);
        }
      } catch {
        // Optional maintenance never changes a note's publication status.
      }
    }
  }

  #maintainIndex(scope: NotesScope | undefined): boolean {
    if (scope?.folder === undefined) return true;
    this.#cleanup(scope.folder);
    return updateIndex({ ...scope, folder: scope.folder });
  }

  #readView(root: StoreRoot, maintainIndex: boolean): NotesSnapshot {
    const work = this.#project();
    const project = this.#scope('project', work);
    let globalView: NotesScope | undefined;
    let projectView: NotesScope | undefined;
    try {
      globalView = readScope(root, { where: 'global' }, false, undefined, this.#files);
    } catch {
      /* The other scope remains available. */
    }
    try {
      if (project !== undefined)
        projectView = readScope(root, project, false, work.root, this.#files);
    } catch {
      /* The other scope remains available. */
    }
    const indexFaults: NoteScope[] = [];
    if (maintainIndex) this.#cleanup(root.folder);
    if (maintainIndex && !this.#maintainIndex(globalView)) indexFaults.push('global');
    if (maintainIndex && !this.#maintainIndex(projectView)) indexFaults.push('project');
    return globalView === undefined && projectView === undefined
      ? { kind: 'unavailable' }
      : {
          kind: 'ready',
          global: globalView,
          project: projectView,
          projectKey: project?.where === 'project' ? project.key : undefined,
          ...(indexFaults.length === 0 ? {} : { indexFaults }),
        };
  }

  read(maintainIndex = true): NotesSnapshot {
    // Resolve the project only once, inside the claim for an existing
    // store. Only a missing store needs the empty-scope fallback.
    const snapshot = this.#underClaim<NotesSnapshot | undefined>(
      false,
      { kind: 'unavailable' },
      { kind: 'recovering' },
      undefined,
      (root) => this.#readView(root, maintainIndex),
    );
    if (snapshot !== undefined) return snapshot;
    const projectKey = this.currentProjectKey();
    return {
      kind: 'ready',
      projectKey,
      global: emptyScope('global'),
      ...(projectKey === undefined ? {} : { project: emptyScope('project') }),
    };
  }

  /** The popup runs this after opening, outside projection and rendering. */
  maintainProject(expectedProject: string | undefined): void {
    if (expectedProject === undefined) return;
    this.#underClaim<void>(false, undefined, undefined, undefined, (root) => {
      const work = this.#project();
      const project = this.#scope('project', work);
      if (project?.where !== 'project' || project.key !== expectedProject) return;
      const current = readScope(root, project, false, work.root, this.#files);
      if (current?.meta === undefined) return;
      const now = this.#now();
      const lastSeen = Date.parse(current.meta.lastSeen);
      if (now <= lastSeen || localNoteDay(lastSeen) === localNoteDay(now)) return;
      const effect = metaEffect(project, current, now, work);
      if (effect !== undefined) publishNotes(root.folder, root.location, [effect]);
    });
  }

  #finish(
    root: StoreRoot,
    effects: readonly NoteEffect[],
    scopes: readonly Scope[],
    pruneProject?: string,
  ): NotePublication {
    const outcome = publishNotes(
      root.folder,
      root.location,
      effects,
      pruneProject === undefined ? undefined : { key: pruneProject, remove: root.pruneProject },
    );
    if (outcome === 'settled') {
      for (const scope of scopes) {
        try {
          this.#maintainIndex(readScope(root, scope, false, undefined, this.#files));
        } catch {
          /* Notes already settled. */
        }
      }
    }
    return outcome;
  }

  /** Scope counts, deduplication and capture selection see the same admitted snapshot. */
  save(
    scope: NoteScope,
    select: (state: { readonly inbox: number; readonly unreviewed: number }) => NewNote | undefined,
    expectedProject?: string,
  ): NotesChange {
    if (scope === 'project' && this.currentProjectKey() === undefined)
      return { kind: 'wrong_scope' };
    return this.#underClaim<NotesChange>(
      true,
      { kind: 'unavailable' },
      { kind: 'recovering' },
      { kind: 'unavailable' },
      (root) => {
        const work = this.#project();
        const target = this.#scope(scope, work);
        if (target === undefined) return { kind: 'wrong_scope' };
        if (
          expectedProject !== undefined &&
          (target.where !== 'project' || target.key !== expectedProject)
        )
          return { kind: 'changed' };
        const current = readScope(root, target, true, work.root, this.#files);
        if (current === undefined || scopeNoteCount(current) >= this.#config.maxNotesPerScope)
          return { kind: 'limit' };
        const counts = { inbox: 0, unreviewed: 0 };
        for (const opened of current.notes) {
          const { record } = opened;
          if (record.status === 'inbox') counts.inbox += 1;
          else if (isUnreviewed(opened)) counts.unreviewed += 1;
        }
        const draft = select(counts);
        if (draft === undefined || (draft.status === 'inbox' && counts.inbox >= NOTE_BOUNDS.inbox))
          return { kind: 'limit' };
        if (duplicate(current, draft, draft.origin === 'model')) return { kind: 'duplicate' };
        const id = randomNoteId(current);
        if (id === undefined) return { kind: 'unavailable' };
        const now = this.#now();
        const iso = new Date(now).toISOString();
        const note: NoteRecord = {
          ...draft,
          id,
          scope,
          created: iso,
          updated: iso,
          ...(draft.origin === 'user' ? { touched: localNoteDay(now) } : {}),
        };
        const bytes = encodeNote(note);
        const effects: NoteEffect[] = [];
        const meta = metaEffect(target, current, now, work);
        if (meta !== undefined) effects.push(meta);
        effects.push({ route: route(target, id), before: null, bytes });
        const stateFile = draft.origin === 'model' ? readState(root.folder) : undefined;
        const auto = draft.origin === 'model' && note.status === 'active';
        const taught = draft.origin === 'model' && stateFile?.state.taught.proposal !== true;
        if (stateFile !== undefined && (auto || taught)) {
          const state = stateFile.state;
          effects.push(
            stateEffect(stateFile.digest, {
              ...state,
              taught: { proposal: true },
              counters: {
                ...state.counters,
                autoSaved: Math.min(
                  Number.MAX_SAFE_INTEGER,
                  state.counters.autoSaved + Number(auto),
                ),
              },
            }),
          );
        }
        const result = this.#finish(root, effects, [target]);
        return result === 'settled'
          ? {
              kind: 'saved',
              note: {
                record: note,
                digest: notesDigest(bytes),
                projectKey: target.where === 'project' ? target.key : undefined,
              },
              taught,
            }
          : { kind: result };
      },
    );
  }

  /** The popup carries the exact digest it rendered, including through armed confirmations. */
  change(note: OpenNote, action: NotesAction): NotesChange {
    return this.#underClaim<NotesChange>(
      false,
      { kind: 'unavailable' },
      { kind: 'recovering' },
      { kind: 'changed' },
      (root) => {
        const work = this.#project();
        const source = this.#scope(note.record.scope, work);
        if (source === undefined) return { kind: 'wrong_scope' };
        if (source.where === 'project' && note.projectKey !== source.key)
          return { kind: 'changed' };
        const current = readScope(root, source, false, work.root, this.#files);
        const opened = current?.notes.find(
          ({ record, digest }) => record.id === note.record.id && digest === note.digest,
        );
        if (current === undefined || opened === undefined) return { kind: 'changed' };
        return this.#applyChange(root, work, source, current, opened, action);
      },
    );
  }

  #applyChange(
    root: StoreRoot,
    work: WorkRoot,
    source: Scope,
    current: NotesScope,
    opened: OpenNote,
    action: NotesAction,
  ): NotesChange {
    const note = opened.record;
    const now = this.#now();
    const touched = localNoteDay(now);
    const original = route(source, note.id);
    const remove = { route: original, before: opened.digest, bytes: undefined };
    const effects: NoteEffect[] = [];
    if ((action.kind === 'accept' || action.kind === 'dismiss') && note.status !== 'inbox')
      return { kind: 'changed' };

    if (action.kind === 'delete' || action.kind === 'dismiss') {
      if (action.kind === 'dismiss' && (note.origin !== 'model' || note.touched !== undefined))
        return { kind: 'changed' };
      if (action.kind === 'dismiss') {
        const digest = notesDigest(normalizeNoteText(noteContent(note)));
        const dismissed = [...current.dismissed.filter((item) => item !== digest), digest].slice(
          -NOTE_BOUNDS.dismissed,
        );
        const meta = metaEffect(source, current, now, work, dismissed);
        if (meta !== undefined) effects.push(meta);
      } else if (
        note.origin === 'model' &&
        note.status === 'active' &&
        note.touched === undefined &&
        now >= Date.parse(note.created) &&
        now - Date.parse(note.created) <= 24 * HOUR
      ) {
        const state = readState(root.folder);
        if (state !== undefined) {
          effects.push(
            stateEffect(state.digest, {
              ...state.state,
              counters: {
                ...state.state.counters,
                autoSavedDeleted24h: Math.min(
                  Number.MAX_SAFE_INTEGER,
                  state.state.counters.autoSavedDeleted24h + 1,
                ),
              },
            }),
          );
        }
      }
      effects.push(remove);
      const result = this.#finish(root, effects, [source]);
      return { kind: result === 'settled' ? 'removed' : result };
    }

    let next: NoteRecord = { ...note, touched };
    let destination = source;
    let before: string | null = opened.digest;
    if (action.kind === 'edit') {
      next = {
        id: note.id,
        scope: note.scope,
        status: note.status,
        created: note.created,
        touched,
        ...(note.session === undefined ? {} : { session: note.session }),
        origin: 'user',
        summary: action.summary,
        updated: new Date(now).toISOString(),
        ...(action.body === undefined ? {} : { body: action.body }),
      };
      if (
        duplicate(
          { ...current, notes: current.notes.filter(({ record }) => record.id !== note.id) },
          next,
          false,
        )
      )
        return { kind: 'duplicate' };
    } else if (action.kind === 'accept') {
      const accepted = { ...next, status: 'active' as const };
      delete accepted.held;
      next = accepted;
    } else if (action.kind === 'pin') {
      if (note.status === 'inbox') return { kind: 'changed' };
      next = { ...next, status: note.status === 'pinned' ? 'active' : 'pinned' };
    } else if (action.kind === 'move') {
      const target = this.#scope(note.scope === 'project' ? 'global' : 'project', work);
      if (target === undefined) return { kind: 'wrong_scope' };
      if (target.where === 'project' && action.targetProject !== target.key)
        return { kind: 'changed' };
      const scope = readScope(root, target, true, work.root, this.#files);
      if (
        scope === undefined ||
        scopeNoteCount(scope) >= this.#config.maxNotesPerScope ||
        (note.status === 'inbox' &&
          scope.notes.filter(({ record }) => record.status === 'inbox').length >= NOTE_BOUNDS.inbox)
      )
        return { kind: 'limit' };
      if (duplicate(scope, note, false)) return { kind: 'duplicate' };
      const id = randomNoteId(scope);
      if (id === undefined) return { kind: 'unavailable' };
      const meta = metaEffect(target, scope, now, work);
      if (meta !== undefined) effects.push(meta);
      destination = target;
      next = { ...next, id, scope: target.where };
      before = null;
    }
    const bytes = encodeNote(next);
    effects.push({ route: route(destination, next.id), before, bytes });
    if (action.kind === 'move') effects.push(remove);
    const result = this.#finish(
      root,
      effects,
      destination === source ? [source] : [destination, source],
    );
    return result === 'settled'
      ? {
          kind: 'saved',
          note: {
            record: next,
            digest: notesDigest(bytes),
            projectKey: destination.where === 'project' ? destination.key : undefined,
          },
        }
      : { kind: result };
  }

  deleteSkipped(scope: NoteScope, opened: BadNote, projectKey?: string): NotesChange {
    const proof = opened.proof;
    if (proof === undefined || !NoteIdSchema.safeParse(opened.id).success)
      return { kind: 'changed' };
    return this.#underClaim<NotesChange>(
      false,
      { kind: 'unavailable' },
      { kind: 'recovering' },
      { kind: 'changed' },
      (root) => {
        const work = this.#project();
        const source = this.#scope(scope, work);
        if (source === undefined) return { kind: 'wrong_scope' };
        if (source.where === 'project' && source.key !== projectKey) return { kind: 'changed' };
        const current = readScope(root, source, false, work.root, this.#files);
        const currentProof = current?.skipped.find(({ id }) => id === opened.id)?.proof;
        if (
          current?.folder === undefined ||
          currentProof?.kind !== proof.kind ||
          currentProof.value !== proof.value
        )
          return { kind: 'changed' };
        if (proof.kind === 'identity') {
          const path = join(current.folder.path, `${opened.id}.md`);
          const stat = assertStateFilePath(current.folder, path, lstatSync(path, { bigint: true }));
          if (inspectedIdentity(stat) !== proof.value) return { kind: 'changed' };
          unlinkSync(path);
          try {
            syncStateDirectory(current.folder);
          } catch {
            return { kind: 'recovering' };
          }
          return { kind: 'removed' };
        }
        const result = this.#finish(
          root,
          [{ route: route(source, opened.id), before: proof.value, bytes: undefined }],
          [source],
        );
        return { kind: result === 'settled' ? 'removed' : result };
      },
    );
  }

  abandoned(): readonly AbandonedNotesScope[] {
    return this.#underClaim<readonly AbandonedNotesScope[]>(false, [], [], [], (root) => {
      const project = this.#scope('project');
      const projects = root.projectDirectory(false);
      if (projects === undefined) return [];
      const rows: AbandonedNotesScope[] = [];
      for (const key of boundedNames(projects)
        .filter((name) => PROJECT_KEY.test(name))
        .slice(0, NOTE_BOUNDS.projects)) {
        if (project?.where === 'project' && key === project.key) continue;
        try {
          const route = { where: 'project', key } as const;
          const folder = root.scopeDirectory(route);
          if (folder === undefined) continue;
          const metadata = readPrivate(folder, META);
          if (metadata !== undefined) {
            const meta = ProjectNotesMetaSchema.parse(decodeNotesJson(metadata.bytes));
            if (!isAbsolute(meta.root) || projectKey(meta.root) !== key) continue;
            if (stillCanonicalDirectory(meta.root) && noteNames(folder).length > 0) continue;
          }
          const scope = readScope(root, { where: 'project', key }, false);
          const row = scope === undefined ? undefined : abandonedScope(key, scope);
          if (row !== undefined)
            rows.push({
              ...row,
              targetProject: project?.where === 'project' ? project.key : undefined,
            });
        } catch {
          // An unknown or changed scope cannot be adopted or removed.
        }
      }
      return rows;
    });
  }

  recoverScope(opened: AbandonedNotesScope, action: 'adopt' | 'remove'): NotesChange {
    if (!PROJECT_KEY.test(opened.key)) return { kind: 'changed' };
    const source = { where: 'project', key: opened.key } as const;
    return this.#underClaim<NotesChange>(
      false,
      { kind: 'unavailable' },
      { kind: 'recovering' },
      { kind: 'changed' },
      (root) => {
        const work = this.#project();
        const target = this.#scope('project', work);
        if (action === 'adopt' && target === undefined) return { kind: 'wrong_scope' };
        if (
          action === 'adopt' &&
          (target?.where !== 'project' || target.key !== opened.targetProject)
        )
          return { kind: 'changed' };
        if (target?.where === 'project' && target.key === opened.key) return { kind: 'changed' };
        const prior = readScope(root, source, false);
        if (
          prior?.folder === undefined ||
          abandonedScope(opened.key, prior)?.fingerprint !== opened.fingerprint
        )
          return { kind: 'changed' };
        if (action === 'remove') {
          if (!removeEmptyScope(prior)) return { kind: 'changed' };
          const projects = root.projectDirectory(false);
          if (projects !== undefined) syncStateDirectory(projects);
          return { kind: 'removed' };
        }
        if (target === undefined || prior.notes.length === 0 || prior.skipped.length !== 0)
          return { kind: 'changed' };
        this.#cleanup(prior.folder);
        const sourceEntries = new Set([
          META,
          'index.md',
          ...prior.notes.map(({ record }) => `${record.id}.md`),
        ]);
        if (boundedNames(prior.folder).some((name) => !sourceEntries.has(name)))
          return { kind: 'changed' };
        checkedIndex(prior.folder);
        const current = readScope(root, target, false, work.root, this.#files);
        if (
          current === undefined ||
          scopeNoteCount(current) + prior.notes.length > this.#config.maxNotesPerScope ||
          [...current.notes, ...prior.notes].filter(({ record }) => record.status === 'inbox')
            .length > NOTE_BOUNDS.inbox
        )
          return { kind: 'limit' };
        if ([...current.notes, ...prior.notes].filter(isUnreviewed).length > NOTE_BOUNDS.unreviewed)
          return { kind: 'limit' };
        if (prior.notes.some(({ record }) => duplicate(current, record, false)))
          return { kind: 'duplicate' };
        if (root.scopeDirectory(target, true) === undefined) return { kind: 'limit' };
        const effects: NoteEffect[] = [];
        const now = this.#now();
        const meta = metaEffect(target, current, now, work);
        if (meta !== undefined) effects.push(meta);
        const allocated = new Set<string>();
        for (const { record } of prior.notes) {
          const id = randomNoteId(current, allocated);
          if (id === undefined) return { kind: 'unavailable' };
          allocated.add(id);
          effects.push({
            route: route(target, id),
            before: null,
            bytes: encodeNote({ ...record, id, session: undefined }),
          });
        }
        for (const { record, digest } of prior.notes) {
          effects.push({ route: route(source, record.id), before: digest, bytes: undefined });
        }
        if (prior.metaDigest !== null)
          effects.push({
            route: { ...source, name: META },
            before: prior.metaDigest,
            bytes: undefined,
          });
        const result = this.#finish(root, effects, [target], source.key);
        if (result !== 'settled') return { kind: result };
        return { kind: 'removed' };
      },
    );
  }
}
