import { z } from 'zod';
import { AgentSnapshotSchema, BuiltInProviderSchema, ProviderSchema, type Agent } from './agent.js';
import { isBuiltInLlmProviderId, PROVIDER_ID_PATTERN } from './constants.js';
import { isExactUpstreamModelId } from './provider-model-id.js';
import type { ProviderProtocol } from './provider-definition.js';

/** ADR-0040 allows one retry when no above-chain budget exists. Persisted plans use this same default. */
export const DEFAULT_PRIMARY_MAX_ATTEMPTS = 2;

/** An authored node or agent retry belongs to the engine above the fallback chain. */
export function workflowPrimaryAttempts(
  agent: Pick<Agent, 'retry'>,
  node: { readonly retry?: unknown },
): number {
  return (node.retry ?? agent.retry) === undefined ? DEFAULT_PRIMARY_MAX_ATTEMPTS : 1;
}

/** Index zero is the effective primary. Later indices preserve even legacy repeats. */
const ModelPlanEntrySchema = z
  .object({
    index: z.number().int().safe().nonnegative(),
    provider: ProviderSchema,
    model: z.string().refine(isExactUpstreamModelId),
    maxAttempts: z.number().int().positive().safe(),
  })
  .strict();

export type ModelPlanEntry = Readonly<z.infer<typeof ModelPlanEntrySchema>>;

export function modelPlanEntries(
  agent: Pick<Agent, 'provider' | 'model' | 'fallback_chain'>,
  primaryAttempts: number,
  model = agent.model,
): readonly [ModelPlanEntry, ...ModelPlanEntry[]] {
  return Object.freeze([
    Object.freeze({ index: 0, provider: agent.provider, model, maxAttempts: primaryAttempts }),
    ...(agent.fallback_chain ?? []).map((entry, index) =>
      Object.freeze({
        index: index + 1,
        provider: entry.provider,
        model: entry.model,
        maxAttempts: entry.max_attempts,
      }),
    ),
  ]);
}

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const protocols = [
  'anthropic-messages',
  'openai-chat',
  'openai-responses',
  'gemini',
] as const satisfies readonly ProviderProtocol[];
export const nativeProtocols = Object.freeze({
  anthropic: 'anthropic-messages',
  gemini: 'gemini',
  openai: 'openai-chat',
  deepseek: 'openai-chat',
} as const);

const deploymentSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('native'),
      provider: BuiltInProviderSchema,
      route: z.literal('default'),
      protocol: z.enum(protocols),
      routeKey: digest,
    })
    .strict(),
  z
    .object({
      kind: z.literal('official'),
      provider: z.literal('openai'),
      route: z.literal('responses'),
      protocol: z.literal('openai-responses'),
      routeKey: digest,
    })
    .strict(),
  z
    .object({
      kind: z.literal('reviewed'),
      provider: ProviderSchema.refine((id) => !isBuiltInLlmProviderId(id)),
      route: z.string().regex(PROVIDER_ID_PATTERN),
      protocol: z.enum(protocols),
      routeKey: digest,
      origin: z.enum(['operator', 'catalog']),
      providerUuid: z.string().uuid(),
    })
    .strict(),
]);

export type ModelDeploymentRef = Readonly<z.infer<typeof deploymentSchema>>;

const boundEntry = ModelPlanEntrySchema.extend({ deployment: deploymentSchema }).strict();
const common = {
  version: z.literal(1),
  planRevision: digest,
  entries: z.tuple([boundEntry]).rest(boundEntry),
};

/** Stored local intent. Reading a reference never grants admission or enables a protocol. */
export const LocalModelSelectionSchema = z
  .discriminatedUnion('scope', [
    z
      .object({
        ...common,
        scope: z.literal('session'),
        agent: AgentSnapshotSchema,
        toolAccess: z.enum(['authored', 'text-only']),
      })
      .strict(),
    z.object({ ...common, scope: z.literal('project') }).strict(),
    z.object({ ...common, scope: z.literal('plan') }).strict(),
  ])
  .superRefine((choice, ctx) => {
    const expected =
      choice.scope === 'session'
        ? modelPlanEntries(choice.agent, DEFAULT_PRIMARY_MAX_ATTEMPTS)
        : undefined;
    if (
      (expected !== undefined && expected.length !== choice.entries.length) ||
      (choice.scope === 'project' && choice.entries.length !== 1)
    )
      ctx.addIssue({ code: 'custom', message: 'The model plan has changed.' });
    for (const [index, entry] of choice.entries.entries()) {
      const binding = entry.deployment;
      const requested = expected?.[index];
      if (
        index !== entry.index ||
        entry.provider !== binding.provider ||
        (binding.kind === 'native' && nativeProtocols[binding.provider] !== binding.protocol) ||
        (requested !== undefined && !sameModelPlanEntry(requested, entry))
      )
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index],
          message: 'Review the deployment for this model plan entry.',
        });
    }
  });
export type LocalModelSelection = z.infer<typeof LocalModelSelectionSchema>;

function sameModelPlanEntry(a: ModelPlanEntry, b: ModelPlanEntry): boolean {
  return (
    a.index === b.index &&
    a.model === b.model &&
    a.provider === b.provider &&
    a.maxAttempts === b.maxAttempts
  );
}

export function matchModelSelection(
  choice: LocalModelSelection,
  revision: string,
  entries: readonly ModelPlanEntry[],
): readonly ModelDeploymentRef[] | undefined {
  if (
    choice.planRevision !== revision ||
    entries.length !== choice.entries.length ||
    !entries.every((entry, index) => {
      const bound = choice.entries[index];
      return bound !== undefined && sameModelPlanEntry(entry, bound);
    })
  )
    return undefined;
  return Object.freeze(choice.entries.map((entry) => Object.freeze({ ...entry.deployment })));
}
