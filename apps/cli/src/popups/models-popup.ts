/**
 * The `/models` popup ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1, §3, §5,
 * §6; [ADR-0064](../../../../docs/decisions/0064-live-model-catalog.md) §6, §10; [ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md);
 * MVP-11 §4.4, `popup-models-step1-80x24.png` and `popup-models-step2-80x24.png`): two steps, `Model` and `Effort & scope`.
 *
 * - **Model**: the merged catalog as a list, typed into to filter it, opened on the model in force so a bare `Enter` changes nothing. A row is
 *   the model's id, provider and context window, with the active choice marked `current`. Review shows pricing. After the models it can use, one row refreshes the list. A model this person cannot
 *   use is drawn dim under its own heading with why (ADR-0064 §6: dimmed, never hidden), and cannot be chosen. A line above the rows says how
 *   many there are and how fresh the list is, or that it is being refreshed, or which provider could not be refreshed (the refresh never
 *   blocks: ADR-0064 §5c).
 * - **Effort & scope**: a form: what the model is (one line), its reasoning tiers when it takes any (the same control as `/effort`), and in a
 *   chat where the choice applies (this chat, or the default of new chats). When this chat would move to another provider the form says what
 *   is sent there before `Enter` (ADR-0059, MVP-11 rule 13).
 *
 * Pure builders: the rows, the contents, the spec, the form and the words a choice announces. The state machine that answers the keys is
 * `models-session.ts`; neither is loaded until the person first opens a setting (`settings-port.ts`).
 *
 * **Every string a catalog, a provider or a model wrote is scrubbed** (`scrubPopupText`: secrets, control and bidirectional characters, host
 * glyphs, answer chords and key tokens), whether it is drawn, filtered on or announced: a live model id or display name is a provider's text.
 */

import { datedPinBase } from '@relavium/llm';
import type { ReasoningEffort } from '@relavium/shared';

import { effortRowLabel, effortTiersFor, projectEffortToRow } from '../chat/effort-notice.js';
import { MODEL_WITHOUT_TOOLS } from '../engine/native-tool-availability.js';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { formatAge, formatPricePair } from '../render/notation.js';
import type {
  PopupContent,
  PopupForm,
  PopupFormOption,
  PopupHeading,
  PopupListRow,
  PopupOrigin,
} from './frame-model.js';
import type { PopupFormValues, PopupSpec } from './popup-reducer.js';
import { modelViewFeatures } from './model-view-filters.js';
import { fitNotice, scrubPopupText } from './popup-text.js';
import type { DefaultModelSaveResult, ModelChoice } from './settings-port.js';

/** The two steps, by index. */
export const MODELS_STEP = {
  model: 0,
  scope: 1,
  alias: 2,
  filters: 3,
  details: 4,
  actions: 5,
} as const;
export const MODELS_TOOLS_ROW = '\u0000verified-tools';
export const MODELS_FILTER_ROW = '\u0000model-filters';

/**
 * The id of the list's own row that refreshes it: `Enter` on it asks every connected provider for its models now, whatever their age (the
 * picker's `Ctrl+R`; a row, because the popup host answers a letter or `Enter` and a letter is the filter's). A NUL no provider's model id
 * holds, so it is never a model.
 */
export const MODELS_REFRESH_ROW = '\u0000refresh';
export const MODELS_VIEW_ROW = '\u0000view';
export const MODEL_VIEWS = ['Models', 'Favorites', 'Hidden'] as const;
export type ModelListView = (typeof MODEL_VIEWS)[number];

/** The id of the heading row above the models this person cannot use (never an `Enter` answer: a heading is not `enabled`). */
const UNAVAILABLE_SECTION_ID = 'unavailable-section';

const CREDIT_UNVERIFIED = 'Credit billing unverified';

// ── the formatters the picker had ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * A model's price: `$in / $out per M` (the one per-million notation of `render/notation.ts`, every digit the price has) from the effective
 * (user or catalog) pricing. A missing rate leaves the token limit available. A binding policy still governs admission.
 */
export function formatModelPrice(entry: ModelPickerEntry, scrub = scrubPopupText): string {
  if (entry.creditVerificationRequired === true) return CREDIT_UNVERIFIED;
  if (entry.effectiveRateLabel !== undefined) return scrub(entry.effectiveRateLabel);
  if (!entry.priceKnown || entry.pricing === undefined)
    return 'Price unknown · token limits available';
  const { inputPerMtokMicrocents, outputPerMtokMicrocents } = entry.pricing;
  return formatPricePair(inputPerMtokMicrocents, outputPerMtokMicrocents);
}

/**
 * A compact context window (`200K ctx`, `1M ctx`, `1.5M ctx`), or `''` when it is unknown. A size is rounded ONCE, to the nearest thousand and,
 * from a million up, to the nearest tenth of a million: `999,500`, `1,000,000` and `1,048,576` all read `1M ctx` (a `1000K ctx` and a
 * `1.0M ctx` next to a `1M ctx` read as three sizes).
 */
export function formatContextWindow(tokens: number | undefined): string {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) return '';
  if (tokens < 1000) return `${String(tokens)} ctx`;
  const thousands = Math.round(tokens / 1000);
  if (thousands < 1000) return `${String(thousands)}K ctx`;
  const tenths = Math.round(tokens / 100_000);
  const rest = tenths % 10;
  return `${String(Math.floor(tenths / 10))}${rest === 0 ? '' : `.${String(rest)}`}M ctx`;
}

/**
 * The providers a refresh could not reach, as one secret-free line (ADR-0064 §8: a failure is visible and not fatal), or `undefined` when
 * none failed. Only the providers' names are joined (by `providerName`, `OpenAI` and not `openai`; ADR-0145 §8), never an error's text.
 */
