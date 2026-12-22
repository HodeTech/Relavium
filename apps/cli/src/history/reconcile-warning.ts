import { classified } from '../diagnostics/source.js';

/** Repair is best effort on all surfaces. The host owns where warnings go, including a closed output sink. */
export async function tryReconcile(
  repair: () => Promise<unknown>,
  warn?: (text: string) => void,
): Promise<void> {
  try {
    await repair();
  } catch (cause) {
    classified('cleanup_failed', cause, { stage: 'cleanup' });
    try {
      warn?.('Could not recover all previous runs. Check storage and restart.');
    } catch (outputError) {
      // A warning must not prevent the Home from opening.
      classified('output_failed', outputError);
    }
  }
}
