import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { scrubSecrets } from '@relavium/llm';
import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import type { PrivateDraftReceipt } from './private-drafts.js';
import { CliError } from '../process/errors.js';
import {
  assertPrivateArtifactQuota,
  measureTemporaryArtifacts,
  type PrivateArtifactUsage,
} from './private-artifact-quota.js';

const CLAIM = '.claim';
const CURRENT = 'kept-drafts.json';
const PENDING = '.kept-drafts.pending';
const MAX_RECORDS = 128;
const MAX_BYTES = 64 * 1024 * 1024;
const OWNER = z.string().min(1).max(128);
const ID = z.string().uuid();
const DIGEST = z.string().regex(/^[0-9a-f]{64}$/u);
const RECORD = z
  .object({
    id: ID,
    owner: OWNER,
    kind: z.enum(['workflow', 'agent']),
    content: z.string().max(48_000),
    digest: DIGEST,
  })
  .strict();
const STATE = z
  .object({
    version: z.literal(1),
    before: DIGEST.nullable(),
    drafts: z.array(RECORD).max(MAX_RECORDS),
  })
  .strict();

type Kept = z.infer<typeof RECORD>;
type State = z.infer<typeof STATE>;
type Stored = NonNullable<ReturnType<typeof readSnapshot>>;

function unavailable(): never {
  throw new CliError(
    'invalid_invocation',
    'Private drafts are unavailable or recovery is pending. Inspect before retrying.',
  );
}
function readSnapshot(folder: InstructionStateDirectory, name: string) {
  return withStateFile(folder, name, 'read', (file) => {
    const { bytes, stat } = readStateFile(file, MAX_BYTES);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const raw: unknown = JSON.parse(text);
    const state = STATE.parse(raw);
    const ids = new Set<string>();
    for (const draft of state.drafts) {
      if (
        ids.has(draft.id) ||
        workflowSourceDigest(draft.content) !== draft.digest ||
        Buffer.byteLength(draft.content) > 192_000 ||
        scrubSecrets(draft.content) !== draft.content
      )
        unavailable();
      ids.add(draft.id);
    }
    return { state, stat, digest: workflowSourceDigest(text) };
  });
}
function unchanged(
  folder: InstructionStateDirectory,
  name: string,
  snapshot: Stored | undefined,
): void {
  if (snapshot === undefined) {
    if (readSnapshot(folder, name) !== undefined) unavailable();
  } else if (
    !sameStateFileSnapshot(
      snapshot.stat,
      assertStateFilePath(folder, join(folder.path, name), snapshot.stat),
    )
  )
    unavailable();
}

function settle(folder: InstructionStateDirectory): Stored | undefined {
  const current = readSnapshot(folder, CURRENT);
  const pending = readSnapshot(folder, PENDING);
  if (pending === undefined) return current;
  if (pending.state.before !== (current?.digest ?? null)) unavailable();
  syncStateDirectory(folder);
  unchanged(folder, CURRENT, current);
  unchanged(folder, PENDING, pending);
  assertStateDirectory(folder);
  renameSync(join(folder.path, PENDING), join(folder.path, CURRENT));
  syncStateDirectory(folder);
  const published = readSnapshot(folder, CURRENT);
  if (published?.digest !== pending.digest) unavailable();
  return published;
}

/** Called only while holding the shared artifacts-v1 coordinator. */
export function measureKeptPrivateDrafts(folder: InstructionStateDirectory): PrivateArtifactUsage {
  const current = settle(folder);
  return { records: current?.state.drafts.length ?? 0, bytes: Number(current?.stat.size ?? 0n) };
}

