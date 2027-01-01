import { reviewInput, reviewPages } from '../render/tui/review-pages.js';
import { approvalDecision, inputDecision, rejectionDecision } from '../gate/decision.js';
import { budgetApprovalDecision, budgetPromptDetails, budgetPromptLabel } from '../gate/budget.js';
import type {
  NativeChordPort,
  NativePromptUi,
  NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { authorLine } from '../render/tui/run-card-model.js';
import type { CompositionInteraction } from '../run-core/composition-prompts.js';
import { treeGateScope } from '../run-core/composition-review.js';

/** The launch form still owns its open flow during review. A subsequent
 * question must wait for that form (or any other open flow) to retire. */
export function homeComposition(
  flow: NativePromptFlow & NativeChordPort,
  ui: NativePromptUi,
): CompositionInteraction {
  async function waitIdle(signal: AbortSignal) {
    while (ui.getSnapshot().active && !signal.aborted)
      await new Promise<void>((resolve) => {
        const changed = () => {
          if (ui.getSnapshot().active && !signal.aborted) return;
          unsubscribe();
          signal.removeEventListener('abort', changed);
          resolve();
        };
        const unsubscribe = ui.subscribe(changed);
        signal.addEventListener('abort', changed, { once: true });
        changed();
      });
  }
  return {
    async choose(choices, signal) {
      if (signal.aborted || !ui.getSnapshot().active) return;
      const stop = () => flow.cancel();
      signal.addEventListener('abort', stop, { once: true });
      try {
        const selected = await flow.select({
          message: 'Choose an unfinished tree or start a separate run',
          options: choices,
          initialValue: 'cancel',
        });
        return !signal.aborted && typeof selected === 'string' ? selected : undefined;
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
    async review(card, signal) {
      if (signal.aborted || !ui.getSnapshot().active) return false;
      const answer = await reviewPages(
        flow,
        {
          ...card,
          allow: card.action ?? 'Run once',
          deny: 'Cancel',
          signal,
        },
        () => flow.cancel(),
      );
      return !signal.aborted && answer === 'allow';
    },
    prompter: {
      async prompt(event, budget, signal) {
        if (!signal) return null;
        await waitIdle(signal);
        if (signal.aborted || ui.getSnapshot().active) return null;
        const scope = treeGateScope(event);
        const own = flow.begin();
        const stop = () => flow.cancel();
        signal.addEventListener('abort', stop, { once: true });
        try {
          const message = authorLine(event.message);
          const details = [
            ...scope,
            ...(budget ? [budgetPromptLabel(budget), ...budgetPromptDetails(budget)] : [message]),
            ...(event.expiresAt
              ? [
                  'Expires ' +
                    event.expiresAt +
                    ' · ' +
                    (event.timeoutAction === 'approve' ? 'automatic approval' : 'fail on timeout'),
                ]
              : []),
          ];
          if (event.gateType === 'input' && !budget) {
            const value = await reviewInput(flow, {
              details,
              signal,
              message: 'Enter a value for ' + authorLine(event.nodeId),
            });
            return own.aborted || signal.aborted || typeof value !== 'string'
              ? null
              : inputDecision(value);
          }
          const blocked = budget?.kind === 'reject_only';
          const decisionMessage = () => {
            if (blocked) return 'Reject this unpriced request?';
            if (budget) return 'Approve this dispatch for every listed budget?';
            return 'Approve this workflow step?';
          };
          const answer = await reviewPages(
            flow,
            {
              message: decisionMessage(),
              details,
              allow: blocked ? 'Reject' : 'Approve',
              deny: blocked ? 'Cancel run' : 'Reject',
              signal,
            },
            stop,
          );
          if (signal.aborted || own.aborted || typeof answer !== 'string') return null;
          if (blocked) return answer === 'allow' ? rejectionDecision() : null;
          if (answer !== 'allow') return rejectionDecision();
          return budget?.kind === 'amount'
            ? budgetApprovalDecision(budget.microcents)
            : approvalDecision();
        } finally {
          signal.removeEventListener('abort', stop);
          await flow.end();
        }
      },
    },
  };
}
