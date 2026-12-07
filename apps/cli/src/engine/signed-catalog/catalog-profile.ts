import type { SignedCatalogChannel } from '@relavium/shared/signed-catalog';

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
): CatalogChannelProfile | undefined {
  return embeddedProfiles[channel];
}
