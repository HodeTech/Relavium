/**
 * `@relavium/shared` — Zod schemas + inferred types, the contract source of truth
 * for every Relavium package and surface.
 *
 * …and a small number of **platform-free primitives** every package needs and none
 * of them owns: canonical JSON (`canonical.ts`), media de-inlining (`media-deinline.ts`),
 * and the deadline scope (`deadline.ts`). Each states in its own header why it landed
 * here rather than beside its first caller; the shared test is that a second package
 * needed it and the alternative was a duplicate. They are held to the same
 * platform-free bar as the schemas — `tsconfig.purity.json` compiles this package
 * with no ambient Node/DOM types.
 *
 * Each schema is driven directly from its canonical reference contract under
 * `docs/reference/contracts/` (workflow / agent YAML, the run-event stream, config)
 * and `docs/reference/shared-core/`. The schemas are a **public API**: breaking a
 * field is a versioned `schema_version` event with a migration path, never a silent
 * change. The owned record parser shared by catalog and event admission
 * is public. The construction primitives in `common.ts` stay internal.
 */

export { preservingUnknownRecord } from './owned-record.js';
export * from './relavium-error.js';
export * from './bytes.js';
export * from './diagnostic-incident.js';
export * from './canonical.js';
export * from './auto-mode.js';
export * from './reviewer.js';
export * from './reviewer-checked.js';
export * from './chat-limits.js';
export * from './command-line.js';
export * from './deep-equal.js';
export * from './budget-authorization.js';
export * from './run-suspension.js';
export * from './run-history-errors.js';
export * from './json-schema-compiler.js';
export * from './ordering.js';
export * from './terminal-safe.js';
export * from './constants.js';
export * from './approval-decisions.js';
export * from './declared-env.js';
export * from './existing-ancestor.js';
export * from './content.js';
export * from './deadline.js';
export * from './media-deinline.js';
export * from './agent.js';
export * from './model-selection.js';
export * from './mcp-registration.js';
export {
  SESSION_CONTEXT_LIMITS,
  admitSessionData,
  SessionContextLiteralsSchema,
} from './session-context-data.js';
export type { SessionDataAdmission } from './session-context-data.js';
export * from './node.js';
export * from './edge.js';
export * from './workflow.js';
export * from './run-event.js';
export * from './session.js';
export * from './session-content.js';
export * from './ask-answer.js';
export * from './session-origin.js';
export * from './session-history.js';
export * from './run.js';
export * from './config.js';
export * from './notes.js';
export * from './fs-path-component.js';
export * from './glob.js';
export * from './skills.js';
export * from './usage-evidence.js';
export * from './usage-coverage.js';

export * from './usage-coverage-fold.js';
export * from './delegation.js';
export * from './review-plan.js';
export * from './release-review.js';
export * from './adaptive-workflow.js';

export {
  MAX_MEDIA_OBJECT_BYTES,
  MAX_MEDIA_INSPECTION_BYTES,
  MediaAdmissionError,
  canonicalMediaMimeType,
  mediaMimeTypesCompatible,
  admitMediaDescriptor,
  reconcileMediaDescriptors,
} from './media-admission.js';
export type { CanonicalMediaMimeType, MediaAdmissionErrorCode } from './media-admission.js';
export { createMediaVerifier } from './media-verifier.js';
export type { MediaVerifier } from './media-verifier.js';
export { collectMediaForAdmission } from './media-publication.js';
export { registerNativeMediaIterator, closeMediaIterator } from './media-iterator.js';

export {
  RetainedEffectEnvelopeSchema,
  decodeRetainedEffectEnvelope,
} from './retained-effect-envelope.js';
export type {
  RetainedEffectEnvelope,
  RetainedValuePresence,
  RetainedMappingPresence,
} from './retained-effect-envelope.js';
export {
  FORMAT_OR_DEFAULT_IGNORABLE_PATTERN,
  sanitizeModelBoundText,
  type ModelBoundResult,
  type TextFinding,
  type TextFindingKind,
} from './model-bound-text.js';

export {
  captureChatTitle,
  chatName,
  chatNameQuery,
  type ChatName,
  type ChatTitleSource,
  type LocalChatName,
} from './chat-name.js';
export {
  CHAT_TITLE_BYTES,
  CHAT_TITLE_OUTPUT_TOKENS,
  CHAT_TITLE_DEADLINE_MS,
  ChatTitleActivationSchema,
  ChatTitlePurposeSchema,
  TitleClaimSchema,
  type TitleClaim,
  combineTitleExcerpts,
  titleExcerpt,
  modelChatName,
  type ChatTitleActivation,
  type ChatTitlePurpose,
} from './chat-title.js';
export * from './review-exchange.js';
export * from './workflow-cases.js';
