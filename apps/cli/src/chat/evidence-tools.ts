import { ToolDeniedByUserError, type ToolRegistry } from '@relavium/core';
import {
  DELEGABLE_READ_TOOLS,
  DelegationControlSchema,
  EphemeralAgentSpecSchema,
} from '@relavium/shared';

import { withRelayCard, type DelegationDelegates, type RelayCard } from '../delegation/port.js';
import { relayMessage } from '../delegation/delivery-batch.js';
import { reviewsEvidence } from './chat-mode.js';
import type { LiveEvidence } from './live-evidence.js';

type Call = Parameters<ToolRegistry['dispatch']>[0];
type Answer = {
  readonly message: string;
  readonly card: RelayCard;
};
type Context = Parameters<ToolRegistry['dispatch']>[1];

const local = new Set<string>([
  ...DELEGABLE_READ_TOOLS,
  'read_media',
  'recall_note',
  'use_skill',
  'read_skill_file',
  'list_agents',
  'list_workflows',
  'delegation_status',
]);

function refuse(tool: string): never {
  throw new ToolDeniedByUserError(
    tool,
    'user_rejected',
    'Worker evidence cannot be shared by this action.',
    { denialClass: 'mode' },
  );
}

/**
 * Only the active parent owns the projection. Recheck each dispatch, even
 * when a status result appeared after the tool list and policy were built.
 * A tool without a disclosure review cannot start another model, queue a
 * workflow, save Notes or send a follow-up. A worker's own question may
 * receive its exact live answer. Its revision and the turn both expire.
 */
export class EvidenceTools {
  readonly #answers = new WeakMap<object, Map<string, Answer>>();
  readonly #governed: ReadonlySet<string>;
  readonly #delegation: DelegationDelegates | undefined;
  readonly #sessionId: string;
  constructor(
    governed: ReadonlySet<string>,
    delegation: DelegationDelegates | undefined,
    sessionId: string,
  ) {
    this.#governed = governed;
    this.#delegation = delegation;
    this.#sessionId = sessionId;
  }

  #control(call: Call, ctx: Context, evidence: LiveEvidence, restricted: boolean | undefined) {
    const turn = ctx.askUserTurn;
    const parsed = DelegationControlSchema.safeParse(call.args);
    if (!parsed.success) return ctx; // existing validation failure
    const control = parsed.data;
    if (
      control.action === 'report' ||
      control.action === 'stop' ||
      (control.action === 'send' && (!restricted || evidence.canContinue(control.id)))
    )
      return ctx;
    const answer = turn && this.#answers.get(turn)?.get(control.id);
    if (
      control.action === 'answer' &&
      answer &&
      control.questionRevision === answer.card.owner.revision &&
      control.message === answer.message &&
      answer.card.owner.current()
    )
      return withRelayCard(ctx, answer.card);
    return refuse(call.name);
  }
  #restricted(
    call: Call,
    ctx: Context,
    evidence: LiveEvidence,
    restricted: boolean | undefined,
  ): Context {
    if (call.name === 'delegate_task') {
      const parsed = EphemeralAgentSpecSchema.safeParse(call.args);
      if (parsed.success && evidence.mayDelegate(parsed.data.choice?.key ?? 'inherit')) return ctx;
    }
    if (this.#governed.has(call.name))
      return reviewsEvidence(ctx.approval?.confirm, evidence) ? ctx : refuse(call.name);

    if (local.has(call.name)) return ctx;
    const turn = ctx.askUserTurn;
    const ask = ctx.askUser;
    if (call.name === 'ask_user' && ask && turn) {
      return {
        ...ctx,
        askUser: async (request, signal) => {
          const matches: AbortSignal[] = [];
          const owner = this.#delegation?.questionOwner?.(request, this.#sessionId, (retired) =>
            matches.push(retired),
          );
          // A worker changing while its question is open cancels this
          // card. Never record the person's input as an answer or skip.
          const controller = new AbortController();
          const cancel = () => controller.abort();
          const lifetime = matches.length
            ? AbortSignal.any([controller.signal, ...matches])
            : signal;
          if (matches.length) {
            signal?.addEventListener('abort', cancel);
            if (signal?.aborted) cancel();
          }
          let answer;
          try {
            answer = await ask(request, lifetime);
          } finally {
            if (matches.length) signal?.removeEventListener('abort', cancel);
          }
          if (matches.length && (lifetime?.aborted || signal?.aborted || !owner?.current()))
            throw new DOMException(
              'Worker question changed. Check /activity and ask again.',
              'AbortError',
            );
          if (answer.kind === 'skipped') {
            if (!signal?.aborted && owner?.current()) owner.skip?.();
            return answer;
          }
          if (!signal?.aborted && owner?.current()) {
            const answers = this.#answers.get(turn) ?? new Map<string, Answer>();
            const card = {
              owner: { ...owner, current: () => !signal?.aborted && owner.current() },
              answers: answer.answers.map(({ selected, other }) => ({
                selected: [...selected],
                ...(other === undefined ? {} : { other: other.trim() }),
              })),
            };
            const message = relayMessage(request, card.answers);
            if (message) answers.set(owner.id, { message, card });
            this.#answers.set(turn, answers);
          }
          // A card derived from a worker is never a source for Notes.
          return { ...answer, noteEvidenceIneligible: true };
        },
      };
    }
    if (call.name === 'delegation_control') return this.#control(call, ctx, evidence, restricted);
    return refuse(call.name);
  }
  context(call: Call, ctx: Context, evidence: LiveEvidence): Context {
    // Preserve the registry's provider-executed and grant denials.
    // A child can already be waiting while its parent still has only the
    // launch receipt. Answer checks do not depend on receiving its report.
    const guidance = evidence.work.check([call]);
    if (guidance !== undefined)
      throw new ToolDeniedByUserError(
        call.name,
        'user_rejected',
        'Tool batch refused before dispatch.',
        {
          denialClass: 'mode',
          explanation: guidance,
        },
      );
    // The port replaces model wording with the host-owned, reviewed input.
    if (
      evidence.work.targeted &&
      this.#delegation &&
      ((call.name === 'delegation_control' &&
        ctx.delegationControl === this.#delegation.delegationControl) ||
        (call.name === 'delegate_task' && ctx.delegateTask === this.#delegation.delegateTask))
    )
      return ctx;
    // A successful Web result binds any derivative sent to another
    // recipient. The original Web grant continues to govern Web actions.
    const network = evidence.networkResult();
    if (
      network &&
      ['delegate_task', 'invoke_agent', 'run_workflow', 'author_workflow'].includes(call.name)
    )
      return refuse(call.name);
    if (evidence.work.adaptive && call.name === 'run_workflow') {
      return ctx.adaptive === evidence.work.adaptive ? ctx : refuse(call.name);
    }
    const restricted = evidence.restricted() || (network && call.name === 'delegation_control');
    if (
      (!restricted && call.name !== 'delegation_control') ||
      call.providerExecuted === true ||
      !ctx.grantedToolIds.has(call.name)
    )
      return ctx;
    return this.#restricted(call, ctx, evidence, restricted);
  }
}
