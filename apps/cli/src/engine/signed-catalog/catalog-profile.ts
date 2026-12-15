import type { SignedCatalogChannel } from '@relavium/shared/signed-catalog';

export const CATALOG_PUBLIC_BASE = 'https://catalog.relavium.ai';
export function catalogPublicBase(mirror?: string): string {
  return mirror === undefined ? CATALOG_PUBLIC_BASE : mirror.replace(/\/+$/u, '');
}

export interface CatalogChannelProfile {
  readonly channel: SignedCatalogChannel;
  readonly publicRoots: readonly string[];
  readonly base: string;
  readonly clientVersion?: string;
  readonly setupOnly?: true;
}

// ADR-0229. Only a client release can change these pins. A mirror changes the base alone.
const embeddedProfiles: Readonly<Partial<Record<SignedCatalogChannel, CatalogChannelProfile>>> =
  Object.freeze({
    stable: Object.freeze({
      channel: 'stable',
      base: CATALOG_PUBLIC_BASE,
      setupOnly: true,
      publicRoots: Object.freeze([
        'daMqp6n6HkuGiaJ1XQLVAJztd5Sx620S7mdoE8+87zo=',
        'z11dlLHMgMdUNqs70nf1powfiNX4fUIzZKLro0OgwB0=',
        'wPUL+ocoq/ybOPQWoTLqnjoFBx19EqOOL2MbcJna48g=',
      ]),
    }),
  });

export function catalogChannelProfile(
  channel: SignedCatalogChannel,
  mirror?: string,
): CatalogChannelProfile | undefined {
  const embedded = embeddedProfiles[channel];
  return embedded === undefined || mirror === undefined
    ? embedded
    : { ...embedded, base: catalogPublicBase(mirror) };
}
