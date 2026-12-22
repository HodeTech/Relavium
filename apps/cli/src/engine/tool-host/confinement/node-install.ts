import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  realpathSync,
  rmdirSync,
  statfsSync,
  unlinkSync,
  writeFileSync,
  type BigIntStats,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { isWithinFsRoot } from '../fs-policy.js';
import {
  checkedPermissionStateSync,
  preparePermissionState,
  loadNativeMetadataProtocol,
} from '../fs-native-metadata.js';
import { RuntimeReferenced, withRuntimeBarrier } from './macos-current-project.js';
import {
  downloadNodeArchive,
  extractNodeMembers,
  nodeInstallRoot,
  nodeRelease,
  privateNodePath,
  releaseOffer,
  type NodeTransfer,
} from './node-artifact.js';
import { withdrawnNodeDigests } from './node-distribution.js';
import {
  checkNodeLocation,
  fileStamp,
  hasCode,
  NodeSetupError,
  runtimeStamp,
} from './node-local.js';
import type { NodeDownload } from './node-setup.js';

const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const files = ['node', 'LICENSE', 'receipt.json'];
const proofs = new Map<string, string>();

function inspect(path: string, mode: number, directory = false): BigIntStats {
  const fd = openSync(path, readFlags | (directory ? constants.O_DIRECTORY : 0));
  try {
    const s = fstatSync(fd, { bigint: true });
    if (
      (directory ? !s.isDirectory() : !s.isFile() || s.nlink !== 1n) ||
      s.uid !== BigInt(process.geteuid?.() ?? -1) ||
      (s.mode & 0o7022n) !== 0n ||
      (mode !== 0 && (s.mode & 0o777n) !== BigInt(mode)) ||
      realpathSync.native(path) !== path ||
      fileStamp(lstatSync(path, { bigint: true })) !== fileStamp(s)
    )
      throw new NodeSetupError('storage');
    checkedPermissionStateSync()?.(fd, path, false);
    return s;
  } finally {
    closeSync(fd);
  }
}

function identity(s: BigIntStats): string {
  return [s.dev, s.ino, s.birthtimeNs].join(':');
}

function versionDirectory(home: string) {
  return dirname(dirname(privateNodePath(home)));
}

function prepareDirectory(home: string, create: boolean) {
  const device = lstatSync('/', { bigint: true }).dev;
  let path = home;
  for (const part of [
    '',
    'Library',
    'Application Support',
    'Relavium',
    'Test Runtimes',
    nodeRelease().version,
  ]) {
    path = join(path, part);
    if (create && !lstatSync(path, { throwIfNoEntry: false })) {
      try {
        mkdirSync(path, { mode: 0o700 });
      } catch (e) {
        if (!hasCode(e, 'EEXIST')) throw e;
      }
    }
    const privateMode = part === 'Test Runtimes' || part === nodeRelease().version;
    if (inspect(path, privateMode ? 0o700 : 0, true).dev !== device)
      throw new NodeSetupError('storage');
  }
  return path;
}

export function destinationAvailable(home: string, project: string): boolean {
  const path = privateNodePath(home);
  checkNodeLocation(project, path);
  try {
    prepareDirectory(home, false);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return true;
    throw error;
  }
  return !lstatSync(dirname(path), { throwIfNoEntry: false });
}

export function isPrivateRuntime(home: string, path: string) {
  return isWithinFsRoot(
    nodeInstallRoot(home).normalize('NFD').toLowerCase(),
    path.normalize('NFD').toLowerCase(),
  );
}

function installation(home: string, path: string) {
  if (
    path !== privateNodePath(home) &&
    (basename(path) !== 'node' ||
      dirname(dirname(path)) !== versionDirectory(home) ||
      !/^[.]stage-[a-f0-9-]{36}$/u.test(basename(dirname(path))))
  )
    throw new NodeSetupError('integrity');
  prepareDirectory(home, false);
  return identity(inspect(dirname(path), 0o700, true));
}

function receipt(home: string, path: string) {
  const directory = installation(home, path);
  const node = inspect(path, 0o500);
  const license = inspect(join(dirname(path), 'LICENSE'), 0o400);
  const record = JSON.stringify({
    version: nodeRelease().version,
    archive: nodeRelease().archive,
    path: privateNodePath(home),
    directory,
    node: fileStamp(node),
    license: fileStamp(license),
  });
  return { record, directory };
}

async function digest(path: string, bytes: number, stamp: string) {
  const file = await open(path, readFlags);
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile() || info.size !== BigInt(bytes) || fileStamp(info) !== stamp)
      throw new NodeSetupError('integrity');
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(256 * 1024);
    let remaining = bytes;
    while (remaining > 0) {
      const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, remaining));
      if (!bytesRead) throw new NodeSetupError('integrity');
      hash.update(buffer.subarray(0, bytesRead));
      remaining -= bytesRead;
    }
    if (runtimeStamp(path) !== stamp) throw new NodeSetupError('integrity');
    return hash.digest('hex');
  } finally {
    await file.close();
  }
}

