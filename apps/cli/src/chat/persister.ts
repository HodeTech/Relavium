import { classified, incident } from '../diagnostics/source.js';
import { isDeepStrictEqual } from 'node:util';
import {
  resumableMessageSequences,
  resumableTurnBoundarySequences,
  type AgentDefinition,
  type SessionHandle,
  type SessionStreamHandleEvent,
} from '@relavium/core';
import {
  createModelCatalogStore,
  llmProviders,
  modelCatalog,
  type Db,
  type SessionRecordSlot,
  type SessionStore,
  type SessionUsageStore,
  type SessionUsageReceipt,
} from '@relavium/db';
import { and, eq, isNull } from 'drizzle-orm';
import {
  completedSessionTurns,
  interruptionMatchesTurnCompleted,
  type AgentSessionRecord,
  type SessionContext,
  type SessionContentPart,
  type SessionEvidenceInput,
  type SessionMessage,
  type SessionRecord,
  type SessionStatus,
  type SessionInterruption,
  type SessionToolHistoryEntry,
  type UsageInvocation,
  type UsageCoverageSnapshot,
  type LocalChatName,
} from '@relavium/shared';

import type { ChatSkills } from '../skills/session.js';

import type { GovernorWiring, SessionUsageWriter } from './session-host.js';
import type { SessionHostOwner } from './session-host-owner.js';
import {
  stageInstruction,
  protection,
  durableReply,
  durableToolResult,
  type SessionOriginBinding,
} from './persisted-origin.js';

/**
 * A model-string → `model_catalog.id` resolver ([ADR-0059]) — the FK target of `session_messages.model_id` /
 * `agent_sessions.model_id`. Returns the authoritative active catalog row's UUID for a model string, or `undefined`
 * when the model is uncataloged or its provider is ambiguous (the unknown attribution bucket). Live per lookup, so a
 * mid-session `/models` refresh that discovers the model makes SUBSEQUENT turns attributable.
 */
export type ModelCatalogIdResolver = (
  modelId: string,
  knownProvider?: AgentDefinition['provider'],
) => string | undefined;

/** Build a {@link ModelCatalogIdResolver} over a `history.db` handle — every `createSessionPersister` call site
 *  derives one from the SAME `opened.db` the session store rides, so attribution needs no threading. */
export function makeCatalogIdResolver(
  db: Db,
  deps: { readonly uuid: () => string; readonly now: () => number },
  binding?: Pick<AgentDefinition, 'model' | 'provider' | 'fallback_chain'>,
): ModelCatalogIdResolver {
  const catalog = createModelCatalogStore(db, deps);
  const providersByModel = new Map<string, Set<AgentDefinition['provider']>>();
  if (binding !== undefined) {
    for (const { model, provider } of [binding, ...(binding.fallback_chain ?? [])]) {
      const providers = providersByModel.get(model) ?? new Set<AgentDefinition['provider']>();
      providers.add(provider);
      providersByModel.set(model, providers);
    }
  }
  return (modelId, knownProvider) => {
    if (knownProvider === undefined && binding === undefined)
      return catalog.catalogIdByModelId(modelId);
    const candidates = providersByModel.get(modelId);
    const provider =
      knownProvider ?? (candidates?.size === 1 ? candidates.values().next().value : undefined);
    if (provider === undefined) return undefined;
    return db
      .select({ id: modelCatalog.id })
      .from(modelCatalog)
      .innerJoin(llmProviders, eq(llmProviders.id, modelCatalog.providerId))
      .where(
        and(
          eq(modelCatalog.modelId, modelId),
          eq(modelCatalog.isActive, true),
          isNull(modelCatalog.deletedAt),
          eq(llmProviders.name, provider),
          eq(llmProviders.isActive, true),
          isNull(llmProviders.deletedAt),
        ),
      )
      .get()?.id;
  };
}

/**
 * Write-side session persistence for `relavium chat` (2.M) — the CLI counterpart of the run-history writer.
 * `AgentSession` (the engine class, 1.V) keeps its transcript **in memory** and persists nothing; this
 * persister durably records the session + its transcript to `history.db` so a later `relavium chat-resume`
 * (2.N) can reload it via {@link reconstructSessionState}. It is **surface-driven**: it subscribes the
 * {@link SessionHandle} stream for the assistant's reply and totals, and the REPL feeds the user's text via
 * {@link SessionPersister.beginUserTurn} (the user message is the one thing the event stream does not carry).
 *
 * Each completed exchange stores user text, ordered content-free tool pairs from the terminal event,
 * and an explicit final assistant text part (even empty), in one transaction with the session row.
 * The engine's next-turn projection remains text-only. A turn the engine RETAINED as interrupted (ADR-0119) is
 * stored as the user text, the same tool pairs and one interruption row instead of an answer; every other
 * error/abort turn persists no exchange. Billed cost is real either way. Held application keys are not injected into these rows;
 * user-authored text, including explicit file/shell injection, can still contain sensitive data.
 */

