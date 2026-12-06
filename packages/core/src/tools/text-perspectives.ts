import { z } from 'zod';
import { utf8ByteLength, type AbortSignalLike } from '@relavium/shared';
import { scrubSecrets } from '@relavium/llm';
import type { AuxiliaryRequestInput, AuxiliaryRequestResult } from '../engine/agent-session.js';

export const TEXT_PERSPECTIVES = [
  'summary',
  'clarity',
  'questions',
  'requirements',
  'organization',
  'tradeoffs',
] as const;
export const TextPerspectivesArgs = z
  .object({
    perspectives: z
      .array(z.enum(TEXT_PERSPECTIVES))
      .min(2)
      .max(3)
      .refine((items) => new Set(items).size === items.length, 'Choose distinct perspectives.'),
  })
  .strict();
export type TextPerspective = (typeof TEXT_PERSPECTIVES)[number];
export type TextPerspectivesRequest = z.output<typeof TextPerspectivesArgs>;
export type TextPerspectiveProgress =
  | { readonly kind: 'started'; readonly count: number }
  | {
      readonly kind: 'running';
      readonly index: number;
      readonly count: number;
      readonly perspective: TextPerspective;
    }
  | {
      readonly kind: 'settled';
      readonly index: number;
      readonly count: number;
      readonly perspective: TextPerspective;
      readonly status: 'completed' | 'unavailable' | 'cancelled' | 'not_started';
    }
  | {
      readonly kind: 'finished';
      readonly count: number;
      readonly completed: number;
      readonly notStarted: number;
      readonly status: 'completed' | 'partial' | 'cancelled';
    };
export interface TextPerspectiveTurnOptions {
  /** Trusted interactive host observation; receives no input or result text. */
  readonly onProgress: (event: TextPerspectiveProgress) => void;
}
export type TextPerspectiveResult =
  | { readonly perspective: TextPerspective; readonly status: 'completed'; readonly text: string }
  | {
      readonly perspective: TextPerspective;
      readonly status: 'unavailable' | 'cancelled';
    }
  | { readonly perspective: TextPerspective; readonly status: 'not_started' };
export type TextPerspectivesResult =
  | { readonly status: 'unavailable' | 'already_used' }
  | {
      readonly status: 'completed' | 'partial' | 'cancelled';
      readonly results: readonly TextPerspectiveResult[];
    };
export type TextPerspectivesDelegate = (
  request: TextPerspectivesRequest,
  signal: AbortSignalLike,
) => Promise<TextPerspectivesResult>;

export const TEXT_PERSPECTIVE_MAX_INPUT_BYTES = 16_000;
const MAX_OUTPUT_CHARS = 2_000;
const MAX_OUTPUT_BYTES = 8_000;

type SettledPerspective = Exclude<TextPerspectiveResult, { readonly status: 'not_started' }>;
function settlePerspective(
  perspective: TextPerspective,
  signal: AbortSignalLike,
  result: AuxiliaryRequestResult,
): SettledPerspective {
  if (signal.aborted || result.kind === 'cancelled') return { perspective, status: 'cancelled' };
  if (
    result.kind !== 'completed' ||
    result.stopReason !== 'stop' ||
    !result.content.every((part) => part.type === 'text' || part.type === 'reasoning') ||
    result.text.trim() === '' ||
    result.text.length > MAX_OUTPUT_CHARS ||
    utf8ByteLength(result.text) > MAX_OUTPUT_BYTES
  )
    return { perspective, status: 'unavailable' };
  const safe = scrubSecrets(result.text);
  return safe.length <= MAX_OUTPUT_CHARS && utf8ByteLength(safe) <= MAX_OUTPUT_BYTES
    ? { perspective, status: 'completed', text: safe }
    : { perspective, status: 'unavailable' };
}

function batchStatus(
  signal: AbortSignalLike,
  results: readonly TextPerspectiveResult[],
): 'completed' | 'partial' | 'cancelled' {
  if (signal.aborted || results.some((item) => item.status === 'cancelled')) return 'cancelled';
  return results.every((item) => item.status === 'completed') ? 'completed' : 'partial';
}

/** No worker data or instructions come from tool arguments. Each fixed lens
 * receives the exact same host-captured text through one accounted request. */
export function createTextPerspectivesDelegate(options: {
  readonly text: string;
  readonly model: string;
  readonly generate: (request: AuxiliaryRequestInput) => Promise<AuxiliaryRequestResult>;
  readonly onProgress: TextPerspectiveTurnOptions['onProgress'];
}): TextPerspectivesDelegate | undefined {
  const { text, model, generate, onProgress } = options;
  if (
    text.trim() === '' ||
    utf8ByteLength(text) > TEXT_PERSPECTIVE_MAX_INPUT_BYTES ||
    scrubSecrets(text) !== text
  )
    return undefined;
  let used = false;
  return async (request, signal) => {
    if (used) return { status: 'already_used' };
    if (signal.aborted) return { status: 'unavailable' };
    used = true; // Reserve synchronously, before any await or observer.
    const perspectives = TextPerspectivesArgs.parse(request).perspectives;
    const count = perspectives.length;
    const results: TextPerspectiveResult[] = [];
    onProgress({ kind: 'started', count });
    for (const [offset, perspective] of perspectives.entries()) {
      const index = offset + 1;
      if (signal.aborted) {
        results.push({ perspective, status: 'not_started' });
        onProgress({ kind: 'settled', index, count, perspective, status: 'not_started' });
        continue;
      }
      onProgress({ kind: 'running', index, count, perspective });
      if (signal.aborted) {
        results.push({ perspective, status: 'cancelled' });
        onProgress({ kind: 'settled', index, count, perspective, status: 'cancelled' });
        continue;
      }
      const result = await generate({
        prompt: 'text-perspective',
        model,
        user: JSON.stringify({ perspective, text }),
        maxOutputTokens: 700,
        signal,
      });
      // Budget/host refusals contain no provider error text. Infrastructure
      // faults from the accounted call deliberately propagate.
      const item = settlePerspective(perspective, signal, result);
      results.push(item);
      onProgress({ kind: 'settled', index, count, perspective, status: item.status });
      // A budget refusal or cancellation must not provoke further calls.
      if (result.kind === 'budget' || result.kind === 'busy' || item.status === 'cancelled') {
        for (const [offset, remaining] of perspectives.slice(index).entries()) {
          results.push({ perspective: remaining, status: 'not_started' });
          onProgress({
            kind: 'settled',
            index: index + offset + 1,
            count,
            perspective: remaining,
            status: 'not_started',
          });
        }
        break;
      }
    }
    const status = batchStatus(signal, results);
    onProgress({
      kind: 'finished',
      count,
      completed: results.filter((item) => item.status === 'completed').length,
      notStarted: results.filter((item) => item.status === 'not_started').length,
      status,
    });
    return { status, results };
  };
}
