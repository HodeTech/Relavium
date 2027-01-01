import { ToolExecutionError } from '@relavium/core';
import { z } from 'zod';

// The generic delivery bound does not know about filesystem traversal
// limits, clipped excerpts, filtered paths or a nonzero process status.
const scan = z.object({ incomplete: z.literal(false) });
const file = z.object({
  content: z.string(),
  media: z.undefined().optional(),
  // A deliberate range may exclude bytes outside the request. A clipped
  // range reports the end the caller asked for separately.
  range: z.object({ requestedEnd: z.undefined().optional() }).optional(),
});
const listing = z.object({
  entries: z.array(z.unknown()),
  incomplete: z.literal(false).optional(),
  truncated: z.literal(false).optional(),
  omittedEntries: z.literal(0).optional(),
});
const files = z.object({ files: z.array(z.unknown()), stats: scan });
const search = z.object({
  matches: z.array(z.object({ omittedBytes: z.literal(0) })),
  stats: scan,
});
const git = z.object({
  exitCode: z.literal(0),
  stdout: z.string(),
  omittedPaths: z.literal(0).optional(),
});

function complete(tool: string, output: unknown): boolean {
  switch (tool) {
    case 'read_file':
      return file.safeParse(output).success;
    case 'list_directory':
      return listing.safeParse(output).success;
    case 'find_files':
      return files.safeParse(output).success;
    case 'search_files':
      return search.safeParse(output).success;
    case 'git_inspect':
    case 'git_status':
      return git.safeParse(output).success;
    default:
      return false;
  }
}

/** ADR-0300. One instance per assignment. An advertised or refused call
 * cannot pay for a result. Nothing can return an attempted read to ready. */
export class SingleRead {
  readonly tool: string;
  #failure: string | undefined;
  get failure() {
    return this.#failure;
  }
  #stage: 'ready' | 'proposed' | 'dispatched' | 'complete' | 'failed' = 'ready';

  constructor(tool: string) {
    this.tool = tool;
  }

  check(calls: readonly { readonly name: string; readonly args?: unknown }[]): string | undefined {
    if (this.#stage !== 'ready' || calls.length !== 1 || calls[0]?.name !== this.tool) {
      this.#stage = 'failed';
      return 'This assignment permits exactly one read. Stop without retrying.';
    }
    // Glob reads concatenate an unknown number of files and can omit
    // matches without exposing an incomplete traversal in FileRead.
    const args = z.object({ glob: z.unknown() }).safeParse(calls[0].args);
    const glob = args.success ? args.data.glob : undefined;
    if (
      (this.tool === 'read_file' && glob === true) ||
      ((this.tool === 'list_directory' || this.tool === 'search_files') && glob !== undefined)
    ) {
      this.#stage = 'failed';
      return 'A filtered or multi-file read cannot verify this assignment. Stop without retrying.';
    }
    this.#stage = 'proposed';
    return undefined;
  }

  dispatch(tool: string): void {
    if (this.#stage !== 'proposed' || tool !== this.tool) {
      this.#stage = 'failed';
      throw new ToolExecutionError(tool, 'This read was not admitted.');
    }
    this.#stage = 'dispatched';
  }

  result(success: boolean, truncated: boolean, output: unknown): void {
    if (this.#stage === 'dispatched' && success) {
      if (!truncated && complete(this.tool, output)) {
        this.#stage = 'complete';
        return;
      }
      this.#failure =
        this.tool === 'list_directory' &&
        (truncated || z.object({ truncated: z.literal(true) }).safeParse(output).success)
          ? 'Directory listing cut short. No complete result. Use a smaller target for a new assignment.'
          : 'Read ran but completeness could not be verified. No usable result. Check Activity.';
    }
    this.#stage = 'failed';
  }

  get complete(): boolean {
    return this.#stage === 'complete';
  }
}
