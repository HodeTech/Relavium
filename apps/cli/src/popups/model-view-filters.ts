import { compareCodeUnits } from '@relavium/shared';
import { catalogModel } from '@relavium/llm';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import type { PopupListRow } from './frame-model.js';
import { scrubPopupText } from './popup-text.js';

export function modelViewFeatures(entry: ModelPickerEntry): readonly string[] {
  if (entry.features !== undefined) return entry.features;
  const known = catalogModel(entry.modelId, entry.provider);
  if (known === undefined) return [];
  return [
    ...(known.reasoning === undefined ? [] : ['reasoning']),
    ...(known.requestCapabilities?.toolCall === true ? ['tools'] : []),
    ...(known.inputModalities?.includes('image') === true ? ['vision'] : []),
  ];
}

type Dimension = 'provider' | 'route' | 'effort' | 'availability' | 'features' | 'price';
type ModelFilter = {
  readonly dimension: Dimension;
  readonly row: PopupListRow;
  readonly includes: (entry: ModelPickerEntry) => boolean;
};

function filter(
  dimension: Dimension,
  id: string,
  label: string,
  includes: ModelFilter['includes'],
): ModelFilter {
  return { dimension, row: { id: `${dimension}:${id}`, label }, includes };
}

export function createModelViewFilters(
  entries: readonly ModelPickerEntry[],
  providerName: (id: string) => string,
  selected: ReadonlyMap<Dimension, ModelFilter>,
) {
  const providers = [...new Set(entries.map(({ provider }) => provider))].sort(compareCodeUnits);
  const routes = [...new Set(entries.map((entry) => entry.routeId ?? 'default'))].sort(
    compareCodeUnits,
  );
  const efforts = [...new Set(entries.flatMap((entry) => entry.effortTiers ?? []))];
  const choices = [
    {
      label: 'Provider',
      items: providers.map((id) =>
        filter('provider', id, scrubPopupText(providerName(id)), (entry) => entry.provider === id),
      ),
    },
    ...(routes.length < 2
      ? []
      : [
          {
            label: 'Route',
            items: routes.map((route) =>
              filter(
                'route',
                route,
                scrubPopupText(route),
                (entry) => (entry.routeId ?? 'default') === route,
              ),
            ),
          },
        ]),
    ...(efforts.length === 0
      ? []
      : [
          {
            label: 'Effort',
            items: efforts.map((tier) =>
              filter(
                'effort',
                tier,
                scrubPopupText(tier),
                (entry) => entry.effortTiers?.includes(tier) === true,
              ),
            ),
          },
        ]),
    {
      label: 'Availability',
      items: [
        filter('availability', 'available', 'Available', (entry) => entry.available),
        filter('availability', 'blocked', 'Needs attention', (entry) => !entry.available),
      ],
    },
    {
      label: 'Features',
      items: (
        [
          ['reasoning', 'Reasoning'],
          ['tools', 'Tools (declared)'],
          ['vision', 'Vision'],
        ] as const
      ).map(([id, label]) =>
        filter('features', id, label, (entry) => modelViewFeatures(entry).includes(id)),
      ),
    },
    {
      label: 'Pricing',
      items: [
        filter(
          'price',
          'metered',
          'Usage rates',
          (entry) =>
            entry.priceKind === 'metered' || (entry.priceKind === undefined && entry.priceKnown),
        ),
        filter('price', 'no-charge', 'No usage charge', (entry) => entry.priceKind === 'no-charge'),
        filter(
          'price',
          'unpriced',
          'Missing price',
          (entry) => entry.priceKind === 'unpriced' || !entry.priceKnown,
        ),
      ],
    },
  ];
  const rows: PopupListRow[] = [{ id: '\u0000clear', label: 'Clear filters', pinned: true }];
  const byId = new Map<string, ModelFilter>();
  for (const group of choices) {
    rows.push({ id: `group:${group.label}`, label: group.label, section: true });
    for (const choice of group.items) {
      byId.set(choice.row.id, choice);
      rows.push({
        ...choice.row,
        ...(selected.get(choice.dimension)?.row.id === choice.row.id ? { detail: 'Selected' } : {}),
      });
    }
  }
  return { rows, byId };
}

export class ModelViewFilters {
  readonly #selected = new Map<Dimension, ModelFilter>();
  get dimensions(): string[] {
    return [...this.#selected.keys()];
  }
  get count(): number {
    return this.#selected.size;
  }
  matches(entry: ModelPickerEntry): boolean {
    for (const { includes } of this.#selected.values()) if (!includes(entry)) return false;
    return true;
  }
  options(entries: readonly ModelPickerEntry[], providerName: (id: string) => string) {
    return createModelViewFilters(entries, providerName, this.#selected);
  }
  choose(id: string, byId: ReadonlyMap<string, ModelFilter>): void {
    if (id === '\u0000clear') {
      this.#selected.clear();
      return;
    }
    const chosen = byId.get(id);
    if (chosen === undefined) return;
    if (this.#selected.get(chosen.dimension)?.row.id === id)
      this.#selected.delete(chosen.dimension);
    else this.#selected.set(chosen.dimension, chosen);
  }
}
