import { randomUUID } from 'node:crypto';
import { mkdirSync, opendirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { serializeAuthored } from '@relavium/authoring';
import {
  createPrivateRunCustody,
  type Db,
  type PrivateRunReceipt,
  type RunPrivateAuthorityBinding,
} from '@relavium/db';
import { scrubSecrets } from '@relavium/llm';
import { z } from 'zod';

import { globalConfigDir } from '../config/paths.js';
import type { ProviderResolver } from '../engine/providers.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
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
import { CliError } from '../process/errors.js';
import {
  observePathIdentity,
  samePathIdentity,
  type PathIdentity,
} from '../run-core/artifact-identity.js';
import { inspectMarkedTextProfile } from '../run-core/marked-text-facts.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import {
  assertPrivateArtifactQuota,
  measureTemporaryArtifact,
  measureTemporaryArtifacts,
  PRIVATE_ASSOCIATION_BYTES,
  TEMPORARY_ASSOCIATION,
  TEMPORARY_ASSOCIATION_STAGE,
  TEMPORARY_STAGE,
  TEMPORARY_NAMESPACE,
  TEMPORARY_RECEIPT,
  TEMPORARY_YAML,
} from './private-artifact-quota.js';
import { measureKeptPrivateDrafts } from './private-drafts-store.js';
import type { PrivateDraftReceipt } from './private-drafts.js';

const MAX_YAML_BYTES = 192_000;
const MAX_METADATA_BYTES = 256 * 1024;
const ID = z.string().uuid();
const OWNER = z
  .string()
  .min(1)
  .max(128)
  .refine((s) => !/\p{Cc}/u.test(s));
const DIGEST = z.string().regex(/^[0-9a-f]{64}$/u);
const Identity = z
  .object({
    path: z
      .string()
      .min(1)
      .max(4096)
      .refine((s) => !/\p{Cc}/u.test(s)),
    dev: z.string().regex(/^-?(?:0|[1-9]\d{0,19})$/u),
    ino: z.string().regex(/^-?(?:0|[1-9]\d{0,19})$/u),
  })
  .strict();
const Route = z
  .object({
    provider: z.string().regex(/^[a-z0-9_-]{1,64}$/u),
    model: z
      .string()
      .min(1)
      .max(512)
      .refine((s) => !/\p{Cc}/u.test(s)),
    endpointKind: z.literal('official'),
    endpointIdentity: DIGEST,
  })
  .strict();
const Receipt = z
  .object({
    version: z.literal(1),
    owner: OWNER,
    artifactId: ID,
    draftId: ID,
    digest: DIGEST,
    definitionDigest: DIGEST,
    workspace: Identity,
    storeRoot: Identity,
    directory: Identity,
    source: Identity,
    routes: z.array(Route).max(512),
  })
  .strict();
const Association = z.object({ version: z.literal(1), runId: ID }).strict();
type VerifiedRoute = z.infer<typeof Route>;

/** Data the attended host shows to the person; the object identity is a one-use review. */
export interface PrivateRunReview {
  readonly kind: 'private-text-review';
  readonly draftId: string;
  readonly digest: string;
  readonly workspace: PathIdentity;
  readonly routes: readonly VerifiedRoute[];
  readonly fsScope: 'sandboxed';
  readonly tools: readonly [];
}

/** Not a project source and not a permission token. Never resolve through the project catalog. */
export interface PrivateTemporaryRunSource {
  readonly kind: 'private-temporary-workflow';
  readonly artifactId: string;
  readonly content: string;
  readonly digest: string;
  readonly definitionJson: string;
  readonly binding: RunPrivateAuthorityBinding;
}

const issuedSources = new WeakMap<object, string>();

/** For the eventual internal admission seam; an arbitrary object or unassociated receipt is not evidence. */
export function isIssuedPrivateSourceForRun(
  source: unknown,
  runId: string,
): source is PrivateTemporaryRunSource {
  return (
    ID.safeParse(runId).success &&
    typeof source === 'object' &&
    source !== null &&
    issuedSources.get(source) === runId
  );
}

export interface ConfirmPrivateTemporaryRun {
  readonly kind: 'run-temporarily';
  /** Same object delivered by the current review after the visible host confirmation. */
  readonly review: PrivateRunReview;
}

