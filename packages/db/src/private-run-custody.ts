import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { CATALOG_ADMISSION_VERSIONS } from '@relavium/shared';
import type { Db, TxDb } from './client.js';
import { readStoredEventRow } from './run-history-store.js';
import { databaseRevision, isArchivableRun } from './history-archive-store.js';
import {
  encodePrivateAuthorityBinding,
  privateInvocationDigest,
  RunAdmissionContractError,
  type PrivateRunOwner,
  type RunPrivateAuthorityBinding,
} from './run-admission.js';
import { blockedRunUsage, unsettledRunSpend } from './run-settlement.js';
import { agentSessions, runEvents, privateRunCustody as links, runLeases, runs } from './schema.js';

/** An owner-scoped receipt. Nothing returned here authorizes a provider request. */
export interface PrivateRunReceipt extends PrivateRunOwner {
  readonly sourceDigest: string;
  readonly invocationDigest: string;
  readonly state: 'pending' | 'entered' | 'retiring';
}

function refuse(): never {
  throw new RunAdmissionContractError(
    'The private run changed or still needs its definition. Reopen its details.',
  );
}

function storedJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return refuse();
  }
}

function receipt(row: typeof links.$inferSelect): PrivateRunReceipt {
  const { runId, artifactId, ownerSessionId, sourceDigest, invocationDigest } = row;
  return {
    runId,
    artifactId,
    ownerSessionId,
    sourceDigest,
    invocationDigest,
    state: row.retiring ? 'retiring' : row.enteredRunId === null ? 'pending' : 'entered',
  };
}

function match(on: Db | TxDb, expected: PrivateRunReceipt) {
  const row = on.select().from(links).where(eq(links.runId, expected.runId)).get();
  if (
    !row ||
    row.artifactId !== expected.artifactId ||
    row.ownerSessionId !== expected.ownerSessionId ||
    row.sourceDigest !== expected.sourceDigest ||
    row.invocationDigest !== expected.invocationDigest ||
    receipt(row).state !== expected.state
  )
    refuse();
  return row;
}

