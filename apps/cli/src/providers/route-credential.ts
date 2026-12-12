const MAX_CREDENTIAL_BYTES = 8 * 1024;

/** Credentials must fit the transport's header value grammar. */
export function isRouteCredential(value: string): boolean {
  return value.length <= MAX_CREDENTIAL_BYTES && /^[\x21-\x7E]+$/u.test(value);
}
