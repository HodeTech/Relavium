import { checkTitlePublication, type TitleClaim } from './chat-title-accounting.js';
import type { SessionUsageReceipt } from './session-usage-receipt.js';
import { sessionProject } from './session-visibility.js';
import {
  AgentSessionSchema,
  RelaviumError,
  chatName,
  modelChatName,
  type ChatName,
  type LocalChatName,
} from '@relavium/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { withSessionMaintenance } from './session-usage-write.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';
import { isoToEpochMs } from './time.js';
import { verifyDatabaseLocation } from './database-file-identity.js';
import type { Db, TxDb } from './client.js';
import { agentSessions, sessionNames } from './schema.js';

export class ChatNameError extends RelaviumError {
  readonly code = 'chat_name_unavailable';
  constructor(readonly reason: 'stale' | 'unavailable' | 'invalid') {
    super('Chat name unavailable.');
    this.name = 'ChatNameError';
  }
}

type Row = typeof sessionNames.$inferSelect;
export interface SavedChatName {
  readonly revision: number;
  readonly source: Row['source'];
  readonly seed: Row['seed'];
  readonly title?: string;
  readonly clipped: boolean;
  readonly hidden: boolean;
}

interface Owner {
  readonly id: string;
  readonly workingDir: string;
  /** A short local check of the admitted database identity and writer claim. */
  readonly verify: () => boolean;
}

function validate(value: string, comparison: string | null) {
  const checked = chatName(value, (text) => text);
  if (checked?.value !== value || checked.comparison !== comparison)
    throw new ChatNameError('invalid');
  return checked;
}

function readStoredName(on: Db | TxDb, id: string, workingDir: string) {
  const row = on
    .select({
      metadata: sessionNames,
      context: agentSessions.contextJson,
      canonical: sessionProject(),
      seedValue: agentSessions.title,
    })
    .from(agentSessions)
    .leftJoin(sessionNames, eq(sessionNames.sessionId, agentSessions.id))
    .where(
      and(
        eq(agentSessions.id, id),
        eq(agentSessions.workingDir, workingDir),
        isNull(agentSessions.deletedAt),
        isNull(agentSessions.historyArchiveId),
      ),
    )
    .get();
  if (!row) return undefined;
  if (row.canonical !== workingDir) throw new ChatNameError('invalid');
  // A predecessor can still insert an owner after the 0062 backfill.
  // Do not infer a label, title coverage or a pending export choice.
  const data = row.metadata ?? {
    seed: 'legacy' as const,
    source: 'none' as const,
    revision: 0,
    value: null,
    comparison: null,
    clipped: false,
  };
  const verifyNameMetadata = () => {
    if (
      !Number.isSafeInteger(data.revision) ||
      data.revision < 0 ||
      !['pending', 'legacy', 'fixed'].includes(data.seed) ||
      !['none', 'local', 'model', 'user'].includes(data.source) ||
      (data.seed === 'legacy' &&
        (data.source === 'model' || (data.source === 'local' && row.seedValue !== null))) ||
      (data.seed === 'pending' && data.source !== 'user' && data.source !== 'none') ||
      // A non-null fixed seed came from the first retained label. Only an
      // explicit replacement can leave a different display name beside it.
      (data.seed === 'fixed' &&
        row.seedValue !== null &&
        (data.source === 'none' || (data.source === 'local' && data.value !== row.seedValue))) ||
      (data.source === 'none') !== (data.revision === 0) ||
      (data.source === 'none') !== (data.value === null) ||
      (data.clipped && data.source !== 'local') ||
      (data.value === null && data.comparison !== null)
    )
      throw new ChatNameError('invalid');
  };
  verifyNameMetadata();
  if (data.value !== null) validate(data.value, data.comparison);
  // A renamed session no longer has the original comparison alongside its seed.
  if (data.seed === 'fixed' && row.seedValue !== null && data.source !== 'local') {
    if (typeof row.seedValue !== 'string' || row.seedValue.length > 256)
      throw new ChatNameError('invalid');
    validate(row.seedValue, row.seedValue.normalize('NFKC'));
  }
  const verifyWorkspace = () => {
    try {
      const context: unknown = JSON.parse(row.context);
      if (AgentSessionSchema.shape.context.parse(context).workingDir !== workingDir)
        throw new ChatNameError('invalid');
    } catch {
      throw new ChatNameError('invalid');
    }
  };
  verifyWorkspace();
  // An older writer can choose a first export title while the current name
  // is pending. Never promote it to a display name or displace a user edit.
  const inherited = data.seed === 'pending' && row.seedValue !== null;
  const name: SavedChatName = {
    seed: inherited ? 'legacy' : data.seed,
    source: data.source,
    revision: data.revision,
    clipped: data.clipped,
    hidden: inherited || (data.seed === 'legacy' && row.seedValue !== null),
    ...(data.value === null ? {} : { title: data.value }),
  };
  return { name, inherited };
}

