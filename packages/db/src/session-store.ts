import { displayName, displayNameColumns } from './session-display-name.js';
import {
  RelaviumError,
  AgentSessionSchema,
  canonicalJson,
  SessionMessageSchema,
  SessionMessageMetaSchema,
  StopReasonSchema,
  type AgentSessionRecord,
  type LocalChatName,
  type UsageCoverage,
  type UsageInvocation,
  type SessionMessage,
  type SessionToolCallPart,
} from '@relavium/shared';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';

import {
  requireVisibleSession,
  visibleSession,
  SessionUnavailableError,
} from './session-visibility.js';
import type { Db } from './client.js';
import { visitSessionSummaries, type SummaryVisitor } from './session-summaries.js';
import {
  countSessionsInDirectory,
  listSessionPage,
  scopedWorkingDir,
  type SessionPage,
  type SessionPageOptions,
} from './session-discovery.js';
import {
  hasTitleReceipt,
  completeSessionUsageInvocation,
  settlementGuard,
  type SessionUsageReceipt,
} from './session-usage-receipt.js';
import { titleSubtotals, type TitleSubtotals } from './chat-title-accounting.js';
import { workerContributions } from './session-child-usage.js';
import { readSessionCoverage, type SessionUsageSnapshot } from './session-usage-read.js';
import { withBusyRetry } from './retry.js';
import { acknowledgeRouteSessionCost } from './route-spend-store.js';
import { maintainSession } from './model-selection-store.js';
import { withSessionMaintenance, withSessionUsageWrite } from './session-usage-write.js';
import {
  applyActiveContext,
  SessionActiveContextError,
  type SessionActiveContextCommit,
} from './active-context.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';
import { createSessionExportStore, initializeChatName, retainChatName } from './chat-name-store.js';
import {
  sessionNames,
  agentSessions,
  sessionMessages,
  type AgentSessionRow,
  type NewAgentSessionRow,
  type NewSessionMessageRow,
  type SessionMessageRow,
  sessionCosts,
} from './schema.js';
import { epochMsToIso, isoToEpochMs } from './time.js';
import {
  reserveSessionEffectTurnKey,
  reserveOneShotSessionEffectTurnKey,
} from './session-effect-turns.js';

/**
 * Session persistence (workstream **1.X**) — the directly-stored, append-only transcript layer over the
 * `agent_sessions` + `session_messages` tables (database-schema.md, agent-session-spec.md). A session is
 * **not** event-sourced (ADR-0003 governs *runs*); its row + ordered messages ARE the durable record.
 *
 * The mappers are the single **domain ↔ row** translation point, and the single **validation boundary**:
 * every value is parsed against its `@relavium/shared` schema on the way in (write) and out (read), so a
 * malformed transcript can neither be persisted nor returned, and the reasoning `signature` / inline media
 * the session-only content union forbids stay structurally impossible end to end (ADR-0030/0031). Timestamps
 * are ISO-8601 in the domain and epoch-millisecond `INTEGER`s in storage — converted only here, at the edge.
 *
 * `SessionMessage.content` (a `SessionContentPart[]`) is the canonical body, stored as JSON in
 * `content_parts`; the other scalar columns (`content` text projection, `tool_calls`, `tool_call_id`,
 * `name`, `finish_reason`) are **optional denormalized metadata** supplied via
 * {@link SessionMessageMeta} — NULL when the durable parts array is the sole source of a row. Every supplied metadata projection is
 * validated and joined back to that canonical body on write AND read (ADR-0095).
 *
 * This package is host-facing (it uses `better-sqlite3`); the platform-free engine never imports it. The
 * desktop / CLI open `history.db` and wire this store — the desktop with SQLCipher (ADR-0005), the CLI
 * unencrypted, guarded by `0600`/`0700` OS permissions (ADR-0050); the per-turn `AgentSession`→store wiring
 * + cross-restart resume are the later sub-spine (1.Y / 1.AA).
 */

/**
 * Optional denormalized metadata for a `session_messages` row that is **not** part of the canonical
 * {@link SessionMessage} transcript: a matching text projection (display/search), session-only structural
 * tool_calls, the matching tool_call_id/name, and a fixed finish_reason. All optional — the durable `content_parts` array is the source of truth for the body.
 */
export interface SessionMessageMeta {
  readonly content?: string;
  readonly toolCalls?: readonly SessionToolCallPart[];
  readonly toolCallId?: string;
  readonly name?: string;
  readonly finishReason?: string;
  readonly userDisplayText?: string;
}

export class SessionMessageBoundaryError extends RelaviumError {
  readonly code: 'message_invalid' | 'metadata_invalid';
  constructor(code: 'message_invalid' | 'metadata_invalid') {
    // Unknown property names and JSON syntax diagnostics can themselves contain tool content. Refusal
    // therefore exposes a fixed code, never the untrusted value, its property names or a raw Zod cause.
    super('session message refused at the persistence boundary');
    this.name = 'SessionMessageBoundaryError';
    this.code = code;
  }
}

function validDisplaySelection(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 500) return false;
  const sequences: readonly unknown[] = value;
  return (
    new Set(sequences).size === sequences.length &&
    sequences.every(
      (sequence) => typeof sequence === 'number' && Number.isSafeInteger(sequence) && sequence >= 0,
    )
  );
}

function validateSessionMessage(value: unknown): SessionMessage {
  const parsed = SessionMessageSchema.safeParse(value);
  if (!parsed.success) throw new SessionMessageBoundaryError('message_invalid');
  return parsed.data;
}

function validateMessageMeta(message: SessionMessage, value: unknown): SessionMessageMeta {
  const parsed = SessionMessageMetaSchema.safeParse(value);
  if (!parsed.success) throw new SessionMessageBoundaryError('metadata_invalid');
  const meta = parsed.data;
  if (meta.userDisplayText !== undefined && message.role !== 'user')
    throw new SessionMessageBoundaryError('metadata_invalid');
  const calls = message.content.filter((part) => part.type === 'tool_call');
  const results = message.content.filter((part) => part.type === 'tool_result');
  const text = message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');
  if (
    (meta.content !== undefined && meta.content !== text) ||
    (meta.toolCalls !== undefined && canonicalJson(meta.toolCalls) !== canonicalJson(calls)) ||
    (meta.name !== undefined && (calls.length !== 1 || meta.name !== calls[0]?.name)) ||
    (meta.toolCallId !== undefined &&
      (results.length !== 1 || meta.toolCallId !== results[0]?.toolCallId)) ||
    (meta.finishReason !== undefined && message.role !== 'assistant')
  )
    throw new SessionMessageBoundaryError('metadata_invalid');
  return {
    ...(meta.content === undefined ? {} : { content: meta.content }),
    ...(meta.toolCalls === undefined ? {} : { toolCalls: meta.toolCalls }),
    ...(meta.toolCallId === undefined ? {} : { toolCallId: meta.toolCallId }),
    ...(meta.name === undefined ? {} : { name: meta.name }),
    ...(meta.finishReason === undefined ? {} : { finishReason: meta.finishReason }),
    ...(meta.userDisplayText === undefined ? {} : { userDisplayText: meta.userDisplayText }),
  };
}

function messageJson(text: string, code: 'message_invalid' | 'metadata_invalid'): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SessionMessageBoundaryError(code);
  }
}

