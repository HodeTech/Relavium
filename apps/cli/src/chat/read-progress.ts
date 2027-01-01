import { createHash } from 'node:crypto';
import { canonicalJson } from '@relavium/shared';
import type { ToolDispatchOutcome } from '@relavium/core';

const LOCAL_READS = new Set(['read_file', 'search_files', 'list_directory', 'find_files']);
const NOTICE =
  'Three identical reads returned the same result. Try one smaller range or narrow the search to one directory.';

function normalized(name: string, args: unknown) {
  if (!args || typeof args !== 'object') return args;
  if (name === 'read_file') return { glob: false, ...args };
  if (name === 'list_directory') return { recursive: false, ...args };
  if (name === 'find_files') return { path: '.', ...args };
  return { path: '.', wholeWord: false, caseSensitive: true, ...args };
}

/** One foreground turn. No stored input, path or result. The visible
 * version is the complete returned observation including its range.
 * Advisory only. A successful empty read still counts as progress. */
export class ReadProgress {
  #last: string | undefined;
  #count = 0;
  #announced = false;

  observe(name: string, args: unknown, outcome: ToolDispatchOutcome): string | undefined {
    if (this.#announced) return;
    if (
      !LOCAL_READS.has(name) ||
      !outcome.events.result.success ||
      outcome.replayed ||
      outcome.truncated
    ) {
      this.reset();
      return;
    }
    let fingerprint: string;
    try {
      fingerprint = createHash('sha256')
        .update(canonicalJson([name, normalized(name, args)]))
        .update('\0')
        .update(JSON.stringify(outcome.output))
        .digest('hex');
    } catch {
      // Failure to compare an observation cannot change its disposition.
      this.reset();
      return;
    }
    this.#count = fingerprint === this.#last ? this.#count + 1 : 1;
    this.#last = fingerprint;
    if (this.#count < 3) return;
    this.#announced = true;
    return NOTICE;
  }

  reset() {
    this.#last = undefined;
    this.#count = 0;
  }
}
