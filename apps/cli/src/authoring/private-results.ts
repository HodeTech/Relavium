import { z } from 'zod';
import type { InstructionStateDirectory } from '../instructions/owned-state.js';
import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { checkedDefinitionSnapshots } from './checked-definition-snapshots.js';
import {
  type PrivateArtifactUsage,
  PRIVATE_ARTIFACT_MAX_BYTES,
  assertPrivateArtifactQuota,
  measureTemporaryArtifacts,
} from './private-artifact-quota.js';
import type { PrivateAgentResult, PrivateAgentReview } from './private-agent.js';

const MAX_RESULTS = 128;
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const DISPLAY = z
  .object({
    kind: z.literal('untrusted-private-result'),
    owner: z.string().min(1).max(128),
    operationId: z.string().uuid(),
    definitionDigest: digest,
    provider: z.string().min(1).max(128),
    model: z.string().min(1).max(256),
    effort: z.string().min(1).max(64),
    status: z.enum(['completed', 'cancelled', 'failed']),
    clipped: z.boolean(),
    costMicrocents: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    usageComplete: z.boolean(),
    // Older local records lack a check against the original invocation.
    transferable: z.literal(true).optional(),
    text: z
      .string()
      .max(48000)
      .refine((value) => Buffer.byteLength(value) <= 192000),
  })
  .strict();
const RECORD = z.object({ display: DISPLAY, digest }).strict();
const STATE = z
  .object({
    version: z.literal(1),
    before: digest.nullable(),
    results: z.array(RECORD).max(MAX_RESULTS),
  })
  .strict();
export type KeptPrivateResult = z.infer<typeof RECORD>;

function unavailable(): never {
  throw new CliError(
    'invalid_invocation',
    'Private results changed or recovery is pending. Reopen the result list.',
  );
}
const snapshots = checkedDefinitionSnapshots({
  current: 'kept-results.json',
  pending: '.kept-results.pending',
  maxBytes: PRIVATE_ARTIFACT_MAX_BYTES / 2,
  unavailable,
  parse(raw) {
    const state = STATE.parse(raw);
    const ids = new Set<string>();
    for (const row of state.results) {
      if (
        ids.has(row.display.operationId) ||
        workflowSourceDigest(JSON.stringify(row.display)) !== row.digest
      )
        unavailable();
      ids.add(row.display.operationId);
    }
    return state;
  },
});

export function excludesInputValues(text: string, inputs: unknown): boolean {
  if (typeof inputs === 'object' && inputs !== null)
    return Object.values(inputs).every((value: unknown) => excludesInputValues(text, value));
  const value = String(inputs).trim();
  if (!value) return true;
  const quoted = JSON.stringify(value).slice(1, -1);
  return !text.includes(value) && !text.includes(quoted);
}

/** Keep only display data. No task, definition, input, transcript or
 * authority travels with the result. A stored cost is a point-in-time observation. */
export function privateDisplay(
  review: PrivateAgentReview,
  result: PrivateAgentResult,
): KeptPrivateResult {
  if (review.operationId !== result.operationId) unavailable();
  const display = DISPLAY.safeParse({
    kind: 'untrusted-private-result',
    owner: review.ownerSessionId,
    definitionDigest: review.digest,
    provider: review.recipient.provider,
    model: review.recipient.model,
    effort: review.effort,
    operationId: result.operationId,
    text: result.text,
    status: result.status,
    clipped: result.clipped,
    costMicrocents: result.costMicrocents,
    usageComplete: result.usageComplete,
    ...(excludesInputValues(result.text, review.inputs) ? { transferable: true } : {}),
  });
  if (!display.success) unavailable();
  return Object.freeze({
    display: Object.freeze(display.data),
    digest: workflowSourceDigest(JSON.stringify(display.data)),
  });
}

/** Every call runs under the shared artifacts claim or in non-mutating Plan inspection. */
export function resultCustody(folder: InstructionStateDirectory, allowRecovery = true) {
  const current = snapshots.settle(folder, allowRecovery);
  const results = current?.state.results ?? [];
  const currentSize = Number(current?.stat.size ?? 0n);
  const publish = (values: readonly KeptPrivateResult[], drafts?: PrivateArtifactUsage) => {
    if (values.length > MAX_RESULTS)
      throw new CliError(
        'invalid_invocation',
        'Private result capacity reached. Discard a kept result first.',
      );
    const bytes = Buffer.from(
      JSON.stringify({ version: 1, before: current?.digest ?? null, results: values }),
    );
    if (bytes.length > PRIVATE_ARTIFACT_MAX_BYTES / 2) unavailable();
    if (drafts !== undefined) {
      const temporary = measureTemporaryArtifacts(folder);
      assertPrivateArtifactQuota({
        records: temporary.records + drafts.records + values.length,
        bytes: temporary.bytes + drafts.bytes + 2 * Math.max(bytes.length, currentSize),
      });
    }
    snapshots.stage(folder, bytes);
  };
  return {
    records: results.length,
    reservedBytes: 2 * currentSize,
    list(owner: string) {
      return results
        .filter((row) => row.display.owner === owner)
        .map(({ display, digest }) => {
          const text = redactSourceExcerpt(display.text);
          return {
            digest,
            display: { ...display, text, clipped: display.clipped || display.text !== text },
          };
        });
    },
    keep(owner: string, row: KeptPrivateResult, drafts: PrivateArtifactUsage) {
      const fresh = RECORD.parse(row);
      const { display } = fresh;
      if (
        display.owner !== owner ||
        redactSourceExcerpt(display.text) !== display.text ||
        workflowSourceDigest(JSON.stringify(display)) !== fresh.digest
      )
        unavailable();
      const existing = results.find((v) => v.display.operationId === display.operationId);
      if (existing) {
        if (existing.digest !== fresh.digest) unavailable();
        return;
      }
      publish([...results, fresh], drafts);
    },
    discard(owner: string, id: string, expectedDigest: string) {
      const remaining = results.filter(
        (v) =>
          v.display.owner !== owner || v.display.operationId !== id || v.digest !== expectedDigest,
      );
      if (remaining.length === results.length) unavailable();
      publish(remaining);
    },
  };
}