/** Map a validated {@link AgentSessionRecord} to an `agent_sessions` insert row (validates on the way in). */
export function toAgentSessionRow(record: AgentSessionRecord): NewAgentSessionRow {
  const s = AgentSessionSchema.parse(record);
  return {
    id: s.id,
    agentId: s.agentId ?? null,
    agentSlug: s.agentSlug,
    agentSnapshot: s.agentSnapshot === undefined ? null : JSON.stringify(s.agentSnapshot),
    title: s.title ?? null,
    modelId: s.modelId ?? null,
    // Denormalized out of context_json for indexing; context_json stays authoritative.
    workingDir: s.context.workingDir,
    gitRef: s.context.gitRef ?? null,
    fsScopeTier: s.context.fsScopeTier,
    status: s.status,
    contextJson: JSON.stringify(s.context),
    totalInputTokens: s.totalInputTokens,
    totalOutputTokens: s.totalOutputTokens,
    totalCostMicrocents: s.totalCostMicrocents,
    totalConservativeMicrocents: s.totalConservativeMicrocents,
    exportedWorkflowPath: s.exportedWorkflowPath ?? null,
    deletedAt: s.deletedAt === undefined ? null : isoToEpochMs(s.deletedAt),
    createdAt: isoToEpochMs(s.createdAt),
    updatedAt: isoToEpochMs(s.updatedAt),
  };
}

type ListedSession = AgentSessionRecord & { readonly titleClipped?: true };

function listedSession(
  row: AgentSessionRow & {
    readonly nameComparison: string | null;
    readonly nameClipped: boolean | null;
  },
): ListedSession {
  const title = displayName(row);
  const session = fromAgentSessionRow({ ...row, title });
  return title !== null && row.nameClipped ? { ...session, titleClipped: true } : session;
}

/**
 * Reconstruct an {@link AgentSessionRecord} from a row. The Zod parse validates **schema-level** integrity
 * (a wrong type / out-of-set enum is rejected with a typed `ZodError`); a non-JSON byte-corruption in a JSON
 * column surfaces earlier as a thrown `SyntaxError` from `JSON.parse` — it aborts the read, never silently
 * returned. Either way a corrupt row cannot yield an invalid record.
 */
export function fromAgentSessionRow(row: AgentSessionRow): AgentSessionRecord {
  // Optional columns spread in only when present (NULL → omitted, honoring exactOptionalPropertyTypes). The
  // `=== null ? {} : {…}` form keeps the test non-negated (sonarjs/no-negated-condition) — type-identical.
  const candidate = {
    id: row.id,
    agentSlug: row.agentSlug,
    ...(row.agentId === null ? {} : { agentId: row.agentId }),
    ...(row.agentSnapshot === null
      ? {}
      : { agentSnapshot: JSON.parse(row.agentSnapshot) as unknown }),
    ...(row.title === null ? {} : { title: row.title }),
    ...(row.modelId === null ? {} : { modelId: row.modelId }),
    context: JSON.parse(row.contextJson) as unknown,
    status: row.status,
    totalInputTokens: row.totalInputTokens,
    totalOutputTokens: row.totalOutputTokens,
    totalCostMicrocents: row.totalCostMicrocents,
    totalConservativeMicrocents: row.totalConservativeMicrocents,
    ...(row.exportedWorkflowPath === null
      ? {}
      : { exportedWorkflowPath: row.exportedWorkflowPath }),
    createdAt: epochMsToIso(row.createdAt),
    updatedAt: epochMsToIso(row.updatedAt),
    ...(row.deletedAt === null ? {} : { deletedAt: epochMsToIso(row.deletedAt) }),
  };
  return AgentSessionSchema.parse(candidate);
}

/**
 * The MUTABLE `agent_sessions` columns of a record — what an update may SET. Shared by `updateSession` and the
 * atomic `writeTurn` so the two can never disagree about what a flush is allowed to touch.
 *
 * `created_at` is frozen at creation, so it (and the `id` WHERE-key) are dropped from the SET payload —
 * an update overwrites only the mutable columns (status, context, exportedWorkflowPath, deletedAt,
 * updatedAt, …), never the creation timestamp, regardless of what the caller passes.
 *
 * `title` is an export identity owned by first publication (ADR-0243).
 * Rename through the name store. Never publish a stale title on a routine flush.
 *
 * `total_cost_microcents` is ALSO dropped (ADR-0070 §2): it has exactly ONE writer, `recordSessionCost`, which
 * bumps it ADDITIVELY in the same transaction as the `session_costs` row. It used to be SET blindly here from
 * whatever cumulative the caller happened to hold — from four persister call sites and from `chat-export` — so
 * any writer with a stale in-memory total (two `chat-resume` processes on one sessionId; a late flush landing
 * after a cost write) would permanently break `SUM(session_costs) == total_cost_microcents`. A single owner is
 * what makes the invariant a property of the code rather than a hope about call ordering.
 */
function mutableSessionColumns(record: AgentSessionRecord): Partial<NewAgentSessionRow> {
  const mutable: Partial<NewAgentSessionRow> = { ...toAgentSessionRow(record) };
  delete mutable.id;
  delete mutable.title;
  delete mutable.createdAt;
  delete mutable.totalCostMicrocents;
  // ADR-0074 §4: the conservative total has exactly ONE writer too — `recordSessionConservativeCommitment`,
  // which bumps it additively in the same transaction as its `session_costs` row. Letting a session flush SET it
  // from an in-memory record would clobber a concurrent commitment, which is precisely the race the realized
  // total's single-writer rule already defends against.
  delete mutable.totalConservativeMicrocents;
  // ADR-0098: not part of AgentSessionRecord/toAgentSessionRow at all; only the allocator writes this mark.
  delete mutable.effectTurnHighWater;
  // A record that does not CARRY one of these optional columns says nothing about it, so the UPDATE leaves the stored
  // value alone. `toAgentSessionRow` maps "absent" to NULL (right for an INSERT), and the persister's row carries none
  // of them: without this, every flush after a resume erased `chat export`'s workflow path, the agent link, and a
  // soft-delete mark. A record that carries a value still sets it (that is how `chat export` records its path); a
  // column can therefore no longer be cleared by omission, only overwritten.
  if (mutable.agentId === null) delete mutable.agentId;
  if (mutable.exportedWorkflowPath === null) delete mutable.exportedWorkflowPath;
  if (mutable.deletedAt === null) delete mutable.deletedAt;
  return mutable;
}

/** Map a validated {@link SessionMessage} (+ optional denormalized {@link SessionMessageMeta}) to a row. */
export function toSessionMessageRow(
  message: SessionMessage,
  meta: SessionMessageMeta = {},
): NewSessionMessageRow {
  const m = validateSessionMessage(message);
  const validatedMeta = validateMessageMeta(m, meta);
  return {
    id: m.id,
    sessionId: m.sessionId,
    sequenceNumber: m.sequenceNumber,
    role: m.role,
    content: validatedMeta.content ?? null,
    // The canonical durable body — the source of truth round-tripped by fromSessionMessageRow.
    contentParts: JSON.stringify(m.content),
    toolCalls:
      validatedMeta.toolCalls === undefined ? null : JSON.stringify(validatedMeta.toolCalls),
    toolCallId: validatedMeta.toolCallId ?? null,
    name: validatedMeta.name ?? null,
    finishReason: validatedMeta.finishReason ?? null,
    userDisplayText: validatedMeta.userDisplayText ?? null,
    modelId: m.modelId ?? null,
    // ADR-0062 boundary marker: NULL for every normal row; the durable boundary for a compaction/trim marker.
    compactionDroppedThroughSequence: m.compaction?.droppedThroughSequence ?? null,
    // ADR-0119: NULL for every row but an interruption row; the closed reason (+ the closed code for 'failed').
    interruptionReason: m.interruption?.reason ?? null,
    interruptionCode: m.interruption?.code ?? null,
    responseRequested: m.interruption?.responseLimit?.requested ?? null,
    responseAllowed: m.interruption?.responseLimit?.allowed ?? null,
    // ADR-0148 §6: NULL for every row but a record row; the closed kind and the fields of that kind, each in its own column.
    recordKind: m.record?.kind ?? null,
    recordFrom: m.record?.kind === 'mode_change' ? m.record.from : null,
    recordTo: m.record?.kind === 'mode_change' ? m.record.to : null,
    recordMicrocents: m.record?.kind === 'cost_release' ? m.record.microcents : null,
    createdAt: isoToEpochMs(m.timestamp),
  };
}