function receiptProof(home: string, path: string) {
  const { record } = receipt(home, path);
  const proof = inspect(join(dirname(path), 'receipt.json'), 0o400);
  return { record, key: record + ':' + fileStamp(proof) };
}

export async function checkRuntimeReceipt(home: string, executable: string): Promise<void> {
  if (!isPrivateRuntime(home, executable)) {
    if (withdrawnNodeDigests.size === 0) return;
    const size = lstatSync(executable).size;
    if (size > 256 * 1024 * 1024) throw new NodeSetupError('integrity');
    if (withdrawnNodeDigests.has(await digest(executable, size, runtimeStamp(executable))))
      throw new NodeSetupError('withdrawn');
    return;
  }
  await checkOwnership(home, executable);
  if (withdrawnNodeDigests.has(nodeRelease().members[1].sha256))
    throw new NodeSetupError('withdrawn');
}

// A withdrawn artifact can prove ownership for removal, never for execution.
async function checkOwnership(home: string, executable: string) {
  const { record, key } = receiptProof(home, executable);
  if (proofs.get(executable) === key) return;
  const entries = [
    ...nodeRelease().members,
    {
      name: 'receipt.json',
      bytes: Buffer.byteLength(record),
      sha256: createHash('sha256').update(record).digest('hex'),
    },
  ];
  for (const entry of entries) {
    const path = join(dirname(executable), entry.name);
    if ((await digest(path, entry.bytes, runtimeStamp(path))) !== entry.sha256)
      throw new NodeSetupError('integrity');
  }
  if (receiptProof(home, executable).key !== key) throw new NodeSetupError('integrity');
  if (proofs.size >= 4) proofs.clear();
  proofs.set(executable, key);
}

function assertOwnership(home: string, path: string) {
  if (proofs.get(path) !== receiptProof(home, path).key) throw new NodeSetupError('integrity');
}

export function assertRuntimeProof(home: string, path: string) {
  if (!isPrivateRuntime(home, path)) return;
  if (withdrawnNodeDigests.has(nodeRelease().members[1].sha256))
    throw new NodeSetupError('withdrawn');
  assertOwnership(home, path);
}

// A lease remains visible across project reset and grant withdrawal. A lost owner
// leaves uncertain use, never permission to delete. Staging is not a published copy.
export function claimRuntimeUse(home: string, path: string): () => void {
  if (path !== privateNodePath(home)) return () => {};
  return withRuntimeBarrier(home, () => {
    assertRuntimeProof(home, path);
    const marker = join(dirname(path), '.use-' + randomUUID());
    writeFileSync(marker, '', { flag: 'wx', mode: 0o600 });
    const stamp = runtimeStamp(marker);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (runtimeStamp(marker) === stamp) unlinkSync(marker);
    };
  });
}

function discard(
  directory: string,
  expected: string | undefined,
  owned: ReadonlyMap<string, string>,
) {
  try {
    for (const file of files) {
      if (identity(inspect(directory, 0o700, true)) !== expected)
        throw new NodeSetupError('cleanup');
      const path = join(directory, file);
      if (lstatSync(path, { throwIfNoEntry: false })) {
        if (owned.get(file) !== identity(inspect(path, 0))) throw new NodeSetupError('cleanup');
        unlinkSync(path);
      }
    }
    if (identity(inspect(directory, 0o700, true)) !== expected) throw new NodeSetupError('cleanup');
    rmdirSync(directory);
  } catch {
    throw new NodeSetupError('cleanup');
  }
}

function verifyContents(directory: string) {
  const dir = opendirSync(directory);
  try {
    for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
      if (!files.includes(entry.name)) throw new NodeSetupError('busy');
    }
  } finally {
    dir.closeSync();
  }
}

export async function directoryTransition() {
  const addon = await loadNativeMetadataProtocol();
  const transition = addon.moveMacosTestRuntime;
  if (!transition || addon.macosTestRuntimeArchitecture?.() !== nodeRelease().architecture)
    throw new NodeSetupError('unavailable');
  return transition;
}

