import { classified, incident } from '../diagnostics/source.js';

/** Repair is best effort on all surfaces. The host owns where warnings go, including a closed output sink. */
export async function tryReconcile(
  repair: (onOutboxUnavailable: () => void) => Promise<unknown>,
  warn?: (text: string) => void,
): Promise<void> {
  let outboxUnavailable = false;
  try {
    await repair(() => {
      outboxUnavailable = true;
    });
    if (!outboxUnavailable) return;
    incident('cleanup_failed', { stage: 'cleanup' });
  } catch (cause) {
    classified('cleanup_failed', cause, { stage: 'cleanup' });
  }
  try {
    warn?.('Could not recover all previous runs. Check storage and restart.');
  } catch (outputError) {
    // A warning must not prevent the Home from opening.
    classified('output_failed', outputError);
  }
}
