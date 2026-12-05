import type { Db } from '@relavium/db';

import type { DispatchHoldDisplay } from '../gate/pending.js';
import { shortRunId } from '../history/run-detail-model.js';
import { toUserFacing } from '../process/errors.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { abandonProtectedDispatch } from '../run-core/abandon-dispatch.js';

/** A closed prompt and its default No never change the run. */
export async function reviewDispatchAbandon(
  db: Db,
  flow: Pick<NativePromptFlow, 'begin' | 'confirm' | 'busy' | 'end'>,
  request: {
    readonly runId: string;
    readonly reviewedBlockedSequence: number;
    readonly hold?: DispatchHoldDisplay;
  },
  assertAdmitting?: () => void,
): Promise<string | undefined> {
  assertAdmitting?.();
  let signal: AbortSignal;
  try {
    signal = flow.begin();
  } catch {
    return 'A prompt is already open. The run is retained.';
  }
  try {
    const reason =
      request.hold?.reason === 'authority_changed'
        ? 'workspace authority changed'
        : request.hold?.reason === 'route_changed'
          ? 'a model route changed'
          : 'model capability verification is unavailable';
    const affected =
      request.hold === undefined
        ? ''
        : ` (${request.hold.nodes.length} waiting node${request.hold.nodes.length === 1 ? '' : 's'})`;
    const answer = await flow.confirm(
      `Run ${shortRunId(request.runId)} is paused: ${reason}${affected}. Close it permanently? History stays; no new model calls.`,
      false,
      'cancel',
    );
    if (answer !== true || signal.aborted) return undefined;
    assertAdmitting?.();
    flow.busy('Closing the retained run…');
    await abandonProtectedDispatch(db, request, signal);
    return 'Run cancelled. Its history has been retained.';
  } catch (cause) {
    if (signal.aborted) return undefined;
    return toUserFacing(cause).message;
  } finally {
    // The prompt owner reports cleanup failure; never undo a committed close.
    await flow.end().catch(() => undefined);
  }
}
