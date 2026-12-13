import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  AuthoringError,
  detectAndParse,
  serializeAuthored,
  validateGeneratedArtifact,
} from '@relavium/authoring';
import {
  instructionStateChild,
  instructionStateDirectory,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import {
  checkedDefinitionSnapshots,
  type CheckedDefinitionSnapshot,
} from './checked-definition-snapshots.js';
import type { PrivateDraftReceipt } from './private-drafts.js';

const NAMESPACE = 'library-v1';
const CLAIM = '.claim';
const CURRENT = 'templates.json';
const PENDING = '.templates.pending';
const MAX_RECORDS = 128;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_DEFINITION_CHARS = 48_000;
const MAX_DEFINITION_BYTES = 192_000;
const ID = z.string().uuid();
const DIGEST = z.string().regex(/^[0-9a-f]{64}$/u);
const ORIGIN = z
  .object({
    ownerSessionId: z.string().min(1).max(128),
    id: ID,
    digest: DIGEST,
  })
  .strict();
const RECORD = z
  .object({
    id: ID,
    kind: z.enum(['workflow', 'agent']),
    // Inventory-only display metadata; the selected definition is parsed
    // again before preparation, when this slug must agree with the bytes.
    slug: z
      .string()
      .max(MAX_DEFINITION_CHARS)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
    content: z.string().max(MAX_DEFINITION_CHARS),
    digest: DIGEST,
    origin: ORIGIN,
    // This ceiling is provenance only. It grants neither access nor launch.
    ceiling: z.literal('generated-tool-free-v1'),
  })
  .strict();
const STATE = z
  .object({
    version: z.literal(1),
    before: DIGEST.nullable(),
    drafts: z.array(RECORD).max(MAX_RECORDS),
  })
  .strict();

export type PersonalLibraryRecord = Readonly<z.infer<typeof RECORD>>;
type State = z.infer<typeof STATE>;
type Stored = CheckedDefinitionSnapshot<State>;

/** The displayed copy no longer matches the atomic discard admission. */
export class PersonalTemplateChangedError extends CliError {
  constructor() {
    super('invalid_invocation', 'The personal template changed or is unavailable.');
  }
}

function unavailable(): never {
  throw new CliError(
    'invalid_invocation',
    'Personal templates are unavailable or recovery is pending. Inspect before retrying.',
  );
}
function capacity(): never {
  throw new CliError(
    'invalid_invocation',
    'Personal template capacity reached. Discard a template first.',
  );
}
function assertQuota(records: number, bytes: number): void {
  if (records > MAX_RECORDS || bytes > MAX_BYTES) capacity();
}

/** Bounded inventory metadata/digest check. This provides no proof of
 * definition admissibility; it never substitutes for selected-byte review. */
function validateRecordMetadata(record: PersonalLibraryRecord): void {
  if (
    record.id === record.origin.id ||
    record.digest !== record.origin.digest ||
    workflowSourceDigest(record.content) !== record.digest ||
    Buffer.byteLength(record.content, 'utf8') > MAX_DEFINITION_BYTES ||
    redactSourceExcerpt(record.content) !== record.content
  )
    unavailable();
}

/** A newly copied template is only definition data: enforce the canonical
 * generated policy and the empty tool ceiling without resolving providers,
 * files, workspace or keys. A later preparation revalidates the exact bytes. */
function validateTemplate(record: PersonalLibraryRecord): void {
  validateRecordMetadata(record);
  const parsed = detectAndParse(
    record.content,
    'personal template',
    record.kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
  );
  if (serializeAuthored(parsed) !== record.content || parsed.slug !== record.slug) unavailable();
  validateGeneratedArtifact(parsed);
  if (parsed.kind === 'agent') {
    if (parsed.definition.tools?.length !== 0) unavailable();
    return;
  }
  if (
    (parsed.definition.workflow.agents ?? []).some(
      (agent) => '$ref' in agent || agent.tools?.length !== 0,
    )
  )
    unavailable();
  if (
    parsed.definition.workflow.nodes.some(
      (node) => node.type === 'agent' && (node.tools?.length ?? 0) !== 0,
    )
  )
    unavailable();
}

const { settle, stage } = checkedDefinitionSnapshots<State>({
  current: CURRENT,
  pending: PENDING,
  // As with private definitions, two complete bounded snapshots may coexist.
  maxBytes: MAX_BYTES / 2,
  unavailable,
  checkRecovery(current, pending) {
    assertQuota(
      pending.state.drafts.length,
      Number(current?.stat.size ?? 0n) + Number(pending.stat.size),
    );
  },
  parse(raw): State {
    const state = STATE.parse(raw);
    const ids = new Set<string>();
    const origins = new Set<string>();
    for (const record of state.drafts) {
      if (ids.has(record.id) || origins.has(record.origin.id)) unavailable();
      validateRecordMetadata(record);
      ids.add(record.id);
      origins.add(record.origin.id);
    }
    return state;
  },
});

function publish(
  folder: InstructionStateDirectory,
  current: Stored | undefined,
  records: readonly PersonalLibraryRecord[],
): void {
  assertQuota(records.length, 0);
  const state: State = {
    version: 1,
    before: current?.digest ?? null,
    drafts: [...records],
  };
  const bytes = Buffer.from(JSON.stringify(STATE.parse(state)));
  if (bytes.length > MAX_BYTES / 2) capacity();
  assertQuota(records.length, Number(current?.stat.size ?? 0n) + bytes.length);
  stage(folder, bytes);
}

export interface PersonalDraftLibraryOptions {
  readonly home: string;
  readonly assertAdmitting: () => void;
  readonly canKeep: () => boolean;
}

/** Operator-owned retained templates. No session ownership transfer, generic
 * path access, publication, execution or result custody is available here. */
export class PersonalDraftLibrary {
  readonly #options: PersonalDraftLibraryOptions;
  constructor(options: PersonalDraftLibraryOptions) {
    this.#options = options;
  }

  list(): readonly PersonalLibraryRecord[] {
    return this.#access(false, (_folder, current) => current?.state.drafts ?? []);
  }

  /** The trusted host must bind and confirm the live originating receipt.
   * Its exact bytes are copied under a new independent operator template ID. */
  keep(ownerSessionId: string, receipt: PrivateDraftReceipt): PersonalLibraryRecord {
    this.#assertWrite();
    let record: PersonalLibraryRecord;
    try {
      if (
        receipt.draft.reviewOnly !== true ||
        !receipt.draft.generated ||
        receipt.draft.catalogBindings !== undefined ||
        receipt.draft.tools.length !== 0
      )
        unavailable();
      record = RECORD.parse({
        id: randomUUID(),
        kind: receipt.draft.kind,
        slug: receipt.draft.slug,
        content: receipt.draft.content,
        digest: receipt.digest,
        origin: { ownerSessionId, id: receipt.id, digest: receipt.digest },
        ceiling: 'generated-tool-free-v1',
      });
      validateTemplate(record);
    } catch (error) {
      if (
        !(
          error instanceof AuthoringError ||
          error instanceof z.ZodError ||
          error instanceof CliError
        )
      )
        throw error;
      throw new CliError(
        'invalid_invocation',
        'Only an exact reviewed tool-free private definition can be copied to personal templates.',
      );
    }
    return this.#access(true, (folder, current) => {
      this.#assertWrite();
      const records = current?.state.drafts ?? [];
      const previous = records.find((existing) => existing.origin.id === record.origin.id);
      if (previous !== undefined) {
        if (
          previous.origin.ownerSessionId !== record.origin.ownerSessionId ||
          previous.digest !== record.digest ||
          previous.kind !== record.kind ||
          previous.slug !== record.slug ||
          previous.content !== record.content
        )
          unavailable();
        // The same reviewed origin already exists. Never overwrite or create
        // another copy for a repeated Keep of the same receipt.
        return previous;
      }
      if (folder === undefined || records.some((existing) => existing.id === record.id))
        unavailable();
      publish(folder, current, [...records, record]);
      return record;
    });
  }

  discard(id: string, expectedDigest: string): void {
    this.#assertWrite();
    this.#access(false, (folder, current) => {
      this.#assertWrite();
      const records = current?.state.drafts ?? [];
      const matching = records.find(
        (record) => record.id === id && record.digest === expectedDigest,
      );
      if (folder === undefined || matching === undefined) throw new PersonalTemplateChangedError();
      publish(
        folder,
        current,
        records.filter((record) => record.id !== matching.id),
      );
    });
  }

  #assertWrite(): void {
    this.#options.assertAdmitting();
    if (!this.#options.canKeep())
      throw new CliError(
        'invalid_invocation',
        'Plan mode cannot keep or discard personal templates.',
      );
  }

  #access<T>(
    create: boolean,
    action: (folder: InstructionStateDirectory | undefined, current: Stored | undefined) => T,
  ): T {
    this.#options.assertAdmitting();
    try {
      const owner = instructionStateDirectory(this.#options.home, create);
      const folder =
        owner === undefined ? undefined : instructionStateChild(owner, NAMESPACE, create);
      if (folder === undefined) return action(undefined, undefined);
      if (create && owner !== undefined) syncStateDirectory(owner);
      // Plan inspection, like private draft inspection, never opens or
      // creates the writer coordinator and refuses pending recovery.
      if (!this.#options.canKeep()) {
        if (withStateFile(folder, CLAIM, 'read', (file) => file.stat.size === 0n) !== true)
          unavailable();
        return action(folder, settle(folder, false));
      }
      return withOwnedStateClaim(folder, CLAIM, () => {
        this.#assertWrite();
        const current = settle(folder);
        return action(folder, current);
      });
    } catch (error) {
      if (error instanceof CliError) throw error;
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'SQLITE_BUSY' || error.code === 'SQLITE_LOCKED')
      )
        throw new CliError(
          'invalid_invocation',
          'Another Relavium process is updating personal templates. Try again shortly.',
        );
      unavailable();
    }
  }
}
