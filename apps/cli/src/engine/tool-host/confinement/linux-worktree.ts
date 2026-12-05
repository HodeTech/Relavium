import { constants, lstatSync, readlinkSync, type BigIntStats } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  open,
  opendir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  type FileHandle,
  writeFile,
} from 'node:fs/promises';
import { join, posix } from 'node:path';

import type { AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import type { LinuxOverlayInspection } from '../fs-native-metadata.js';
import { isSensitiveReadPath } from '../fs.js';
import {
  LINUX_VIEW_LIMITS,
  linuxViewDigest,
  visibleLinuxEntry,
  type LinuxOutputReceipt,
  type LinuxVisibleEntry,
} from './linux-observation.js';

const {
  entries: MAX_ENTRIES,
  depth: MAX_DEPTH,
  fileBytes: MAX_FILE_BYTES,
  treeBytes: MAX_TREE_BYTES,
} = LINUX_VIEW_LIMITS;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
export const MAX_LINUX_OUTPUT_FILES = 64;
// Linux O_PATH obtains an identity without opening the underlying device or file for I/O.
export const LINUX_OPEN_PATH = 0o10000000 | constants.O_NOFOLLOW;

interface FileVersion {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mode: bigint;
  readonly uid: bigint;
  readonly gid: bigint;
  readonly birthtimeNs: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly nlink: bigint;
}

type WorktreeEntry = {
  readonly version: FileVersion;
  readonly visible: LinuxVisibleEntry;
} & (
  | { readonly type: 'file' }
  | { readonly type: 'directory' }
  | {
      readonly type: 'link';
      readonly spelling: string;
      readonly resolved: string;
    }
);

export interface LinuxLowerTree {
  readonly source: string;
  readonly directory: string;
  readonly entries: ReadonlyMap<string, WorktreeEntry>;
  readonly excluded: (absolutePath: string) => boolean;
  readonly dependencyRoots: readonly string[];
  readonly sourceMount: string;
}

export type LinuxOverlayChange =
  | { readonly path: string; readonly action: 'create'; readonly bytes: Buffer }
  | {
      readonly path: string;
      readonly action: 'replace';
      readonly bytes: Buffer;
      readonly expected: FileVersion;
    };

type ObservedLinuxChange = LinuxOverlayChange & { readonly upper: FileVersion };

export function linuxOutputReceipts(changes: readonly ObservedLinuxChange[]): LinuxOutputReceipt[] {
  return changes.map(({ path, upper }) => ({
    path,
    dev: upper.dev.toString(),
    ino: upper.ino.toString(),
    size: upper.size.toString(),
    mtime: upper.mtimeNs.toString(),
    ctime: upper.ctimeNs.toString(),
  }));
}

export function sameLinuxFileVersion(a: FileVersion, b: FileVersion): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mode === b.mode &&
    a.uid === b.uid &&
    a.gid === b.gid &&
    a.birthtimeNs === b.birthtimeNs &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs &&
    a.nlink === b.nlink
  );
}

function descriptorPath(handle: FileHandle): string {
  return `/proc/self/fd/${handle.fd}`;
}

export class LinuxWorkspaceUnsupportedError extends Error {
  constructor(message = 'The Linux confinement workspace could not be verified.') {
    super(message);
  }
}

function unverified(): LinuxWorkspaceUnsupportedError {
  return new LinuxWorkspaceUnsupportedError();
}

async function mountId(handle: FileHandle): Promise<string> {
  const info = await readFile(`/proc/self/fdinfo/${handle.fd}`, 'utf8');
  const id = /^mnt_id:\s*([0-9]+)$/mu.exec(info)?.[1];
  if (id === undefined) throw unverified();
  return id;
}

