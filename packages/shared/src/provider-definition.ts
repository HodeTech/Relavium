import { z } from 'zod/v4';

import { offsetTime } from './iso-time.js';
import { utf8ByteLength } from './bytes.js';
import { extractEgressAuthority, isPrivateOrLocalHost } from './content.js';
import { isBuiltInLlmProviderId, isReservedProviderId, PROVIDER_ID_PATTERN } from './constants.js';
import {
  isExactUpstreamModelId,
  MAX_UPSTREAM_MODEL_ID_BYTES,
  UNSAFE_PROVIDER_PATH,
  UPSTREAM_MODEL_ID_MESSAGE,
} from './provider-model-id.js';

const invisible = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const literalLoopback = /^(?:https?):\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]+)?(?:\/|$)/iu;

/** A provider identity can be readable without having an executable connection. */
export const ProviderIdentitySchema = z
  .string()
  .regex(
    PROVIDER_ID_PATTERN,
    'Use 2–32 lowercase ASCII letters, digits or hyphens, starting with a letter or digit.',
  )
  .refine((id) => !isReservedProviderId(id), 'Choose an ID outside the reserved namespaces.');

export const CustomProviderIdentitySchema = ProviderIdentitySchema.refine(
  (id) => !isBuiltInLlmProviderId(id),
  'Choose an ID other than a built-in provider ID.',
);

function utf8String(maxBytes: number) {
  return z
    .string()
    .min(1)
    .max(maxBytes)
    .refine(
      (value) => utf8ByteLength(value) <= maxBytes && !invisible.test(value) && value.trim() !== '',
      `Use visible text within ${maxBytes} UTF-8 bytes.`,
    );
}

/** Preserve the exact upstream spelling, including case and internal slashes. */
export const UpstreamModelIdSchema = z
  .string()
  .min(1)
  .max(MAX_UPSTREAM_MODEL_ID_BYTES)
  .refine(isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE);

export const QualifiedModelReferenceSchema = z.strictObject({
  provider: ProviderIdentitySchema,
  model: UpstreamModelIdSchema,
});

export type QualifiedModelReference = z.infer<typeof QualifiedModelReferenceSchema>;

/** Only use implicit splitting in a grammar position that expects a qualified reference. */
export function parseQualifiedModelReference(
  text: string,
  explicitProvider?: string,
): QualifiedModelReference | undefined {
  const maxLength =
    explicitProvider === undefined ? MAX_UPSTREAM_MODEL_ID_BYTES + 33 : MAX_UPSTREAM_MODEL_ID_BYTES;
  if (text.length > maxLength) return undefined;
  const separator = explicitProvider === undefined ? text.indexOf('/') : -1;
  if (explicitProvider === undefined && separator < 1) return undefined;
  const parsed = QualifiedModelReferenceSchema.safeParse({
    provider: explicitProvider ?? text.slice(0, separator),
    model: text.slice(separator + 1),
  });
  return parsed.success ? parsed.data : undefined;
}

const apiProtocol = z.enum(['openai-chat', 'openai-responses', 'anthropic-messages', 'gemini']);
const auth = z.strictObject({
  mode: z.enum(['bearer', 'x-api-key', 'api-key', 'x-goog-api-key', 'none']),
});
// The URL format checker normalizes its output. Check the authored spelling separately.
const urlSyntax = z.url({ normalize: true });
const baseUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    if (utf8ByteLength(value) > 2048 || /[\s\\?#]/u.test(value) || invisible.test(value))
      return false;
    const authority = extractEgressAuthority(value);
    const path = /^(?:https?):\/\/[^/]+(\/.*)?$/iu.exec(value)?.[1] ?? '';
    return (
      authority !== null &&
      !authority.hasCredentials &&
      !UNSAFE_PROVIDER_PATH.test(path) &&
      (authority.scheme === 'https' ||
        (authority.scheme === 'http' && literalLoopback.test(value))) &&
      urlSyntax.safeParse(value).success
    );
  }, 'Use an HTTPS API base or a literal loopback HTTP base without credentials, a query or a fragment.')
  .meta({ format: 'uri' });

