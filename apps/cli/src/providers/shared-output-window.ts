import { DEFAULT_OUTPUT_TOKENS_ESTIMATE } from '@relavium/llm';
import { z } from 'zod/v4';

import {
  bundledFeatures,
  bundledProviderSetup,
  type CatalogFeatures,
} from '../engine/signed-catalog/setup-proposals.js';
import type { AdmittedProviderRoute } from './approved-route.js';
import { permitsCatalogDeployment } from './catalog-model-qualification.js';

export interface SharedOutputWindow {
  readonly context: number;
  readonly preferred?: number;
}

/**
 * Direct Chat Completions only. https://docs.subq.ai/endpoints/chat-completions-api/
 * reviewed 2026-12-18 recommends omission or >16,000 for reasoning plus the answer.
 * Keep our bounded attempt. Neither the recommendation nor the shared 4M ceiling
 * describes the maximum answer to a particular prompt.
 */
export function sharedOutputWindow(
  connection: Pick<
    AdmittedProviderRoute,
    | 'route'
    | 'definition'
    | 'catalogManaged'
    | 'credentialSource'
    | 'keyBindingRevision'
    | 'policyAuthority'
  >,
  model: string,
  facts: CatalogFeatures | undefined,
  contextLimit: number,
  maximum: number | undefined,
  clock: () => number,
): SharedOutputWindow | undefined {
  const { route, definition } = connection;
  if (
    route.provider !== 'subq' ||
    route.route !== 'default' ||
    model !== 'subq-savant-1.4' ||
    route.protocol !== 'openai-chat' ||
    route.scheme !== 'https' ||
    route.host !== 'api.subq.ai' ||
    route.port !== 443 ||
    route.basePath !== '/v1' ||
    route.authMode !== 'bearer'
  )
    return undefined;
  const context = Math.min(4_000_000, contextLimit);
  const reviewed =
    connection.catalogManaged === true &&
    connection.credentialSource === 'keychain' &&
    (connection.keyBindingRevision ?? 0) > 0 &&
    connection.policyAuthority === undefined &&
    facts?.reasoning === 'documented' &&
    facts === bundledFeatures(route.provider, route.route, model) &&
    permitsCatalogDeployment(
      bundledProviderSetup(route.provider),
      definition,
      route.route,
      model,
      clock(),
      true,
    );
  if (!reviewed) return { context };
  // Retain the existing default in narrower windows. Larger authored
  // requests remain eligible when they fit.
  const preferred = context > 16_384 ? 16_384 : DEFAULT_OUTPUT_TOKENS_ESTIMATE;
  return { context, preferred: Math.min(preferred, maximum ?? preferred) };
}

const tokens = z.number().int().positive();
const bounded = z.union([
  z
    .object({ max_tokens: tokens, max_completion_tokens: z.never().optional() })
    .transform((value) => value.max_tokens),
  z
    .object({ max_completion_tokens: tokens, max_tokens: z.never().optional() })
    .transform((value) => value.max_completion_tokens),
]);

/** Apply the portable byte guard to the final body, including framing and tools.
 * This is a conservative local check, not a provider tokenizer. */
export function fitsSharedWindow(window: SharedOutputWindow, body: unknown): boolean {
  if (typeof body !== 'string') return false;
  const remaining = window.context - Buffer.byteLength(body);
  if (remaining < 1) return false;
  try {
    const parsed = bounded.safeParse(JSON.parse(body));
    return parsed.success && parsed.data <= remaining;
  } catch {
    // A non-JSON body has no verifiable bound. Keep its contents private.
    return false;
  }
}
