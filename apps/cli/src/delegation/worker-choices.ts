import { requiresVerifiedChatPricing } from '../config/resolve.js';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CATALOG_SNAPSHOT, catalogModel, catalogPricing, type ProviderId } from '@relavium/llm';
import {
  effortTiersFor,
  effortMappings,
  reasoningFacts,
  reasoningLabel,
  type ReasoningFacts,
} from '../chat/effort-notice.js';
import {
  byCodeUnit,
  type WorkerChoice,
  type ModelInquiry,
  type ReasoningEffort,
  isBuiltInLlmProviderId,
} from '@relavium/shared';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { ModelCatalogPort } from '../engine/model-catalog-port.js';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { displayText } from './worker-assignment.js';
import { formatPricePair, pricePhrase, purposeLabel } from '../render/notation.js';

export type ModelPermission = 'discover' | 'task' | 'chat';
export type ModelPurpose = ModelInquiry['purpose'];
/** Match the policy at dispatch. Inline workflows enforce their parent
 * threshold even when the conversational budget is warning-only. */
export function choiceRequiresPricing(
  purpose: ModelPurpose,
  strictCostCap: boolean,
  limits:
    | {
        readonly parentCostWarn?: boolean;
        readonly parentMaxCostMicrocents: number | undefined;
        readonly childMaxCostMicrocents?: number | undefined;
      }
    | undefined,
) {
  if (purpose === 'workflow' || purpose === 'synthesis')
    return requiresVerifiedChatPricing({
      strictCostCap,
      maxCostMicrocents: limits?.parentMaxCostMicrocents,
    });
  return (
    strictCostCap ||
    (limits?.childMaxCostMicrocents ?? 0) > 0 ||
    (!limits?.parentCostWarn && (limits?.parentMaxCostMicrocents ?? 0) > 0)
  );
}
export interface LocalChoice {
  readonly title: string;
  readonly connection: string;
  readonly facts: string;
  readonly efforts?: readonly ReasoningEffort[];
  readonly reason?: string;
}
export interface ChoiceReview {
  readonly purpose: ModelPurpose;
  readonly options: readonly LocalChoice[];
  readonly idle?: boolean;
  readonly prepare?: (indices: readonly number[]) => Promise<boolean>;
  readonly decision: (
    indices: readonly number[],
    permission: ModelPermission,
    effort?: ReasoningEffort,
  ) => void;
}
export interface ChoiceActions {
  readonly inspect: () => readonly { title: string; details: string; withdraw: () => boolean }[];
  readonly review: (purpose: ModelPurpose) => Promise<void>;
}
export type ReviewModels = (review: ChoiceReview, signal: AbortSignal) => Promise<boolean>;

interface Inventory {
  readonly notify?: (message: string) => void;
  readonly catalog: Pick<
    ModelCatalogPort,
    'load' | 'captureWorkerAccount' | 'captureConnection' | 'endpointKind' | 'endpointContext'
  >;
  readonly parent: {
    readonly model: string;
    readonly provider: ProviderId;
    readonly deployment?: ReviewedModelDeployment;
  };
  readonly review: ReviewModels;
  readonly capped: (purpose: ModelPurpose) => boolean;
  readonly current: () => boolean;
  readonly mode: () => string;
  readonly prepareParent?: (signal: AbortSignal) => Promise<boolean>;
  readonly parentCurrent: () => boolean;
}
interface Grant {
  readonly key: string;
  readonly scope: ModelPermission;
  readonly effort?: ReasoningEffort;
  readonly purpose: ModelPurpose;
  readonly entry: ModelPickerEntry;
  readonly current: (entries?: InventoryPage) => boolean;
  turn?: object;
  owner?: object;
  borrowers?: Set<object>;
  revoked?: boolean;
  expired?: true;
  closed?: boolean;
}
// A single synchronous status projection may touch every worker. Reuse
// the local catalog only inside that projection. Never retain a page
// across a wait, a mutation, a credential check or a provider request.
function identity(entry: ModelPickerEntry) {
  return JSON.stringify([entry.provider, entry.modelId, entry.deployment?.route, entry.routeId]);
}
type Capture = () => boolean;
export type ConnectionCaptures = Map<string, Capture | undefined>;
// Ranking and observation times do not change a reviewed model. Keep
// all other fields in the comparison, including future capabilities.
function sameChoice(before: ModelPickerEntry, after: ModelPickerEntry) {
  if (
    before.hidden === after.hidden &&
    before.favorite === after.favorite &&
    before.lastSelectedAt === after.lastSelectedAt &&
    before.observedAt === after.observedAt
  )
    return isDeepStrictEqual(before, after);
  const effective = (entry: ModelPickerEntry) => ({
    ...entry,
    // A first preference write materializes the default visibility.
    hidden: entry.hidden === true,
    favorite: undefined,
    lastSelectedAt: undefined,
    observedAt: undefined,
  });
  return isDeepStrictEqual(effective(before), effective(after));
}
class InventoryPage {
  readonly #rows = new Map<string, ModelPickerEntry[]>();
  readonly #checked = new Map<Capture, boolean>();
  constructor(readonly entries: readonly ModelPickerEntry[]) {
    for (const entry of entries) {
      const key = identity(entry);
      const bucket = this.#rows.get(key);
      if (bucket) bucket.push(entry);
      else this.#rows.set(key, [entry]);
    }
  }
  #live: boolean | undefined;
  live(host: Inventory) {
    this.#live ??= host.current() && host.parentCurrent();
    return this.#live;
  }
  current(capture: Capture) {
    let current = this.#checked.get(capture);
    if (current === undefined) {
      current = capture();
      this.#checked.set(capture, current);
    }
    return current;
  }
  matches(entry: ModelPickerEntry, capture: Capture) {
    const rows = this.#rows.get(identity(entry));
    return this.current(capture) && rows?.length === 1 && !!rows[0] && sameChoice(entry, rows[0]);
  }
}
type CatalogRead = Map<Inventory, InventoryPage>;
const projections = new WeakMap<object, CatalogRead>();
function snapshot(check: object) {
  const cached = projections.get(check);
  if (cached) return cached;
  const pages: CatalogRead = new Map();
  projections.set(check, pages);
  projections.set(pages, pages);
  return pages;
}
export function inspectRoutes(check: object = {}) {
  const pages = snapshot(check);
  const inspect = (route: WorkerRoute) => route.inspect(pages);
  projections.set(inspect, pages);
  return inspect;
}

