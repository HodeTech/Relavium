import { createHash } from 'node:crypto';
import { lstatSync, opendirSync, realpathSync, type BigIntStats } from 'node:fs';
import { basename, join } from 'node:path';

import { parseSkillHeader, type SkillHeaderFault } from '@relavium/core';
import {
  RelaviumError,
  SKILL_BOUNDS,
  SkillNameSchema,
  byCodeUnit,
  foldPathComponent,
} from '@relavium/shared';

import { isWindowsDeviceName } from '../authoring/authoring.js';
import { workRootChain, type WorkRoot } from '../config/work-root.js';
import { isFsStagePath, isProtectedPath } from '../engine/tool-host/fs.js';
import {
  inspectInstructionPath,
  inspectProjectJail,
  readCheckedInstruction,
} from '../permissions/instruction-file-state.js';
import { tryCall } from '../process/attempt.js';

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
  header: 'SKILL.md is missing from the reviewed folder.',
  conflict: 'Destination already exists.',
  manifest_exists: 'Destination already has SKILL.md.',
  destination_conflict:
    'An existing destination entry conflicts with the source. Check its type, name and contents.',
  pending_stage:
    'The destination contains reserved import staging. Let any active copy finish, then review again.',
  incomplete:
    'The folder may contain copied helpers. SKILL.md was not installed. Review the import again.',
  changed: 'The import changed. Open the review again.',
  unsupported: 'Checked skill import is unavailable on this filesystem.',
  unconfirmed: 'The import outcome could not be confirmed. Reopen Skills to inspect the project.',
} as const;

const HEADER_MESSAGES: Readonly<Record<SkillHeaderFault | 'encoding', string>> = {
  no_frontmatter: 'Start SKILL.md with a line containing three hyphens (---).',
  unclosed_frontmatter: 'Close the SKILL.md header with --- within the first 8 KiB.',
  bad_yaml:
    'Fix the YAML header in SKILL.md. Quote descriptions with colons and check indentation or duplicate keys.',
  not_mapping: 'Write the SKILL.md header as YAML fields with names and values.',
  name_missing: 'Add a name field to the SKILL.md header.',
  name_invalid: 'Use 1–64 lowercase letters, digits, or hyphens for the name in SKILL.md.',
  name_mismatch: 'Set the name in SKILL.md to the exact folder name.',
  description_missing: 'Add a nonempty description to the SKILL.md header.',
  description_not_text: 'Write the description in SKILL.md as text. Quote it if needed.',
  description_too_long: 'Shorten the description in SKILL.md to 1,024 characters or fewer.',
  encoding: 'Save SKILL.md as UTF-8 text without NUL characters.',
};

export class SkillImportError extends RelaviumError {
  constructor(
    readonly code: keyof typeof IMPORT_MESSAGES,
    readonly headerFault?: keyof typeof HEADER_MESSAGES,
    readonly conflictPath?: readonly string[],
  ) {
    super(headerFault === undefined ? IMPORT_MESSAGES[code] : HEADER_MESSAGES[headerFault]);
  }

