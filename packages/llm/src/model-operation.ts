import {
  canonicalJson,
  isBuiltInLlmProviderId,
  nativeProtocols,
  type ReasoningEffort,
} from '@relavium/shared';
import type {
  EffectiveProviderProfile,
  ProviderDefinitionV1,
  ProviderModelObservation,
  ProviderProtocol,
} from '@relavium/shared/provider-definition';

import { toolProtocolRestriction } from './capabilities.js';
import { accountModelListing } from '@relavium/shared/provider-definition';
import { acceptedTiers } from './reasoning-wire.js';

type Model = NonNullable<ProviderDefinitionV1['models']>[number];

// A legacy bit can prove managed adoption but absence cannot prove independence.
export function registrationScope(
  origin: 'operator' | 'catalog' | 'legacy',
  catalogKnown: boolean,
  published: boolean,
) {
  if (origin === 'catalog') return published ? 'catalog' : 'withdrawn';
  if (!catalogKnown && !published) return 'local';
  return origin === 'operator' ? 'private-conflict' : 'review-origin';
}

type Consumer =
  | 'chat'
  | 'one-shot'
  | 'discovery'
  | 'probe'
  | 'compaction'
  | 'reviewer'
  | 'draft'
  | 'sample'
  | 'worker'
  | 'workflow'
  | 'media-submit'
  | 'job-status';

type Price = {
  readonly kind: 'no-charge' | 'metered' | 'unpriced';
  readonly selectable: boolean;
  readonly unit?: string;
  readonly source?: 'operator' | 'organization' | 'catalog';
};

/** Host evidence for one exact deployment. No lookup, credential, send or spending port. */
export interface ModelOperationFacts {
  readonly provider: string;
  readonly route: string;
  readonly model: Model;
  readonly now: number;
  readonly consumer: Consumer;
  readonly installed: {
    readonly consumer: Consumer;
    readonly protocol: ProviderProtocol | undefined;
    readonly activation: 'existing' | 'comparing' | 'activated' | 'suspended';
    readonly qualified: boolean;
    /** Host can bound a foreground request without claiming an upstream output maximum. */
    readonly boundedChatOutput?: true;
    readonly effortTiers: readonly ReasoningEffort[];
    readonly tools: boolean | undefined;
    readonly vision: boolean | undefined;
  };
  readonly target:
    | {
        readonly kind: 'native';
        readonly destination: 'official' | 'other' | 'unchecked';
        readonly context: number | undefined;
        readonly output: number | undefined;
      }
    | {
        readonly kind: 'reviewed' | 'official';
        readonly declared: Model | undefined;
        readonly profile: EffectiveProviderProfile | undefined;
        readonly requiresUpdate: boolean;
        readonly registrationIssue?: 'origin_conflict' | 'review_origin';
        readonly approved: boolean;
        readonly enabled: boolean;
        readonly effortTiers: readonly ReasoningEffort[];
      };
  readonly connection: 'connected' | 'listing-only' | 'missing';
  readonly account?: {
    readonly coverage: 'inventory' | 'legacy-filtered' | 'positive-only';
    readonly observed: ProviderModelObservation | undefined;
    readonly manual: boolean;
  };
  /** Only host-admitted, applicable prices in this deployment's scope. */
  readonly prices: readonly Price[];
  readonly requiresUsdRate: boolean;
  readonly requiresStreaming: boolean;
  readonly requiresTools?: boolean;
  readonly effort?: ReasoningEffort;
  readonly permission?: boolean;
  readonly measurement?: { readonly inputTokens: number; readonly outputTokens: number };
  /** Count approvals before volatile checks. A generated entry cannot use a default or a pin. */
  readonly selection?: {
    readonly kind: 'generated' | 'unbound' | 'bound';
    readonly approvedCount: number;
  };
}

const remedies = {
  ambiguous: 'Choose an exact deployment in local preflight.',
  unique_required: 'Use a reference with exactly one approved deployment.',
  disabled: 'Enable the connection.',
  retired: 'Choose an active model.',
  unsupported: 'Choose a supported deployment for this operation.',
  catalog_update: 'Review the changed deployment.',
  origin_conflict: 'Keep the private registration separate. Choose a different provider ID.',
  review_origin: 'Review the earlier registration before adopting this catalog connection.',
  review: 'Review the connection.',
  connect: 'Connect the selected account.',
  listing_only: 'Connect the account for generation.',
  streaming_required: 'Choose a model with verified streaming.',
  limits_required: 'Review the context and output limits.',
  usd_rate_required: 'Verify a USD rate for the current cap.',
  price_required: 'Review pricing for this connection.',
  excluded: 'Check the model on this account.',
  tools_required: 'Choose a deployment qualified for tools.',
  effort_required: 'Choose an available effort level.',
  permission_required: 'Review permission for this operation.',
  request_limit: 'Reduce the request or choose a larger limit.',
  measurement_required: 'Measure the exact request again.',
} as const;

type Reason = keyof typeof remedies;

function intersect(left: boolean | undefined, right: boolean | undefined) {
  if (left === false || right === false) return false;
  return left === true && right === true ? true : undefined;
}