function read(on: Db | TxDb, id: string, workingDir: string) {
  return readStoredName(on, id, workingDir)?.name;
}

/** Fold a predecessor's choice into the existing owner only inside its
 * write transaction. Leave its generation, revision and accounting intact. */
function readForWrite(tx: TxDb, id: string, workingDir: string) {
  const stored = readStoredName(tx, id, workingDir);
  if (!stored) throw new ChatNameError('unavailable');
  if (stored.inherited) update(tx, id, { ...stored.name, seed: 'pending' }, { seed: 'legacy' });
  return stored.name;
}

/** Only the synchronous BEGIN IMMEDIATE for a manual edit may skip waiting.
 * Restore the shared connection before any owner callback, or on failed admission. */
function tryRename<T>(db: Db, write: (tx: TxDb) => T): T {
  const client = db.$client;
  const timeout: unknown = client.pragma('busy_timeout', { simple: true });
  if (typeof timeout !== 'number' || !Number.isSafeInteger(timeout) || timeout < 0)
    throw new ChatNameError('unavailable');
  let restored = false;
  const restore = () => {
    client.pragma('busy_timeout = ' + String(timeout));
    restored = true;
  };
  try {
    client.pragma('busy_timeout = 0');
    return db.transaction(
      (tx) => {
        restore();
        return write(tx);
      },
      { behavior: 'immediate' },
    );
  } finally {
    if (!restored) restore();
  }
}

function guarded<T>(
  db: Db,
  owner: Owner,
  change: (tx: TxDb, previous: SavedChatName) => T,
  admission: 'wait' | 'no-wait' = 'wait',
): T {
  if (db.$client.inTransaction) throw new ChatNameError('unavailable');
  const write = (tx: TxDb) => {
    if (!verifyDatabaseLocation(db) || !owner.verify()) throw new ChatNameError('unavailable');
    const previous = readForWrite(tx, owner.id, owner.workingDir);
    const result = change(tx, previous);
    if (!owner.verify() || !verifyDatabaseLocation(db)) throw new ChatNameError('unavailable');
    return result;
  };
  return admission === 'no-wait'
    ? tryRename(db, write)
    : db.transaction(write, { behavior: 'immediate' });
}

function hasLegacyName(tx: TxDb, id: string) {
  return !!tx
    .select({ id: sessionNames.sessionId })
    .from(sessionNames)
    .where(and(eq(sessionNames.sessionId, id), eq(sessionNames.seed, 'legacy')))
    .get();
}

function update(tx: TxDb, id: string, before: SavedChatName, fields: Partial<Row>) {
  // A first edit materializes an implicit legacy name under this same
  // writer lock. The guarded update below still requires the exact revision.
  if (before.seed === 'legacy' && before.revision === 0 && !hasLegacyName(tx, id))
    tx.insert(sessionNames).values({ sessionId: id }).run();
  if (
    tx
      .update(sessionNames)
      .set(fields)
      .where(
        and(
          eq(sessionNames.sessionId, id),
          eq(sessionNames.revision, before.revision),
          eq(sessionNames.seed, before.seed),
        ),
      )
      .run().changes !== 1
  )
    throw new ChatNameError('stale');
}

