import { AUTO_RISKS_VERSION, isAutoRisksAccepted } from '@relavium/shared';

/**
 * The live acceptance of `auto`'s risks for ONE invocation ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3), shared by every host the invocation builds (the Home and each chat it opens, a reseat, a resume).
 *
 * The record is an operator preference in the global config, so a withdrawal can be made in another chat or another process. This holds the
 * value the `auto` arm reads on EVERY confirm call (a plain in-process boolean: no I/O on the decision path) and the one function that re-reads
 * the record: the host calls {@link AutoAcceptance.reread} before it hands the engine a turn's policy, so a withdrawal elsewhere narrows this
 * chat at its next turn. A read that fails is NOT accepted (fail closed). A command already running finishes; the disclosure says so.
 */
export interface AutoAcceptance {
  /** Whether the current build's text is accepted, as last read or recorded in this process. Never throws and never does I/O. */
  readonly accepted: () => boolean;
  /**
   * Re-read the record from the operator's global config and update the live value. `unreadable` (a failed read) counts as not accepted.
   * Returns the live value after the read.
   */
  readonly reread: () => boolean;
  /** The version stored when the record was last read or written in this process (`undefined`: none, or not a valid version). It is what the text's `changed` line compares. */
  readonly stored: () => number | undefined;
  /** The strict load that resolved a session's configuration saw this stored value: the live value follows it. */
  readonly observe: (stored: unknown) => void;
  /** The closed setter published the acceptance in this process. */
  readonly recordAccepted: () => void;
  /** The withdrawal was published in this process: the live value narrows at once. */
  readonly recordWithdrawn: () => void;
}

export interface AutoAcceptanceOptions {
  /** What the invocation's first strict load saw. */
  readonly initial: unknown;
  /** Reads the stored value from the operator's global config; may throw (an unreadable file is not an acceptance). */
  readonly read: () => unknown;
}

/** A stored value that is a valid version, or `undefined`. */
export function versionOf(stored: unknown): number | undefined {
  return typeof stored === 'number' && Number.isInteger(stored) && stored >= 1 ? stored : undefined;
}

export function createAutoAcceptance(options: AutoAcceptanceOptions): AutoAcceptance {
  let live = isAutoRisksAccepted(options.initial);
  let version = versionOf(options.initial);
  const follow = (stored: unknown): void => {
    live = isAutoRisksAccepted(stored);
    version = versionOf(stored);
  };
  return Object.freeze({
    accepted: () => live,
    stored: () => version,
    reread: () => {
      try {
        follow(options.read());
      } catch {
        follow(undefined);
      }
      return live;
    },
    observe: follow,
    recordAccepted: () => follow(AUTO_RISKS_VERSION),
    recordWithdrawn: () => follow(undefined),
  });
}

/** An acceptance that never accepts: the hosts that cannot ask a person (a plain or `--json` chat, `agent run`) and a test that does not exercise `auto`. */
export const AUTO_NEVER_ACCEPTED: AutoAcceptance = Object.freeze({
  accepted: () => false,
  stored: () => undefined,
  reread: () => false,
  observe: () => undefined,
  recordAccepted: () => undefined,
  recordWithdrawn: () => undefined,
});