/**
 * The record of a row as the strict schema will judge it (ADR-0148 §6): every record column that holds a value is carried, so a value the
 * kind does not own (an amount on a mode change, a mode on a release) is REFUSED by the strict schema rather than dropped on read. A row with
 * fields and no kind is refused here: it is the one half-set shape that would otherwise vanish without a signal.
 */
function recordOf(
  row: Pick<SessionMessageRow, 'recordKind' | 'recordFrom' | 'recordTo' | 'recordMicrocents'>,
): { readonly record?: Record<string, unknown> } {
  if (row.recordKind === null) {
    if (row.recordFrom !== null || row.recordTo !== null || row.recordMicrocents !== null)
      throw new SessionMessageBoundaryError('message_invalid');
    return {};
  }
  return {
    record: {
      kind: row.recordKind,
      ...(row.recordFrom === null ? {} : { from: row.recordFrom }),
      ...(row.recordTo === null ? {} : { to: row.recordTo }),
      ...(row.recordMicrocents === null ? {} : { microcents: row.recordMicrocents }),
    },
  };
}

/**
 * Reconstruct a {@link SessionMessage} from a row. The Zod parse validates **schema-level** integrity — and
 * is the read-side guarantee that a base64/inline-media or signature-bearing `content_parts` (one that
 * slipped past the write path) can never be returned (ADR-0030/0031/0095). Invalid content or metadata
 * aborts the read with a fixed SessionMessageBoundaryError, including malformed JSON whose native parser
 * diagnostic could otherwise contain sensitive content.
 */
export function fromSessionMessageRow(
  row: Omit<SessionMessageRow, 'userDisplayText'>,
): SessionMessage {
  // The interruption object is built only with a reason. Refuse stray fields before they disappear.
  if (
    row.interruptionReason === null &&
    (row.interruptionCode !== null ||
      row.responseRequested !== null ||
      row.responseAllowed !== null)
  )
    throw new SessionMessageBoundaryError('message_invalid');
  const candidate = {
    id: row.id,
    sessionId: row.sessionId,
    sequenceNumber: row.sequenceNumber,
    role: row.role,
    content: row.contentParts === null ? [] : messageJson(row.contentParts, 'message_invalid'),
    ...(row.modelId === null ? {} : { modelId: row.modelId }),
    ...(row.compactionDroppedThroughSequence === null
      ? {}
      : { compaction: { droppedThroughSequence: row.compactionDroppedThroughSequence } }),
    // ADR-0119: re-validated by the schema below; a stored value outside the closed sets cannot be reloaded.
    ...(row.interruptionReason === null
      ? {}
      : {
          interruption: {
            reason: row.interruptionReason,
            ...(row.responseRequested === null && row.responseAllowed === null
              ? {}
              : {
                  responseLimit: { requested: row.responseRequested, allowed: row.responseAllowed },
                }),
            ...(row.interruptionCode === null ? {} : { code: row.interruptionCode }),
          },
        }),
    // ADR-0148 §6: re-validated by the schema below (closed kinds, closed modes, a non-negative integer, a system row with no content).
    ...recordOf(row),
    timestamp: epochMsToIso(row.createdAt),
  };
  const message = validateSessionMessage(candidate);
  validateMessageMeta(message, {
    ...(row.content === null ? {} : { content: row.content }),
    ...(row.toolCalls === null
      ? {}
      : { toolCalls: messageJson(row.toolCalls, 'metadata_invalid') }),
    ...(row.toolCallId === null ? {} : { toolCallId: row.toolCallId }),
    ...(row.name === null ? {} : { name: row.name }),
    ...(row.finishReason === null ? {} : { finishReason: row.finishReason }),
  });
  return message;
}

/**
 * Persist + reload an agent session and its append-only transcript. Synchronous (better-sqlite3); the
 * caller supplies fully-formed records (ids + ISO timestamps) — the store owns neither id generation nor
 * the clock, mirroring how the engine takes them from its host.
 */
/**
 * The DISPLAY LABEL migration 0009 writes into the `model` column of a legacy session's aggregate row (ADR-0070 §4) —
 * one row carrying the whole pre-2.6.C total, because the per-attempt increments that would have split it were never
 * kept. The CANONICAL home of the string (CLAUDE.md rule 8).
 *
 * It is a label, NOT an identity: `SessionCostRow.isLegacy` is what identifies the row, and that is the flag every
 * consumer must branch on. Reserving a model string was considered and REJECTED — `model` holds the raw provider id
 * exactly because a custom or self-hosted model may be named anything, so "no real id looks like this one" is the
 * assumption the table exists to refuse. A user whose custom model is literally named `(pre-2.6.C)` gets their own,
 * correctly-attributed row; the flag keeps the two apart in the unique index.
 */
export const LEGACY_COST_SENTINEL = '(pre-2.6.C)';

/** One `cost:updated` egress, as the store folds it (ADR-0070 §2). */
export interface SessionCostEntry {
  readonly usageReceipt?: SessionUsageReceipt;
  /** Original receipt of a blocking inline run. The session has its own usage identity. */
  readonly inlineUsageInvocation?: UsageInvocation;
  /** Native separate-endpoint authored-volume accounting is independently complete. */
  readonly accountingBasis?: 'native_media';
  /** A fresh id from the host's `uuid()` — the pattern every other store write uses. It is DISCARDED on the common
   *  path: the conflict target is the `(session_id, model)` unique index, never the PK, so a repeat egress of the
   *  same model folds into the existing row and this id is never stored. */
  readonly id: string;
  readonly sessionId: string;
  /** The RAW provider model string from the event — the attribution KEY (never the catalog UUID; see the schema). */
  readonly model: string;
  /** The catalog id, when the model is catalogued. A join column for enrichment; NEVER the key. */
  readonly modelCatalogId?: string | undefined;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  /** The PER-ATTEMPT increment — never a running cumulative. The store adds it to both sides of the invariant. */
  readonly costMicrocents: number;
  /** `false` when the model could not be priced: the egress still spent real tokens, but `costMicrocents` is 0. A
   *  COUNTER on the row, not a boolean, because 2.6.Q can price a model mid-session (ADR-0070 §6). */
  readonly priced: boolean;
  readonly ts: number;
}

/**
 * One conservative budget commitment to persist for a session (ADR-0074 §2/§4).
 *
 * Deliberately a SEPARATE entry type from {@link SessionCostEntry}, not a flag on it: a commitment carries no
 * tokens, no call, and no realized charge. It is money the provider MAY already have billed for an attempt that
 * returned no trustworthy usage — an estimate that must consume cap capacity across a resume without ever
 * inflating a reported cost.
 */