  get destinationOccupied(): boolean {
    return (
      this.code === 'conflict' ||
      this.code === 'manifest_exists' ||
      this.code === 'destination_conflict' ||
      (this.code === 'entry' && this.conflictPath !== undefined)
    );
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

export interface SkillImportKeptEntry {
  readonly kind: SkillImportEntry['kind'];
  readonly parts: readonly string[];
  readonly stat: BigIntStats;
}

export interface SkillImportDestination {
  readonly root: BigIntStats;
  readonly digest: string;
  readonly kept: readonly SkillImportKeptEntry[];
}

export interface SkillImportPlan {
  readonly candidate: SkillImportCandidate;
  readonly work: WorkRoot;
  readonly home: string;
  readonly entries: readonly SkillImportEntry[];
  readonly digest: string;
  readonly anchor: BigIntStats;
  readonly existingParents: readonly (BigIntStats | undefined)[];
  readonly existingDestination?: SkillImportDestination;
}

/** Review keeps the approved digest and file list while only one folder's payloads are in memory. */
export interface SkillImportReview extends Omit<SkillImportPlan, 'entries'> {
  readonly entries: readonly (
    | Extract<SkillImportEntry, { kind: 'directory' }>
    | Omit<Extract<SkillImportEntry, { kind: 'file' }>, 'bytes'>
  )[];
}

export type SkillImportOutcome =
  | { readonly kind: 'copied'; readonly candidate: SkillImportCandidate }
  | {
      readonly kind: 'failed' | 'unconfirmed';
      readonly candidate: SkillImportCandidate;
      readonly reason: string;
    };

export function skillImportParents(projectDir: string): readonly string[] {
  return [join(projectDir, '.agents'), join(projectDir, '.agents', 'skills')];
}

export function sameImportIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return (
    left.ino !== 0n &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.birthtimeNs === right.birthtimeNs
  );
}

function inspectImportDirectory(path: string, device?: bigint): BigIntStats | undefined {
  const found = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (
    !found?.isDirectory() ||
    found.ino === 0n ||
    (device !== undefined && found.dev !== device) ||
    realpathSync.native(path) !== path
  )
    return undefined;
  return found;
}

export function checkedImportDirectory(path: string, device?: bigint): BigIntStats {
  const found = inspectImportDirectory(path, device);
  if (found === undefined) throw new SkillImportError('path');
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

function destinationHasManifest(destination: string): boolean {
  return lstatSync(join(destination, 'SKILL.md'), { throwIfNoEntry: false }) !== undefined;
}

function installedAtDestination(destination: string, device: bigint): boolean {
  const installed = tryCall(
    () =>
      inspectImportDirectory(destination, device) !== undefined &&
      destinationHasManifest(destination),
  );
  // Let the checked review explain destinations whose presence could not be verified.
  return installed.ok && installed.value;
}

export function scanSkillImports(work: WorkRoot, home: string): readonly SkillImportCandidate[] {
  if (work.via === 'none') return [];
  const jail = inspectProjectJail(work.root, home);
  if (jail === undefined) return [];
  const device = jail.directory.dev;
  const found: SkillImportCandidate[] = [];
  let visited = 0;
  for (const directory of [...workRootChain(work).directories].reverse()) {
    const destinationParents = tryCall(() =>
      skillImportParents(directory).every(
        (path) => inspectImportDirectory(path, device) !== undefined,
      ),
    );
    const canCheckDestination = destinationParents.ok && destinationParents.value;
    for (const sourceKind of SOURCE_DIRS) {
      try {
        const root = sourceRoot(directory, sourceKind, device);
        const handle = opendirSync(root);
        try {
          for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
            if (++visited > SKILL_BOUNDS.visitedNames || found.length >= MAX_CANDIDATES)
              return found;
            if (!entry.isDirectory() || !SkillNameSchema.safeParse(entry.name).success) continue;
            const candidate = candidateAt(directory, sourceKind, entry.name);
            if (canCheckDestination && installedAtDestination(candidate.destination, device))
              continue;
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
  const manifest = source.entries.find(isSkillImportManifest);
  if (manifest?.kind !== 'file') throw new SkillImportError('header');
  checkImportHeader(manifest.bytes, candidate.name);
  return { entries: source.entries, digest: source.hash.digest('hex') };
}

function checkImportHeader(bytes: Uint8Array, name: string): void {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new SkillImportError('header', 'encoding');
  }
  if (text.includes('\0')) throw new SkillImportError('header', 'encoding');
  const parsed = parseSkillHeader(text, name);
  if (!parsed.ok) throw new SkillImportError('header', parsed.fault);
}

class ImportSource {
  readonly entries: SkillImportEntry[] = [];
  readonly hash = createHash('sha256');
  #bytes = 0;

  constructor(
    readonly jail: ProjectJail,
    readonly kept?: SkillImportKeptEntry[],
  ) {}

  read(directory: string, parts: readonly string[]): void {
    const before = checkedImportDirectory(directory, this.jail.directory.dev);
    this.hash.update(
      JSON.stringify([
        parts,
        before.dev.toString(),
        before.ino.toString(),
        before.birthtimeNs.toString(),
        before.mtimeNs.toString(),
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
      const entryParts = [...parts, name];
      if (this.kept !== undefined && isFsStagePath(path))
        throw new SkillImportError('pending_stage');
      if (!safeComponent(name) || folded.has(normalized) || isProtectedPath(path))
        throw this.unsupportedEntry(entryParts);
      folded.add(normalized);
      this.readEntry(path, entryParts);
    }
    const after = checkedImportDirectory(directory, this.jail.directory.dev);
    if (!sameImportIdentity(before, after) || before.ctimeNs !== after.ctimeNs)
      throw new SkillImportError('changed');
  }

  private unsupportedEntry(parts: readonly string[]): SkillImportError {
    return new SkillImportError('entry', undefined, this.kept === undefined ? undefined : parts);
  }

  private readEntry(path: string, parts: readonly string[]): void {
    if (this.entries.length >= MAX_ENTRIES || parts.length > MAX_DEPTH)
      throw new SkillImportError('bounds');
    const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (entry?.isDirectory() === true) {
      this.entries.push({ kind: 'directory', parts });
      this.read(path, parts);
      const after = checkedImportDirectory(path, this.jail.directory.dev);
      if (!sameImportIdentity(entry, after) || entry.ctimeNs !== after.ctimeNs)
        throw new SkillImportError('changed');
      this.kept?.push({ kind: 'directory', parts, stat: after });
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
      throw this.unsupportedEntry(parts);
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
        route.stat.birthtimeNs.toString(),
        route.stat.mtimeNs.toString(),
        route.stat.ctimeNs.toString(),
      ]),
    );
    this.hash.update(bytes);
    this.entries.push({ kind: 'file', parts, bytes, executable });
    this.kept?.push({ kind: 'file', parts, stat: route.stat });
  }
}

export function skillImportPathKey(parts: readonly string[]): string {
  return parts.map((part) => foldPathComponent(part)).join('/');
}

export function isSkillImportManifest(entry: { readonly parts: readonly string[] }): boolean {
  return entry.parts.length === 1 && entry.parts[0] === 'SKILL.md';
}

export function readSkillImportDestination(
  work: WorkRoot,
  home: string,
  candidate: SkillImportCandidate,
  source: readonly SkillImportEntry[],
): SkillImportDestination {
  const jail = inspectProjectJail(work.root, home);
  const { destination } = candidate;
  if (jail === undefined) throw new SkillImportError('path');
  const root = checkedImportDirectory(destination, jail.directory.dev);
  if (destinationHasManifest(destination)) throw new SkillImportError('manifest_exists');

  const kept: SkillImportKeptEntry[] = [];
  const existing = new ImportSource(jail, kept);
  existing.read(destination, []);
  const after = checkedImportDirectory(destination, jail.directory.dev);
  if (!sameImportIdentity(root, after) || root.ctimeNs !== after.ctimeNs)
    throw new SkillImportError('changed');

  const union = new Map(existing.entries.map((entry) => [skillImportPathKey(entry.parts), entry]));
  for (const entry of source) {
    const key = skillImportPathKey(entry.parts);
    const previous = union.get(key);
    if (previous === undefined) {
      union.set(key, entry);
      continue;
    }
    if (
      isSkillImportManifest(entry) ||
      previous.parts.join('/') !== entry.parts.join('/') ||
      previous.kind !== entry.kind ||
      (previous.kind === 'file' &&
        entry.kind === 'file' &&
        (previous.executable !== entry.executable || !previous.bytes.equals(entry.bytes)))
    )
      throw new SkillImportError('destination_conflict', undefined, previous.parts);
  }
  const bytes = Array.from(union.values()).reduce(
    (total, entry) => total + (entry.kind === 'file' ? entry.bytes.length : 0),
    0,
  );
  if (union.size > MAX_ENTRIES || bytes > MAX_BYTES) throw new SkillImportError('bounds');
  return { root, kept, digest: existing.hash.digest('hex') };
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
  const existingParents = skillImportParents(candidate.projectDir).map((path) => {
    return lstatSync(path, { throwIfNoEntry: false }) === undefined
      ? undefined
      : checkedImportDirectory(path, anchor.dev);
  });
  const existing = lstatSync(candidate.destination, { bigint: true, throwIfNoEntry: false });
  if (existing !== undefined && (!existing.isDirectory() || existing.dev !== anchor.dev))
    throw new SkillImportError('conflict');
  if (existing !== undefined) checkedImportDirectory(candidate.destination, anchor.dev);
  const source = readSkillImportSource(work, home, candidate);
  const existingDestination =
    existing === undefined
      ? undefined
      : readSkillImportDestination(work, home, candidate, source.entries);
  if (
    existing !== undefined &&
    existingDestination !== undefined &&
    (!sameImportIdentity(existing, existingDestination.root) ||
      existing.ctimeNs !== existingDestination.root.ctimeNs)
  )
    throw new SkillImportError('changed');
  return {
    candidate,
    work,
    home,
    anchor,
    existingParents,
    ...source,
    ...(existingDestination === undefined ? {} : { existingDestination }),
  };
}

export function prepareSkillImportReview(
  work: WorkRoot,
  home: string,
  candidate: SkillImportCandidate,
): SkillImportReview {
  const { entries, ...facts } = prepareSkillImport(work, home, candidate);
  return {
    ...facts,
    entries: entries.map((entry) =>
      entry.kind === 'directory'
        ? entry
        : { kind: 'file', parts: entry.parts, executable: entry.executable },
    ),
  };
}