const publicLink = z
  .string()
  .max(2048)
  .refine((value) => {
    if (utf8ByteLength(value) > 2048 || /[\s\\?#]/u.test(value) || invisible.test(value))
      return false;
    const authored = extractEgressAuthority(value);
    if (authored?.scheme !== 'https' || authored.hasCredentials) return false;
    const normalized = urlSyntax.safeParse(value);
    if (!normalized.success) return false;
    const authority = extractEgressAuthority(normalized.data);
    return authority !== null && !isPrivateOrLocalHost(authority.host);
  }, 'Use a public HTTPS link without credentials, a query or a fragment.')
  .meta({ format: 'uri' });

const preset = z.enum([
  'openai-chat-compatible-v1',
  'openai-official-chat-v1',
  'openai-responses-stateless-v1',
  'anthropic-messages-v1',
  'gemini-v1',
  'deepseek-chat-v1',
]);
const presetProtocol: Readonly<Record<z.infer<typeof preset>, z.infer<typeof apiProtocol>>> = {
  'openai-chat-compatible-v1': 'openai-chat',
  'openai-official-chat-v1': 'openai-chat',
  'openai-responses-stateless-v1': 'openai-responses',
  'anthropic-messages-v1': 'anthropic-messages',
  'gemini-v1': 'gemini',
  'deepseek-chat-v1': 'openai-chat',
};

const compatibility = z.strictObject({
  output_field: z.enum(['max_tokens', 'max_completion_tokens']).optional(),
  system_role: z.enum(['system', 'developer']).optional(),
  text_parts: z.enum(['string', 'parts']).optional(),
  stream_usage: z.enum(['omit', 'include_usage']).optional(),
  usage_layout: z
    .enum(['openai', 'deepseek', 'responses', 'anthropic', 'gemini', 'evren'])
    .optional(),
  tool_choice: z.enum(['omit', 'auto_only', 'auto_required_named']).optional(),
  parallel_tools: z.enum(['omit', 'boolean']).optional(),
  tool_strict: z.union([z.literal('omit'), z.boolean()]).optional(),
  structured_output: z.enum(['omit', 'json_object', 'json_schema']).optional(),
  reasoning_control: z
    .enum([
      'omit',
      'openai-effort',
      'deepseek-thinking',
      'anthropic-thinking',
      'gemini-thinking',
      'evren-thinking',
    ])
    .optional(),
  reasoning_field: z.enum(['none', 'reasoning_content', 'reasoning']).optional(),
  reasoning_continuation: z.enum(['off', 'native-opaque', 'responses-encrypted']).optional(),
  prompt_cache: z.enum(['omit', 'provider_default', 'native_hint']).optional(),
  error_profile: z.enum(['standard', 'deepseek', 'evren']).optional(),
});

const positive = z.int().positive();
function boundedArray<Item extends z.ZodType>(item: Item, limit: number) {
  return z
    .custom<unknown[]>((value) => Array.isArray(value) && value.length <= limit, {
      message: `Use a list with at most ${limit} entries.`,
    })
    .pipe(z.array(item).max(limit));
}

const limits = z.strictObject({
  max_concurrency: positive.optional(),
  request_timeout_ms: positive.optional(),
  stream_idle_ms: positive.optional(),
  max_response_bytes: positive.optional(),
});
const jsonPointer = utf8String(256).refine(
  (pointer) => /^(?:\/(?:[^~/]|~[01])*){1,8}$/u.test(pointer),
  'Use a literal JSON Pointer with 1–8 segments.',
);
const capabilities = z.strictObject({
  streaming: z.boolean().optional(),
  tools: z.boolean().optional(),
  parallel_tools: z.boolean().optional(),
  vision: z.boolean().optional(),
  audio_input: z.boolean().optional(),
  structured_output: z.boolean().optional(),
  reasoning: z.boolean().optional(),
  prompt_cache: z.boolean().optional(),
});

/** Bounded account observations carry no execution, pricing or credential authority. */
export const ProviderModelObservationSchema = z
  .strictObject({
    id: UpstreamModelIdSchema,
    name: utf8String(128).optional(),
    kind: utf8String(64).optional(),
    contextTokens: positive.optional(),
    maxOutputTokens: positive.optional(),
    capabilities,
  })
  .refine(
    (model) =>
      model.contextTokens === undefined ||
      model.maxOutputTokens === undefined ||
      model.maxOutputTokens <= model.contextTokens,
    'Maximum output must fit the observed context window.',
  );
export type ProviderModelObservation = z.infer<typeof ProviderModelObservationSchema>;

/** A complete inventory can prove absence. Older filtered refreshes covered
 * only exact declarations on the approved route at the time of the read. */
export function accountModelListing(
  model: string,
  route: string,
  coverage: 'inventory' | 'legacy-filtered' | 'positive-only' | undefined,
  observed: ProviderModelObservation | undefined,
  approved: { readonly id: string; readonly route?: string | undefined } | undefined,
): 'listed' | 'not-listed' | 'unknown' {
  if (observed !== undefined) return observed.id === model ? 'listed' : 'unknown';
  if (coverage === 'inventory') return 'not-listed';
  return coverage === 'legacy-filtered' &&
    approved?.id === model &&
    (approved.route ?? 'default') === route
    ? 'not-listed'
    : 'unknown';
}

const discovery = z.strictObject({
  enabled: z.boolean().optional(),
  path: utf8String(512)
    .refine(
      (path) =>
        /^(?:\/)?[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/u.test(path) &&
        !UNSAFE_PROVIDER_PATH.test(path),
      'Use a relative discovery path without traversal, an origin or URL parameters.',
    )
    .optional(),
  shape: z.enum(['openai-data', 'anthropic-data', 'gemini-models', 'bare-array']).optional(),
  field_map: z
    .strictObject({
      id: jsonPointer.optional(),
      name: jsonPointer.optional(),
      kind: jsonPointer.optional(),
      context_tokens: jsonPointer.optional(),
      max_output_tokens: jsonPointer.optional(),
      streaming: jsonPointer.optional(),
      tools: jsonPointer.optional(),
      parallel_tools: jsonPointer.optional(),
      vision: jsonPointer.optional(),
      audio_input: jsonPointer.optional(),
      structured_output: jsonPointer.optional(),
      reasoning: jsonPointer.optional(),
      prompt_cache: jsonPointer.optional(),
    })
    .optional(),
});
const routeFields = {
  protocol: apiProtocol,
  base_url: baseUrl,
  auth,
  preset: preset.optional(),
  compat: compatibility.optional(),
  limits: limits.optional(),
  discovery: discovery.optional(),
};
export const ProviderRouteIdSchema = z
  .string()
  .regex(
    PROVIDER_ID_PATTERN,
    'Use a route ID with 2–32 lowercase ASCII letters, digits or hyphens.',
  );
const model = z.strictObject({
  id: UpstreamModelIdSchema,
  alias: UpstreamModelIdSchema.optional(),
  name: utf8String(128).optional(),
  kind: z.enum(['chat', 'image', 'audio', 'video', 'embedding', 'rerank', 'other']).optional(),
  route: ProviderRouteIdSchema.optional(),
  local_execution: z.literal(true).optional(),
  limits: z
    .strictObject({ context_tokens: positive.optional(), max_output_tokens: positive.optional() })
    .optional(),
  capabilities: capabilities.optional(),
  reasoning: z
    .strictObject({
      effortValues: boundedArray(utf8String(32), 16)
        .refine((values) => values.length > 0, 'Provide at least one effort value.')
        .optional(),
      budgetTokens: z
        .strictObject({ min: z.int().nonnegative(), max: positive.optional() })
        .optional(),
      toggle: z.literal(true).optional(),
    })
    .optional(),
  status: z.enum(['active', 'deprecated', 'retired']).optional(),
  retires_at: offsetTime.optional(),
  replacement: QualifiedModelReferenceSchema.optional(),
});

const definition = z.strictObject({
  schema_version: z.literal(1),
  id: ProviderIdentitySchema,
  name: utf8String(128),
  ...routeFields,
  description: z
    .string()
    .max(2048)
    .refine(
      (value) =>
        utf8ByteLength(value) <= 2048 && !invisible.test(value.replaceAll(/[\t\n\r]/gu, '')),
      'Use at most 2 KiB of text without control characters.',
    )
    .optional(),
  links: z
    .strictObject({
      docs: publicLink.optional(),
      signup: publicLink.optional(),
      terms: publicLink.optional(),
      pricing: publicLink.optional(),
    })
    .optional(),
  operator: z
    .strictObject({
      name: utf8String(128).optional(),
      type: z.enum(['company', 'public_sector', 'nonprofit', 'individual', 'unknown']).optional(),
      region: utf8String(128).optional(),
      data_use_note: utf8String(2048).optional(),
    })
    .optional(),
  routes: boundedArray(
    z.strictObject({ ...routeFields, id: ProviderRouteIdSchema }),
    15,
  ).optional(),
  models: boundedArray(model, 500).optional(),
  model_overrides: boundedArray(
    z.strictObject({ model: UpstreamModelIdSchema, compat: compatibility }),
    64,
  ).optional(),
  billing: z
    .strictObject({
      class: z.enum(['metered', 'credits', 'plan', 'free', 'local', 'unknown']).optional(),
      unit: utf8String(128).optional(),
      description: utf8String(2048).optional(),
    })
    .optional(),
});

export type ProviderDefinitionV1 = z.infer<typeof definition>;
type Route = Pick<ProviderDefinitionV1, 'protocol' | 'base_url' | 'auth' | 'preset' | 'compat'>;
type Issue = (path: (string | number)[], message: string) => void;

function selectProviderRoute(definition: ProviderDefinitionV1, route: string) {
  return route === 'default' ? definition : definition.routes?.find(({ id }) => id === route);
}

/** Project the exact discovery operation disclosed during approval and executed by the host. */
export function providerRouteDiscovery(definition: ProviderDefinitionV1, route: string) {
  const discovery = selectProviderRoute(definition, route)?.discovery;
  if (discovery === undefined || discovery.enabled === false) return undefined;
  return Object.freeze({
    ...discovery,
    path: '/' + (discovery.path ?? 'models').replace(/^\//u, ''),
  });
}

export function providerRouteCoordinates(definition: ProviderDefinitionV1, route: string) {
  const selected = selectProviderRoute(definition, route);
  if (selected === undefined) return undefined;
  // The definition schema checks the authored spelling before normalizing it for review.
  const normalized = urlSyntax.safeParse(selected.base_url);
  if (!normalized.success) return undefined;
  const authority = extractEgressAuthority(normalized.data);
  if (authority === null || (authority.scheme !== 'http' && authority.scheme !== 'https'))
    return undefined;
  const path = /^https?:\/\/[^/]+(\/.*)?$/u.exec(normalized.data)?.[1] ?? '';
  return {
    provider: definition.id,
    route,
    scheme: authority.scheme,
    host: authority.host,
    port: authority.port,
    basePath: path.replace(/\/$/u, ''),
    protocol: selected.protocol,
    authMode: selected.auth.mode,
    loopback: literalLoopback.test(selected.base_url),
  } as const;
}

export type ProviderRouteCoordinates = NonNullable<ReturnType<typeof providerRouteCoordinates>>;

/** The portable draft has a null account scope. Admission stores this exact projection. */
export function providerRouteIdentity(route: ProviderRouteCoordinates) {
  return [
    'route-v1',
    route.provider,
    route.route,
    route.scheme,
    route.host,
    route.port,
    route.basePath,
    route.protocol,
    route.authMode,
    null,
  ] as const;
}

export const ProviderDigestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
export type { ReviewedModelDeployment } from './reviewed-model-deployment.js';

export const ProviderCreditCapSchema = z
  .strictObject({
    provider: ProviderIdentitySchema,
    unit: z
      .string()
      .max(65)
      .regex(/^[a-z0-9][a-z0-9-]{1,31}:[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/u),
    scale: z.int().min(0).max(8),
    max_minor_units: z.int().positive(),
  })
  .refine(
    ({ provider, unit }) => unit.startsWith(provider + ':'),
    'The credit unit must belong to this provider.',
  );
export type ProviderCreditCap = z.infer<typeof ProviderCreditCapSchema>;

const nonMeteredClass = z.enum(['local', 'free', 'plan']);
const unpricedGrant = z.strictObject({
  model: UpstreamModelIdSchema,
  max_input_tokens: z.int().min(1).max(32_768),
  max_output_tokens: z.int().min(1).max(4096),
});
const credentialSource = z.enum(['keychain', 'environment', 'none']);
const bindingOperations = z
  .array(z.enum(['bind', 'discover', 'probe', 'generate']))
  .min(1)
  .max(4)
  .refine((operations) => new Set(operations).size === operations.length);

/** Private unicast only. Literal-loopback approval is a separate permission. */
export function normalizeProviderIntranetAddress(address: string): string | undefined {
  if (z.ipv4().safeParse(address).success) {
    return /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)/u.test(address)
      ? address
      : undefined;
  }
  if (!z.ipv6().safeParse(address).success || !/^f[cd][a-f0-9]{2}:/iu.test(address))
    return undefined;
  const normalized = urlSyntax.safeParse(`https://[${address}]`);
  return normalized.success ? extractEgressAuthority(normalized.data)?.host : undefined;
}

const intranetAddresses = boundedArray(utf8String(45), 16).refine((addresses) => {
  const normalized = addresses.map(normalizeProviderIntranetAddress);
  return (
    normalized.length > 0 &&
    !normalized.includes(undefined) &&
    new Set(normalized).size === normalized.length
  );
}, 'Use distinct private unicast IP addresses for the approved intranet route.');

export const ProviderBindingPolicyV1Schema = z.strictObject({
  schema_version: z.literal(1),
  bindings: boundedArray(
    z
      .strictObject({
        provider: CustomProviderIdentitySchema,
        route: ProviderRouteIdSchema,
        route_key: ProviderDigestSchema,
        definition_sha256: ProviderDigestSchema,
        credential_source: credentialSource,
        intranet_addresses: intranetAddresses.optional(),
        credit_cap: ProviderCreditCapSchema.optional(),
        non_metered_billing: nonMeteredClass.optional(),
        unpriced_grant: unpricedGrant.optional(),
        expires_at: z.iso
          .datetime({ offset: true })
          .refine((value) => /T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/u.test(value)),
        allow_operations: bindingOperations,
      })
      .refine(
        ({ provider, credit_cap, non_metered_billing, unpriced_grant }) =>
          (credit_cap === undefined || credit_cap.provider === provider) &&
          [credit_cap, non_metered_billing, unpriced_grant].filter((value) => value !== undefined)
            .length <= 1,
        'Use one spending authorization for the selected provider.',
      ),
    64,
  ).refine(
    (bindings) =>
      bindings.length !== 0 &&
      new Set(bindings.map(({ provider, route }) => `${provider}/${route}`)).size ===
        bindings.length,
  ),
});

export const ProviderRouteApprovalAuthoritySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('interactive'), credentialSource }),
  z.strictObject({
    kind: z.literal('policy'),
    credentialSource,
    policySha256: ProviderDigestSchema,
    expiresAt: z.int().positive(),
    operations: bindingOperations.refine((operations) => operations.includes('bind')),
    intranetAddresses: intranetAddresses.optional(),
    creditCap: ProviderCreditCapSchema.optional(),
    nonMeteredBilling: nonMeteredClass.optional(),
    unpricedGrant: unpricedGrant.optional(),
  }),
]);