export interface SessionPersisterDeps {
  readonly titleGeneration?: string | undefined;
  readonly usageStore: SessionUsageStore;
  /** The foreground meter sees the same transaction as the published amount.
   * This includes inline attempts without their own chat cost event. */
  readonly onUsageSnapshot?: (
    snapshot: ReturnType<SessionStore['loadSessionCostBreakdown']>,
    forwarded?: boolean,
  ) => void;
  readonly mode: 'fresh' | 'adopt';
  /** Acquire before adopting the stored money state, release after closing receipts. */
  readonly claimSessionWriter?: () => () => void;
  readonly verifyAdoption?: () => readonly SessionMessage[];
  /** The exact successful terminal write for a retained Home writer. */
  readonly onTerminalWrite?: (record: AgentSessionRecord) => void;
  readonly attachUsageWriter: (writer: SessionUsageWriter) => void;
  readonly store: SessionStore;
  /**
   * The session's budget wiring (`built.governor`), so the persister can attach itself as the durable sink for
   * conservative commitments (ADR-0074 §4). `undefined` when the chat declares no cost cap — no governor exists,
   * so there is nothing to commit.
   *
   * REQUIRED as a key, deliberately, even though the value may be `undefined`: attaching used to be a separate
   * call at the persister's construction site, and there are FOUR such sites (`chat`, the `/clear` re-drive, the
   * Home's inline chat, `chat-resume`). Wiring only one of them left every commitment on the others rejecting —
   * a whole surface silently marked durability-broken. Making it a dep the compiler demands is what stops that
   * recurring: a new persister site cannot forget what it cannot omit.
   */
  readonly governor: GovernorWiring | undefined;
  /** Late-bind this persister as the session's durability probe (#W15-4) — see `SessionPersister.durabilityFailure`. */
  readonly attachDurabilityProbe: (probe: () => Error | undefined) => void;
  readonly attachEffectTurnAllocator: (allocator: (sessionId: string) => number) => void;
  readonly handle: SessionHandle;
  readonly sessionId: string;
  /** The bound agent — frozen into `agent_snapshot` for reproducible resume/export; its `id` is the slug. */
  readonly agent: AgentDefinition;
  /** The session context (working dir + fs-scope tier), frozen into the row. */
  readonly context: SessionContext;
  /** Wall-clock in ms (injectable for tests; `Date.now` in production). */
  readonly now: () => number;
  /** Process-unique id source for each persisted message (injectable; `randomUUID` in production). */
  readonly uuid: () => string;
  /**
   * The first `sequenceNumber` this persister assigns (default `0`). A fresh session starts at 0; the 2.N
   * resume path seeds it past the persisted `MAX(sequence_number)` so a continued session does not collide
   * on the `(session_id, sequence_number)` UNIQUE index. This is caller-provided because the next sequence
   * number lives in the messages, not on the session row — unlike the running totals, which {@link
   * SessionPersister.start} hydrates automatically from the adopted row.
   */
  readonly initialSequenceNumber?: number;
  /**
   * Resolve a model STRING → the `model_catalog.id` FK target for the transcript's per-message + the session's
   * coarse `modelId` attribution ([ADR-0059]; see {@link makeCatalogIdResolver}). Absent ⇒ no attribution (every
   * `modelId` column stays NULL) — the safe default when the caller has no catalog handle (e.g. a unit test).
   */
  readonly resolveModelCatalogId?: ModelCatalogIdResolver;
}

/** Private, single-submission acknowledgement. The terminal identity is stamped only
 * after its transaction returns. An omitted stamp is never evidence of rollback. */
export interface TurnReceipt {
  saved: boolean;
  retainedForTitle?: true;
  earlier?: boolean;
  sessionId?: string;
  sequenceNumber?: number;
}

export interface SessionPersister {
  readonly titleGeneration?: string | undefined;
  ownsWriter?(): boolean;
  /** Insert the session row and subscribe the stream. Call once, before the first turn. Idempotent-guarded. */
  start(): void;
  /**
   * The FIRST durable-write failure this persister hit, or `undefined` while the transcript and the cost
   * columns still reflect what happened (#W15-4).
   *
   * `RunEventBus` isolates listener errors by design, so a persister that cannot write still lets the turn
   * report success. That is right for a UI subscriber and wrong for the one subscriber that owns the money and
   * the transcript: a failed `recordSessionCost` leaves the durable total low, so a resumed cap forgets real
   * spend; a failed `writeTurn` leaves the exchange unwritten while the conversation carries on above it.
   *
   * So the failure is LATCHED here instead of vanishing, and the host gates new egress on it — the session
   * degrades loudly rather than continuing to look healthy. Latched, never cleared: a store that failed once
   * has already lost data this process cannot reconstruct.
   */
  readonly durabilityFailure: Error | undefined;
  /** Durable completed archive, including history before a compact/trim boundary. */
  readonly hasSavedTurns: boolean;
  /** Record the user's text for the in-flight turn — the REPL calls this immediately before `sendMessage`. */
  beginUserTurn(
    text: string,
    userDisplayText?: string,
    binding?: SessionOriginBinding,
    evidence?: SessionEvidenceInput,
    receipt?: TurnReceipt,
    localName?: LocalChatName,
  ): void;
  /**
   * Persist ONE conservative budget commitment (ADR-0074 §2/§4) — the estimate twin of the `cost:updated` write.
   *
   * §4 puts the write here rather than in the governor because the persister already owns every `history.db`
   * write for a session and the catalog-id resolution that goes with it. It is called DIRECTLY by the governor's
   * emit, not through the bus: the promise this returns is the durability the governor's barrier awaits, and a
   * bus delivery would resolve whether or not anything reached disk.
   *
   * The store write is synchronous under `better-sqlite3`; the async signature is the seam the barrier needs and
   * the shape a cloud store would require anyway.
   */
  recordConservativeCommitment(commitment: {
    readonly model: string;
    readonly estimateMicrocents: number;
  }): Promise<void>;
  /**
   * Append ONE content-free **record row** ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
   * §6) at this persister's next sequence number, and say whether it landed. The caller decides what a refusal means (a mode change that
   * cannot be recorded is not applied).
   *
   * Deliberately NOT through the durability latch: a record that could not be written is reported by the `false` it returns, and the
   * session keeps its egress (the latch exists for data this process cannot rebuild, and a refused mode toggle is not that). The sequence
   * advances only after the row was written; a record row is never a real message or a turn boundary, so a later compaction maps its
   * boundary exactly as it did without it. `false` too while the persister is not started or already closed.
   */
  appendRecord(record: SessionRecord): boolean;
  /**
   * Reserve the slot the next record row takes and hand it to `write`, a store call that inserts that row INSIDE its own transaction (the
   * `/cost` release, which records the amount it cleared atomically with clearing it). The slot is adopted (the next turn moves past it)
   * only when `write` returned and `landed` says the row was inserted; a throw propagates and adopts nothing. Throws, writing nothing,
   * while the persister is not started or already closed: a record the session owes is refused rather than dropped.
   */
  withRecordSlot<T>(write: (slot: SessionRecordSlot) => T, landed: (result: T) => boolean): T;
  /** Unsubscribe from the stream (REPL teardown). The persisted session remains resumable. */
  close(): void;
  /** Flush the best-effort approval measurements before releasing the session's database. */
  attachApprovalDecisionFlush?(flush: () => void): void;
  attachActiveContext?(skills: ChatSkills): void;
}