const maximumReceipts = 128;
export function createPrivateRunCustody(db: Db, now: () => number = Date.now) {
  return {
    /** Before associating scratch, reserve one exact invocation. A pending
     * receipt remains distinguishable from an unavailable history database. */
    reserve(
      owner: PrivateRunOwner,
      binding: RunPrivateAuthorityBinding,
      definitionJson: string,
      inputs: Readonly<Record<string, unknown>>,
    ): PrivateRunReceipt {
      const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
      if (
        !uuid.test(owner.runId) ||
        !uuid.test(owner.artifactId) ||
        !owner.ownerSessionId ||
        owner.ownerSessionId.length > 128 ||
        /\p{Cc}/u.test(owner.ownerSessionId) ||
        binding.source.kind !== 'private' ||
        !binding.source.storeRoot
      )
        refuse();
      const authority = encodePrivateAuthorityBinding(
        binding,
        definitionJson,
        binding.workspace.path,
      );
      const invocationDigest = privateInvocationDigest(authority, inputs);
      return db.transaction(
        (tx) => {
          if (tx.select({ id: runs.id }).from(runs).where(eq(runs.id, owner.runId)).get()) refuse();
          const chat = tx
            .select({ id: agentSessions.id })
            .from(agentSessions)
            .where(
              and(
                eq(agentSessions.id, owner.ownerSessionId),
                isNull(agentSessions.deletedAt),
                isNull(agentSessions.historyArchiveId),
                eq(agentSessions.workingDir, binding.workspace.path),
              ),
            )
            .get();
          if (!chat) refuse();
          // A retiring receipt still occupies its slot even if scratch has
          // already been removed. Serialize this check with registration.
          if (
            tx
              .select({ runId: links.runId })
              .from(links)
              .where(eq(links.ownerSessionId, owner.ownerSessionId))
              .limit(1)
              .offset(maximumReceipts - 1)
              .get()
          )
            refuse();
          const registered = tx
            .insert(links)
            .values({
              runId: owner.runId,
              artifactId: owner.artifactId,
              ownerSessionId: owner.ownerSessionId,
              sourceDigest: binding.source.digest,
              invocationDigest,
            })
            .onConflictDoNothing()
            .returning()
            .get();
          return registered ? receipt(registered) : refuse();
        },
        { behavior: 'immediate' },
      );
    },

    assertEntered(
      owner: PrivateRunOwner,
      binding: RunPrivateAuthorityBinding,
      definitionJson: string,
    ): void {
      const row = db
        .select({
          link: links,
          authority: runs.privateAuthorityBindingJson,
          version: runs.catalogAdmissionVersion,
          definition: runs.workflowDefinitionSnapshot,
          inputs: runs.inputJson,
        })
        .from(links)
        .innerJoin(runs, eq(links.enteredRunId, runs.id))
        .where(and(eq(links.runId, owner.runId), isNull(runs.deletedAt)))
        .get();
      if (
        !row ||
        row.link.retiring ||
        row.link.ownerSessionId !== owner.ownerSessionId ||
        row.link.artifactId !== owner.artifactId ||
        row.link.sourceDigest !== binding.source.digest ||
        row.version !== CATALOG_ADMISSION_VERSIONS.textData ||
        row.definition !== definitionJson ||
        row.authority !==
          encodePrivateAuthorityBinding(binding, definitionJson, binding.workspace.path) ||
        !row.inputs ||
        row.link.invocationDigest !== privateInvocationDigest(row.authority, storedJson(row.inputs))
      )
        refuse();
    },

    lookup(ownerSessionId: string, runId: string) {
      const row = db
        .select()
        .from(links)
        .where(and(eq(links.ownerSessionId, ownerSessionId), eq(links.runId, runId)))
        .get();
      return row && receipt(row);
    },

    page(ownerSessionId: string) {
      const rows = db
        .select()
        .from(links)
        .where(eq(links.ownerSessionId, ownerSessionId))
        .orderBy(links.runId)
        .limit(maximumReceipts + 1)
        .all();
      return {
        entries: rows.slice(0, maximumReceipts).map(receipt),
        more: rows.length > maximumReceipts,
      };
    },
    pending(ownerSessionId: string): readonly PrivateRunReceipt[] {
      const page = this.page(ownerSessionId);
      if (page.more) refuse();
      return page.entries;
    },

    /** A pending cancellation and first dispatch compete for the same write
     * transaction. An entered run requires durable disposition and settled
     * usage before its last private dependency can be released. */
    async retire(
      expected: PrivateRunReceipt,
      reason: 'cancel-start' | 'delivered' | 'discard-result',
      check: () => void,
    ): Promise<PrivateRunReceipt> {
      check();
      if (db.$client.inTransaction) refuse();
      const revision = databaseRevision(db);
      const unchanged = () => {
        check();
        if (!isDeepStrictEqual(databaseRevision(db), revision)) refuse();
      };
      const observed = match(db, expected);
      const selected = receipt(observed);
      if (
        !['cancel-start', 'delivered', 'discard-result'].includes(reason) ||
        observed.retiring ||
        (reason === 'cancel-start') !== (observed.enteredRunId === null)
      )
        refuse();
      if (
        observed.enteredRunId &&
        (await blockedRunUsage(db, [observed.runId], unchanged)).has(observed.runId)
      )
        refuse();
      return db.transaction(
        (tx) => {
          unchanged();
          const { runId, enteredRunId, invocationDigest } = match(tx, selected);
          const run = tx
            .select({
              version: runs.catalogAdmissionVersion,
              status: runs.status,
              authority: runs.privateAuthorityBindingJson,
              inputs: runs.inputJson,
              removed: runs.deletedAt,
              snapshot: runs.workflowDefinitionSnapshot,
              lease: runLeases.expiresAt,
            })
            .from(runs)
            .leftJoin(runLeases, eq(runLeases.runId, runs.id))
            .where(eq(runs.id, runId))
            .get();
          const time = run?.lease == null ? 0 : now();
          if (!Number.isSafeInteger(time) || time < 0) refuse();
          if (enteredRunId === null) {
            if (run) refuse();
          } else if (
            !run ||
            run.removed !== null ||
            !isArchivableRun(run.status) ||
            run.version !== CATALOG_ADMISSION_VERSIONS.textData ||
            !run.authority ||
            !run.inputs ||
            privateInvocationDigest(run.authority, storedJson(run.inputs)) !== invocationDigest ||
            (run.lease !== null && run.lease > time) ||
            unsettledRunSpend(tx, [runId]).has(runId)
          )
            refuse();
          if (enteredRunId && run?.authority) {
            const binding: unknown = storedJson(run.authority);
            if (
              !binding ||
              typeof binding !== 'object' ||
              !('definitionDigest' in binding) ||
              binding.definitionDigest !==
                createHash('sha256').update(run.snapshot).digest('hex') ||
              !('source' in binding) ||
              !binding.source ||
              typeof binding.source !== 'object' ||
              !('digest' in binding.source) ||
              binding.source.digest !== observed.sourceDigest
            )
              refuse();
            const row = tx
              .select({
                seq: runEvents.seq,
                eventType: runEvents.eventType,
                payloadJson: runEvents.payloadJson,
              })
              .from(runEvents)
              .where(and(eq(runEvents.runId, runId), gt(runEvents.seq, 0)))
              .orderBy(runEvents.seq)
              .limit(1)
              .get();
            const barrier = row && readStoredEventRow(runId, row);
            // The admission append may consume sequence one before failing.
            // Only a direct failure/cancellation may follow the starter in that gap.
            if (
              !(
                row?.seq === 1 &&
                barrier?.type === 'run:admission_contract' &&
                barrier.version === run.version
              ) &&
              !(barrier?.type === 'run:cancelled' && run.status === 'cancelled') &&
              !(barrier?.type === 'run:failed' && run.status === 'failed')
            )
              refuse();
          }
          const retiring = tx
            .update(links)
            .set({ retiring: true })
            .where(eq(links.runId, runId))
            .returning()
            .get();
          return retiring ? receipt(retiring) : refuse();
        },
        { behavior: 'immediate' },
      );
    },

    /** Call only after the checked retirement intent and scratch are gone. */
    finish(expected: PrivateRunReceipt): void {
      db.transaction(
        (tx) => {
          if (!match(tx, expected).retiring) refuse();
          tx.delete(links)
            .where(and(eq(links.runId, expected.runId), eq(links.retiring, true)))
            .run();
        },
        { behavior: 'immediate' },
      );
    },
  };
}
