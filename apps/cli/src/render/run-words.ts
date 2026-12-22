import type { RunStatus } from '@relavium/shared';

import { wordOf } from './tui/glyphs.js';

/** The human renderers share the words of the status table. Machine
 * records continue to use the stored enum values. */
export const RUN_WORD = {
  pending: wordOf('pending'),
  running: wordOf('running'),
  paused: wordOf('paused'),
  completed: wordOf('completed'),
  failed: wordOf('failed'),
  cancelled: wordOf('cancelled'),
  ended: wordOf('ended'),
  held: wordOf('held'),
} as const satisfies Readonly<Record<RunStatus | 'ended' | 'held', string>>;

export function runWord(status: RunStatus): string {
  return Object.hasOwn(RUN_WORD, status) ? RUN_WORD[status] : status;
}