export interface WorkerRoute {
  readonly parallelToolCalls?: true;
  readonly reasoningFacts: ReasoningFacts;
  readonly recipient: string;
  readonly inspect: (pages: CatalogRead) => boolean;
  readonly model: string;
  readonly provider: ProviderId;
  readonly deployment?: ReviewedModelDeployment;
  readonly effort?: ReasoningEffort;
  readonly scope: 'inherited' | 'task' | 'chat';
  readonly valid: () => boolean;
  readonly returns: (check?: object) => boolean;
  readonly unchanged: (page: InventoryPage) => boolean;
  readonly owner: object;
  readonly releaseReturn: () => void;
  readonly receivesFacts: (source: string, check?: object) => boolean;
  readonly releaseClaim: () => void;
  readonly finish: () => void;
  readonly revoke: (stop: () => void) => () => void;
}

const refuse = (reason: string) => ({ status: 'refused' as const, reason });
const opaque = () => 'choice-' + randomBytes(16).toString('hex');
const pageSize = 6;
function safeLabel(text: string) {
  return (
    text.length <= 160 &&
    /^[a-z0-9][a-z0-9_ .+():/-]*$/iu.test(text) &&
    !text.includes('://') &&
    !text.includes('..') &&
    !containsCredentialText(text) &&
    displayText(text) === text
  );
}
function efforts(entry: ModelPickerEntry) {
  if (entry.connectionCapabilities?.reasoning === false) return [];
  const rows = entry.deployment ? [] : effortTiersFor(entry.modelId, entry.provider);
  if (rows.length)
    return rows.filter((tier) => !entry.effortTiers || entry.effortTiers.includes(tier));
  return entry.effortTiers ?? [];
}

function rates(entry: ModelPickerEntry) {
  const price = entry.pricing;
  if (entry.priceKind === 'no-charge') return { kind: 'no-charge' as const };
  const schedule = entry.schedule;
  if (entry.priceKnown && schedule && entry.priceKind !== 'unpriced') {
    if (schedule.unit !== 'USD') return { kind: 'non-USD' as const };
    const amount = (meter: string) => schedule.rates.find((rate) => rate.meter === meter)?.amount;
    return {
      kind: 'metered' as const,
      unit: 'USD per million tokens',
      input: amount('input_tokens') ?? 'unknown',
      output: amount('output_tokens') ?? 'unknown',
      cacheRead: amount('cache_read_tokens'),
      cacheWrite: amount('cache_write_tokens'),
      reasoning: amount('reasoning_tokens'),
      perRequest: amount('requests'),
      tiered: schedule.contextTiers.length > 0,
      ...(schedule.timeRules?.length
        ? { timeMultipliers: [...new Set(schedule.timeRules.map((rule) => rule.multiplier))] }
        : {}),
      ...(schedule.contextTiers.length || schedule.timeRules?.length
        ? { baseRatesOnly: true }
        : {}),
    };
  }
  if (!price || !entry.priceKnown || entry.priceKind === 'unpriced')
    return { kind: 'unknown' as const };
  return {
    kind: 'metered' as const,
    unit: 'USD microcents per million tokens',
    input: price.inputPerMtokMicrocents,
    output: price.outputPerMtokMicrocents,
    cacheRead: price.cachedInputPerMtokMicrocents,
    cacheWrite: price.cacheWritePerMtokMicrocents,
    tiered: !!price.contextTiers?.length,
    ...(price.contextTiers?.length ? { baseRatesOnly: true } : {}),
  };
}
function connectionProblem(entry: ModelPickerEntry) {
  if (!safeLabel(entry.modelId)) return 'No shareable model label. Review Models.';
  if (entry.lifecycle === 'retired' || entry.connectionStatus === 'retired')
    return 'Retired. Select another model.';
  if (!entry.available || entry.connectionStatus || entry.creditVerificationRequired)
    return 'Unavailable. Review this connection in Models.';
  if (
    !isBuiltInLlmProviderId(entry.provider) &&
    (!entry.deployment ||
      entry.provider !== entry.deployment.provider ||
      entry.modelId !== entry.deployment.model)
  )
    return 'No exact deployment. Review Models.';
  return undefined;
}
const boundedAttempt = 'bounded attempt';
function toolCapability(entry: ModelPickerEntry) {
  if (
    entry.toolRestriction ||
    entry.connectionCapabilities?.tools === false ||
    entry.toolsQualified === false
  )
    return 'unavailable';
  if (entry.toolAttempt) return boundedAttempt;
  return entry.toolsQualified || entry.connectionCapabilities?.tools ? 'qualified' : 'check at use';
}

