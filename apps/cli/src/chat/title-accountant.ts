import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import {
  SessionUsageError,
  createRouteSpendStore,
  createSessionStore,
  createSessionUsageStore,
  openTitleDatabase,
  spendOwnerSha256,
  spendUsageSha256,
  titleDatabase,
  type DbClient,
  type SessionUsageReceipt,
  type RouteSpendOutcome,
} from '@relavium/db';
import { canonicalJson } from '@relavium/shared';
import { claimTitleWriter } from '../history/session-writer.js';
import {
  checkedTitleFrame,
  titleCommand,
  type TitleResponse,
  type TitleCommand,
  type TitleOpen,
} from './title-protocol.js';

function refused(): never {
  throw new Error('Title accounting unavailable.');
}

function checkFiles(path: string) {
  const root = dirname(path);
  const uid = process.getuid?.();
  if (uid === undefined || basename(root) !== '.relavium' || basename(path) !== 'history.db')
    return refused();
  for (const file of [root, path]) {
    const stat = lstatSync(file);
    if (
      stat.uid !== uid ||
      (stat.mode & 0o077) !== 0 ||
      (file === root ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
    )
      return refused();
  }
  return root;
}

/** Only the private accounting child owns this object. A request carries
 * correlation, never possession of the database receipt. */
class TitleAccountant {
  readonly challenge = randomUUID();
  #opened: TitleOpen | undefined;
  #release: (() => void) | undefined;
  #client: DbClient | undefined;
  #receipt: SessionUsageReceipt | undefined;
  #prepared = false;
  #resolved = false;
  #provisional = false;
  #outcome: RouteSpendOutcome | undefined;
  #priced = false;
  #next = 0;
  done = false;

  step(msg: TitleCommand): TitleResponse {
    const { channel, seq, attemptId } = msg;
    const header = { channel, seq, attemptId };
    const ack = { ...header, kind: 'ack' } as const;
    if (
      this.done ||
      !process.connected ||
      channel !== process.env['RELAVIUM_TITLE_CHANNEL'] ||
      process.env['RELAVIUM_TITLE_PARENT'] !== String(process.ppid) ||
      seq !== this.#next++
    )
      return refused();
    const open = (msg: Extract<TitleCommand, { kind: 'open' }>): TitleResponse => {
      if (this.#opened || msg.claim.attemptId !== attemptId || seq !== 0) return refused();
      this.#opened = msg;
      try {
        this.#release = claimTitleWriter(checkFiles(msg.path), msg.sessionId);
        // If the original parent exited between its probe and the child
        // claim, another host may now own the primary lock. Never open
        // history on its authority. A later takeover sees our child lock.
        if (!process.connected || process.env['RELAVIUM_TITLE_PARENT'] !== String(process.ppid)) {
          this.done = true;
          return { ...header, kind: 'skip' };
        }
        this.#client = openTitleDatabase(msg);
        return { ...header, kind: 'ready', challenge: this.challenge };
      } catch {
        this.done = true;
        return { ...header, kind: 'skip' };
      }
    };
    if (msg.kind === 'open') {
      return open(msg);
    }
    const opened = this.#opened;
    if (!opened || !this.#client || opened.attemptId !== attemptId) return refused();
    const { db } = this.#client;
    const { claim, sessionId, model } = opened;
    if (titleDatabase(db).identity !== opened.identity) return refused();
    const usage = createSessionUsageStore(db);
    const prepare = (msg: Extract<TitleCommand, { kind: 'prepare' }>): TitleResponse => {
      if (this.#prepared || msg.challenge !== this.challenge) return refused();
      this.#prepared = true;
      try {
        this.#receipt = usage.beginInvocation({
          chatTitle: claim,
          model,
          sessionId,
          producerId: randomUUID(),
          dispatchId: attemptId,
          round: 0,
          chainAttempt: 1,
        });
        return { ...header, kind: 'pending', invocation: this.#receipt.invocation };
      } catch (error) {
        const failedClaim = (): TitleResponse => {
          if (
            !db.$client.inTransaction &&
            error instanceof SessionUsageError &&
            error.code === 'title_limit'
          ) {
            this.done = true;
            return { ...header, kind: 'skip', limit: true };
          }
          if (
            !db.$client.inTransaction &&
            ((error instanceof SessionUsageError && error.code === 'receipt_invalid') ||
              (error instanceof Error && 'code' in error && error.code === 'SQLITE_BUSY'))
          ) {
            this.done = true;
            return { ...header, kind: 'skip' };
          }
          return refused();
        };
        return failedClaim();
      }
    };
    if (msg.kind === 'prepare') {
      return prepare(msg);
    }
    // Preparation always uses timeout zero. Only this private child can wait
    // to preserve an existing receipt. Five mandatory writer attempts at 1.25s
    // plus their backoff can outlast publication without blocking the parent.
    if (this.#receipt) this.#client.sqlite.pragma('busy_timeout = 1250');
    const receipt = this.#receipt;
    if (!receipt) {
      if (msg.kind !== 'close') return refused();
      this.done = true;
      return ack;
    }
    const routes = createRouteSpendStore(db);
    const route = () => {
      const row = routes.attempt(attemptId);
      if (
        row &&
        (row.model !== model ||
          row.ownerScopeSha256 !== spendOwnerSha256({ kind: 'session', id: sessionId }) ||
          row.usageSha256 !== spendUsageSha256(receipt.invocation) ||
          row.reserved !== 0 ||
          row.status !== 'pending_dispatch')
      )
        return refused();
      return row;
    };
    const close = (msg: Extract<TitleCommand, { kind: 'close' }>): TitleResponse => {
      if (this.#resolved) {
        this.done = true;
        return ack;
      }
      if (this.#provisional && this.#outcome) {
        usage.retire(receipt);
      } else if (
        msg.unsent &&
        !this.#provisional &&
        (!this.#outcome || this.#outcome.kind === 'unsent')
      ) {
        const row = this.#outcome ? undefined : route();
        if (row) routes.settle(attemptId, Math.max(row.createdAt, Date.now()), { kind: 'unsent' });
        if (!usage.disposition(receipt, { kind: 'not_invoked', reason: 'cancelled' }))
          return refused();
      } else return refused();
      this.done = true;
      return ack;
    };
    if (msg.kind === 'close') {
      return close(msg);
    }
    if (this.#resolved || canonicalJson(msg.invocation) !== canonicalJson(receipt.invocation))
      return refused();
    const recordRoute = (msg: Extract<TitleCommand, { kind: 'route' }>): TitleResponse => {
      const row = route();
      if (
        !row ||
        this.#outcome ||
        (msg.outcome.kind === 'measured' &&
          (msg.outcome.from !== row.createdAt || msg.outcome.to !== msg.at))
      )
        return refused();
      this.#outcome = msg.outcome;
      const final = routes.settle(attemptId, msg.at, msg.outcome);
      if (final.status !== 'released' && final.status !== 'uncertain' && final.status !== 'settled')
        return refused();
      this.#priced = final.status === 'settled' && final.realized === 0;
      return { ...header, kind: 'route', status: final.status };
    };
    if (msg.kind === 'route') {
      return recordRoute(msg);
    }
    const recordDisposition = (
      msg: Extract<TitleCommand, { kind: 'disposition' }>,
    ): TitleResponse => {
      if (msg.disposition.kind === 'not_invoked') {
        if (this.#outcome ? this.#outcome.kind !== 'unsent' : !!route()) return refused();
      } else if (!msg.provisional && !this.#outcome) return refused();
      if (msg.provisional && msg.disposition.kind !== 'incomplete') return refused();
      if (!usage.disposition(receipt, msg.disposition) && !this.#provisional) return refused();
      this.#provisional = msg.provisional;
      if (!msg.provisional) {
        if (msg.disposition.kind === 'incomplete') usage.retire(receipt);
        this.#resolved = true;
      }
      return ack;
    };
    if (msg.kind === 'disposition') {
      return recordDisposition(msg);
    }
    const recordCost = (): TitleResponse => {
      const evidence = this.#outcome?.kind === 'measured' ? this.#outcome.usage : undefined;
      if (
        evidence?.kind !== 'complete' ||
        msg.priced !== this.#priced ||
        msg.inputTokens !== evidence.usage.inputTokens ||
        msg.outputTokens !== evidence.usage.outputTokens ||
        (msg.cacheReadTokens ?? 0) !== (evidence.usage.cacheReadTokens ?? 0) ||
        (msg.cacheWriteTokens ?? 0) !== (evidence.usage.cacheWriteTokens ?? 0)
      )
        return refused();
      const accepted = createSessionStore(db).recordSessionCost({
        sessionId,
        model,
        id: attemptId,
        ts: msg.at,
        usageReceipt: receipt,
        priced: msg.priced,
        costMicrocents: 0,
        inputTokens: msg.inputTokens,
        outputTokens: msg.outputTokens,
        ...(msg.cacheReadTokens === undefined ? {} : { cacheReadTokens: msg.cacheReadTokens }),
        ...(msg.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: msg.cacheWriteTokens }),
      });
      if (!accepted) return refused();
      this.#resolved = true;
      return ack;
    };
    return recordCost();
  }

  close() {
    this.done = true;
    // On disconnect never guess whether the parent handed off. Existing
    // pending or unknown evidence survives and the OS fence closes last.
    if (this.#client?.sqlite.open) this.#client.sqlite.close();
    this.#release?.();
    this.#release = undefined;
  }
}

export async function runTitleAccountant(): Promise<number> {
  const owner = new TitleAccountant();
  try {
    return await new Promise<number>((resolve) => {
      let closed = false;
      const stop = (status: number) => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        process.off('message', onMessage);
        process.off('disconnect', disconnected);
        resolve(status);
      };
      const disconnected = () => stop(owner.done ? 0 : 1);
      const onMessage = (raw: unknown) => {
        if (closed) return;
        try {
          checkedTitleFrame(raw);
          const msg = titleCommand.parse(raw);
          const reply = owner.step(msg);
          if (!process.send) return stop(1);
          process.send(reply, (error: Error | null) => {
            if (error) stop(1);
            else if (owner.done) stop(0);
          });
        } catch {
          stop(1);
        }
      };
      const timer = setTimeout(() => stop(1), 15000);
      process.on('disconnect', disconnected);
      process.on('message', onMessage);
      if (!process.connected) stop(1);
    });
  } finally {
    owner.close();
  }
}
