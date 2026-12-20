/** ADR-0240–0242. Live proposals are data, never a portable workflow or
 * an authorization. The host supplies the identity and admissions. */
import { z } from 'zod';

import { WorkerChoiceSchema, isWorkspaceRelativeDelegationFile } from './delegation.js';

export const ADAPTIVE_LIMITS = Object.freeze({
  tasks: 16,
  depth: 8,
  fanOut: 8,
  revisions: 16,
  operations: 32,
  concurrent: 4,
  requests: 128,
  perRevision: 32,
  retries: 8,
  repairs: 4,
  perTaskBytes: 65_536,
  evidenceBytes: 1_048_576,
  waitMs: 300_000,
  defaultMs: 900_000,
  maximumMs: 1_800_000,
});

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/u);
const ids = z
  .array(id)
  .max(ADAPTIVE_LIMITS.tasks)
  .refine((items) => new Set(items).size === items.length, 'Use each ID once.');
const prose = (max: number) =>
  z
    .string()
    // Check the literal input before trim can remove a Unicode separator.
    .refine(
      (value) =>
        !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value.replace(/[\n\t\r]/gu, '')) &&
        !/\{\{|\{%|(?:choice|work|adaptive)-[a-f0-9]{32}/iu.test(value),
      'Use plain instructions without templates or live references.',
    )
    .pipe(z.string().trim().min(1).max(max));
/** A grant names a literal POSIX spelling. Never normalize an alias into
 * a different grant. The host still verifies the actual filesystem. */
export function isAdaptiveReadPath(path: string): boolean {
  if (path === '.') return true;
  if (path.length > 512 || path !== path.trim()) return false;
  const clean = (value: string) =>
    isWorkspaceRelativeDelegationFile(value) &&
    !/[\\:\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) &&
    value.split('/').every((component) => !!component && component !== '.');
  const folded = path.normalize('NFKC');
  return clean(path) && clean(folded) && folded.split('/').length === path.split('/').length;
}
const input = z
  .object({
    id,
    kind: z.enum(['file', 'directory']),
    path: z
      .string()
      .refine(isAdaptiveReadPath, 'Use a canonical project-relative path.')
      .pipe(prose(512)),
  })
  .strict()
  .refine(
    (item) => item.path !== '.' || item.kind === 'directory',
    'The workspace is a directory.',
  );
const assignment = {
  instruction: prose(2000),
  reason: prose(400),
  choice: WorkerChoiceSchema,
  inputs: z.array(input).min(1).max(16),
  tools: z
    .array(z.enum(['read_file', 'list_directory', 'find_files', 'search_files']))
    .min(1)
    .max(4),
};
export const AdaptiveTaskSchema = z
  .object({
    ...assignment,
    id,
    role: z.enum(['review', 'verify']),
    dependsOn: ids,
    covers: ids,
    optional: z.boolean().optional(),
    continueFrom: z
      .object({ id, attempt: z.number().int().positive().max(128) })
      .strict()
      .optional(),
  })
  .strict();
export type AdaptiveTask = z.infer<typeof AdaptiveTaskSchema>;
export const AdaptivePlanSchema = z
  .object({
    goal: prose(2000),
    required: z
      .array(z.object({ id, deliverable: prose(400) }).strict())
      .min(1)
      .max(14),
    scout: z.object(assignment).strict(),
    reviewers: z.array(WorkerChoiceSchema).min(1).max(8),
    synthesis: WorkerChoiceSchema.optional(),
  })
  .strict();
export type AdaptivePlan = z.infer<typeof AdaptivePlanSchema>;
const operation = { operation: id };
const live = {
  ...operation,
  run: z.string().regex(/^adaptive-[a-f0-9]{32}$/u),
  base: z.number().int().min(1).max(ADAPTIVE_LIMITS.revisions),
};
const omissions = z
  .array(z.string().regex(/^(?:job|required):[a-z][a-z0-9_-]{0,39}$/u))
  .max(30)
  .refine((items) => new Set(items).size === items.length);
const runTask = { ...live, id, attempt: z.number().int().min(1).max(128) };
export const AdaptiveOperationSchema = z.discriminatedUnion('action', [
  z
    .object({ ...operation, action: z.literal('lookup'), page: z.number().int().min(1).max(4) })
    .strict(),
  z.object({ ...operation, action: z.literal('follow') }).strict(),
  z.object({ ...operation, action: z.literal('preview'), plan: AdaptivePlanSchema }).strict(),
  z.object({ ...operation, action: z.literal('start'), plan: AdaptivePlanSchema }).strict(),
  z
    .object({
      ...live,
      action: z.literal('observe'),
      after: z.number().int().nonnegative().safe(),
      waitMs: z.number().int().min(0).max(ADAPTIVE_LIMITS.waitMs).optional(),
    })
    .strict(),
  z
    .object({
      ...live,
      action: z.literal('revise'),
      reason: prose(400),
      tasks: z.array(AdaptiveTaskSchema).min(1).max(14),
    })
    .strict(),
  z
    .object({
      ...runTask,
      action: z.literal('repair'),
      reason: prose(400),
      instruction: prose(2000),
    })
    .strict(),
  z.object({ ...runTask, action: z.literal('answer'), question: id, answer: prose(2000) }).strict(),
  z.object({ ...runTask, action: z.literal('skip'), question: id }).strict(),
  z.object({ ...live, action: z.literal('pause') }).strict(),
  z.object({ ...live, action: z.literal('resume') }).strict(),
  z.object({ ...live, action: z.literal('stop'), id: id.optional() }).strict(),
  z.object({ ...live, action: z.literal('join'), omissions }).strict(),
]);
export type AdaptiveOperation = z.infer<typeof AdaptiveOperationSchema>;

export type AdaptiveStage = 'scout' | 'review' | 'verify' | 'synthesis';
export type AdaptiveJobState =
  | 'queued'
  | 'running'
  | 'question'
  | 'usable'
  | 'failed'
  | 'unknown'
  | 'blocked'
  | 'cancelled'
  | 'stale'
  | 'skipped';
export type AdaptiveStatus =
  | 'planning'
  | 'active'
  | 'paused'
  | 'settling'
  | 'complete'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'interrupted';
export interface AdaptiveJobView {
  readonly id: string;
  readonly role: AdaptiveStage;
  readonly revision: number;
  readonly attempt: number;
  readonly state: AdaptiveJobState;
  readonly dependsOn: readonly string[];
  readonly covers: readonly string[];
  readonly optional: boolean;
  readonly reason?: string;
  readonly question?: string;
}
export interface AdaptiveObservation {
  readonly run: string;
  readonly revision: number;
  readonly sequence: number;
  readonly status: AdaptiveStatus;
  readonly jobs: readonly AdaptiveJobView[];
  readonly gaps: readonly string[];
  readonly optionalOmissions?: readonly string[];
  readonly requests: number;
  readonly remainingMs: number;
}
