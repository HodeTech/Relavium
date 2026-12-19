import { incident } from '../diagnostics/source.js';
import { AUTO_RISKS_VERSION, isAutoRisksAccepted } from '@relavium/shared';

/**
 * The live acceptance of `auto`'s risks for ONE invocation ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3), shared by every host the invocation builds (the Home and each chat it opens, a reseat, a resume).
 *
 * The record is an operator preference in the global config, so a withdrawal can be made in another chat or another process. This holds the
 * live value (a plain in-process boolean: {@link AutoAcceptance.accepted}) and the one function that re-reads the record
 * ({@link AutoAcceptance.reread}: a stamp-cached read, so one `stat` while the file is unchanged). The `auto` arm asks `reread` before every
 * decision and the host before every turn, so a withdrawal elsewhere reaches a running turn at its next governed action. A read that fails is
 * NOT accepted (fail closed). A command already running finishes; the disclosure says so.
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
  /**
   * Whether the last {@link AutoAcceptance.reread} could not read the record at all (a config that no longer parses, a path that is not a file)
   * rather than finding it absent. The live value is `not accepted` either way; this only lets the words say which of the two happened.
   */
  readonly readFailed: () => boolean;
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
  let failed = false;
  const follow = (stored: unknown): void => {
    live = isAutoRisksAccepted(stored);
    version = versionOf(stored);
    failed = false;
  };
  return Object.freeze({
    accepted: () => live,
    stored: () => version,
    reread: () => {
      try {
        follow(options.read());
      } catch {
        if (!failed) incident('auto_consent_unreadable');
        follow(undefined);
        failed = true;
      }
      return live;
    },
    readFailed: () => failed,
    observe: follow,
    // The closed setter never lowers a stored version, so a newer build's record this process has read stays what it shows.
    recordAccepted: () => follow(Math.max(AUTO_RISKS_VERSION, version ?? 0)),
    recordWithdrawn: () => follow(undefined),
  });
}

/**
 * The acceptance of ONE one-shot run that carried `--accept-auto-risks <this build's version>` (ADR-0174 §3.5, OD-U9-36): it is the run's own
 * argument, so it holds for the run whatever the operator's file says before or after, it is never read from or written to a file, and it
 * names this build's version. A run without the flag uses the operator's record ({@link createAutoAcceptance}), read live.
 */
export const ACCEPTED_FOR_THIS_RUN: AutoAcceptance = Object.freeze({
  accepted: () => true,
  stored: () => AUTO_RISKS_VERSION,
  reread: () => true,
  readFailed: () => false,
  observe: () => undefined,
  recordAccepted: () => undefined,
  recordWithdrawn: () => undefined,
});

/** An acceptance that never accepts: the hosts that cannot ask a person (a plain or `--json` chat, `agent run`) and a test that does not exercise `auto`. */
export const AUTO_NEVER_ACCEPTED: AutoAcceptance = Object.freeze({
  accepted: () => false,
  stored: () => undefined,
  reread: () => false,
  readFailed: () => false,
  observe: () => undefined,
  recordAccepted: () => undefined,
  recordWithdrawn: () => undefined,
});
