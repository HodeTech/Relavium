import type { ChordKey } from './chord-guard.js';
import { legend, exitKey, keyToken } from './legend.js';

export const QUEUE_KEYS = `${keyToken('Ctrl+X')} ${keyToken('q')}`;
export const QUEUE_ACTIONS_MIN_COLUMNS = 72;
export const QUEUE_REMOVED_NOTICE = 'Removed the next waiting message';
export const QUEUE_PREFIX_HINT = legend(
  [{ keys: 'q', verb: 'Queue' }],
  exitKey.close('Esc', 'back'),
);
export const QUEUE_REMOVE_HINT = legend(
  [{ keys: 'd', verb: 'Remove next' }],
  exitKey.close('Esc', 'back'),
);
export const QUEUE_BACK_HINT = legend([], exitKey.close('Esc', 'back'));

export function plainQueueKey(key: ChordKey): boolean {
  return !key.ctrl && !key.meta && !key.shift && !key.super && !key.hyper;
}

export function queuePrefixKey(input: string, key: ChordKey): boolean {
  return input === 'x' && key.ctrl === true && !key.meta && !key.shift && !key.super && !key.hyper;
}

// Ink can deliver adjacent non-escape bytes as one unclassified input event.
export const COALESCED_QUEUE_OPEN = '\x18q';
export function coalescedQueueAction(input: string): boolean {
  return input === '\x18q\r' || input === '\x18qd' || input === '\x18\r';
}
