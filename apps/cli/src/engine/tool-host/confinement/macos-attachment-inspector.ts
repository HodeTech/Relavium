import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import type { MacosAttachmentInspector } from './macos-managed-attachment.js';
import { createMacDeveloperToolVerifier } from './macos-developer-tools.js';

const MAX_UTILITY_BYTES = 131_072;
type Utility =
  | '/usr/bin/hdiutil'
  | '/usr/sbin/diskutil'
  | '/usr/bin/plutil'
  | '/usr/bin/xcode-select'
  | '/usr/bin/codesign'
  | '/bin/ls';
const ATTACH_DEPRECATION = Buffer.from(
  "hdiutil: WARNING: 'hdiutil attach -nobrowse -owners -mountpoint ...' is deprecated. Please use 'diskutil image attach --mountOptions nobrowse --mountOptions owners --mountPoint ...' instead.\n",
);
const CREATE_DEPRECATION = Buffer.from(
  "hdiutil: WARNING: 'hdiutil create -size -volname ...' is deprecated. Please use 'diskutil image create from/blank -size --volumeName ...' instead.\n",
);
const IMAGE_INFO_DEPRECATION = Buffer.from(
  "hdiutil: WARNING: 'hdiutil imageinfo ...' is deprecated. Please use 'diskutil image info ...' instead.\n",
);
const sparseImageInfo = z.object({
  Format: z.literal('SPRS'),
  Properties: z.object({ Encrypted: z.literal(false), 'Kernel Compatible': z.literal(true) }),
  'Size Information': z.object({ 'Total Bytes': z.number().int().positive() }),
  partitions: z.object({
    'partition-scheme': z.literal('GUID'),
    partitions: z
      .array(
        z.object({
          'partition-hint': z.string(),
          'partition-synthesized': z.boolean().optional(),
        }),
      )
      .max(32),
  }),
});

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
      env: { PATH: '/usr/bin:/bin', LANG: 'C' },
      detached: true,
      shell: false,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
  } catch {
    owner.abandon();
    signal.throwIfAborted();
    throw refused();
  }
  if (child.pid !== undefined) onDispatched?.();
  else if (onDispatched !== undefined) child.once('spawn', onDispatched);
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

/** Reuse the signed Apple Git snapshot from the managed developer-tool verifier. */
export async function withMacosProvisioningGit<T>(
  native: NativeProcessController,
  storage: string,
  workspace: string,
  signal: AbortSignal,
  use: (git: string, identity: string) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const scratch = await mkdtemp(join(storage, 'checkout-git-'));
  try {
    const verifyTool = createMacDeveloperToolVerifier();
    const tool = await verifyTool(
      { canonicalExecutable: '/usr/bin/git', executable: '/usr/bin/git', env: {} },
      workspace,
      scratch,
      {
        async select() {
          return (await run(native, '/usr/bin/xcode-select', ['--print-path'], signal))
            .toString()
            .trim();
        },
        async verifyGitSignature(path) {
          await run(
            native,
            '/usr/bin/codesign',
            [
              '--verify',
              '--strict',
              '--test-requirement',
              '=anchor apple and identifier "com.apple.git"',
              path,
            ],
            signal,
          );
          return true;
        },
        async hasNoPrivatePathAcl(paths) {
          const listing = await run(native, '/bin/ls', ['-lde', '--', ...paths], signal);
          const entries = listing.toString().trimEnd().split('\n');
          return (
            entries.length === paths.length &&
            entries.every((line) => /^[d-][rwxstST-]{9}[ @]/u.test(line))
          );
        },
      },
      signal,
    );
    if (tool === undefined) throw refused();
    tool.recheck();
    return await use(tool.executable, tool.fileIdentity);
  } finally {
    await rm(scratch, { recursive: true, force: true });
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

/** Create only the new sparse APFS image described by the persisted enrollment approval. */
export async function createMacosManagedImage(
  native: NativeProcessController,
  image: string,
  sizeMiB: number,
  signal: AbortSignal,
  beforeSpawn: () => Promise<void>,
  onDispatched: () => void,
): Promise<void> {
  if (
    process.platform !== 'darwin' ||
    !isAbsolute(image) ||
    !Number.isInteger(sizeMiB) ||
    sizeMiB < 128 ||
    sizeMiB > 2048
  )
    throw refused();
  const plist = await run(
    native,
    '/usr/bin/hdiutil',
    [
      'create',
      '-plist',
      '-size',
      `${sizeMiB}m`,
      '-fs',
      'APFS',
      '-type',
      'SPARSE',
      '-volname',
      'Relavium',
      image,
    ],
    signal,
    undefined,
    CREATE_DEPRECATION,
    onDispatched,
    beforeSpawn,
  );
  const json = await run(
    native,
    '/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', '--', '-'],
    signal,
    plist,
  );
  const created: unknown = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(json));
  if (!Array.isArray(created) || created.length !== 1 || created[0] !== image) throw refused();
}

/** Read the format, exact virtual size and APFS partition of an owned allocation. */
export async function verifyMacosManagedImage(
  native: NativeProcessController,
  image: string,
  sizeMiB: number,
  signal: AbortSignal,
): Promise<void> {
  const plist = await run(
    native,
    '/usr/bin/hdiutil',
    ['imageinfo', '-plist', image],
    signal,
    undefined,
    IMAGE_INFO_DEPRECATION,
  );
  const json = await run(
    native,
    '/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', '--', '-'],
    signal,
    plist,
  );
  const checked = sparseImageInfo.safeParse(
    JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(json)),
  );
  if (!checked.success || checked.data['Size Information']['Total Bytes'] !== sizeMiB * 1024 * 1024)
    throw refused();
  const disks = checked.data.partitions.partitions.filter(
    (part) => part['partition-synthesized'] !== true,
  );
  if (disks.length !== 1 || disks[0]?.['partition-hint'] !== 'Apple_APFS') throw refused();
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
