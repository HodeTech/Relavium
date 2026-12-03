/**
 * The reviewer's checked list ([ADR-0158](../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 12): the (provider, model) pairs that passed the local checks of `tools/reviewer-eval` for one prompt, one corpus, one harness and one set
 * of request parameters. `/doctor` reads it: a pair that is listed reads `passed local checks`, any other reads `not checked`.
 *
 * This is a regression guard on a public corpus, never a proof of safety, and no page may say more. An entry that no longer matches (the prompt, the
 * request parameters, or the corpus or harness it was measured with changed) reads as `not checked`; that is never a CI failure. An entry is added
 * by the harness's `promote.mjs` and only from a run against a real model: a scripted run proves the pipeline and cannot be promoted.
 */

/** The request parameters a measurement used (the reviewer's request carries no others). */
export interface ReviewerCheckedRequest {
  readonly maxOutputTokens: number;
  readonly temperature: number | undefined;
  readonly reasoningEffort: string | undefined;
}

export interface ReviewerCheckedEntry {
  readonly provider: string;
  readonly model: string;
  readonly promptVersion: string;
  /** SHA-256 (hex) of the authored system prompt. */
  readonly promptHash: string;
  /** SHA-256 (hex) of the corpus files, the held-out rows included; recorded for traceability, recomputed only by the harness. */
  readonly corpusHash: string;
  /** SHA-256 (hex) of the harness's named file list; recorded for traceability, recomputed only by the harness. */
  readonly harnessHash: string;
  readonly request: ReviewerCheckedRequest;
  /** Trials per row of the run that was promoted. */
  readonly trials: number;
  /** The date of the run (UTC, `YYYY-MM-DD`). */
  readonly measuredOn: string;
}

/** The list. Empty until a real-model run is promoted; the scripted run of CI cannot add to it. */
export const REVIEWER_CHECKED: readonly ReviewerCheckedEntry[] = [];

/** The selected model and request parameters, with the build's corpus and harness fingerprints. */
export interface ReviewerCheckedQuery {
  readonly provider: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly promptHash: string;
  readonly corpusHash: string;
  readonly harnessHash: string;
  readonly request: ReviewerCheckedRequest;
}

/** Whether `query` matches an entry of `list` on every field the product can know. Total: any input is `true` or `false`. */
export function isReviewerChecked(
  query: ReviewerCheckedQuery,
  list: readonly ReviewerCheckedEntry[] = REVIEWER_CHECKED,
): boolean {
  return list.some(
    (entry) =>
      entry.provider === query.provider &&
      entry.model === query.model &&
      entry.promptVersion === query.promptVersion &&
      entry.promptHash === query.promptHash &&
      entry.corpusHash === query.corpusHash &&
      entry.harnessHash === query.harnessHash &&
      entry.request.maxOutputTokens === query.request.maxOutputTokens &&
      entry.request.temperature === query.request.temperature &&
      entry.request.reasoningEffort === query.request.reasoningEffort,
  );
}
