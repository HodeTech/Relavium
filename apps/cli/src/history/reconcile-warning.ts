import { classified, incident } from '../diagnostics/source.js';

/** Repair is best effort on all surfaces. The host owns where warnings go, including a closed output sink. */
export async function tryReconcile(
  repair: (onRecoveryIncomplete: () => void) => Promise<unknown>,
  warn?: (text: string) => void,
): Promise<void> {
  let incomplete = false;
  try {
    await repair(() => {
      incomplete = true;
    });
    if (!incomplete) return;
    incident('recovery_failed', { stage: 'admission' });
  } catch (cause) {
    classified('recovery_failed', cause, { stage: 'admission' });
  }
  try {
    warn?.('Could not recover all previous runs. Check storage and restart.');
  } catch (outputError) {
    // A warning must not prevent the Home from opening.
    classified('output_failed', outputError);
  }
}
