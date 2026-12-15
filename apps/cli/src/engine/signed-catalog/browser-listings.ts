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

// The reviewed directory already counts the entire publication. A display-only
// entry must never add to that count a second time.
export const browserDirectory = CATALOG_DIRECTORY_SEED;
