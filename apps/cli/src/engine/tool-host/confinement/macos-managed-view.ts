import { constants, type BigIntStats } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import type { FsCapability, FsPreparedWrite } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import { isProtectedPath, isSensitiveReadPath } from '../fs.js';
import { isWithinFsRoot } from '../fs-policy.js';
import { macosManagedOutputInspector, type MacosManagedAdmission } from '../fs-native-metadata.js';
import {
  macosAttachmentIdentity,
  openVerifiedMacosManagedAdmission,
  type MacosAttachmentInspector,
  type OwnedMacosAttachment,
} from './macos-managed-attachment.js';
import { ConfinementToolchainUnavailableError } from './state.js';

const entryLimit = 8192;
const depthLimit = 24;
const fileLimit = 8 * 1024 * 1024;
const byteLimit = 64 * 1024 * 1024;
const outputLimit = 64;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

type ViewEntry = { readonly info: BigIntStats; readonly contents?: Buffer };

function refused(): Error {
  return new ConfinementToolchainUnavailableError(
    'The macOS workspace view could not be verified.',
  );
}

function sameBinding(a: BigIntStats, b: BigIntStats): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.birthtimeNs === b.birthtimeNs &&
    a.uid === b.uid &&
    a.gid === b.gid &&
    a.mode === b.mode
  );
}

function sameVersion(a: BigIntStats, b: BigIntStats): boolean {
  return (
    sameBinding(a, b) &&
    a.size === b.size &&
    a.nlink === b.nlink &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

async function binding(path: string, expected: BigIntStats): Promise<void> {
  if (
    !sameBinding(await lstat(path, { bigint: true }), expected) ||
    (await realpath(path)) !== path
  )
    throw refused();
}

async function inventory(
  root: string,
  expected: BigIntStats,
  initial: boolean,
  signal?: AbortSignalLike,
  inspect?: (fd: number) => boolean,
): Promise<Map<string, ViewEntry>> {
  const entries = new Map<string, ViewEntry>();
  let total = 0;
  async function scan(folder: string, folderInfo: BigIntStats, level: number): Promise<void> {
    if (level > depthLimit) throw refused();
    if (inspect !== undefined) {
      const handle = await open(folder, readFlags | constants.O_DIRECTORY);
      try {
        if (!sameVersion(folderInfo, await handle.stat({ bigint: true })) || !inspect(handle.fd))
          throw refused();
      } finally {
        await handle.close();
      }
    }
    const directory = await opendir(folder);
    await binding(folder, folderInfo).catch(async (cause: unknown) => {
      await directory.close();
      throw cause;
    });
    for await (const child of directory) {
      throwIfAborted(signal, 'The macOS workspace check was cancelled.');
      if (entries.size >= entryLimit) throw refused();
      if (initial && level === 0 && child.name === '.git') continue;
      const path = join(folder, child.name);
      const name = relative(root, path);
      if (isSensitiveReadPath(path) || entries.has(name)) throw refused();
      const info = await lstat(path, { bigint: true });
      if (
        info.dev !== expected.dev ||
        info.uid !== expected.uid ||
        info.gid !== expected.gid ||
        (info.mode & 0o7022n) !== 0n ||
        (await realpath(path)) !== path
      )
        throw refused();
      if (info.isDirectory()) {
        entries.set(name, { info });
        await scan(path, info, level + 1);
        continue;
      }
      if (!info.isFile() || info.nlink !== 1n || info.size > fileLimit) throw refused();
      const size = Number(info.size);
      total += size;
      if (total > byteLimit) throw refused();
      const handle = await open(path, readFlags);
      try {
        if (
          !sameVersion(info, await handle.stat({ bigint: true })) ||
          inspect?.(handle.fd) === false
        )
          throw refused();
        const contents = Buffer.alloc(size + 1);
        let offset = 0;
        while (offset < contents.length) {
          throwIfAborted(signal, 'The macOS workspace check was cancelled.');
          const { bytesRead } = await handle.read(
            contents,
            offset,
            contents.length - offset,
            offset,
          );
          if (bytesRead === 0) break;
          offset += bytesRead;
        }
        if (
          offset !== size ||
          !sameVersion(info, await handle.stat({ bigint: true })) ||
          !sameVersion(info, await lstat(path, { bigint: true }))
        )
          throw refused();
        entries.set(name, { info, contents: contents.subarray(0, size) });
      } finally {
        await handle.close();
      }
    }
    if (!sameVersion(folderInfo, await lstat(folder, { bigint: true }))) throw refused();
  }
  await scan(root, expected, 0);
  return entries;
}

function asText(bytes: Buffer): string {
  const text = bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text, 'utf8').equals(bytes)) throw refused();
  return text;
}