export function partialFailureBanner(
  failedProviders: readonly string[],
  providerName: (id: string) => string,
): string | undefined {
  if (failedProviders.length === 0) return undefined;
  return `couldn't refresh ${failedProviders.map(providerName).join(', ')} — showing last-known models`;
}

// ── the first step ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the line above the rows says: the list as it is, a refresh in flight, or the providers the last refresh could not reach. */
export type CatalogStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'refreshing' }
  | { readonly kind: 'skipped'; readonly providers: readonly string[] }
  | {
      readonly kind: 'failed';
      readonly providers: readonly string[];
      readonly restartProviders?: readonly string[];
      readonly keyRepairProviders?: readonly string[];
      readonly retryProviders?: readonly string[];
      readonly unsupportedProviders?: readonly string[];
    };

function refreshRemedy(
  status: CatalogStatus,
  providerName: (id: string) => string,
): string | undefined {
  if (status.kind !== 'failed') return undefined;
  const actions = [
    {
      providers: status.keyRepairProviders ?? [],
      label: 'Check the saved API key under Providers on the Home',
    },
    { providers: status.restartProviders ?? [], label: 'Restart Relavium to refresh' },
    { providers: status.retryProviders ?? [], label: 'Refresh again' },
    {
      providers: status.unsupportedProviders ?? [],
      label: 'Unsupported endpoint, use another connection',
    },
  ];
  const details = actions
    .filter(({ providers }) => providers.length > 0)
    .map(({ providers, label }) => `${label} · ${providers.map(providerName).join(', ')}`);
  return details.length > 0 ? details.join(' | ') : undefined;
}

function refreshRecoveryDetail(
  status: CatalogStatus,
  providerName: (id: string) => string,
): string | undefined {
  const displayName = (id: string) => scrubPopupText(providerName(id));
  const remedy = refreshRemedy(status, displayName);
  if (remedy === undefined || status.kind !== 'failed') return undefined;
  const otherFailures = partialFailureBanner(status.providers, displayName);
  return otherFailures === undefined ? remedy : `${remedy} | ${otherFailures}`;
}

/** The catalog as the port reads it. */
export interface CatalogView {
  readonly entries: readonly ModelPickerEntry[];
  readonly refreshedAt: number | undefined;
}

export function modelRowId(entry: ModelPickerEntry): string {
  // Publication describes a named deployment. Legacy native preferences and
  // actions still target the default route, even when catalog wording changes.
  return '\u0000' + JSON.stringify([entry.provider, entry.routeId ?? 'default', entry.modelId]);
}

export function currentModelEntry(
  entries: readonly ModelPickerEntry[],
  current: string | undefined,
  provider?: string,
  deployment?: ModelChoice['deployment'],
): ModelPickerEntry | undefined {
  if (current === undefined) return undefined;
  const belongs = (entry: ModelPickerEntry): boolean =>
    (provider === undefined || entry.provider === provider) &&
    (deployment === undefined || entry.deployment?.routeKey === deployment.routeKey);
  const exact = entries.filter((entry) => entry.modelId === current && belongs(entry));
  if (exact.length > 1 && provider !== undefined && deployment === undefined) {
    // A native setting has no named deployment, even if its publication does.
    const native = exact.filter(
      (entry) => entry.nativeApi !== undefined && entry.routeId === undefined,
    );
    return native.length === 1 ? native[0] : undefined;
  }
  if (exact.length > 0) return exact.length === 1 ? exact[0] : undefined;
  const alias = datedPinBase(current);
  if (alias === undefined) return undefined;
  const pins = entries.filter(
    (entry) => entry.provider === 'anthropic' && entry.modelId === alias && belongs(entry),
  );
  return pins.length === 1 ? pins[0] : undefined;
}

/**
 * The row that stands for the model in force: its own id, or, for a dated pin the catalog collapsed onto its rolling alias (ADR-0064's
 * alias/pin dedup: one model, resolved by either id), the alias. `undefined` when neither is listed (or nothing is in force).
 */
export function markedCurrent(
  entries: readonly ModelPickerEntry[],
  current: string | undefined,
): string | undefined {
  return currentModelEntry(entries, current)?.modelId;
}

/** The provider of the model in force: what the host knows, else the provider of its row. `undefined`: neither says. */
export function currentProviderOf(
  entries: readonly ModelPickerEntry[],
  current: string | undefined,
  known: string | undefined,
): string | undefined {
  if (known !== undefined) return known;
  return currentModelEntry(entries, current)?.provider;
}

function rowFacts(entry: ModelPickerEntry, provider: string | undefined): string[] {
  const ctx = formatContextWindow(entry.unverifiedWindow ? undefined : entry.contextWindowTokens);
  const listed = formatContextWindow(
    entry.unverifiedWindow ? undefined : entry.catalogContextReference,
  );
  return [
    ...(provider ? [provider] : []),
    ctx || (listed ? '(catalog) ' + listed : 'Context unknown'),
    ...(entry.favorite === true ? ['favorite'] : []),
    ...(entry.toolRestriction === undefined
      ? []
      : [entry.toolRestriction === MODEL_WITHOUT_TOOLS ? 'No tool calls' : 'Tools need Responses']),
    ...(entry.deprecated ? ['deprecated'] : []),
  ];
}

