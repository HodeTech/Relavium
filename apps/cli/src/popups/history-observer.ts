import { HistoryArchiveError } from '@relavium/db';
import { classified, incident } from '../diagnostics/source.js';

/** A stale selection or a request to choose a smaller group is a review outcome. */
export function historyFailure(cause: unknown) {
  if (
    cause instanceof HistoryArchiveError &&
    (cause.code === 'changed' || cause.code === 'limit' || cause.code === 'unsettled')
  )
    return;
  classified('storage_failed', cause);
}

/** One warning per committed batch, even if several views could not refresh. */
export function historyRefreshed(ok: boolean) {
  if (!ok) incident('history_refresh_failed');
  return ok;
}
