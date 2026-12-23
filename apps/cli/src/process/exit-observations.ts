import {
  CLI_ERROR_POLICY,
  CliError,
  type CliErrorCode,
  type InfrastructureCode,
} from './cli-error.js';
import { EXIT_CODES } from './exit-codes.js';

/** Only runtime workflow adapters may supply actual RunHandle safety facts. */
export type WorkflowSafetyExit = 8 | 7 | 5 | 6;
export type OrdinaryExit = 0 | 1 | 2 | 3 | 4 | 6;

export function assertTerminatingSignalNumber(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 127)
    throw new CliError('cli_internal', '');
}

const SAFETY_RANK: Readonly<Record<WorkflowSafetyExit, number>> = Object.freeze({
  8: 4,
  7: 3,
  5: 2,
  6: 1,
});

/**
 * The ONE order of the workflow safety facts (8, then 7, 5, 6), as a number a caller compares: the registry's sticky priority, and every
 * surface that keeps "the worst fact so far" (the Home's run host and its hosted legs) read it from here. No fact ranks below every one.
 */
export function safetyRank(safety: WorkflowSafetyExit | undefined): number {
  return safety === undefined ? 0 : SAFETY_RANK[safety];
}

/** Finite sticky invocation facts, not a history of completed owners or raw failures. */
export class ExitObservations {
  #safety: WorkflowSafetyExit | undefined;
  #infrastructure = false;
  #missingConsent = false;
  #output = false;
  #signal: number | undefined;
  #ordinary: OrdinaryExit = EXIT_CODES.success;
  #background = false;
  #cooperative = false;

  observeWorkflowSafety(value: WorkflowSafetyExit | undefined): void {
    if (value !== undefined && value !== 8 && value !== 7 && value !== 5 && value !== 6) {
      throw new CliError('cli_internal', '');
    }
    if (
      value !== undefined &&
      (this.#safety === undefined || SAFETY_RANK[value] > SAFETY_RANK[this.#safety])
    ) {
      this.#safety = value;
    }
  }

  /** Publish a surface outcome, not each failed chat turn or nested chat-end consumed by Home. */
  observeOutcome(value: OrdinaryExit): void {
    if (value !== 0 && value !== 1 && value !== 2 && value !== 3 && value !== 4 && value !== 6) {
      throw new CliError('cli_internal', '');
    }
    // One authoritative surface supplies this slot. An established nonzero cannot be erased by later success.
    if (this.#ordinary === EXIT_CODES.success) this.#ordinary = value;
  }

  observeFailure(code: CliErrorCode): void {
    if (typeof code !== 'string' || !Object.hasOwn(CLI_ERROR_POLICY, code))
      throw new CliError('cli_internal', '');
    const policy = CLI_ERROR_POLICY[code];
    if (code === 'mcp_consent_unavailable') this.#missingConsent = true;
    if (policy.origin === 'infrastructure') this.#infrastructure = true;
    else if (policy.origin === 'output') this.#output = true;
    else {
      switch (policy.exitCode) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
        case 6:
          this.observeOutcome(policy.exitCode);
          break;
        default:
          // A code policy is not authority to invent workflow-only receipt health.
          this.#infrastructure = true;
      }
    }
  }

  /** An actually terminating external signal; cooperative cancellation/raw Ctrl-C are ordinary outcomes. */
  observeTerminatingSignal(signalNumber: number): void {
    assertTerminatingSignalNumber(signalNumber);
    this.#signal ??= signalNumber;
  }

  /** A surface's existing forced cooperative outcome, distinct from a terminating OS signal. */
  observeCooperativeCancel(outcome: 1 | 4): void {
    if (outcome !== 1 && outcome !== 4) throw new CliError('cli_internal', '');
    this.#cooperative = true;
    this.observeOutcome(outcome);
  }

  hasCooperativeCancel(): boolean {
    return this.#cooperative;
  }

  /** Keepalive backstop only. This neither stops admission nor overrides an established nonzero. */
  observeBackgroundFailure(): void {
    this.#background = true;
  }

  exitCode(): number {
    if (this.#safety !== undefined) return this.#safety;
    if (this.#infrastructure || this.#output) return EXIT_CODES.infrastructureFailed;
    if (this.#signal !== undefined) return 128 + this.#signal;
    if (this.#ordinary === EXIT_CODES.success && this.#background)
      return EXIT_CODES.infrastructureFailed;
    return this.#ordinary;
  }

  infrastructureCode(): InfrastructureCode | undefined {
    if (this.#output) return 'output_unavailable';
    if (this.#missingConsent) return 'mcp_consent_unavailable';
    if (this.#infrastructure || this.#background) return 'cli_internal';
    return undefined;
  }

  /** Background keepalive uncertainty is deliberately excluded from fatal shutdown authority. */
  hasInfrastructureFailure(): boolean {
    return this.#infrastructure || this.#output;
  }

  hasTerminatingSignal(): boolean {
    return this.#signal !== undefined;
  }
}