/** Why a model this person cannot use is dim: its provider has no key (`no key for OpenAI`), or the key's own list does not have it. */
export function unavailableModelReason(
  entry: ModelPickerEntry,
  providerName: (id: string) => string,
  scrub = scrubPopupText,
): string {
  const provider = scrub(providerName(entry.provider));
  if (entry.toolRestriction === MODEL_WITHOUT_TOOLS)
    return entry.unavailableReason === 'no-key'
      ? `no key for ${provider} · no tool calls`
      : MODEL_WITHOUT_TOOLS;
  if (entry.toolRestriction !== undefined)
    return entry.unavailableReason === 'no-key'
      ? `no key for ${provider} · tools need Responses`
      : 'Tools need Responses · Chat Completions supports text only';
  if (entry.creditVerificationRequired === true)
    return `${provider} · credit tariff and usage verification required`;
  switch (entry.connectionStatus) {
    case 'review':
      return `${provider} · review the route`;
    case 'origin_conflict':
      return 'A private provider uses this catalog ID. Keep the private connection and register under a different ID.';
    case 'review_origin':
      return 'Review the previous registration in Providers before adopting the catalog connection.';
    case 'catalog_update':
      return 'Review the catalog update for this connection';
    case 'connect':
      return `${provider} · connect this route`;
    case 'disabled':
      return `${provider} · provider disabled`;
    case 'retired':
      return `${provider} · retired`;
    case 'unsupported':
      return `${provider} · unsupported for chat`;
    case 'listing_only':
      return `${provider} · listing only`;
    case 'price_required':
      return `${provider} · verify pricing for this connection`;
    case 'usd_rate_required':
      return 'This chat’s spending policy requires a verified USD rate';
    case 'streaming_required':
      return entry.metadataSource === 'published-catalog'
        ? 'Streaming support awaits catalog verification'
        : 'Review streaming support for this connection';
    case 'limits_required':
      return `${provider} · review token limits`;
  }
  return entry.unavailableReason === 'no-key'
    ? `no key for ${provider}`
    : `${provider} · unavailable on your key`;
}

/**
 * The rows of the catalog, in the catalog's own order (the models this person can use first, each group by name: ADR-0064 §6 and the 2.5.G
 * ruling): a model is its id (scrubbed) and its facts; then the row that refreshes the list ({@link MODELS_REFRESH_ROW}); the models that
 * cannot be used come after a heading that says how to get one, each dim with why. The model in force is marked `current` wherever it is. A
 * row's internal identity includes provider and route even for a native default. Filtering never changes that identity.
 */
const preparedRows = new WeakMap<
  ModelPickerEntry,
  { name: string; current: boolean; inspection: boolean; variant: string; row: PopupListRow }
>();

interface PickerStatus {
  readonly scope: 'home' | 'chat';
  readonly effort: ReasoningEffort | undefined;
}

// Keep these bounded to three rows even in the 66-column inline popup. The
// form itself always retains its separate, recipient-specific warning.
const SWITCH_EFFECT = [
  'Switch uses startup mode (may be Auto). Queue stays paused.',
  'Session approvals reset. Web, MCP and specialists are rechecked.',
  'May share partial history, sent files and short tool receipts.',
] as const;

function effectiveEffort(entry: ModelPickerEntry, effort: ReasoningEffort | undefined): string {
  return effort === undefined
    ? 'Provider default'
    : tierLabel(entry.modelId, effort, entry.effortTiers);
}

export function priceBasis(entry: ModelPickerEntry): string {
  if (entry.creditVerificationRequired === true) return CREDIT_UNVERIFIED;
  const source = entry.routePriceSource ?? entry.pricingSource;
  if (source === 'user') return 'operator';
  if (source === 'none') return 'unknown';
  return source;
}

export function supportOf(entry: ModelPickerEntry): string {
  const known = entry.connectionCapabilities;
  const toolSupport = () => {
    if (entry.toolRestriction !== undefined) return 'restricted';
    if (entry.toolAttempt) return 'unconfirmed';
    if (known?.tools === false) return 'unsupported';
    if (entry.toolsQualified === true) return 'verified';
    if (
      known?.tools === true ||
      (known === undefined && modelViewFeatures(entry).includes('tools'))
    )
      return 'declared';
    return 'unverified';
  };
  const tool = toolSupport();
  const streamSupport = () => {
    if (entry.streamAttempt) return 'unconfirmed';
    if (known?.streaming === true) return 'declared';
    if (known?.streaming === false) return 'unsupported';
    return 'unverified';
  };
  const stream = streamSupport();
  return 'Tools ' + tool + ' · Streaming ' + stream;
}

function selectionEffect(
  entry: ModelPickerEntry,
  isCurrent: boolean,
  status: PickerStatus | undefined,
) {
  if (!status || entry.hidden === true || !entry.available) return {};
  const switching =
    status.scope === 'chat' &&
    (!isCurrent || entry.nativeApi !== undefined || entry.deployment !== undefined);
  const scope = status.scope === 'chat' ? 'This chat' : 'New chats';
  const scopeDetails = () => {
    if (switching) return SWITCH_EFFECT;
    if (isCurrent) return [scope + ' · Effort · ' + effectiveEffort(entry, status.effort)];
    return [];
  };
  return {
    effect:
      supportOf(entry) +
      ' · ' +
      (entry.creditVerificationRequired ? CREDIT_UNVERIFIED : 'Price ' + priceBasis(entry)),
    effectDetails: scopeDetails(),
  };
}