export type ProviderRouteApprovalAuthority = z.infer<typeof ProviderRouteApprovalAuthoritySchema>;

export const ProviderRouteApprovalInputSchema = z.strictObject({
  provider: CustomProviderIdentitySchema,
  route: ProviderRouteIdSchema,
  routeKey: ProviderDigestSchema,
  definitionSha256: ProviderDigestSchema,
  draftRevision: z.int().positive(),
  expectedApprovalRevision: z.int().positive().nullable(),
  authority: ProviderRouteApprovalAuthoritySchema,
});

const usageLayouts = {
  'openai-chat': ['openai', 'deepseek', 'evren'],
  'openai-responses': ['responses'],
  'anthropic-messages': ['anthropic'],
  gemini: ['gemini'],
} satisfies Record<Route['protocol'], readonly string[]>;

const reasoningControls = {
  'openai-chat': ['openai-effort', 'deepseek-thinking', 'evren-thinking'],
  'openai-responses': ['openai-effort'],
  'anthropic-messages': ['anthropic-thinking'],
  gemini: ['gemini-thinking'],
} satisfies Record<Route['protocol'], readonly string[]>;

function checkRoute(route: Route, path: (string | number)[], issue: Issue): void {
  if (route.auth.mode === 'none' && !literalLoopback.test(route.base_url)) {
    issue([...path, 'auth', 'mode'], 'No-key mode requires a literal loopback address.');
  }
  if (route.preset !== undefined && presetProtocol[route.preset] !== route.protocol) {
    issue([...path, 'preset'], 'Choose a preset for this protocol.');
  }
  checkCompatibility(route.protocol, route.compat, [...path, 'compat'], issue);
}

