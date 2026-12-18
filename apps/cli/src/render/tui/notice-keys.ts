import type { Key } from 'ink';
import { OPENER_FIRST_REPEAT_MAX_MS } from './held-opener.js';

const navigation = [
  'upArrow',
  'downArrow',
  'leftArrow',
  'rightArrow',
  'pageDown',
  'pageUp',
  'home',
  'end',
  'return',
  'escape',
  'tab',
  'backspace',
  'delete',
] as const;

/** Identify an interaction for feedback only. Does not consume, delay or
 * authorise any key. Never retain editor data or decode an input payload.
 * A legacy terminal cannot distinguish another press of the same key from
 * a first repeat. Keep the notice through that ambiguity. */
export function createNoticeKeys() {
  let previous: string | undefined;
  let last = Number.NEGATIVE_INFINITY;
  return (input: string, key: Partial<Key>, now: number): boolean => {
    if (key.eventType === 'release') return false;
    const kind =
      navigation.find((name) => key[name]) ??
      (input.length === 1 ? (key.ctrl ? 'control' : 'text') : undefined);
    if (!kind || (input.includes('\x1b') && !key.escape)) return false;
    const fresh =
      key.eventType === 'press' || previous !== kind || now - last > OPENER_FIRST_REPEAT_MAX_MS;
    previous = kind;
    last = now;
    return key.eventType !== 'repeat' && fresh;
  };
}
