import type { BuiltInProviderId } from '@relavium/llm';

/** A known provider's metadata — display name, base URL, its starter model, and the public pricing page (the ADR-0065 §1
 *  default `pricing_reference_url`, where a user finds a price to hand-enter). */
export interface ProviderMeta {
  readonly displayName: string;
  readonly baseUrl: string;
  /**
   * The provider's STARTER model: the ONE starter table of [ADR-0146](../../../../docs/decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md)
   * §6 (ruled 2026-11-24: the current family, every entry in the shipped catalogue, priced and a chat model). Every path that picks a model for a
   * provider reads it and no other spelling: the default a first setup and an environment-key consent write, the zero-config chat's model, the
   * live key check of the setup, `relavium provider test` and the doctor's deep tier. A test pins each entry against the
   * catalogue and greps the sources for a model id written by hand on those paths.
   */
  readonly starterModel: string;
  /** The provider's public pricing page — the default `llm_providers.pricing_reference_url` seeded on
   *  `provider add` (overridable with `--pricing-url`). A display-only pointer; NEVER fetched (not an egress
   *  target), so it needs no SSRF gate. Verified 2026-07-06 against each provider's live docs. */
  readonly pricingUrl: string;
}

/**
 * Built-in provider order shared by the legacy commands, onboarding, and the
 * deep doctor checks. Draft and historical identities use separate resolution.
 * The lock-step test pins alignment with the built-in factory set.
 */
export const KNOWN_PROVIDER_IDS = [
  'anthropic',
  'openai',
  'gemini',
  'deepseek',
] as const satisfies readonly BuiltInProviderId[];

export const KNOWN_PROVIDERS: Record<(typeof KNOWN_PROVIDER_IDS)[number], ProviderMeta> = {
  anthropic: {
    displayName: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    starterModel: 'claude-haiku-5-5',
    pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
  openai: {
    displayName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    starterModel: 'gpt-5.4-mini',
    pricingUrl: 'https://platform.openai.com/docs/pricing',
  },
  gemini: {
    displayName: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    starterModel: 'gemini-3.1-flash-lite',
    pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
  },
  deepseek: {
    displayName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    starterModel: 'deepseek-flash',
    pricingUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
  },
};

/** The official adapter's API path suffix and authentication mode for price matching. */
export const NATIVE_WIRE = {
  anthropic: { path: '/v1', auth: 'x-api-key' },
  deepseek: { path: '', auth: 'bearer' },
  gemini: { path: '/v1beta', auth: 'x-goog-api-key' },
  openai: { path: '', auth: 'bearer' },
} as const;