async function readExact(
  path: FileHandle,
  before: BigIntStats,
  inspect?: (fd: number) => boolean,
  fileLimit = MAX_FILE_BYTES,
): Promise<Buffer> {
  if (before.size > fileLimit || (inspect !== undefined && before.nlink !== 1n)) throw unverified();
  const size = Number(before.size);
  const contents = Buffer.alloc(size + 1);
  // The held O_PATH descriptor has already established this is a regular file.
  const handle = await open(descriptorPath(path), constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (inspect !== undefined && !inspect(handle.fd)) throw unverified();
    let offset = 0;
    while (offset < contents.length) {
      const { bytesRead } = await handle.read(contents, offset, contents.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (offset !== size || !sameLinuxFileVersion(before, after)) throw unverified();
    return contents.subarray(0, size);
  } finally {
    await handle.close();
  }
}

interface WalkOptions {
  readonly signal?: AbortSignalLike | undefined;
  readonly excludes?: (path: string) => boolean;
  readonly authorize?: (info: BigIntStats) => boolean;
  readonly fileBatch?: number;
  readonly fileLimit?: (path: string) => number;
  readonly acceptsShared?: (path: string) => boolean;
  readonly link?: (path: string, info: BigIntStats, spelling: string) => void;
  readonly directory: (path: string, info: BigIntStats, handle: FileHandle) => void | Promise<void>;
  readonly file: (path: string, handle: FileHandle, info: BigIntStats) => void | Promise<void>;
}

/** Walk from held directories. Capture an allowed alias as bytes without traversing it. */
async function walk(root: string, options: WalkOptions): Promise<string> {
  if (process.platform !== 'linux' || (process.arch !== 'x64' && process.arch !== 'arm64'))
    throw unverified();
  let entries = 0;
  let bytes = 0;
  const start = await open(root, LINUX_OPEN_PATH);
  try {
    const device = (await start.stat({ bigint: true })).dev;
    const mount = await mountId(start);
    const visit = async (handle: FileHandle, path: string, depth: number): Promise<void> => {
      throwIfAborted(options.signal, 'Confinement workspace verification cancelled.');
      if (depth > MAX_DEPTH) throw unverified();
      const before = await handle.stat({ bigint: true });
      if (!before.isDirectory() || before.dev !== device || options.authorize?.(before) === false)
        throw unverified();
      const anchored = descriptorPath(handle);
      await options.directory(path, before, handle);
      const loadChild = async (
        name: string,
        childPath: string,
        kind: 'directory' | 'file' | 'link',
      ): Promise<void> => {
        throwIfAborted(options.signal, 'Confinement workspace verification cancelled.');
        const child = await open(join(anchored, name), LINUX_OPEN_PATH);
        try {
          if ((await mountId(child)) !== mount) throw unverified();
          if (kind === 'directory') {
            await visit(child, childPath, depth + 1);
            return;
          }
          const info = await child.stat({ bigint: true });
          if (kind === 'link') {
            if (
              !info.isSymbolicLink() ||
              info.dev !== device ||
              info.nlink !== 1n ||
              info.size === 0n ||
              info.size > 4096 ||
              options.link === undefined
            )
              throw unverified();
            const spelling = await readlink(join(anchored, name));
            if (
              Buffer.byteLength(spelling) !== Number(info.size) ||
              spelling.includes('\uFFFD') ||
              !sameLinuxFileVersion(info, await lstat(join(anchored, name), { bigint: true }))
            )
              throw unverified();
            options.link(childPath, info, spelling);
            return;
          }
          if (
            !info.isFile() ||
            info.dev !== device ||
            (info.nlink !== 1n && options.acceptsShared?.(childPath) !== true) ||
            info.size > (options.fileLimit?.(childPath) ?? MAX_FILE_BYTES) ||
            options.authorize?.(info) === false
          )
            throw unverified();
          bytes += Number(info.size);
          if (bytes > MAX_TREE_BYTES) throw unverified();
          await options.file(childPath, child, info);
        } finally {
          await child.close();
        }
      };
      const batch: { name: string; path: string }[] = [];
      const flush = async (): Promise<void> => {
        if (batch.length === 0) return;
        const results = await Promise.allSettled(
          batch.splice(0).map(({ name, path }) => loadChild(name, path, 'file')),
        );
        for (const result of results) {
          if (result.status === 'rejected') throw result.reason;
        }
      };
      const batchLimit = options.fileBatch ?? 1;
      for await (const entry of await opendir(anchored, { bufferSize: 128 })) {
        throwIfAborted(options.signal, 'Confinement workspace verification cancelled.');
        if (++entries > MAX_ENTRIES || entry.name.includes('\uFFFD')) throw unverified();
        const childPath = path === '' ? entry.name : `${path}/${entry.name}`;
        if (options.excludes?.(childPath) === true) continue;
        if (entry.isDirectory() || (entry.isSymbolicLink() && options.link !== undefined)) {
          await flush();
          await loadChild(entry.name, childPath, entry.isDirectory() ? 'directory' : 'link');
        } else if (entry.isFile()) {
          batch.push({ name: entry.name, path: childPath });
          if (batch.length === batchLimit) await flush();
        } else throw unverified();
      }
      await flush();
      if (!sameLinuxFileVersion(before, await handle.stat({ bigint: true }))) throw unverified();
    };
    await visit(start, '', 0);
    return mount;
  } finally {
    await start.close();
  }
}

function dependencyPath(path: string): boolean {
  return path.split('/').includes('node_modules');
}

function dependencyTarget(
  path: string,
  spelling: string,
  links: ReadonlyMap<string, { readonly spelling: string }>,
  entries: ReadonlyMap<string, WorktreeEntry>,
  protects: (path: string) => boolean,
): string {
  const base = path.split('/').slice(0, -1);
  let parts = spelling.split('/');
  let hops = 1;
  let components = 0;
  if (posix.isAbsolute(spelling)) throw unverified();
  while (parts.length !== 0) {
    const part = parts.shift();
    if (++components > 512) throw unverified();
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (base.pop() === undefined) throw unverified();
      continue;
    }
    if (part === undefined) throw unverified();
    const candidate = [...base, part].join('/');
    if (protects(candidate)) throw unverified();
    const alias = links.get(candidate);
    if (alias !== undefined) {
      if (++hops > 40 || posix.isAbsolute(alias.spelling)) throw unverified();
      parts = [...alias.spelling.split('/'), ...parts];
      continue;
    }
    const entry = entries.get(candidate);
    if (entry === undefined || (parts.length !== 0 && entry.type !== 'directory'))
      throw unverified();
    base.push(part);
  }
  const target = base.join('/');
  if (target === '' || protects(target)) throw unverified();
  return target;
}

interface LowerTreeOptions {
  readonly protects?: (path: string) => boolean;
  readonly fileLimit?: (path: string) => number;
}

/** Capture private standard files, so a child never writes back through an alias to the source. */
export async function prepareLinuxLowerTree(
  source: string,
  directory: string,
  signal?: AbortSignalLike,
  excludes?: (absolutePath: string) => boolean,
  authorize?: (info: BigIntStats) => boolean,
  options?: LowerTreeOptions,
): Promise<LinuxLowerTree> {
  const excluded = (absolutePath: string): boolean =>
    isSensitiveReadPath(absolutePath) || excludes?.(absolutePath) === true;
  if (excluded(source)) throw unverified();
  const protects = options?.protects;
  const entries = new Map<string, WorktreeEntry>();
  const aliases = new Map<string, { version: BigIntStats; spelling: string }>();
  const shared = new Map<string, BigIntStats>();
  const dependencies: string[] = [];
  const write = async (path: string, version: BigIntStats, contents: Buffer): Promise<void> => {
    const target = join(directory, path);
    await writeFile(target, contents, {
      flag: 'wx',
      mode: (version.mode & 0o111n) === 0n ? 0o600 : 0o700,
    });
    const visible = visibleLinuxEntry('f', await lstat(target, { bigint: true }), contents);
    entries.set(path, { type: 'file', version, visible });
  };
  await mkdir(directory, { mode: 0o700 });
  try {
    const sourceMount = await walk(source, {
      signal,
      excludes: (path) => excluded(join(source, path)),
      ...(authorize === undefined ? {} : { authorize }),
      ...(options?.fileLimit === undefined ? {} : { fileLimit: options.fileLimit }),
      ...(protects === undefined
        ? {}
        : {
            acceptsShared: (path: string) => !protects(path),
            link: (path: string, version: BigIntStats, spelling: string) => {
              if (
                !dependencyPath(path) ||
                posix.basename(path) === 'node_modules' ||
                protects(path)
              )
                throw unverified();
              aliases.set(path, { version, spelling });
            },
          }),
      fileBatch: 8,
      directory: async (path, version) => {
        const target = join(directory, path);
        if (path !== '') await mkdir(target, { mode: 0o700 });
        const visible = visibleLinuxEntry('d', await lstat(target, { bigint: true }));
        entries.set(path, { type: 'directory', version, visible });
        if (
          protects !== undefined &&
          posix.basename(path) === 'node_modules' &&
          !dependencies.some((root) => path.startsWith(`${root}/`))
        ) {
          if (dependencies.length >= 64) throw unverified();
          dependencies.push(path);
        }
      },
      file: async (path, handle, version) => {
        if (version.nlink !== 1n) shared.set(path, version);
        else
          await write(
            path,
            version,
            await readExact(handle, version, undefined, options?.fileLimit?.(path)),
          );
      },
    });
    if (shared.size !== 0 && protects !== undefined) {
      const inode = (version: FileVersion): string => `${version.dev}:${version.ino}`;
      const counts = new Map<string, number>();
      const dependencyInodes = new Set<string>();
      const needed = new Set<string>(shared.keys());
      for (const [path, version] of shared) {
        const id = inode(version);
        counts.set(id, (counts.get(id) ?? 0) + 1);
        if (dependencyPath(path)) dependencyInodes.add(id);
        for (let parent = posix.dirname(path); parent !== '.'; parent = posix.dirname(parent))
          needed.add(parent);
      }
      // A separately admitted workspace file can vouch for identical dependency bytes.
      const witnesses = new Map<string, string>();
      for (const [path, entry] of entries) {
        if (entry.type === 'file' && !protects(path) && !dependencyPath(path))
          witnesses.set(entry.visible[4], path);
      }
      for (const [path, version] of shared) {
        const id = inode(version);
        if (
          !dependencyInodes.has(id) ||
          (!dependencyPath(path) && BigInt(counts.get(id) ?? 0) !== version.nlink)
        )
          throw unverified();
      }
      const sharedMount = await walk(source, {
        signal,
        excludes: (path) => !needed.has(path),
        acceptsShared: (path) => shared.has(path),
        directory: (path, version) => {
          const prior = entries.get(path);
          if (prior?.type !== 'directory' || !sameLinuxFileVersion(prior.version, version))
            throw unverified();
        },
        file: async (path, handle, version) => {
          const prior = shared.get(path);
          if (prior === undefined || !sameLinuxFileVersion(prior, version)) throw unverified();
          const bytes = await readExact(handle, version);
          if (BigInt(counts.get(inode(version)) ?? 0) === version.nlink) {
            await write(path, version, bytes);
          } else {
            const witness = witnesses.get(createHash('sha256').update(bytes).digest('hex'));
            if (witness === undefined) throw unverified();
            const independent = await readFile(join(directory, witness));
            if (!bytes.equals(independent)) throw unverified();
            await write(path, version, independent);
          }
        },
      });
      if (sharedMount !== sourceMount || [...shared.keys()].some((path) => !entries.has(path)))
        throw unverified();
    }
    for (const [path, { version, spelling }] of aliases) {
      throwIfAborted(signal, 'Confinement workspace verification cancelled.');
      if (protects === undefined) throw unverified();
      const resolved = dependencyTarget(path, spelling, aliases, entries, protects);
      const target = join(directory, path);
      await symlink(spelling, target);
      const stat = await lstat(target, { bigint: true });
      entries.set(path, {
        type: 'link',
        version,
        spelling,
        resolved,
        visible: visibleLinuxEntry('l', stat, Buffer.from(JSON.stringify([spelling, resolved]))),
      });
    }
    for (const path of aliases.keys()) {
      throwIfAborted(signal, 'Confinement workspace verification cancelled.');
      const entry = entries.get(path);
      if (
        entry?.type !== 'link' ||
        (await realpath(join(directory, path)).catch(() => undefined)) !==
          join(directory, entry.resolved)
      )
        throw unverified();
    }
    throwIfAborted(signal, 'Confinement workspace verification cancelled.');
    return { source, directory, entries, excluded, dependencyRoots: dependencies, sourceMount };
  } catch (cause) {
    await rm(directory, { recursive: true, force: true });
    throw cause;
  }
}

/** A source receipt cannot be reused across a change to the host mount topology. */
async function hasNestedMounts(source: string): Promise<boolean> {
  const maxBytes = 1024 * 1024;
  const handle = await open('/proc/self/mountinfo', constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) throw unverified();
    return buffer
      .subarray(0, offset)
      .toString('utf8')
      .trimEnd()
      .split('\n')
      .some((line) => {
        const name = line.split(' ')[4];
        if (name === undefined) throw unverified();
        return name
          .replaceAll('\\040', ' ')
          .replaceAll('\\011', '\t')
          .replaceAll('\\012', '\n')
          .replaceAll('\\134', '\\')
          .startsWith(`${source}/`);
      });
  } finally {
    await handle.close();
  }
}

