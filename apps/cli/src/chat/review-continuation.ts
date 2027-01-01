import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  createSessionArtifactStore,
  type Db,
  type SessionArtifactKey,
  type SessionChildOwner,
} from '@relavium/db';
import { openReviewArtifacts, type ReviewStorageAccess } from './review-artifacts.js';
import { reviewLifetime, workerRequest } from '../delegation/operator-request.js';
import { formatUsdExact } from '../render/notation.js';
import { flowLine } from '../render/tui/flow-text.js';
import { framedFlow } from '../home/framed-flow.js';
import type { NativePromptFlow, NativeChordPort } from '../render/tui/native-prompt-channel.js';

interface NextRead {
  readonly agent: string;
  readonly definition: string;
  readonly objective: string;
  readonly destination: string;
  readonly author: string;
  readonly task: string;
  readonly quotedMicrocents: number;
  readonly tokenBound: number;
  readonly remainingRootMicrocents: number;
  readonly tools: false;
  readonly attempts: 1;
}

interface ReadHost {
  readonly access: ReviewStorageAccess;
  /** Re-resolve the catalog, original purpose, source authority, current quote and root limits.
   * Return only a separately supplied, tool-free, one-request input. */
  readonly resolve: () => NextRead | undefined;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly signal: AbortSignal;
  /** Allocate a fresh direct worker without beginning any provider work. */
  readonly allocate: () => SessionChildOwner | Promise<SessionChildOwner>;
  /** Tear down an allocated worker if the handoff fails before dispatch.
   * Its durable usage identity and any committed link must remain intact. */
  readonly abandon: (owner: SessionChildOwner) => Promise<void>;
  /** Use normal root admission and the reviewed connection. No fallback or retry. */
  readonly send: (
    input: Readonly<NextRead>,
    owner: SessionChildOwner,
    deadline: number,
  ) => Promise<void>;
}

export function nextReadDigest(task: string) {
  return createHash('sha256').update(task, 'utf8').digest('hex');
}

const refused = 'The previous read or its limits could not be verified. No new request.';
const measured = (value: number) => Number.isSafeInteger(value) && value > 0;

/** Never recover a process or a permission. This narrow profile authorizes
 * the outstanding second independent input only. No prior report is sent. */
export async function continueReviewedRead(db: Db, key: SessionArtifactKey, host: ReadHost) {
  const { access, flow, signal } = host;
  let allocated: SessionChildOwner | undefined;
  let started = false;
  try {
    const read = openReviewArtifacts(db, key, access);
    const saved = read.inspect();
    const first = saved?.items[0];
    if (saved?.items.length !== 1 || first?.state !== 'captured' || !first.record.boundary)
      return refused;
    const { record, childRunId } = first;
    const boundary = first.record.boundary;
    const ledger = createSessionArtifactStore(db, access.now);
    const link = ledger.continuation(key, childRunId, JSON.stringify(record));
    const { priorCostMicrocents, priorTokens } = link.charge;
    const input = host.resolve();
    if (!input) return refused;
    const job = Object.freeze({ ...input });
    const { task, agent, destination, quotedMicrocents, tokenBound, remainingRootMicrocents } = job;
    const literal = workerRequest('spawn', agent + ' ' + task);
    if (
      !literal ||
      literal.text !== task ||
      literal.target !== agent ||
      !destination ||
      flowLine(destination) !== destination ||
      job.author !== record.author ||
      job.definition !== boundary.definition ||
      job.objective !== boundary.objective ||
      nextReadDigest(task) !== boundary.pendingInput ||
      job.tools !== false ||
      job.attempts !== 1 ||
      ![quotedMicrocents, tokenBound, remainingRootMicrocents].every(measured) ||
      quotedMicrocents >
        Math.min(remainingRootMicrocents, boundary.costLimit - priorCostMicrocents) ||
      tokenBound > boundary.tokenLimit - priorTokens
    )
      return refused;
    const start = access.now();
    const deadline = Math.min(saved.expiresAt, boundary.deadline);
    const expires = Math.min(start + reviewLifetime, deadline);
    const current = () => {
      const now = access.now();
      return (
        !signal.aborted &&
        Number.isSafeInteger(now) &&
        now >= start &&
        now < expires &&
        isDeepStrictEqual(job, host.resolve()) &&
        isDeepStrictEqual(saved, read.inspect())
      );
    };
    if (!current()) return refused;
    const frame = framedFlow(flow, {
      title: 'Continue review',
      origin: 'chat',
      stepNames: ['Review'],
      progress: 'manual',
    });
    const guard = frame.begin();
    const stop = () => frame.cancel();
    const timer = setTimeout(stop, expires - start);
    timer.unref?.();
    signal.addEventListener('abort', stop, { once: true });
    try {
      if (!current()) return refused;
      const answer = await frame.at(0).chord({
        message: 'Start a new linked assignment?',
        details: [
          agent + ' · ' + destination,
          'First read committed · ' +
            formatUsdExact(priorCostMicrocents) +
            ' · ' +
            String(priorTokens) +
            ' tokens',
          'Only the remaining input will be sent. No prior report or tools.',
          'One call · up to ' +
            formatUsdExact(quotedMicrocents) +
            ' · ' +
            String(tokenBound) +
            ' tokens',
          'Task · ' + task,
        ],
        allow: 'start',
        deny: 'cancel',
        signal: guard,
        escape: 'cancel',
      });
      if (answer !== 'allow' || guard.aborted) return 'Continuation cancelled.';
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      await frame.end();
    }
    if (!current()) return refused;
    link.check();
    const owner = await host.allocate();
    allocated = owner;
    if (!current()) return refused;
    link.link(owner);
    // Durability is acknowledged before the first possible send. A crash
    // beyond this point is a consumed attempt, even if no receipt returns.
    if (!current()) return refused;
    started = true;
    await host.send(job, owner, deadline);
    return 'Linked assignment submitted. Check Activity and cost.';
  } catch {
    return started
      ? 'Linked assignment outcome unknown. Check Activity and cost before any new work.'
      : refused;
  } finally {
    if (allocated && !started) await host.abandon(allocated);
  }
}
