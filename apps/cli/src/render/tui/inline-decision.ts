import { useStdout } from 'ink';
import { useEffect } from 'react';

import { chatGrid } from './chat-grid.js';
import type { WaitClockForm } from './wait-clock.js';

type Announcement =
  | 'Approval needed'
  | 'Question from the agent'
  | 'Review answers'
  | 'Continue this turn?'
  | 'Review project work'
  | 'Review models'
  | 'Review instructions'
  | 'Workflow decision needed'
  | 'Budget decision needed';

// A dock may unmount while inspecting details. Keep evidence per output and
// request, including revisited question tabs. Neither key keeps a request or
// its terminal alive, and the only values retained are small step numbers.
const delivered = new WeakMap<object, WeakMap<object, Set<number>>>();

/** Ink's write preserves the current frame and sends a single plain line
 * outside the model and transcript. No request text or identifier is printed.
 * An alternate screen has its own fixed sheet instead of native scrollback. */
export function useInlineDecision(
  form: WaitClockForm | undefined,
  clock: string,
  request: object | undefined,
  label: Announcement,
  step = 0,
  hasCustody?: () => boolean,
  total = 1,
): void {
  const { stdout, write } = useStdout();
  useEffect(() => {
    if (form !== 'static' || !request || hasCustody?.() === false) return;
    let requests = delivered.get(stdout);
    if (!requests) {
      requests = new WeakMap();
      delivered.set(stdout, requests);
    }
    let steps = requests.get(request);
    if (!steps) {
      steps = new Set();
      requests.set(request, steps);
    }
    if (steps.has(step)) return;
    steps.add(step);
    const summary =
      total > 1 && label === 'Question from the agent'
        ? 'Question ' + String(step + 1) + ' of ' + String(total)
        : label;
    const margin = chatGrid(stdout.columns || 80).margin;
    write(' '.repeat(margin) + (clock ? summary + ' - ' + clock : summary) + '\n');
  }, [form, clock, request, label, step, hasCustody, total, stdout, write]);
}
