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
import { basename, join, relative } from 'node:path';

import type { FsPreparedWrite } from '@relavium/core';
import { foldPathComponent, type AbortSignalLike } from '@relavium/shared';

import { namesInstructionPath } from '../../../instructions/write-floor.js';
import { throwIfAborted } from '../errors.js';
import { isProtectedPath, isSensitiveReadPath, type NodeFsCapability } from '../fs.js';
import { isWithinFsRoot } from '../fs-policy.js';
import type { MacosManagedAdmission, MacosManagedAdmissionRequest } from '../fs-native-metadata.js';
import { nativeWriteFailureFacts } from '../fs-native-write.js';
import {
  macosAttachmentIdentity,
  openVerifiedMacosManagedAdmission,
  type MacosCommandViewCustody,
  type MacosAttachmentInspector,
  type OwnedMacosAttachment,
} from './macos-managed-attachment.js';
import { namesProjectCredentialPath } from './operator-protected-paths.js';
import { ConfinementToolchainUnavailableError, ManagedWriterCleanupUnconfirmed } from './state.js';

const entryLimit = 8192;
const depthLimit = 24;
const fileLimit = 8 * 1024 * 1024;
const byteLimit = 64 * 1024 * 1024;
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
  signal?: AbortSignalLike,
): Promise<Map<string, ViewEntry>> {
  const entries = new Map<string, ViewEntry>();
  let total = 0;
  async function scan(folder: string, folderInfo: BigIntStats, level: number): Promise<void> {
    if (level > depthLimit) throw refused();
    const directory = await opendir(folder);
    await binding(folder, folderInfo).catch(async (cause: unknown) => {
      await directory.close();
      throw cause;
    });
    for await (const child of directory) {
      throwIfAborted(signal, 'The macOS workspace check was cancelled.');
      if (entries.size >= entryLimit) throw refused();
      if (level === 0 && child.name === '.git') continue;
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
        if (!sameVersion(info, await handle.stat({ bigint: true }))) throw refused();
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

export interface MacosManagedView {
  readonly path: string;
  readonly scratch: string;
  readonly verify: (deadline?: number) => Promise<void>;
  readonly prepareLaunch: MacosManagedAdmission['prepareLaunch'];
  readonly recheckLaunch: MacosManagedAdmission['recheckLaunch'];
  readonly verifyWorkload: MacosManagedAdmission['verifyWorkload'];
  readonly recordWorkload: MacosCommandViewCustody['recordWorkload'];
  readonly releaseLaunch: MacosManagedAdmission['releaseLaunch'];
  readonly publish: (
    writable: boolean,
    deadline: number,
    signal?: AbortSignalLike,
    recordWrite?: (
      confirmed: number,
      pending: boolean,
      publication?: 'complete' | 'refused',
    ) => Promise<void>,
  ) => Promise<boolean>;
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
  readonly instructionSuffixes: readonly string[];
  readonly publishWith: Pick<NodeFsCapability, 'prepareManagedWrite'>;
  readonly signal?: AbortSignal;
  readonly deadline: number;
  readonly liveProject?: {
    readonly input: NonNullable<MacosManagedAdmissionRequest['liveProject']>;
    readonly verifyInventory: (signal?: AbortSignalLike) => Promise<void>;
    readonly checkGrant: () => void;
    readonly enterWrite: (execute: () => Promise<void>) => Promise<void>;
  };
}): Promise<MacosManagedView> {
  const { attachment, checkout, inspector, signal } = options;
  signal?.throwIfAborted();
  const mountedCheckout = join(attachment.mountPath, 'checkout');
  if (options.liveProject === undefined && checkout !== mountedCheckout) throw refused();
  const mount = await lstat(attachment.mountPath, { bigint: true });
  if (macosAttachmentIdentity(mount) !== attachment.mountIdentity) throw refused();
  const source = await lstat(checkout, { bigint: true });
  if (
    !source.isDirectory() ||
    (options.liveProject === undefined ? source.dev !== mount.dev : source.dev === mount.dev) ||
    source.uid !== BigInt(process.geteuid?.() ?? -1)
  )
    throw refused();
  await binding(attachment.mountPath, mount);
  const anchor = await mkdtemp(join(attachment.mountPath, '.relavium-view-'));
  const owner = await lstat(anchor, { bigint: true });
  const path = join(anchor, 'tree');
  const scratch = join(anchor, 'scratch');
  let admission: MacosManagedAdmission | undefined;
  let commandCustody: MacosCommandViewCustody | undefined;
  let claimConfirmed = false;
  let contentsCleared = false;
  let viewCleared = false;
  const restrictedDirectories: { readonly path: string; readonly info: BigIntStats }[] = [];
  const close = async () => {
    if (admission !== undefined) {
      if (!viewCleared) {
        if (claimConfirmed && commandCustody !== undefined) {
          if (!contentsCleared) {
            await admission.clearView('recovery-contents');
            contentsCleared = true;
          }
          await commandCustody.markEmptied();
          await admission.clearView('empty-anchor');
        } else await admission.clearView('entire');
        viewCleared = true;
      }
      await admission.release();
      admission = undefined;
      await commandCustody?.release();
      return;
    }
    if (viewCleared) {
      await commandCustody?.release();
      return;
    }
    await binding(attachment.mountPath, mount);
    await binding(anchor, owner);
    for (const directory of restrictedDirectories) {
      const current = await open(directory.path, readFlags | constants.O_DIRECTORY);
      try {
        const info = await current.stat({ bigint: true });
        if (macosAttachmentIdentity(info) !== macosAttachmentIdentity(directory.info))
          throw refused();
        await current.chmod(0o700);
      } finally {
        await current.close();
      }
    }
    restrictedDirectories.length = 0;
    await rm(anchor, { recursive: true, force: false });
    viewCleared = true;
    await commandCustody?.release();
  };
  try {
    if (owner.dev !== mount.dev || owner.uid !== source.uid || !owner.isDirectory())
      throw refused();
    await mkdir(path, { mode: 0o700 });
    await mkdir(scratch, { mode: 0o700 });
    const [treeInfo, scratchInfo] = await Promise.all([
      lstat(path, { bigint: true }),
      lstat(scratch, { bigint: true }),
    ]);
    commandCustody = attachment.claimCommandView?.({
      name: basename(anchor),
      identity: `${owner.ino}:${owner.birthtimeNs}`,
      treeIdentity: `${treeInfo.ino}:${treeInfo.birthtimeNs}`,
      scratchIdentity: `${scratchInfo.ino}:${scratchInfo.birthtimeNs}`,
    });
    await commandCustody?.confirm();
    claimConfirmed = commandCustody !== undefined;
    if (options.liveProject === undefined) {
      const before = await inventory(checkout, source, signal);
      const directories: { readonly path: string; readonly mode: number }[] = [];
      for (const [name, entry] of before) {
        signal?.throwIfAborted();
        const target = join(path, name);
        const mode = Number(entry.info.mode & 0o777n);
        if (entry.contents === undefined) {
          await mkdir(target, { mode: 0o700 });
          directories.push({ path: target, mode });
        } else {
          await writeFile(target, entry.contents, { flag: 'wx', mode });
          await chmod(target, mode);
        }
      }
      for (const directory of directories.reverse()) {
        signal?.throwIfAborted();
        if ((directory.mode & 0o700) !== 0o700)
          restrictedDirectories.unshift({
            path: directory.path,
            info: await lstat(directory.path, { bigint: true }),
          });
        await chmod(directory.path, directory.mode);
      }
    }
    const held = await openVerifiedMacosManagedAdmission(
      attachment,
      {
        checkout: relative(attachment.mountPath, mountedCheckout),
        ...(options.liveProject === undefined ? {} : { liveProject: options.liveProject.input }),
        view: relative(attachment.mountPath, path),
        protected: options.protected,
      },
      inspector,
      signal,
    );
    if (held === undefined) throw new Error('The native command view could not be admitted.');
    admission = held;
    if (!(await held.prepareInputs(options.deadline)))
      throw new Error('The native command view could not verify its inputs.');

    return {
      path,
      scratch,
      prepareLaunch: (cwd, executable, node, deadline) =>
        held.prepareLaunch(cwd, executable, node, deadline),
      recheckLaunch: (deadline) => held.recheckLaunch(deadline),
      verifyWorkload: (pid, deadline) => held.verifyWorkload(pid, deadline),
      recordWorkload(stamp) {
        if (commandCustody === undefined) throw refused();
        return commandCustody.recordWorkload(stamp);
      },
      releaseLaunch: () => held.releaseLaunch(),
      async verify(deadline) {
        await options.liveProject?.verifyInventory(signal);
        if (!(await held.recheckInputs('source-and-view', deadline))) throw refused();
        await binding(anchor, owner);
      },
      async clearScratch() {
        await held.clearView('scratch');
      },
      async publish(writable, deadline, cancellation, recordWrite) {
        throwIfAborted(cancellation, 'The macOS publication was cancelled.');
        // Read-only results are still reported as results of the captured view.
        await options.liveProject?.verifyInventory(cancellation);
        options.liveProject?.checkGrant();
        const plan = await held.readOutputs(deadline, cancellation);
        const fold = (path: string) =>
          path
            .split('/')
            .map((component) => foldPathComponent(component))
            .join('/');
        const excluded =
          options.liveProject === undefined
            ? options.excludedOutputs
            : options.excludedOutputs.map(fold);
        for (const { path: name } of plan) {
          throwIfAborted(cancellation, 'The macOS publication was cancelled.');
          if (
            !writable ||
            (options.liveProject !== undefined && namesProjectCredentialPath(name)) ||
            isProtectedPath(join(checkout, name)) ||
            isSensitiveReadPath(join(checkout, name)) ||
            namesInstructionPath(join(checkout, name), checkout, options.instructionSuffixes) ||
            !isWithinFsRoot(path, join(path, name))
          )
            throw refused();
          const compared = options.liveProject === undefined ? name : fold(name);
          if (excluded.some((item) => compared === item || compared.startsWith(`${item}/`)))
            throw refused();
          if (
            name
              .split('/')
              .some((component) =>
                options.excludedOutputComponents.includes(component.toLowerCase()),
              )
          )
            throw refused();
        }
        if (plan.length === 0) return false;
        const writes: FsPreparedWrite[] = [];
        let confirmed = 0;
        let pending = false;
        let cleanupUnconfirmed = false;
        let failed: { readonly cause: unknown } | undefined;
        try {
          for (const candidate of plan) {
            const write = await options.publishWith.prepareManagedWrite(candidate, cancellation);
            writes.push(write);
          }
          await options.liveProject?.verifyInventory(cancellation);
          const latest = await held.readOutputs(deadline, cancellation);
          if (
            latest.length !== plan.length ||
            latest.some((output, index) => {
              const expected = plan[index];
              return (
                expected === undefined ||
                output.path !== expected.path ||
                output.output !== expected.output ||
                output.parent !== expected.parent ||
                output.target !== expected.target ||
                output.mode !== expected.mode ||
                output.contents !== expected.contents
              );
            })
          )
            throw refused();
          for (const write of writes) {
            throwIfAborted(cancellation, 'The macOS publication was cancelled.');
            await recordWrite?.(confirmed, true);
            const execute = async () => {
              pending = true;
              await write.execute(cancellation);
            };
            if (options.liveProject === undefined) await execute();
            else await options.liveProject.enterWrite(execute);
            confirmed += 1;
            pending = false;
            await recordWrite?.(confirmed, false);
          }
          await recordWrite?.(confirmed, false, 'complete');
        } catch (cause) {
          cleanupUnconfirmed = nativeWriteFailureFacts(cause)?.cleanup === 'uncertain';
          failed = { cause };
          try {
            await recordWrite?.(confirmed, pending, 'refused');
          } catch (journalError) {
            failed = { cause: journalError };
          }
        }
        const released = await Promise.allSettled(writes.map(async (write) => write.release()));
        if (cleanupUnconfirmed || released.some((result) => result.status === 'rejected'))
          throw new ManagedWriterCleanupUnconfirmed('Managed file cleanup is unconfirmed.');
        if (failed !== undefined) {
          if (failed.cause instanceof Error) throw failed.cause;
          throw new Error('Managed file publication was not confirmed.', { cause: failed.cause });
        }
        return true;
      },
      close,
    };
  } catch (cause) {
    await close();
    throw cause;
  }
}
