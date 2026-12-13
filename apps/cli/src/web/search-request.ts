import { secretShapedRanges } from '@relavium/core';
import { z } from 'zod';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';

const phrase = z
  .string()
  .min(1)
  .max(1200)
  .refine(
    (value) =>
      value.length <= 1200 &&
      value.trim().length > 0 &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value) &&
      Array.from(value).length <= 600 &&
      value.trim().split(/\s+/u).length <= 75 &&
      !secretShapedRanges(value).length &&
      !untrustedSecretMaskRanges(value).length,
  );
const guided = z.object({ query: phrase }).strict();
const keyed = guided.extend({ maxResults: z.number().int().min(1).max(10).optional() });
const expanded = z.object({ query: phrase, objective: phrase, numResults: z.literal(5) }).strict();

/** Submit this same object to policy review, effect preparation and dispatch.
 * The original discovered validator must accept it without changing any field. */
export function prepareGuidedQuery(raw: unknown, parse: (value: unknown) => unknown) {
  const input = guided.safeParse(raw);
  if (!input.success) return undefined;
  const { query } = input.data;
  const request = Object.freeze({ query, objective: query, numResults: 5 as const });
  try {
    const exact = expanded.safeParse(parse(request));
    return exact.success && exact.data.query === query && exact.data.objective === query
      ? request
      : undefined;
  } catch {
    return undefined;
  }
}

export function prepareKeyedQuery(raw: unknown) {
  const input = keyed.safeParse(raw);
  if (!input.success) return undefined;
  return Object.freeze({
    query: input.data.query,
    numResults: input.data.maxResults ?? 5,
    type: 'auto' as const,
    contents: Object.freeze({ highlights: true }),
  });
}