function restrictive(...limits: (number | undefined)[]): number | undefined {
  const known = limits.filter(
    (value): value is number => value !== undefined && Number.isSafeInteger(value) && value > 0,
  );
  return known.length === 0 ? undefined : Math.min(...known);
}

function lifecycleAt(model: Model, local: Model | undefined, now: number) {
  for (const evidence of [model, local]) {
    if (
      evidence?.status === 'retired' ||
      (evidence?.retires_at !== undefined && Date.parse(evidence.retires_at) <= now)
    )
      return 'retired';
  }
  return model.status === 'deprecated' || local?.status === 'deprecated' ? 'deprecated' : 'active';
}

function accountEvidence(facts: ModelOperationFacts) {
  const { account, model, target } = facts;
  return accountModelListing(
    model.id,
    facts.route,
    target.kind === 'native' ? 'positive-only' : account?.coverage,
    account?.observed,
    target.kind !== 'native' && target.approved ? target.declared : undefined,
  );
}

function nativeTiers(provider: string, model: Model) {
  const controls = model.reasoning;
  if (!isBuiltInLlmProviderId(provider) || controls === undefined)
    return new Set<ReasoningEffort>();
  return acceptedTiers(provider, {
    ...(controls.effortValues === undefined ? {} : { effortValues: controls.effortValues }),
    ...(controls.toggle === undefined ? {} : { toggle: controls.toggle }),
  });
}

function effectivePrice(prices: readonly Price[]) {
  for (const source of ['operator', 'organization', 'catalog'] as const) {
    const candidate = prices.find((item) => item.source === source);
    if (candidate !== undefined) return candidate;
  }
  return prices.find((item) => item.kind === 'unpriced');
}

function installedFor({ installed, target, provider, route, consumer }: ModelOperationFacts) {
  if (
    !installed.qualified ||
    installed.consumer !== consumer ||
    installed.activation === 'suspended'
  )
    return false;
  if (target.kind === 'native')
    return (
      isBuiltInLlmProviderId(provider) &&
      route === 'default' &&
      installed.protocol === nativeProtocols[provider]
    );
  if (target.profile?.route !== route || target.profile.protocol !== installed.protocol)
    return false;
  if (target.kind === 'reviewed') return !isBuiltInLlmProviderId(provider);
  return (
    installed.activation === 'activated' &&
    provider === 'openai' &&
    route === 'responses' &&
    installed.protocol === 'openai-responses'
  );
}

function requestFit(
  measurement: ModelOperationFacts['measurement'],
  context: number | undefined,
  output: number | undefined,
  authoritativeContext: number | undefined,
) {
  if (measurement === undefined) return 'unmeasured';
  const { inputTokens, outputTokens } = measurement;
  if (
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    inputTokens < 0 ||
    outputTokens < 0 ||
    !Number.isSafeInteger(inputTokens + outputTokens)
  )
    return 'invalid';
  if (
    (context !== undefined && inputTokens + outputTokens > context) ||
    (output !== undefined && outputTokens > output)
  )
    return 'exceeds';
  if (context === undefined || output === undefined) return 'unknown';
  return authoritativeContext === undefined ? 'within-declared-limits' : 'fits';
}

/** Account evidence can remove declared behavior. A positive observation cannot grant it. */
export function restrictModelByAccount(
  model: Model,
  observed: ProviderModelObservation['capabilities'] | undefined,
): Model {
  if (observed === undefined) return model;
  const denied = Object.fromEntries(
    Object.entries(observed).filter(([, allowed]) => allowed === false),
  );
  return {
    ...model,
    capabilities: {
      ...model.capabilities,
      ...denied,
      ...(observed.tools === false ? { parallel_tools: false } : {}),
    },
  };
}

