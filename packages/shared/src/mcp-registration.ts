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
  if ((transport !== 'http' && transport !== 'sse') || url === undefined || local === true)
    return false;
  const authority = extractEgressAuthority(url);
  return (
    authority?.scheme === 'https' &&
    !authority.hasCredentials &&
    !isPrivateOrLocalHost(authority.host)
  );
}

/** The LLM tool-name charset (Anthropic/OpenAI) — the namespaced id must match this exactly. */
const LLM_TOOL_NAME = /^[a-zA-Z0-9_-]+$/;
export const MAX_MCP_TOOL_ID_LENGTH = 128;

/**
 * The LLM-visible namespaced id `mcp_{server}_{tool}` — the tool name's non-charset bytes are mapped to `_`
 * (display only; routing uses the closure, not a name split). Returns `undefined` if the resulting id is not a
 * valid LLM tool id (e.g. an unsafe `serverId`, or an over-length id) so the caller drops the tool.
 */
export function namespacedMcpToolId(serverId: string, toolName: string): string | undefined {
  if (toolName.length > MAX_MCP_TOOL_ID_LENGTH) return undefined;
  const id = `mcp_${serverId}_${toolName.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  if (id.length > MAX_MCP_TOOL_ID_LENGTH || !LLM_TOOL_NAME.test(id)) {
    return undefined;
  }
  return id;
}
