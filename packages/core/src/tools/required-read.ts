import {
  byCodeUnit,
  utf8ByteLength,
  type WorkflowAttemptEvidence,
  type WorkflowNode,
} from '@relavium/shared';
import { z } from 'zod';
import { BUILTIN_TOOLS } from './builtins.js';
import type { ToolCallPart, ToolDef, ToolReadScope } from './types.js';

type Requirement = NonNullable<Extract<WorkflowNode, { type: 'agent' }>['require_read']>;
const file = z.object({
  content: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  range: z.undefined().optional(),
  media: z.undefined().optional(),
});
const listing = z.object({
  entries: z.array(z.object({ name: z.string(), type: z.enum(['file', 'directory', 'symlink']) })),
  // The registry alone can add this field after verification.
  visibleCounts: z.undefined().optional(),
  truncated: z.literal(false).optional(),
  incomplete: z.literal(false).optional(),
  omittedEntries: z.literal(0).optional(),
});
interface VisibleCounts {
  entries: number;
  files: number;
  directories: number;
  symlinks: number;
}
function inspect(
  tool: Requirement['tool'],
  value: unknown,
  snapshot?: string,
): WorkflowAttemptEvidence['readGap'] | VisibleCounts {
  if (tool === 'read_file') {
    const result = file.safeParse(value);
    if (!result.success || utf8ByteLength(result.data.content) !== result.data.sizeBytes)
      return 'result';
    return snapshot !== undefined && result.data.content !== snapshot ? 'snapshot' : undefined;
  }
  const result = listing.safeParse(value);
  if (!result.success) return 'result';
  const pairs = result.data.entries.map(({ name, type }) => [name, type] as const);
  if (new Set(pairs.map(([name]) => name)).size !== pairs.length) return 'result';
  if (
    snapshot !== undefined &&
    snapshot !== JSON.stringify(pairs.sort(([a], [b]) => byCodeUnit(a, b)))
  )
    return 'snapshot';
  const counts = { entries: pairs.length, files: 0, directories: 0, symlinks: 0 };
  for (const [, type] of pairs) {
    if (type === 'file') counts.files++;
    else if (type === 'directory') counts.directories++;
    else counts.symlinks++;
  }
  return counts;
}

// A fresh object is minted by the turn driver for every attempt. Never
// key observation by tool name, provider call ID or the model's report.
const active = new WeakMap<ToolReadScope, RequiredRead>();

export class RequiredRead {
  #started = false;
  #gap: WorkflowAttemptEvidence['readGap'] = 'missing';
  constructor(
    readonly contract: Requirement,
    readonly snapshot?: string,
  ) {}

  bind(scope: ToolReadScope) {
    active.set(scope, this);
  }
  release(scope: ToolReadScope) {
    active.delete(scope);
  }
  get verified() {
    return this.#gap === undefined;
  }
  get evidence() {
    return this.#gap ? { readGap: this.#gap } : { verifiedRead: this.contract.tool };
  }
  begin(calls: readonly ToolCallPart[]) {
    this.#gap = 'request';
    const [call] = calls;
    if (
      this.#started ||
      calls.length !== 1 ||
      call?.name !== this.contract.tool ||
      call.providerExecuted
    )
      return false;
    this.#started = true;
    if (!this.literal(call.args)) return false;
    this.#gap = 'result';
    return true;
  }
  private literal(args: unknown) {
    if (!args || typeof args !== 'object' || !('path' in args) || args.path !== this.contract.path)
      return false;
    const flag = this.contract.tool === 'read_file' ? 'glob' : 'recursive';
    return Object.entries(args).every(
      ([key, value]) => key === 'path' || (key === flag && value === false),
    );
  }
  observe(def: ToolDef, args: unknown, value: unknown) {
    if (
      this.#started &&
      def.id === this.contract.tool &&
      BUILTIN_TOOLS.includes(def) &&
      this.literal(args)
    ) {
      const checked = inspect(this.contract.tool, value, this.snapshot);
      if (typeof checked === 'object') {
        this.#gap = undefined;
        return checked;
      }
      this.#gap = checked;
    }
    return undefined;
  }
}

export function observeRequiredRead(
  scope: ToolReadScope,
  def: ToolDef,
  args: unknown,
  value: unknown,
) {
  return active.get(scope)?.observe(def, args, value);
}
