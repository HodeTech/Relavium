import { z } from 'zod';

import { UnsupportedRequestDataError } from './errors.js';
import type { LlmRequest } from './types.js';

export const PromptCacheHintSchema = z
  .object({ enabled: z.boolean(), ttl: z.enum(['5m', '1h']).optional() })
  .strict();

/** Inspect only fields that confer cache authority, on the detached data graph. */
export function assertOwnedCacheFields(payload: LlmRequest): void {
  if (payload.cache !== undefined && !PromptCacheHintSchema.safeParse(payload.cache).success) {
    throw new UnsupportedRequestDataError();
  }
  if (!Array.isArray(payload.messages)) return;
  for (const message of payload.messages) {
    if (!Array.isArray(message?.content)) continue;
    for (const part of message.content) {
      if (typeof part !== 'object' || part === null || !('cacheBreakpoint' in part)) continue;
      if (
        part.cacheBreakpoint !== undefined &&
        (part.type !== 'text' || part.cacheBreakpoint !== true)
      ) {
        throw new UnsupportedRequestDataError();
      }
    }
  }
}
