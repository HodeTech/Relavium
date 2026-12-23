import type { MediaBilledModality } from '@relavium/shared';

import { catalogPricing, pricedModelIds } from './catalog/pricing.js';
import { InvalidTokenEstimateError, UnknownModelError } from './errors.js';
import type { ModelPricing } from './pricing.js';
import { UsageSchema, type MediaUnitsEntry, type ProviderId, type Usage } from './types.js';

/**
 * Cost tracking Relavium owns, keyed on the canonical model id — never read from a provider
 * field (1.B). All figures are integer **micro-cents** (1 micro-cent = 1e-8 USD), consistent with
 * the seam's `Usage.costMicrocents` and the `cost:updated` event.
 */

/**
 * A priced amount, plus the billed modalities that amount does **not** contain
 * ([ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4).
 *
 * The second field exists because a bare number cannot tell the two apart, and the cost cap depends on the
 * difference: a call that produced an image the model has no rate for costs `0` *for that image*, which the
 * governor reads as "free" — so a strict cap admits paid generation and `cost:updated` reports `0`. That is
 * `CR-55`. `unpricedModalities` is empty on the overwhelmingly common path (text, or media the model rates),
 * so "could this be priced" is `length === 0` and never a guess about whether a zero is real.
 */
export interface MediaCost {
  /** Integer micro-cents actually accounted for — the priced part, never a stand-in for the whole. */
  readonly microcents: number;
  /** Billed modalities with produced units and no usable rate. Empty ⇒ the amount above is the whole charge. */
  readonly unpricedModalities: readonly MediaBilledModality[];
}

/** The shared empty result — no units, so nothing to charge AND no rate gap. */
const NOTHING_TO_CHARGE: MediaCost = { microcents: 0, unpricedModalities: [] };

/**
 * An optional **user-pricing overlay** (2.5.G S10, [ADR-0065](../../../docs/decisions/0065-provider-economics-and-extensibility.md) §2)
 * — canonical model id → {@link ModelPricing}, host-built from the `model_catalog` `source='user'` rows and
 * injected **exactly like `keyFor`** (a plain Relavium map; `@relavium/core`/`@relavium/llm` never import
 * `@relavium/db`). It OUTRANKS the catalog (ADR-0071 §1): the catalog is a generated snapshot of a third-party
 * aggregator, and the user is the one holding the invoice. A partial override stays partial — a dimension they did
 * not state inherits the catalog's, and a cache read is never free. `models pricing` says out loud which catalog
 * price it replaced, because the user gets what they asked for; they simply cannot do it in silence (§5).
 */
export type PricingOverlay = ReadonlyMap<string, ModelPricing>;

/**
 * Look up pricing for a model id: **user → catalog → throw**
 * ([ADR-0071](../../../docs/decisions/0071-models-dev-as-the-model-metadata-source.md) §1).
 *
 * **The precedence flipped, deliberately.** It used to be static-first: the hand-typed registry won for a known
 * id, and a user's `models pricing` row could only fill an id the registry LACKED. That made sense while the
 * registry was our own verified table — and it is exactly wrong now. The catalog is a snapshot of a third-party
 * aggregator; the user is the one holding the invoice. When they tell us their negotiated rate, their enterprise
 * discount, or a price the snapshot has not caught up with, that is not a hint to be overruled by a file we
 * generated last Tuesday. The user's number wins.
 *
 * A truly unknown id throws `UnknownModelError` — never a silent zero, which would bill a run at nothing and
 * enforce a cost cap that can never trip. The caller degrades cost governance to `allow`, loudly.
 */
export function priceModel(modelId: string, overlay?: PricingOverlay): ModelPricing {
  const fromUser = overlay?.get(modelId);
  if (fromUser !== undefined) {
    return fromUser; // the user holds the invoice; we hold a snapshot of someone else's table
  }
  const fromCatalog = catalogPricing(modelId);
  if (fromCatalog !== undefined) {
    return fromCatalog;
  }
  throw new UnknownModelError(modelId, pricedModelIds());
}

function hasCachePrice(
  input: number,
  cached: number | undefined,
  write: number | undefined,
): boolean {
  return (
    Number.isSafeInteger(input) &&
    cached !== undefined &&
    Number.isSafeInteger(cached) &&
    cached >= 0 &&
    cached < input &&
    write !== undefined &&
    Number.isSafeInteger(write) &&
    write > 0
  );
}

