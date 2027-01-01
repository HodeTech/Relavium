import type { IntegrationPlan, IntegrationFinding } from '@relavium/core';
import type { EffectJournalStore } from '@relavium/db';
import { observeIntegration, type IntegrationObserver } from './integration-editor.js';
import { integrationReport } from '../render/tui/integration-report.js';

/** Only the editor that already owns the ordinary write and command
 * approvals may attach a record. No source, argv or environment enters Activity. */
export interface IntegrationBinding {
  readonly sessionId: string;
  readonly directory: string;
  readonly plan: IntegrationPlan;
  readonly findings: readonly IntegrationFinding[];
  readonly attach: (observer: IntegrationObserver) => void;
  /** Fresh, host-observed references. Loss of inspection retires the view. */
  readonly read: (
    file?: string,
  ) => { scope: string; candidate: string; content?: string; operatorEdits?: string } | undefined;
  /** Monotone counter. Advance exactly once for each relevant input
   * change including the approved publication, a temporary edit and its
   * restoration. Exclude UI and receipt changes. Decline the pilot if the
   * owner cannot observe every change. */
  readonly generation: () => number;
  /** Map the admitted write path to a reviewed file, or decline. */
  readonly fileFor: (path: string) => string | undefined;
  /** The active command owner supplies its actual execution context.
   * The observer independently checks the executable and literal argv. */
  readonly context: () => Omit<IntegrationPlan['command'], 'arguments' | 'executable'> | undefined;
  /** Identity of the current snapshot. Changes on every edit and disposition. */
  readonly revision: () => object;
}
export type IntegrationPilot = (
  sessionId: string,
  directory: string,
) => IntegrationBinding | undefined;

export function integrationHost(
  pilot: IntegrationPilot,
  session: string,
  directory: string,
  current: () => boolean,
  journal: Pick<EffectJournalStore, 'recordsFor'>,
) {
  try {
    const binding = pilot(session, directory);
    if (!binding || binding.sessionId !== session || binding.directory !== directory) return;
    const { owner, review, revision, changed, read } = observeIntegration(
      binding,
      journal,
      () => current() && binding.sessionId === session && binding.directory === directory,
    );
    return {
      open() {
        const stamp = binding.revision();
        const generation = binding.generation();
        const version = revision();
        const visible = () =>
          current() &&
          binding.sessionId === session &&
          binding.directory === directory &&
          revision() === version &&
          binding.revision() === stamp &&
          binding.generation() === generation;
        if (!visible()) return;
        const snapshot = read();
        if (!snapshot || !visible()) return;
        const { scope, candidate } = snapshot;
        const preview = review.preview();
        const state = review.inspect(scope, candidate);
        const lines = integrationReport(review, scope, candidate);
        const pending =
          !state.sealed && state.current && !state.stopped && !review.missingSupport().length;
        const accept = () => {
          if (!pending || !visible()) return false;
          const now = read();
          if (
            !now ||
            !visible() ||
            !review.inspect(now.scope, now.candidate).current ||
            now.scope !== scope ||
            now.candidate !== candidate
          )
            return false;
          changed();
          return review.seal(owner, preview);
        };
        return { lines, visible, pending, accept, state };
      },
    };
  } catch {
    // A failed optional editor cannot disable the ordinary session.
    return undefined;
  }
}
export type IntegrationHost = NonNullable<ReturnType<typeof integrationHost>>;
