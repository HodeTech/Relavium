import type {
  InstructionConsentDelegate,
  InstructionConsentRequest,
} from '../instructions/loader.js';
import type { PopupContext } from './popup-host.js';
import type { PopupSpec } from './popup-reducer.js';

export function confirmInstructionInPopup(
  parent: PopupContext,
  turnInFlight: () => boolean,
  specFor: (consent: InstructionConsentRequest) => PopupSpec | undefined,
): InstructionConsentDelegate {
  return (consent, signal) =>
    new Promise<'approve' | 'skip'>((resolve) => {
      const spec = specFor(consent);
      if (spec === undefined || signal.aborted) {
        resolve('skip');
        return;
      }
      let answer: 'approve' | 'skip' = 'skip';
      const child = parent.openChild(spec, {
        enter: (context) => {
          const step = context.stepIndex();
          if (step !== undefined) context.goToStep(step + 1);
        },
        chord: (context) => {
          if (!signal.aborted && !turnInFlight()) answer = 'approve';
          context.close();
        },
        chordDenied: (context) => context.close(),
        closed: () => {
          signal.removeEventListener('abort', close);
          resolve(answer);
        },
      });
      function close(): void {
        if (child.opened) child.context.close();
      }
      if (!child.opened) resolve('skip');
      else if (signal.aborted) close();
      else signal.addEventListener('abort', close, { once: true });
    });
}
