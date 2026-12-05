/**
 * The `auto` mode's acceptance ([ADR-0174](../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3).
 *
 * `auto` acts on its own once the operator has accepted a closed, versioned text of its risks. The version is the one constant
 * every route reads; a change that WIDENS what `auto` does without asking raises it, so everyone is asked again, and a change that only
 * narrows keeps it. The record is `[preferences].auto_risks_accepted` (an operator-only global preference, never a repository setting).
 */

/** The version of the text of `auto`'s risks that this build shows and records (ADR-0174 §3). */
export const AUTO_RISKS_VERSION = 1;

/**
 * Whether the recorded acceptance covers this build's text: the stored value is AT LEAST the current version, so two installed builds never
 * overwrite each other's record. Absent, malformed (not a whole number), zero, negative or lower is not accepted.
 */
export function isAutoRisksAccepted(stored: unknown): boolean {
  return typeof stored === 'number' && Number.isInteger(stored) && stored >= AUTO_RISKS_VERSION;
}