/** ADR-0210. A decision is conditional evidence for planning, never authorization to start. */
export function evaluateModelOperation(facts: ModelOperationFacts) {
  const { installed, target, selection, measurement } = facts;
  const account = accountEvidence(facts);
  const observation = account === 'listed' ? facts.account?.observed : undefined;
  const model = restrictModelByAccount(facts.model, observation?.capabilities);
  const local = target.kind === 'native' ? model : target.declared;
  const lifecycle = lifecycleAt(model, local, facts.now);
  const native = target.kind === 'native';
  const authoritativeContext =
    native && target.destination === 'official' ? restrictive(target.context) : undefined;
  const context = restrictive(
    model.limits?.context_tokens,
    native ? authoritativeContext : local?.limits?.context_tokens,
    observation?.contextTokens,
  );
  const output = restrictive(
    model.limits?.max_output_tokens,
    native ? target.output : local?.limits?.max_output_tokens,
    observation?.maxOutputTokens,
  );
  const profile = native ? undefined : target.profile;
  const capabilities = {
    streaming: intersect(model.capabilities?.streaming, local?.capabilities?.streaming),
    tools:
      (native &&
        target.destination !== 'other' &&
        toolProtocolRestriction(facts.provider, model.id, installed.protocol) !== undefined) ||
      model.capabilities?.tools === false ||
      local?.capabilities?.tools === false
        ? false
        : installed.tools,
    reasoning: intersect(model.capabilities?.reasoning, local?.capabilities?.reasoning),
    vision:
      model.capabilities?.vision === false || local?.capabilities?.vision === false
        ? false
        : installed.vision,
    promptCache:
      profile?.compat.prompt_cache === 'omit'
        ? false
        : intersect(model.capabilities?.prompt_cache, local?.capabilities?.prompt_cache),
  };
  const allowedTiers = native ? nativeTiers(facts.provider, model) : new Set(target.effortTiers);
  const effortTiers = installed.effortTiers.filter(
    (tier) => capabilities.reasoning === true && allowedTiers.has(tier),
  );
  const price = effectivePrice(facts.prices);
  const priced = price !== undefined && price.kind !== 'unpriced';
  const reasons: Reason[] = [];
  if (selection?.kind === 'generated' && selection.approvedCount !== 1)
    reasons.push('unique_required');
  if (selection?.kind === 'unbound' && !native && selection.approvedCount > 1)
    reasons.push('ambiguous');
  if (selection?.approvedCount === 0 && !native) reasons.push('review');
  if (!native && !target.enabled) reasons.push('disabled');
  if (lifecycle === 'retired') reasons.push('retired');
  if (!native && target.registrationIssue !== undefined) reasons.push(target.registrationIssue);
  if (
    !installedFor(facts) &&
    !(
      target.kind === 'reviewed' &&
      target.requiresUpdate &&
      target.profile === undefined &&
      installed.qualified &&
      installed.activation !== 'suspended' &&
      installed.consumer === facts.consumer &&
      (installed.protocol === 'openai-chat' || installed.protocol === 'openai-responses')
    )
  )
    reasons.push('unsupported');
  if (!native) {
    if (target.requiresUpdate) reasons.push('catalog_update');
    if (
      !target.approved ||
      local?.id !== model.id ||
      (local.route ?? 'default') !== facts.route ||
      (model.route ?? 'default') !== facts.route
    )
      reasons.push('review');
  }
  if (facts.connection === 'missing') reasons.push('connect');
  if (facts.connection === 'listing-only' && facts.consumer !== 'discovery')
    reasons.push('listing_only');
  if (facts.requiresStreaming && capabilities.streaming !== true)
    reasons.push('streaming_required');
  if (
    !native &&
    facts.requiresStreaming &&
    (facts.consumer !== 'chat' || !installed.boundedChatOutput) &&
    (model.limits?.context_tokens === undefined ||
      local?.limits?.context_tokens === undefined ||
      model.limits.max_output_tokens === undefined ||
      local.limits.max_output_tokens === undefined)
  )
    reasons.push('limits_required');
  if (facts.requiresUsdRate && (!priced || price.unit !== 'USD' || !price.selectable))
    reasons.push('usd_rate_required');
  if (price?.selectable === false) reasons.push('price_required');
  if (account === 'not-listed' && facts.account?.manual !== true) reasons.push('excluded');
  if (facts.requiresTools && capabilities.tools !== true) reasons.push('tools_required');
  if (facts.effort !== undefined && !effortTiers.includes(facts.effort))
    reasons.push('effort_required');
  if (facts.permission === false) reasons.push('permission_required');
  const fit = requestFit(measurement, context, output, authoritativeContext);
  if (fit === 'exceeds') reasons.push('request_limit');
  if (fit === 'invalid') reasons.push('measurement_required');
  const reason = reasons[0];
  return {
    provider: facts.provider,
    model: model.id,
    route: facts.route,
    protocol: installed.protocol,
    consumer: facts.consumer,
    lifecycle,
    account,
    connection: facts.connection,
    permission: facts.permission,
    capabilities: Object.freeze(capabilities),
    controls: { profile, effortTiers: Object.freeze(effortTiers) },
    limits: {
      context,
      output,
      declaredContext: model.limits?.context_tokens,
      authoritativeContext,
    },
    price: {
      known: priced,
      unit: price?.unit,
      source: price?.source,
      kind: price?.kind ?? 'unpriced',
    },
    fit,
    reasons: Object.freeze([...new Set(reasons)]),
    reason,
    remedy: reason === undefined ? undefined : remedies[reason],
  } as const;
}

export type ModelOperationDecision = ReturnType<typeof evaluateModelOperation>;

/** Compare data only. Callers must account for each changed field in a reviewed fixture. */
export function compareModelDecisions(
  current: ModelOperationDecision,
  proposed: ModelOperationDecision,
) {
  const fields = [
    'provider',
    'model',
    'route',
    'protocol',
    'consumer',
    'lifecycle',
    'account',
    'connection',
    'permission',
    'reason',
    'reasons',
    'fit',
    'controls',
    'capabilities',
    'limits',
    'price',
  ] as const;
  // Controls can contain a profile constructed in a different property order.
  return fields.filter((key) => {
    if (key === 'controls')
      return (
        canonicalJson([current.controls.profile, current.controls.effortTiers]) !==
        canonicalJson([proposed.controls.profile, proposed.controls.effortTiers])
      );
    return JSON.stringify(current[key]) !== JSON.stringify(proposed[key]);
  });
}
