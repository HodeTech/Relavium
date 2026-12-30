import { confirm, isCancel, log, select } from '@clack/prompts';
import type { CliIo } from '../process/io.js';
import { nativePromptIo } from '../process/native-prompt-io.js';
import type { GatePrompter } from '../gate/prompter.js';
import type { CompositionInteraction } from '../run-core/composition-prompts.js';
import { treeGateScope } from '../run-core/composition-review.js';

export function shellComposition(io: CliIo, prompter: GatePrompter): CompositionInteraction {
  return {
    async choose(choices, signal) {
      if (signal.aborted) return;
      const selected = await select({
        message: 'Choose an unfinished tree or start a separate run',
        options: [...choices],
        initialValue: 'cancel',
        signal,
        ...nativePromptIo(io),
      });
      return !signal.aborted && typeof selected === 'string' ? selected : undefined;
    },
    async review({ message, details, action }, signal) {
      if (signal.aborted) return false;
      const streams = nativePromptIo(io);
      log.message(details.join('\n'), { output: streams.output });
      const answer = await confirm({
        message,
        active: action ?? 'Run once',
        inactive: 'Cancel',
        initialValue: false,
        signal,
        ...streams,
      });
      return !signal.aborted && !isCancel(answer) && answer === true;
    },
    prompter: {
      async prompt(event, budget, signal) {
        if (signal?.aborted) return null;
        log.message(treeGateScope(event).join('\n'), { output: nativePromptIo(io).output });
        return prompter.prompt(event, budget, signal);
      },
    },
  };
}
