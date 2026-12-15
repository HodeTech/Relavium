import { CATALOG_DIRECTORY_SEED } from './directory-seed.js';

// The current release packages every reviewed browser entry. Future display-only
// additions must stay outside provider definitions and route registries.
export const browserListings: readonly {
  readonly provider: string;
  readonly route: string;
  readonly model: string;
  readonly contextTokens: number;
  readonly maxOutputTokens: number;
}[] = [];

export const browserDirectory = CATALOG_DIRECTORY_SEED.map((row) => {
  const added = browserListings.filter((item) => item.provider === row.id).length;
  return {
    ...row,
    modelCount: row.modelCount + added,
    publishedModels: row.publishedModels + added,
  };
});
