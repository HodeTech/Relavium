import { soleMcpSecretName } from './secret-reference.js';
import { mcpServerNamespace, type McpServerRegistration } from '@relavium/shared';

import { containsCredentialText } from '../providers/definition-text-safety.js';

const MCP_CREDENTIAL_FIELD =
  /^(?:[\w-]*[-_])?(?:api[-_]?key|password|bearer|token|secret|authorization|credential)$/iu;

function isCredentialField(name: string): boolean {
  // Apply the shared URL credential vocabulary to the decoded field name.
  return MCP_CREDENTIAL_FIELD.test(name) || containsCredentialText('?' + name + '=example');
}

export function isMcpCredentialOption(argument: string): boolean {
  if (!argument.startsWith('-')) return false;
  const [name = ''] = argument.replace(/^--?/u, '').split('=', 1);
  return isCredentialField(name);
}

function hasMcpCredentialParameters(params: URLSearchParams): boolean {
  for (const [name, value] of params) {
    if (isCredentialField(name) || containsCredentialText(value)) return true;
  }
  return false;
}

export function parseMcpUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function unsafeUrl(value: string): boolean {
  const url = parseMcpUrl(value);
  return url === undefined || hasMcpUrlCredentialFields(url);
}

export function hasMcpUrlCredentialFields(url: URL): boolean {
  if (hasMcpCredentialParameters(url.searchParams)) return true;
  const inspect = (part: string) =>
    part.includes('=') && hasMcpCredentialParameters(new URLSearchParams(part));
  return url.hash
    .slice(1)
    .split(/[&?]/u)
    .some((part) => {
      if (part.includes('=')) return inspect(part);
      // Decode an encoded assignment or anchor without splitting a normal encoded value.
      try {
        return decodeURIComponent(part).split(/[&?]/u).some(inspect);
      } catch {
        return false;
      }
    });
}

/** Explicit tests also accept legacy literals in environment fields that do not identify credentials. */
export function hasUnsafeMcpRegistrationFields(
  registration: McpServerRegistration,
  options: { readonly allowLiteralEnvironment?: boolean } = {},
): boolean {
  const { name, url, env, command, args, auth } = registration;
  return (
    containsCredentialText([
      name,
      mcpServerNamespace(name),
      url,
      command,
      args,
      auth?.secret,
      Object.entries(env ?? {}),
    ]) ||
    args?.some(isMcpCredentialOption) === true ||
    (url !== undefined && unsafeUrl(url)) ||
    Object.entries(env ?? {}).some(
      ([variable, value]) =>
        soleMcpSecretName(value) === undefined &&
        (options.allowLiteralEnvironment !== true ||
          isCredentialField(variable) ||
          /[{}]/u.test(value)),
    )
  );
}
