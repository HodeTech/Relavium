/** Combine a synchronous burst of host progress only. Questions, cards,
 * worker frames and conversation text never pass through this sink. */
export function workerNotices(publish: (text: string) => void) {
  const pending = new Map<string, number>();
  function flush() {
    const batch = [...pending];
    pending.clear();
    for (const [text, count] of batch) {
      const suffix = text.includes('/activity') ? '' : '. See /activity.';
      publish(count === 1 ? text : text + ' (' + String(count) + ' times)' + suffix);
    }
  }
  return (text: string): void => {
    if (!pending.size) queueMicrotask(flush);
    pending.set(text, (pending.get(text) ?? 0) + 1);
  };
}