/** Explicit caching needs a stated write price and a read discount at every available tier. */
export function canBillCacheWrites(modelId: string, overlay?: PricingOverlay): boolean {
  return hasCacheWriteRates(overlay?.get(modelId) ?? catalogPricing(modelId));
}

function hasCacheWriteRates(price: ModelPricing | undefined): boolean {
  return (
    price !== undefined &&
    hasCachePrice(
      price.inputPerMtokMicrocents,
      price.cachedInputPerMtokMicrocents,
      price.cacheWritePerMtokMicrocents,
    ) &&
    (price.contextTiers ?? []).every((tier) =>
      hasCachePrice(
        tier.inputPerMtokMicrocents,
        tier.cachedInputPerMtokMicrocents,
        tier.cacheWritePerMtokMicrocents,
      ),
    )
  );
}

/** Both the adapter's offline catalog and the session's effective price must admit explicit caching. */
export function canUseExplicitPromptCache(
  candidate: {
    readonly model: string;
    readonly provider: ProviderId;
    readonly endpoint: 'official' | 'custom';
  },
  overlay?: PricingOverlay,
): boolean {
  if (candidate.provider !== 'anthropic' || candidate.endpoint !== 'official') return false;
  const catalog = catalogPricing(candidate.model);
  const effective = overlay?.get(candidate.model) ?? catalog;
  return (
    catalog?.provider === candidate.provider &&
    effective?.provider === candidate.provider &&
    hasCacheWriteRates(catalog) &&
    (effective === catalog || hasCacheWriteRates(effective))
  );
}

const TOKENS_PER_MTOK = 1_000_000;

/** The four disjoint per-token rates for a price tier. */
export interface Rates {
  readonly input: number;
  readonly output: number;
  readonly cachedInput: number;
  readonly cacheWrite: number;
}

/**
 * The rates for a prompt of `contextTokens` — the tier it actually landed in (ADR-0071 §11).
 *
 * A model with no tiers is flat, which is every model the retired table carried and every price a user states. For
 * a tiered one, the HIGHEST threshold at or below the prompt's size wins: `gemini-2.5-pro` is $1.25/$10 up to 200k
 * and $2.50/$15 above it, so a 500k-token prompt billed at the cheap rate under-states its own cost by 2×.
 *
 * `contextTokens` is the whole input side — the prompt, cached or not, plus what is being written INTO the cache.
 * All of it is context the model has to hold this turn, and it is a long conversation's cached history that pushes
 * it over the threshold in the first place.
 *
 * Older prices may lack a tier write rate. Preserve their historic flat rate for realized usage.
 * Explicit caching separately requires a published rate for each tier (ADR-0150).
 */
export interface RateBasis {
  readonly rates: Rates;
  readonly aboveContextTokens?: number;
}

function rateBasisFor(p: ModelPricing, contextTokens: number): RateBasis {
  const flat: Rates = {
    input: p.inputPerMtokMicrocents,
    output: p.outputPerMtokMicrocents,
    cachedInput: p.cachedInputPerMtokMicrocents,
    cacheWrite: p.cacheWritePerMtokMicrocents ?? 0,
  };
  if (p.contextTiers === undefined || p.contextTiers.length === 0) return { rates: flat };
  let best: Rates = flat;
  let bestThreshold = -1;
  for (const tier of p.contextTiers) {
    if (contextTokens > tier.aboveContextTokens && tier.aboveContextTokens > bestThreshold) {
      bestThreshold = tier.aboveContextTokens;
      best = {
        input: tier.inputPerMtokMicrocents,
        output: tier.outputPerMtokMicrocents,
        // A tier that states no cache rate of its own falls back to THAT TIER's input rate — the same rule the base
        // level follows (ADR-0071 §10), and for the same reason: a cache read is never free just because nobody said
        // what it costs. It does NOT carry the base tier's discount forward, and it does not need to: every shipped
        // model with a real base cache discount states one at the tier level too.
        cachedInput: tier.cachedInputPerMtokMicrocents ?? tier.inputPerMtokMicrocents,
        cacheWrite: tier.cacheWritePerMtokMicrocents ?? flat.cacheWrite,
      };
    }
  }
  return bestThreshold < 0 ? { rates: best } : { rates: best, aboveContextTokens: bestThreshold };
}

function ratesFor(p: ModelPricing, contextTokens: number): Rates {
  return rateBasisFor(p, contextTokens).rates;
}

export function worstCaseRateBasis(p: ModelPricing): RateBasis {
  return rateBasisFor(p, Number.POSITIVE_INFINITY);
}