/** Revalidate the source before using a previously prepared private input tree. */
export async function matchesLinuxLowerTree(
  tree: LinuxLowerTree,
  signal?: AbortSignalLike,
): Promise<boolean> {
  let remaining = tree.entries.size;
  let matches = true;
  const compare = (path: string, type: WorktreeEntry['type'], info: BigIntStats): void => {
    const prior = tree.entries.get(path);
    remaining -= 1;
    if (prior === undefined || prior.type !== type || !sameLinuxFileVersion(prior.version, info))
      matches = false;
  };
  let checked = 0;
  const visit = async (handle: FileHandle, path: string): Promise<void> => {
    throwIfAborted(signal, 'Confinement workspace verification cancelled.');
    const before = await handle.stat({ bigint: true });
    if (!before.isDirectory()) throw unverified();
    compare(path, 'directory', before);
    if (!matches) return;
    const anchored = descriptorPath(handle);
    for await (const { name } of await opendir(anchored, { bufferSize: 128 })) {
      if (!matches) break;
      if (++checked % 128 === 0) {
        await new Promise<void>((resume) => setImmediate(resume));
        throwIfAborted(signal, 'Confinement workspace verification cancelled.');
      }
      const childPath = path === '' ? name : `${path}/${name}`;
      const prior = tree.entries.get(childPath);
      if (prior === undefined) {
        if (tree.excluded(join(tree.source, childPath))) continue;
        matches = false;
        break;
      }
      const child = join(anchored, name);
      if (prior.type !== 'directory') {
        const info = lstatSync(child, { bigint: true });
        if (
          prior.type === 'file'
            ? !info.isFile()
            : !info.isSymbolicLink() || readlinkSync(child) !== prior.spelling
        ) {
          matches = false;
          break;
        }
        compare(childPath, prior.type, info);
      } else {
        const descriptor = await open(child, LINUX_OPEN_PATH);
        try {
          await visit(descriptor, childPath);
        } finally {
          await descriptor.close();
        }
      }
    }
    if (!sameLinuxFileVersion(before, await handle.stat({ bigint: true }))) matches = false;
  };
  const root = await open(tree.source, LINUX_OPEN_PATH);
  try {
    const dependencies = tree.dependencyRoots.length !== 0;
    if (
      dependencies &&
      ((await mountId(root)) !== tree.sourceMount ||
        (await realpath(tree.source)) !== tree.source ||
        (await hasNestedMounts(tree.source)))
    )
      return false;
    await visit(root, '');
    if (dependencies) {
      const current = await open(tree.source, LINUX_OPEN_PATH);
      try {
        if (
          (await mountId(current)) !== tree.sourceMount ||
          (await realpath(tree.source)) !== tree.source ||
          !sameLinuxFileVersion(
            await root.stat({ bigint: true }),
            await current.stat({ bigint: true }),
          ) ||
          (await hasNestedMounts(tree.source))
        )
          return false;
      } finally {
        await current.close();
      }
    }
  } finally {
    await root.close();
  }
  return matches && remaining === 0;
}