export interface SessionConservativeEntry {
  /** A fresh `uuid()`; DISCARDED on the common path — the conflict target is the `(session, model)` unique index. */
  readonly id: string;
  readonly sessionId: string;
  /** The RAW provider model string — the SAME attribution key the realized row uses, so the two stay joinable. */
  readonly model: string;
  readonly modelCatalogId?: string | undefined;
  /** The PER-COMMITMENT increment, never a running cumulative — the store adds it to both the row and the total. */
  readonly estimateMicrocents: number;
  readonly ts: number;
}

/** A per-`(session, model)` row of the durable money attribution. */
export interface SessionCostRow {
  readonly model: string;
  readonly modelCatalogId: string | undefined;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Cache totals above the safe integer range are reported as overflow in the CLI. */
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costMicrocents: number;
  /**
   * ADR-0074 §4's per-model CONSERVATIVE attribution — an estimate the provider may already have billed, kept
   * strictly apart from {@link costMicrocents}. A surface renders it as *estimated, possibly billed*, never as
   * spend, and never adds the two together into one figure.
   */
  readonly conservativeMicrocents: number;
  /** Every `cost:updated` folded into this row — priced or not. {@link unpricedCalls} is a SUBSET of it. */
  readonly callCount: number;
  /** Of `callCount`, how many could not be priced. `> 0` ⇒ a free-LOOKING row is not a free model. */
  readonly unpricedCalls: number;
  /**
   * The 0009 backfill's aggregate for a pre-2.6.C session (ADR-0070 §4): a real total with no breakdown behind it.
   *
   * Consumers branch on THIS, never on {@link LEGACY_COST_SENTINEL} — the sentinel is the row's display label, not
   * its identity. `model` holds the raw provider id precisely because a custom model may be named anything, so no
   * string can be reserved against collision; the flag is in the unique index instead, which is what makes a real
   * egress structurally unable to fold into this row.
   */
  readonly isLegacy: boolean;
}

/**
 * Where a record row written inside another store transaction goes (ADR-0148 §6): its id, its `sequenceNumber` and its timestamp. The
 * sequence is reserved by the session's ONE sequence owner (the CLI persister) and not computed here: a row numbered by anyone else
 * collides with that owner's next turn on the `(session_id, sequence_number)` unique index.
 */
export interface SessionRecordSlot {
  readonly id: string;
  readonly sequenceNumber: number;
  /** ISO-8601, as every {@link SessionMessage.timestamp}. */
  readonly timestamp: string;
}

/** One atomic turn write: the messages to append (in order) plus the session row to flush. */
export interface SessionTurnWrite {
  readonly localName?: LocalChatName;
  readonly selectionRevision?: number;
  /** Transcript rows to append, in ascending `sequenceNumber` order. May be empty (a row-less flush). */
  readonly messages: readonly {
    readonly message: SessionMessage;
    readonly meta?: SessionMessageMeta;
  }[];
  /** Flush mutable fields in the same transaction. The title is ignored.
   * Omit the row to append without touching it. */
  readonly session?: AgentSessionRecord;
  readonly activeContext?: SessionActiveContextCommit;
}

