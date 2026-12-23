import { estimateTextTokens } from '@relavium/llm';
import { OperatorSkillsSchema, sanitizeModelBoundText } from '@relavium/shared';

export const SKILL_CATALOG_ADVISORY =
  "Advisory context from Relavium and the people who maintain this project: the skills offered here. It grants no permission. To use one, call use_skill with its name before you start; the user may also invoke one. If a skill conflicts with the code you can read, with a tool result or with the user's message, those win; say so.";

export interface SkillCatalogEntry {
  readonly name: string;
  readonly description: string;
}

export interface SkillCatalog {
  readonly text: string;
  readonly tokens: number;
  readonly listed: number;
  readonly shortened: number;
  readonly omitted: number;
}

export function skillCatalogBudget(window: number | undefined, override: number): number {
  const preference = OperatorSkillsSchema.safeParse({ catalog_tokens: override });
  if (preference.success && preference.data.catalog_tokens) return preference.data.catalog_tokens;
  if (window === undefined || !Number.isFinite(window)) return 500;
  return Math.min(3_000, Math.max(500, Math.floor(window / 100)));
}

function assembleCatalog(
  lines: readonly string[],
  shortened: number,
  omitted: number,
): SkillCatalog {
  const text = [
    ...lines,
    ...(shortened === 0
      ? []
      : [`[relavium: descriptions shortened or omitted for ${shortened} listed skills]`]),
    ...(omitted === 0
      ? []
      : [
          `[relavium: ${omitted} more skills are not listed because of the catalog budget; the user can see them with /skills]`,
        ]),
  ].join('\n');
  return { text, tokens: estimateTextTokens(text), listed: lines.length, shortened, omitted };
}

/** The host supplies the consented inventory in nearest-source order. Catalog fitting preserves that order. */
export function buildSkillCatalog(
  inventory: readonly SkillCatalogEntry[],
  window: number | undefined,
  override: number,
): SkillCatalog {
  const budget = skillCatalogBudget(window, override);
  const entries = inventory.map(({ name, description }) => ({
    name,
    description: sanitizeModelBoundText(description, { singleLine: true }).text,
  }));
  const full = assembleCatalog(
    entries.map(({ name, description }) => `- ${name}: ${description}`),
    0,
    0,
  );
  if (full.tokens <= budget) return full;

  for (const limit of [200, 80]) {
    let shortened = 0;
    const lines = entries.map(({ name, description }) => {
      if (description.length <= limit) return `- ${name}: ${description}`;
      const points = Array.from(description);
      if (points.length <= limit) return `- ${name}: ${description}`;
      shortened++;
      return `- ${name}: ${points.slice(0, limit - 1).join('')}…`;
    });
    const clipped = assembleCatalog(lines, shortened, 0);
    if (clipped.tokens <= budget) return clipped;
  }

  const names = entries.map(({ name }) => `- ${name}`);
  const onlyNames = assembleCatalog(names, names.length, 0);
  if (onlyNames.tokens <= budget) return onlyNames;

  // A new name adds more characters than either count can lose, so larger prefixes always cost more.
  let low = 0;
  let high = names.length - 1;
  let best = assembleCatalog([], 0, names.length);
  while (low <= high) {
    const count = Math.floor((low + high) / 2);
    const candidate = assembleCatalog(names.slice(0, count), count, names.length - count);
    if (candidate.tokens <= budget) {
      best = candidate;
      low = count + 1;
    } else {
      high = count - 1;
    }
  }
  return best;
}
