import { spawn, type ChildProcess } from 'node:child_process';
import { isAbsolute } from 'node:path';

import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { HostDeniedError } from '../errors.js';
import type { MacosAttachmentInspector } from './macos-managed-attachment.js';

const MAX_UTILITY_BYTES = 131_072;
type Utility = '/usr/bin/hdiutil' | '/usr/sbin/diskutil' | '/usr/bin/plutil';

function refused() {
  return new HostDeniedError('managed macOS project attachment observation failed');
}

async function run(
  native: NativeProcessController,
  executable: Utility,
  args: readonly string[],
  signal: AbortSignal,
  input?: Buffer,
): Promise<Buffer> {
  signal.throwIfAborted();
  const owner = await native.reserve('group');
  let child: ChildProcess;
  try {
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
  owner.bindChild(child);

  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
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
    child.stderr?.on('data', cancel);
    child.stdout?.on('error', cancel);
    child.stderr?.on('error', cancel);
    child.stdin?.on('error', cancel);
    child.once('close', (code) => {
      signal.removeEventListener('abort', cancel);
      void owner.whenClosed.then(() => {
        if (signal.aborted) {
          const reason: unknown = signal.reason;
          reject(reason instanceof Error ? reason : refused());
        } else if (failed || code !== 0) reject(refused());
        else resolve(Buffer.concat(chunks, size));
      }, reject);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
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
