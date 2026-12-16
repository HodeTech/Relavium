/**
 * The reviewer's model picker in `/settings`
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 9): the models of the
 * provider a chat is using that can be the reviewer, as a list the person filters and picks from.
 *
 * The reviewer reads the person's last messages and the command, so its model must belong to the provider the chat already talks to (no second
 * provider, no fallback): the list is therefore the models of THAT provider, never the whole catalog. A model that cannot be the reviewer stays in
 * the list, dim, with the same closed reason `/doctor` gives (ADR-0064 section 6: dimmed, never hidden). The cheap models come first, because the
 * reviewer is asked about every hard stop of an `auto` chat and a small, fast model is the better one for the job.
 *
 * Pure: the rows from the catalog entries and what the host knows. Every string a catalog or a provider wrote is scrubbed, as in the `/models` popup.
 */
import type { EndpointKind, ModelCatalogEntry } from '@relavium/llm';
import { REVIEWER_SESSION_MODEL, type LlmProviderId } from '@relavium/shared';

import {
  isLargeReviewerModel,
  REVIEWER_UNAVAILABLE_TEXT,
  validateReviewerModel,
} from '../chat/reviewer-model.js';
import type { PopupListRow } from './frame-model.js';
import { formatModelPrice } from './models-popup.js';
import { scrubPopupText } from './popup-text.js';

/** The id of the row that stands for `session` (a NUL no model id holds, so it is never mistaken for one). */
export const REVIEWER_SESSION_ROW = '\u0000session';
export const KEEP_REVIEWER_MODEL_ROW = '\u0000keep-reviewer';

export interface ReviewerModelPickerInput {
  /** The merged catalog as the `/models` popup reads it. */
  readonly entries: readonly ModelCatalogEntry[];
  /** The provider in play: the chat's, or the one new chats start on. */
  readonly provider: LlmProviderId;
  readonly endpointKind: EndpointKind | undefined;
  readonly reviewedRoute?: boolean;
  readonly boundSession?: boolean;
  /** The model the reviewer uses while `session` is chosen: the chat's, or the default of new chats. `undefined`: none is set. */
  readonly sessionModel: string | undefined;
  /** `[reviewer].model` as saved: `session` or a catalog id. */
  readonly configured: string;
  /** Whose model `session` means: this chat's, or the default of new chats. */
  readonly scope: 'chat' | 'home';
  /** What a person reads for a provider id (`OpenAI`, not `openai`). */
  readonly providerName: (provider: string) => string;
}

export interface ReviewerModelPicker {
  readonly rows: readonly PopupListRow[];
  /** The line above the rows. */
  readonly lead: string;
  /** The row the highlight starts on: what is saved now, so a bare `Enter` changes nothing. */
  readonly initialRow: string;
}

/** The value a row stands for in the file: `undefined` for the `session` row (the key is removed, which is the default), else the model id. */
export function reviewerModelOfRow(id: string): string | undefined {
  return id === REVIEWER_SESSION_ROW ? undefined : id;
}

const inputPrice = (entry: ModelCatalogEntry): number =>
  entry.pricing?.inputPerMtokMicrocents ?? Number.POSITIVE_INFINITY;

export function reviewerModelPicker(input: ReviewerModelPickerInput): ReviewerModelPicker {
  const { entries, provider, sessionModel, configured, scope } = input;
  const ofProvider = entries.filter((entry) => entry.provider === provider);
  // A key is the provider's, not a model's: only a provider with none is `no_key` for every one of its models.
  const keyed = !ofProvider.some((entry) => entry.unavailableReason === 'no-key');
  const judge = (modelId: string, session: string) =>
    validateReviewerModel({
      configured: modelId,
      session: { provider, model: session },
      endpointKind: input.endpointKind,
      reviewedRoute: input.reviewedRoute === true,
      ...(input.boundSession === true && sessionModel !== undefined
        ? { boundSession: { efforts: [] } }
        : {}),
      // Settings is the operator's own surface: whether THIS chat's model is the operator's is decided when the chat is built.
      origin: 'operator',
      hasKey: () => keyed,
    });
  const marked = configured === REVIEWER_SESSION_MODEL ? undefined : configured;

  const usable: PopupListRow[] = [];
  const unusable: PopupListRow[] = [];
  const sorted = [...ofProvider].sort(
    (left, right) =>
      inputPrice(left) - inputPrice(right) || left.modelId.localeCompare(right.modelId),
  );
  for (const entry of sorted) {
    const verdict = judge(entry.modelId, sessionModel ?? entry.modelId);
    const missing = verdict.ok
      ? entry.available
        ? undefined
        : 'not available on your key'
      : REVIEWER_UNAVAILABLE_TEXT[verdict.reason];
    const facts = [
      ...(entry.modelId === marked ? ['current'] : []),
      formatModelPrice(entry),
      ...(missing === undefined && isLargeReviewerModel(entry.modelId)
        ? ['large: costs more and answers slower']
        : []),
      ...(entry.deprecated ? ['deprecated'] : []),
    ];
    const row: PopupListRow = {
      id: entry.modelId,
      label: scrubPopupText(entry.modelId),
      detail: facts.join(' · '),
      match: scrubPopupText(entry.displayName),
      enterVerb: 'choose',
      ...(missing === undefined ? {} : { enabled: false, reason: missing }),
    };
    (missing === undefined ? usable : unusable).push(row);
  }

  const sessionVerdict =
    sessionModel === undefined ? undefined : judge(REVIEWER_SESSION_MODEL, sessionModel);
  const sessionFacts =
    sessionModel === undefined
      ? [scope === 'chat' ? 'this chat has no model set' : 'no default model is set']
      : [
          scope === 'chat' ? 'this chat’s model' : 'the model new chats start on',
          scrubPopupText(sessionModel),
          ...(sessionVerdict?.ok === false
            ? [`unavailable: ${REVIEWER_UNAVAILABLE_TEXT[sessionVerdict.reason]}`]
            : []),
        ];
  const session: PopupListRow = {
    id: REVIEWER_SESSION_ROW,
    label: 'Session model',
    detail: [...(marked === undefined ? ['current'] : []), ...sessionFacts].join(' · '),
    match: 'session default same model',
    enterVerb: 'choose',
  };

  const keepConfigured = marked !== undefined && !usable.some((row) => row.id === marked);
  const rows: PopupListRow[] = [session, ...usable];
  if (keepConfigured)
    rows.unshift({
      id: KEEP_REVIEWER_MODEL_ROW,
      label: 'Keep configured model',
      detail: `${scrubPopupText(marked)} · unavailable with this provider or key`,
      enterVerb: 'keep',
    });
  if (unusable.length > 0)
    rows.push(
      { id: 'unavailable-section', label: 'Cannot be the reviewer', section: true, enabled: false },
      ...unusable,
    );
  return {
    rows,
    lead: `${scrubPopupText(input.providerName(provider))} models · the reviewer reads your last messages through the same provider`,
    initialRow: keepConfigured ? KEEP_REVIEWER_MODEL_ROW : (marked ?? REVIEWER_SESSION_ROW),
  };
}
