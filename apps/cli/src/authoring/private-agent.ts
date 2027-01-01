import { assertPrivateEffort } from '../authoring/private-effort.js';
import { isDeepStrictEqual } from 'node:util';
import { detectAndParse } from '@relavium/authoring';
import { admitInvocationInputs } from '@relavium/core';
import { priceModel } from '@relavium/llm';
import { admitSessionData } from '@relavium/shared';
import type { DelegationSessionFactoryOptions } from '../delegation/session.js';
import {
  runReviewedTextSession,
  type ReviewedTextResult as PrivateAgentResult,
} from '../delegation/reviewed-text-session.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { CliError } from '../process/errors.js';
import { namesCredential } from '../render/output-masking.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import {
  observePathIdentity,
  samePathIdentity,
  type PathIdentity,
} from '../run-core/artifact-identity.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { preparePrivateDraft, type PrivateDraftReceipt } from './private-drafts.js';

type Route = NonNullable<ReturnType<typeof verifiedOfficialTextRoute>>;
export interface PrivateAgentContext {
  readonly host: DelegationSessionFactoryOptions;
  readonly currentDraft: () => PrivateDraftReceipt | undefined;
  readonly route: () => { readonly provider: string; readonly model: string } | undefined;
  readonly assertAdmitting: () => void;
  readonly canRun: () => boolean;
  readonly canDispatch?: () => boolean;
}

export interface PrivateAgentReview {
  readonly ownerSessionId: string;
  readonly operationId: string;
  readonly draftId: string;
  readonly digest: string;
  readonly content: string;
  readonly task: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly ceilingMicrocents: number;
  readonly outputTokens: number;
  readonly inputPerMtokMicrocents: number;
  readonly outputPerMtokMicrocents: number;
  readonly workspace: PathIdentity;
  readonly recipient: Route;
  readonly effort: string;
}

export type { ReviewedTextResult as PrivateAgentResult } from '../delegation/reviewed-text-session.js';

function refuse(reason: string): never {
  throw new CliError('invalid_invocation', reason);
}

const fields = new Set([
  'id',
  'name',
  'description',
  'provider',
  'model',
  'system_prompt',
  'tools',
  'max_tokens',
  'temperature',
  'reasoning_effort',
  'input_schema',
  'output_schema',
]);

function qualify(ctx: PrivateAgentContext) {
  const { host, assertAdmitting } = ctx;
  assertAdmitting();
  const receipt = ctx.currentDraft();
  const route = ctx.route();
  if (
    !ctx.canRun() ||
    ctx.canDispatch?.() === false ||
    !receipt ||
    !route ||
    !host.parentUsage?.bindChild ||
    !receipt.draft.generated ||
    (receipt.draft.privateOrigin !== 'pasted' && receipt.draft.privateOrigin !== 'generated') ||
    !receipt.draft.reviewOnly ||
    receipt.draft.kind !== 'agent' ||
    receipt.digest !== workflowSourceDigest(receipt.draft.content)
  )
    return refuse('Review the current private agent in an active chat.');
  const { content } = receipt.draft;
  const checked = preparePrivateDraft(
    'agent',
    content,
    {
      home: host.homeDir,
      providers: host.providers,
      assertAdmitting,
      parentGrants: () => new Set<string>(),
    },
    route,
  );
  const parsed = detectAndParse(checked.draft.content, 'reviewed agent', '.agent.yaml');
  if (parsed.kind !== 'agent' || checked.draft.content !== content)
    return refuse('Review the current canonical definition.');
  const agent = parsed.definition;
  if (
    Object.keys(agent).some((field) => !fields.has(field)) ||
    agent.tools?.length !== 0 ||
    agent.model !== route.model ||
    agent.provider !== route.provider
  )
    return refuse(
      'Choose a tool-free text agent on the selected model without additional effects.',
    );
  const recipient = verifiedOfficialTextRoute(host.providers, agent.provider, agent.model);
  if (!recipient) return refuse('Choose a verified official text connection.');
  const price = priceModel(agent.model, host.parentUsage.resolvePrice);
  const outputTokens = Math.min(agent.max_tokens ?? 4096, price.maxOutputTokens);
  assertPrivateEffort(agent.provider, agent.model, agent.reasoning_effort, outputTokens);
  if (
    price.provider !== agent.provider ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 1 ||
    (agent.max_tokens !== undefined && agent.max_tokens !== outputTokens) ||
    [
      price.inputPerMtokMicrocents,
      price.outputPerMtokMicrocents,
      price.cachedInputPerMtokMicrocents,
    ].some((rate) => !Number.isSafeInteger(rate) || rate < 0)
  )
    return refuse('The model needs current text rates and a bounded output.');
  return {
    agent,
    receipt,
    recipient,
    price: structuredClone(price),
    outputTokens,
    owner: host.parentUsage,
  };
}