function checkCompatibility(
  protocol: Route['protocol'],
  overlay: Route['compat'],
  path: (string | number)[],
  issue: Issue,
): void {
  if (overlay === undefined) return;
  if (protocol !== 'openai-chat') {
    for (const key of [
      'output_field',
      'system_role',
      'text_parts',
      'stream_usage',
      'reasoning_field',
    ] as const) {
      if (overlay[key] !== undefined)
        issue([...path, key], 'This field belongs to Chat Completions.');
    }
  }
  if (overlay.reasoning_continuation === 'responses-encrypted' && protocol !== 'openai-responses') {
    issue([...path, 'reasoning_continuation'], 'Encrypted continuation belongs to Responses.');
  }
  const layouts: readonly string[] = usageLayouts[protocol];
  if (overlay.usage_layout !== undefined && !layouts.includes(overlay.usage_layout)) {
    issue([...path, 'usage_layout'], 'Choose a usage layout for this protocol.');
  }
  const controls: readonly string[] = reasoningControls[protocol];
  if (
    overlay.reasoning_control !== undefined &&
    overlay.reasoning_control !== 'omit' &&
    !controls.includes(overlay.reasoning_control)
  ) {
    issue([...path, 'reasoning_control'], 'Choose a reasoning control for this protocol.');
  }
  if (
    overlay.error_profile !== undefined &&
    overlay.error_profile !== 'standard' &&
    protocol !== 'openai-chat'
  ) {
    issue([...path, 'error_profile'], 'This error profile belongs to Chat Completions.');
  }
}