export function modelRows(
  entries: readonly ModelPickerEntry[],
  current: string | undefined,
  providerName: (id: string) => string,
  currentProvider?: string,
  currentDeployment?: ModelChoice['deployment'],
  inspection = false,
  status?: PickerStatus,
): PopupListRow[] {
  const marked = currentModelEntry(entries, current, currentProvider, currentDeployment);
  // Scrub each distinct input leaf once. Different providers often serve
  // the same upstream IDs and expose identical controls and rates.
  const labels = new Map<string, string>();
  const scrub = (value: string) => {
    let label = labels.get(value);
    if (label === undefined) {
      label = scrubPopupText(value);
      labels.set(value, label);
    }
    return label;
  };
  const names = new Map<string, string>();
  const nameOf = (provider: string) => {
    let name = names.get(provider);
    if (name === undefined) {
      name = providerName(provider);
      names.set(provider, name);
    }
    return name;
  };
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const entry of entries) {
    const model = scrub(entry.modelId);
    const alias = entry.alias === undefined ? model : scrub(entry.alias);
    for (const label of alias === model ? [model] : [model, alias]) {
      if (seen.has(label)) repeated.add(label);
      seen.add(label);
    }
  }
  const prepare = (entry: ModelPickerEntry): PopupListRow => {
    const name = nameOf(entry.provider);
    const isCurrent = entry === marked;
    const label = scrub(entry.alias ?? entry.modelId);
    const model = scrub(entry.modelId);
    const qualify =
      repeated.has(label) ||
      repeated.has(model) ||
      (entry.routeId !== undefined && entry.routeId !== 'default');
    const variant =
      String(qualify) +
      '/' +
      (status?.scope ?? '') +
      '/' +
      (isCurrent ? (status?.effort ?? '') : '');
    const cached = preparedRows.get(entry);
    if (
      cached?.name === name &&
      cached.current === isCurrent &&
      cached.inspection === inspection &&
      cached.variant === variant
    )
      return cached.row;
    const reason = entry.available ? undefined : unavailableModelReason(entry, nameOf, scrub);
    const reference = scrub(entry.provider) + '/' + scrub(entry.modelId);
    const searchTerms = () =>
      [
        isCurrent ? 'current' : '',
        scrub(entry.displayName),
        reference,
        scrub(name),
        entry.routeId === undefined ? '' : scrub(entry.routeId),
      ].join(' ');
    const rowLabel = () => {
      if (!qualify) return label;
      return [
        scrub(entry.provider),
        ...(entry.routeId ? [scrub(entry.routeId)] : []),
        label === model ? model : label + ' · ' + model,
      ].join(' / ');
    };
    const row: PopupListRow = {
      id: modelRowId(entry),
      label: rowLabel(),
      enterVerb: entry.available && entry.hidden !== true ? 'review' : 'details',
      ...(isCurrent && (entry.available || inspection) ? { tag: 'current' } : {}),
      ...(inspection && reason !== undefined
        ? { effect: reason }
        : selectionEffect(entry, isCurrent, status)),
      detail: rowFacts(entry, qualify ? undefined : scrub(name)).join(' · '),
      match: searchTerms(),
      exactMatch: reference,
      ...(reason === undefined
        ? {}
        : { enabled: inspection, reason: (isCurrent ? 'current · ' : '') + reason }),
    };
    preparedRows.set(entry, { name, current: isCurrent, inspection, variant, row });
    return row;
  };
  const rows: PopupListRow[] = [];
  const unusable: PopupListRow[] = [];
  for (const entry of entries) (entry.available ? rows : unusable).push(prepare(entry));
  // Pinned: the row that refreshes the list stays reachable while a filter is typed (it was `Ctrl+R` on the picker this popup replaced).
  rows.push({
    id: MODELS_REFRESH_ROW,
    label: 'Refresh the list',
    detail: 'list account models · no model test',
    enterVerb: 'refresh',
    pinned: true,
  });
  if (unusable.length > 0)
    rows.push({
      id: UNAVAILABLE_SECTION_ID,
      label: 'Unavailable for chat',
      section: true,
      enabled: false,
    });
  for (const row of unusable) rows.push(row);
  return rows;
}

/** `1 model`, `12 models`. */
function counted(count: number, one: string): string {
  return `${String(count)} ${one}${count === 1 ? '' : 's'}`;
}

/** The line above the rows: how many models from how many providers and how fresh, a refresh in flight, or the providers it could not reach. */
export function catalogHeading(
  view: CatalogView,
  status: CatalogStatus,
  nowMs: number,
  providerName: (id: string) => string,
): PopupHeading {
  if (status.kind === 'failed') {
    const displayName = (id: string) => scrubPopupText(providerName(id));
    const banner = partialFailureBanner(status.providers, displayName);
    if (banner !== undefined) return { status: 'warning', statusWord: 'warning', text: banner };
  }
  const providers = new Set(view.entries.map((entry) => entry.provider)).size;
  const available = view.entries.filter((entry) => entry.available).length;
  const availability = available < view.entries.length ? `${available} available · ` : '';
  const size = `${availability}${counted(view.entries.length, 'model')} · ${counted(providers, 'provider')}`;
  if (status.kind === 'refreshing')
    return { status: 'running', statusWord: 'running', text: `${size} · refreshing…` };
  return view.refreshedAt === undefined
    ? {
        status: 'pending',
        statusWord: 'pending',
        text: `${size} · Account list not checked`,
      }
    : {
        status: 'completed',
        statusWord: 'completed',
        text: `${size} · Checked ${formatAge(nowMs - view.refreshedAt)}`,
      };
}

/** What the list says while the catalog is first read (an empty cache that a refresh is filling). */
export const MODELS_LOADING: PopupContent = { kind: 'loading', what: 'Reading the model list' };

/** The catalog has no model at all: what is empty, and what to do in the TUI (a provider is connected from the Home). */
export function modelsEmptyContent(): PopupContent {
  return {
    kind: 'empty',
    what: 'No models yet.',
    next: 'Connect a provider with /providers on the Home, then open /models again.',
  };
}

/** The catalog could not be read (a database fault): said by its kind, never its message. */
export const MODELS_READ_FAILED: PopupContent = {
  kind: 'error',
  what: 'Could not read the model catalog.',
  next: 'Close this and open /models again.',
};

