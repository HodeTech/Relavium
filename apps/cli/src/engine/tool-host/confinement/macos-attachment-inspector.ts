import { spawn, type ChildProcess } from 'node:child_process';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, realpath, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';

import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import type { MacosAttachmentInspector, OwnedMacosAttachment } from './macos-managed-attachment.js';

const MAX_UTILITY_BYTES = 131_072;
type Utility = '/usr/bin/hdiutil' | '/usr/sbin/diskutil' | '/usr/bin/plutil' | '/usr/bin/git';
const localGitEnvironment = {
  GIT_ALLOW_PROTOCOL: 'file',
  GIT_ATTR_NOSYSTEM: '1',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_TERMINAL_PROMPT: '0',
};
const ATTACH_DEPRECATION = Buffer.from(
  "hdiutil: WARNING: 'hdiutil attach -nobrowse -owners -mountpoint ...' is deprecated. Please use 'diskutil image attach --mountOptions nobrowse --mountOptions owners --mountPoint ...' instead.\n",
);

function refused() {
  return new HostDeniedError('managed macOS project attachment observation failed');
}

async function run(
  native: NativeProcessController,
  executable: Utility,
  args: readonly string[],
  signal: AbortSignal,
  input?: Buffer,
  allowedStderr?: Buffer,
  onDispatched?: () => void,
  beforeSpawn?: () => Promise<void>,
): Promise<Buffer> {
  signal.throwIfAborted();
  const owner = await native.reserve('group');
  let child: ChildProcess;
  try {
    if (beforeSpawn !== undefined) {
      signal.throwIfAborted();
      owner.assertAdmitting();
      await beforeSpawn();
    }
    signal.throwIfAborted();
    owner.assertAdmitting();
    child = spawn(executable, args, {
      cwd: '/',
      env: {
        PATH: '/usr/bin:/bin',
        LANG: 'C',
        ...(executable === '/usr/bin/git' ? localGitEnvironment : {}),
      },
      detached: true,
      shell: false,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
  } catch {
    owner.abandon();
    signal.throwIfAborted();
    throw refused();
  }
  onDispatched?.();
  owner.bindChild(child);

  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let diagnosticBytes = 0;
    let failed = false;
    const cancel = () => {
      failed = true;
      void owner.stop();
    };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    child.on('error', cancel);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (failed) return;
      if (size + chunk.length > MAX_UTILITY_BYTES) {
        cancel();
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const end = diagnosticBytes + chunk.length;
      if (
        allowedStderr === undefined ||
        end > allowedStderr.length ||
        !allowedStderr.subarray(diagnosticBytes, end).equals(chunk)
      ) {
        cancel();
        return;
      }
      diagnosticBytes = end;
    });
    child.stdout?.on('error', cancel);
    child.stderr?.on('error', cancel);
    child.stdin?.on('error', cancel);
    child.once('close', (code) => {
      signal.removeEventListener('abort', cancel);
      void owner.whenClosed.then(() => {
        if (signal.aborted) {
          const reason: unknown = signal.reason;
          reject(reason instanceof Error ? reason : refused());
        } else if (
          failed ||
          code !== 0 ||
          (diagnosticBytes !== 0 && diagnosticBytes !== allowedStderr?.length)
        )
          reject(refused());
        else resolve(Buffer.concat(chunks, size));
      }, reject);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

/** Materialize only a pinned local commit inside the first mounted project. */
export async function materializeMacosManagedCheckout(
  native: NativeProcessController,
  attachment: OwnedMacosAttachment,
  origin: { readonly source: string; readonly revision: string },
  verifyMounted: () => Promise<void>,
  declareCheckout: () => Promise<void>,
  signal: AbortSignal,
): Promise<string> {
  const { mountPath } = attachment;
  const { source, revision } = origin;
  if (
    process.platform !== 'darwin' ||
    !isAbsolute(source) ||
    resolve(source) !== source ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(revision) ||
    source === mountPath ||
    source.startsWith(mountPath + sep) ||
    mountPath.startsWith(source + sep)
  )
    throw refused();
  const checkout = join(mountPath, 'checkout');
  const handles: FileHandle[] = [];
  const stamp = (info: BigIntStats) => `${info.dev}:${info.ino}:${info.birthtimeNs}`;
  const hold = async (path: string) => {
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    handles.push(handle);
    const stats = await handle.stat({ bigint: true });
    const check = async () => {
      if (
        (await realpath(path)) !== path ||
        stamp(await lstat(path, { bigint: true })) !== stamp(stats)
      )
        throw refused();
    };
    await check();
    return { stats, check };
  };
  try {
    signal.throwIfAborted();
    const sourceDir = await hold(source);
    const gitPath = join(source, '.git');
    const gitDir = await hold(gitPath);
    const objects = await hold(join(gitPath, 'objects'));
    const alternates = join(gitPath, 'objects', 'info', 'alternates');
    const verifyOrigin = async () => {
      await sourceDir.check();
      await gitDir.check();
      await objects.check();
      const info = await lstat(alternates, { bigint: true }).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (info !== undefined) throw refused();
    };
    if (sourceDir.stats.dev === BigInt(attachment.mountIdentity.split(':')[0] ?? '-1'))
      throw refused();
    await verifyOrigin();
    await verifyMounted();
    signal.throwIfAborted();
    await declareCheckout();
    signal.throwIfAborted();
    await mkdir(checkout, { mode: 0o700 });
    const working = await hold(checkout);
    if (working.stats.dev !== BigInt(attachment.mountIdentity.split(':')[0] ?? '-1'))
      throw refused();
    const beforeSpawn = async () => {
      await verifyOrigin();
      await verifyMounted();
      await working.check();
    };
    const git = (...args: readonly string[]) =>
      run(
        native,
        '/usr/bin/git',
        [
          '-C',
          checkout,
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'core.attributesFile=/dev/null',
          '-c',
          'gc.auto=0',
          ...args,
        ],
        signal,
        undefined,
        undefined,
        undefined,
        beforeSpawn,
      );
    const format = revision.length === 64 ? 'sha256' : 'sha1';
    await git('init', '--quiet', '--template=', `--object-format=${format}`);
    await git(
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      '--depth=1',
      '--',
      gitPath,
      revision,
    );
    await git('checkout', '--quiet', '--detach', revision, '--');
    if (!(await git('rev-parse', 'HEAD')).equals(Buffer.from(`${revision}\n`))) throw refused();
    await beforeSpawn();
    signal.throwIfAborted();
    // The mounted device number can change when the same APFS image is attached again.
    return `${working.stats.ino}:${working.stats.birthtimeNs}`;
  } catch {
    signal.throwIfAborted();
    throw new HostDeniedError('the pinned macOS checkout could not be prepared');
  } finally {
    await Promise.all(handles.map((handle) => handle.close()));
  }
}

/** Bounded, read-only OS probes. Their raw output is never published outside the host. */
export function createMacosAttachmentInspector(
  native: NativeProcessController,
): MacosAttachmentInspector {
  async function plist(
    executable: '/usr/bin/hdiutil' | '/usr/sbin/diskutil',
    args: readonly string[],
    signal: AbortSignal,
  ): Promise<unknown> {
    if (process.platform !== 'darwin') throw refused();
    const xml = await run(native, executable, args, signal);
    const json = await run(
      native,
      '/usr/bin/plutil',
      ['-convert', 'json', '-o', '-', '--', '-'],
      signal,
      xml,
    );
    try {
      return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(json));
    } catch {
      throw refused();
    }
  }
  return {
    images: (signal) => plist('/usr/bin/hdiutil', ['info', '-plist'], signal),
    volume(mount, signal) {
      if (!isAbsolute(mount)) return Promise.reject(refused());
      return plist('/usr/sbin/diskutil', ['info', '-plist', mount], signal);
    },
  };
}

/** Attach only the image and mountpoint selected by the verified project owner. */
export async function attachMacosManagedImage(
  native: NativeProcessController,
  image: string,
  mount: string,
  signal: AbortSignal,
  lifecycle: { beforeSpawn: () => Promise<void>; onDispatched: () => void },
): Promise<unknown> {
  if (process.platform !== 'darwin' || !isAbsolute(image) || !isAbsolute(mount)) throw refused();
  const xml = await run(
    native,
    '/usr/bin/hdiutil',
    ['attach', '-plist', '-nobrowse', '-noautoopen', '-owners', 'on', '-mountpoint', mount, image],
    signal,
    undefined,
    ATTACH_DEPRECATION,
    lifecycle.onDispatched,
    lifecycle.beforeSpawn,
  );
  const json = await run(
    native,
    '/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', '--', '-'],
    signal,
    xml,
  );
  try {
    return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(json));
  } catch {
    throw refused();
  }
}