function reason(
  entry: ModelPickerEntry,
  query: ModelInquiry,
  capped: boolean,
  exactParent: boolean,
) {
  const connection = connectionProblem(entry);
  if (connection) return connection;
  if (
    query.purpose === 'worker' &&
    !exactParent &&
    (entry.independentAttempt || entry.streamAttempt || (query.tools && entry.toolAttempt))
  )
    return 'Requires the current chat connection or a workflow. Select a qualified specialist.';
  if (entry.connectionCapabilities?.streaming === false) return 'Streaming unavailable.';
  if (
    query.tools &&
    (entry.connectionCapabilities?.tools === false ||
      entry.toolRestriction ||
      entry.toolsQualified === false)
  )
    return 'Tools unavailable. Choose a tool-free task or another model.';
  if (query.effort && !efforts(entry).includes(query.effort))
    return 'Requested effort unavailable. Choose another model or ask to search without the effort filter.';
  if (
    capped &&
    !(
      entry.verifiedUsd ??
      (entry.priceKnown && rates(entry).kind !== 'unknown' && rates(entry).kind !== 'non-USD')
    )
  )
    return 'No verified rate for this spending cap.';
  if (
    query.inputTokens &&
    entry.contextWindowTokens &&
    query.inputTokens >= entry.contextWindowTokens
  )
    return 'Input estimate leaves no room for a reply.';
  return undefined;
}
function describe(entry: ModelPickerEntry) {
  return {
    provider: isBuiltInLlmProviderId(entry.provider) ? entry.provider : 'Connected model',
    model: entry.modelId,
    ...reasoningFacts(entry.modelId, entry.provider, entry),
    efforts: efforts(entry),
    adapterAliases:
      entry.connectionCapabilities?.reasoning === false
        ? []
        : effortMappings(entry.modelId, entry.provider),
    path: 'text input and text output only',
    streaming: entry.streamAttempt
      ? boundedAttempt
      : (entry.connectionCapabilities?.streaming ?? 'unknown'),
    capacity: entry.independentAttempt ? boundedAttempt : 'check at use',
    tools: toolCapability(entry),
    contextTokens: entry.contextWindowTokens ?? 'unknown',
    outputTokens: entry.maxOutputTokens ?? 'unknown',
    cache: entry.promptCacheSupported ?? 'unknown',
    pricing: rates(entry),
    health: 'not probed',
  };
}
function localCost(rate: ReturnType<typeof rates>) {
  if (rate.kind === 'unknown') return 'Price unknown';
  if (rate.kind === 'non-USD') return 'Non-USD tariff';
  if (rate.kind === 'no-charge') return 'No charge';
  // Native tariffs use integer microcents. Preserve decimal schedules
  // exactly, including missing meters, without converting through float.
  const price = (amount: string) => (amount === 'unknown' ? 'unknown' : pricePhrase(amount));
  const tokens =
    typeof rate.input === 'number' && typeof rate.output === 'number'
      ? 'Input / output ' + formatPricePair(rate.input, rate.output)
      : 'Input ' + price(String(rate.input)) + ' / output ' + price(String(rate.output));
  return [
    tokens,
    ...(rate.tiered ? ['base rates, context tiers apply'] : []),
    ...('timeMultipliers' in rate && rate.timeMultipliers?.length
      ? ['base rates, time multipliers ' + rate.timeMultipliers.join(', ')]
      : []),
    ...('perRequest' in rate && rate.perRequest ? ['$' + rate.perRequest + ' per request'] : []),
  ].join(' · ');
}
function local(entry: ModelPickerEntry, issue: string | undefined): LocalChoice {
  const facts = describe(entry);
  return {
    title: safeLabel(entry.modelId) ? entry.modelId : 'Model withheld',
    connection: displayText(
      [entry.provider, entry.routeId ?? entry.deployment?.route, entry.alias, entry.destination]
        .filter(Boolean)
        .join(' · '),
    ),
    efforts: facts.efforts,
    facts: [
      'Tools · ' + facts.tools,
      reasoningLabel(facts),
      facts.efforts.join(', ') || 'Default effort',
      ...facts.adapterAliases,
      localCost(facts.pricing),
      'Context ' + String(facts.contextTokens),
      'Output ' + String(facts.outputTokens),
    ].join(' · '),
    ...(issue ? { reason: issue } : {}),
  };
}

interface ReviewOption {
  readonly entry: ModelPickerEntry;
  readonly local: LocalChoice;
  readonly witness: ((page?: InventoryPage) => boolean) | undefined;
}
interface ReviewDecision {
  indices: readonly number[];
  permission: ModelPermission;
  effort?: ReasoningEffort;
}

/** One owner per interactive root. Loading is strictly local, with no refresh
 * or generation. Connection witnesses remain in this object. Each grant
 * binds a concrete entry even for two accounts showing the same label. */

export class WorkerChoices {
  readonly #host: Inventory;
  readonly #grants = new Map<string, Grant>();
  readonly #stops = new Map<() => void, Grant | undefined>();
  // Local labels only. Do not retain the session or put assignment
  // identities in the model-facing choices. A task claim lasts through
  // one assignment and its return. A renewal owns a separate decision.
  readonly #assignments = new WeakMap<object, string>();
  readonly #aliases = new Map<string, Grant>();
  readonly #watchers = new Set<(inspect: ReturnType<typeof inspectRoutes>) => void>();