export interface SessionStore extends ReturnType<typeof createSessionExportStore> {
  /**
   * Single-writer durable effect identity; independent of transcript projection and max_turns.
   * Owns its outer commit and refuses transaction_active if called inside any open transaction.
   */
  reserveEffectTurnKey: (sessionId: string, selectionRevision?: number) => number;
  /** Fresh, already-tombstoned bookkeeping only; no one-shot transcript is persisted. */
  reserveOneShotEffectTurnKey: (sessionId: string, now: number) => number;
  /** Insert a new `agent_sessions` row. */
  createSession: (record: AgentSessionRecord) => void;
  /** Overwrite mutable fields by id, ignoring title. Reject an absent or hidden owner. */
  updateSession: (record: AgentSessionRecord) => void;
  /** Load a session record by id, or `undefined` if absent. */
  loadSession: (sessionId: string) => AgentSessionRecord | undefined;
  /**
   * List the non-deleted sessions, most-recently-updated first (the `relavium chat-list` read seam, 2.O; and
   * the 2.5.B Home "recent sessions" strip) — the session counterpart of the run-history `listRuns`.
   * Soft-deleted rows (`deleted_at` set) are excluded, matching `loadSession`; `id` is the stable secondary
   * sort key so the order is deterministic when two rows share an `updated_at`. The order + soft-delete filter
   * are served off the `idx_agent_sessions_updated` partial index (no filesort). Pass `{ limit }` to bound the
   * read to the top-N (the Home reads only what it shows — an indexed top-N, never a full materialization);
   * omit it for the full list (the `chat-list` contract). Pass `{ workingDir }` for the sessions of ONE directory (the Home's, MVP-11
   * unit 7: the directory `/resume` calls "this directory"), served off `idx_agent_sessions_working_dir_updated` with the same order;
   * a `workingDir` that is not a non-empty string is a `SessionDiscoveryBoundaryError`, never read as every directory.
   *
   * The three directory reads differ in what an ABSENT directory means, on purpose, and each says so:
   * - this list: the KEY decides. No `workingDir` key is every directory; a key that is present is a scope, so `{ workingDir: undefined }`
   *   (possible from untyped code only: `exactOptionalPropertyTypes` refuses it in typed code) is refused, never every directory;
   * - {@link listSessionPage} (the `/resume` picker): the VALUE decides. `workingDir` undefined, absent or present, is every directory
   *   (the picker's "all directories" omits it); an empty or non-string one is refused;
   * - {@link countSessions} (the Home's total): REQUIRED. There is no count of every directory.
   *
   * A row that does not parse (a hand-edited or damaged `context_json` / `agent_snapshot`, a value the record schema refuses) throws out of
   * the read, as before, so `chat-list` never prints a half list as the whole one. A reader that must outlive one bad row (the Home) passes
   * `onUnreadable`: the row is then SKIPPED, its id is handed to the callback (the raw column, never a parsed field) and the rest are
   * returned. A skipped row still takes its place in `limit`.
   */
  listSessions: (opts?: {
    readonly limit?: number;
    readonly workingDir?: string;
    readonly onUnreadable?: (sessionId: string) => void;
  }) => ListedSession[];
  listSessionPage: (opts?: SessionPageOptions) => SessionPage;
  /**
   * How many live sessions were started in `workingDir`: exactly the rows `listSessions({ workingDir })` holds unbounded, soft-deleted
   * excluded. One read-only `count(*)` off `idx_agent_sessions_working_dir_updated`; the directory is required (a non-empty string, else
   * `SessionDiscoveryBoundaryError`). The Home's true total of this directory's sessions.
   */
  countSessions: (opts: { readonly workingDir: string }) => number;
  /** Visit all live discovery/accounting summaries in bounded indexed pages under one read snapshot.
   * Keep each callback short and synchronous. Blocking work delays WAL checkpoints. */
  visitSessionSummaries: (visit: SummaryVisitor) => void;
  /**
   * Fold ONE `cost:updated` egress into the session's durable money attribution (ADR-0070).
   *
   * The SINGLE OWNER of `agent_sessions.total_cost_microcents`. In ONE `BEGIN IMMEDIATE` transaction it does two
   * ADDITIVE writes — upsert the `(session_id, model)` row, and bump the session total by the same increment — so
   * `SUM(session_costs.cost_microcents) == agent_sessions.total_cost_microcents` holds BY CONSTRUCTION, for every
   * session, across resume, reseat, failover, tool loops, compaction, errored turns and aborted turns.
   *
   * Both halves MUST be additive. A resume or an ADR-0059 reseat builds a FRESH persister whose in-process
   * accumulators start at zero, so an absolute write would zero every model row the prior process had committed.
   */
  recordSessionCost: (entry: SessionCostEntry) => boolean;
  /**
   * Persist one conservative commitment (ADR-0074 §4) — the estimate twin of {@link recordSessionCost}, and the
   * durable half §2 requires on the session surface.
   *
   * The SAME single-writer, one-transaction, two-additive-writes discipline: `session_costs.conservative_microcents`
   * and `agent_sessions.total_conservative_microcents` move together under `BEGIN IMMEDIATE`, so a crash between
   * them is impossible and the per-model breakdown can never disagree with the aggregate. It touches NEITHER
   * realized column, so ADR-0070's `SUM(cost_microcents) == total_cost_microcents` is untouched by construction.
   */
  recordSessionConservativeCommitment: (entry: SessionConservativeEntry) => void;
  /**
   * Clear every conservative commitment this session holds — the durable half of ADR-0074 §1's escape hatch
   * (#W15-3), called only from a surface acting on an explicit user decision, never from a heuristic.
   *
   * Zeroes the per-model `session_costs` holds AND the `agent_sessions` aggregate in one transaction, and
   * returns the amount released (0 when nothing was held).
   *
   * With a `recordSlot` (ADR-0148 §6) the SAME transaction appends the release's content-free record row at that slot, naming the amount
   * it cleared — only when that amount is above zero (a release of nothing records nothing). The slot comes from the session's single
   * sequence owner, which adopts it only after this returns a positive amount; a row that cannot be inserted rolls the release back.
   */
  releaseSessionConservativeCommitments: (
    sessionId: string,
    ts: number,
    recordSlot?: SessionRecordSlot,
  ) => number;
  /** The per-model money attribution of a session, ordered by spend (descending). Empty — never `null` — when the
   *  session has not spent. The `/cost` breakdown reads THIS, never an in-memory counter: a resumed session's total
   *  is seeded from the row and covers the whole session, while memory knows only this process's models. */
  loadSessionCosts: (sessionId: string) => SessionCostRow[];
  /**
   * The total AND its per-model rows, read in ONE transaction (ADR-0070 §7).
   *
   * `/cost` promises that the rows sum to the total it prints. The TABLE guarantees that — but two independent reads
   * do NOT: `history.db` runs in WAL, so a reader is never blocked by a writer, and another Relavium process on the
   * same session (the very concurrency the single-writer design defends against) can commit a `recordSessionCost`
   * BETWEEN a `loadSession` and a `loadSessionCosts`. The panel would then print rows that sum to MORE than the total
   * above them — a share over 100% on a money surface. One snapshot, one truth.
   * Accounting includes retained hidden/soft-deleted owners; discovery and resume filters do not erase
   * their known money. This numeric read grants no transcript access or live owner capability.
   */
  loadSessionCostBreakdown: (
    sessionId: string,
    options?: {
      readonly includeSaved?: boolean;
      readonly includeTitles?: boolean;
      readonly includeWorkers?: boolean;
    },
  ) => {
    readonly titles?: TitleSubtotals;
    readonly workers?: ReturnType<typeof workerContributions>;
    /** Saved chat limit counters, never inferred from receipts. Hidden,
     * deleted or absent accounting owners cannot admit a chat turn. */
    readonly saved?: { readonly input: number; readonly output: number };
    readonly totalCostMicrocents: number;
    readonly rows: SessionCostRow[];
    readonly coverage: UsageCoverage;
    readonly models: SessionUsageSnapshot['models'];
  };
  /** Append a transcript message (the caller assigns the next monotonic `sequenceNumber`). */
  appendMessage: (message: SessionMessage, meta?: SessionMessageMeta) => void;
  /**
   * Append a turn's messages AND flush the session row in **one** `BEGIN IMMEDIATE` transaction — all of it,
   * or none of it (#228).
   *
   * The three-statement, auto-committed alternative is not merely slower, it is unsound: a failure between
   * the `user` append and the `assistant` append leaves an unanswered `user` row in the durable transcript.
   * `resumableMessageSequences` rolls back only a TRAILING one, so once the session survives the failure and
   * keeps going, that orphan is buried mid-transcript — and a resume then replays two consecutive `user`
   * messages, which a provider rejects. Atomicity is what makes "the durable transcript mirrors the engine's"
   * true rather than probable.
   *
   * This also discharges the per-turn transaction follow-up named in `database-schema.md`
   * §"Concurrency & transaction behavior", and cuts the worst-case contended block roughly threefold by
   * collapsing three retryable statements into one.
   */
  writeTurn: (turn: SessionTurnWrite) => void;
  /** Load a session's full transcript in `sequenceNumber` order. */
  loadMessages: (sessionId: string) => SessionMessage[];
  /** Presentation-only read. Canonical history never consumes this metadata. */
  loadUserDisplayTexts: (
    sessionId: string,
    sequenceNumbers: readonly number[],
    onFinish?: (sequence: number, reason: string) => void,
  ) => ReadonlyMap<number, string>;
  /** Load a session and its ordered transcript — the resume entry point (`undefined` if the session is absent). */
  loadFull: (
    sessionId: string,
  ) => { session: AgentSessionRecord; messages: SessionMessage[] } | undefined;
}

/** Wire a {@link SessionStore} over a `@relavium/db` connection. */
/**
 * The handle drizzle passes to a `db.transaction` callback, derived from {@link Db} so no drizzle-internal type is
 * imported. A statement issued against the outer `db` from inside a transaction callback only *happens* to be
 * transactional today: better-sqlite3 is a single connection, so it lands on the same one. The Postgres driver
 * ([ADR-0005](../../../docs/decisions/0005-sqlite-drizzle-local-postgres-cloud.md)) is a **pool** — there, `db` is a
 * DIFFERENT connection and the statement would silently commit OUTSIDE the transaction. On a money surface
 * ([ADR-0070](../../../docs/decisions/0070-durable-per-model-session-cost-attribution.md)) that is not a bet worth
 * taking, so everything inside a transaction runs against the handle, never the closure's `db`.
 */
type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** What a query runs against: the connection, or an open transaction on it. */
type Executor = Db | DbTx;

const CACHE_COUNT_OVERFLOW = Number.MAX_SAFE_INTEGER + 1;

// The raw-model aggregate may contain calls from different connections.
// Retain its catalog FK only while every outstanding contribution agrees.
// A retired commitment with no settled calls leaves an empty bucket.
const mergedModelCatalogId = sql`case
  when ${sessionCosts.callCount} = 0 and ${sessionCosts.conservativeMicrocents} = 0
    then excluded.model_catalog_id
  when ${sessionCosts.modelCatalogId} = excluded.model_catalog_id
    then ${sessionCosts.modelCatalogId}
  else null
end`;

