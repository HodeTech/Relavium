import { ToolUnavailableError } from '@relavium/core';
import type {
  EgressCapability,
  EgressRequest,
  EgressResponse,
  ToolHostCallOptions,
} from '@relavium/core';
import {
  connectValidated,
  nodeEgressDeps,
  readBounded,
  SafeEgressError,
  withEgressTimeout,
  type EgressDeps,
} from '@relavium/db';
import type { AbortSignalLike } from '@relavium/shared';

import { EgressCapabilityError, EgressDeniedError } from './errors.js';

/**
 * The host-side `egress` capability arm (2.5.E Step 3, [ADR-0057](../../../../../docs/decisions/0057-cli-chat-modes-and-per-tool-approval.md)) —
 * the text-shaped `EgressCapability.fetch` the engine's `http_request` / `web_search` / `mcp_call`-via-http
 * tools dispatch through. It is a thin caller of the **shared** SSRF mechanism ([safe-egress.ts](../../../../../packages/db/src/safe-egress.ts),
 * `connectValidated`) — the same connect-by-validated-IP primitive media egress uses, never a second parser.
 *
 * Policy (distinct from media's): it does **NOT follow redirects**. The engine's `enforcePolicy` validated
 * only the ORIGINAL url against the exact-FQDN `allowedDomains` allowlist, so following a `3xx` to a different
 * host would bypass that allowlist (the SSRF range-block alone does not). Instead, **any** status (incl. a
 * `3xx`) is returned to the model with its `Location` header so the model can re-issue a re-validated call.
 * The opaque `credentialRef` is resolved host-side ({@link NodeEgressCapabilityConfig.resolveCredential}) and
 * attached as a bearer header INSIDE this trusted boundary — the raw secret never reaches the engine
 * ([ADR-0006](../../../../../docs/decisions/0006-os-keychain-for-api-keys.md)).
 */

/** A 1 MiB raw-body cap (the model-facing result is further bounded by the registry to ~50 KiB). */
const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

export interface NodeEgressCapabilityConfig {
  /** The raw response-body byte cap (default 1 MiB); an over-size response fails `too_large`. */
  readonly maxResponseBytes?: number;
  /** Overall request timeout in ms (default 30000). */
  readonly timeoutMs?: number;
  /**
   * Resolve an opaque `credentialRef` to its secret VALUE, host-side (the keychain) — never logged, never
   * returned to the engine. Absent (or an unresolved ref) ⇒ the request proceeds with no credential (a
   * provider that requires one returns 401, surfaced to the model — never a crash).
   */
  readonly resolveCredential?: (ref: string) => Promise<string | undefined>;
  /** Injectable egress deps (Node DNS + pinned HTTPS by default; faked in tests). */
  readonly deps?: EgressDeps;
  /** Only the chat HTTP arm has a reviewed, single-hop request. */
  readonly reviewedChat?: true;
}

export function createNodeEgressCapability(
  config: NodeEgressCapabilityConfig = {},
): EgressCapability {
  const maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deps = config.deps ?? nodeEgressDeps;
  const decoder = new TextDecoder();

  return {
    fetch: (
      request: EgressRequest,
      signal?: AbortSignalLike,
      options?: ToolHostCallOptions,
    ): Promise<EgressResponse> => {
      let entryRefused = false;
      let entryFailure: unknown;
      const supplied = options?.retainWork;
      const work: ToolHostCallOptions | undefined =
        supplied === undefined
          ? undefined
          : {
              retainWork: <T>(factory: () => Promise<T>): Promise<T> => {
                let factoryFailure: { readonly error: unknown } | undefined;
                try {
                  return supplied(() => {
                    try {
                      return factory();
                    } catch (error) {
                      factoryFailure = { error };
                      throw error;
                    }
                  });
                } catch (error) {
                  if (factoryFailure === undefined || !Object.is(factoryFailure.error, error)) {
                    entryRefused = true;
                    entryFailure = error;
                  }
                  throw error;
                }
              },
            };
      const invoke = async (): Promise<EgressResponse> => {
        try {
          // Resolve the opaque credentialRef host-side and attach it as a bearer header INSIDE the trusted
          // boundary — the raw secret never crosses back into the engine. No ref / no resolver / a resolver that
          // THROWS (a native-keychain fault) all ⇒ no header: the request proceeds credential-less per the
          // documented "never a crash" contract — a provider that needs the credential returns 401, surfaced to
          // the model. `resolveCredentialSafely` degrades a rejecting resolver to `undefined` rather than failing.
          const credential =
            request.credentialRef === undefined
              ? undefined
              : await resolveCredentialSafely(config.resolveCredential, request.credentialRef);
          const headers = mergeEgressHeaders(request.headers, credential);
          return await withEgressTimeout(
            signal,
            timeoutMs,
            async (sig, nativeWork) => {
              const response = await connectValidated(
                request.url,
                {
                  // No `localEndpoint`: this arm is model-facing, so there is no author to have opted one in.
                  // Fail-closed on private targets, unchanged (ADR-0088 §4 replaced the old `allowPrivate: false`
                  // with an absent policy, which says the same thing without a flag one edit away from `true`).
                  method: request.method,
                  headers,
                  ...(request.body === undefined ? {} : { body: request.body }),
                },
                deps,
                sig,
                nativeWork,
              );
              // NO redirect following (allowedDomains bypass — see the file header): return ANY status, with the
              // raw body read under the size cap and decoded as UTF-8 text.
              const bytes = await readBounded(response.body, maxResponseBytes, response.dispose);
              return {
                status: response.status,
                headers: response.headers ?? {},
                body: decoder.decode(bytes),
              };
            },
            work,
          );
        } catch (error) {
          if (entryRefused && Object.is(error, entryFailure)) throw error;
          if (config.reviewedChat && error instanceof SafeEgressError && error.failedBeforeConnect)
            throw new ToolUnavailableError('http_request', 'egress');
          throw classifyEgressError(error);
        }
      };
      return work?.retainWork === undefined ? invoke() : work.retainWork(invoke);
    },
  };
}

