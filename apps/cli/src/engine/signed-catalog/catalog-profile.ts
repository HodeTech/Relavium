import type { SignedCatalogChannel } from '@relavium/shared/signed-catalog';

export const CATALOG_PUBLIC_BASE = 'https://hodetech.github.io/relavium-catalog';
export function catalogPublicBase(mirror?: string): string {
  return mirror === undefined ? CATALOG_PUBLIC_BASE : mirror.replace(/\/+$/u, '');
}

export interface CatalogChannelProfile {
  readonly channel: SignedCatalogChannel;
  readonly publicRoots: readonly string[];
  readonly base: string;
  readonly clientVersion?: string;
}

// Release qualification supplies channel-specific public pins. Fixture roots
// live only in tests, outside the shipped configuration.
const embeddedProfiles: Readonly<Partial<Record<SignedCatalogChannel, CatalogChannelProfile>>> =
  Object.freeze({});

export function catalogChannelProfile(
  channel: SignedCatalogChannel,
  mirror?: string,
): CatalogChannelProfile | undefined {
  const embedded = embeddedProfiles[channel];
  return embedded === undefined || mirror === undefined
    ? embedded
    : { ...embedded, base: catalogPublicBase(mirror) };
}