export function createSessionStore(db: Db): SessionStore {
  const loadSession = (sessionId: string, on: Executor = db): AgentSessionRecord | undefined => {
    // Exclude soft-deleted rows (matching `listSessions`): a tombstoned session must not reload or resume —
    // `chat-resume`'s `loadFull` would otherwise resurrect it and the persister would re-write the row.
    const row = on
      .select()
      .from(agentSessions)
      .where(and(eq(agentSessions.id, sessionId), isNull(agentSessions.deletedAt)))
      .get();
    return row === undefined ? undefined : fromAgentSessionRow(row);
  };

  const listSessions = (opts?: {
    readonly limit?: number;
    readonly workingDir?: string;
    readonly onUnreadable?: (sessionId: string) => void;
  }): ListedSession[] => {
    // This ORDER BY is index-served (idx_agent_sessions_updated, no filesort; with a directory,
    // idx_agent_sessions_working_dir_updated); both plans are pinned by apps/cli/src/harness/perf-budget.e2e.test.ts
    // (2.5.I S5, MVP-11 unit 7) — keep the WHERE/ORDER BY in sync with that budget. `'workingDir' in opts` rather than
    // `!== undefined`: a caller that passes the key with no value is refused, never handed every directory.
    const where =
      opts !== undefined && 'workingDir' in opts
        ? and(
            isNull(agentSessions.deletedAt),
            eq(agentSessions.workingDir, scopedWorkingDir(opts.workingDir)),
          )
        : isNull(agentSessions.deletedAt);
    const query = db
      .select({ ...getTableColumns(agentSessions), ...displayNameColumns })
      .from(agentSessions)
      .leftJoin(sessionNames, eq(sessionNames.sessionId, agentSessions.id))
      .where(where)
      .orderBy(desc(agentSessions.updatedAt), desc(agentSessions.id));
    // Only a FINITE POSITIVE INTEGER bounds the read; anything else (undefined, `≤0`, a fraction, `NaN`,
    // `Infinity`) falls back to the unbounded `all()` — the codebase `≤0 ⇒ unbounded` convention, hardened so a
    // non-integer can never reach the SQL `LIMIT` (where it would error or silently truncate).
    const limit = opts?.limit;
    const rows =
      limit !== undefined && Number.isInteger(limit) && limit > 0
        ? query.limit(limit).all()
        : query.all();
    const onUnreadable = opts?.onUnreadable;
    if (onUnreadable === undefined) return rows.map(listedSession);
    // Per-row isolation: one row that does not parse is reported and skipped, never the read of every other row.
    const readable: ListedSession[] = [];
    for (const row of rows) {
      try {
        readable.push(listedSession(row));
      } catch {
        onUnreadable(row.id);
      }
    }
    return readable;
  };

  const loadMessages = (sessionId: string): SessionMessage[] =>
    // Ordered range read by session_id — index-served (idx_session_messages_seq, no filesort); its plan is
    // pinned by apps/cli/src/harness/perf-budget.e2e.test.ts (2.5.I S5).
    db
      .select({
        id: sessionMessages.id,
        sessionId: sessionMessages.sessionId,
        sequenceNumber: sessionMessages.sequenceNumber,
        role: sessionMessages.role,
        content: sessionMessages.content,
        contentParts: sessionMessages.contentParts,
        toolCalls: sessionMessages.toolCalls,
        toolCallId: sessionMessages.toolCallId,
        name: sessionMessages.name,
        finishReason: sessionMessages.finishReason,
        modelId: sessionMessages.modelId,
        compactionDroppedThroughSequence: sessionMessages.compactionDroppedThroughSequence,
        interruptionReason: sessionMessages.interruptionReason,
        interruptionCode: sessionMessages.interruptionCode,
        responseRequested: sessionMessages.responseRequested,
        responseAllowed: sessionMessages.responseAllowed,
        // ADR-0148 §6. Named here or read back as absent: this is an EXPLICIT column list (a newer column an older list does not name
        // is not read at all, which is how an older binary reads a record row: as an inert system row).
        recordKind: sessionMessages.recordKind,
        recordFrom: sessionMessages.recordFrom,
        recordTo: sessionMessages.recordTo,
        recordMicrocents: sessionMessages.recordMicrocents,
        createdAt: sessionMessages.createdAt,
      })
      .from(sessionMessages)
      .innerJoin(agentSessions, eq(agentSessions.id, sessionMessages.sessionId))
      .where(and(eq(sessionMessages.sessionId, sessionId), isNull(agentSessions.deletedAt)))
      .orderBy(asc(sessionMessages.sequenceNumber))
      .all()
      .map(fromSessionMessageRow);

  const loadUserDisplayTexts = (
    sessionId: string,
    sequenceNumbers: readonly number[],
    onFinish?: (sequence: number, reason: string) => void,
  ): ReadonlyMap<number, string> => {
    if (!validDisplaySelection(sequenceNumbers))
      throw new SessionMessageBoundaryError('metadata_invalid');
    if (sequenceNumbers.length === 0) return new Map();
    const rows = db
      .select({
        sequenceNumber: sessionMessages.sequenceNumber,
        role: sessionMessages.role,
        text: sessionMessages.userDisplayText,
        finish: sessionMessages.finishReason,
      })
      .from(sessionMessages)
      .innerJoin(agentSessions, eq(agentSessions.id, sessionMessages.sessionId))
      .where(
        and(
          eq(sessionMessages.sessionId, sessionId),
          isNull(agentSessions.deletedAt),
          inArray(sessionMessages.sequenceNumber, [...sequenceNumbers]),
        ),
      )
      .all();
    const display = new Map<number, string>();
    for (const row of rows) {
      if (onFinish && row.finish !== null) {
        const reason = StopReasonSchema.safeParse(row.finish);
        if (row.role !== 'assistant' || !reason.success)
          throw new SessionMessageBoundaryError('metadata_invalid');
        onFinish(row.sequenceNumber, reason.data);
      }
      if (row.text === null) continue;
      if (row.role !== 'user' || typeof row.text !== 'string')
        throw new SessionMessageBoundaryError('metadata_invalid');
      display.set(row.sequenceNumber, row.text);
    }
    return display;
  };

  const readCostRows = (sessionId: string, on: Executor = db): SessionCostRow[] =>
    on
      .select()
      .from(sessionCosts)
      .where(eq(sessionCosts.sessionId, sessionId))
      .orderBy(desc(sessionCosts.costMicrocents))
      .all()
      .map((r) => ({
        model: r.model,
        modelCatalogId: r.modelCatalogId ?? undefined,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        cacheReadTokens: r.cacheReadTokens,
        cacheWriteTokens: r.cacheWriteTokens,
        costMicrocents: r.costMicrocents,
        conservativeMicrocents: r.conservativeMicrocents,
        callCount: r.callCount,
        unpricedCalls: r.unpricedCalls,
        isLegacy: r.isLegacy,
      }));

  return {
    ...createSessionExportStore(db),
    reserveEffectTurnKey: (sessionId, revision) =>
      reserveSessionEffectTurnKey(db, sessionId, revision),
    reserveOneShotEffectTurnKey: (sessionId, now) =>
      reserveOneShotSessionEffectTurnKey(db, sessionId, now),
    // ADR-0104: even a single business statement now joins entry-taint classification and final
    // revision acknowledgement in one outer retryable transaction. Generic creation stays unverified.
    createSession: (record) => {
      withSessionUsageWrite(db, [record.id], (tx) => {
        tx.insert(agentSessions).values(toAgentSessionRow(record)).run();
        initializeChatName(tx, record.id, record.title !== undefined);
      });
    },
    writeTurn: ({ messages, session, activeContext, selectionRevision, localName }) => {
      if (
        activeContext !== undefined &&
        (messages[0]?.message.role !== 'user' ||
          messages.at(-1)?.message.role !== 'assistant' ||
          messages.some(
            ({ message }) =>
              message.sessionId !== activeContext.sessionId || message.interruption !== undefined,
          ) ||
          (session !== undefined && session.id !== activeContext.sessionId))
      )
        throw new SessionActiveContextError('invalid_turn');
      // ONE IMMEDIATE transaction for the whole turn. `BEGIN IMMEDIATE` takes the write lock up front (never
      // a DEFERRED read→write upgrade race) and `withBusyRetry` waits out residual cross-process contention —
      // the ADR-0064 §2.5.I convention, now covering the transcript the way it already covered the cost row.
      withSessionUsageWrite(
        db,
        [
          ...messages.map(({ message }) => message.sessionId),
          ...(session === undefined ? [] : [session.id]),
        ],
        (tx) => {
          const checked = new Set<string>();
          for (const { message, meta } of messages) {
            if (!checked.has(message.sessionId)) {
              requireVisibleSession(tx, message.sessionId);
              checked.add(message.sessionId);
            }
            tx.insert(sessionMessages).values(toSessionMessageRow(message, meta)).run();
          }
          if (session !== undefined) {
            const last = messages.at(-1)?.message;
            if (
              messages[0]?.message.role === 'user' &&
              (last?.role === 'assistant' || last?.interruption !== undefined)
            ) {
              if (messages.some(({ message }) => message.sessionId !== session.id))
                throw new SessionMessageBoundaryError('metadata_invalid');
              retainChatName(tx, session.id, session.context.workingDir, localName);
            }
            const written = tx
              .update(agentSessions)
              .set(
                selectionRevision === undefined
                  ? mutableSessionColumns(session)
                  : { ...mutableSessionColumns(session), agentSnapshot: null },
              )
              .where(visibleSession(session.id))
              .run();
            if (written.changes !== 1) throw new SessionUnavailableError();
          }
          if (activeContext !== undefined) applyActiveContext(tx, activeContext);
        },
        selectionRevision,
      );
    },

    updateSession: (record) => {
      // Validate caller data outside the native-origin boundary: even a getter throwing a
      // real SqliteError must not acquire storage authority. Only our owned write grants it.
      const sessionId = record.id;
      const columns = mutableSessionColumns(record);
      const write = (): void => {
        withSessionUsageWrite(db, [sessionId], (tx) => {
          const written = tx
            .update(agentSessions)
            .set(columns)
            .where(visibleSession(sessionId))
            .run();
          if (written.changes !== 1) throw new SessionUnavailableError();
        });
      };
      if (hasOwnedClient(db)) withOwnedSqlite(write);
      else write();
    },

    recordSessionCost: (input) => {
      // Snapshot once before a busy retry. Settlement and duplicate comparison
      // must use exactly the same primitive totals as the committed rows.
      const entry = { ...input };
      // ONE transaction, TWO additive writes. `BEGIN IMMEDIATE` takes the write lock up front (never a DEFERRED
      // read→write upgrade race) and `withBusyRetry` waits out residual contention — the ADR-0064 §2.5.I convention.
      const accepted = withSessionUsageWrite(
        db,
        [entry.sessionId],
        (tx) => {
          let acknowledge: (() => void) | false = false;
          if (entry.usageReceipt !== undefined) {
            acknowledge = completeSessionUsageInvocation(
              db,
              tx,
              entry.usageReceipt,
              entry.sessionId,
              entry.model,
              entry,
            );
            if (!acknowledge) return false;
          } else if (entry.accountingBasis !== 'native_media') {
            // Uncorrelated old API calls retain numeric compatibility, never assert complete coverage.
            tx.update(agentSessions)
              .set({ usageUnverified: true })
              .where(eq(agentSessions.id, entry.sessionId))
              .run();
          }
          tx.insert(sessionCosts)
            .values({
              id: entry.id, // discarded on conflict — the target is the unique index, never the PK
              sessionId: entry.sessionId,
              model: entry.model,
              modelCatalogId: entry.modelCatalogId ?? null,
              inputTokens: entry.inputTokens,
              outputTokens: entry.outputTokens,
              cacheReadTokens: entry.cacheReadTokens ?? 0,
              cacheWriteTokens: entry.cacheWriteTokens ?? 0,
              costMicrocents: entry.costMicrocents,
              // Every egress counts once, priced or not; `unpricedCalls` is the SUBSET that could not be priced,
              // which is what lets `/cost` say "price unknown for N of M calls".
              callCount: 1,
              unpricedCalls: entry.priced ? 0 : 1,
              // A real egress is NEVER legacy. This is not decoration: it rides in the conflict target below, so a
              // live cost event cannot fold into the 0009 backfill's aggregate row — not even one whose model
              // string is literally LEGACY_COST_SENTINEL. Real money can never merge into the un-attributable
              // bucket, and the bucket can never grow.
              isLegacy: false,
              createdAt: entry.ts,
              updatedAt: entry.ts,
            })
            .onConflictDoUpdate({
              target: [sessionCosts.sessionId, sessionCosts.model, sessionCosts.isLegacy],
              set: {
                inputTokens: sql`${sessionCosts.inputTokens} + ${entry.inputTokens}`,
                outputTokens: sql`${sessionCosts.outputTokens} + ${entry.outputTokens}`,
                // SQLite can add both safe counts exactly. Keep the first out-of-range value as a
                // sentinel so the JS reader cannot round a larger count into an apparently exact one.
                cacheReadTokens: sql`min(
                cast(${CACHE_COUNT_OVERFLOW} as integer),
                cast(${sessionCosts.cacheReadTokens} as integer) + cast(excluded.cache_read_tokens as integer)
              )`,
                cacheWriteTokens: sql`min(
                cast(${CACHE_COUNT_OVERFLOW} as integer),
                cast(${sessionCosts.cacheWriteTokens} as integer) + cast(excluded.cache_write_tokens as integer)
              )`,
                costMicrocents: sql`${sessionCosts.costMicrocents} + ${entry.costMicrocents}`,
                callCount: sql`${sessionCosts.callCount} + 1`,
                modelCatalogId: mergedModelCatalogId,
                unpricedCalls: sql`${sessionCosts.unpricedCalls} + ${entry.priced ? 0 : 1}`,
                updatedAt: entry.ts,
              },
            })
            .run();
          tx.update(agentSessions)
            .set({
              totalCostMicrocents: sql`${agentSessions.totalCostMicrocents} + ${entry.costMicrocents}`,
              ...(hasTitleReceipt(db, entry.usageReceipt) ? {} : { updatedAt: entry.ts }),
            })
            .where(eq(agentSessions.id, entry.sessionId))
            .run();
          if (entry.usageReceipt !== undefined && entry.priced)
            acknowledgeRouteSessionCost(
              tx,
              entry.sessionId,
              entry.inlineUsageInvocation ?? entry.usageReceipt.invocation,
              entry.costMicrocents,
              entry.ts,
            );
          return acknowledge || true;
        },
        entry.usageReceipt === undefined
          ? maintainSession
          : settlementGuard(db, entry.usageReceipt),
      );
      if (typeof accepted === 'function') accepted();
      return accepted !== false;
    },

    recordSessionConservativeCommitment: (entry) => {
      // ONE transaction, TWO additive writes — the exact discipline `recordSessionCost` uses above, and for the
      // same reason: a crash between the per-model row and the aggregate would leave the breakdown disagreeing
      // with the total forever. `BEGIN IMMEDIATE` takes the write lock up front rather than upgrading a DEFERRED
      // one mid-transaction, which is where SQLITE_BUSY comes from.
      //
      // Note what it does NOT touch: `cost_microcents`, `total_cost_microcents`, `call_count`, `input_tokens`,
      // `output_tokens`. A conservative commitment is an ESTIMATE, not a call and not spend, so ADR-0070's
      // `SUM(cost_microcents) == total_cost_microcents` holds by construction rather than by care.
      withSessionMaintenance(db, [entry.sessionId], (tx) => {
        requireVisibleSession(tx, entry.sessionId);
        tx.insert(sessionCosts)
          .values({
            id: entry.id, // discarded on conflict — the target is the unique index, never the PK
            sessionId: entry.sessionId,
            model: entry.model,
            modelCatalogId: entry.modelCatalogId ?? null,
            inputTokens: 0,
            outputTokens: 0,
            costMicrocents: 0,
            conservativeMicrocents: entry.estimateMicrocents,
            // NOT a call: `callCount` stays 0 so `/cost`'s "N of M calls" arithmetic is unaffected by an
            // estimate. A commitment describes an attempt whose usage we could not trust, and counting it
            // would inflate the denominator with something that produced no attributable usage at all.
            callCount: 0,
            unpricedCalls: 0,
            // Never legacy, for the same reason a real cost row never is: it rides the conflict target, so a
            // live commitment cannot fold into the 0009 backfill's un-attributable aggregate row.
            isLegacy: false,
            createdAt: entry.ts,
            updatedAt: entry.ts,
          })
          .onConflictDoUpdate({
            target: [sessionCosts.sessionId, sessionCosts.model, sessionCosts.isLegacy],
            set: {
              conservativeMicrocents: sql`${sessionCosts.conservativeMicrocents} + ${entry.estimateMicrocents}`,
              modelCatalogId: mergedModelCatalogId,
              updatedAt: entry.ts,
            },
          })
          .run();
        tx.update(agentSessions)
          .set({
            totalConservativeMicrocents: sql`${agentSessions.totalConservativeMicrocents} + ${entry.estimateMicrocents}`,
            updatedAt: entry.ts,
          })
          .where(eq(agentSessions.id, entry.sessionId))
          .run();
      });
    },

    releaseSessionConservativeCommitments: (sessionId, ts, recordSlot) =>
      // ADR-0074 §1's escape hatch, made DURABLE (#W15-3). Clearing only the in-memory governor meant a
      // released commitment came straight back on the next `chat-resume`, because §4 seeds the resumed
      // governor from these columns — so the "deliberate user decision" survived exactly as long as the
      // process did.
      //
      // ONE `BEGIN IMMEDIATE`, both writes: the per-model rows AND the session aggregate. Zeroing one without
      // the other would leave `/cost` printing per-model holds that no longer sum to the session's total, or
      // a total holding against models that show nothing — and the aggregate is what the resumed cap reads.
      //
      // Returns the amount released, read INSIDE the transaction, so the number reported to the user is the
      // number that was actually cleared rather than a re-read that a concurrent commitment could have moved.
      withSessionMaintenance(db, [sessionId], (tx) => {
        requireVisibleSession(tx, sessionId);
        const released = loadSession(sessionId, tx)?.totalConservativeMicrocents ?? 0;
        if (released === 0) return 0; // nothing held — do not touch `updated_at` for a no-op, and record nothing
        // ADR-0148 §6: the release's content-free record row, in THIS transaction, naming the amount read above. A row that cannot be
        // inserted (a taken sequence, a refused shape) throws, and the release rolls back with it: a release is never without its record.
        if (recordSlot !== undefined)
          tx.insert(sessionMessages)
            .values(
              toSessionMessageRow({
                id: recordSlot.id,
                sessionId,
                sequenceNumber: recordSlot.sequenceNumber,
                role: 'system',
                content: [],
                record: { kind: 'cost_release', microcents: released },
                timestamp: recordSlot.timestamp,
              }),
            )
            .run();
        tx.update(sessionCosts)
          .set({ conservativeMicrocents: 0, updatedAt: ts })
          .where(eq(sessionCosts.sessionId, sessionId))
          .run();
        tx.update(agentSessions)
          .set({ totalConservativeMicrocents: 0, updatedAt: ts })
          .where(eq(agentSessions.id, sessionId))
          .run();
        return released;
      }),

    loadSessionCosts: (sessionId) => readCostRows(sessionId),

    loadSessionCostBreakdown: (sessionId, options) =>
      // ONE transaction, so the rows and the total the panel prints them under come from the SAME snapshot. Two
      // independent reads on a WAL connection can straddle another process's `recordSessionCost` commit, and the
      // panel would print rows summing to more than its own total. BOTH reads run against `tx` — a read issued on the
      // outer `db` would leave the snapshot the moment the driver is a connection pool ({@link DbTx}).
      withBusyRetry(() =>
        db.transaction((tx) => {
          const usage = readSessionCoverage(tx, sessionId);
          const owner = tx
            .select({
              totalCostMicrocents: agentSessions.totalCostMicrocents,
              deletedAt: agentSessions.deletedAt,
              input: agentSessions.totalInputTokens,
              output: agentSessions.totalOutputTokens,
            })
            .from(agentSessions)
            .where(eq(agentSessions.id, sessionId))
            .get();
          return {
            totalCostMicrocents: AgentSessionSchema.shape.totalCostMicrocents.parse(
              owner?.totalCostMicrocents ?? 0,
            ),
            ...(options?.includeSaved && owner?.deletedAt === null
              ? { saved: { input: owner.input, output: owner.output } }
              : {}),
            ...(options?.includeWorkers && owner?.deletedAt === null
              ? { workers: workerContributions(tx, sessionId) }
              : {}),
            ...(options?.includeTitles && owner?.deletedAt === null
              ? { titles: titleSubtotals(tx, sessionId) }
              : {}),
            rows: readCostRows(sessionId, tx),
            coverage: usage?.coverage ?? {
              unverified: true,
              pendingInvocations: 0,
              unknownCalls: 0,
            },
            models: usage?.models ?? [],
          };
        }),
      ),
    loadSession,
    listSessions,
    listSessionPage: (opts) => listSessionPage(db, opts),
    countSessions: (opts) => countSessionsInDirectory(db, opts.workingDir),
    visitSessionSummaries: (visit) => visitSessionSummaries(db, visit),
    appendMessage: (message, meta) => {
      withSessionUsageWrite(db, [message.sessionId], (tx) => {
        requireVisibleSession(tx, message.sessionId);
        tx.insert(sessionMessages).values(toSessionMessageRow(message, meta)).run();
      });
    },
    loadMessages,
    loadUserDisplayTexts,
    loadFull: (sessionId) =>
      // One read transaction so the session row and its transcript come from a SINGLE consistent snapshot.
      // Without it the two SELECTs are independent reads: a concurrent writer — another `relavium` process, or
      // a `run` sharing this `history.db` — committing an append + a session-total update BETWEEN them yields a
      // torn read (a session whose totals do not match the returned messages). In WAL mode the deferred
      // transaction pins one snapshot for both reads (2.5.I). A read-only body COMMITs a no-op. The write-side
      // `BEGIN IMMEDIATE` + `SQLITE_BUSY` retry this pairs with lands in Step 4 (ADR-0064 amendment note —
      // DB write-path concurrency).
      db.transaction(() => {
        const session = loadSession(sessionId);
        return session === undefined ? undefined : { session, messages: loadMessages(sessionId) };
      }),
  };
}