export function createChatNameStore(db: Db) {
  return {
    read: (id: string, workingDir: string) => read(db, id, workingDir),
    rename: (opts: Owner & { readonly name: ChatName; readonly expectedRevision: number }) => {
      const checked = validate(opts.name.value, opts.name.comparison);
      return guarded(
        db,
        opts,
        (tx, before) => {
          if (opts.expectedRevision !== before.revision) throw new ChatNameError('stale');
          if (before.source === 'user' && before.title === checked.value) return false;
          update(tx, opts.id, before, {
            ...checked,
            source: 'user',
            clipped: false,
            revision: before.revision + 1,
          });
          return true;
        },
        'no-wait',
      );
    },
    publishTitle: (
      opts: Owner & {
        readonly name: ChatName;
        readonly claim: TitleClaim;
        readonly identity: SessionUsageReceipt;
        readonly excerpt: string;
      },
    ) => {
      const { name, claim, identity } = opts;
      const checked = modelChatName(name.value, opts.excerpt, (s) => s);
      if (
        !checked ||
        checked.comparison !== name.comparison ||
        checked.value !== name.value ||
        claim.purpose !== 'automatic' ||
        claim.workingDir !== opts.workingDir ||
        identity.sessionId !== opts.id ||
        db.$client.pragma('busy_timeout', { simple: true }) !== 0
      )
        throw new ChatNameError('invalid');
      return guarded(db, opts, (tx, before) => {
        checkTitlePublication(tx, identity, claim);
        if (
          before.seed !== 'fixed' ||
          before.revision !== claim.expectedRevision ||
          (before.source !== 'none' && before.source !== 'local')
        )
          throw new ChatNameError('stale');
        update(tx, opts.id, before, {
          ...checked,
          source: 'model',
          clipped: false,
          revision: before.revision + 1,
        });
        return true;
      });
    },
    /** A preview does not call this. The reviewed export must still own its session. */
    fixFallback: (owner: Owner) =>
      guarded(db, owner, (tx, before) => {
        if (before.seed !== 'pending') throw new ChatNameError('stale');
        update(tx, owner.id, before, { seed: 'fixed' });
      }),
  };
}

/** Within the same transaction as creation, prior to any retained exchange. */
export function initializeChatName(
  tx: TxDb,
  id: string,
  hasSeed: boolean,
  titleGeneration?: string,
) {
  const inserted = tx
    .insert(sessionNames)
    .values({
      sessionId: id,
      seed: hasSeed ? 'legacy' : 'pending',
      titleGeneration: titleGeneration ?? null,
    })
    .run();
  if (inserted.changes !== 1) throw new ChatNameError('unavailable');
}

/** Part of writeTurn. Only the first retained user exchange decides the export seed. */
export function retainChatName(
  tx: TxDb,
  id: string,
  workingDir: string,
  local: LocalChatName | undefined,
) {
  const before = readForWrite(tx, id, workingDir);
  const lock = before.seed === 'pending';
  if (!lock && (!local || before.source !== 'none' || before.hidden)) return;
  const checked = local && validate(local.value, local.comparison);
  const assign = checked && before.source === 'none';
  if (lock && checked) {
    if (
      tx
        .update(agentSessions)
        .set({ title: checked.value })
        .where(
          and(
            eq(agentSessions.id, id),
            isNull(agentSessions.title),
            isNull(agentSessions.deletedAt),
          ),
        )
        .run().changes !== 1
    )
      throw new ChatNameError('stale');
  }
  update(tx, id, before, {
    ...(lock ? { seed: 'fixed' as const } : {}),
    ...(assign
      ? {
          ...checked,
          source: 'local' as const,
          revision: before.revision + 1,
          clipped: local.clipped,
        }
      : {}),
  });
}

/** The mutation revision covers every transcript and session business write (ADR-0104).
 * A display rename deliberately leaves it unchanged. Bind a review to this store as well. */
interface ExportSource {
  readonly store: symbol;
  readonly id: string;
  readonly workingDir: string;
  readonly revision: number;
  readonly seed: Row['seed'];
  readonly hidden: boolean;
}

