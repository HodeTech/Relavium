export const ATTENTION_BELL_AFTER_MS = 30_000;

/** The approval sheet can defer its one bell until a wider grant's confirmation window ends. */
export function armApprovalBell(
  stillWaiting: () => boolean,
  confirmationUntil: () => number | undefined,
  writeControl: (sequence: string) => void | Promise<void>,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ring = (): void => {
    if (!stillWaiting()) return;
    const until = confirmationUntil();
    if (until !== undefined) {
      timer = setTimeout(ring, Math.max(1, Math.ceil(until - performance.now()) + 1)).unref();
      return;
    }
    try {
      void Promise.resolve(writeControl('\u0007')).catch(() => undefined);
    } catch {
      // The bell is advisory. A terminal write fault cannot settle an approval.
    }
  };
  timer = setTimeout(ring, ATTENTION_BELL_AFTER_MS).unref();
  return () => clearTimeout(timer);
}
