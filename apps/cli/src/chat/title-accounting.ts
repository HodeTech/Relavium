import {
  MoneyDurability,
  type PendingUsageDraft,
  type SettledAttemptDraft,
  type UsageDispositionDraft,
} from '@relavium/core';
import {
  checkTitleHandoff,
  SessionUsageError,
  checkTitlePublication,
  openTitleDatabase,
  previewTitleSpend,
  reserveTitleSpend,
  titleDatabase,
  type Db,
  type RouteSpendAttempt,
  type RouteSpendOutcome,
  type TxDb,
} from '@relavium/db';
import type { UsageInvocation, TitleClaim, ChatTitlePurpose } from '@relavium/shared';
import { TitleChannel } from './title-channel.js';

export type TitleAccountingEvent = (
  | ({ type: 'cost:usage_pending'; invocation: UsageInvocation } & PendingUsageDraft)
  | ({ type: 'cost:usage_disposition' } & UsageDispositionDraft)
  | ({ type: 'cost:updated' } & SettledAttemptDraft)
) & { titlePurpose: ChatTitlePurpose };
export interface TitleAccountingInput {
  readonly db: Db;
  readonly claim: TitleClaim;
  readonly sessionId: string;
  readonly model: string;
  /** Re-read current limits, authority and cancellation at every external boundary. */
  readonly current: () => TitleClaim['limits'] | undefined;
  readonly publish: (event: TitleAccountingEvent) => void;
  readonly failure: () => void;
}
function refuse(): never {
  throw new Error('Title accounting unavailable.');
}

const active = new Map<string, ReturnType<typeof createTitleAccount>>();
export function titleSpendOwner(
  id: string,
  owner: string,
  purpose: ChatTitlePurpose,
  connection: string,
) {
  const value = active.get(id);
  if (
    !value ||
    value.sessionId !== owner ||
    value.purpose !== purpose ||
    value.connection !== connection
  )
    return refuse();
  return value;
}

