import { resultCustody, type KeptPrivateResult } from './private-results.js';
import { z } from 'zod';
import { scrubSecrets } from '@relavium/llm';
import {
  instructionStateChild,
  instructionStateDirectory,
  syncStateDirectory,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import type { PrivateDraftReceipt } from './private-drafts.js';
import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import {
  assertPrivateArtifactQuota,
  measureTemporaryArtifacts,
  type PrivateArtifactUsage,
} from './private-artifact-quota.js';
import {
  checkedDefinitionSnapshots,
  type CheckedDefinitionSnapshot,
} from './checked-definition-snapshots.js';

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
    origin: z.enum(['generated', 'pasted', 'library']).optional(),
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
type Stored = CheckedDefinitionSnapshot<State>;

function unavailable(): never {
  throw new CliError(
    'invalid_invocation',
    'Private drafts are unavailable or recovery is pending. Inspect before retrying.',
  );
}
const { settle, stage } = checkedDefinitionSnapshots({
  current: CURRENT,
  pending: PENDING,
  maxBytes: MAX_BYTES,
  unavailable,
  parse(raw) {
    const state = STATE.parse(raw);
    // Retain legacy snapshot inspection/discard compatibility. Reopening
    // and new Keep use the current, stricter source credential filter.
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
    return state;
  },
});

/** Called only while holding the shared artifacts-v1 coordinator. */
export function measureKeptPrivateDrafts(folder: InstructionStateDirectory): PrivateArtifactUsage {
  const current = settle(folder);
  const kept = resultCustody(folder);
  return {
    records: (current?.state.drafts.length ?? 0) + kept.records,
    bytes: 2 * Number(current?.stat.size ?? 0n) + kept.reservedBytes,
  };
}

function publish(
  folder: InstructionStateDirectory,
  current: Stored | undefined,
  drafts: readonly Kept[],
  allocating: boolean,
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
  // Owner-checked retirement reduces retained custody; another interrupted temporary
  // artifact must not prevent it. New allocations still require the shared quota scan.
  if (allocating) {
    const temporary = measureTemporaryArtifacts(folder);
    const kept = resultCustody(folder);
    assertPrivateArtifactQuota({
      records: drafts.length + temporary.records + kept.records,
      bytes:
        2 * Math.max(Number(current?.stat.size ?? 0n), bytes.length) +
        temporary.bytes +
        kept.reservedBytes,
    });
  }
  stage(folder, bytes);
}

export interface PrivateDraftStoreOptions {
  readonly home: string;
  /** Supplied by the owning host, never by an authoring request. */
  readonly ownerSessionId: string;
  readonly assertAdmitting: () => void;
  readonly canKeep: () => boolean;
}

/** Owner-scoped draft and result storage. Neither conveys launch authority. */
export class PrivateDraftStore {
  readonly options: PrivateDraftStoreOptions;
  readonly #owner: string;
  constructor(options: PrivateDraftStoreOptions) {
    this.options = options;
    this.#owner = OWNER.parse(options.ownerSessionId);
  }

  list(): readonly Kept[] {
    return this.#access(
      false,
      (_folder, current) =>
        (current?.state.drafts ?? []).filter((draft) => draft.owner === this.#owner),
      !this.options.canKeep(),
    );
  }

  results(): readonly KeptPrivateResult[] {
    const inspect = !this.options.canKeep();
    return this.#access(
      false,
      (folder) => (folder ? resultCustody(folder, !inspect).list(this.#owner) : []),
      inspect,
      false,
    );
  }

  keepResult(row: KeptPrivateResult): void {
    this.#assertWrite();
    if (row.display.owner !== this.#owner) unavailable();
    this.#access(true, (folder, current) => {
      if (!folder) unavailable();
      resultCustody(folder).keep(this.#owner, row, {
        records: current?.state.drafts.length ?? 0,
        bytes: Number(current?.stat.size ?? 0n) * 2,
      });
    });
  }

  discardResult(operationId: string, digest: string): void {
    this.#access(
      false,
      (folder) => {
        if (!folder) unavailable();
        resultCustody(folder).discard(this.#owner, operationId, digest);
      },
      false,
      false,
    );
  }

  keep(receipt: PrivateDraftReceipt): void {
    this.#assertWrite();
    if (
      receipt.draft.reviewOnly !== true ||
      !receipt.draft.generated ||
      receipt.draft.catalogBindings !== undefined
    )
      throw new CliError('invalid_invocation', 'Keep requires a current reviewed private draft.');
    const draft = RECORD.parse({
      id: receipt.id,
      owner: this.#owner,
      kind: receipt.draft.kind,
      ...(receipt.draft.privateOrigin ? { origin: receipt.draft.privateOrigin } : {}),
      content: receipt.draft.content,
      digest: receipt.digest,
    });
    if (
      workflowSourceDigest(draft.content) !== draft.digest ||
      redactSourceExcerpt(draft.content) !== draft.content ||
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
          existing.origin !== draft.origin ||
          existing.kind !== draft.kind
        )
          unavailable();
        return;
      }
      if (folder === undefined) unavailable();
      publish(folder, current, [...records, draft], true);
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
        false,
      );
    });
  }

  #assertWrite(): void {
    this.options.assertAdmitting();
    if (!this.options.canKeep())
      throw new CliError(
        'invalid_invocation',
        'Plan mode cannot keep or discard private drafts or results.',
      );
  }

  #access<T>(
    create: boolean,
    action: (folder: InstructionStateDirectory | undefined, current: Stored | undefined) => T,
    inspectionOnly = false,
    readDrafts = true,
  ): T {
    this.options.assertAdmitting();
    if (!inspectionOnly) this.#assertWrite();
    try {
      const owner = instructionStateDirectory(this.options.home, create);
      const folder =
        owner === undefined ? undefined : instructionStateChild(owner, 'artifacts-v1', create);
      if (folder === undefined) return action(undefined, undefined);
      if (create && owner !== undefined) syncStateDirectory(owner);
      // Plan inspection never opens or creates the writer claim. The bounded
      // checked read refuses a pending recovery and never publishes it.
      if (inspectionOnly) return action(folder, readDrafts ? settle(folder, false) : undefined);
      this.#assertWrite();
      return withOwnedStateClaim(folder, CLAIM, () => {
        this.#assertWrite();
        const current = readDrafts ? settle(folder) : undefined;
        return action(folder, current);
      });
    } catch (error) {
      if (error instanceof CliError) throw error;
      unavailable();
    }
  }
}
