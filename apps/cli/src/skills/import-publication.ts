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
  SkillImportError,
  type SkillImportEntry,
  type SkillImportPlan,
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
): Promise<void> {
  signal.throwIfAborted();
  const adapter = await loadNativeMetadataWriteAdapter().catch(() => {
    throw new SkillImportError('unsupported');
  });
  if (
    !supportsStructuralChanges(adapter) ||
    adapter.makeCheckedDirectory === undefined ||
    adapter.publishSkillDirectory === undefined ||
    adapter.preparePrivateNewMetadata === undefined
  )
    throw new SkillImportError('unsupported');
  const publication = new ImportPublication(plan, adapter, signal);
  try {
    await publication.run();
  } catch (cause) {
    const recovered = await publication.cleanup();
    if (!recovered) throw new SkillImportError('unconfirmed');
    throw cause;
  }
}

class ImportPublication {
  readonly #created: Created[] = [];
  readonly #stageObjects = new Map<string, Created>();
  readonly #processes = createNativeProcessController();
  #mask: number | undefined;
  #publicationStarted = false;

  constructor(
    readonly plan: SkillImportPlan,
    readonly adapter: NativeStructuralAdapter,
    readonly signal: AbortSignal,
  ) {}

  async run(): Promise<void> {
    const { candidate, anchor } = this.plan;
    const current = checkedImportDirectory(candidate.projectDir, anchor.dev);
    if (!sameImportIdentity(anchor, current)) throw new SkillImportError('changed');
    this.checkSource();
    this.checkDestination();
    this.#mask = await this.creationMask();
    const targetDir = await this.destinationParent();
    const stageName = SKILL_IMPORT_STAGE_PREFIX + randomUUID().replaceAll('-', '');
    const stage = await this.mkdir(targetDir, stageName);
    for (const entry of this.plan.entries) await this.stageEntry(stage.path, entry);
    this.checkSource();
    this.checkDestination();
    this.checkStage(stage.path);
    await this.native(async (cancellation) => {
      const publish = this.adapter.publishSkillDirectory?.bind(this.adapter);
      if (publish === undefined) throw new SkillImportError('unsupported');
      this.#publicationStarted = true;
      try {
        await publish(targetDir, stageName, stage.expected, candidate.name, cancellation);
      } catch (cause) {
        const facts = nativeWriteFailureFacts(nativeWriteAttentionFailure(cause));
        if (
          facts?.cleanup === 'not_needed' &&
          ['changed', 'access_denied', 'cancelled', 'unsupported'].some(
            (kind) => kind === facts.primary,
          )
        ) {
          this.#publicationStarted = false;
          this.checkDestination();
        }
        throw cause;
      }
    });
  }

  async cleanup(): Promise<boolean> {
    // Cleanup uses only pinned receipts and never the destination name. A late native route fault can occur after publication.
    let clean = !this.#publicationStarted;
    for (const object of this.#created.reverse()) {
      try {
        if (lstatSync(object.path, { throwIfNoEntry: false }) === undefined) continue;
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
    for (const [index, name] of ['.agents', 'skills'].entries()) {
      const path = join(parent.path, name);
      const expected = existingParents[index];
      if (expected !== undefined) {
        if (!sameImportIdentity(expected, checkedImportDirectory(path, anchor.dev)))
          throw new SkillImportError('changed');
        parent = { path, ...objectVersion(expected) };
      } else {
        if (lstatSync(path, { throwIfNoEntry: false }) !== undefined)
          throw new SkillImportError('changed');
        const created = await this.mkdir(parent, name);
        parent = { path, ...created.expected };
      }
    }
    return parent;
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

  private async mkdir(parent: NativeStructuralParent, name: string): Promise<Created> {
    const make = this.adapter.makeCheckedDirectory?.bind(this.adapter);
    if (make === undefined) throw new SkillImportError('unsupported');
    const path = join(parent.path, name);
    const witness = readPublishedIdentity(
      await this.native((cancel) => make(parent, name, this.#mask, cancel)),
    );
    const stat = checkedImportDirectory(path, this.plan.anchor.dev);
    if (witness === undefined || !matches(stat, witness)) throw new SkillImportError('unconfirmed');
    const created = { path, parent, expected: objectVersion(stat), directory: true };
    this.#created.push(created);
    this.#stageObjects.set(path, created);
    return created;
  }

  private async stageEntry(root: string, entry: SkillImportEntry): Promise<void> {
    const path = join(root, ...entry.parts);
    const directory = this.#stageObjects.get(dirname(path));
    if (directory === undefined) throw new SkillImportError('changed');
    const parent = { path: directory.path, ...directory.expected };
    if (entry.kind === 'directory') await this.mkdir(parent, basename(path));
    else await this.stageFile(parent, path, entry);
  }

  private async stageFile(
    parent: NativeStructuralParent,
    path: string,
    entry: Extract<SkillImportEntry, { kind: 'file' }>,
  ): Promise<void> {
    const prepare = this.adapter.preparePrivateNewMetadata?.bind(this.adapter);
    if (prepare === undefined) throw new SkillImportError('unsupported');
    this.signal.throwIfAborted();
    const prepared = await prepare(path, this.#mask, parent.dev, parent.ino);
    try {
      const witness = await runNativeStage({
        adapter: this.adapter,
        prepared,
        before: null,
        after: entry.bytes,
        home: realpathSync.native(this.plan.home),
        nonce: randomUUID().replaceAll('-', ''),
        stageMask: this.#mask,
        creationMask: () => this.creationMask(),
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
      if (entry.executable && process.platform !== 'win32')
        stat = setExecutable(path, objectVersion(stat));
      const created = { path, parent, expected: objectVersion(stat), directory: false };
      this.#created.push(created);
      this.#stageObjects.set(path, created);
    } finally {
      await this.adapter.releaseNewMetadata(prepared);
    }
  }

  private checkStage(root: string): void {
    const directories = new Map([[root, new Set<string>()]]);
    for (const entry of this.plan.entries) {
      const path = join(root, ...entry.parts);
      directories.get(dirname(path))?.add(basename(path));
      if (entry.kind === 'directory') directories.set(path, new Set());
      else {
        const object = this.#stageObjects.get(path);
        if (
          object === undefined ||
          !sameFileVersion(lstatSync(path, { bigint: true }), object.expected)
        )
          throw new SkillImportError('changed');
      }
    }
    for (const [path, expected] of directories) {
      const stat = checkedImportDirectory(path, this.plan.anchor.dev);
      const object = this.#stageObjects.get(path);
      if (object === undefined || !matches(stat, object.expected))
        throw new SkillImportError('changed');
      const handle = opendirSync(path);
      try {
        for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
          if (!expected.delete(entry.name)) throw new SkillImportError('changed');
        }
      } finally {
        handle.closeSync();
      }
      if (expected.size > 0) throw new SkillImportError('changed');
    }
  }
}