/**
 * Merge the model-supplied request headers with the host-resolved credential so the resolved credential ALWAYS
 * wins deterministically. `request.headers` is model-controlled, so it may carry an `Authorization` in any case
 * (or a duplicate) — when a credential is resolved, every case variant of `authorization` is dropped BEFORE the
 * canonical `authorization: Bearer …` is set, so the wire never carries a stale/ambiguous auth header. With no
 * resolved credential, the model headers pass through unchanged (the `Host`/framing strip still applies in
 * `sanitizeHopHeaders`).
 */
function mergeEgressHeaders(
  modelHeaders: Readonly<Record<string, string>> | undefined,
  credential: string | undefined,
): Record<string, string> {
  // Trim the resolved credential: a stored key pasted with a trailing newline is a common footgun, and an
  // untrimmed CR/LF in the value would be dropped by sanitizeHopHeaders' request-splitting guard — sending the
  // request UNauthenticated with no diagnostic. Trimming keeps the common case working (an internal CR/LF is a
  // malformed token that legitimately fails downstream).
  const trimmed = credential?.trim();
  const hasCredential = trimmed !== undefined && trimmed.length > 0;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(modelHeaders ?? {})) {
    if (hasCredential && key.trim().toLowerCase() === 'authorization') continue; // resolved credential wins
    out[key] = value;
  }
  if (hasCredential) {
    out['authorization'] = `Bearer ${trimmed}`;
  }
  return out;
}

/**
 * Resolve a `credentialRef` host-side, degrading an absent OR **rejecting** resolver to `undefined` so a
 * native-keychain fault proceeds credential-less (the documented "never a crash" contract) instead of failing
 * the whole request. A swallowed throw here is the intended fail-soft — NOT a silent secret error (the secret
 * value itself is never touched on this path).
 */
async function resolveCredentialSafely(
  resolveCredential: ((ref: string) => Promise<string | undefined>) | undefined,
  ref: string,
): Promise<string | undefined> {
  if (resolveCredential === undefined) return undefined;
  try {
    return await resolveCredential(ref);
  } catch {
    return undefined;
  }
}

/**
 * Map the shared {@link SafeEgressError} to the host error taxonomy: an SSRF range-block or non-HTTPS/
 * credentialed-url denial is a **deterministic** {@link EgressDeniedError} (fatal `tool_denied` — re-issuing
 * re-denies, never burns the node-retry budget); a transient network/size failure is an
 * {@link EgressCapabilityError} (retryable `tool_failed`). The shared message is already a tool-agnostic,
 * reason-only `egress …` string (no url/IP/bytes), so it is passed through verbatim — the SAME arm backs
 * `http_request`, `web_search`, and http-transport `mcp_call`, and the registry attaches the actual invoking
 * tool id when it surfaces the error, so an arm-side `http_request:` prefix would MISATTRIBUTE a `web_search`
 * failure. An abort is classified `cancelled` by the registry's cancel-precedence regardless of this class.
 */
function classifyEgressError(error: unknown): Error {
  if (error instanceof SafeEgressError) {
    if (error.code === 'insecure_url' || error.code === 'blocked_host') {
      return new EgressDeniedError(error.message);
    }
    return new EgressCapabilityError(error.message);
  }
  return error instanceof Error ? error : new EgressCapabilityError('egress request failed');
}