export interface MacosManagedView {
  readonly path: string;
  readonly scratch: string;
  readonly verify: () => Promise<void>;
  readonly publish: (writable: boolean, signal?: AbortSignalLike) => Promise<boolean>;
  readonly clearScratch: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/** Exposes an invocation view only while the verified enrollment and native admission are held. */
export async function prepareMacosManagedView(options: {
  readonly attachment: OwnedMacosAttachment;
  readonly inspector: MacosAttachmentInspector;
  readonly checkout: string;
  readonly protected: readonly string[];
  readonly excludedOutputs: readonly string[];
  readonly excludedOutputComponents: readonly string[];
  readonly publishWith: Pick<FsCapability, 'prepareWrite'>;
  readonly signal?: AbortSignal;
}): Promise<MacosManagedView> {
  const { attachment, checkout, inspector, signal } = options;
  signal?.throwIfAborted();
  if (checkout !== join(attachment.mountPath, 'checkout')) throw refused();
  const mount = await lstat(attachment.mountPath, { bigint: true });
  if (macosAttachmentIdentity(mount) !== attachment.mountIdentity) throw refused();
  const source = await lstat(checkout, { bigint: true });
  if (
    !source.isDirectory() ||
    source.dev !== mount.dev ||
    source.uid !== BigInt(process.geteuid?.() ?? -1)
  )
    throw refused();
  await binding(attachment.mountPath, mount);
  const anchor = await mkdtemp(join(attachment.mountPath, '.relavium-view-'));
  const owner = await lstat(anchor, { bigint: true });
  const path = join(anchor, 'tree');
  const scratch = join(anchor, 'scratch');
  let admission: MacosManagedAdmission | undefined;
  const close = async () => {
    await admission?.release();
    admission = undefined;
    await binding(attachment.mountPath, mount);
    await binding(anchor, owner);
    await rm(anchor, { recursive: true, force: false });
  };
  try {
    if (owner.dev !== source.dev || owner.uid !== source.uid || !owner.isDirectory())
      throw refused();
    await mkdir(path, { mode: 0o700 });
    await mkdir(scratch, { mode: 0o700 });
    let scratchBinding = await lstat(scratch, { bigint: true });
    const before = await inventory(checkout, source, true, signal);
    for (const [name, entry] of before) {
      signal?.throwIfAborted();
      const target = join(path, name);
      const mode = Number(entry.info.mode & 0o777n);
      if (entry.contents === undefined) await mkdir(target, { mode });
      else await writeFile(target, entry.contents, { flag: 'wx', mode });
      await chmod(target, mode);
    }
    const view = await lstat(path, { bigint: true });
    const inspect = await macosManagedOutputInspector();
    const held = await openVerifiedMacosManagedAdmission(
      attachment,
      {
        checkout: relative(attachment.mountPath, checkout),
        view: relative(attachment.mountPath, path),
        protected: options.protected,
      },
      inspector,
      signal,
    );
    if (held === undefined) throw refused();
    admission = held;
    if (!(await held.prepareInputs())) throw refused();

    return {
      path,
      scratch,
      async verify() {
        if (!(await held.recheckInputs('source-and-view'))) throw refused();
        await binding(anchor, owner);
      },
      async clearScratch() {
        await binding(anchor, owner);
        await binding(scratch, scratchBinding);
        await rm(scratch, { recursive: true, force: false });
        await mkdir(scratch, { mode: 0o700 });
        scratchBinding = await lstat(scratch, { bigint: true });
      },
      async publish(writable, cancellation) {
        if (!(await held.recheckInputs('source'))) throw refused();
        const after = await inventory(
          path,
          await lstat(path, { bigint: true }),
          false,
          cancellation,
          inspect,
        );
        await binding(path, view);
        const plan: { path: string; before: string | null; contents: string }[] = [];
        for (const [name, prior] of before) {
          const result = after.get(name);
          if (
            result === undefined ||
            prior.info.mode !== result.info.mode ||
            (prior.contents === undefined) !== (result.contents === undefined)
          )
            throw refused();
        }
        for (const [name, result] of after) {
          const prior = before.get(name);
          if (
            prior !== undefined &&
            (result.contents === undefined || prior.contents?.equals(result.contents))
          )
            continue;
          if (
            !writable ||
            plan.length >= outputLimit ||
            result.contents === undefined ||
            isProtectedPath(join(checkout, name)) ||
            !isWithinFsRoot(path, join(path, name))
          )
            throw refused();
          if (options.excludedOutputs.some((item) => name === item || name.startsWith(`${item}/`)))
            throw refused();
          if (
            name
              .split('/')
              .some((component) =>
                options.excludedOutputComponents.includes(component.toLowerCase()),
              )
          )
            throw refused();
          const parent = dirname(name);
          const parentEntry = before.get(parent);
          if (parent !== '.' && (parentEntry === undefined || parentEntry.contents !== undefined))
            throw refused();
          plan.push({
            path: name,
            before: prior?.contents === undefined ? null : asText(prior.contents),
            contents: asText(result.contents),
          });
        }
        if (plan.length === 0) return false;
        const prepare = options.publishWith.prepareWrite;
        if (prepare === undefined) throw refused();
        const writes: FsPreparedWrite[] = [];
        let releaseFailed: boolean;
        try {
          for (const candidate of plan) {
            const write = await prepare(
              { kind: 'write', path: candidate.path, content: candidate.contents },
              cancellation,
            );
            writes.push(write);
            if (write.before !== candidate.before) throw refused();
          }
          if (!(await held.recheckInputs('source'))) throw refused();
          for (const write of writes) await write.execute(cancellation);
        } finally {
          const released = await Promise.allSettled(writes.map(async (write) => write.release()));
          releaseFailed = released.some((result) => result.status === 'rejected');
        }
        if (releaseFailed) throw refused();
        return true;
      },
      close,
    };
  } catch (cause) {
    await close();
    throw cause;
  }
}
