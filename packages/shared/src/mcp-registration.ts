import { z } from 'zod';

import { extractEgressAuthority, isPrivateOrLocalHost } from './content.js';

/** A credential name is a reference. The host owns all destination approval and keychain resolution. */
export const McpBearerSecretNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);

export const McpNetworkAuthSchema = z
  .object({ mode: z.literal('bearer'), secret: McpBearerSecretNameSchema })
  .strict();
export type McpNetworkAuth = z.infer<typeof McpNetworkAuthSchema>;

export function mcpServerNamespace(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/gu, '_');
}

export function permitsMcpNetworkBearer(
  transport: string,
  url: string | undefined,
  local: boolean | undefined,
): boolean {
  if ((transport !== 'http' && transport !== 'sse') || url === undefined || local !== undefined)
    return false;
  const authority = extractEgressAuthority(url);
  return (
    authority?.scheme === 'https' &&
    !authority.hasCredentials &&
    !isPrivateOrLocalHost(authority.host)
  );
}
