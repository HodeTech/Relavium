import type { Db } from '@relavium/db';

import { shortRunId } from '../history/run-detail-model.js';
import { toUserFacing } from '../process/errors.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { abandonProtectedDispatch } from '../run-core/abandon-dispatch.js';

/** A closed prompt and its default No never change the run. */
export async function reviewDispatchAbandon(
  db: Db,
  flow: NativePromptFlow,
  request: { readonly runId: string; readonly reviewedBlockedSequence: number },
  assertAdmitting?: () => void,
): Promise<string | undefined> {
  assertAdmitting?.();
  const signal = flow.begin();
  try {
    const answer = await flow.confirm(
      `Run ${shortRunId(request.runId)} needs model admission review. Close it permanently? The history and completed results remain; no new model calls are made.`,
      false,
      'cancel',
    );
    if (answer !== true || signal.aborted) return undefined;
    assertAdmitting?.();
    flow.busy('Closing the retained run…');
    await abandonProtectedDispatch(db, request, signal);
    return 'Run cancelled. Its history has been retained.';
  } catch (cause) {
    return toUserFacing(cause).message;
  } finally {
    await flow.end();
  }
}
