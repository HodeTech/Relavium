import { toUSVString } from 'node:util';
import type { AgentDefinition } from '@relavium/core';
import type { priceModel } from '@relavium/llm';
import { isUsageCoverageComplete } from '@relavium/shared';
import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { createDelegationSessionFactory, type DelegationSessionFactoryOptions } from './session.js';

interface ReviewedTextCall {
  readonly onInvoked?: () => void;
  readonly onUncertain?: () => void;
  readonly dispatchHold?: () => Promise<void> | undefined;
  readonly operationId: string;
  readonly workerId: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly task: string;
  readonly outputTokens: number;
  readonly ceilingMicrocents: number;
}

export interface ReviewedTextResult {
  readonly operationId: string;
  readonly notSent: boolean;
  readonly status: 'completed' | 'cancelled' | 'failed';
  readonly text: string;
  readonly clipped: boolean;
  readonly costMicrocents: number;
  readonly usageComplete: boolean;
}

// A single reviewed tool-free child on the original root ledger.
// The caller owns the operation, source and display restrictions.
export async function runReviewedTextSession(
  host: DelegationSessionFactoryOptions,
  agent: AgentDefinition,
  review: ReviewedTextCall,
  price: ReturnType<typeof priceModel>,
  current: () => boolean,
  signal: AbortSignal,
): Promise<ReviewedTextResult> {
  let failed = false;
  let completed = false;
  let uncertain = false;
  let usageComplete = false;
  let costMicrocents = 0;
  let clipped = false;
  let bytes = 0;
  let body = '';
  const build = createDelegationSessionFactory({
    ...host,
    reviewedPricing: new Map([[agent.model, price]]),
    invocationInputs: review.inputs,
    projectConfigDir: undefined,
    chat: { ...host.chat, extraRoots: [], fsScope: 'sandboxed', autoCompact: false },
  });
  const child = await build(
    { ...agent, max_tokens: review.outputTokens },
    {
      maxCostMicrocents: review.ceilingMicrocents,
      onListenerError: () => {
        failed = true;
      },
    },
  );
  const stop = () => child.session.cancel();
  const off = child.handle.subscribe((event) => {
    if (event.type === 'agent:token' && !clipped) {
      // A partial credential can cross a chunk or display boundary.
      // Inspect the entire source or withhold it when it cannot fit.
      bytes += Buffer.byteLength(event.token);
      clipped = bytes > 192000;
      body = clipped ? '' : body + event.token;
    }
    if (event.type === 'agent:tool_call') failed = true;
    if (event.type === 'session:turn_completed') {
      completed = event.stopReason === 'stop' && !event.error;
      uncertain ||= event.deliveryUncertain === true;
      if (uncertain) review.onUncertain?.();
    }
    if (
      event.type === 'cost:updated' ||
      event.type === 'cost:usage_disposition' ||
      event.type === 'cost:usage_pending'
    ) {
      usageComplete = !!event.usageCoverage && isUsageCoverageComplete(event.usageCoverage);
      if (event.type === 'cost:updated') {
        costMicrocents = event.cumulativeCostMicrocents;
        uncertain ||= event.priced === false;
      }
      if (uncertain || (event.type === 'cost:usage_disposition' && !usageComplete))
        review.onUncertain?.();
    }
  });
  try {
    if (
      !current() ||
      !child.liveEvidence ||
      child.wiredTools.length ||
      !child.governor ||
      !child.bindWorkerUsage(review.workerId, () => 1)
    )
      throw new CliError(
        'invalid_invocation',
        'The private agent could not establish its original allowance and empty grant.',
      );
    child.liveEvidence.bindPrivateAgent(
      current,
      agent.reasoning_effort,
      review.dispatchHold,
      review.onInvoked,
    );
    signal.addEventListener('abort', stop, { once: true });
    signal.throwIfAborted();
    child.session.start();
    child.session.setTurnPolicy({
      hostLabel: 'private agent',
      canAnswer: false,
      advertise: () => false,
    });
    try {
      await child.session.sendMessage(review.task);
    } catch {
      failed = true;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    try {
      await child.whenHostSafeToClose();
    } finally {
      off();
      try {
        await child.closeMcp?.();
      } finally {
        await child.closeOutputStore?.();
      }
    }
  }
  const notSent =
    !child.liveEvidence?.privateReserved &&
    !completed &&
    !uncertain &&
    !body &&
    costMicrocents === 0 &&
    child.liveEvidence?.attempts.length === 0;
  const safe = redactSourceExcerpt(body, 48000);
  const text = toUSVString(safe.slice(0, 48000));
  return {
    operationId: review.operationId,
    notSent,
    status: signal.aborted
      ? 'cancelled'
      : completed && !failed && text.trim()
        ? 'completed'
        : 'failed',
    text,
    clipped: clipped || safe !== body || text !== safe,
    costMicrocents,
    usageComplete: notSent || (usageComplete && !uncertain),
  };
}
