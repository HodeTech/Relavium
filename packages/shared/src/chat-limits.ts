/**
 * The bounds of the four chat limits, as data
 * ([ADR-0136](../../../docs/decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) §1).
 *
 * One object read by the config schema (`[chat]` and the operator's `[preferences]`), by the session's own
 * admission check and by the documentation, so the loader, the engine and the docs cannot drift. A value outside its
 * bounds is a REJECTION, never a clamp ([ADR-0086](../../../docs/decisions/0086-absolute-admission-ceilings-on-authored-values.md) §1):
 * silently turning `max_turns = 5000` into 1,000 would debug the wrong thing. The lower bounds only exclude nonsense
 * (zero rounds); `max_tool_corrections` may be 0, which the engine already supports — the first round in which nothing
 * ran ends the turn.
 *
 * ADR-0171 makes the three turn-count controls opt-in. The same bounds apply to authored agents.
 */

/** Inclusive bounds and the runtime default. Optional settings also have an editor suggestion. */
export interface ChatLimit {
  readonly min: number;
  readonly max: number;
  readonly default: number | undefined;
  readonly suggested?: number;
}

export const CHAT_LIMITS = {
  /**
   * Tool rounds per interval **where a person can answer**: the turn pauses and asks to continue. Not read where
   * nobody can answer (that is `max_tool_turns`).
   */
  checkpoint_tool_turns: { min: 1, max: 256, default: undefined, suggested: 32 },
  /** Cumulative tool rounds in one task: a hard stop with `turn_limit`. */
  max_tool_turns: { min: 1, max: 256, default: undefined, suggested: 16 },
  /** Consecutive rounds in which no call ran to a result (ADR-0131): the turn tolerates this many corrections. */
  max_tool_corrections: { min: 0, max: 10, default: 3 },
  /** Turns per session. */
  max_turns: { min: 1, max: 1000, default: undefined, suggested: 50 },
} as const satisfies Record<string, ChatLimit>;

/** ADR-0226. Operator-only counts of sent requests, independent of tool rounds. */
export const WEB_TURN_LIMITS = {
  web_searches_per_turn: { min: 1, max: 1000, suggested: 3, default: undefined },
  web_page_reads_per_turn: { min: 1, max: 1000, suggested: 5, default: undefined },
} as const satisfies Record<string, ChatLimit>;

export type WebTurnLimitKey = keyof typeof WEB_TURN_LIMITS;
export type WebTurnLimits = Readonly<Partial<Record<WebTurnLimitKey, number | undefined>>>;

export type ChatLimitKey = keyof typeof CHAT_LIMITS;
export const OPTIONAL_TURN_LIMIT_KEYS = [
  'max_turns',
  'max_tool_turns',
  'checkpoint_tool_turns',
] as const;
export type OptionalTurnLimitKey = (typeof OPTIONAL_TURN_LIMIT_KEYS)[number];

/** Combine independent finite settings. An omitted setting contributes no bound. */
export function tighterTurnLimit(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

/**
 * How long a model's command may run in a chat session before it is stopped, in seconds
 * (`[preferences].command_timeout_seconds`, [ADR-0174](../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3.6).
 * It is the CEILING: a repository agent's own `timeout_ms` can lower it, never raise it. A value outside the bounds is a
 * rejection, as for the four limits. `agent run`, workflows and the other surfaces keep their own 30 s and 120 s.
 */
export const COMMAND_TIMEOUT_SECONDS = { min: 10, max: 600, default: 120 } as const;

/** The four keys, in documentation order. */
export const CHAT_LIMIT_KEYS: readonly ChatLimitKey[] = [
  'checkpoint_tool_turns',
  'max_tool_turns',
  'max_tool_corrections',
  'max_turns',
];

/** Whether `value` is an integer inside the bounds of `key`. */
export function isChatLimitInBounds(key: ChatLimitKey, value: number): boolean {
  const { min, max } = CHAT_LIMITS[key];
  return Number.isInteger(value) && value >= min && value <= max;
}
