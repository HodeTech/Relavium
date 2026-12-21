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

import { NodeSetupError } from './node-local.js';
import type { NodeDownload } from './node-setup.js';

// ADR-0263. These offsets refer ONLY to the authenticated, byte-for-byte release
// below. Never interpret archive pathnames, modes, links or scripts.
export const nodeRelease = {
  version: '22.24.0',
  architecture: 'arm64',
  url: 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-arm64.tar.gz',
  bytes: 50_034_294,
  archive: '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
  expanded: 188_881_920,
  members: [
    {
      name: 'LICENSE',
      start: 1024,
      bytes: 145_485,
      sha256: 'c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4',
    },
    {
      name: 'node',
      start: 75_749_376,
      bytes: 113_129_696,
      sha256: '4f84c06153e97c218e58201e9730761b0b7490aabc7eb176b3c358eca045ea92',
    },
  ],
} as const;

// Retain withdrawn executable digests across record updates, even for manual selection.
export const withdrawnNodeDigests: ReadonlySet<string> = new Set<string>();

export function nodeInstallRoot(home: string) {
  return join(home, 'Library', 'Application Support', 'Relavium', 'Test Runtimes');
}

export function privateNodePath(home: string) {
  return join(nodeInstallRoot(home), nodeRelease.version, nodeRelease.architecture, 'node');
}

export function releaseOffer(
  home: string,
  versions: readonly string[],
  now = Date.now(),
): NodeDownload | undefined {
  const { version, architecture, bytes, url, members } = nodeRelease;
  // Versions come only from the qualified current-project host profile (ADR-0264).
  if (
    !versions.includes(version) ||
    withdrawnNodeDigests.has(members[1].sha256) ||
    !(now >= Date.UTC(2026, 11, 21) && now < Date.UTC(2027, 0, 20))
  )
    return undefined;
  return Object.freeze({
    url,
    version,
    architecture,
    bytes,
    diskBytes: 114_000_000,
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
  const { url, bytes, archive } = nodeRelease;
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
  const { members, expanded } = nodeRelease;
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