/** What is in force could not be read (a configuration that does not parse): the popup offers nothing it could apply against it. */
export const MODELS_SETTINGS_FAILED: PopupContent = {
  kind: 'error',
  what: 'Could not read the chat settings.',
  next: 'Fix the configuration, then open /models again.',
};

/** The first step's content for the catalog as read: its rows under their heading, or the empty state. */
export function modelsListContent(
  view: CatalogView,
  current: string | undefined,
  status: CatalogStatus,
  nowMs: number,
  providerName: (id: string) => string,
  currentProvider?: string,
  currentDeployment?: ModelChoice['deployment'],
  preferenceView?: ModelListView,
  filterCount = 0,
  standalone = false,
  picker?: PickerStatus,
): PopupContent {
  const recovery = refreshRecoveryDetail(status, providerName);
  const accountHint =
    preferenceView === 'Models' && view.entries.length === 0 && filterCount === 0
      ? standalone
        ? 'Connect a provider from the Relavium Home.'
        : 'Connect a provider in /providers on the Home.'
      : undefined;
  const skipped =
    status.kind === 'skipped'
      ? `Account listing unavailable · ${status.providers.map((id) => scrubPopupText(providerName(id))).join(', ')}`
      : undefined;
  const failures =
    status.kind === 'failed'
      ? partialFailureBanner(status.providers, (id) => scrubPopupText(providerName(id)))
      : undefined;
  const lead = recovery ?? failures ?? skipped ?? accountHint;
  if (view.entries.length === 0 && preferenceView === undefined) {
    if (status.kind === 'refreshing') return MODELS_LOADING;
    if (status.kind !== 'failed') return modelsEmptyContent();
    const providers = status.providers.map((id) => scrubPopupText(providerName(id))).join(', ');
    return {
      kind: 'error',
      what: 'Could not refresh the model list.',
      next:
        recovery ??
        (providers
          ? 'Check the connection and retry · ' + providers
          : 'Check the connection and retry.'),
    };
  }
  const rows = modelRows(
    view.entries,
    current,
    providerName,
    currentProvider,
    currentDeployment,
    preferenceView !== undefined,
    picker,
  );
  if (preferenceView !== undefined) {
    const refresh = rows.findIndex(({ id }) => id === MODELS_REFRESH_ROW);
    if (refresh >= 0) rows.push(...rows.splice(refresh, 1));
    if (preferenceView === 'Models')
      rows.push({
        id: MODELS_TOOLS_ROW,
        label: 'Show models with verified tools',
        pinned: true,
      });
    rows.push(
      {
        id: MODELS_VIEW_ROW,
        label: 'Change view',
        detail: preferenceView,
        pinned: true,
      },
      {
        id: MODELS_FILTER_ROW,
        label: 'Filter models',
        detail: filterCount === 0 ? undefined : `${filterCount} active`,
        pinned: true,
      },
    );
  }
  const summary = catalogHeading(
    view,
    status.kind === 'failed' ? { kind: 'idle' } : status,
    nowMs,
    providerName,
  );
  return {
    kind: 'list',
    heading:
      status.kind === 'failed' ? { ...summary, status: 'warning', statusWord: 'warning' } : summary,
    ...(lead === undefined ? {} : { lead }),
    rows,
  };
}

// ── the second step ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the second step is built from: the model chosen, where the popup runs, and what is in force. */
export interface ScopeFacts {
  readonly entry: ModelPickerEntry;
  /** `chat`: a live chat (the radio, when the chat can save a default); `home`: the bare Home (the choice is the default of new chats). */
  readonly scope: 'chat' | 'home';
  /** The model in force, as its row is marked ({@link markedCurrent}). */
  readonly current: string | undefined;
  /** The provider of the model in force ({@link currentProviderOf}); `undefined`: unknown, and the warning says where the data goes anyway. */
  readonly currentProvider: string | undefined;
  readonly currentDeployment?: ModelChoice['deployment'];
  readonly reapplyConnection?: boolean;
  readonly canReconnect?: boolean;
  readonly projectDefault?: ModelRecipient;
  readonly projectInherits?: boolean;
  readonly nextDefault?: ModelRecipient;
  readonly defaultDeployment?: ModelChoice['deployment'];
  /**
   * The provider new chats start on today (the provider of the default model, not of this chat: a chat bound to another agent runs on a
   * provider that is not the default's); `undefined`: unknown, and the warning says where new chats go without saying where from.
   */
  readonly defaultProvider: string | undefined;
  readonly currentEffort: ReasoningEffort | undefined;
  /** A chat that can save the default (its port has a writer): the radio offers `New chats`. */
  readonly canSaveDefault: boolean;
  readonly keepCurrent?: boolean;
  readonly canSaveProject?: boolean;
  readonly canUseNext?: boolean;
  readonly providerName: (id: string) => string;
  readonly notesForThisChat?: boolean | undefined;
  readonly notesForNewChats?: boolean | undefined;
}

interface ModelRecipient {
  readonly provider: string | undefined;
  readonly deployment?: ModelChoice['deployment'];
}

/** The radio options, by id. */
export const SCOPE_KEEP = 'keep';
export const SCOPE_RECONNECT = 'reconnect';
export const SCOPE_THIS_CHAT = 'chat';
export const SCOPE_NEW_CHATS = 'new';
const SCOPE_PROJECT = 'project';
const SCOPE_NEXT = 'once';