  #mode: string;
  observeMode() {
    const next = this.#host.mode();
    if (this.#mode === next) return;
    this.#mode = next;
    this.#epoch++;
    for (const grant of this.#grants.values()) grant.expired = true;
    this.#review?.abort();
    this.#pages.clear();
  }
  #turn: object | undefined;
  // An isolated drafting action consumes a submission but has no model
  // choice turn of its own. Never make idle choices usable in that path.
  consumeIdle() {
    for (const grant of this.#grants.values())
      if (grant.scope === 'task' && !grant.turn && !grant.owner) this.#remove(grant);
  }
  beginTurn(turn: object) {
    this.#turn = turn;
    for (const grant of this.#grants.values())
      if (grant.scope === 'task' && !grant.turn) grant.turn = turn;
    return () => {
      if (this.#turn !== turn) return;
      this.#turn = undefined;
      for (const grant of this.#grants.values())
        if (grant.turn === turn && !grant.owner) {
          grant.closed = true;
          this.#retire(grant);
        }
    };
  }
  readonly #pages = new Map<string, string>();
  #epoch = 0;
  #closed = false;
  #review: AbortController | undefined;
  readonly #declined = new WeakSet<object>();
  constructor(host: Inventory) {
    this.#host = host;
    this.#mode = host.mode();
  }
  #load(witness?: ModelPickerEntry) {
    // Narrow only a pinned, shipped model on the native parent. Its
    // price is anchored to the provider. Discovery, shared pages and
    // other routes still require their full connected inventory.
    const catalog = this.#host.catalog;
    const page =
      witness &&
      !witness.deployment &&
      this.#parent(witness) &&
      isBuiltInLlmProviderId(witness.provider) &&
      Object.hasOwn(CATALOG_SNAPSHOT, witness.modelId) &&
      CATALOG_SNAPSHOT[witness.modelId]?.provider === witness.provider &&
      catalogModel(witness.modelId)?.provider === witness.provider
        ? catalog.load('connected', witness.provider)
        : catalog.load('connected');
    // A single witness compares one identity. Keep all its duplicates
    // for ambiguity detection, and leave discovery pages untouched.
    const target = witness && identity(witness);
    return page.entries
      .filter((entry) => !entry.hidden && (target === undefined || identity(entry) === target))
      .map((picker) => {
        // Worker grants compare the operational facts, never picker-only labels.
        const entry = { ...picker };
        delete entry.catalogContextReference;
        delete entry.unverifiedWindow;
        if (!isBuiltInLlmProviderId(entry.provider)) return entry;
        const kind = this.#host.catalog.endpointKind?.(entry.provider);
        if (!kind) return entry;
        const selectedPrice = () => {
          if (entry.pricingSource === 'user') return entry.pricing;
          return kind === 'official' ? catalogPricing(entry.modelId) : undefined;
        };
        const price = selectedPrice();
        const metered = price?.provider === entry.provider;
        delete entry.pricing;
        delete entry.schedule;
        return {
          ...entry,
          nativeEndpoint: kind,
          // Use the same native billing authority as the child governor.
          ...(metered ? { pricing: price } : {}),
          priceKnown: metered,
          priceKind: metered ? ('metered' as const) : ('unpriced' as const),
          verifiedUsd: metered,
          destination:
            kind === 'custom'
              ? 'Custom · ' + (this.#host.catalog.endpointContext?.(entry.provider) ?? 'Unverified')
              : 'Official',
        };
      })
      .sort(
        (a, b) =>
          byCodeUnit(a.modelId, b.modelId) ||
          byCodeUnit(a.provider, b.provider) ||
          byCodeUnit(a.routeId ?? '', b.routeId ?? ''),
      );
  }
  #parent(entry: ModelPickerEntry, parent = this.#host.parent) {
    return (
      entry.provider === parent.provider &&
      entry.modelId === parent.model &&
      isDeepStrictEqual(entry.deployment, parent.deployment)
    );
  }
  #capture(
    captures: ConnectionCaptures,
    provider: ProviderId,
    deployment?: ReviewedModelDeployment,
  ) {
    const key = JSON.stringify([provider, deployment]);
    if (!captures.has(key))
      captures.set(key, this.#host.catalog.captureConnection?.(provider, deployment));
    return captures.get(key);
  }
  #witness(entry: ModelPickerEntry, captures: ConnectionCaptures = new Map()) {
    const mode = this.#host.mode();
    const epoch = this.#epoch;
    // Idle review may precede the first native request. Bind the recipient
    // of the list and returns even if no selected row uses that provider.
    const parent = this.#host.parent;
    // For a reviewed deployment page.live already checks the root's
    // pinned route and account. Never resolve that deployment a second time.
    const native = isBuiltInLlmProviderId(parent.provider);
    const recipient = native
      ? this.#capture(captures, parent.provider, parent.deployment)
      : undefined;
    if (native && !recipient) return;
    const capture = this.#capture(captures, entry.provider, entry.deployment);
    if (!capture) return;
    const snapshot = structuredClone(entry);
    return (entries?: InventoryPage) => {
      try {
        this.observeMode();
        if (this.#closed || epoch !== this.#epoch || mode !== this.#host.mode()) return false;
        const page = entries ?? new InventoryPage(this.#load(snapshot));
        return (
          page.live(this.#host) &&
          (!recipient || page.current(recipient)) &&
          page.matches(snapshot, capture)
        );
      } catch {
        return false;
      }
    };
  }

  #reviewOptions(
    entries: readonly ModelPickerEntry[],
    query: ModelInquiry,
    matches: (entry: ModelPickerEntry) => boolean,
  ) {
    const captures: ConnectionCaptures = new Map();
    return entries.filter(matches).map((entry) => {
      const issue = reason(entry, query, this.#host.capped(query.purpose), this.#parent(entry));
      const witness = issue ? undefined : this.#witness(entry, captures);
      return {
        entry,
        witness,
        local: local(entry, issue ?? (!witness ? 'Connection could not be verified.' : undefined)),
      };
    });
  }
  #grantReviewed(
    query: ModelInquiry,
    turn: object | undefined,
    entries: readonly ModelPickerEntry[],
    choices: readonly ReviewOption[],
    decision: ReviewDecision,
    accounts: ReadonlyMap<ModelPickerEntry, Capture>,
  ) {
    const selected = decision.indices.map((i) => choices[i]);
    const pinned = decision.effort;
    if (pinned && selected.some((item) => !item?.local.efforts?.includes(pinned)))
      return refuse('Effort unavailable. Review again.');
    if (
      decision.permission !== 'discover' &&
      selected.some((item) => item?.entry.deployment && !accounts.has(item.entry))
    )
      return refuse('Account verification missing. Review again.');
    const reviewed = new InventoryPage(entries);
    if (
      selected.some((item) => !item?.witness?.(reviewed) || accounts.get(item.entry)?.() === false)
    )
      return refuse('The connection changed. Review the choices again.');
    if (decision.permission === 'task' && turn && turn !== this.#turn)
      return refuse('Task review expired.');
    const existing = new Map(
      [...this.#grants.values()]
        .filter((g) => g.purpose === query.purpose && !g.closed && !g.owner)
        .map((g) => [identity(g.entry), g]),
    );
    // A facts-only decision must never replace an assignment
    // permission, including an expired pin. Check the whole group
    // before applying any part of this review.
    if (
      decision.permission === 'discover' &&
      selected.some((item) => {
        const grant = item && existing.get(identity(item.entry));
        return grant && grant.scope !== 'discover' && !grant.current(reviewed);
      })
    )
      return refuse(
        'A sending permission changed. Review or withdraw it in Activity before sharing model facts.',
      );
    const grantItem = (item: ReviewOption | undefined) => {
      if (!item?.witness) return;
      const previous = existing.get(identity(item.entry));
      const equivalent = previous?.current(reviewed);
      if (
        previous &&
        ((decision.permission === 'discover' && previous.scope !== 'discover') ||
          (equivalent && previous.scope === decision.permission && previous.effort === pinned))
      )
        return;
      const key = opaque();
      const witness = item.witness;
      const observed = accounts.get(item.entry);
      const next: Grant = {
        key,
        purpose: query.purpose,
        scope: decision.permission,
        ...(decision.permission === 'task' && turn ? { turn } : {}),
        ...(pinned ? { effort: pinned } : {}),
        entry: structuredClone(item.entry),
        current: (page) => witness(page) && (!observed || observed()),
      };
      if (previous) this.#replaceGrant(previous, next, equivalent);
      this.#grants.set(key, next);
    };
    for (const item of selected) grantItem(item);
    return undefined;
  }
  #replaceGrant(previous: Grant, next: Grant, equivalent: boolean | undefined) {
    // Carry disclosure of identical facts forward without ever
    // making a superseded dispatch handle usable again.
    if (equivalent) {
      for (const [alias, grant] of this.#aliases)
        if (grant === previous) this.#aliases.set(alias, next);
      this.#aliases.set(previous.key, next);
    }
    this.#withdraw(previous);
  }
  #visibleChoices(
    query: ModelInquiry,
    entries: readonly ModelPickerEntry[],
    matches: (entry: ModelPickerEntry) => boolean,
    turn: object | undefined,
  ) {
    const inventory = new InventoryPage(entries);
    const parent = entries.find((entry) => matches(entry) && this.#parent(entry));
    const choices = [];
    const pinned = this.inheritedLimit(query.purpose);
    if (
      parent &&
      (!pinned ||
        (pinned.current(inventory) && (!query.effort || query.effort === pinned.effort))) &&
      !reason(parent, query, this.#host.capped(query.purpose), true)
    )
      choices.push({
        ...describe(parent),
        ...(pinned?.effort ? { efforts: [pinned.effort] } : {}),
        choice: 'inherit',
        scope: 'current chat',
      });
    const visible = (grant: Grant) =>
      !(
        grant.purpose !== query.purpose ||
        grant.closed ||
        (query.effort && grant.effort && query.effort !== grant.effort) ||
        grant.owner ||
        (grant.scope === 'task' && (!grant.turn || grant.turn !== turn)) ||
        !matches(grant.entry) ||
        !grant.current(inventory) ||
        reason(grant.entry, query, this.#host.capped(query.purpose), this.#parent(grant.entry))
      );
    for (const grant of this.#grants.values()) {
      if (!visible(grant)) continue;
      choices.push({
        ...describe(grant.entry),
        ...(grant.effort ? { efforts: [grant.effort] } : {}),
        choice: grant.key,
        scope: grant.scope,
      });
    }
    return choices;
  }
  #reviewNotice(cancelled: boolean, reviewedCount: number | undefined) {
    if (cancelled) return 'Model review cancelled. Permissions unchanged.';
    return reviewedCount
      ? 'Model permissions reviewed for ' + String(reviewedCount) + ' choices.'
      : 'No connected models. Open Models to check connections.';
  }

  async browse(
    query: ModelInquiry,
    page: number,
    turn: object | undefined,
    signal?: import('@relavium/shared').AbortSignalLike,
  ) {
    this.observeMode();
    const epoch = this.#epoch;
    try {
      if (
        !turn &&
        query.review &&
        !this.#closed &&
        this.#host.current() &&
        !this.#host.parentCurrent()
      ) {
        const prepared = await this.#host.prepareParent?.(new AbortController().signal);
        if (!prepared) return refuse('Could not verify the active model account.');
      }
      if (
        this.#closed ||
        epoch !== this.#epoch ||
        !this.#host.current() ||
        !this.#host.parentCurrent()
      )
        return refuse('Model choices unavailable. Check the active connection.');
      let entries = this.#load();
      let reviewedCount: number | undefined;
      let cancelled = false;
      const term = query.query?.trim().toLowerCase() ?? '';
      const matches = (entry: ModelPickerEntry) =>
        !term || entry.modelId.toLowerCase().includes(term);
      const modelPage = () => {
        const choices = this.#visibleChoices(query, entries, matches, turn);

        // An offset is meaningful only on the same ordered public set.
        // Do not reveal private catalog revisions through the page token.
        if (turn) {
          const filter = JSON.stringify([
            query.purpose,
            query.tools,
            query.inputTokens,
            query.effort,
            term,
          ]);
          const membership = JSON.stringify(
            choices.map((item) => (item.choice === 'inherit' ? item : item.choice)),
          );
          if (page > 1 && this.#pages.get(filter) !== membership)
            return refuse('Model choices changed. Start again at page 1.');
          if (page === 1) {
            if (this.#pages.size >= 16) this.#pages.clear();
            this.#pages.set(filter, membership);
          }
        } else this.#host.notify?.(this.#reviewNotice(cancelled, reviewedCount));
        const offset = (page - 1) * pageSize;
        return {
          page,
          models: choices.slice(offset, offset + pageSize),
          ...(offset + pageSize < choices.length ? { nextPage: page + 1 } : {}),
          review:
            query.effort && !choices.length
              ? 'No visible matches. If effort is optional, omit inquiry.effort and search again with inquiry.review set to false. Discovery alone does not permit a send.'
              : 'Request review to share more choices. Discovery alone does not permit a send.',
        };
      };
      if (query.review && (!turn || !this.#declined.has(turn))) {
        if (this.#review || signal?.aborted) return refuse('Review unavailable.');
        const choices = this.#reviewOptions(entries, query, matches);
        if (choices.length) {
          const reviewChoices = async () => {
            const controller = new AbortController();
            this.#review = controller;
            const abort = () => controller.abort();
            signal?.addEventListener('abort', abort);
            let decision: ReviewDecision | undefined;
            const accounts = new Map<ModelPickerEntry, Capture>();
            let approved = false;
            const preparation = new AbortController();
            const cancelPreparation = () => preparation.abort();
            controller.signal.addEventListener('abort', cancelPreparation, { once: true });
            try {
              approved = await this.#host.review(
                {
                  purpose: query.purpose,
                  idle: !turn,
                  options: choices.map((item) => item.local),
                  ...(choices.some((item) => item.entry.deployment)
                    ? {
                        prepare: async (indices: readonly number[]) => {
                          accounts.clear();
                          try {
                            for (const index of indices) {
                              const item = choices[index];
                              if (!item?.entry.deployment) continue;
                              if (preparation.signal.aborted || !item.witness?.()) return false;
                              const observed = await this.#host.catalog.captureWorkerAccount?.(
                                item.entry.deployment,
                                preparation.signal,
                              );
                              if (preparation.signal.aborted || !observed?.()) return false;
                              accounts.set(item.entry, observed);
                            }
                            return !preparation.signal.aborted;
                          } catch {
                            return false;
                          }
                        },
                      }
                    : {}),
                  decision: (indices, permission, effort) => {
                    decision = {
                      indices: [...new Set(indices)],
                      permission,
                      ...(effort ? { effort } : {}),
                    };
                  },
                },
                controller.signal,
              );
            } finally {
              cancelPreparation();
              controller.signal.removeEventListener('abort', cancelPreparation);
              signal?.removeEventListener('abort', abort);
              if (this.#review === controller) this.#review = undefined;
            }
            if (
              controller.signal.aborted ||
              epoch !== this.#epoch ||
              !this.#host.current() ||
              !this.#host.parentCurrent()
            )
              return refuse('Review expired.');
            entries = this.#load();
            if (!approved || !decision?.indices.length) {
              cancelled = true;
              if (turn) this.#declined.add(turn);
            } else {
              reviewedCount = decision.indices.length;
              const issue = this.#grantReviewed(query, turn, entries, choices, decision, accounts);
              if (issue) return issue;
            }
            return modelPage();
          };
          return await reviewChoices();
        }
      }
      return modelPage();
    } catch {
      return refuse('Model choices unavailable. Check Models.');
    }
  }

  recipient(parent = this.#host.parent) {
    const fallback = [parent.provider, parent.deployment?.route, parent.model]
      .filter(Boolean)
      .join(' · ');
    try {
      const matches = this.#load().filter(
        (entry) =>
          entry.provider === parent.provider &&
          entry.modelId === parent.model &&
          isDeepStrictEqual(entry.deployment, parent.deployment),
      );
      const entry = matches[0];
      if (matches.length === 1 && entry)
        return local(entry, undefined).connection + ' · ' + entry.modelId;
    } catch {
      /* Missing local metadata must not prevent opening the operator view. */
    }
    return fallback;
  }
  // A comparison witness does not grant access. No handle is reissued,
  // and no row in the permission list survives its final return.
  retained(keys: Iterable<string>, route?: WorkerRoute) {
    const epoch = this.#epoch;
    const sources = [...keys].map((id) => this.#grants.get(id) ?? this.#aliases.get(id));
    return (inspect = inspectRoutes()) => {
      try {
        if (epoch !== this.#epoch || this.#closed) return false;
        const page = this.#page(inspect);
        return (
          page.live(this.#host) &&
          (!route || route.unchanged(page)) &&
          sources.every((source) => !!source && !source.revoked && source.current(page))
        );
      } catch {
        return false;
      }
    };
  }
  taskFacts(keys: Iterable<string>) {
    for (const key of keys)
      if ((this.#grants.get(key) ?? this.#aliases.get(key))?.scope === 'task') return true;
    return false;
  }
  // A task can consume facts about more than one reviewed choice. Each
  // admission owns its references through its own terminal receipt only.
  retainFacts(keys: Iterable<string>, owner: object) {
    const held = new Set<Grant>();
    for (const key of keys) {
      const source = this.#grants.get(key) ?? this.#aliases.get(key);
      if (
        source?.scope !== 'task' ||
        source.purpose !== 'worker' ||
        !this.#turn ||
        source.turn !== this.#turn
      )
        continue;
      source.borrowers ??= new Set();
      source.borrowers.add(owner);
      held.add(source);
    }
    return () => {
      for (const grant of held) {
        grant.borrowers?.delete(owner);
        this.#retire(grant);
      }
      held.clear();
    };
  }
  #retire(grant: Grant) {
    if (
      grant.scope === 'task' &&
      grant.turn &&
      grant.turn !== this.#turn &&
      !grant.owner &&
      !grant.borrowers?.size
    )
      this.#remove(grant);
  }
  watch(onChange: (inspect: ReturnType<typeof inspectRoutes>) => void) {
    this.#watchers.add(onChange);
    return () => {
      this.#watchers.delete(onChange);
    };
  }
  inheritedEffort(
    effort: ReasoningEffort | undefined,
    inspect = inspectRoutes(),
    recipient = this.#host.parent,
  ): { readonly reason?: string; readonly effort?: ReasoningEffort } | undefined {
    const limit = this.inheritedLimit('worker', recipient);
    if (!limit?.effort) return;
    if (limit.expired)
      return { reason: 'Inherited effort limit expired. Review or withdraw it in Activity.' };
    if (limit.effort !== effort)
      return {
        reason:
          'Inherited effort now limited to ' +
          limit.effort +
          '. Start a new worker or review the limit.',
      };
    if (!this.allowsDiscovery(limit.key, 'turn', undefined, inspect))
      return { reason: 'Cannot verify the effort limit. Review or withdraw it in Activity.' };
    return { effort: limit.effort };
  }
  inheritedLimit(purpose: ModelPurpose, recipient = this.#host.parent) {
    return [...this.#grants.values()].find(
      (grant) =>
        grant.purpose === purpose &&
        grant.scope === 'chat' &&
        !!grant.effort &&
        this.#parent(grant.entry, recipient),
    );
  }
  #page(check: object) {
    const pages = snapshot(check);
    let page = pages.get(this.#host);
    if (!page) {
      page = new InventoryPage(this.#load());
      pages.set(this.#host, page);
    }
    return page;
  }
  /** Share this inventory and parent check only within a synchronous
   * projection. At the next boundary the caller must start a new one. */
  currentParent(check: object) {
    try {
      return this.#page(check).live(this.#host);
    } catch {
      return false;
    }
  }
  /** Compare only choices released for work in this role and turn.
   * Return the alternatives for a separate, local comparison review.
   * They never acquire a route, claim or right to receive a task here. */
  workflowFacts(
    keys: readonly string[],
    recipients: ReadonlySet<string>,
    owner: object,
    check = inspectRoutes(),
  ): readonly string[] | undefined {
    const alternatives = new Set<Grant>();
    for (const id of keys) {
      const grant = this.#grants.get(id) ?? this.#aliases.get(id);
      if (
        !grant ||
        (grant.purpose !== 'workflow' && grant.purpose !== 'synthesis') ||
        grant.scope === 'discover' ||
        grant.revoked ||
        grant.closed ||
        grant.expired ||
        !this.allowsDiscovery(id, 'turn', undefined, check, owner)
      )
        return;
      if (recipients.has(grant.key)) {
        if (grant.scope === 'task' && grant.owner !== owner) return;
      } else {
        if (grant.scope === 'task' && (grant.owner || !this.#turn || grant.turn !== this.#turn))
          return;
        alternatives.add(grant);
      }
    }
    return [...alternatives].map((grant) => {
      const entry = local(grant.entry, undefined);
      return purposeLabel[grant.purpose] + ' · ' + entry.title + ' · ' + entry.connection;
    });
  }
  allowsDiscovery(
    key: string,
    purpose: import('../chat/evidence-grants.js').EvidencePurpose,
    target?: string,
    check?: object,
    receiver?: object,
  ) {
    const grant = this.#grants.get(key) ?? this.#aliases.get(key);
    let page: InventoryPage | undefined;
    try {
      if (check) page = this.#page(check);
    } catch {
      return false;
    }
    if (
      !grant ||
      !grant.current(page) ||
      (grant.scope === 'task' &&
        (!receiver || (receiver !== grant.owner && !grant.borrowers?.has(receiver))) &&
        (!grant.turn || this.#turn !== grant.turn))
    )
      return false;
    if (purpose === 'turn' || purpose === 'summary') return true;
    if (purpose !== 'delegate' || grant.scope === 'discover' || grant.purpose !== 'worker')
      return false;
    if (target === 'inherit') return true;
    const destination = target ? this.#grants.get(target) : undefined;
    return (
      destination?.purpose === 'worker' &&
      destination.scope !== 'discover' &&
      (!destination.closed || (!!receiver && destination.owner === receiver)) &&
      destination.current(page)
    );
  }

  #available(grant: Grant | undefined, purpose: ModelPurpose, owner: object) {
    return (
      !!grant &&
      !grant.closed &&
      (grant.scope !== 'task' || (!!grant.turn && grant.turn === this.#turn)) &&
      grant.purpose === purpose &&
      (!grant.owner || grant.owner === owner)
    );
  }
  readonly #permissionIds = new WeakMap<object, object>();

  /** Compare choices without claiming a task, creating a route or exposing
   * the grant. The host still needs fresh admission for the actual start. */
  reviewPermission(choice: WorkerChoice, tools: boolean, turn: object, check: object = {}) {
    const offered = this.#offer(choice, 'worker', tools, {});
    if ('reason' in offered) return;
    const current = (inspection: object) => {
      try {
        return (
          (offered.scope !== 'task' || this.#turn === turn) &&
          offered.current(this.#page(inspection))
        );
      } catch {
        return false;
      }
    };
    if (!current(check)) return;
    const key = offered.grant ?? this;
    let permission = this.#permissionIds.get(key);
    if (!permission) {
      permission = Object.freeze({});
      this.#permissionIds.set(key, permission);
    }
    return { permission, scope: offered.scope, current };
  }

  admit(
    choice: WorkerChoice,
    purpose: ModelPurpose,
    tools: boolean,
    owner: object,
    captures?: ConnectionCaptures,
  ): WorkerRoute | { reason: string } {
    try {
      const offer = this.#offer(choice, purpose, tools, owner, captures);
      return 'reason' in offer ? offer : offer.bindRoute();
    } catch {
      return { reason: 'Choice unavailable. Review Models.' };
    }
  }

  #offer(
    choice: WorkerChoice,
    purpose: ModelPurpose,
    tools: boolean,
    owner: object,
    captures?: ConnectionCaptures,
  ):
    | { reason: string }
    | {
        readonly bindRoute: () => WorkerRoute | { reason: string };
        readonly current: (page?: InventoryPage) => boolean;
        readonly grant: Grant | undefined;
        readonly scope: WorkerRoute['scope'];
      } {
    try {
      this.observeMode();
      const inherited = choice.key === 'inherit';
      const grant = inherited ? this.inheritedLimit(purpose) : this.#grants.get(choice.key);
      if (inherited && grant?.expired)
        return { reason: 'Inherited effort limit expired. Review or withdraw it in Activity.' };
      const entry = inherited ? this.#load().find((item) => this.#parent(item)) : grant?.entry;
      const current =
        inherited && entry && !grant ? this.#witness(entry, captures) : grant?.current;
      const scope = inherited ? 'inherited' : grant?.scope;
      const issue = {
        reason: 'Choice unavailable. Review the exact model and account before sending.',
      };
      if (
        !entry ||
        !current ||
        !scope ||
        scope === 'discover' ||
        (!inherited && !this.#available(grant, purpose, owner))
      )
        return issue;
      if (choice.effort && grant?.effort && choice.effort !== grant.effort)
        return { reason: 'Effort outside the reviewed range.' };
      const effort = choice.effort ?? grant?.effort;
      const inquiry = { purpose, tools, ...(effort ? { effort } : {}) };
      const why = reason(entry, inquiry, this.#host.capped(inquiry.purpose), this.#parent(entry));
      if (why) return { reason: why };
      const bindRoute = (): WorkerRoute | { reason: string } => {
        const epoch = this.#epoch;
        // A first chat-wide effort restriction can arrive after the
        // assignment. Inspect the current pin for this exact role too.
        const withinLimit = (page?: InventoryPage) => {
          if (purpose !== 'workflow' && purpose !== 'synthesis') return true;
          const latest = this.inheritedLimit(purpose, {
            provider: entry.provider,
            model: entry.modelId,
            ...(entry.deployment ? { deployment: entry.deployment } : {}),
          });
          return (
            !latest ||
            (!latest.expired &&
              latest.effort === effort &&
              (latest === grant || latest.current(page)))
          );
        };
        const returns = (entries?: InventoryPage) =>
          withinLimit(entries) &&
          !this.#closed &&
          epoch === this.#epoch &&
          current(entries) &&
          (!grant || this.#grants.get(grant.key) === grant);
        if (!returns()) return issue;
        if (grant && scope === 'task') grant.owner = owner;
        return {
          ...(entry.connectionCapabilities?.parallelToolCalls
            ? { parallelToolCalls: true as const }
            : {}),
          reasoningFacts: reasoningFacts(entry.modelId, entry.provider, entry),
          recipient: local(entry, undefined).connection + ' · ' + entry.modelId,
          model: entry.modelId,
          provider: entry.provider,
          ...(entry.deployment ? { deployment: entry.deployment } : {}),
          ...(effort ? { effort } : {}),
          scope,
          returns: (check) => {
            try {
              return returns(check ? this.#page(check) : undefined);
            } catch {
              return false;
            }
          },
          inspect: (pages) => {
            try {
              let entries = pages.get(this.#host);
              if (!entries) {
                entries = new InventoryPage(this.#load());
                pages.set(this.#host, entries);
              }
              return (
                returns(entries) &&
                (grant?.scope !== 'task' || grant.owner === owner) &&
                !grant?.closed &&
                !reason(entry, inquiry, this.#host.capped(inquiry.purpose), this.#parent(entry))
              );
            } catch {
              return false;
            }
          },
          valid: () =>
            returns() &&
            (grant?.scope !== 'task' || grant.owner === owner) &&
            !grant?.closed &&
            !reason(entry, inquiry, this.#host.capped(inquiry.purpose), this.#parent(entry)),
          unchanged: (page) =>
            withinLimit(page) &&
            !grant?.revoked &&
            epoch === this.#epoch &&
            !this.#closed &&
            current(page) &&
            !reason(entry, inquiry, this.#host.capped(inquiry.purpose), this.#parent(entry)),
          owner,
          releaseReturn: () => {
            if (grant?.scope === 'task' && grant.owner === owner) {
              grant.closed = true;
              delete grant.owner;
              this.#retire(grant);
            }
          },
          receivesFacts: (source, check) =>
            purpose === 'worker' &&
            this.allowsDiscovery(source, 'delegate', choice.key, check, owner),
          releaseClaim: () => {
            if (grant?.scope === 'task' && grant.owner === owner && !grant.closed) {
              delete grant.owner;
              this.#retire(grant);
            }
          },
          finish: () => {
            if (grant?.scope === 'task') grant.closed = true;
          },
          revoke: (stop) => {
            this.#stops.set(stop, grant);
            return () => {
              this.#stops.delete(stop);
            };
          },
        };
      };
      return {
        bindRoute,
        scope,
        grant,
        current: (page?: InventoryPage) => {
          try {
            return (
              !this.#closed &&
              !grant?.expired &&
              !grant?.revoked &&
              (!grant || this.#grants.get(grant.key) === grant) &&
              current(page) &&
              !reason(entry, inquiry, this.#host.capped(purpose), this.#parent(entry)) &&
              (inherited || this.#available(grant, purpose, owner))
            );
          } catch {
            return false;
          }
        },
      } as const;
    } catch {
      return { reason: 'Choice unavailable. Review Models.' };
    }
  }
  #remove(grant: Grant) {
    if (!this.#grants.delete(grant.key)) return false;
    for (const [alias, value] of this.#aliases) if (value === grant) this.#aliases.delete(alias);
    return true;
  }
  #withdraw(grant: Grant) {
    if (!this.#remove(grant)) return false;
    grant.revoked = true;
    for (const [stop, item] of Array.from(this.#stops)) {
      if (item !== grant) continue;
      this.#stops.delete(stop);
      stop();
    }
    this.#notifyWithdrawal();
    return true;
  }
  readonly #renewals = new Set<ReturnType<ChoiceActions['inspect']>[number]>();
  // A renewed assignment owns only a stop action. It cannot produce
  // a discovery key or serve as permission for another assignment.
  identifyAssignment(owner: object, id: string, revision: number) {
    this.#assignments.set(owner, id + ' · revision ' + String(revision));
  }

  #affected(grant: Grant) {
    if (grant.scope !== 'task') return [];
    const label = (owner: object) => this.#assignments.get(owner) ?? 'Awaiting assignment';
    const unassigned = grant.closed ? 'Assignment closed' : 'Unclaimed';
    const affected = [grant.owner ? label(grant.owner) : unassigned];
    for (const owner of grant.borrowers ?? [])
      if (owner !== grant.owner) affected.push('Facts for ' + label(owner));
    return affected;
  }

  reviewReturn(title: string, details: string, revoke: () => void) {
    const row = {
      title,
      details,
      withdraw: (): boolean => {
        if (!this.#renewals.delete(row)) return false;
        revoke();
        return true;
      },
    };
    this.#renewals.add(row);
    return () => {
      this.#renewals.delete(row);
    };
  }
  readonly actions: ChoiceActions = {
    inspect: () => [
      ...this.#renewals,
      ...[...this.#grants.values()].map((grant) => {
        const entry = local(grant.entry, undefined);
        const affected = this.#affected(grant);
        const state = grant.closed ? 'Task ended' : grant.scope;
        return {
          title: entry.title,
          details: [
            ...affected,
            entry.connection,
            purposeLabel[grant.purpose],
            grant.expired ? 'Expired · Review again or withdraw' : state,
            grant.effort ? 'Only ' + grant.effort : 'Any supported effort',
            ...(grant.purpose === 'worker' && grant.scope === 'chat' && grant.effort
              ? [
                  'Includes inherited work and follow-ups. Direct catalog agents keep their configured effort.',
                ]
              : []),
            entry.facts,
          ].join(' · '),
          withdraw: () =>
            isDeepStrictEqual(affected, this.#affected(grant)) && this.#withdraw(grant),
        };
      }),
    ],
    review: async (purpose) => {
      const result = await this.browse({ purpose, tools: false, review: true }, 1, undefined);
      if ('reason' in result) this.#host.notify?.(result.reason);
    },
  };
  get active() {
    return this.#grants.size > 0 || this.#renewals.size > 0;
  }
  #notifyWithdrawal() {
    const inspect = inspectRoutes();
    for (const watch of Array.from(this.#watchers)) watch(inspect);
  }
  withdraw() {
    this.#epoch++;
    for (const row of Array.from(this.#renewals)) row.withdraw();
    this.#aliases.clear();
    this.#grants.clear();
    this.#pages.clear();
    this.#review?.abort();
    for (const stop of Array.from(this.#stops.keys())) stop();
    this.#stops.clear();
    this.#notifyWithdrawal();
  }
  close() {
    this.#closed = true;
    this.withdraw();
  }
}
