import { opendirSync } from 'node:fs';
import {
  assertStateDirectory,
  instructionStateChild,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { CliError } from '../process/errors.js';

export const PRIVATE_ARTIFACT_MAX_RECORDS = 128;
export const PRIVATE_ARTIFACT_MAX_BYTES = 64 * 1024 * 1024;
export const TEMPORARY_STAGE = '.private-source.stage';
export const TEMPORARY_NAMESPACE = 'temporary-runs';
export const TEMPORARY_YAML = 'workflow.relavium.yaml';
export const TEMPORARY_RECEIPT = 'receipt.json';
export const TEMPORARY_ASSOCIATION = 'association.json';
export const TEMPORARY_ASSOCIATION_STAGE = '.association.stage';
// Every association has exactly this encoded size (the run ID is a UUID).
export const PRIVATE_ASSOCIATION_BYTES = Buffer.byteLength(
  JSON.stringify({ version: 1, runId: '00000000-0000-0000-0000-000000000000' }),
);

export interface PrivateArtifactUsage {
  readonly records: number;
  readonly bytes: number;
}
export function assertPrivateArtifactQuota(usage: PrivateArtifactUsage): void {
  if (usage.records > PRIVATE_ARTIFACT_MAX_RECORDS || usage.bytes > PRIVATE_ARTIFACT_MAX_BYTES)
    throw new CliError(
      'invalid_invocation',
      'Private artifact capacity reached. Discard an eligible private draft first.',
    );
}

/** Measure present, checked files even when publication or retirement was interrupted.
 * A stage without its complete receipt is never a usable source; it still occupies capacity.
 */
export function measureTemporaryArtifact(artifact: InstructionStateDirectory): number {
  const contents = opendirSync(artifact.path);
  let bytes = 0;
  let associationBytes = 0;
  try {
    const names = new Set<string>();
    for (let child = contents.readSync(); child !== null; child = contents.readSync()) {
      if (
        names.size >= 4 ||
        ![
          TEMPORARY_YAML,
          TEMPORARY_RECEIPT,
          TEMPORARY_ASSOCIATION,
          TEMPORARY_ASSOCIATION_STAGE,
        ].includes(child.name)
      )
        throw new Error('Private artifact recovery is pending.');
      names.add(child.name);
      const size = withStateFile(artifact, child.name, 'read', (file) => file.stat.size);
      if (size === undefined || size > BigInt(PRIVATE_ARTIFACT_MAX_BYTES))
        throw new Error('Private artifact recovery is pending.');
      // Keep association space reserved until it actually occupies disk. An incomplete
      // association cannot make its remaining capacity available to another allocation.
      if (child.name === TEMPORARY_ASSOCIATION || child.name === TEMPORARY_ASSOCIATION_STAGE)
        associationBytes += Number(size);
      else bytes += Number(size);
    }
  } finally {
    contents.closeSync();
  }
  assertStateDirectory(artifact);
  return bytes + Math.max(PRIVATE_ASSOCIATION_BYTES, associationBytes);
}

/** Scan bounded known entries beneath the checked shared claim. Never trust a path from a model. */
export function measureTemporaryArtifacts(folder: InstructionStateDirectory): PrivateArtifactUsage {
  const temporary = instructionStateChild(folder, TEMPORARY_NAMESPACE, false);
  if (temporary === undefined) return { records: 0, bytes: 0 };
  let records = 0;
  let bytes = 0;
  const dir = opendirSync(temporary.path);
  try {
    for (let entry = dir.readSync(); entry !== null; entry = dir.readSync()) {
      records++;
      assertPrivateArtifactQuota({ records, bytes });
      if (
        entry.name !== TEMPORARY_STAGE &&
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(entry.name)
      )
        throw new Error('Private artifact recovery is pending.');
      const artifact = instructionStateChild(temporary, entry.name, false);
      if (artifact === undefined) throw new Error('Private artifact recovery is pending.');
      bytes += measureTemporaryArtifact(artifact);
      assertPrivateArtifactQuota({ records, bytes });
    }
  } finally {
    dir.closeSync();
  }
  assertStateDirectory(temporary);
  return { records, bytes };
}