/** One line that names the model chosen: its id, its size, its price and its provider. */
function summaryOf(entry: ModelPickerEntry, providerName: (id: string) => string): string {
  const ctx = formatContextWindow(entry.unverifiedWindow ? undefined : entry.contextWindowTokens);
  const facts = [
    ...(entry.streamAttempt || entry.toolAttempt
      ? [
          entry.toolAttempt && entry.streamAttempt
            ? 'Streaming and tools unconfirmed'
            : entry.streamAttempt
              ? 'Streaming unconfirmed'
              : 'Tools unconfirmed',
        ]
      : []),
    ...(entry.toolRestriction === undefined
      ? []
      : [entry.toolRestriction === MODEL_WITHOUT_TOOLS ? 'No tool calls' : 'Tools need Responses']),
    ...(ctx.length > 0 ? [ctx] : []),
    formatModelPrice(entry),
    ...(entry.routeId === undefined ? [scrubPopupText(providerName(entry.provider))] : []),
  ];
  const identity =
    entry.routeId === undefined
      ? scrubPopupText(entry.modelId)
      : [
          scrubPopupText(entry.provider),
          scrubPopupText(entry.routeId),
          scrubPopupText(entry.modelId),
        ].join(' / ');
  return identity + '  ' + facts.join(' · ');
}

/**
 * The tiers of the model chosen, as the `/effort` popup offers them (`effortTiersFor`: a tier the provider would refuse is no option; a budget
 * model's `medium` reads `on`), opened on the tier in force projected onto the option that represents it (the neutral `medium` when none is),
 * or `undefined` for a model that takes none.
 */
function tiersField(facts: ScopeFacts): PopupForm['tabs'] {
  const model = facts.entry.modelId;
  const tiers = facts.entry.effortTiers ?? effortTiersFor(model, facts.entry.provider);
  if (tiers.length === 0) return undefined;
  return {
    label: 'Reasoning effort · current · ' + (facts.currentEffort ?? 'Provider default'),
    verb: 'effort',
    options: tiers.map((tier) => ({
      id: tier,
      label: effortRowLabel(model, tier, tiers).label,
    })),
    // A provider that cannot use the current tier must not silently turn
    // reasoning off because `off` happens to be the first option.
    initial:
      (facts.entry.routeId === undefined
        ? projectEffortToRow(model, tiers, facts.currentEffort ?? 'medium')
        : tiers.find((tier) => tier === facts.currentEffort)) ??
      tiers.find((tier) => tier === 'medium') ??
      tiers.find((tier) => tier === 'high') ??
      tiers.find((tier) => tier !== 'off') ??
      'off',
  };
}

/**
 * The data-leaves line ([ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md), MVP-11 rule 13): said before `Enter`
 * when the chosen model's provider is not the one in force (and when the one in force is not known: it may not be). In a chat it is about
 * THIS conversation, which the reseat carries (the text you sent and the content-free tool receipts); on the Home it is about the chats to
 * come. The provider names are scrubbed.
 */
export function dataLeavesWarning(
  where: 'this-chat' | 'new-chats',
  from: string | undefined,
  to: string,
  providerName: (id: string) => string,
  sharesNotes = false,
  destination?: string,
): string | undefined {
  if (from === to && destination === undefined) return undefined;
  const target = scrubPopupText(providerName(to));
  const origin = from === undefined ? undefined : scrubPopupText(providerName(from));
  const move =
    where === 'this-chat'
      ? origin === undefined
        ? `This chat moves to ${target}.`
        : `This chat moves from ${origin} to ${target}.`
      : origin === undefined
        ? `New chats start on ${target}.`
        : `New chats move from ${origin} to ${target}.`;
  const data =
    where === 'this-chat' ? 'Your messages and short tool receipts' : 'Your messages in them';
  const recipient = destination === undefined ? target : scrubPopupText(destination);
  const heading = from === to ? '' : move + ' ';
  return `${heading}${data} are sent to ${recipient}.${sharesNotes ? ' Eligible project and global Notes may also be sent.' : ''}`;
}

/** What `This chat` does with the model chosen: switch to it, set its tier, or, for the model in force with no tier, nothing. */
function thisChatDetail(facts: ScopeFacts, hasTiers: boolean): string {
  if (facts.canReconnect)
    return hasTiers ? 'apply effort to this connection' : 'keep this connection';
  // A reseat resolves startup policy afresh (ADR-0059). Neither today's
  // live mode nor a global preference alone predicts that decision.
  if (!sameScopeModel(facts)) return 'startup mode may be Auto, approvals reset';
  if (facts.reapplyConnection === true) return 'connection update, startup mode may be Auto';
  return hasTiers
    ? 'applies the effort now; the conversation stays'
    : 'keeps this model; nothing changes';
}

function sameScopeModel(facts: ScopeFacts): boolean {
  return (
    facts.entry.modelId === facts.current &&
    facts.entry.provider === facts.currentProvider &&
    facts.entry.deployment?.routeKey === facts.currentDeployment?.routeKey
  );
}

/**
 * The second step's form (`popup-models-step2-80x24.png`): the summary line, the tiers when the model takes any, and in a chat the radio
 * (`This chat`, opened on when the provider is the one in force and `New chats` when it is not, which the chat offers when it can save a
 * default), with the data-leaves line on `This chat` when the provider changes; on the Home no radio, and the line about new chats as the form's own warning.
 */
