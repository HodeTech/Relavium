import type { NativeChordPort, NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { reviewPages } from '../render/tui/review-pages.js';
import { framedFlow } from '../home/framed-flow.js';
import { sanitizeInline } from '../render/sanitize.js';
import type { DelegationHost } from './host.js';
import { workerRequest, changedReview, reviewLifetime } from './operator-request.js';
import type { WorkerCommand } from '../commands/slash-line.js';

interface OperatorAction {
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly host: Pick<DelegationHost, 'reviewOperator'>;
  readonly command: WorkerCommand;
  readonly current: () => boolean;
  readonly idle: () => boolean;
  readonly stop: AbortSignal;
}

/** Opens on literal operator input only. Never accept a text answer or reuse a stale review. */
export async function runWorkerCommand(action: OperatorAction): Promise<string> {
  const { flow, host, command, stop } = action;
  const { kind } = command;
  const launch = kind === 'spawn';
  const hint = launch ? 'Use /spawn <agent> <task>.' : 'Use /tell <worker ID> <message>.';
  const frame = framedFlow(flow, {
    title: launch ? '/spawn' : '/tell',
    origin: 'chat',
    stepNames: command.raw ? ['Review'] : ['Request', 'Review'],
    progress: 'manual',
  });
  const signal = frame.begin();
  const close = () => frame.cancel();
  const active = () => !signal.aborted && !stop.aborted && action.idle() && action.current();
  stop.addEventListener('abort', close, { once: true });
  try {
    if (!active()) return changedReview;
    const line =
      command.raw ||
      (await frame.at(0).text({
        message: launch ? 'Catalog agent ID and task' : 'Worker ID and follow-up',
        validate: (value) => (workerRequest(kind, value) ? undefined : hint),
        escape: 'cancel',
      }));
    if (typeof line !== 'string') return 'Worker request cancelled.';
    const request = workerRequest(kind, line);
    if (!request) return hint + ' Enter one line without sensitive text.';
    if (!active()) return changedReview;
    const review = host.reviewOperator(request, action.current);
    if (typeof review === 'string') return review;
    if (review.details.some((item) => sanitizeInline(item) !== item))
      return 'Cannot display the full worker request. Nothing sent.';
    const timer = setTimeout(close, reviewLifetime);
    timer.unref?.();
    try {
      const answer = await reviewPages(
        frame.at(command.raw ? 0 : 1),
        {
          message: launch ? 'Start this catalog worker?' : 'Send this follow-up?',
          details: review.details,
          allow: launch ? 'start' : 'send',
          deny: 'cancel',
          signal,
          escape: 'cancel',
        },
        close,
      );
      if (answer !== 'allow') return 'Worker request cancelled.';
      if (!active()) return changedReview;
      return await review.confirm();
    } finally {
      clearTimeout(timer);
    }
  } finally {
    stop.removeEventListener('abort', close);
    await frame.end();
  }
}
