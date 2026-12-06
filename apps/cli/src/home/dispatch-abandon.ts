import type { Db } from '@relavium/db';

import type { DispatchHoldDisplay } from '../gate/pending.js';
import { shortRunId } from '../history/run-detail-model.js';
import { toUserFacing } from '../process/errors.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { abandonProtectedDispatch } from '../run-core/abandon-dispatch.js';

function dispatchHoldReason(hold: DispatchHoldDisplay | undefined): string {
  if (hold === undefined) return 'the run is suspended';
  if (hold.reason === 'authority_changed') return 'workspace authority changed';
  if (hold.reason === 'route_changed') return 'a model route changed';
  return 'model capability verification is unavailable';
}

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
  changed?: () => void,
): Promise<string | undefined> {
  assertAdmitting?.();
  let signal: AbortSignal;
  try {
    signal = flow.begin();
  } catch {
    return 'A prompt is already open. The run is retained.';
  }
  try {
    const reason = dispatchHoldReason(request.hold);
    const count = request.hold?.nodes.length;
    const noun = count === 1 ? 'node' : 'nodes';
    const affected = count === undefined ? '' : ` (${count} waiting ${noun})`;
    const answer = await flow.confirm(
      `Run ${shortRunId(request.runId)} is paused: ${reason}${affected}. Close it permanently? History stays; no new model calls.`,
      false,
      'cancel',
    );
    if (answer !== true || signal.aborted) return undefined;
    assertAdmitting?.();
    flow.busy('Closing the retained run…');
    await abandonProtectedDispatch(db, request, signal);
    changed?.();
    return 'Run cancelled. Its history has been retained.';
  } catch (cause) {
    if (signal.aborted) return undefined;
    return toUserFacing(cause).message;
  } finally {
    // The prompt owner reports cleanup failure; never undo a committed close.
    await flow.end().catch(() => undefined);
  }
}
