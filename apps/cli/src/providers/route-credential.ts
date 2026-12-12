const MAX_CREDENTIAL_BYTES = 8 * 1024;

/** Credentials must fit the transport's header value grammar. */
export function isRouteCredential(value: string): boolean {
  return value.length <= MAX_CREDENTIAL_BYTES && /^[\x21-\x7E]+$/u.test(value);
}

/** The host derives the only permitted variable from the reviewed recipient. */
export function routeEnvironmentName(provider: string, route: string, routeKey: string) {
  return route === 'default'
    ? `RELAVIUM_PROVIDER_${provider.replaceAll('-', '_').toUpperCase()}_API_KEY`
    : `RELAVIUM_ROUTE_${routeKey.toUpperCase()}_API_KEY`;
}

export function hasRouteEnvironmentCredential(
  env: Readonly<Record<string, string | undefined>>,
  provider: string,
  route: string,
  routeKey: string,
) {
  const value = env[routeEnvironmentName(provider, route, routeKey)];
  return value !== undefined && isRouteCredential(value);
}