/** Only this live instance can redeem its frozen review. Keep the definition
 * in memory through settlement, independent of the parent transcript. */
export class PrivateAgentHost {
  readonly #ctx: PrivateAgentContext;
  #selection: { review: PrivateAgentReview; price: ReturnType<typeof priceModel> } | undefined;
  #running = false;

  constructor(context: PrivateAgentContext) {
    this.#ctx = context;
  }

  clearReview(): void {
    this.#selection = undefined;
  }

  review(
    task: string,
    entries: readonly (readonly [string, string])[],
    ceilingMicrocents: number,
  ): PrivateAgentReview {
    this.#selection = undefined;
    if (this.#running) return refuse('Finish the current private operation first.');
    const { agent, receipt, price, recipient, outputTokens, owner } = qualify(this.#ctx);
    const data = admitSessionData(entries);
    if (
      !data.ok ||
      !task.trim() ||
      task.length > 48000 ||
      Buffer.byteLength(task) > 192000 ||
      redactSourceExcerpt(task) !== task ||
      entries.some(
        ([key, value]) =>
          namesCredential(key) ||
          redactSourceExcerpt(key) !== key ||
          redactSourceExcerpt(value) !== value,
      )
    )
      return refuse(
        'Use a bounded task and distinct plaintext inputs without recognized credentials.',
      );
    if (
      !Number.isSafeInteger(ceilingMicrocents) ||
      ceilingMicrocents <= 0 ||
      (owner.usdMaximum !== undefined && ceilingMicrocents > owner.usdMaximum)
    )
      return refuse('Choose a positive amount within the current chat limit.');
    const review = Object.freeze({
      ownerSessionId: owner.sessionId,
      operationId: this.#ctx.host.uuid(),
      draftId: receipt.id,
      digest: receipt.digest,
      content: receipt.draft.content,
      task,
      inputs: Object.freeze(admitInvocationInputs(agent, data.data)),
      ceilingMicrocents,
      outputTokens,
      inputPerMtokMicrocents: price.inputPerMtokMicrocents,
      outputPerMtokMicrocents: price.outputPerMtokMicrocents,
      workspace: Object.freeze(observePathIdentity(this.#ctx.host.cwd, 'directory')),
      recipient: Object.freeze(recipient),
      effort: agent.reasoning_effort ?? 'default',
    });
    this.#selection = { review, price };
    return review;
  }

  async run(review: PrivateAgentReview, signal: AbortSignal): Promise<PrivateAgentResult> {
    const selected = this.#selection;
    this.#selection = undefined;
    if (!selected || selected.review !== review || this.#running)
      return refuse('Review this private invocation again.');
    signal.throwIfAborted();
    const ctx = this.#ctx;
    const { host } = ctx;
    const { agent, receipt, price, owner, recipient } = qualify(ctx);
    if (
      receipt.id !== review.draftId ||
      receipt.digest !== review.digest ||
      owner.sessionId !== review.ownerSessionId ||
      !isDeepStrictEqual(selected.price, price) ||
      !isDeepStrictEqual(recipient, review.recipient)
    )
      return refuse('The private operation changed. Review it again.');
    const current = () => {
      try {
        ctx.assertAdmitting();
        const route = ctx.route();
        assertPrivateEffort(
          agent.provider,
          agent.model,
          agent.reasoning_effort,
          review.outputTokens,
        );
        return (
          !signal.aborted &&
          ctx.canRun() &&
          ctx.canDispatch?.() !== false &&
          host.parentUsage === owner &&
          route?.provider === agent.provider &&
          route.model === agent.model &&
          samePathIdentity(observePathIdentity(host.cwd, 'directory'), review.workspace) &&
          isDeepStrictEqual(
            verifiedOfficialTextRoute(host.providers, agent.provider, agent.model),
            recipient,
          ) &&
          isDeepStrictEqual(priceModel(agent.model, owner.resolvePrice), price)
        );
      } catch {
        return false;
      }
    };
    if (!current()) return refuse('Restore the reviewed workspace, price and route.');
    this.#running = true;
    try {
      return await runReviewedTextSession(
        host,
        agent,
        { ...review, workerId: 'private-agent-' + review.operationId },
        price,
        current,
        signal,
      );
    } finally {
      this.#running = false;
    }
  }
}
