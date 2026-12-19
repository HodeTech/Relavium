import type { ModelPickerEntry } from '../engine/model-catalog-view.js';

/** Compare the effective choice, not a database row version. A new check time,
 * alias, favorite or display name does not change the action being confirmed. */
export function modelChange(
  before: ModelPickerEntry,
  after: ModelPickerEntry | undefined,
): string | undefined {
  if (after === undefined) return 'No longer available';
  if (
    before.provider !== after.provider ||
    before.modelId !== after.modelId ||
    before.routeId !== after.routeId ||
    before.connectionRevision !== after.connectionRevision ||
    before.metadataSource !== after.metadataSource ||
    before.deployment?.routeKey !== after.deployment?.routeKey ||
    before.protocol !== after.protocol ||
    before.nativeApi !== after.nativeApi ||
    before.destination !== after.destination
  )
    return 'Connection changed';
  if (
    before.available !== after.available ||
    (before.hidden === true) !== (after.hidden === true) ||
    before.connectionStatus !== after.connectionStatus ||
    before.unavailableReason !== after.unavailableReason ||
    before.lifecycle !== after.lifecycle ||
    before.deprecated !== after.deprecated
  )
    return 'Model availability changed';
  if (
    before.contextWindowTokens !== after.contextWindowTokens ||
    before.unverifiedWindow !== after.unverifiedWindow ||
    before.catalogContextReference !== after.catalogContextReference ||
    before.maxOutputTokens !== after.maxOutputTokens
  )
    return 'Token limits changed';
  if (
    before.toolRestriction !== after.toolRestriction ||
    before.toolsQualified !== after.toolsQualified ||
    before.streamAttempt !== after.streamAttempt ||
    before.toolAttempt !== after.toolAttempt ||
    before.promptCacheSupported !== after.promptCacheSupported ||
    JSON.stringify(before.effortTiers) !== JSON.stringify(after.effortTiers) ||
    JSON.stringify(before.features) !== JSON.stringify(after.features) ||
    JSON.stringify(before.connectionCapabilities) !== JSON.stringify(after.connectionCapabilities)
  )
    return 'Model controls changed';
  if (
    before.priceKnown !== after.priceKnown ||
    before.priceKind !== after.priceKind ||
    before.pricingSource !== after.pricingSource ||
    before.effectiveRateLabel !== after.effectiveRateLabel ||
    before.rateEffectiveFrom !== after.rateEffectiveFrom ||
    before.routePriceSource !== after.routePriceSource ||
    before.rateRevision !== after.rateRevision ||
    before.creditVerificationRequired !== after.creditVerificationRequired ||
    JSON.stringify(before.pricing) !== JSON.stringify(after.pricing)
  )
    return 'Pricing changed';
  return undefined;
}

/** A normal refusal, including a change while the config rewrite notice was being painted. */
export class ModelChoiceChangedError extends Error {
  constructor() {
    super('Model or default changed. Review the current model list.');
    this.name = 'ModelChoiceChangedError';
  }
}
