import { createHash } from 'node:crypto';
import { lstatSync, opendirSync, realpathSync, type BigIntStats } from 'node:fs';
import { basename, join } from 'node:path';

import { parseSkillHeader } from '@relavium/core';
import {
  RelaviumError,
  SKILL_BOUNDS,
  SkillNameSchema,
  byCodeUnit,
  foldPathComponent,
} from '@relavium/shared';

import { isWindowsDeviceName } from '../authoring/authoring.js';
import { workRootChain, type WorkRoot } from '../config/work-root.js';
import { isProtectedPath } from '../engine/tool-host/fs.js';
import {
  inspectInstructionPath,
  inspectProjectJail,
  readCheckedInstruction,
} from '../permissions/instruction-file-state.js';

const SOURCE_DIRS = ['.claude', '.opencode'] as const;
const MAX_CANDIDATES = 100;
const MAX_ENTRIES = 80;
const MAX_DEPTH = 8;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FILE_BYTES = 512 * 1024;

const IMPORT_MESSAGES = {
  path: 'A source or destination could not be verified.',
  entry: 'The folder contains a linked, protected or unsupported entry.',
  bounds: 'The folder exceeds the skill import size or file limit.',
  header: 'The SKILL.md header must be valid and match the folder name.',
  conflict: 'A skill with this name already exists at the destination.',
  changed: 'The import changed. Open the review again.',
  unsupported: 'Checked skill import is unavailable on this filesystem.',
  unconfirmed: 'The import outcome could not be confirmed. Reopen Skills to inspect the project.',
} as const;

export class SkillImportError extends RelaviumError {
  constructor(readonly code: keyof typeof IMPORT_MESSAGES) {
    super(IMPORT_MESSAGES[code]);
  }
}

export interface SkillImportCandidate {
  readonly name: string;
  readonly projectDir: string;
  readonly sourceKind: (typeof SOURCE_DIRS)[number];
  readonly source: string;
  readonly destination: string;
}

export type SkillImportEntry =
  | { readonly kind: 'directory'; readonly parts: readonly string[] }
  | {
      readonly kind: 'file';
      readonly parts: readonly string[];
      readonly bytes: Buffer;
      readonly executable: boolean;
    };

export interface SkillImportPlan {
  readonly candidate: SkillImportCandidate;
  readonly work: WorkRoot;
  readonly home: string;
  readonly entries: readonly SkillImportEntry[];
  readonly digest: string;
  readonly anchor: BigIntStats;
  readonly existingParents: readonly (BigIntStats | undefined)[];
}

export function sameImportIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return (
    left.ino !== 0n &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.birthtimeNs === right.birthtimeNs
  );
}

export function checkedImportDirectory(path: string, device?: bigint): BigIntStats {
  const found = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (
    !found?.isDirectory() ||
    found.ino === 0n ||
    (device !== undefined && found.dev !== device) ||
    realpathSync.native(path) !== path
  )
    throw new SkillImportError('path');
  return found;
}

function candidateAt(
  projectDir: string,
  sourceKind: SkillImportCandidate['sourceKind'],
  name: string,
): SkillImportCandidate {
  return {
    name,
    projectDir,
    sourceKind,
    source: join(projectDir, sourceKind, 'skills', name),
    destination: join(projectDir, '.agents', 'skills', name),
  };
}

function sourceRoot(
  projectDir: string,
  sourceKind: SkillImportCandidate['sourceKind'],
  device: bigint,
): string {
  const parent = join(projectDir, sourceKind);
  checkedImportDirectory(parent, device);
  const root = join(parent, 'skills');
  checkedImportDirectory(root, device);
  return root;
}

export function scanSkillImports(work: WorkRoot, home: string): readonly SkillImportCandidate[] {
  if (work.via === 'none') return [];
  const jail = inspectProjectJail(work.root, home);
  if (jail === undefined) return [];
  const found: SkillImportCandidate[] = [];
  let visited = 0;
  for (const directory of [...workRootChain(work).directories].reverse()) {
    for (const sourceKind of SOURCE_DIRS) {
      try {
        const root = sourceRoot(directory, sourceKind, jail.directory.dev);
        const handle = opendirSync(root);
        try {
          for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
            if (++visited > SKILL_BOUNDS.visitedNames || found.length >= MAX_CANDIDATES)
              return found;
            if (!entry.isDirectory() || !SkillNameSchema.safeParse(entry.name).success) continue;
            const candidate = candidateAt(directory, sourceKind, entry.name);
            const manifest = inspectInstructionPath(join(candidate.source, 'SKILL.md'), jail);
            if (manifest.kind === 'checked' && !manifest.linked && manifest.stat.nlink === 1n)
              found.push(candidate);
          }
        } finally {
          handle.closeSync();
        }
      } catch {
        // Foreign sources are optional. A selected one must pass all checks again during review.
      }
    }
  }
  return found;
}

type ProjectJail = NonNullable<ReturnType<typeof inspectProjectJail>>;