export function scopeForm(facts: ScopeFacts): PopupForm {
  const tabs = tiersField(facts);
  const summary = summaryOf(facts.entry, facts.providerName);
  const changedDestination = (deployment: ModelChoice['deployment']): string | undefined =>
    facts.entry.deployment === undefined || deployment?.routeKey === facts.entry.deployment.routeKey
      ? undefined
      : (facts.entry.destination ?? facts.entry.deployment.route);
  const warningFor = (
    target: ModelRecipient = {
      provider: facts.defaultProvider,
      deployment: facts.defaultDeployment,
    },
  ) => {
    // The native reconnect form can have five options. Keep its warning on
    // one line at the inline floor, with the recipient and data still explicit.
    if (
      facts.canReconnect &&
      facts.entry.deployment === undefined &&
      target.provider !== facts.entry.provider
    ) {
      const recipient = scrubPopupText(facts.providerName(facts.entry.provider));
      return facts.notesForNewChats
        ? `New chats send messages and eligible Notes to ${recipient}.`
        : `New chats send messages to ${recipient}.`;
    }
    return dataLeavesWarning(
      'new-chats',
      target.provider,
      facts.entry.provider,
      facts.providerName,
      facts.notesForNewChats,
      changedDestination(target.deployment),
    );
  };
  const warnForFutureChats = warningFor();
  const projectWarning = facts.canSaveProject ? warningFor(facts.projectDefault) : undefined;
  const nextWarning = facts.canUseNext ? warningFor(facts.nextDefault) : undefined;
  const currentAccount =
    facts.scope === 'chat' &&
    !sameScopeModel(facts) &&
    facts.currentProvider === facts.entry.provider &&
    facts.entry.connectionRevision !== undefined &&
    changedDestination(facts.currentDeployment) === undefined;
  const reconnectWarning =
    facts.reapplyConnection || facts.canReconnect || currentAccount
      ? facts.notesForThisChat
        ? 'Shares chat, tool receipts and eligible Notes with this account.'
        : 'Shares chat and short tool receipts with the current account.'
      : undefined;
  // Another provider (or one not known to be the same), for this chat or, where the form can save the default, for the chats to come: the
  // form sends data elsewhere, so its `Enter` is guarded (`PopupForm.guarded`).
  const moves =
    reconnectWarning !== undefined ||
    projectWarning !== undefined ||
    nextWarning !== undefined ||
    facts.currentProvider !== facts.entry.provider ||
    changedDestination(facts.currentDeployment) !== undefined ||
    ((facts.scope === 'home' || facts.canSaveDefault) &&
      (facts.defaultProvider !== facts.entry.provider ||
        changedDestination(facts.defaultDeployment) !== undefined));
  const guarded = moves ? { guarded: true as const } : {};
  const additional: PopupFormOption[] = [
    ...(facts.canSaveProject === true
      ? [
          {
            id: SCOPE_PROJECT,
            label: 'This project',
            detail: facts.projectInherits
              ? 'override the inherited project default'
              : 'default for new chats in this project',
            warning: projectWarning,
          },
        ]
      : []),
    ...(facts.canUseNext === true
      ? [
          {
            id: SCOPE_NEXT,
            label: 'Next chat only',
            detail: 'leave saved defaults as they are',
            warning: nextWarning,
          },
        ]
      : []),
  ];
  const keep = facts.keepCurrent === true;
  if (facts.scope === 'home')
    return {
      kind: 'form',
      summary,
      tabs,
      warning: !keep && additional.length === 0 ? warnForFutureChats : undefined,
      ...(!keep && additional.length === 0
        ? {}
        : {
            radio: {
              label: 'Apply to',
              verb: 'scope',
              initial: keep ? SCOPE_KEEP : SCOPE_NEW_CHATS,
              options: [
                ...(keep
                  ? [
                      {
                        id: SCOPE_KEEP,
                        label: 'Keep current',
                        detail: 'leave all defaults unchanged',
                      },
                    ]
                  : []),
                {
                  id: SCOPE_NEW_CHATS,
                  label: 'New chats',
                  detail: 'operator default',
                  warning: warnForFutureChats,
                },
                ...additional,
              ],
            },
          }),
      ...guarded,
    };
  if (facts.canReconnect)
    additional.push({
      id: SCOPE_RECONNECT,
      label: 'Reconnect this chat',
      detail: 'may start in Auto, resets approvals',
      warning: reconnectWarning,
    });
  const thisChat: PopupFormOption = {
    id: SCOPE_THIS_CHAT,
    label: 'This chat',
    detail: thisChatDetail(facts, tabs !== undefined),
    warning: sameScopeModel(facts)
      ? facts.reapplyConnection
        ? reconnectWarning
        : undefined
      : (reconnectWarning ??
        dataLeavesWarning(
          'this-chat',
          facts.currentProvider,
          facts.entry.provider,
          facts.providerName,
          facts.notesForThisChat,
          changedDestination(facts.currentDeployment),
        )),
  };
  const newChats: PopupFormOption = {
    id: SCOPE_NEW_CHATS,
    label: 'New chats',
    detail: facts.canReconnect
      ? 'save as the operator default'
      : 'operator default, this chat stays',
    // The chats to come start on the other provider: said as the Home says it (it is the scope a provider change opens on).
    warning: warnForFutureChats,
  };
  const startupWarning = () => {
    if (facts.canSaveDefault) return undefined;
    if (additional.length === 0 && (!sameScopeModel(facts) || facts.reapplyConnection))
      return ['Startup mode may be Auto. Session approvals reset.', thisChat.warning]
        .filter(Boolean)
        .join(' ');
    return thisChat.warning;
  };
  return {
    kind: 'form',
    summary,
    tabs,
    radio:
      facts.canSaveDefault || additional.length > 0
        ? {
            label: 'Apply to',
            // Not the frame's `apply to` (`/mode`'s verb): with it this step's legend in a chat is 67 columns, one more than a popup at the floor
            // holds, and `[Ctrl+C] close` would be dropped there; with `scope` every key of it is named (`models-popup.test.ts` pins the width).
            verb: 'scope',
            // ADR-0148 §3: when the provider changes the scope is NOT pre-selected to "this chat" (the conversation would go to another provider on
            // an `Enter`): the default for new chats is, which sends no conversation anywhere. Within one provider the default is the chat.
            initial:
              facts.currentProvider === facts.entry.provider || !facts.canSaveDefault
                ? SCOPE_THIS_CHAT
                : SCOPE_NEW_CHATS,
            options: [thisChat, ...(facts.canSaveDefault ? [newChats] : []), ...additional],
          }
        : undefined,
    // A chat that cannot save a default has no radio: `Enter` applies to this chat, and the line about it is the form's own.
    warning: startupWarning(),
    ...guarded,
  };
}

