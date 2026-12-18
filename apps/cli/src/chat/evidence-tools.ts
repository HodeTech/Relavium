import { ToolDeniedByUserError, type ToolRegistry } from '@relavium/core';
import { DELEGABLE_READ_TOOLS, DelegationControlSchema } from '@relavium/shared';

import {
  withRelayCard,
  type DelegationDelegates,
  type QuestionOwner,
  type RelayCard,
} from '../delegation/port.js';
import { requiresRelayCard, RETURN_ALL_ANSWERS } from '../delegation/delivery-batch.js';
import { reviewsEvidence } from './chat-mode.js';
import type { LiveEvidence } from './live-evidence.js';

type Call = Parameters<ToolRegistry['dispatch']>[0];
type Answer = {
  readonly owner: QuestionOwner;
  readonly message: string;
  readonly card?: RelayCard;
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

  context(call: Call, ctx: Context, evidence: LiveEvidence): Context {
    // Preserve the registry's provider-executed and grant denials.
    if (
      !evidence.restricted() ||
      call.providerExecuted === true ||
      !ctx.grantedToolIds.has(call.name)
    )
      return ctx;
    if (this.#governed.has(call.name))
      return reviewsEvidence(ctx.approval?.confirm, evidence) ? ctx : refuse(call.name);

    if (local.has(call.name)) return ctx;
    const turn = ctx.askUserTurn;
    const ask = ctx.askUser;
    if (call.name === 'ask_user' && ask && turn) {
      return {
        ...ctx,
        askUser: async (request, signal) => {
          const owner = this.#delegation?.questionOwner?.(request, this.#sessionId);
          const answer = await ask(request, signal);
          if (answer.kind !== 'answered') return answer;
          if (!signal?.aborted && owner?.current()) {
            const answers = this.#answers.get(turn) ?? new Map<string, Answer>();
            const first = answer.answers[0];
            if (requiresRelayCard(request)) {
              // A model cannot describe one choice and thereby send several.
              // The complete, exact answer belongs to this owner and turn.
              const card = {
                owner: { ...owner, current: () => !signal?.aborted && owner.current() },
                answers: answer.answers.map(({ selected, other }) => ({
                  selected: [...selected],
                  ...(other === undefined ? {} : { other: other.trim() }),
                })),
              };
              answers.set(owner.id, { owner, message: RETURN_ALL_ANSWERS, card });
            } else {
              const message = first?.selected[0] ?? first?.other?.trim();
              if (message) answers.set(owner.id, { owner, message });
            }
            this.#answers.set(turn, answers);
          }
          // A card derived from a worker is never a source for Notes.
          return { ...answer, noteEvidenceIneligible: true };
        },
      };
    }
    if (call.name === 'delegation_control') {
      const parsed = DelegationControlSchema.safeParse(call.args);
      if (!parsed.success) return ctx; // existing validation failure
      const control = parsed.data;
      if (control.action === 'stop') return ctx;
      const answer = turn && this.#answers.get(turn)?.get(control.id);
      if (
        control.action === 'answer' &&
        answer &&
        control.questionRevision === answer.owner.revision &&
        control.message === answer.message &&
        answer.owner.current()
      )
        return answer.card ? withRelayCard(ctx, answer.card) : ctx;
    }
    return refuse(call.name);
  }
}