/** Decode definition data. The host still owns normalized deployment identity and approval. */
export const ProviderDefinitionV1Schema = definition.superRefine((value, context) => {
  const issue: Issue = (path, message) => context.addIssue({ code: 'custom', path, message });
  checkRoute(value, [], issue);
  const routes = new Map<string, Route>([['default', value]]);
  for (const [index, route] of (value.routes ?? []).entries()) {
    if (routes.has(route.id)) issue(['routes', index, 'id'], 'Use a unique route ID.');
    else routes.set(route.id, route);
    checkRoute(route, ['routes', index], issue);
  }
  const modelProtocols = new Map<string, Set<Route['protocol']>>();
  const ids = new Set((value.models ?? []).map(({ id }) => id));
  const aliases = new Set<string>();
  const deployments = new Set<string>();
  for (const [index, model] of (value.models ?? []).entries()) {
    const { context_tokens: contextTokens, max_output_tokens: maxOutputTokens } =
      model.limits ?? {};
    if (
      contextTokens !== undefined &&
      maxOutputTokens !== undefined &&
      maxOutputTokens > contextTokens
    )
      issue(
        ['models', index, 'limits', 'max_output_tokens'],
        'Maximum output must fit the context window.',
      );
    const budget = model.reasoning?.budgetTokens;
    if (budget?.max !== undefined && budget.max < budget.min)
      issue(
        ['models', index, 'reasoning', 'budgetTokens', 'max'],
        'Maximum must be at least the minimum.',
      );
    const routeId = model.route ?? 'default';
    const route = routes.get(routeId);
    const deployment = JSON.stringify([routeId, model.id]);
    if (deployments.has(deployment))
      issue(['models', index, 'id'], 'Use a unique model ID within this route.');
    deployments.add(deployment);
    if (route === undefined) {
      issue(['models', index, 'route'], 'Choose a route declared by this provider.');
    } else {
      if (
        model.local_execution &&
        (route.auth.mode !== 'none' || !literalLoopback.test(route.base_url))
      )
        issue(
          ['models', index, 'local_execution'],
          'Confirm on-device execution only for an exact model on a keyless loopback route.',
        );
      const protocols = modelProtocols.get(model.id) ?? new Set<Route['protocol']>();
      protocols.add(route.protocol);
      modelProtocols.set(model.id, protocols);
    }
    if (model.alias !== undefined) {
      if (ids.has(model.alias) || aliases.has(model.alias))
        issue(['models', index, 'alias'], 'Choose a unique alias distinct from exact model IDs.');
      aliases.add(model.alias);
    }
  }
  const overrides = new Set<string>();
  for (const [index, override] of (value.model_overrides ?? []).entries()) {
    if (overrides.has(override.model))
      issue(['model_overrides', index, 'model'], 'Use one override per exact model ID.');
    overrides.add(override.model);
    for (const protocol of modelProtocols.get(override.model) ?? [value.protocol]) {
      checkCompatibility(protocol, override.compat, ['model_overrides', index, 'compat'], issue);
    }
  }
});

