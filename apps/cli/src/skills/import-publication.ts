import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  realpathSync,
  type BigIntStats,
} from 'node:fs';

import { captureRequiredCreationMask } from '../engine/tool-host/fs-creation-mask.js';
import {
  loadNativeMetadataWriteAdapter,
  supportsStructuralChanges,
  type NativeSkillPublicationEntry,
  type NativeStructuralAdapter,
  type NativeStructuralObject,
  type NativeStructuralParent,
} from '../engine/tool-host/fs-native-metadata.js';
import {
  nativeWriteAttentionFailure,
  nativeWriteFailureFacts,
  readPublishedIdentity,
  runNativeStage,
  type NativePublishedIdentity,
} from '../engine/tool-host/fs-native-write.js';
import {
  normalizeNodeFsIdentity,
  SKILL_IMPORT_STAGE_PREFIX,
} from '../engine/tool-host/fs-stage-inventory.js';
import { createNativeProcessController } from '../process/native-process-owner.js';
import {
  checkedImportDirectory,
  readSkillImportSource,
  sameImportIdentity,
  skillImportParents,
  SkillImportError,
  type SkillImportEntry,
  type SkillImportOutcome,
  type SkillImportPlan,
  type SkillImportReview,
} from './import-candidates.js';

interface Created {
  readonly path: string;
  readonly parent: NativeStructuralParent;
  readonly expected: NativeStructuralObject;
  readonly directory: boolean;
}

function objectVersion(stat: BigIntStats): NativeStructuralObject {
  const { dev, ino } = normalizeNodeFsIdentity(stat);
  if (ino === 0n || stat.birthtimeNs <= 0n) throw new SkillImportError('path');
  return {
    dev: dev.toString(),
    ino: ino.toString(),
    birthNs: stat.birthtimeNs.toString(),
    size: stat.size.toString(),
    mtimeNs: stat.mtimeNs.toString(),
    ctimeNs: stat.ctimeNs.toString(),
  };
}

function matches(stat: BigIntStats, identity: NativePublishedIdentity): boolean {
  const current = objectVersion(stat);
  return (
    current.dev === identity.dev &&
    current.ino === identity.ino &&
    current.birthNs === identity.birthNs
  );
}

function sameFileVersion(stat: BigIntStats, expected: NativeStructuralObject): boolean {
  return (
    stat.isFile() &&
    stat.nlink === 1n &&
    matches(stat, expected) &&
    stat.size.toString() === expected.size &&
    stat.mtimeNs.toString() === expected.mtimeNs &&
    stat.ctimeNs.toString() === expected.ctimeNs
  );
}

function setExecutable(path: string, witness: NativeStructuralObject): BigIntStats {
  const fd = openSync(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!sameFileVersion(stat, witness)) throw new SkillImportError('changed');
    fchmodSync(fd, Number(stat.mode & 0o777n) | 0o100);
    return fstatSync(fd, { bigint: true });
  } finally {
    closeSync(fd);
  }
}

export async function publishSkillImport(
  plan: SkillImportPlan,
  signal: AbortSignal,
  rememberParent?: (path: string, stat: BigIntStats) => void,
): Promise<void> {
  signal.throwIfAborted();
  const adapter = await loadNativeMetadataWriteAdapter().catch(() => {
    throw new SkillImportError('unsupported');
  });
  if (
    !supportsStructuralChanges(adapter) ||
    adapter.makeCheckedDirectory === undefined ||
    adapter.publishSkillDirectory === undefined
  )
    throw new SkillImportError('unsupported');
  const publication = new ImportPublication(plan, adapter, signal, rememberParent);
  try {
    await publication.run();
  } catch (cause) {
    const recovered = await publication.cleanup();
    if (!recovered) throw new SkillImportError('unconfirmed');
    throw cause;
  }
}

/** Reopen the exact reviewed source one skill at a time. Keep only this batch's parent receipts. */
export async function publishReviewedSkillImports(
  reviews: readonly SkillImportReview[],
  signal: AbortSignal,
): Promise<readonly SkillImportOutcome[]> {
  const results: SkillImportOutcome[] = [];
  const createdParents = new Map<string, BigIntStats>();
  for (const review of reviews) {
    if (signal.aborted) break;
    const { candidate, work, home } = review;
    try {
      const source = readSkillImportSource(work, home, candidate);
      if (source.digest !== review.digest) throw new SkillImportError('changed');
      const existingParents = skillImportParents(candidate.projectDir).map(
        (path, index) => review.existingParents[index] ?? createdParents.get(path),
      );
      await publishSkillImport({ ...review, ...source, existingParents }, signal, (path, stat) =>
        createdParents.set(path, stat),
      );
      results.push({ candidate, kind: 'copied' });
    } catch (cause) {
      if (signal.aborted && !(cause instanceof SkillImportError)) break;
      results.push({
        candidate,
        kind: 'failed',
        reason: cause instanceof SkillImportError ? cause.message : 'Could not copy this skill.',
      });
    }
  }
  return results;
}

