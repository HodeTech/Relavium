import { ReviewAdmissionError } from './review-error.js';
import type { LlmRequest } from '@relavium/llm';
import type { AbortSignalLike, ReasoningEffort } from '@relavium/shared';
import { captureAgentTurnOutcome, type AgentTurnParams } from './agent-turn.js';
import { authoredSystemPrompt } from './authored-system-prompt.js';
import { HostWorkRegistry } from './host-work-registry.js';
import { LedgerDurabilityError } from './money-durability.js';

export interface RootComparisonCheck {
  readonly user: string;
  readonly model: string;
  readonly maxOutputTokens: number;
  readonly reasoningEffort?: ReasoningEffort;
  readonly signal: AbortSignalLike;
  readonly reservation: object;
  readonly ceiling: number;
  readonly inputBound: number;
  readonly current: () => boolean;
  /** A spending hold fences the next dispatch without revoking a sent packet. */
  readonly canSpend?: () => boolean;
  readonly pressure: () => void;
  /** Hold only unsent work. The reviewed use and deadline stay fixed. */
  readonly dispatchHold?: () => Promise<void> | undefined;
}
export type RootComparisonResult =
  | { readonly kind: 'refused' }
  | { readonly kind: 'unconfirmed'; readonly cost?: number }
  | { readonly kind: 'used'; readonly cost: number; readonly reply?: string };

export function comparisonInstruction() {
  return authoredSystemPrompt({ kind: 'engine', prompt: 'comparison' });
}

/** This predicate is evaluated against the resolved request, including
 * native dispatch after asynchronous preparation. No prefix matching. */
export function exactRootInput(check: RootComparisonCheck, request: LlmRequest) {
  const [message] = request.messages;
  const part = message?.content[0];
  return (
    request.system === comparisonInstruction() &&
    request.model === check.model &&
    request.messages.length === 1 &&
    message?.role === 'user' &&
    message.content.length === 1 &&
    part?.type === 'text' &&
    part.text === check.user &&
    Object.keys(message).every((key) => key === 'role' || key === 'content') &&
    Object.keys(part).every((key) => key === 'type' || key === 'text') &&
    request.maxTokens === check.maxOutputTokens &&
    request.reasoningEffort === check.reasoningEffort &&
    request.exactOneShot === true &&
    !request.signal?.aborted &&
    request.tools === undefined &&
    request.toolChoice === undefined &&
    request.temperature === undefined &&
    request.stopSequences === undefined &&
    request.outputModalities === undefined &&
    request.responseFormat === undefined &&
    request.cache === undefined &&
    request.providerOptions === undefined
  );
}

/** ADR-0287. The independent grant covers this complete packet once.
 * Retain only this operation's effects, including a late usage write. */
export async function executeRootCheck(
  sessionId: string,
  provider: string,
  check: RootComparisonCheck,
  params: AgentTurnParams,
  flush: (() => Promise<void>) | undefined,
): Promise<RootComparisonResult> {
  const allowed = () => check.current() && check.canSpend?.() !== false;
  const { money, preEgress, retainWork } = params;
  if (
    !money?.beginUsageInvocation ||
    !money.usageDisposition ||
    !money.claimUsage ||
    !preEgress ||
    !Number.isSafeInteger(check.ceiling) ||
    check.ceiling <= 0 ||
    !Number.isSafeInteger(check.inputBound) ||
    check.inputBound <= 0 ||
    !allowed()
  )
    return { kind: 'refused' };
  const pending = new HostWorkRegistry(sessionId);
  let released = false;
  let notInvoked = false;
  const disposition = money.usageDisposition.bind(money);
  let requested = false,
    paid = false,
    handed = 0,
    confirmed = false;
  let cost: number | undefined;
  let failed: LedgerDurabilityError | undefined;
  const observe = async <T>(run: () => Promise<T>) => {
    try {
      return await run();
    } catch (error) {
      failed ??= new LedgerDurabilityError(error);
      throw failed;
    }
  };
  const matches = (request: LlmRequest, destination: string) =>
    destination === provider && exactRootInput(check, request);
  const begin = money.beginUsageInvocation.bind(money);
  const outcome = await captureAgentTurnOutcome({
    ...params,
    retainWork: <T>(factory: () => Promise<T>) =>
      pending.invoke(() => (retainWork ? retainWork(factory) : factory())),
    money: {
      ...money,
      beginUsageInvocation: (draft) => observe(() => begin(draft)),
      claimUsage: money.claimUsage.bind(money),
      usageDisposition(draft) {
        disposition(draft);
        notInvoked = draft.disposition.kind === 'not_invoked';
      },
      record(draft) {
        money.record(draft);
        if (
          !draft.invocation ||
          !draft.priced ||
          cost !== undefined ||
          draft.model !== check.model ||
          !Number.isSafeInteger(draft.costMicrocents) ||
          draft.costMicrocents < 0
        )
          cost = -1;
        else cost = draft.costMicrocents;
      },
      accountingFailure(error) {
        failed ??= new LedgerDurabilityError(error);
        money.accountingFailure?.(error);
      },
      join: () => observe(() => money.join()),
    },
    reviewedInput: {
      dispatchHold: check.dispatchHold,
      allows: (request, destination) => handed === 0 && matches(request, destination) && allowed(),
      invoked: (request, destination) => {
        handed++;
        confirmed = handed === 1 && paid && matches(request, destination);
      },
    },
    onTurnFailure: (event) => {
      if (
        event.kind === 'provider' &&
        ['rate_limit', 'overloaded', 'unknown', 'unresolved'].includes(event.reason)
      )
        check.pressure();
      return params.onTurnFailure?.(event);
    },
    preEgress: async (info) => {
      if (
        requested ||
        !allowed() ||
        info.route !== 'text' ||
        info.inputTokensEstimate > check.inputBound ||
        info.provider !== provider ||
        info.model !== check.model ||
        info.endpoint !== 'official'
      )
        throw new ReviewAdmissionError(
          'review_authority',
          'The root comparison no longer matches its approval.',
        );
      requested = true;
      const admission = await preEgress({ ...info, reviewReservation: check.reservation });
      if (!admission || admission.reservedMicrocents !== check.ceiling || !allowed()) {
        admission?.release();
        throw new ReviewAdmissionError(
          'review_capacity',
          'The comparison reservation is unavailable.',
        );
      }
      paid = true;
      return {
        ...admission,
        release: () => {
          admission.release();
          released = true;
        },
      };
    },
  }).finally(() => pending.join());
  await observe(() => money.join());
  await flush?.();
  if (failed) throw failed;
  if (outcome.kind !== 'succeeded' && outcome.failureOrigin === 'observer') throw outcome.error;
  if (!handed && (!paid || (notInvoked && released && cost === undefined)))
    return { kind: 'refused' };
  if (
    !confirmed ||
    handed !== 1 ||
    cost === undefined ||
    cost < 0 ||
    cost > check.ceiling ||
    !check.current()
  )
    return { kind: 'unconfirmed', ...(cost !== undefined && cost >= 0 ? { cost } : {}) };
  if (outcome.kind === 'succeeded') {
    const { result } = outcome;
    const [part] = result.content;
    if (result.stopReason === 'stop' && result.content.length === 1 && part?.type === 'text')
      return { kind: 'used', cost, reply: part.text };
  }
  return { kind: 'used', cost };
}
