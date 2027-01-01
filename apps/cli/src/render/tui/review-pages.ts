import type { NativeChordPort, NativePromptFlow } from './native-prompt-channel.js';
import { hardWrap } from './question-card.js';
import { inertLegendText } from './legend.js';
import { NATIVE_PROMPT_CANCEL } from './native-prompt-channel.js';

// Leave space for the title, question, option window and legend on
// both 80 × 24 surfaces. The actual frame still owns visibility on resize.
const pageRows = 10;
const columns = 64;
type Decision = Parameters<NativeChordPort['chord']>[0] & { signal: AbortSignal };

/** Keep one immutable review across pages. Navigation cannot answer
 * the final chord, which requires its own visible frame and dwell. */
export async function reviewPages(
  prompts: Pick<NativePromptFlow, 'select'> & NativeChordPort,
  question: Decision,
  cancel: () => void,
) {
  return walkReview(prompts, question, cancel, (card) => prompts.chord({ ...question, ...card }));
}

type Page = { message: string; details: readonly string[] };

export function reviewInput(flow: NativePromptFlow, question: Page & { signal: AbortSignal }) {
  return walkReview(
    flow,
    { ...question, details: [question.details.join(' ')] },
    () => flow.cancel(),
    (card) => {
      flow.note(card.details.join(''));
      return flow.text({ message: card.message });
    },
  );
}

async function walkReview<T>(
  prompts: Pick<NativePromptFlow, 'select'>,
  question: { signal: AbortSignal; message: string; details?: readonly string[] },
  cancel: () => void,
  finish: (card: Page) => Promise<T>,
): Promise<T | typeof NATIVE_PROMPT_CANCEL> {
  const { signal, message, details = [] } = question;
  if (signal.aborted) return NATIVE_PROMPT_CANCEL;
  const safe = details.map((line) => inertLegendText(line));
  const rows = safe.flatMap((line) => hardWrap(line, columns));
  if (rows.length <= pageRows) return finish({ message, details: safe });
  const pages = Math.ceil(rows.length / pageRows);
  const stop = () => cancel();
  signal.addEventListener('abort', stop, { once: true });
  try {
    for (let index = 0; index < pages; ) {
      if (signal.aborted) return NATIVE_PROMPT_CANCEL;
      const from = index * pageRows;
      const card = {
        message: message + ' (' + String(index + 1) + '/' + String(pages) + ')',
        details: rows.slice(from, from + pageRows),
      };
      if (index === pages - 1) return await finish(card);
      const result = await prompts.select({
        ...card,
        options: [
          { value: 'next', label: 'Next page', guarded: true },
          ...(index ? [{ value: 'back', label: 'Previous page' }] : []),
        ],
        escape: 'cancel',
      });
      if (result === 'next') index++;
      else if (result === 'back' && index) index--;
      else return NATIVE_PROMPT_CANCEL;
    }
    return NATIVE_PROMPT_CANCEL;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
