// The aggregate and publish jobs must prove the same archive without extracting or executing it.
import { Buffer } from 'node:buffer';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readSync,
} from 'node:fs';
import { join } from 'node:path';
import { ARCHIVE_LIMITS, inspectPackageArchive } from './archive.mjs';
import { PackageBindingError, validatePackageReceipt } from './binding.mjs';

/** @param {string} path @param {number} maximum */
export function boundedFile(path, maximum) {
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1) throw new PackageBindingError('INPUT_FILE');
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || file.dev !== stat.dev || file.ino !== stat.ino || stat.nlink !== 1)
      throw new PackageBindingError('INPUT_CHANGED');
    if (stat.size > maximum) throw new PackageBindingError('INPUT_SIZE');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== stat.size) throw new PackageBindingError('INPUT_CHANGED');
    return bytes.subarray(0, offset);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Stop on the first unexpected entry rather than listing an unbounded directory.
 * @param {string} path
 * @param {number} [maximum]
 */
export function directory(path, maximum = 4) {
  if (!lstatSync(path).isDirectory()) throw new PackageBindingError('INPUT_DIRECTORY');
  const handle = opendirSync(path, { bufferSize: maximum });
  const names = [];
  try {
    for (let item = handle.readSync(); item; item = handle.readSync()) {
      if (names.length === maximum) throw new PackageBindingError('INPUT_COUNT');
      names.push(item.name);
    }
    return names;
  } finally {
    handle.closeSync();
  }
}

/**
 * @param {string} artifactDirectory
 * @param {import('./binding.mjs').Expected} expected
 */
export function verifyPackageArtifact(artifactDirectory, expected) {
  const artifactNames = directory(artifactDirectory, 2);
  const receiptName = 'package-test-receipt.json';
  if (artifactNames.length !== 2 || !artifactNames.includes(receiptName))
    throw new PackageBindingError('ARTIFACT_FILES');
  const receipt = validatePackageReceipt(
    JSON.parse(boundedFile(join(artifactDirectory, receiptName), 512 * 1024).toString('utf8')),
    expected,
  );
  if (!artifactNames.includes(receipt.tarball)) throw new PackageBindingError('ARTIFACT_FILES');
  const tarball = boundedFile(
    join(artifactDirectory, receipt.tarball),
    ARCHIVE_LIMITS.compressedBytes,
  );
  const archive = inspectPackageArchive(tarball, {
    expectedFiles: new Map(
      receipt.files.map((file) => [file.path, { sha256: file.sha256, bytes: file.bytes }]),
    ),
    expectedPackage: receipt.package,
  });
  if (archive.sha256 !== receipt.tarballSha256 || archive.bytes !== receipt.archiveBytes)
    throw new PackageBindingError('ARTIFACT_BINDING');
  return receipt;
}