export function createSessionPersister(
  deps: SessionPersisterDeps,
  owner?: SessionHostOwner,
): SessionPersister {
  if (owner !== undefined) return owner.createPersister(() => createSessionPersister(deps));
  const iso = (): string => new Date(deps.now()).toISOString();

  // Frozen at persister construction (≈ session start) — the row's creation time never changes, so it is a
  // const and never the `''` sentinel a pre-start record() would otherwise carry into the schema.
  const createdAt = iso();
  const producerId = deps.uuid();
  let dispatchOrdinal = 0;
  let initialUsageCoverage: UsageCoverageSnapshot | undefined;
  const usageReceipts = new Map<UsageInvocation, SessionUsageReceipt>();
  let sequenceNumber = deps.initialSequenceNumber ?? 0;
  // Seeded from 0 for a fresh session; on resume start() hydrates these from the adopted row (see start()).
  let persistenceContext = deps.context;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostMicrocents = 0;
  let pendingUser: ReturnType<typeof stageInstruction> | undefined;
  let origin: SessionOriginBinding | undefined;
  let pendingReceipt: TurnReceipt | undefined;
  let pendingName: LocalChatName | undefined;
  let pendingUserDisplayText: string | undefined;
  let hasSavedTurns = false;
  let flushApprovalDecisions: (() => void) | undefined;
  let skills: ChatSkills | undefined;
  let assistantText = '';
  // ADR-0059: the CATALOG ID of the model that ACTUALLY produced the in-flight assistant turn — resolved from the
  // LAST `cost:updated.model` of the turn (failover-aware: the final billed egress is the model that produced the
  // committed text; a failed primary that never billed emits none) via {@link SessionPersisterDeps.resolveModelCatalogId}.
  // Reset at each turn start; written onto the assistant row so a per-model cost breakdown survives a `/models` reseat.
  // Undefined (a NULL column, the "unknown" bucket) when the turn never billed OR the model is not yet cataloged.
  let turnModelCatalogId: string | undefined;
  // The session's coarse primary model catalog id (the bound model), resolved ONCE — it is constant for a persister
  // instance (a reseat builds a NEW persister with the switched model). NULL when the bound model is not cataloged.
  const sessionModelCatalogId = deps.resolveModelCatalogId?.(deps.agent.model, deps.agent.provider);
  let unsubscribe: (() => void) | undefined;
  let started = false;
  let closed = false;
  // ADR-0062: the ascending `sequenceNumber`s of the REAL (`user`/`assistant`) transcript rows — used to map a
  // compaction/trim event's `keptMessageCount` (an in-memory count) to the durable `droppedThroughSequence`
  // boundary. It EXCLUDES `system` boundary-marker rows (a naive "last N durable rows" would miscount once a
  // prior marker is interleaved — the step-1-review trap). Seeded from the durable transcript on resume.
  const realMessageSeqs: number[] = [];
  // One boundary slot per retained user exchange, including legacy bare-user context.
  // Legacy slots preserve old compaction/trim behavior; they do not change the hard turn cap.
  const turnBoundarySeqs: number[] = [];

  /** BUILD a REAL transcript row at `seq` — pure, no write and no in-memory mutation. `modelCatalogId`
   *  (assistant rows only) is the already-resolved `model_catalog.id` FK target attributing the row to the model
   *  that produced it (ADR-0059) — omitted (a NULL column) when unknown/uncataloged; a user row never carries one.
   *
   *  Staging is what makes the turn atomic (#228): the sequence counter and `realMessageSeqs` advance ONLY after
   *  the whole turn has been durably written, so a failed write leaves no phantom sequence behind. */
  const stageMessage = (
    seq: number,
    role: 'user' | 'assistant',
    part: SessionContentPart,
    modelCatalogId?: string,
  ): SessionMessage => ({
    id: deps.uuid(),
    sessionId: deps.sessionId,
    sequenceNumber: seq,
    role,
    content: [part],
    // Conditional spread ⇒ no explicit `undefined` under exactOptionalPropertyTypes; a user row never carries one.
    ...(modelCatalogId === undefined ? {} : { modelId: modelCatalogId }),
    timestamp: iso(),
  });

  /**
   * Append an append-only compaction/trim boundary MARKER row (ADR-0062): `role:'system'`, the summary text
   * (empty for a `/trim`), and the durable `droppedThroughSequence` mapped from `keptMessageCount` over the
   * ROLE-FILTERED real-message sequences (never the raw row count). Returns `false` when there is nothing to
   * drop (fewer real rows than kept — no marker written). The marker's own seq is NOT a real-message seq.
   */
  const stageMarker = (
    summary: string,
    keptMessageCount: number,
    keptTurnCount?: number,
  ): SessionMessage | undefined => {
    const sequences = keptTurnCount === undefined ? realMessageSeqs : turnBoundarySeqs;
    const keptCount = keptTurnCount ?? keptMessageCount;
    if (keptCount >= sequences.length) return undefined;
    const droppedThroughSequence = sequences[sequences.length - keptCount - 1];
    if (droppedThroughSequence === undefined) return undefined;
    return {
      id: deps.uuid(),
      sessionId: deps.sessionId,
      sequenceNumber,
      role: 'system',
      content:
        summary.length > 0 ? [durableReply(summary, 'summary', origin, protection(origin))] : [],
      compaction: { droppedThroughSequence },
      timestamp: iso(),
    };
  };
  const adoptMarker = (marker: SessionMessage | undefined): void => {
    if (marker?.compaction === undefined) return;
    sequenceNumber += 1;
    const boundary = marker.compaction.droppedThroughSequence;
    for (const sequences of [realMessageSeqs, turnBoundarySeqs]) {
      const keptStart = sequences.findIndex((sequence) => sequence > boundary);
      sequences.splice(0, keptStart < 0 ? sequences.length : keptStart);
    }
  };
  /**
   * The slot a record row (ADR-0148 §6) takes: this persister's next sequence number, a fresh id and the clock. Pure: nothing moves until
   * {@link adoptRecordSlot} runs after the write. Every other row this persister writes reads `sequenceNumber` when it STAGES (a turn at
   * its completion, a marker at its event), so a record written between two turns, or while one is running, takes the number that turn
   * would have taken and the turn stages after it: one sequence owner, synchronous writes, no collision.
   */
  const nextRecordSlot = (): SessionRecordSlot => ({
    id: deps.uuid(),
    sequenceNumber,
    timestamp: iso(),
  });
  /** Move past a record row that LANDED. Never into `realMessageSeqs` or `turnBoundarySeqs`: it is neither a real message nor a turn. */
  const adoptRecordSlot = (slot: SessionRecordSlot): void => {
    sequenceNumber = Math.max(sequenceNumber, slot.sequenceNumber + 1);
  };
  /** Build the session row. `staged` supplies the values a not-yet-committed turn is ABOUT to adopt, so the
   *  row written inside `writeTurn`'s transaction matches exactly what this process commits on success. */
  const record = (
    status: SessionStatus,
    staged: { input?: number; output?: number } = {},
  ): AgentSessionRecord => ({
    id: deps.sessionId,
    agentSlug: deps.agent.id,
    agentSnapshot: deps.agent,
    // ADR-0074 §4: a placeholder only. `mutableSessionColumns` DROPS this column on every session write, exactly
    // as it drops `totalCostMicrocents` — `recordSessionConservativeCommitment` is its single writer, and letting
    // a turn flush SET it from this in-memory record would clobber a concurrent commitment.
    totalConservativeMicrocents: 0,
    context: persistenceContext,
    status,
    totalInputTokens: staged.input ?? totalInputTokens,
    totalOutputTokens: staged.output ?? totalOutputTokens,
    totalCostMicrocents,
    createdAt,
    updatedAt: iso(),
    // The session's coarse primary model (ADR-0059) — the bound model's `model_catalog.id` (the FK target), so a
    // reseat's new persister records the switched model. Omitted (NULL) when the model is not cataloged. Per-turn
    // attribution rides each assistant `SessionMessage.modelId`; this is the row-level label.
    ...(sessionModelCatalogId === undefined ? {} : { modelId: sessionModelCatalogId }),
  });

  /**
   * True when another persister has adopted this session's row for a DIFFERENT model or provider — a build-first
   * `/models` reseat (the Home): the row's agent snapshot is then no longer this persister's own, and its terminal write
   * would put the old model back. A row that is simply absent, or names this persister's own agent, is "not superseded"
   * and the terminal write proceeds. A read FAILURE is not an answer, so it is NOT caught here: it propagates to the
   * caller's `persistDurably`, which skips the terminal write (the cost is a stale `active` status; writing blind could
   * put the old model back over a reseated row) and latches and surfaces the failure like any failed durable write.
   */
  const supersededByReseat = (): boolean => {
    const stored = deps.store.loadSession(deps.sessionId);
    const agent = stored?.agentSnapshot;
    return (
      agent !== undefined &&
      (agent.model !== deps.agent.model || agent.provider !== deps.agent.provider)
    );
  };

  /**
   * Persist one COMPLETED exchange: stage its rows, write them and the session row in one transaction, then —
   * and only then — adopt the staged state in memory. Extracted from `onEvent`'s `session:turn_completed` arm
   * so that arm reads as one decision (persist or just flush) rather than carrying the whole staging protocol
   * inline; the ordering inside it is load-bearing and is documented where it happens.
   */
  const commitTurn = (
    instruction: ReturnType<typeof stageInstruction>,
    userDisplayText: string | undefined,
    tokensUsed: { input: number; output: number },
    toolHistory: readonly SessionToolHistoryEntry[],
    finishReason: string,
    interruption?: SessionInterruption,
  ): void => {
    const direct = instruction.type === 'session_evidence' ? instruction : undefined;
    const scope = protection(origin, direct);
    // STAGE the whole turn against provisional sequence numbers, then write it in ONE transaction (#228).
    // Nothing in-memory moves until that write succeeds, so a failure leaves neither a half-written turn
    // in the transcript nor a phantom sequence in this process.
    const user = stageMessage(sequenceNumber, 'user', instruction);
    const staged: SessionMessage[] = [user];
    for (const entry of toolHistory) {
      for (const [role, content] of [
        ['assistant', [entry.call]],
        ['tool', [durableToolResult(entry.result, scope)]],
      ] as const) {
        staged.push({
          id: deps.uuid(),
          sessionId: deps.sessionId,
          sequenceNumber: sequenceNumber + staged.length,
          role,
          content: [...content],
          timestamp: iso(),
        });
      }
    }
    if (interruption === undefined) {
      // An explicit terminal, even for empty text, distinguishes completion from an interrupted tool loop.
      staged.push(
        stageMessage(
          sequenceNumber + staged.length,
          'assistant',
          durableReply(assistantText, 'answer', origin, scope),
          turnModelCatalogId,
        ),
      );
    } else {
      // ADR-0119: a RETAINED INTERRUPTED turn ends in an interruption row instead of an answer — role `system`
      // (a storage encoding only), empty content, the typed reason. The partial assistant text in `assistantText` is
      // deliberately not stored: it is incomplete and possibly the reason the user stopped. The engine decided to
      // retain the turn and said so on the event, so this never re-derives the predicate.
      staged.push({
        id: deps.uuid(),
        sessionId: deps.sessionId,
        sequenceNumber: sequenceNumber + staged.length,
        role: 'system',
        content: [],
        interruption,
        timestamp: iso(),
      });
    }
    const nextInput = totalInputTokens + tokensUsed.input;
    const nextOutput = totalOutputTokens + tokensUsed.output;
    const activeContext = interruption === undefined ? skills?.pending(sequenceNumber) : undefined;
    deps.store.writeTurn({
      messages: staged.map((message) => ({
        message,
        ...(interruption === undefined && message === staged.at(-1)
          ? { meta: { finishReason } }
          : {}),
        ...(message === user && userDisplayText !== undefined ? { meta: { userDisplayText } } : {}),
      })),
      session: record('active', { input: nextInput, output: nextOutput }),
      ...(pendingName ? { localName: pendingName } : {}),
      ...(activeContext === undefined ? {} : { activeContext }),
    });
    if (activeContext !== undefined) skills?.acknowledge(activeContext);
    // Committed. EVERY in-memory mutation for this turn happens here, AFTER the durable write returned —
    // never before it. The token totals in particular: the columns are deliberately not accumulated for
    // a turn whose messages did not persist (the same rule the comment above states for an errored or
    // aborted turn), so advancing them ahead of the write made a failed turn's tokens leak into the next
    // turn's row — the session then claimed two turns' tokens for one visible exchange.
    hasSavedTurns = true;
    sequenceNumber += staged.length;
    realMessageSeqs.push(user.sequenceNumber);
    const terminal = staged.at(-1);
    if (terminal !== undefined) {
      // The interruption row is the turn's boundary slot (ADR-0095 invariant 5) but not a real message.
      turnBoundarySeqs.push(terminal.sequenceNumber);
      if (interruption === undefined && assistantText.length > 0)
        realMessageSeqs.push(terminal.sequenceNumber);
    }
    totalInputTokens = nextInput;
    totalOutputTokens = nextOutput;
  };

  let durabilityFailure: Error | undefined;

  /**
   * Run a durable write, LATCHING the first failure and then re-throwing it (#W15-4).
   *
   * Re-throwing is load-bearing twice over. It skips every in-memory mutation the arm had queued after the
   * write — which is the whole point: a total that advances past a write that did not land makes this process
   * believe spend it never recorded, and `mutableSessionColumns` makes that write the SINGLE writer, so no
   * later flush can repair it. And it keeps #228's other half: `RunEventBus` isolates the throw and routes it
   * to the listener-error sink, so the user is still TOLD. Swallowing it here would have latched the state
   * and silently removed the notice.
   */
  const persistDurably = (write: () => void): void => {
    try {
      write();
    } catch (err) {
      classified('persistence_failed', err);
      durabilityFailure ??= err instanceof Error ? err : new Error(String(err), { cause: err });
      throw err;
    }
  };

  const onEvent = (event: SessionStreamHandleEvent): void => {
    switch (event.type) {
      case 'agent:token':
        assistantText += event.token;
        return;
      case 'agent:tool_call':
        // The final assistant message is the text AFTER the last tool round-trip (mirrors what the engine
        // stores as result.text), so a pre-tool preamble is discarded on each tool call.
        assistantText = '';
        return;
      case 'cost:updated': {
        // ADR-0059: the invoking model of this billed egress — attributable across a failover. Resolve it to its
        // catalog id NOW (the FK target); the LAST such event of the turn is the model that produced the committed
        // text, so it becomes the assistant row's `modelId` in `session:turn_completed`. Undefined ⇒ NULL (uncataloged).
        const catalogId = event.titlePurpose
          ? undefined
          : deps.resolveModelCatalogId?.(event.model);
        // ADR-0070: fold THIS egress into the durable per-model attribution — the single writer of
        // `agent_sessions.total_cost_microcents`, additively, in one transaction with the `session_costs` row.
        //
        // It runs HERE, on the EVENT — deliberately NOT inside the completed-turn gate below. That gate looks like
        // the natural home and is the wrong one: it wraps the MESSAGE and TOKEN writes, while the session COST is
        // real even for a failed or aborted turn (the engine never decrements it). A cost write behind that gate
        // would silently break the invariant on every errored turn. Writing per event also closes a live hole: a
        // manual `/compact` can bill and then fail without a user-turn terminal. Its failed-compaction
        // event closes the visible moment, while this per-attempt write preserves the actual spend.
        // Actual settlement is acknowledged through the attached money writer, once. The bus
        // only projects the known total; listener delivery is never a durability certificate.
        totalCostMicrocents = event.cumulativeCostMicrocents;
        if (!event.titlePurpose && event.delegated !== true) turnModelCatalogId = catalogId;
        return;
      }
      case 'session:turn_completed':
        // ADR-0119: the interruption row is written iff the event carries `interruption`, so the persister must not
        // trust one the event contradicts (an engine bug). Fail closed and loudly, like any failed durable write: the
        // latch stops further egress and the user is told, instead of persisting a row the event disagrees with.
        if (!interruptionMatchesTurnCompleted(event))
          persistDurably(() => {
            throw new Error('a retained turn\u2019s interruption contradicts its completion event');
          });
        // A COMPLETED exchange, or a turn the engine RETAINED as interrupted (ADR-0119: the event carries
        // `interruption`), writes MESSAGES. Any other ERROR or ABORTED turn (EA7, `stopReason:'aborted'`,
        // ADR-0057) is rolled back by the engine, so persisting its rows would orphan a user message with no
        // in-memory counterpart on chat-resume; the gate below (`interruption !== undefined || (error === undefined
        // && stopReason !== 'aborted')`) keeps the durable transcript equal to what the engine kept. The session
        // COST (the cumulative from cost:updated) is real even for a failed/aborted turn — the engine never decrements it — so flush the row UNCONDITIONALLY
        // so a resumed budget governor seeds from the true spend (ADR-0028), not an understated one. The
        // token COLUMNS, by contrast, are NOT accumulated on a non-persisted turn (gated with the messages).
        // (EA2/ADR-0055 delivers a real, non-zero `tokensUsed` on a failed/aborted turn, but those tokens
        // belong to a rolled-back exchange and must not inflate the session-wide token totals; only the cost,
        // from `cost:updated`, is kept.) A completed exchange always has a user message (the REPL calls
        // beginUserTurn before sendMessage); gating the whole exchange on it prevents an orphaned assistant
        // row with no preceding user row.
        //
        // ADR-0119 narrows that: the engine now RETAINS a turn it accepted, that the provider accepted (it returned
        // content), and that ended by the turn-level abort or a classified error. It says so by setting `interruption`
        // on this event, and the persister writes the user message, the content-free tool structure and one
        // interruption row iff that field is present — the engine and the store cannot disagree, because the store
        // never re-derives the predicate. Everything else (a session-ending cancel emits no event; an unclassified
        // throw, a refusal or Esc before any provider content, the hard cap) still persists no messages.
        if (
          (event.interruption !== undefined ||
            (event.error === undefined && event.stopReason !== 'aborted')) &&
          pendingUser !== undefined
        ) {
          // Only a retained exchange commits its staged name. Ordinary session
          // flushes cannot rewrite either the name or the export seed.
          // A failed write already skipped the reset below by throwing, so `pendingUser` survived — but
          // only by ACCIDENT, and the next `beginUserTurn` overwrote it anyway, losing an exchange the
          // in-memory session still showed (#W15-4). The failure is now latched as well, which is what makes
          // `beginUserTurn` refuse the overwrite and the host refuse further egress.
          // The guard above already narrowed it. Capture the validated part rather
          // than re-asserting one (CLAUDE.md rule 1 — no unsafe `as`).
          const instruction = pendingUser;
          persistDurably(() => {
            commitTurn(
              instruction,
              pendingUserDisplayText,
              event.tokensUsed,
              event.toolHistory ?? [],
              event.stopReason,
              event.interruption,
            );
            if (pendingReceipt) {
              pendingReceipt.saved = true;
              if (!event.interruption && !event.error && event.stopReason !== 'aborted')
                pendingReceipt.retainedForTitle = true;
            }
          });
        } else {
          // A turn the engine did NOT retain persists no messages and accumulates no TOKENS, but the row is still
          // flushed: `updatedAt` moves, and the session COST (already folded per `cost:updated`) is real.
          persistDurably(() => {
            deps.store.updateSession(record('active'));
          });
        }
        if (pendingReceipt && !durabilityFailure) {
          pendingReceipt.sessionId = deps.sessionId;
          pendingReceipt.sequenceNumber = event.sequenceNumber;
        }
        skills?.discardTurn();
        pendingUser = undefined;
        pendingReceipt = undefined;
        pendingName = undefined;
        pendingUserDisplayText = undefined;
        assistantText = '';
        turnModelCatalogId = undefined;
        return;
      case 'session:compacted':
        // ADR-0062: write the append-only boundary marker (summary + role-filtered droppedThroughSequence) and
        // add the summariser's REAL token usage to the totals (the cost microcents already flowed via
        // cost:updated → totalCostMicrocents; flush the row to persist both). Nothing durable is deleted.
        {
          const marker = stageMarker(event.summary, event.keptMessageCount, event.keptTurnCount);
          const nextInput = totalInputTokens + event.tokensUsed.input;
          const nextOutput = totalOutputTokens + event.tokensUsed.output;
          persistDurably(() => {
            deps.store.writeTurn({
              messages: marker === undefined ? [] : [{ message: marker }],
              session: record('active', { input: nextInput, output: nextOutput }),
            });
          });
          adoptMarker(marker);
          totalInputTokens = nextInput;
          totalOutputTokens = nextOutput;
        }
        return;
      case 'session:trimmed':
        // A deterministic /trim — a summary-less boundary marker, no cost. Flush the row (updatedAt) after.
        {
          const marker = stageMarker('', event.keptMessageCount, event.keptTurnCount);
          persistDurably(() => {
            deps.store.writeTurn({
              messages: marker === undefined ? [] : [{ message: marker }],
              session: record('active'),
            });
          });
          adoptMarker(marker);
        }
        return;
      case 'session:cancelled':
        // The session's sole terminal — mark it ended (still resumable from the persisted transcript), then
        // self-detach so the bus listener does not leak if the REPL's close() is skipped on an early exit.
        //
        // Through `persistDurably`, like every other write here (`CR-01`) — but be precise about WHAT that
        // buys: `session:cancelled` is emitted by `AgentSession.cancel()`, so later egress is already
        // refused. The retained latch still matters to the session's actual cleanup owner: a failed
        // final write must survive terminal cancellation and cannot become a clean close verdict.
        //
        // **The `finally` is the load-bearing half.** Before it, a throwing write jumped straight over the two
        // unsubscribe lines and left this persister attached to the bus — so every later event re-entered a
        // persister that could not write. (The user was told either way: the throw always escaped `onEvent`
        // into `deliver`'s listener-error sink.) Cleanup must happen on both paths, and a failed write is
        // exactly when a leak is worst.
        try {
          persistDurably(() => {
            // The Home's `/models` reseat is BUILD-first: the new session's persister adopts this row (and names the new
            // model on it) BEFORE the old session is torn down. This persister's terminal write would then put the OLD
            // model and an `ended` status back on a row that a live session still owns — the very window the adopt write
            // exists to close. A persister whose agent is no longer the row's agent has been superseded: it writes nothing.
            if (supersededByReseat()) return;
            const terminal = record('ended');
            deps.store.updateSession(terminal);
            deps.onTerminalWrite?.(terminal);
          });
        } finally {
          unsubscribe?.();
          unsubscribe = undefined;
        }
        return;
      // Lifecycle/display-only events have no transcript or money write here. Coverage has its
      // acknowledged writer; reasoning remains live-only, never persisted as assistant text.
      case 'session:started':
      case 'session:context_loaded':
      case 'session:turn_started':
      case 'session:exported':
      case 'session:undo_applied':
      case 'session:compacting':
      case 'session:compaction_failed':
      case 'session:compaction_budget_refused':
      case 'agent:reasoning':
      case 'agent:tool_result':
      case 'agent:approval_requested':
      case 'cost:usage_pending':
      case 'cost:usage_disposition':
      case 'budget:estimate_committed':
        return;
      default: {
        const exhaustive: never = event;
        return exhaustive;
      }
    }
  };

  let releaseSessionWriter: (() => void) | undefined;
  const persister: SessionPersister = {
    ownsWriter: () =>
      started &&
      !closed &&
      (releaseSessionWriter !== undefined || deps.claimSessionWriter === undefined),
    start(): void {
      if (closed) throw new Error('session persistence is closed');
      if (started) return;
      releaseSessionWriter = deps.claimSessionWriter?.();
      try {
        const adoptedMessages = deps.verifyAdoption?.();
        // A resumed session's row already exists (the prior process inserted it); re-INSERTing would hit the
        // UNIQUE primary key and crash on start. Fresh owners use the atomic creation API; resume must
        // adopt an existing row and hydrate its running totals BEFORE any turn flushes — otherwise the first resumed
        // `turn_completed` would write `record('active')` with only the new turn's delta, silently discarding the
        // persisted totals (cost too: a zero-egress resumed turn emits no `cost:updated`, so without the seed the
        // flush would reset the row's cost to 0).
        const existing = deps.store.loadSession(deps.sessionId);
        if (deps.mode === 'fresh') {
          const fresh = record('active');
          deps.usageStore.createFreshSession(
            {
              id: fresh.id,
              agentSlug: fresh.agentSlug,
              agentSnapshot: fresh.agentSnapshot,
              context: fresh.context,
              createdAt: fresh.createdAt,
              ...(fresh.agentId === undefined ? {} : { agentId: fresh.agentId }),
              ...(fresh.modelId === undefined ? {} : { modelId: fresh.modelId }),
            },
            undefined,
            deps.titleGeneration,
          );
        } else {
          if (existing === undefined) throw new Error('session to adopt does not exist');
          // Historical flat variables are stored evidence, not fresh invocation data.
          // The engine receives the cleaned host context; preserve the existing row only here.
          if (existing.context.variables !== undefined)
            persistenceContext = { ...deps.context, variables: existing.context.variables };
          totalInputTokens = existing.totalInputTokens;
          totalOutputTokens = existing.totalOutputTokens;
          totalCostMicrocents = existing.totalCostMicrocents;
          // ADR-0062: seed the real-message sequences from the SAME projection the engine resumes from
          // (`resumableMessageSequences` — past the compaction boundary, completed-turn projected, trailing-unanswered-
          // `user` rolled back), NOT a bare role filter. A role-only seed would include a rolled-back trailing
          // `user` the engine dropped, making the next compaction's boundary off-by-one → a silent kept-message
          // loss (the step-3 review data-loss trap). One shared projection ⇒ the host + engine can never drift.
          const messages = adoptedMessages ?? deps.store.loadMessages(deps.sessionId);
          hasSavedTurns = completedSessionTurns(messages, false).length > 0;
          realMessageSeqs.push(...resumableMessageSequences(messages));
          turnBoundarySeqs.push(...resumableTurnBoundarySequences(messages));
          // A `/models` reseat builds a NEW session over this SAME row, and what a later resume reads is the row's agent
          // snapshot. Without this write the row names the OLD model until the first completed turn, so a process that
          // dies before then resumes on a model the person had already left. Written only when the model or provider
          // differs. A changed binding must be durable before the host reports success.
          if (
            !isDeepStrictEqual(existing.agentSnapshot, deps.agent) ||
            !isDeepStrictEqual(
              existing.context.modelDeployment,
              persistenceContext.modelDeployment,
            ) ||
            !isDeepStrictEqual(
              existing.context.fallbackDestinations,
              persistenceContext.fallbackDestinations,
            )
          ) {
            deps.store.updateSession(record('active'));
          }
        }
        const loadedCoverage = deps.usageStore.loadCoverage(deps.sessionId);
        if (loadedCoverage === undefined) throw new Error('session coverage is unavailable');
        initialUsageCoverage = {
          coverage: loadedCoverage.coverage,
          models: loadedCoverage.models,
          started: true,
          highWater: 0,
        };
        unsubscribe = deps.handle.subscribe(onEvent);
        started = true;
      } catch (error) {
        classified('storage_failed', error);
        releaseSessionWriter?.();
        releaseSessionWriter = undefined;
        throw error;
      }
    },
    get durabilityFailure(): Error | undefined {
      return durabilityFailure;
    },
    titleGeneration: deps.mode === 'fresh' ? deps.titleGeneration : undefined,
    get hasSavedTurns(): boolean {
      return hasSavedTurns;
    },
    beginUserTurn(
      text: string,
      userDisplayText?: string,
      binding?: SessionOriginBinding,
      evidence?: SessionEvidenceInput,
      receipt?: TurnReceipt,
      localName?: LocalChatName,
    ): void {
      // A staged turn that is still pending because its write FAILED must never be overwritten (#W15-4) —
      // that overwrite is how the durable transcript lost an exchange the in-memory session still had. The
      // host refuses new egress once `durabilityFailure` is set, so this is the backstop rather than the
      // gate; on the healthy path `pendingUser` is always cleared by the turn terminal above.
      if (durabilityFailure !== undefined) return;
      if (binding && origin && origin !== binding)
        throw new Error('Cannot change the live conversation owner.');
      origin ??= binding;
      pendingUser = stageInstruction(text, origin, evidence);
      pendingReceipt = receipt;
      pendingName = localName;
      if (receipt) receipt.earlier = hasSavedTurns;
      pendingUserDisplayText = userDisplayText;
      assistantText = '';
      turnModelCatalogId = undefined; // a fresh turn: attribute the assistant row to THIS turn's egress, never a prior one
    },
    async recordConservativeCommitment(commitment: {
      readonly model: string;
      readonly estimateMicrocents: number;
    }): Promise<void> {
      // `async`, so a SYNCHRONOUS store throw reaches the governor's barrier as a REJECTION. The store write
      // is synchronous under `better-sqlite3`, and the comment below already says the barrier "needs a real
      // rejection to classify" — which a sync throw is not. Same class as `checkpointer.load`.
      // ADR-0074 §4. The store's own transaction is what makes this durable: the per-model row and the session
      // aggregate move together under `BEGIN IMMEDIATE`, so a crash between them is impossible. Nothing here
      // touches a realized figure — that separation is the ADR's central negative guarantee, and it lives in the
      // store rather than being re-asserted at every caller.
      //
      // The catalog id is resolved the same way the realized write resolves it, so the conservative row lands on
      // the SAME `(session, model)` bucket and the two figures stay joinable. Not awaited-then-caught here: the
      // governor's barrier is the caller and it needs a real rejection to classify.
      // ONCE, not twice: the resolver is documented "live per lookup", so calling it in both the guard and the
      // value costs two catalog queries on a promise the governor's barrier awaits — and leaves a window where a
      // concurrent `/models` refresh between them yields `undefined`. The realized path already does this.
      persistDurably(() => {
        const catalogId = deps.resolveModelCatalogId?.(commitment.model);
        deps.store.recordSessionConservativeCommitment({
          id: deps.uuid(),
          sessionId: deps.sessionId,
          model: commitment.model, // the RAW provider string — the attribution key, never the catalog UUID
          ...(catalogId === undefined ? {} : { modelCatalogId: catalogId }),
          estimateMicrocents: commitment.estimateMicrocents,
          ts: deps.now(),
        });
      });
      await Promise.resolve();
    },
    appendRecord(recorded: SessionRecord): boolean {
      if (!started || closed) return false;
      const slot = nextRecordSlot();
      try {
        // ONE row, in ONE `BEGIN IMMEDIATE` through `withSessionUsageWrite` (the ADR-0104 triggers count every `session_messages` insert;
        // the same transaction acknowledges the revision they bumped). No session row is flushed: a record changes no total and no status.
        deps.store.writeTurn({
          messages: [
            {
              message: {
                id: slot.id,
                sessionId: deps.sessionId,
                sequenceNumber: slot.sequenceNumber,
                role: 'system',
                content: [],
                record: recorded,
                timestamp: slot.timestamp,
              },
            },
          ],
        });
      } catch {
        incident('persistence_failed');
        // NOT `persistDurably`: no latch, no listener-error notice. The caller is told by the `false` and words the refusal itself; the
        // transaction rolled back, so the sequence is still free and nothing in memory moved.
        return false;
      }
      adoptRecordSlot(slot);
      return true;
    },
    withRecordSlot<T>(write: (slot: SessionRecordSlot) => T, landed: (result: T) => boolean): T {
      if (!started || closed) throw new Error('session persistence is unavailable');
      const slot = nextRecordSlot();
      const result = write(slot);
      if (landed(result)) adoptRecordSlot(slot);
      return result;
    },
    attachApprovalDecisionFlush(flush): void {
      if (closed) {
        flush();
        return;
      }
      flushApprovalDecisions?.();
      flushApprovalDecisions = flush;
    },
    attachActiveContext(value): void {
      if (!closed) skills = value;
    },
    close(): void {
      try {
        closed = true;
        skills?.discardTurn();
        flushApprovalDecisions?.();
        flushApprovalDecisions = undefined;
        for (const receipt of usageReceipts.values()) deps.usageStore.retire(receipt);
        usageReceipts.clear();
        unsubscribe?.();
        unsubscribe = undefined;
      } finally {
        releaseSessionWriter?.();
        releaseSessionWriter = undefined;
      }
    },
  };
  // ADR-0074 §4: the persister attaches ITSELF as the durable sink, rather than every construction site
  // remembering to. That inversion is the fix for a real gap — the manual call had been wired at exactly one of
  // the four sites, so `/clear`, the Home's inline chat and `chat-resume` were all committing into a rejected
  // promise and marking their session durability-broken on the first usage-less response.
  // #W15-4: the host's `preEgress` gate reads THIS persister's latched failure, so a session whose record is
  // already lost stops spending instead of carrying on above a transcript that fell behind.
  deps.attachUsageWriter({
    initialCoverage: () => initialUsageCoverage,
    persistCommitment: (commitment) => persister.recordConservativeCommitment(commitment),
    readSnapshot: (forwarded) => {
      const snapshot = deps.store.loadSessionCostBreakdown(deps.sessionId);
      totalCostMicrocents = snapshot.totalCostMicrocents;
      deps.onUsageSnapshot?.(snapshot, forwarded);
      return {
        cumulativeCostMicrocents: snapshot.totalCostMicrocents,
        cumulativeUnpricedCalls: snapshot.rows.reduce((sum, row) => sum + row.unpricedCalls, 0),
        usageCoverage: snapshot.coverage,
      };
    },
    registerChild: (input) => {
      if (!started || closed || durabilityFailure !== undefined)
        throw new Error('session persistence is unavailable');
      return deps.usageStore.registerChild({ ...input, sessionId: deps.sessionId });
    },
    begin: async (draft, child) => {
      if (!started || closed || durabilityFailure !== undefined)
        throw new Error('session persistence is unavailable');
      let receipt: SessionUsageReceipt | undefined;
      persistDurably(() => {
        receipt = deps.usageStore.beginInvocation({
          ...(child ? { child } : {}),
          sessionId: deps.sessionId,
          model: draft.model,
          producerId,
          // The producer scopes this ordinal; authored agent IDs are unbounded business identity.
          dispatchId: String(++dispatchOrdinal),
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        });
      });
      if (receipt === undefined) throw new Error('session pending receipt is unavailable');
      usageReceipts.set(receipt.invocation, receipt);
      return await Promise.resolve(receipt.invocation);
    },
    disposition: (draft) => {
      const receipt = usageReceipts.get(draft.invocation);
      if (receipt === undefined) throw new Error('session usage receipt is unavailable');
      persistDurably(() => {
        deps.usageStore.disposition(receipt, draft.disposition);
        if (draft.receiptPending !== true) {
          deps.usageStore.retire(receipt);
          usageReceipts.delete(draft.invocation);
        }
      });
    },
    record: (draft) => {
      const receipt =
        draft.invocation === undefined ? undefined : usageReceipts.get(draft.invocation);
      if (receipt === undefined)
        throw new Error('session actual cost requires a live usage receipt');
      persistDurably(() => {
        const catalogId =
          draft.unattributedModel === true ? undefined : deps.resolveModelCatalogId?.(draft.model);
        const accepted = deps.store.recordSessionCost({
          id: deps.uuid(),
          sessionId: deps.sessionId,
          model: draft.model,
          ...(catalogId === undefined ? {} : { modelCatalogId: catalogId }),
          inputTokens: draft.inputTokens,
          outputTokens: draft.outputTokens,
          ...(draft.cacheReadTokens === undefined
            ? {}
            : { cacheReadTokens: draft.cacheReadTokens }),
          ...(draft.cacheWriteTokens === undefined
            ? {}
            : { cacheWriteTokens: draft.cacheWriteTokens }),
          costMicrocents: draft.costMicrocents,
          priced: draft.priced,
          ts: deps.now(),
          usageReceipt: receipt,
          ...(draft.inlineUsageInvocation === undefined
            ? {}
            : { inlineUsageInvocation: draft.inlineUsageInvocation }),
        });
        if (!accepted) throw new Error('session actual cost acknowledgement refused');
        usageReceipts.delete(receipt.invocation);
      });
    },
  });
  deps.attachDurabilityProbe(() => persister.durabilityFailure);
  deps.attachEffectTurnAllocator((sessionId) => {
    if (sessionId !== deps.sessionId || !started || closed || durabilityFailure !== undefined)
      throw new Error('session persistence is unavailable');
    return deps.store.reserveEffectTurnKey(sessionId);
  });
  deps.governor?.attachConservativeWriter((commitment) =>
    persister.recordConservativeCommitment(commitment),
  );
  return persister;
}
