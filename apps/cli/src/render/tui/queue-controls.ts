import type { ChordKey } from './chord-guard.js';
import { exitRow } from './legend-row.js';
import { exitKey, keyToken } from './legend.js';

export const QUEUE_KEYS = `${keyToken('Ctrl+X')} ${keyToken('q')}`;
export const QUEUE_ACTIONS_MIN_COLUMNS = 72;
export const QUEUE_REMOVED_NOTICE = 'Removed the waiting message';
export const queuePrefixHint = (plain: boolean, hasHead = true, rename = false) =>
  exitRow(
    [
      ...(hasHead ? [{ keys: 'q', verb: 'Queue' }] : []),
      ...(rename ? [{ keys: 'r', verb: 'Rename chat' }] : []),
    ],
    exitKey.close('Esc', 'back'),
    plain,
  );
export const queueRemoveHint = (plain: boolean) =>
  exitRow([{ keys: 'd', verb: 'Remove message' }], exitKey.close('Esc', 'back'), plain);
export const queueBackHint = (plain: boolean) => exitRow([], exitKey.close('Esc', 'back'), plain);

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