export async function removeRuntime(
  home: string,
  path: string,
  stamp: string,
  signal: AbortSignal,
  assertAdmitting?: () => void,
): Promise<void> {
  if (privateNodePath(home) !== path || process.execPath === path) throw new NodeSetupError('busy');
  try {
    await checkOwnership(home, path);
    const move = await directoryTransition();
    withRuntimeBarrier(home, (ensureUnused) => {
      ensureUnused(path);
      assertOwnership(home, path);
      const expected = installation(home, path);
      const owned = new Map(
        files.map((name) => [name, identity(inspect(join(dirname(path), name), 0))]),
      );
      assertOwnership(home, path);
      verifyContents(dirname(path));
      if (runtimeStamp(path) !== stamp) throw new NodeSetupError('busy');
      signal.throwIfAborted();
      const trash = join(versionDirectory(home), '.removing-' + randomUUID());
      assertAdmitting?.();
      if (!move(versionDirectory(home), basename(trash), expected, false))
        throw new NodeSetupError('cleanup');
      proofs.delete(path);
      discard(trash, expected, owned);
    });
  } catch (error) {
    if (error instanceof NodeSetupError && error.reason === 'cleanup') throw error;
    throw new NodeSetupError('busy');
  }
}

async function stageFiles(
  home: string,
  stage: string,
  data: Buffer,
  signal: AbortSignal,
  owned: Map<string, string>,
) {
  const create = async (name: string, mode: number) => {
    const handle = await open(join(stage, name), 'wx', mode);
    try {
      owned.set(name, identity(await handle.stat({ bigint: true })));
      return handle;
    } catch (error) {
      await handle.close();
      throw error;
    }
  };
  const license = await create('LICENSE', 0o400);
  try {
    const node = await create('node', 0o500);
    try {
      await extractNodeMembers(data, signal, async (name, chunk) => {
        const file = name === 'node' ? node : license;
        await file.writeFile(chunk);
      });
      await node.sync();
      await license.sync();
    } finally {
      await node.close();
    }
  } finally {
    await license.close();
  }
  const { record } = receipt(home, join(stage, 'node'));
  const proof = await create('receipt.json', 0o400);
  try {
    await proof.writeFile(record);
    await proof.sync();
  } finally {
    await proof.close();
  }
}

export async function installRuntime(
  home: string,
  project: string,
  offer: NodeDownload,
  signal: AbortSignal,
  {
    progress,
    eligible,
    verify,
    lifetime = {},
    onPublished,
  }: {
    readonly progress: (text: string) => void;
    readonly eligible: () => boolean;
    readonly verify: (path: string) => Promise<void>;
    readonly lifetime?: NodeTransfer;
    readonly onPublished?: (() => void) | undefined;
  },
) {
  let published = false;
  const check = () => {
    signal.throwIfAborted();
    lifetime.assertAdmitting?.();
    const current = releaseOffer(home, [offer.version]);
    if (
      !eligible() ||
      current?.path !== offer.path ||
      current.architecture !== offer.architecture ||
      current.url !== offer.url ||
      current.bytes !== offer.bytes ||
      current.diskBytes !== offer.diskBytes
    )
      throw new NodeSetupError('unavailable');
    if (!destinationAvailable(home, project)) throw new NodeSetupError('retained');
  };
  try {
    await preparePermissionState();
    checkNodeLocation(project, offer.path);
    check();
    const parent = prepareDirectory(home, true);
    const space = statfsSync(parent);
    if (space.bavail * space.bsize < offer.diskBytes) throw new NodeSetupError('space');
    check();
    // Recreating a missing file at a still-saved path could reactivate it for
    // an unrelated project without selection. Verify both now and at publication.
    withRuntimeBarrier(home, (ensureUnused) => ensureUnused(offer.path));
    const archive = await downloadNodeArchive(signal, progress, undefined, {
      work: lifetime.work,
      assertAdmitting: check,
    });
    progress('Verifying download');
    check();
    prepareDirectory(home, false);
    const stage = join(parent, '.stage-' + randomUUID());
    mkdirSync(stage, { mode: 0o700 });
    const owned = new Map<string, string>();
    let expected: string | undefined;
    try {
      expected = identity(inspect(stage, 0o700, true));
      await stageFiles(home, stage, archive, signal, owned);
      progress('Checking the private copy');
      const path = join(stage, 'node');
      await checkRuntimeReceipt(home, path);
      await verify(path);
      const move = await directoryTransition();
      withRuntimeBarrier(home, (ensureUnused) => {
        ensureUnused(offer.path);
        assertRuntimeProof(home, path);
        check();
        verifyContents(stage);
        if (!expected) throw new NodeSetupError('integrity');
        const confirmed = move(parent, basename(stage), expected, true);
        published = true;
        if (!confirmed) throw new NodeSetupError('retained');
      });
      onPublished?.();
      await checkRuntimeReceipt(home, offer.path);
      if (installation(home, offer.path) !== expected) throw new NodeSetupError('retained');
    } finally {
      proofs.delete(join(stage, 'node'));
      if (!published) discard(stage, expected, owned);
    }
  } catch (error) {
    if (published) throw new NodeSetupError('retained');
    if (error instanceof RuntimeReferenced) throw new NodeSetupError('referenced');
    if (error instanceof NodeSetupError) throw error;
    throw new NodeSetupError(hasCode(error, 'ENOSPC') ? 'space' : 'storage');
  }
}
