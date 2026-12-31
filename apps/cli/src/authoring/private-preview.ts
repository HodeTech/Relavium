import { wrapLogicalLine, wrapWords } from '../render/tui/viewport.js';
import { flowLine } from '../render/tui/flow-text.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import type { FramedChordFlow } from '../home/framed-flow.js';

export function previewRows(content: string): string[] {
  return redactSourceExcerpt(content)
    .split('\n')
    .flatMap((line, index) => {
      // Preserve every distinction lost by the terminal safety projection. Escaped lines
      // show their precise Unicode code points, with explicit line and continuation markers.
      const safe = flowLine(line);
      const encoded = safe !== line || /[ \t]$/u.test(line);
      const shown = encoded
        ? Array.from(
            line,
            (char) => `U+${char.codePointAt(0)?.toString(16).toUpperCase() ?? '0'}`,
          ).join(' ')
        : line;
      const parts = encoded ? wrapWords(shown, 44) : wrapLogicalLine(shown, 44);
      const first = `L${index + 1}${encoded ? '~ ' : ' '}`;
      const continuation = encoded ? '+~ ' : '+ ';
      return parts.map((part, offset) => (offset === 0 ? first : continuation) + part);
    });
}

/** Four body rows leave a complete navigation legend in a compact popup. */
export async function inspectPages(
  flow: { at: (step: number) => Pick<ReturnType<FramedChordFlow['at']>, 'select' | 'text'> },
  signal: AbortSignal,
  title: string,
  source: string,
  requireReview = false,
): Promise<boolean> {
  const rows = previewRows(source);
  const pages = Math.max(1, Math.ceil(rows.length / 4));
  const inRange = (raw: string) => /^[1-9][0-9]*$/u.test(raw) && Number(raw) <= pages;
  const canJump = !requireReview && pages > 4;
  let page = 0;
  while (!signal.aborted) {
    const value = await flow.at(2).select({
      message:
        title +
        ' · ' +
        String(page + 1) +
        '/' +
        String(pages) +
        (pages > 4 ? ' · ' + String(pages - page - 1) + ' left' : ''),
      details: rows.slice(4 * page, 4 * page + 4),
      escape: 'back',
      options: [
        ...(page + 1 < pages ? [{ value: 'next', label: 'Next page' }] : []),
        ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
        ...(requireReview && page + 1 === pages
          ? [{ value: 'finish', label: 'Finish reading' }]
          : []),
        ...(canJump ? [{ value: 'jump', label: 'Go to page' }] : []),
        { value: 'back', label: 'Back' },
      ],
      initialValue: page + 1 < pages ? 'next' : requireReview ? 'finish' : 'back',
    });
    if (value === 'next' && page + 1 < pages) page++;
    else if (value === 'previous' && page > 0) page--;
    else if (canJump && value === 'jump' && !signal.aborted) {
      const selected = await flow.at(2).text({
        message: 'Page number (1–' + String(pages) + ')',
        escape: 'back',
        validate: (raw) => (inRange(raw) ? undefined : 'Choose a page in this range.'),
      });
      if (typeof selected === 'string' && inRange(selected)) page = Number(selected) - 1;
    } else return requireReview && page + 1 === pages && value === 'finish' && !signal.aborted;
  }
  return false;
}