export interface PrivateRunSourceOptions {
  readonly home: string;
  readonly ownerSessionId: string;
  readonly workspaceDir: () => string;
  readonly currentDraft: () => PrivateDraftReceipt | undefined;
  /** Current host policy and lifetime, not a model-controlled setting. */
  readonly canPrepare: () => boolean;
  readonly canDispatch?: () => boolean;
  readonly currentMaximum?: () => number | undefined;
  readonly assertAdmitting: () => void;
  readonly providers: () => ProviderResolver;
}
function refuse(message: string): never {
  throw new CliError('invalid_invocation', message);
}
function unavailable(): never {
  refuse(
    'The private run source is unavailable, changed, or recovery is pending. Inspect before retrying.',
  );
}
function readFile(folder: InstructionStateDirectory, name: string, limit: number) {
  return withStateFile(folder, name, 'read', (file) => {
    const { bytes, stat } = readStateFile(file, limit);
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), stat };
  });
}
function writeFile(folder: InstructionStateDirectory, name: string, text: string) {
  const written = withStateFile(folder, name, 'new', (file) =>
    appendStateFile(file, file.stat, [Buffer.from(text, 'utf8')]),
  );
  if (written === undefined) unavailable();
  return written;
}
function removeCheckedFile(folder: InstructionStateDirectory, name: string): void {
  withStateFile(folder, name, 'read', (file) => {
    assertStateFilePath(folder, file.path, file.stat);
    unlinkSync(file.path);
  });
}
// Only the final UUID directory can be associated. Before publication
// there is no durable owner to recover and no eligible provider call.
function discardUnpublished(folder: InstructionStateDirectory): void {
  const store = instructionStateChild(folder, TEMPORARY_NAMESPACE, false);
  if (!store) return;
  const stage = instructionStateChild(store, TEMPORARY_STAGE, false);
  if (!stage) return;
  measureTemporaryArtifact(stage);
  for (const reserved of [TEMPORARY_ASSOCIATION, TEMPORARY_ASSOCIATION_STAGE]) {
    if (readFile(stage, reserved, MAX_METADATA_BYTES) !== undefined) unavailable();
  }
  removeCheckedFile(stage, TEMPORARY_RECEIPT);
  removeCheckedFile(stage, TEMPORARY_YAML);
  syncStateDirectory(stage);
  assertStateDirectory(stage);
  assertStateDirectory(store);
  rmdirSync(stage.path);
  syncStateDirectory(store);
}
function retirementName(artifactId: string): string {
  return `.retire-${ID.parse(artifactId)}.json`;
}
function sameRoutes(a: readonly VerifiedRoute[], b: readonly VerifiedRoute[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function frozenIdentity(path: string, kind: 'file' | 'directory'): PathIdentity {
  return Object.freeze(Identity.parse(observePathIdentity(path, kind)));
}
function ownRoutes(routes: unknown): readonly VerifiedRoute[] {
  return Object.freeze(
    z
      .array(Route)
      .max(512)
      .parse(routes)
      .map((route) => Object.freeze(route)),
  );
}
function yamlWithinBounds(content: string): boolean {
  return (
    content.length <= 48_000 &&
    Buffer.byteLength(content, 'utf8') <= MAX_YAML_BYTES &&
    scrubSecrets(content) === content
  );
}

/** ADR-0194/0196 custody foundation only; it creates no run, resolves no key and calls no provider. */
export class PrivateRunSourceStore {
  readonly options: PrivateRunSourceOptions;
  readonly #owner: string;
  #activeReview: PrivateRunReview | undefined;
  constructor(options: PrivateRunSourceOptions) {
    this.options = options;
    this.#owner = OWNER.parse(options.ownerSessionId);
  }

  review(receipt: PrivateDraftReceipt): PrivateRunReview {
    this.#activeReview = undefined;
    this.#assertWrite();
    this.#assertCurrent(receipt);
    const inspected = this.#inspect(receipt.draft.content);
    const review: PrivateRunReview = Object.freeze({
      kind: 'private-text-review',
      draftId: ID.parse(receipt.id),
      digest: receipt.digest,
      workspace: this.#workspace(),
      routes: inspected.routes,
      fsScope: 'sandboxed',
      tools: Object.freeze<[]>([]),
    });
    this.#activeReview = review;
    return review;
  }

  confirm(answer: ConfirmPrivateTemporaryRun): PrivateTemporaryRunSource {
    const review = this.#activeReview;
    // Consume once even on a failed or uncertain publication. Recovery is inspection, not retry.
    this.#activeReview = undefined;
    this.#assertWrite();
    if (answer.kind !== 'run-temporarily' || review === undefined || answer.review !== review)
      refuse('Open the current private review and confirm it explicitly.');
    const current = this.options.currentDraft();
    if (current?.id !== review.draftId || current.digest !== review.digest)
      refuse('The private draft changed. Review it again.');
    this.#assertCurrent(current);
    const content = current.draft.content;
    const inspected = this.#inspect(content);
    if (
      !samePathIdentity(this.#workspace(), review.workspace) ||
      !sameRoutes(inspected.routes, review.routes)
    )
      refuse('The reviewed workspace or route changed. Review the draft again.');
    return this.#access(true, (folder) => {
      if (folder === undefined) unavailable();
      discardUnpublished(folder);
      const kept = measureKeptPrivateDrafts(folder);
      const temporary = measureTemporaryArtifacts(folder);
      // Reserve bounded metadata space including the later association record before publication.
      assertPrivateArtifactQuota({
        records: kept.records + temporary.records + 1,
        bytes:
          kept.bytes +
          temporary.bytes +
          Buffer.byteLength(content) +
          MAX_METADATA_BYTES +
          PRIVATE_ASSOCIATION_BYTES,
      });
      this.#assertWrite();
      this.#assertCurrent(current);
      if (
        current.draft.content !== content ||
        !samePathIdentity(this.#workspace(), review.workspace) ||
        !sameRoutes(this.#inspect(content).routes, review.routes)
      )
        refuse('The reviewed workspace or route changed. Review the draft again.');
      const store = instructionStateChild(folder, TEMPORARY_NAMESPACE, true);
      if (store === undefined) unavailable();
      syncStateDirectory(folder);
      const artifactId = randomUUID();
      // Exclusive directory creates a stage; an incomplete stage remains reserved and inspectable,
      // never exposed as a valid source or silently deleted after ambiguous completion.
      assertStateDirectory(store);
      const target = join(store.path, artifactId);
      mkdirSync(join(store.path, TEMPORARY_STAGE), { mode: 0o700 });
      const artifact = instructionStateChild(store, TEMPORARY_STAGE, false);
      if (artifact === undefined) unavailable();
      syncStateDirectory(store);
      writeFile(artifact, TEMPORARY_YAML, content);
      const stored = Receipt.parse({
        version: 1,
        owner: this.#owner,
        artifactId,
        draftId: review.draftId,
        digest: review.digest,
        definitionDigest: workflowSourceDigest(inspected.definitionJson),
        workspace: review.workspace,
        storeRoot: frozenIdentity(store.path, 'directory'),
        directory: { ...frozenIdentity(artifact.path, 'directory'), path: target },
        source: {
          ...frozenIdentity(join(artifact.path, TEMPORARY_YAML), 'file'),
          path: join(target, TEMPORARY_YAML),
        },
        routes: review.routes,
      });
      const metadata = JSON.stringify(stored);
      if (Buffer.byteLength(metadata) > MAX_METADATA_BYTES) unavailable();
      writeFile(artifact, TEMPORARY_RECEIPT, metadata);
      syncStateDirectory(artifact);
      this.#assertWrite();
      assertStateDirectory(store);
      assertStateDirectory(artifact);
      if (instructionStateChild(store, artifactId, false)) unavailable();
      renameSync(artifact.path, target);
      syncStateDirectory(store);
      return this.#open(folder, artifactId, review.digest, true).source;
    });
  }

  /** Reopen only this owner's immutable definition, under current workspace and route facts. */
  reopen(artifactId: string, digest: string): PrivateTemporaryRunSource {
    return this.#access(false, (folder) => this.#open(folder, artifactId, digest, true).source);
  }

  /** Before eventual admission, reserve the source for exactly one run. No new execution is authorized. */
  /** Register before the file association becomes usable, while holding
   * the private store claim. A crash in between leaves a cancellable row. */
  reserve(
    db: Db,
    source: PrivateTemporaryRunSource,
    runId: string,
    inputs: Readonly<Record<string, unknown>>,
  ): PrivateTemporaryRunSource {
    return this.#associate(source.artifactId, source.digest, runId, (opened) => {
      if (opened.definitionJson !== source.definitionJson || opened.content !== source.content)
        unavailable();
      createPrivateRunCustody(db).reserve(
        {
          ownerSessionId: this.#owner,
          artifactId: opened.artifactId,
          runId,
        },
        opened.binding,
        opened.definitionJson,
        inputs,
      );
    });
  }

  associate(artifactId: string, digest: string, runId: string): PrivateTemporaryRunSource {
    return this.#associate(artifactId, digest, runId);
  }

  #associate(
    artifactId: string,
    digest: string,
    runId: string,
    reserve?: (source: PrivateTemporaryRunSource) => void,
  ): PrivateTemporaryRunSource {
    this.#assertWrite();
    const association = Association.parse({ version: 1, runId });
    return this.#access(false, (folder) => {
      const opened = this.#open(folder, artifactId, digest, true);
      if (opened.association !== undefined)
        refuse('The private source is already associated with a run.');
      if (folder === undefined) unavailable();
      const temporary = measureTemporaryArtifacts(folder);
      const kept = measureKeptPrivateDrafts(folder);
      const metadata = JSON.stringify(association);
      if (Buffer.byteLength(metadata) !== PRIVATE_ASSOCIATION_BYTES) unavailable();
      assertPrivateArtifactQuota({
        records: temporary.records + kept.records,
        // The shared measurement already reserves this association's exact encoded size.
        bytes: temporary.bytes + kept.bytes,
      });
      // Only the final name constitutes an association. A discarded stage
      // cannot authorize a run; its checked bytes can be replaced under the claim.
      reserve?.(opened.source);
      removeCheckedFile(opened.artifact, TEMPORARY_ASSOCIATION_STAGE);
      const staged = writeFile(opened.artifact, TEMPORARY_ASSOCIATION_STAGE, metadata);
      syncStateDirectory(opened.artifact);
      const stagePath = join(opened.artifact.path, TEMPORARY_ASSOCIATION_STAGE);
      if (
        readFile(opened.artifact, TEMPORARY_ASSOCIATION, MAX_METADATA_BYTES) !== undefined ||
        !sameStateFileSnapshot(staged, assertStateFilePath(opened.artifact, stagePath, staged))
      )
        unavailable();
      renameSync(stagePath, join(opened.artifact.path, TEMPORARY_ASSOCIATION));
      syncStateDirectory(opened.artifact);
      const persisted = this.#open(folder, artifactId, digest, true);
      if (persisted.association?.runId !== runId) unavailable();
      issuedSources.set(persisted.source, runId);
      return persisted.source;
    });
  }

  /** Exact existing owner/source/run association; no reassociation or authority widening. */
  reopenAssociated(artifactId: string, digest: string, runId: string): PrivateTemporaryRunSource {
    return this.#access(false, (folder) => {
      const opened = this.#open(folder, artifactId, digest, true, true);
      if (opened.association?.runId !== runId) unavailable();
      issuedSources.set(opened.source, runId);
      return opened.source;
    });
  }

  /** An interruption can leave a published receipt before the DB claim.
   * Return only verified sources belonging to this session. The same claim
   * serializes discovery, association and an eventual rechecked discard. */
  unlaunched(db: Db, incomplete?: () => void): readonly { artifactId: string; digest: string }[] {
    return this.#access(
      false,
      (folder) => {
        if (!folder) return [];
        const store = instructionStateChild(folder, TEMPORARY_NAMESPACE, false);
        if (!store) return [];
        const linked = new Set(
          createPrivateRunCustody(db)
            .pending(this.#owner)
            .map((row) => row.artifactId),
        );
        const found = new Map<string, { artifactId: string; digest: string }>();
        const dir = opendirSync(store.path);
        try {
          let entries = 0;
          for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
            if (++entries > 257) unavailable();
            const intent = entry.name.startsWith('.retire-') && entry.name.endsWith('.json');
            const id = intent ? entry.name.slice(8, -5) : entry.name;
            if (!ID.safeParse(id).success || linked.has(id)) continue;
            try {
              const artifact = instructionStateChild(store, id, false);
              const metadata = intent
                ? readFile(store, retirementName(id), MAX_METADATA_BYTES)
                : artifact
                  ? readFile(artifact, TEMPORARY_RECEIPT, MAX_METADATA_BYTES)
                  : undefined;
              if (!metadata) continue;
              const row = Receipt.parse(JSON.parse(metadata.text));
              if (row.owner !== this.#owner || row.artifactId !== id) continue;
              if (intent) {
                if (artifact && readFile(artifact, TEMPORARY_ASSOCIATION, MAX_METADATA_BYTES))
                  continue;
              } else if (this.#open(folder, id, row.digest, false).association) continue;
              found.set(id, { artifactId: id, digest: row.digest });
            } catch {
              // One unreadable publication cannot hide a different owner's checked records.
              // Expose neither its contents nor its name. Discard takes a fresh exclusive claim.
              incomplete?.();
            }
          }
        } finally {
          dir.closeSync();
        }
        assertStateDirectory(store);
        return [...found.values()];
      },
      !this.options.canPrepare(),
    );
  }

  /** Explicit discard of a never-associated source only. Associated sources await a later durable-terminal/custody gate. */
  discardUnlaunched(answer: {
    readonly kind: 'discard-unlaunched';
    readonly db?: Db;
    readonly artifactId: string;
    readonly digest: string;
  }): void {
    this.#assertWrite();
    if (answer.kind !== 'discard-unlaunched') unavailable();
    this.#retire(answer, undefined, answer.db);
  }

  /** Resume a checked retirement after interruption, including loss of
   * the original route or workspace. No new model access is needed. */
  async settle(
    db: Db,
    selection: PrivateRunReceipt,
    reason: 'cancel-start' | 'delivered' | 'discard-result' | 'finish-retirement',
  ): Promise<void> {
    this.#assertWrite();
    const custody = createPrivateRunCustody(db);
    const current = custody.pending(this.#owner).find((row) => row.runId === selection.runId);
    if (
      !current ||
      current.ownerSessionId !== selection.ownerSessionId ||
      current.artifactId !== selection.artifactId ||
      current.sourceDigest !== selection.sourceDigest ||
      current.invocationDigest !== selection.invocationDigest ||
      current.state !== selection.state
    )
      unavailable();
    const retiring =
      reason === 'finish-retirement'
        ? current
        : await custody.retire(current, reason, () => this.#assertWrite());
    if (retiring.state !== 'retiring') unavailable();
    this.#assertWrite();
    this.#retire(
      { artifactId: retiring.artifactId, digest: retiring.sourceDigest },
      retiring.runId,
    );
    custody.finish(retiring);
  }

  #retire(
    answer: { readonly artifactId: string; readonly digest: string },
    runId?: string,
    db?: Db,
  ): void {
    this.#access(false, (folder) => {
      if (folder === undefined) unavailable();
      const store = instructionStateChild(folder, TEMPORARY_NAMESPACE, false);
      if (store === undefined) unavailable();
      if (
        db &&
        createPrivateRunCustody(db)
          .pending(this.#owner)
          .some((row) => row.artifactId === answer.artifactId)
      )
        unavailable();
      const name = retirementName(answer.artifactId);
      if (readFile(store, name, MAX_METADATA_BYTES) === undefined) {
        // The previous transaction may have finished the checked removal
        // immediately before the final database acknowledgement.
        if (runId && !instructionStateChild(store, answer.artifactId, false)) return;
        const opened = this.#open(folder, answer.artifactId, answer.digest, false);
        // Only the exact owner-checked target may acquire a retirement intent.
        measureTemporaryArtifact(opened.artifact);
        if (opened.association !== undefined && opened.association.runId !== runId)
          refuse('The private source is associated with a run. Keep it until durable settlement.');
        const metadataPath = join(opened.artifact.path, TEMPORARY_RECEIPT);
        if (
          !sameStateFileSnapshot(
            opened.metadata.stat,
            assertStateFilePath(opened.artifact, metadataPath, opened.metadata.stat),
          )
        )
          unavailable();
        assertStateDirectory(store);
        // Move the complete receipt into the store parent. Its final name is
        // the durable retirement intent, retained even if the directory is gone.
        renameSync(metadataPath, join(store.path, name));
        syncStateDirectory(store);
        syncStateDirectory(opened.artifact);
      }
      this.#finishRetirement(store, answer.artifactId, answer.digest, name, runId);
    });
  }

  #finishRetirement(
    store: InstructionStateDirectory,
    artifactId: string,
    digest: string,
    name: string,
    runId?: string,
  ): void {
    const intent = readFile(store, name, MAX_METADATA_BYTES);
    if (intent === undefined) unavailable();
    const receipt = Receipt.parse(JSON.parse(intent.text));
    if (
      receipt.owner !== this.#owner ||
      receipt.artifactId !== artifactId ||
      receipt.digest !== digest ||
      !samePathIdentity(frozenIdentity(store.path, 'directory'), receipt.storeRoot)
    )
      unavailable();
    // A retry can observe an intent published just before a failed directory
    // sync. Establish its durability before removing any more source bytes.
    syncStateDirectory(store);
    const artifact = instructionStateChild(store, artifactId, false);
    if (artifact !== undefined) {
      if (!samePathIdentity(frozenIdentity(artifact.path, 'directory'), receipt.directory))
        unavailable();
      measureTemporaryArtifact(artifact);
      if (readFile(artifact, TEMPORARY_RECEIPT, MAX_METADATA_BYTES) !== undefined) unavailable();
      const association = readFile(artifact, TEMPORARY_ASSOCIATION, MAX_METADATA_BYTES);
      if (association && Association.parse(JSON.parse(association.text)).runId !== runId)
        unavailable();
      syncStateDirectory(artifact);
      const yaml = readFile(artifact, TEMPORARY_YAML, MAX_YAML_BYTES);
      if (yaml !== undefined) {
        const path = join(artifact.path, TEMPORARY_YAML);
        if (
          workflowSourceDigest(yaml.text) !== digest ||
          !samePathIdentity(frozenIdentity(path, 'file'), receipt.source) ||
          !sameStateFileSnapshot(yaml.stat, assertStateFilePath(artifact, path, yaml.stat))
        )
          unavailable();
        unlinkSync(path);
      }
      if (association) {
        const path = join(artifact.path, TEMPORARY_ASSOCIATION);
        if (
          !sameStateFileSnapshot(
            association.stat,
            assertStateFilePath(artifact, path, association.stat),
          )
        )
          unavailable();
        unlinkSync(path);
      }
      removeCheckedFile(artifact, TEMPORARY_ASSOCIATION_STAGE);
      syncStateDirectory(artifact);
      assertStateDirectory(artifact);
      assertStateDirectory(store);
      rmdirSync(artifact.path);
      syncStateDirectory(store);
    }
    const path = join(store.path, name);
    if (!sameStateFileSnapshot(intent.stat, assertStateFilePath(store, path, intent.stat)))
      unavailable();
    unlinkSync(path);
    syncStateDirectory(store);
  }

  #inspect(content: string) {
    if (!yamlWithinBounds(content)) refuse('The private draft exceeds its safe content bounds.');
    try {
      const inspected = inspectMarkedTextProfile(
        content,
        this.options.home,
        this.options.providers(),
      );
      if (inspected.parsed.kind !== 'workflow' || serializeAuthored(inspected.parsed) !== content)
        refuse('Review the canonical private workflow again.');
      return {
        definitionJson: JSON.stringify(inspected.parsed.definition),
        routes: ownRoutes(inspected.routes),
      };
    } catch (error) {
      if (error instanceof CliError) throw error;
      refuse(
        'The current definition or model routes do not qualify for the tool-free text profile. Check text support in the model catalog and select an official route.',
      );
    }
  }

  #assertWrite(): void {
    this.options.assertAdmitting();
    if (!this.options.canPrepare())
      refuse('Private workflow preparation is unavailable in the current mode.');
  }

  #assertCurrent(receipt: PrivateDraftReceipt): void {
    const current = this.options.currentDraft();
    if (
      current?.id !== receipt.id ||
      current.digest !== receipt.digest ||
      current.draft.content !== receipt.draft.content ||
      !current.draft.generated ||
      (current.draft.privateOrigin !== 'pasted' && current.draft.privateOrigin !== 'generated') ||
      current.draft.reviewOnly !== true ||
      current.draft.kind !== 'workflow' ||
      workflowSourceDigest(current.draft.content) !== receipt.digest
    )
      refuse('Review the current private workflow before preparing a temporary run.');
  }

  #workspace(path = this.options.workspaceDir()): PathIdentity {
    try {
      const workspace = frozenIdentity(path, 'directory');
      // The operator store is not an execution workspace or a grant.
      const home = frozenIdentity(this.options.home, 'directory');
      if (isWithinFsRoot(globalConfigDir(home.path), workspace.path)) unavailable();
      return workspace;
    } catch {
      refuse('The reviewed execution workspace is unavailable or protected.');
    }
  }

  #access<T>(
    create: boolean,
    action: (folder: InstructionStateDirectory | undefined) => T,
    inspectOnly = false,
  ): T {
    this.options.assertAdmitting();
    try {
      const owner = instructionStateDirectory(this.options.home, create);
      const folder =
        owner === undefined ? undefined : instructionStateChild(owner, 'artifacts-v1', create);
      if (folder === undefined) return action(undefined);
      if (create && owner !== undefined) syncStateDirectory(owner);
      if (inspectOnly && !create) return action(folder);
      return withOwnedStateClaim(folder, '.claim', () => action(folder));
    } catch (error) {
      if (error instanceof CliError) throw error;
      unavailable();
    }
  }

  #open(
    folder: InstructionStateDirectory | undefined,
    artifactId: string,
    digest: string,
    proveCurrent: boolean,
    useOriginalWorkspace = false,
  ) {
    if (
      folder === undefined ||
      !ID.safeParse(artifactId).success ||
      !DIGEST.safeParse(digest).success
    )
      unavailable();
    const store = instructionStateChild(folder, TEMPORARY_NAMESPACE, false);
    const artifact =
      store === undefined ? undefined : instructionStateChild(store, artifactId, false);
    if (store === undefined || artifact === undefined) unavailable();
    const metadata = readFile(artifact, TEMPORARY_RECEIPT, MAX_METADATA_BYTES);
    const yaml = readFile(artifact, TEMPORARY_YAML, MAX_YAML_BYTES);
    if (metadata === undefined || yaml === undefined) unavailable();
    const receipt = Receipt.parse(JSON.parse(metadata.text));
    if (
      receipt.owner !== this.#owner ||
      receipt.artifactId !== artifactId ||
      receipt.digest !== digest ||
      workflowSourceDigest(yaml.text) !== digest ||
      !yamlWithinBounds(yaml.text) ||
      !samePathIdentity(frozenIdentity(store.path, 'directory'), receipt.storeRoot) ||
      !samePathIdentity(frozenIdentity(artifact.path, 'directory'), receipt.directory) ||
      !samePathIdentity(frozenIdentity(join(artifact.path, TEMPORARY_YAML), 'file'), receipt.source)
    )
      unavailable();
    if (
      !sameStateFileSnapshot(
        yaml.stat,
        assertStateFilePath(artifact, join(artifact.path, TEMPORARY_YAML), yaml.stat),
      ) ||
      !sameStateFileSnapshot(
        metadata.stat,
        assertStateFilePath(artifact, join(artifact.path, TEMPORARY_RECEIPT), metadata.stat),
      )
    )
      unavailable();
    const associationFile = readFile(artifact, TEMPORARY_ASSOCIATION, MAX_METADATA_BYTES);
    const association =
      associationFile === undefined
        ? undefined
        : Association.parse(JSON.parse(associationFile.text));
    // Retirement of never-associated custody must not depend on a route or workspace still existing.
    const inspected = proveCurrent ? this.#inspect(yaml.text) : undefined;
    if (
      inspected !== undefined &&
      (workflowSourceDigest(inspected.definitionJson) !== receipt.definitionDigest ||
        !samePathIdentity(
          this.#workspace(useOriginalWorkspace ? receipt.workspace.path : undefined),
          receipt.workspace,
        ) ||
        !sameRoutes(inspected.routes, receipt.routes))
    )
      refuse('The reviewed workspace, route or definition changed. Review a fresh run.');
    const source: PrivateTemporaryRunSource = Object.freeze({
      kind: 'private-temporary-workflow',
      artifactId,
      content: yaml.text,
      digest,
      definitionJson: inspected?.definitionJson ?? '',
      binding: Object.freeze({
        version: 1,
        source: Object.freeze({
          ...receipt.source,
          kind: 'private',
          digest,
          storeRoot: Object.freeze(receipt.storeRoot),
        }),
        definitionDigest: receipt.definitionDigest,
        workspace: Object.freeze(receipt.workspace),
        fsScope: 'sandboxed',
        tools: Object.freeze([]),
        roots: Object.freeze([]),
        routes: ownRoutes(receipt.routes),
      }),
    });
    return { source, association, artifact, store, yaml, metadata };
  }
}
