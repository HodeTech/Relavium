/** ADR-0289. A controlled one-hop handoff on a previously reviewed and
 * funded, empty-tool assignment. Never join it to an interactive turn or
 * the independent release reader. The host owns the original and price. */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ReviewExchange } from '@relavium/core';
import type { priceModel } from '@relavium/llm';
import type { DelegationSessionFactoryOptions } from '../delegation/session.js';
import { runReviewedTextSession } from '../delegation/reviewed-text-session.js';
import {
  comparisonProcedure,
  comparisonInput,
  readComparison,
  type ComparisonRow,
} from './comparison.js';
import type { GovernorWiring } from './session-host.js';
import { reviewGrant } from './review-grant.js';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';

type Ticket = NonNullable<
  ReturnType<NonNullable<GovernorWiring['reserveReview']>>
>['starts'][number];
type Notice = ReturnType<ReviewExchange['pending']>[number];
interface PeerTrial {
  readonly exchange: ReviewExchange;
  readonly actor: object;
  readonly project: string;
  readonly host: DelegationSessionFactoryOptions;
  readonly model: string;
  readonly price: ReturnType<typeof priceModel>;
  readonly current: () => boolean;
  readonly ticket: Ticket;
  readonly perAttempt: number;
  readonly signal: AbortSignal;
  readonly uncertain: () => void;
  readonly row: ComparisonRow;
  readonly role:
    | { readonly kind: 'addressed'; readonly notice: Notice }
    | { readonly kind: 'blind' | 'targeted' };
  readonly check: string;
}
export async function runReviewPeer(trial: PeerTrial) {
  const { exchange, actor, project, host, price, role, signal, ticket, check, perAttempt } = trial;
  const row = Object.freeze({ ...trial.row });
  const { provider } = price;
  const { model } = trial;
  const parent = host.parentUsage;
  const budget = parent?.governor;
  const notice = role.kind === 'addressed' ? role.notice : undefined;
  if (!budget || !parent?.bindChild) return;
  const authorized = reviewGrant();
  const bound = () =>
    authorized(
      () =>
        !signal.aborted &&
        trial.current() &&
        parent === host.parentUsage &&
        budget === parent.governor &&
        exchange.connected(actor, project, parent.sessionId, model, role.kind === 'blind'),
    );
  if (!bound()) return;
  const fact = notice ? exchange.preview(actor, notice) : undefined;
  if (
    notice &&
    (!fact ||
      !('value' in fact) ||
      fact.member !== row.member ||
      fact.version !== row.version ||
      fact.unit !== row.unit ||
      fact.value !== row.value)
  )
    return;
  // The two briefs use the same original format. Never include
  // provenance labels, routing reasons or the previous reader's verdict.
  const task = comparisonInput(row);
  if (untrustedSecretMaskRanges(task).length) return;
  let reserved = false;
  let sent = false;
  let delivered = false;
  const current = () =>
    bound() &&
    (!notice ||
      (sent
        ? delivered && exchange.retained(actor, notice)
        : isDeepStrictEqual(exchange.preview(actor, notice), fact)));
  const operationId = randomUUID();
  const result = await runReviewedTextSession(
    {
      ...host,
      parentUsage: {
        ...parent,
        governor: {
          ...budget,
          get realizedCostMicrocents() {
            return budget.realizedCostMicrocents;
          },
          preEgress: async (info) => {
            if (
              reserved ||
              !current() ||
              info.route !== 'text' ||
              info.inputTokensEstimate > 4096 ||
              info.provider !== provider ||
              info.model !== model
            )
              throw new Error('Unreviewed observation.');
            const permit = await ticket.preEgress(info);
            try {
              if (!permit || !current()) throw new Error('Observation withdrawn.');
            } catch (error) {
              permit?.release();
              throw error;
            }
            reserved = true;
            return permit;
          },
        },
      },
    },
    { id: 'comparison-reader', provider, model, tools: [], system_prompt: comparisonProcedure },
    {
      operationId,
      workerId: 'peer-' + operationId,
      inputs: {},
      task,
      ceilingMicrocents: perAttempt,
      outputTokens: 512,
      onUncertain: trial.uncertain,
      onInvoked: () => {
        sent = true;
        delivered = !notice || isDeepStrictEqual(exchange.send(actor, notice), fact);
      },
    },
    price,
    current,
    signal,
  );
  const answer =
    sent && current() && result.status === 'completed' && !result.clipped && result.usageComplete
      ? readComparison(row, result.text)
      : undefined;
  const verified =
    !!answer &&
    answer.observations[0]?.value === row.value &&
    answer.verdict === (row.value === row.baseline ? 'equal' : 'different') &&
    (!notice || exchange.use(actor, notice, [check]));
  return {
    sent,
    verified,
    cost: result.costMicrocents,
    usageComplete: result.usageComplete,
    current: () => verified && bound() && (!notice || exchange.retained(actor, notice, check)),
  };
}
