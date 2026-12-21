import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';

import {
  connectValidated,
  nodeEgressDeps,
  withEgressTimeout,
  type EgressDeps,
  type EgressWorkOptions,
} from '@relavium/db';

import { hostNodeRelease, nodeDistribution } from './node-distribution.js';
import { NodeSetupError } from './node-local.js';
import type { NodeDownload } from './node-setup.js';

export function nodeRelease() {
  const current = hostNodeRelease();
  if (!current) throw new NodeSetupError('unavailable');
  return current;
}

// Retain withdrawn executable digests across record updates, even for manual selection.
export const withdrawnNodeDigests: ReadonlySet<string> = new Set<string>();

export function nodeInstallRoot(home: string) {
  return join(home, 'Library', 'Application Support', 'Relavium', 'Test Runtimes');
}

export function privateNodePath(home: string) {
  const { version, architecture } = nodeRelease();
  return join(nodeInstallRoot(home), version, architecture, 'node');
}

// A project can retain a selection made by the other CLI architecture.
// This identifies only a reserved destination. It grants no rights over its files.
export function otherPrivateNodeTarget(home: string, path: string) {
  const current = hostNodeRelease();
  if (!current) return false;
  const other = nodeDistribution('darwin', current.architecture === 'arm64' ? 'x64' : 'arm64');
  return (
    other !== undefined &&
    path === join(nodeInstallRoot(home), other.version, other.architecture, 'node')
  );
}

export function releaseOffer(home: string, versions: readonly string[]): NodeDownload | undefined {
  const release = hostNodeRelease();
  if (!release) return undefined;
  const { version, architecture, bytes, url, members, diskBytes } = release;
  if (!versions.includes(version) || withdrawnNodeDigests.has(members[1].sha256)) return undefined;
  return Object.freeze({
    url,
    version,
    architecture,
    bytes,
    diskBytes,
    path: privateNodePath(home),
  });
}

export interface NodeTransfer {
  readonly work?: EgressWorkOptions | undefined;
  readonly assertAdmitting?: (() => void) | undefined;
}

export async function downloadNodeArchive(
  signal: AbortSignal,
  progress: (text: string) => void,
  deps: EgressDeps = nodeEgressDeps,
  lifetime: NodeTransfer = {},
): Promise<Buffer> {
  const { url, bytes, archive } = nodeRelease();
  signal.throwIfAborted();
  let refusal: NodeSetupError | undefined;
  try {
    lifetime.assertAdmitting?.();
    const verified = await withEgressTimeout(
      signal,
      90_000,
      async (cancel, work) => {
        const response = await connectValidated(
          url,
          { method: 'GET' },
          {
            resolveHost: deps.resolveHost,
            openConnection(request, stop, owner) {
              try {
                lifetime.assertAdmitting?.();
              } catch (error) {
                if (error instanceof NodeSetupError) refusal = error;
                throw error;
              }
              return deps.openConnection(request, stop, owner);
            },
          },
          cancel,
          work,
        );
        try {
          const size = response.headers?.['content-length'];
          if (
            response.status !== 200 ||
            response.location !== undefined ||
            (size !== undefined && size !== String(bytes))
          )
            throw new NodeSetupError('network');
          const data = Buffer.alloc(bytes);
          const digest = createHash('sha256');
          let offset = 0;
          let next = 0;
          for await (const chunk of response.body) {
            cancel.throwIfAborted();
            if (offset + chunk.byteLength > bytes) return undefined;
            data.set(chunk, offset);
            digest.update(chunk);
            offset += chunk.byteLength;
            if (offset >= next) {
              progress('Downloading Node · ' + Math.floor((offset * 100) / bytes) + '%');
              next = offset + 1_000_000;
            }
          }
          cancel.throwIfAborted();
          if (offset !== bytes || digest.digest('hex') !== archive) return undefined;
          return data;
        } finally {
          response.dispose();
        }
      },
      lifetime.work,
    );
    if (!verified) throw new NodeSetupError('integrity');
    return verified;
  } catch (error) {
    signal.throwIfAborted();
    if (refusal) throw refusal;
    throw error instanceof NodeSetupError ? error : new NodeSetupError('network');
  }
}

export async function extractNodeMembers(
  data: Buffer,
  signal: AbortSignal,
  write: (name: 'LICENSE' | 'node', chunk: Buffer) => Promise<void>,
) {
  const { members, expanded } = nodeRelease();
  const hashes = members.map(() => createHash('sha256'));
  const stream = createGunzip({ chunkSize: 256 * 1024 });
  let offset = 0;
  try {
    stream.end(data);
    for await (const chunk of stream) {
      signal.throwIfAborted();
      if (!Buffer.isBuffer(chunk) || offset + chunk.length > expanded)
        throw new NodeSetupError('integrity');
      for (const [index, member] of members.entries()) {
        const start = Math.max(0, member.start - offset);
        const end = Math.min(chunk.length, member.start + member.bytes - offset);
        if (end <= start) continue;
        const portion = chunk.subarray(start, end);
        hashes[index]?.update(portion);
        await write(member.name, portion);
      }
      offset += chunk.length;
    }
    if (
      offset !== expanded ||
      members.some((member, index) => hashes[index]?.digest('hex') !== member.sha256)
    )
      throw new NodeSetupError('integrity');
  } finally {
    stream.destroy();
  }
}