/**
 * The rates for the WORST case — the highest tier the model has (ADR-0071 §11).
 *
 * The pre-egress estimate does not know how long the prompt will be (the engine does not tokenize locally), so it
 * assumes the expensive end. A cap that over-estimates refuses a turn the user could have afforded; a cap that
 * under-estimates lets real money escape. Only one of those is recoverable.
 */
export function worstCaseRates(p: ModelPricing): Rates {
  return worstCaseRateBasis(p).rates;
}

/**
 * The integer micro-cent cost of one usage record. Each token class is `tokens ×
 * pricePerMtokMicrocents / 1e6`, rounded once (the only float in the path; everything downstream
 * sums integers).
 *
 * **Convention:** `inputTokens` is the count billed at the full input rate — cache-read and
 * cache-write tokens are **separate** counts, not included in `inputTokens`. Adapters normalize to
 * this (Anthropic's `input_tokens` is already net; the OpenAI-compatible adapter subtracts the
 * cached subset). So each token class is billed exactly once.
 */
/**
 * Reject a `Usage` that cannot be accounted (#198). Every token/unit count must be a finite, non-negative,
 * safe integer — the seam integer shape is strengthened to exact arithmetic here.
 *
 * `Number.isSafeInteger` rather than `>= 0`: beyond 2^53 integer arithmetic stops being exact, so a cumulative
 * total built from such a value is already wrong before any cap compares against it.
 */
export function assertAccountableUsage(modelId: string, usage: Usage): void {
  const counts: readonly (readonly [string, number | undefined])[] = [
    ['inputTokens', usage.inputTokens],
    ['outputTokens', usage.outputTokens],
    ['cacheReadTokens', usage.cacheReadTokens],
    ['cacheWriteTokens', usage.cacheWriteTokens],
  ];
  for (const [field, value] of counts) {
    if (value === undefined && field !== 'inputTokens' && field !== 'outputTokens') continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(
        `cost accounting for '${modelId}' received a non-accountable ${field}: expected a non-negative safe integer`,
      );
    }
  }

  // The media units are money inputs exactly like the token counts — `mediaCost` multiplies by them. A NaN or a
  // negative here poisons `#cumulativeMicrocents` the same way, and NaN is ABSORBING: once folded in, every
  // `cumulative > cap` comparison is false and the cap stops being a cap.
  //
  // The bound matches `MediaUnitsEntrySchema`'s own `nonNegativeInt` rather than merely checking finiteness: a
  // review suggested allowing fractional units on the grounds that audio/video bill by duration, but the SEAM
  // type already forbids it, and a guard looser than the contract it defends is a guard that lets the
  // contract drift. This is defense-in-depth for a `Usage` that reached us without being parsed.
  for (const entry of usage.mediaUnits ?? []) {
    if (!Number.isSafeInteger(entry.units) || entry.units < 0) {
      throw new TypeError(
        `cost accounting for '${modelId}' received a non-accountable mediaUnits.${entry.modality}: ` +
          `expected a non-negative safe integer, got ${String(entry.units)}`,
      );
    }
  }
}

/** Capture provider quantities once, before host pricing can run or mutate them. */
export function snapshotAccountableUsage(modelId: string, usage: Usage): Usage {
  const parsed = UsageSchema.safeParse(usage);
  if (!parsed.success) {
    throw new TypeError('cost accounting received non-accountable usage');
  }
  const snapshot = parsed.data;
  assertAccountableUsage(modelId, snapshot);
  for (const entry of snapshot.mediaUnits ?? []) Object.freeze(entry);
  if (snapshot.mediaUnits !== undefined) Object.freeze(snapshot.mediaUnits);
  return Object.freeze(snapshot);
}

/** Older callers pass a request-side cache flag. The receipt determines the priced buckets. */
export function cost(
  modelId: string,
  usage: Usage,
  overlay?: PricingOverlay,
  cacheWritePossible?: boolean,
): MediaCost;
export function cost(modelId: string, usage: Usage, overlay?: PricingOverlay): MediaCost {
  return costSnapshot(modelId, snapshotAccountableUsage(modelId, usage), overlay);
}

/** Keep half-up rounding exact when a whole token count times a whole rate exceeds 53 bits. */
export function roundedTokenCharge(tokens: number, rate: number): number {
  if (!Number.isFinite(rate) || rate < 0)
    throw new InvalidTokenEstimateError('unrepresentable_cost');
  const scaled = tokens * rate;
  if (Number.isSafeInteger(scaled) || !Number.isInteger(tokens) || !Number.isSafeInteger(rate)) {
    return Math.round(scaled / TOKENS_PER_MTOK);
  }
  const units = BigInt(TOKENS_PER_MTOK);
  return Number((BigInt(tokens) * BigInt(rate) + units / 2n) / units);
}