function publish(
  folder: InstructionStateDirectory,
  current: Stored | undefined,
  drafts: readonly Kept[],
): void {
  if (drafts.length > MAX_RECORDS)
    throw new CliError(
      'invalid_invocation',
      'Private draft capacity reached. Discard a kept draft first.',
    );
  const next: State = { version: 1, before: current?.digest ?? null, drafts: [...drafts] };
  const bytes = Buffer.from(JSON.stringify(STATE.parse(next)));
  // One complete current snapshot and one staged snapshot may coexist.
  if (bytes.length > MAX_BYTES / 2)
    throw new CliError(
      'invalid_invocation',
      'Private draft capacity reached. Discard a kept draft first.',
    );
  const temporary = measureTemporaryArtifacts(folder);
  assertPrivateArtifactQuota({
    records: drafts.length + temporary.records,
    bytes: Number(current?.stat.size ?? 0n) + bytes.length + temporary.bytes,
  });
  withStateFile(folder, PENDING, 'new', (file) => appendStateFile(file, file.stat, [bytes]));
  settle(folder);
}

export interface PrivateDraftStoreOptions {
  readonly home: string;
  /** Supplied by the owning host, never by an authoring request. */
  readonly ownerSessionId: string;
  readonly assertAdmitting: () => void;
  readonly canKeep: () => boolean;
}

/** Private kept-definition custody only. No run associations or launch authority are implemented here. */
export class PrivateDraftStore {
  readonly options: PrivateDraftStoreOptions;
  readonly #owner: string;
  constructor(options: PrivateDraftStoreOptions) {
    this.options = options;
    this.#owner = OWNER.parse(options.ownerSessionId);
  }

  list(): readonly Kept[] {
    return this.#access(false, (_folder, current) =>
      (current?.state.drafts ?? []).filter((draft) => draft.owner === this.#owner),
    );
  }

  keep(receipt: PrivateDraftReceipt): void {
    this.#assertWrite();
    if (receipt.draft.reviewOnly !== true || !receipt.draft.generated)
      throw new CliError('invalid_invocation', 'Keep requires a current reviewed private draft.');
    const draft = RECORD.parse({
      id: receipt.id,
      owner: this.#owner,
      kind: receipt.draft.kind,
      content: receipt.draft.content,
      digest: receipt.digest,
    });
    if (
      workflowSourceDigest(draft.content) !== draft.digest ||
      scrubSecrets(draft.content) !== draft.content ||
      Buffer.byteLength(draft.content) > 192_000
    )
      throw new CliError(
        'invalid_invocation',
        'The draft changed or exceeds its safe content bounds.',
      );
    this.#access(true, (folder, current) => {
      const records = current?.state.drafts ?? [];
      const existing = records.find((record) => record.id === draft.id);
      if (existing !== undefined) {
        if (
          existing.owner !== this.#owner ||
          existing.digest !== draft.digest ||
          existing.kind !== draft.kind
        )
          unavailable();
        return;
      }
      if (folder === undefined) unavailable();
      publish(folder, current, [...records, draft]);
    });
  }

  discard(id: string, expectedDigest: string): void {
    this.#assertWrite();
    this.#access(false, (folder, current) => {
      const records = current?.state.drafts ?? [];
      const matching = records.find(
        (draft) =>
          draft.id === id && draft.owner === this.#owner && draft.digest === expectedDigest,
      );
      if (matching === undefined || folder === undefined)
        throw new CliError(
          'invalid_invocation',
          'The kept draft changed or is not owned by this session.',
        );
      publish(
        folder,
        current,
        records.filter((draft) => draft.id !== matching.id),
      );
    });
  }

  #assertWrite(): void {
    this.options.assertAdmitting();
    if (!this.options.canKeep())
      throw new CliError('invalid_invocation', 'Plan mode cannot keep or discard private drafts.');
  }

  #access<T>(
    create: boolean,
    action: (folder: InstructionStateDirectory | undefined, current: Stored | undefined) => T,
  ): T {
    this.options.assertAdmitting();
    try {
      const owner = instructionStateDirectory(this.options.home, create);
      const folder =
        owner === undefined ? undefined : instructionStateChild(owner, 'artifacts-v1', create);
      if (folder === undefined) return action(undefined, undefined);
      if (create && owner !== undefined) syncStateDirectory(owner);
      return withOwnedStateClaim(folder, CLAIM, () => {
        const current = settle(folder);
        return action(folder, current);
      });
    } catch (error) {
      if (error instanceof CliError) throw error;
      unavailable();
    }
  }
}
