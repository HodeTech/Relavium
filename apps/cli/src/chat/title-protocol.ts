import { z } from 'zod';
import {
  TitleClaimSchema,
  UsageEvidenceSchema,
  UsageInvocationSchema,
  UsageDispositionSchema,
} from '@relavium/shared';

const count = z.number().int().nonnegative().safe();
const id = z.string().uuid();
const scope = { channel: id, attemptId: id };
const invocation = { invocation: UsageInvocationSchema };
const header = { ...scope, seq: count };
export const titleOpen = z.strictObject({
  ...header,
  kind: z.literal('open'),
  path: z.string().min(1).max(32768),
  identity: z.string().regex(/^[a-f0-9]{64}$/u),
  sessionId: z.string().min(1).max(256),
  model: z.string().min(1).max(512),
  claim: TitleClaimSchema,
});
export type TitleOpen = z.infer<typeof titleOpen>;
const outcome = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('unsent') }),
  z.strictObject({ kind: z.literal('uncertain') }),
  z.strictObject({
    kind: z.literal('measured'),
    from: count,
    to: count,
    usage: UsageEvidenceSchema,
  }),
]);
export const titleCommand = z.discriminatedUnion('kind', [
  titleOpen,
  z.strictObject({ ...header, kind: z.literal('prepare'), challenge: id }),
  z.strictObject({ ...header, ...invocation, kind: z.literal('route'), at: count, outcome }),
  z.strictObject({
    ...header,
    ...invocation,
    kind: z.literal('disposition'),
    disposition: UsageDispositionSchema,
    provisional: z.boolean(),
  }),
  z.strictObject({
    ...header,
    ...invocation,
    kind: z.literal('charge'),
    at: count,
    inputTokens: count,
    outputTokens: count,
    cacheReadTokens: count.optional(),
    cacheWriteTokens: count.optional(),
    priced: z.boolean(),
  }),
  z.strictObject({ ...header, kind: z.literal('close'), unsent: z.boolean() }),
]);
export type TitleCommand = z.infer<typeof titleCommand>;
type WithoutHeader<T> = T extends unknown ? Omit<T, keyof typeof header> : never;
export type TitleStep = WithoutHeader<TitleCommand>;
export const titleResponse = z.discriminatedUnion('kind', [
  z.strictObject({ ...header, kind: z.literal('ready'), challenge: id }),
  z.strictObject({ ...header, kind: z.literal('pending'), invocation: UsageInvocationSchema }),
  z.strictObject({
    ...header,
    kind: z.literal('route'),
    status: z.enum(['released', 'uncertain', 'settled']),
  }),
  z.strictObject({ ...header, kind: z.literal('ack') }),
  z.strictObject({ ...header, kind: z.literal('skip'), limit: z.literal(true).optional() }),
  z.strictObject({ ...header, kind: z.literal('failure') }),
]);
export type TitleResponse = z.infer<typeof titleResponse>;
export function checkedTitleFrame(value: unknown) {
  // The trusted sender also checks before serializing. Nothing reflected from an invalid frame.
  if (Buffer.byteLength(JSON.stringify(value)) > 262144)
    throw new Error('Title accounting frame unavailable.');
}
