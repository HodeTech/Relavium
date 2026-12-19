import { incident } from '../diagnostics/source.js';

/** Polls must retry a failed read, but a continuing outage is one
 * warning. Keep this state per reader and forget it on recovery. */
export function observeOutboxRead() {
  let unavailable = false;
  return (unread: boolean) => {
    if (unread && !unavailable) incident('history_partial');
    unavailable = unread;
  };
}