function createTitleAccount(
  input: TitleAccountingInput,
  channel: TitleChannel,
  pin: ReturnType<typeof titleDatabase>,
  challenge: string,
) {
  const { sessionId, model, claim } = input;
  const { attemptId, purpose: titlePurpose } = claim;
  let invocation: UsageInvocation | undefined;
  let reserved: RouteSpendAttempt | undefined;
  let handoff = false;
  let skipped = false;
  let limited = false;
  let broken = false;
  let charged = false;
  let settled: Promise<void> | undefined;
  let prepared = false;
  let closed = false;
  const fail = () => {
    if (!broken) {
      broken = true;
      input.failure();
    }
    return refuse();
  };
  const check = (db: Db) => {
    if (
      titleDatabase(db).identity !== pin.identity ||
      titleDatabase(input.db).identity !== pin.identity
    )
      return refuse();
    const limits = input.current();
    if (!limits || broken) return refuse();
    return { ...claim, limits };
  };
  const identity = () => {
    if (!invocation) return refuse();
    return { sessionId, model, invocation };
  };
  const verify = (id: UsageInvocation | undefined) => {
    if (!id || id !== invocation) return fail();
    return id;
  };
  let ready: (() => void) | undefined;
  const joinRoute = async () => {
    if (reserved && !settled) {
      // Cancellation can retire the chain before the adapter acknowledges
      // non-delivery. Never guess the outcome or release a live reservation.
      const finished = new Promise<void>((resolve) => {
        ready = resolve;
      });
      await Promise.race([finished, channel.untilExit()]);
      ready = undefined;
      if (!settled) return fail();
    }
    await settled;
  };
  const writer = new MoneyDurability({
    beginUsageInvocation: async (draft) => {
      if (
        draft.mediaSubmission ||
        draft.providerManaged ||
        draft.model !== model ||
        draft.round !== 0 ||
        draft.chainAttempt !== 1 ||
        prepared
      )
        return refuse();
      if (!input.current()) {
        skipped = true;
        return refuse();
      }
      prepared = true;
      const reply = await channel.send({ kind: 'prepare', challenge }).catch(fail);
      if (reply.kind === 'skip') {
        limited = reply.limit === true;
        skipped = true;
        return refuse();
      }
      if (
        reply.kind !== 'pending' ||
        reply.invocation.dispatchId !== attemptId ||
        // The schema verifies a positive ordinal. This is the next position
        // in the root ledger, independent of the one-shot chain attempt.
        reply.invocation.chainAttempt !== 1 ||
        reply.invocation.round !== 0
      )
        return fail();
      invocation = Object.freeze(reply.invocation);
      input.publish({ type: 'cost:usage_pending', titlePurpose, ...draft, invocation });
      return invocation;
    },
    emitUsageDisposition: async (draft) => {
      const id = verify(draft.invocation);
      if (!draft.receiptPending) await joinRoute();
      const result = await channel.send({
        kind: 'disposition',
        invocation: id,
        provisional: draft.receiptPending === true,
        disposition: draft.disposition,
      });
      if (result.kind !== 'ack') return fail();
      input.publish({ type: 'cost:usage_disposition', titlePurpose, ...draft });
    },
    emit: async (draft) => {
      const id = verify(draft.invocation);
      if (!handoff || !reserved || draft.costMicrocents !== 0 || draft.model !== model)
        return fail();
      await joinRoute();
      const reply = await channel.send({
        kind: 'charge',
        invocation: id,
        at: Date.now(),
        priced: draft.priced,
        inputTokens: draft.inputTokens,
        outputTokens: draft.outputTokens,
        ...(draft.cacheReadTokens === undefined ? {} : { cacheReadTokens: draft.cacheReadTokens }),
        ...(draft.cacheWriteTokens === undefined
          ? {}
          : { cacheWriteTokens: draft.cacheWriteTokens }),
      });
      if (reply.kind !== 'ack') return fail();
      charged = draft.priced;
      input.publish({ type: 'cost:updated', titlePurpose, ...draft });
    },
  });
  const port = writer.turnPort(() => 0);
  const { beginUsageInvocation, claimUsage, usageDisposition } = port;
  if (!beginUsageInvocation || !claimUsage || !usageDisposition) return refuse();
  // A shutdown and ordinary settlement may race. Join one acknowledged close.
  let closing: Promise<void> | undefined;
  async function close(): Promise<void> {
    try {
      await writer.join();
      if ((writer.durabilityBroken && !skipped) || broken) return fail();
      if (settled) await settled;
      if (
        (!skipped || !prepared) &&
        (await channel.send({ kind: 'close', unsent: !handoff })).kind !== 'ack'
      )
        return fail();
    } catch {
      if (!skipped || broken) fail();
    } finally {
      closed = true;
      if (active.get(attemptId) === owner) active.delete(attemptId);
      try {
        await channel.join();
      } catch {
        if (prepared && !skipped) fail();
      }
    }
  }
  const owner = {
    sessionId,
    connection: claim.connection,
    purpose: titlePurpose,
    money: { ...port, beginUsageInvocation, claimUsage, usageDisposition },
    reserve(
      db: Db,
      request: Parameters<typeof reserveTitleSpend>[1],
      id: UsageInvocation | undefined,
    ) {
      if (reserved || closed || request.invocationId !== attemptId || id !== identity().invocation)
        return refuse();
      check(db);
      reserved = reserveTitleSpend(db, request);
    },
    beforeDispatch(tx: TxDb, db: Db) {
      if (!reserved || handoff || closed) return refuse();
      const checked = check(db);
      const { tokens, usd } = checked.limits;
      try {
        checkTitleHandoff(tx, identity(), checked);
      } catch (error) {
        limited = error instanceof SessionUsageError && error.code === 'title_limit';
        throw error;
      }
      const final = input.current();
      if (!final || final.tokens !== tokens || final.usd !== usd) return refuse();
      handoff = true;
    },
    finish(outcome: RouteSpendOutcome, at: number) {
      if (!reserved || settled || closed) return fail();
      const projected = previewTitleSpend(reserved, outcome, at);
      settled = channel
        .send({ kind: 'route', invocation: identity().invocation, outcome, at })
        .then((reply) => {
          if (reply.kind !== 'route' || reply.status !== projected.status) return fail();
        });
      ready?.();
      void settled.catch(() => {
        if (!broken) {
          broken = true;
          input.failure();
        }
      });
      return projected;
    },
    verified() {
      if (!closed || !charged || broken || skipped) return undefined;
      const current = identity();
      const client = openTitleDatabase(pin);
      try {
        client.db.transaction((tx) => checkTitlePublication(tx, current, check(client.db)), {
          behavior: 'immediate',
        });
        return current;
      } finally {
        client.sqlite.close();
      }
    },
    get status() {
      if (handoff) return 'handed-off';
      return limited ? 'limit' : 'not-sent';
    },
    get skipped() {
      return skipped && !broken;
    },
    close(): Promise<void> {
      closing ??= close();
      return closing;
    },
  };
  return owner;
}

export async function openTitleAccount(input: TitleAccountingInput) {
  const { sessionId, model, claim } = input;
  const pin = titleDatabase(input.db);
  if (!input.current() || active.has(claim.attemptId)) return undefined;
  const channel = new TitleChannel(claim.attemptId);
  let retained = false;
  try {
    const reply = await channel.send({ kind: 'open', ...pin, claim, sessionId, model });
    if (reply.kind !== 'ready' || active.has(claim.attemptId)) return undefined;
    const owner = createTitleAccount(input, channel, pin, reply.challenge);
    active.set(claim.attemptId, owner);
    retained = true;
    return owner;
  } finally {
    if (!retained) await channel.join().catch(() => {});
  }
}