function safeComponent(name: string): boolean {
  return (
    name.length <= 255 &&
    !/[\p{C}<>:"/\\|?*]/u.test(name) &&
    !/[. ]$/u.test(name) &&
    !isWindowsDeviceName(name)
  );
}

export function readSkillImportSource(
  work: WorkRoot,
  home: string,
  candidate: SkillImportCandidate,
): Pick<SkillImportPlan, 'entries' | 'digest'> {
  const jail = inspectProjectJail(work.root, home);
  if (jail === undefined || !workRootChain(work).directories.includes(candidate.projectDir))
    throw new SkillImportError('path');
  if (
    !SOURCE_DIRS.includes(candidate.sourceKind) ||
    !SkillNameSchema.safeParse(candidate.name).success
  )
    throw new SkillImportError('path');
  if (
    candidateAt(candidate.projectDir, candidate.sourceKind, candidate.name).source !==
    candidate.source
  )
    throw new SkillImportError('path');
  sourceRoot(candidate.projectDir, candidate.sourceKind, jail.directory.dev);
  const source = new ImportSource(jail);
  source.read(candidate.source, []);
  const manifest = source.entries.find(
    (entry) => entry.kind === 'file' && entry.parts.length === 1 && entry.parts[0] === 'SKILL.md',
  );
  if (manifest?.kind !== 'file') throw new SkillImportError('header');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(manifest.bytes);
    if (text.includes('\0') || !parseSkillHeader(text, candidate.name).ok)
      throw new SkillImportError('header');
  } catch {
    throw new SkillImportError('header');
  }
  return { entries: source.entries, digest: source.hash.digest('hex') };
}

class ImportSource {
  readonly entries: SkillImportEntry[] = [];
  readonly hash = createHash('sha256');
  #bytes = 0;

  constructor(readonly jail: ProjectJail) {}

  read(directory: string, parts: readonly string[]): void {
    const before = checkedImportDirectory(directory, this.jail.directory.dev);
    this.hash.update(
      JSON.stringify([
        parts,
        before.dev.toString(),
        before.ino.toString(),
        before.ctimeNs.toString(),
      ]),
    );
    const handle = opendirSync(directory);
    const names: string[] = [];
    try {
      for (let next = handle.readSync(); next !== null; next = handle.readSync()) {
        names.push(next.name);
        if (names.length + this.entries.length > MAX_ENTRIES) throw new SkillImportError('bounds');
      }
    } finally {
      handle.closeSync();
    }
    const folded = new Set<string>();
    for (const name of names.sort(byCodeUnit)) {
      const normalized = foldPathComponent(name);
      const path = join(directory, name);
      if (!safeComponent(name) || folded.has(normalized) || isProtectedPath(path))
        throw new SkillImportError('entry');
      folded.add(normalized);
      this.readEntry(path, [...parts, name]);
    }
    const after = checkedImportDirectory(directory, this.jail.directory.dev);
    if (!sameImportIdentity(before, after) || before.ctimeNs !== after.ctimeNs)
      throw new SkillImportError('changed');
  }

  private readEntry(path: string, parts: readonly string[]): void {
    if (this.entries.length >= MAX_ENTRIES || parts.length > MAX_DEPTH)
      throw new SkillImportError('bounds');
    const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (entry?.isDirectory() === true) {
      this.entries.push({ kind: 'directory', parts });
      this.read(path, parts);
      return;
    }
    const route = inspectInstructionPath(path, this.jail);
    if (
      route.kind !== 'checked' ||
      route.linked ||
      route.real !== path ||
      route.stat.nlink !== 1n ||
      route.stat.dev !== this.jail.directory.dev
    )
      throw new SkillImportError('entry');
    const manifest = parts.length === 1 && basename(path) === 'SKILL.md';
    const edge = manifest ? SKILL_BOUNDS.manifestBytes : MAX_FILE_BYTES;
    const read = readCheckedInstruction(
      route,
      this.jail,
      [],
      Math.min(edge, MAX_BYTES - this.#bytes),
    );
    if (read.kind !== 'bytes')
      throw new SkillImportError(read.reason === 'too_large' ? 'bounds' : 'changed');
    const bytes = Buffer.from(read.bytes);
    const executable = (route.stat.mode & 0o111n) !== 0n;
    this.#bytes += bytes.length;
    this.hash.update(
      JSON.stringify([
        parts,
        bytes.length,
        executable,
        route.stat.ino.toString(),
        route.stat.ctimeNs.toString(),
      ]),
    );
    this.hash.update(bytes);
    this.entries.push({ kind: 'file', parts, bytes, executable });
  }
}

export function prepareSkillImport(
  work: WorkRoot,
  home: string,
  candidate: SkillImportCandidate,
): SkillImportPlan {
  const anchor = checkedImportDirectory(candidate.projectDir);
  if (
    candidateAt(candidate.projectDir, candidate.sourceKind, candidate.name).destination !==
      candidate.destination ||
    isProtectedPath(candidate.destination)
  )
    throw new SkillImportError('path');
  const existingParents = ['.agents', '.agents/skills'].map((subpath) => {
    const path = join(candidate.projectDir, subpath);
    return lstatSync(path, { throwIfNoEntry: false }) === undefined
      ? undefined
      : checkedImportDirectory(path, anchor.dev);
  });
  if (lstatSync(candidate.destination, { throwIfNoEntry: false }) !== undefined)
    throw new SkillImportError('conflict');
  return {
    candidate,
    work,
    home,
    anchor,
    existingParents,
    ...readSkillImportSource(work, home, candidate),
  };
}