function costSnapshot(
  modelId: string,
  usage: Usage,
  overlay: PricingOverlay | undefined,
): MediaCost {
  const p = priceModel(modelId, overlay);
  const cacheReadTokens = usage.cacheReadTokens ?? 0;
  const cacheWriteTokens = usage.cacheWriteTokens ?? 0;
  // The tier the prompt ACTUALLY landed in (ADR-0071 §11) — the whole input side, cached or not, is context the
  // model had to hold. A flat-priced model (and every user-stated price) resolves to its one set of rates.
  const rates = ratesFor(p, usage.inputTokens + cacheReadTokens + cacheWriteTokens);
  // Media is a DISJOINT addend (1.AF/D17, ADR-0044 §3) — priced per image / audio-second / video-second,
  // never mixed into the token cost path, so the cumulative figure folds realized media spend.
  const media = mediaCost(p, usage.mediaUnits);
  const microcents =
    roundedTokenCharge(usage.inputTokens, rates.input) +
    roundedTokenCharge(usage.outputTokens, rates.output) +
    roundedTokenCharge(cacheReadTokens, rates.cachedInput) +
    roundedTokenCharge(cacheWriteTokens, rates.cacheWrite) +
    media.microcents;
  if (!Number.isSafeInteger(microcents) || microcents < 0)
    throw new InvalidTokenEstimateError('unrepresentable_cost');
  return { microcents, unpricedModalities: media.unpricedModalities };
}

/** The canonical billed unit per modality: `image` is per-COUNT, `audio`/`video` per-SECOND. */
function unitMatchesBilledModality(
  modality: MediaBilledModality,
  unit: 'count' | 'second',
): boolean {
  return modality === 'image' ? unit === 'count' : unit === 'second';
}

/**
 * The media half of one usage record's cost (1.AF/D17, ADR-0044 §3) — a disjoint addend, never mixed into
 * the token path. Prices only **`output`-direction** entries (input media bills as input tokens already,
 * folded into `inputTokens` by the adapter), and only when the model declares a rate for that modality AND
 * the reported `unit` matches its canonical billed unit (image=count, audio/video=second).
 *
 * **A gap is reported, not absorbed** ([ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4).
 * Where units were produced and no usable rate exists, the modality is named in `unpricedModalities` instead
 * of silently contributing 0. It still never hard-fails (H4 holds — the non-strict path allows and says so);
 * what changes is that the caller can now tell "we could not price this" from "this was free", which is what
 * `strict_cost_cap` and `cost:updated.priced` both need in order to mean anything on the media path.
 *
 * Exported for direct unit testing against a constructed {@link ModelPricing}.
 */
export function mediaCost(
  pricing: ModelPricing,
  mediaUnits: readonly MediaUnitsEntry[] | undefined,
): MediaCost {
  if (mediaUnits === undefined) {
    return NOTHING_TO_CHARGE;
  }
  let microcents = 0;
  const unpriced = new Set<MediaBilledModality>();
  for (const entry of mediaUnits) {
    if (entry.direction !== 'output') {
      continue; // input media is billed as input tokens, never double-counted here
    }
    if (entry.units === 0) {
      continue; // nothing to charge, so nothing to price — an absent rate here is not a gap
    }
    const rate = pricing.mediaOutputRates?.[entry.modality];
    // The rate is validated where it is READ (the host's catalog projection), but this is the seam every
    // pricing source flows through — a custom overlay, a future provider sync — so the arithmetic guards
    // itself too. A negative or non-finite rate is treated as MISSING, never as a discount: a negative
    // addend would give a strict cap headroom it has not got, and the whole point of `CR-55` is that the
    // governor can tell "not priced" from "priced at nothing".
    const usable = rate !== undefined && Number.isFinite(rate) && rate >= 0;
    if (!usable || !unitMatchesBilledModality(entry.modality, entry.unit)) {
      // A missing rate, or a unit that does not match the model's billed one (a token-`count` audio figure
      // against a per-second rate). BOTH are the same fact for the cap: real units were produced and this
      // total does not contain their charge. Naming them is the whole of `CR-55` — the old `continue` here
      // contributed 0, and a 0 is a PRICE, indistinguishable to the governor from "nothing to charge".
      unpriced.add(entry.modality);
      continue;
    }
    // Round once to an INTEGER micro-cent (a fractional `durationSeconds` × per-second rate would otherwise
    // produce a non-integer addend) — matching the token path's per-class rounding so every cost stays integer.
    microcents += Math.round(entry.units * rate);
  }
  return unpriced.size === 0
    ? { microcents, unpricedModalities: [] }
    : { microcents, unpricedModalities: [...unpriced] };
}