class ImportPublication {
  readonly #created: Created[] = [];
  readonly #copied = new Map<string, NativeStructuralObject>();
  readonly #directories = new Map<string, NativeStructuralObject>();
  readonly #processes = createNativeProcessController();
  #mask: number | undefined;
  #publicationUncertain = false;

  constructor(
    readonly plan: SkillImportPlan,
    readonly adapter: NativeStructuralAdapter,
    readonly signal: AbortSignal,
    readonly rememberParent?: (path: string, stat: BigIntStats) => void,
  ) {}

  async run(): Promise<void> {
    const { candidate, anchor } = this.plan;
    const current = checkedImportDirectory(candidate.projectDir, anchor.dev);
    if (!sameImportIdentity(anchor, current)) throw new SkillImportError('changed');
    this.#directories.set(candidate.projectDir, objectVersion(current));
    this.checkSource();
    this.checkDestination();
    this.#mask = await this.creationMask();
    const targetDir = await this.destinationParent();
    const stageName = SKILL_IMPORT_STAGE_PREFIX + randomUUID().replaceAll('-', '');
    const root = await this.mkdir(targetDir, stageName);
    for (const entry of this.plan.entries) await this.copyEntry(root.path, entry);
    this.checkSource();
    this.checkDestination();
    this.checkChain(root.path);
    const { expected, entries } = this.checkPayloads(root.path);
    const publish = this.adapter.publishSkillDirectory?.bind(this.adapter);
    if (publish === undefined) throw new SkillImportError('unsupported');
    try {
      await this.native((cancel) =>
        publish(targetDir, stageName, expected, candidate.name, entries, cancel),
      );
    } catch (cause) {
      const facts = nativeWriteFailureFacts(nativeWriteAttentionFailure(cause));
      this.#publicationUncertain = isUnconfirmed(cause);
      if (!this.#publicationUncertain) this.checkDestination();
      if (facts?.primary === 'changed') throw new SkillImportError('changed');
      throw cause;
    }
  }

  async cleanup(): Promise<boolean> {
    // The actual skill destination is never on the cleanup list.
    let clean = !this.#publicationUncertain;
    for (const object of this.#created.reverse()) {
      try {
        if (lstatSync(object.path, { throwIfNoEntry: false }) === undefined) continue;
        this.checkChain(object.parent.path);
        await this.adapter.applyStructuralChange(
          object.parent,
          basename(object.path),
          object.expected,
          undefined,
          undefined,
          object.directory,
          this.adapter.createWriteCancellation(),
          undefined,
          this.#mask,
        );
      } catch {
        clean = false;
      }
    }
    return clean;
  }

  private checkSource(): void {
    const { candidate, work, home, digest } = this.plan;
    this.signal.throwIfAborted();
    if (readSkillImportSource(work, home, candidate).digest !== digest)
      throw new SkillImportError('changed');
  }

  private checkDestination(): void {
    if (lstatSync(this.plan.candidate.destination, { throwIfNoEntry: false }) !== undefined)
      throw new SkillImportError('conflict');
  }

  private async destinationParent(): Promise<NativeStructuralParent> {
    const { anchor, candidate, existingParents } = this.plan;
    let parent = { path: candidate.projectDir, ...objectVersion(anchor) };
    for (const [index, path] of skillImportParents(candidate.projectDir).entries()) {
      const expected = existingParents[index];
      if (expected !== undefined) {
        if (!sameImportIdentity(expected, checkedImportDirectory(path, anchor.dev)))
          throw new SkillImportError('changed');
        const version = objectVersion(expected);
        this.#directories.set(path, version);
        parent = { path, ...version };
      } else {
        if (lstatSync(path, { throwIfNoEntry: false }) !== undefined)
          throw new SkillImportError('changed');
        const created = await this.mkdir(parent, basename(path), false);
        this.rememberParent?.(path, created.stat);
        parent = { path, ...created.expected };
      }
    }
    return parent;
  }

  private checkChain(path: string): void {
    for (let directory = path; ; directory = dirname(directory)) {
      const expected = this.#directories.get(directory);
      if (
        expected === undefined ||
        !matches(checkedImportDirectory(directory, this.plan.anchor.dev), expected)
      )
        throw new SkillImportError('changed');
      if (directory === this.plan.candidate.projectDir) return;
    }
  }

  private creationMask(): Promise<number | undefined> {
    return captureRequiredCreationMask(
      this.#processes,
      this.adapter.requiresCreationMaskProbe() === true,
      this.signal,
    );
  }

  private async native<T>(run: (cancellation: unknown) => Promise<T>): Promise<T> {
    const cancellation = this.adapter.createWriteCancellation();
    const cancel = () => this.adapter.cancelWrite(cancellation);
    this.signal.addEventListener('abort', cancel, { once: true });
    try {
      this.signal.throwIfAborted();
      return await run(cancellation);
    } finally {
      this.signal.removeEventListener('abort', cancel);
    }
  }

  private async mkdir(
    parent: NativeStructuralParent,
    name: string,
    removeOnFailure = true,
  ): Promise<Created & { readonly stat: BigIntStats }> {
    const make = this.adapter.makeCheckedDirectory?.bind(this.adapter);
    if (make === undefined) throw new SkillImportError('unsupported');
    const path = join(parent.path, name);
    this.checkChain(parent.path);
    let stat: BigIntStats;
    try {
      const witness = readPublishedIdentity(
        await this.native((cancel) => make(parent, name, this.#mask, cancel)),
      );
      stat = checkedImportDirectory(path, this.plan.anchor.dev);
      if (witness === undefined || !matches(stat, witness))
        throw new SkillImportError('unconfirmed');
    } catch (cause) {
      if (isUnconfirmed(cause) || lstatSync(path, { throwIfNoEntry: false }) !== undefined)
        this.#publicationUncertain = true;
      throw cause;
    }
    const created = { path, parent, expected: objectVersion(stat), directory: true };
    if (removeOnFailure) this.#created.push(created);
    this.#directories.set(path, created.expected);
    return { ...created, stat };
  }

  private async copyEntry(root: string, entry: SkillImportEntry): Promise<void> {
    const path = join(root, ...entry.parts);
    const directory = this.#directories.get(dirname(path));
    if (directory === undefined) throw new SkillImportError('changed');
    const parent = { path: dirname(path), ...directory };
    if (entry.kind === 'directory') await this.mkdir(parent, basename(path));
    else await this.copyFile(parent, path, entry);
  }

  private async copyFile(
    parent: NativeStructuralParent,
    path: string,
    entry: Extract<SkillImportEntry, { kind: 'file' }>,
  ): Promise<void> {
    this.signal.throwIfAborted();
    this.checkChain(parent.path);
    const prepared = await this.adapter.prepareNewMetadata(path, this.#mask);
    const nonce = randomUUID().replaceAll('-', '');
    try {
      const witness = await runNativeStage({
        adapter: this.adapter,
        prepared,
        before: null,
        after: entry.bytes,
        home: realpathSync.native(this.plan.home),
        nonce,
        stageMask: this.#mask,
        creationMask: () => this.creationMask(),
        beforePublish: () => {
          this.checkChain(parent.path);
          return Promise.resolve();
        },
        signal: this.signal,
      });
      let stat = lstatSync(path, { bigint: true });
      if (
        !stat.isFile() ||
        stat.nlink !== 1n ||
        witness === undefined ||
        !matches(stat, witness) ||
        realpathSync.native(path) !== path
      )
        throw new SkillImportError('unconfirmed');
      let created = { path, parent, expected: objectVersion(stat), directory: false };
      this.#created.push(created);
      if (entry.executable && process.platform !== 'win32') {
        stat = setExecutable(path, created.expected);
        created = { ...created, expected: objectVersion(stat) };
        this.#created[this.#created.length - 1] = created;
      }
      this.#copied.set(path, created.expected);
    } finally {
      await this.adapter.releaseNewMetadata(prepared);
    }
  }

  private checkPayloads(root: string): {
    readonly expected: NativeStructuralObject;
    readonly entries: readonly NativeSkillPublicationEntry[];
  } {
    const directories = new Map([[root, new Set<string>()]]);
    const verified = new Map<string, NativeStructuralObject>();
    for (const entry of this.plan.entries) {
      const path = join(root, ...entry.parts);
      directories.get(dirname(path))?.add(basename(path));
      if (entry.kind === 'directory') directories.set(path, new Set());
      else {
        const object = this.#copied.get(path);
        if (object === undefined || !sameFileVersion(lstatSync(path, { bigint: true }), object))
          throw new SkillImportError('changed');
        verified.set(path, object);
      }
    }
    for (const [path, expected] of directories) {
      const stat = checkedImportDirectory(path, this.plan.anchor.dev);
      const object = this.#directories.get(path);
      if (object === undefined || !matches(stat, object)) throw new SkillImportError('changed');
      const handle = opendirSync(path);
      try {
        for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
          if (!expected.delete(entry.name)) throw new SkillImportError('changed');
        }
      } finally {
        handle.closeSync();
      }
      if (expected.size > 0) throw new SkillImportError('changed');
      const after = checkedImportDirectory(path, this.plan.anchor.dev);
      if (
        !sameImportIdentity(stat, after) ||
        stat.mtimeNs !== after.mtimeNs ||
        stat.ctimeNs !== after.ctimeNs
      )
        throw new SkillImportError('changed');
      verified.set(path, objectVersion(after));
    }
    const checked = (path: string): NativeStructuralObject => {
      const object = verified.get(path);
      if (object === undefined) throw new SkillImportError('changed');
      return object;
    };
    return {
      expected: checked(root),
      entries: this.plan.entries.map(({ kind, parts }) => ({
        parts,
        expected: checked(join(root, ...parts)),
        directory: kind === 'directory',
      })),
    };
  }
}

function isUnconfirmed(error: unknown): boolean {
  if (error instanceof Error && error.name === 'AbortError') return false;
  if (error instanceof SkillImportError) return error.code === 'unconfirmed';
  const facts = nativeWriteFailureFacts(nativeWriteAttentionFailure(error));
  return facts?.cleanup === 'uncertain' || facts?.primary === 'possibly_published';
}
