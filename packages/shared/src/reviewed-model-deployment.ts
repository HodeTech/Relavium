import { z } from 'zod';

import { ProviderSchema } from './agent.js';
import { isBuiltInLlmProviderId, PROVIDER_ID_PATTERN } from './constants.js';
import { isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE } from './provider-model-id.js';

/** Durable selection of an approved custom deployment. This record carries no credential or permission. */
export const ReviewedModelDeploymentSchema = z
  .object({
    provider: ProviderSchema.refine((id) => !isBuiltInLlmProviderId(id)),
    model: z.string().refine(isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE),
    route: z.string().regex(PROVIDER_ID_PATTERN),
    routeKey: z.string().regex(/^[a-f0-9]{64}$/u),
  })
  .strict();

export type ReviewedModelDeployment = z.infer<typeof ReviewedModelDeploymentSchema>;