export function expectedLinuxView(
  lower: LinuxLowerTree,
  changes: readonly LinuxOverlayChange[],
): string {
  const entries = new Map([...lower.entries].map(([path, { visible }]) => [path, visible]));
  const root = entries.get('');
  if (root === undefined) throw unverified();
  for (const change of changes) {
    const previous = entries.get(change.path);
    const metadata = {
      mode: BigInt(previous?.[1] ?? 0o666 & ~process.umask()),
      uid: BigInt(previous?.[2] ?? root[2]),
      gid: BigInt(previous?.[3] ?? root[3]),
    };
    entries.set(change.path, visibleLinuxEntry('f', metadata, change.bytes));
  }
  return linuxViewDigest(entries);
}

/** Read a complete overlay change plan before a workspace publisher admits any effect. */
export async function inspectLinuxUpperTree(
  lower: LinuxLowerTree,
  upper: string,
  expectedRoot: Pick<BigIntStats, 'dev' | 'ino' | 'mode' | 'uid' | 'gid' | 'mtimeNs' | 'ctimeNs'>,
  protects: (path: string) => boolean,
  inspect: LinuxOverlayInspection,
  signal?: AbortSignalLike,
): Promise<readonly ObservedLinuxChange[]> {
  const changes: ObservedLinuxChange[] = [];
  const upperDirectories = new Set<string>();
  let outputBytes = 0;
  let rootTimesChanged = false;
  const protectedOutput = (path: string): boolean =>
    protects(path) ||
    lower.excluded(join(lower.source, path)) ||
    lower.dependencyRoots.some((root) => path === root || path.startsWith(`${root}/`));
  await walk(upper, {
    signal,
    directory: async (path, before, handle) => {
      if (
        path === '' &&
        (expectedRoot.dev !== before.dev ||
          expectedRoot.ino !== before.ino ||
          expectedRoot.mode !== before.mode ||
          expectedRoot.uid !== before.uid ||
          expectedRoot.gid !== before.gid)
      )
        throw unverified();
      if (path !== '') {
        const original = lower.entries.get(path);
        const seen = visibleLinuxEntry('d', before);
        if (
          protectedOutput(path) ||
          original?.type !== 'directory' ||
          original.visible.some((value, index) => value !== seen[index])
        )
          throw unverified();
        upperDirectories.add(path);
      }
      const readable = await open(
        descriptorPath(handle),
        constants.O_RDONLY | constants.O_DIRECTORY,
      );
      try {
        if (path === '') {
          if (!inspect.bookkeeping(readable.fd, 'root')) throw unverified();
          rootTimesChanged =
            expectedRoot.mtimeNs !== before.mtimeNs ||
            (expectedRoot.ctimeNs !== before.ctimeNs && inspect.entry(readable.fd));
        } else if (!inspect.bookkeeping(readable.fd, 'directory')) throw unverified();
        if (!sameLinuxFileVersion(before, await readable.stat({ bigint: true })))
          throw unverified();
      } finally {
        await readable.close();
      }
    },
    file: async (path, handle, version) => {
      if (changes.length >= MAX_LINUX_OUTPUT_FILES) throw unverified();
      const before = lower.entries.get(path);
      if (
        version.uid !== expectedRoot.uid ||
        version.gid !== expectedRoot.gid ||
        protectedOutput(path) ||
        (before !== undefined && (before.type !== 'file' || before.version.nlink !== 1n))
      )
        throw unverified();
      const expectedMode =
        before === undefined
          ? BigInt(0o666 & ~process.umask())
          : (before.version.mode & 0o111n) === 0n
            ? 0o600n
            : 0o700n;
      if ((version.mode & 0o7777n) !== expectedMode) throw unverified();
      outputBytes += Number(version.size);
      if (outputBytes > MAX_OUTPUT_BYTES) throw unverified();
      const bytes = await readExact(handle, version, (fd) =>
        before === undefined ? inspect.entry(fd) : inspect.bookkeeping(fd, 'replacement'),
      );
      if (before !== undefined && visibleLinuxEntry('f', version, bytes)[4] === before.visible[4])
        throw unverified();
      changes.push(
        before === undefined
          ? { path, action: 'create', bytes, upper: version }
          : { path, action: 'replace', bytes, upper: version, expected: before.version },
      );
    },
  }).catch(() => {
    throwIfAborted(signal, 'Confinement workspace verification cancelled.');
    throw unverified();
  });
  if (changes.length === 0 && rootTimesChanged) throw unverified();
  for (const path of upperDirectories) {
    if (!changes.some((change) => change.path.startsWith(path + '/'))) throw unverified();
  }
  return changes;
}
