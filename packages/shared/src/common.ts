import { z } from 'zod';

import { CHAT_LIMITS, type ChatLimitKey } from './chat-limits.js';
import {
  COMMAND_LINE_ENTRY_ISSUE,
  COMMAND_LINE_ENTRY_MESSAGE,
  isUsableCommandLine,
} from './command-line.js';

/**
 * Generic Zod primitives reused across the domain schemas. Only explicitly named
 * exports such as `preservingUnknownRecord` are public through `index.ts`.
 */

/**
 * The kebab-case body pattern (lowercase alphanumerics in dash-separated segments).
 * Exported so the edge schema can build the `nodeId(:handle)?` form from the same
 * source of truth rather than duplicating the regex.
 */
export const KEBAB_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';

/** A kebab-case id (`workflow.id`, `node.id`, `agent.id`, `agent_ref`). */
export const kebabIdSchema = z
  .string()
  .regex(
    new RegExp(`^${KEBAB_PATTERN}$`),
    'must be kebab-case (lowercase alphanumerics, dash-separated)',
  );

/** A non-empty string. */
export const nonEmptyString = z.string().min(1);

/**
 * One exact `allowedCommands` / `allowed_commands` entry: a command line that tokenizes to at least one token and
 * leaves no quote open ([ADR-0118](../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3).
 * An entry is authored text a person can fix, so a bad one is a loud strict-config error rather than a silent
 * non-match. The message is a fixed string: it never echoes the rejected value.
 */
export const commandLineEntry = z
  .string()
  .min(1)
  .refine(isUsableCommandLine, {
    message: COMMAND_LINE_ENTRY_MESSAGE,
    params: { relavium: COMMAND_LINE_ENTRY_ISSUE },
  });

/**
 * An identifier referenceable from `{{inputs.<name>}}` / `{{ctx.<key>}}` (`workflow.inputs[].name`,
 * `workflow.context[].key`). It must match the interpolation lexer's head charset (the `NAMESPACED`
 * rule in `@relavium/core` `references.ts`) — otherwise a schema-valid name could never be referenced.
 * Aligning the authored contract with the lexer is an ADR-0023 fail-loud tightening.
 */
export const INTERPOLATION_NAME_PATTERN = '[A-Za-z0-9_-]+';
export const interpolationNameSchema = z
  .string()
  .regex(
    new RegExp(`^${INTERPOLATION_NAME_PATTERN}$`),
    'must be referenceable in {{ … }} (letters, digits, `_` or `-`)',
  );

/**
 * Preserve every own enumerable name, including `__proto__`, which Zod 3's
 * `z.record` drops when rebuilding. Run admission and resume must agree on
 * the input names (ADR-0083 §7). Own a shallow copy of the map as `z.record`
 * would. Nested values remain opaque. Only plain maps with string data keys qualify.
 */
function plainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && 'value' in descriptor;
  });
}

export const preservingUnknownRecord = z
  .custom<Record<string, unknown>>(plainRecord, { message: 'expected a plain object' })
  .transform((value) => {
    const copy = { ...value };
    if (Object.getPrototypeOf(value) === null) Object.setPrototypeOf(copy, null);
    return copy;
  });

export const preservingStringRecord = preservingUnknownRecord.refine(
  (value): value is Record<string, string> =>
    Object.values(value).every((entry) => typeof entry === 'string'),
  { message: 'expected string values' },
);

/** A positive integer (>= 1). */
export const positiveInt = z.number().int().positive();

/** A non-negative integer (>= 0). */
export const nonNegativeInt = z.number().int().nonnegative();

/**
 * Matches a URL that embeds credentials in its authority (`scheme://user:pass@host`).
 * Secrets must never live in a git-committed URL — auth belongs in env/keychain. Linear,
 * no backtracking (the `@` must precede any `/?#`), so no ReDoS. Used by the MCP url guards.
 */
export const URL_HAS_CREDENTIALS = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i;

/**
 * A generation temperature: a finite number in the provider-agnostic `[0, 2]` envelope
 * (no NaN/Infinity/negative). Shared by `AgentSchema` and the agent node override so the
 * bound lives in one place. Per-provider limits (e.g. Anthropic's `[0, 1]`) are enforced in
 * the `@relavium/llm` adapter, not here — the contract stays provider-agnostic.
 */
export const temperatureSchema = z.number().finite().min(0).max(2);

/**
 * A permissive JSON-Schema-subset metadata map (`input_schema` / `output_schema` on agents and
 * agent/transform nodes). Centralized here so the agent-level and node-level uses stay in lock-step
 * without an agent↔node import cycle; the deep JSON-Schema-subset validation is an engine concern.
 */
export const jsonSchemaMetadataSchema = z.record(z.string(), z.unknown());

/**
 * The distinct values that appear more than once, in first-duplicate order. One O(n) Set-based
 * implementation shared by the duplicate-id `superRefine`s in `agent.ts` and `workflow.ts`
 * (each caller shapes its own issue message/path).
 */
export const findDuplicates = (values: readonly string[]): string[] => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }
  return [...duplicates];
};

/**
 * One chat limit, bounded by {@link CHAT_LIMITS} (ADR-0136 §1): an integer in its inclusive bounds. The messages are
 * zod's fixed ones, which state the bound and never echo the rejected value.
 */
export const chatLimit = (key: ChatLimitKey) =>
  z.number().int().min(CHAT_LIMITS[key].min).max(CHAT_LIMITS[key].max);