/** The placeholder of the second step before a model is chosen (it is never drawn: the first step's `Enter` fills it before moving there). */
const SCOPE_PLACEHOLDER: PopupContent = {
  kind: 'empty',
  what: 'No model is chosen yet.',
  next: 'Choose one on the first step.',
};

/**
 * The popup's spec: the list, typed into to filter it, opened on the model in force (`initialRow`), `Enter` goes on to the second step (or,
 * on the refresh row, refreshes); the form, whose `Enter` applies (in a chat) or sets the default (on the Home). `Esc` steps back from the
 * second step and closes from the first; `Ctrl+C` closes.
 */
export function modelsSpec(
  origin: PopupOrigin,
  scope: 'chat' | 'home',
  content: PopupContent,
  initialRow: string | undefined,
  preferences = false,
  initialFilter?: string,
): PopupSpec {
  return {
    id: 'models',
    title: '/models',
    origin,
    steps: [
      {
        name: 'Model',
        content,
        enter: 'next',
        filter: true,
        initialRow,
        ...(initialFilter === undefined ? {} : { initialFilter }),
        legendKeep: ['Enter'],
      },
      {
        name: 'Effort & scope',
        content: SCOPE_PLACEHOLDER,
        enter: scope === 'home' ? 'set default' : 'apply',
        legendKeep: preferences ? ['Enter', 'm'] : ['Enter'],
      },
      ...(preferences
        ? [
            {
              name: 'Alias',
              content: { kind: 'report' as const, lines: [] },
              filter: true as const,
              textEntry: true as const,
              entryLabel: 'Alias',
              deliberateEnter: true as const,
              enter: 'save',
              legendKeep: ['Enter'],
            },
            {
              name: 'Filters',
              back: MODELS_STEP.model,
              content: { kind: 'list' as const, rows: [] },
              filter: true,
              enter: 'apply',
            },
            {
              name: 'Model details',
              back: MODELS_STEP.scope,
              content: { kind: 'report' as const, lines: [] },
            },
            {
              name: 'Model actions',
              back: MODELS_STEP.scope,
              content: { kind: 'list' as const, rows: [] },
              enter: 'open',
            },
          ]
        : []),
    ],
  };
}

/** What the form was answered with: the model chosen, and the tier when its tabs offered one. */
export function choiceOf(entry: ModelPickerEntry, values: PopupFormValues): ModelChoice {
  const tiers = entry.effortTiers ?? effortTiersFor(entry.modelId, entry.provider);
  const tier = tiers.find((candidate) => candidate === values.tab);
  return {
    modelId: entry.modelId,
    provider: entry.provider,
    ...(entry.deployment === undefined ? {} : { deployment: entry.deployment }),
    ...(tier === undefined ? {} : { reasoningEffort: tier }),
  };
}

/** Where the form applies: the radio's choice, or this chat in a chat with no radio, or the default on the Home. */
export function scopeOfValues(
  scope: 'chat' | 'home',
  values: PopupFormValues,
): 'this-chat' | 'new-chats' | 'project' | 'once' {
  if (values.radio === SCOPE_PROJECT) return 'project';
  if (values.radio === SCOPE_NEXT) return 'once';
  if (scope === 'home') return 'new-chats';
  return values.radio === SCOPE_NEW_CHATS ? 'new-chats' : 'this-chat';
}

// ── what a choice announces (the host's channel, at most 54 columns) ────────────────────────────────────────────────────────

/**
 * What saving the default of new chats says, by its result (`undefined`: the host is closing, and nothing is said): the model and where it
 * applies, or why it does not apply here, or why it was not saved. The id is scrubbed; a long id falls back to a shorter sentence, then is cut.
 */
export function defaultModelAnnouncement(
  modelId: string,
  result: DefaultModelSaveResult,
): string | undefined {
  const id = scrubPopupText(modelId);
  if (result.kind === 'refused') {
    switch (result.reason) {
      case 'changed':
        return 'Model or settings changed. Review /models again.';
      case 'symlink':
        return 'Default not saved: the config is a symbolic link';
      case 'failed':
        return 'The default model could not be saved';
      case 'cancelled':
        return 'Default model unchanged';
      case 'closing':
        return undefined;
    }
  }
  if (result.effect === 'overridden')
    return 'Saved as default; a project or workspace overrides it';
  if (result.effect === 'unknown') return 'Saved as default; the config could not be read back';
  if (result.durability === 'unconfirmed') return 'Default model saved; durability unconfirmed';
  return fitNotice(`Default model: ${id} · applies to new chats`, `Default for new chats: ${id}`);
}

/** What `Enter` says when it changed nothing in a chat: the model in force, chosen again with nothing else to set. */
export function alreadyOnAnnouncement(modelId: string): string {
  return fitNotice(`Already on ${scrubPopupText(modelId)}.`);
}

/** What `Enter` says on the Home when the model chosen, with its tier, is already the default of new chats: nothing is written. */
export function alreadyDefaultAnnouncement(modelId: string): string {
  return fitNotice(`Already the default: ${scrubPopupText(modelId)}`);
}

/** The label of `tier` for `modelId` (`on` for a budget model's `medium`), for the tier announcement of `/effort` (`effortAnnouncement`). */
export function tierLabel(
  modelId: string,
  tier: ReasoningEffort,
  tiers?: readonly ReasoningEffort[],
): string {
  return effortRowLabel(modelId, tier, tiers).label;
}
