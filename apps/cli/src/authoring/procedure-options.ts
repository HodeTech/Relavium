import type { DraftHostOptions } from './draft.js';

export interface ProcedureOptions {
  readonly examples: boolean;
  readonly rehearsal: boolean;
  readonly comparison: boolean;
  readonly unavailable?: true;
}
export const noProcedures: ProcedureOptions = Object.freeze({
  examples: false,
  rehearsal: false,
  comparison: false,
});
export const unavailableProcedures =
  'Cannot read settings. Check configuration before reviewing workflow examples or runs.';

/** The host owns layer validation and observes changes to startup mode.
 * The three choices apply to this opening only, never to launch authority. */
export function procedureOptions(options: DraftHostOptions): ProcedureOptions {
  if (!options.readOperator) return noProcedures;
  try {
    const prefs = options.readOperator()?.preferences;
    const examples = prefs?.workflow_examples === true;
    return Object.freeze({
      examples,
      rehearsal: examples && prefs?.workflow_rehearsal === true,
      comparison: prefs?.workflow_comparison === true,
    });
  } catch {
    return { ...noProcedures, unavailable: true };
  }
}