/** The cost figures for one `cost:updated` event (the engine adds `nodeId` / `model` / `attemptNumber`). */
export interface CostUpdate {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number | undefined;
  readonly cacheWriteTokens?: number | undefined;
  readonly costMicrocents: number;
  readonly cumulativeCostMicrocents: number;
  /**
   * Billed modalities this figure could not account for (ADR-0089 §4). **Absent on every fully-priced call**,
   * which is why it is optional rather than an always-present empty array: the presence of the key is itself
   * the signal, and the common path allocates nothing. A consumer that sees it must treat `costMicrocents` as
   * a floor, not the charge — the `FallbackChain` turns it into the attempt record's `priced: false`.
   */
  readonly unpricedModalities?: readonly MediaBilledModality[];
}

/**
 * Accumulates per-attempt cost across a node/session. Call `record` once per LLM attempt (each
 * fallback attempt has its own `Usage`), so the running total stays accurate across a failover.
 */
export class CostTracker {
  #cumulativeMicrocents = 0;
  readonly #overlay: PricingOverlay | undefined;

  /** `overlay` (2.5.G S10) is the host-injected user-pricing tier — consulted FIRST (ADR-0071 §1), so a model the
   *  user has priced is billed at their number, and everything else at the catalog's. */
  constructor(overlay?: PricingOverlay) {
    this.#overlay = overlay;
  }

  /**
   * Price one attempt's usage and fold it into the running total.
   *
   * Validates the usage FIRST (#198). This is the money-accounting call site: a `NaN`, negative, or
   * non-finite token count coming off an adapter would otherwise flow straight into the cumulative total and
   * poison it permanently — `NaN` is absorbing, so every later comparison against the cost cap silently
   * becomes false and the cap stops being a cap. The schema at the seam boundary is the first line of
   * defence, but a tracker is also handed to custom hosts and callers, so the invariant is asserted here too,
   * where the arithmetic actually happens. Fail loud: a bad number is a defect, never something to round away.
   */
  record(modelId: string, usage: Usage, cacheWritePossible?: boolean): CostUpdate;
  record(modelId: string, usage: Usage): CostUpdate {
    const snapshot = snapshotAccountableUsage(modelId, usage);
    const priced = costSnapshot(modelId, snapshot, this.#overlay);
    return this.#commitCost(snapshot, priced.microcents, priced.unpricedModalities);
  }

  recordScopedUsd(modelId: string, usage: Usage, microcents: number): CostUpdate {
    return this.#commitCost(snapshotAccountableUsage(modelId, usage), microcents, []);
  }

  #commitCost(
    snapshot: ReturnType<typeof snapshotAccountableUsage>,
    microcents: number,
    unpricedModalities: readonly MediaBilledModality[],
  ): CostUpdate {
    // The PRICED part is what folds into the running total. An unpriced modality adds nothing here on purpose:
    // fabricating a figure for it would put an invented number inside the cap, which is worse than a known gap.
    // The gap rides out on `unpricedModalities` so the caller can mark the egress unpriced (ADR-0089 §4).
    if (
      !Number.isSafeInteger(microcents) ||
      microcents < 0 ||
      !Number.isSafeInteger(this.#cumulativeMicrocents + microcents)
    )
      throw new InvalidTokenEstimateError('unrepresentable_cost');
    this.#cumulativeMicrocents += microcents;
    return {
      inputTokens: snapshot.inputTokens,
      outputTokens: snapshot.outputTokens,
      ...(snapshot.cacheReadTokens === undefined
        ? {}
        : { cacheReadTokens: snapshot.cacheReadTokens }),
      ...(snapshot.cacheWriteTokens === undefined
        ? {}
        : { cacheWriteTokens: snapshot.cacheWriteTokens }),
      costMicrocents: microcents,
      cumulativeCostMicrocents: this.#cumulativeMicrocents,
      ...(unpricedModalities.length === 0 ? {} : { unpricedModalities }),
    };
  }

  /** The running total in integer micro-cents. */
  get cumulativeCostMicrocents(): number {
    return this.#cumulativeMicrocents;
  }
}