export type ProviderProtocol = ProviderDefinitionV1['protocol'];
export type ProviderPreset = NonNullable<ProviderDefinitionV1['preset']>;
export type ProviderProfileSettings = NonNullable<ProviderDefinitionV1['compat']>;

const DEFAULT_PRESET: Readonly<Record<ProviderProtocol, ProviderPreset>> = {
  'openai-chat': 'openai-chat-compatible-v1',
  'openai-responses': 'openai-responses-stateless-v1',
  'anthropic-messages': 'anthropic-messages-v1',
  gemini: 'gemini-v1',
};

const SHARED_DEFAULTS = Object.freeze({
  tool_choice: 'omit',
  parallel_tools: 'omit',
  tool_strict: 'omit',
  structured_output: 'omit',
  reasoning_control: 'omit',
  reasoning_continuation: 'off',
  prompt_cache: 'omit',
  error_profile: 'standard',
} satisfies ProviderProfileSettings);

const CHAT_DEFAULTS = Object.freeze({
  ...SHARED_DEFAULTS,
  output_field: 'max_tokens',
  system_role: 'system',
  text_parts: 'string',
  stream_usage: 'omit',
  usage_layout: 'openai',
  reasoning_field: 'none',
} satisfies ProviderProfileSettings);

const PRESET_SETTINGS = {
  'openai-chat-compatible-v1': CHAT_DEFAULTS,
  'openai-official-chat-v1': {
    ...CHAT_DEFAULTS,
    output_field: 'max_completion_tokens',
    stream_usage: 'include_usage',
    tool_choice: 'auto_required_named',
    parallel_tools: 'boolean',
    structured_output: 'json_schema',
    reasoning_control: 'openai-effort',
    prompt_cache: 'provider_default',
  },
  'openai-responses-stateless-v1': {
    ...SHARED_DEFAULTS,
    usage_layout: 'responses',
    tool_choice: 'auto_required_named',
    parallel_tools: 'boolean',
    structured_output: 'json_schema',
    reasoning_control: 'openai-effort',
  },
  'anthropic-messages-v1': {
    ...SHARED_DEFAULTS,
    usage_layout: 'anthropic',
    tool_choice: 'auto_required_named',
    reasoning_control: 'anthropic-thinking',
  },
  'gemini-v1': {
    ...SHARED_DEFAULTS,
    usage_layout: 'gemini',
    tool_choice: 'auto_required_named',
    structured_output: 'json_schema',
    reasoning_control: 'gemini-thinking',
  },
  'deepseek-chat-v1': {
    ...CHAT_DEFAULTS,
    usage_layout: 'deepseek',
    tool_choice: 'auto_required_named',
    structured_output: 'json_object',
    reasoning_control: 'deepseek-thinking',
    reasoning_field: 'reasoning_content',
    error_profile: 'deepseek',
  },
} satisfies Readonly<Record<ProviderPreset, ProviderProfileSettings>>;

