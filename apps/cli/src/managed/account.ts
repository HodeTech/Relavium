import { z } from 'zod/v4';

import { CatalogWireError, parseWireJson } from '../engine/signed-catalog/wire-json.js';

const MAX_BYTES = 8192;
const reference = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u);
const instant = z.iso.datetime({ precision: 0 });
const interval = {
  interval: reference,
  start: instant,
  reset: instant,
  pausedSeconds: z.int().positive().max(31536000).optional(),
};
const shortWindow = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('absent') }),
  z.strictObject({
    state: z.literal('unopened'),
    next: z.enum(['first', 'next']),
    usedBps: z.literal(0),
  }),
  z.strictObject({ state: z.literal('active'), ...interval, usedBps: z.int().min(0).max(9999) }),
  z.strictObject({ state: z.literal('exhausted'), ...interval, usedBps: z.literal(10000) }),
  z.strictObject({
    state: z.literal('uncertain'),
    operation: reference,
    attempt: reference.optional(),
    candidate: instant,
  }),
]);
const validity = { asOf: instant, expires: instant };
const validLifetime = ({ asOf, expires }: { asOf: string; expires: string }) => asOf < expires;
const snapshot = z
  .strictObject({
    version: z.enum(['pilot-1', 'pilot-2']),
    ...validity,
    body: z.strictObject({
      kind: z.literal('account'),
      owner: reference,
      term: reference,
      revision: z.int().positive(),
      plan: z.enum(['free', 'one', 'plus', 'pro', 'ultra', 'max']),
      short: shortWindow,
    }),
  })
  .refine(validLifetime)
  .refine(({ version, body, asOf, expires }) => {
    const { short, plan } = body;
    const uncapped = plan === 'ultra' || plan === 'max';
    if (uncapped !== (short.state === 'absent')) return false;
    if (short.state === 'uncertain') {
      return short.candidate <= asOf && (version === 'pilot-2') === (short.attempt !== undefined);
    }
    if (!('start' in short)) return true;
    if (version === 'pilot-1' && short.pausedSeconds !== undefined) return false;
    const duration = (5 * 3600 + (short.pausedSeconds ?? 0)) * 1000;
    return (
      short.start <= asOf &&
      expires <= short.reset &&
      Date.parse(short.reset) - Date.parse(short.start) === duration
    );
  });
const errorReply = z.strictObject({
  version: z.literal('pilot-1'),
  ...validity,
  body: z.strictObject({
    kind: z.literal('error'),
    correlation: reference,
    reason: z.enum([
      'unauthenticated',
      'denied',
      'stale',
      'conflict',
      'unsupported',
      'expired',
      'cancelled',
      'unavailable',
    ]),
  }),
});
const reply = z.union([snapshot, errorReply.refine(validLifetime)]);

type Snapshot = z.infer<typeof snapshot>;
interface AccountContext {
  readonly owner: string;
  readonly version: Snapshot['version'];
  readonly now: number;
  /** Last accepted envelope for this owner, or null on an authoritative first read. */
  readonly previous: unknown;
}

type AccountResult =
  | { kind: 'refused'; reason: z.infer<typeof errorReply>['body']['reason'] }
  | { kind: 'observed'; snapshot: Snapshot }
  | {
      kind: 'pending';
      snapshot: Snapshot;
      lookup: { owner: string; operation: string; attempt: string } | null;
    };

function follows(previous: unknown, body: Snapshot['body']): boolean {
  if (previous === null) return true;
  // Restore validates the old shape even when its observation has since expired.
  const prior = snapshot.safeParse(previous);
  if (!prior.success || prior.data.body.owner !== body.owner) return false;
  const last = prior.data.body;
  // Zod normalizes both objects in schema order. A fresh envelope may repeat a body.
  return (
    body.revision > last.revision ||
    (body.revision === last.revision && JSON.stringify(body) === JSON.stringify(last))
  );
}

/** Disconnected observation only. Refusals never replace history or authorize a retry. */
export function readManagedAccount(bytes: Uint8Array, context: AccountContext): AccountResult {
  const unsupported = { kind: 'refused', reason: 'unsupported' } as const;
  const stale = { kind: 'refused', reason: 'stale' } as const;
  if (bytes.byteLength > MAX_BYTES) return unsupported;
  // The account contract permits one UTF-8 BOM, included in the byte limit.
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let input: unknown;
  try {
    // Validate integer values in the account schema. The catalog's token spelling
    // constraint would reject equivalent JSON numbers such as 2.0 and 2e0.
    input = parseWireJson(bom ? bytes.subarray(3) : bytes, MAX_BYTES, { kind: '{' });
  } catch (error) {
    if (error instanceof CatalogWireError) return unsupported;
    throw error;
  }
  const parsed = reply.safeParse(input);
  if (!parsed.success) return unsupported;
  const { body, version, asOf, expires } = parsed.data;
  if (body.kind === 'account' && version !== context.version) return unsupported;
  if (
    !Number.isSafeInteger(context.now) ||
    context.now < Date.parse(asOf) ||
    context.now >= Date.parse(expires)
  )
    return stale;
  if (body.kind === 'error') return { kind: 'refused', reason: body.reason };
  if (body.owner !== context.owner) return { kind: 'refused', reason: 'denied' };
  if (!follows(context.previous, body)) return stale;

  const observation = { version, asOf, expires, body };
  const { short } = body;
  if (short.state !== 'uncertain') return { kind: 'observed', snapshot: observation };
  return {
    kind: 'pending',
    snapshot: observation,
    lookup:
      short.attempt === undefined
        ? null
        : { owner: body.owner, operation: short.operation, attempt: short.attempt },
  };
}