interface ExportPublication {
  readonly source: ExportSource;
  readonly verify: (() => boolean) | undefined;
}

export function createSessionExportStore(db: Db) {
  const store = Symbol('session export');
  // Only an isolated in-memory connection can have no external writer claim.
  const isolated = () => db.$client.memory;
  function snapshot(tx: TxDb, id: string): ExportSource | undefined {
    const row = tx
      .select({
        workingDir: agentSessions.workingDir,
        revision: agentSessions.usageMutationRevision,
      })
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.id, id),
          isNull(agentSessions.deletedAt),
          isNull(agentSessions.historyArchiveId),
        ),
      )
      .get();
    if (!row) return undefined;
    if (!row.workingDir || !Number.isSafeInteger(row.revision) || row.revision < 0)
      throw new ChatNameError('invalid');
    const name = read(tx, id, row.workingDir);
    if (!name) throw new ChatNameError('unavailable');
    return {
      store,
      id,
      workingDir: row.workingDir,
      revision: row.revision,
      seed: name.seed,
      hidden: name.hidden,
    };
  }
  function check(tx: TxDb, { source, verify = isolated }: ExportPublication) {
    const now = snapshot(tx, source.id);
    if (
      !now ||
      source.store !== store ||
      source.workingDir !== now.workingDir ||
      source.revision !== now.revision ||
      source.seed !== now.seed ||
      source.hidden !== now.hidden ||
      !verifyDatabaseLocation(db) ||
      !verify()
    )
      throw new ChatNameError('stale');
  }
  return {
    readExport: (id: string) => {
      if (!verifyDatabaseLocation(db)) throw new ChatNameError('unavailable');
      return db.transaction((tx) => snapshot(tx, id));
    },
    /** No transcript reads or file writes under this transaction. Already fixed exports may be read-only. */
    authorizeExport: (publication: ExportPublication): ExportSource => {
      if (db.$client.inTransaction) throw new ChatNameError('unavailable');
      const { source, verify = isolated } = publication;
      if (source.seed !== 'pending') {
        const fixed = db.transaction((tx) => {
          check(tx, publication);
          return source.seed !== 'legacy' || hasLegacyName(tx, source.id);
        });
        if (fixed) return source;
      }
      const lock = () =>
        guarded(db, { id: source.id, workingDir: source.workingDir, verify }, (tx, before) => {
          check(tx, publication);
          // A predecessor-created session may have no physical name yet.
          // Materialize the legacy choice so session_seed_fixed protects it.
          update(tx, source.id, before, { seed: before.seed === 'legacy' ? 'legacy' : 'fixed' });
        });
      if (hasOwnedClient(db)) withOwnedSqlite(lock);
      else lock();
      return source.seed === 'legacy' ? source : { ...source, seed: 'fixed' };
    },
    /** Shell provenance only. A writer losing a race after file placement must never replay that placement. */
    markExported: (
      publication: ExportPublication & { readonly path: string; readonly at: string },
    ) => {
      const { source, verify = isolated, path, at } = publication;
      if (source.seed === 'pending') throw new ChatNameError('stale');
      const exportedWorkflowPath = AgentSessionSchema.shape.exportedWorkflowPath
        .unwrap()
        .parse(path);
      const updatedAt = isoToEpochMs(AgentSessionSchema.shape.updatedAt.parse(at));
      const write = () =>
        withSessionMaintenance(db, [source.id], (tx) => {
          check(tx, publication);
          const result = tx
            .update(agentSessions)
            .set({ status: 'exported', exportedWorkflowPath, updatedAt })
            .where(
              and(
                eq(agentSessions.id, source.id),
                eq(agentSessions.usageMutationRevision, source.revision),
                eq(agentSessions.workingDir, source.workingDir),
                isNull(agentSessions.deletedAt),
                isNull(agentSessions.historyArchiveId),
              ),
            )
            .run();
          if (result.changes !== 1 || !verify() || !verifyDatabaseLocation(db))
            throw new ChatNameError('stale');
        });
      if (hasOwnedClient(db)) withOwnedSqlite(write);
      else write();
    },
  };
}