export interface EffectiveProviderProfile {
  readonly protocol: ProviderProtocol;
  readonly preset: ProviderPreset;
  readonly compat: Readonly<ProviderProfileSettings>;
  readonly route: string;
}

/**
 * Resolve the reviewed data profile. Activation and limits for a dispatched
 * request remain the host's responsibility.
 */
export function resolveProviderProfile(
  definition: ProviderDefinitionV1,
  route: string,
  model?: string,
): EffectiveProviderProfile | undefined {
  const location = selectProviderRoute(definition, route);
  if (location === undefined || (model !== undefined && !isExactUpstreamModelId(model)))
    return undefined;
  const protocol = location.protocol;
  const inherited = protocol === definition.protocol;
  const preset =
    location.preset ?? (inherited ? definition.preset : undefined) ?? DEFAULT_PRESET[protocol];
  if (presetProtocol[preset] !== protocol) return undefined;
  const modelOverride = definition.model_overrides?.find((entry) => entry.model === model);
  const compat = {
    ...PRESET_SETTINGS[preset],
    ...(inherited ? definition.compat : undefined),
    ...(route === 'default' ? undefined : location.compat),
    ...modelOverride?.compat,
  };
  let invalid = false;
  checkCompatibility(protocol, compat, [], () => {
    invalid = true;
  });
  if (invalid) return undefined;
  return Object.freeze({ protocol, preset, compat: Object.freeze(compat), route });
}

/** Machine-readable shape; byte counts and cross-field checks also run through the decoder. */
export function providerDefinitionV1JsonSchema() {
  return z.toJSONSchema(ProviderDefinitionV1Schema, { target: 'draft-2020-12' });
}
