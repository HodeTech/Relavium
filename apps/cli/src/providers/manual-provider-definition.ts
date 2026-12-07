import {
  providerRouteCoordinates,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';

import { validateProviderDefinition, type ProviderDefinitionResult } from './definition-file.js';

export function manualProviderDefinition(fields: {
  readonly provider: string;
  readonly protocol: string;
  readonly base: string;
  readonly auth?: string;
  readonly localExecution?: boolean;
  readonly pricing?: string;
}): ProviderDefinitionResult {
  const { provider, protocol, base, auth, localExecution, pricing } = fields;
  const authMode =
    auth ??
    (protocol === 'anthropic-messages'
      ? 'x-api-key'
      : protocol === 'gemini'
        ? 'x-goog-api-key'
        : 'bearer');
  return validateProviderDefinition({
    schema_version: 1,
    id: provider,
    name: provider,
    protocol,
    base_url: base,
    auth: { mode: authMode },
    ...(pricing === undefined ? {} : { links: { pricing } }),
    ...(localExecution === true && authMode === 'none' ? { billing: { class: 'local' } } : {}),
    ...(protocol === 'openai-chat' || protocol === 'openai-responses'
      ? { discovery: { enabled: true } }
      : {}),
  });
}

export function appendManualChatModel(
  definition: ProviderDefinitionV1,
  input: {
    readonly route: string;
    readonly model: string;
    readonly context: number;
    readonly output: number;
    readonly streaming?: true;
  },
): ProviderDefinitionResult | undefined {
  const { route, model, context, output, streaming } = input;
  if (
    providerRouteCoordinates(definition, route) === undefined ||
    definition.models?.some(
      ({ id, route: idRoute }) => id === model && (idRoute ?? 'default') === route,
    ) === true
  )
    return undefined;
  return validateProviderDefinition({
    ...definition,
    models: [
      ...(definition.models ?? []),
      {
        id: model,
        kind: 'chat',
        ...(streaming === undefined ? {} : { capabilities: { streaming } }),
        ...(route === 'default' ? {} : { route }),
        limits: { context_tokens: context, max_output_tokens: output },
      },
    ],
  });
}

export function readManualLimit(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/u.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}
