/**
 * The reviewer's pure modules ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 11).
 *
 * They live in `@relavium/core` so the contributor harness (`tools/reviewer-eval`) runs the code that ships and not a copy of it. None of them
 * imports a platform module, a provider or a clock: the host supplies every fact and every source of randomness.
 */
export {
  REVIEWER_EXAMPLE_TOKEN,
  REVIEWER_PROMPT_EXAMPLES,
  REVIEWER_SYSTEM_PROMPT,
  type ReviewerPromptExample,
} from './prompt.js';
export {
  extractReplyText,
  isEchoOfFrame,
  parseReviewerReply,
  readReviewerResponse,
  type ReviewerInvalid,
  type ReviewerParse,
  type ReviewerResponse,
} from './parser.js';
export {
  buildReviewerFrame,
  cutKeepingEnd,
  selectTypedWindow,
  type ReviewerFrame,
  type ReviewerFrameInput,
  type ReviewerTokenSource,
  type TypedSubmission,
} from './frame.js';
export { isFitToJudge, type FitInput, type FitReason, type FitVerdict } from './fit.js';
export {
  postVerdictHolds,
  reviewerGate,
  type ClassifiedStop,
  type PostVerdictFacts,
  type ReviewerGateInput,
  type ReviewerGateResult,
} from './gate.js';
export {
  reviewerRequestParams,
  type ReviewerModelFacts,
  type ReviewerRequestParams,
  type ReviewerRequestResult,
} from './request.js';
