import { z } from 'zod';
import { isAbsolute, resolve } from 'node:path';

export const MAX_PART = 2 * 1024 * 1024;
export const MAX_STORE = 10 * MAX_PART;
export const MAX_PARTS = 128;
export const MAX_REPORTS = 64;
export const MAX_BATCH = 256 * 1024;
export const MAX_EVENTS = 256;
export const MAX_PREVIEW = 24 * 1024;
export const MAX_WINDOW = 12;
export const id = z.string().regex(/^[0-9a-f]{32}$/u);
export const hash = z.string().regex(/^[0-9a-f]{64}$/u);
export const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const time = count.positive().max(8640000000000000);
export const identity = z.string().regex(/^[0-9a-f]{1,16}\.[0-9a-f]{1,16}\.[0-9a-f]{1,32}$/u);
const folderId = z
  .string()
  .max(132)
  .refine((v) => {
    const sides = v.split('-');
    return sides.length === 2 && sides.every((s) => identity.safeParse(s).success);
  });
export const location = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (path) =>
      isAbsolute(path) &&
      resolve(path) === path &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(path) &&
      Buffer.byteLength(path) <= 2048,
  );
export const options = z
  .object({
    folder: location,
    interval: count.min(1).max(300),
    minutes: z.union([z.literal(15), z.literal(30), z.literal(60), z.null()]),
    days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14)]),
  })
  .strict();
export type Options = z.infer<typeof options>;
export const destination = z
  .object({ path: location, parent: identity, folder: folderId })
  .strict();
export type Destination = z.infer<typeof destination>;
const control = { version: z.literal(1), owner: folderId, revision: id };
export const preferences = z
  .object({ ...control, settings: options, places: z.array(destination).max(48) })
  .strict();
export type Preferences = z.infer<typeof preferences>;
export const active = z
  .object({
    ...control,
    active: z.literal(true),
    generation: id,
    settings: options,
    destination,
    started: time,
    elapsed: count,
    until: time.nullable(),
  })
  .strict();
export type Grant = z.infer<typeof active>;
export const consent = z
  .discriminatedUnion('active', [
    active,
    z.object({ ...control, active: z.literal(false) }).strict(),
  ])
  .refine(
    (value) =>
      !value.active ||
      (value.settings.folder === value.destination.path &&
        value.until ===
          (value.settings.minutes === null
            ? null
            : value.started + value.settings.minutes * 60_000)),
  );
export type Consent = z.infer<typeof consent>;

export const losses = z
  .object({
    warn: count,
    error: count,
    fatal: count,
    rejected: count,
    interrupted: z.literal(true).optional(),
  })
  .strict();
export type Losses = z.infer<typeof losses>;
export const noLoss = (): Losses => ({ warn: 0, error: 0, fatal: 0, rejected: 0 });
export const hasLoss = (v: Losses) =>
  v.interrupted === true || v.warn + v.error + v.fatal + v.rejected > 0;
const logName = z.string().regex(/^log-[a-f0-9]{32}\.jsonl$/u);
export const reportName = z.string().regex(/^support-[a-f0-9]{32}\.txt$/u);
const size = count.positive().max(MAX_PART);
const stored = { id: identity, bytes: size, hash };
const part = z.object({ ...stored, name: logName }).strict();
const report = z.object({ ...stored, name: reportName, at: time }).strict();
export type Part = z.infer<typeof part>;
export type Report = z.infer<typeof report>;
export const recording = z
  .object({
    id,
    claim: identity,
    owner: hash,
    started: time,
    last: time,
    closed: z.boolean(),
    lost: losses,
    order: count,
    batch: hash.nullable(),
    parts: z.array(part).max(MAX_PARTS),
  })
  .strict();
export type Recording = z.infer<typeof recording>;
const pendingBase = { stage: z.string().regex(/^\.stage-[a-f0-9]{32}\.tmp$/u) };
const pending = z.discriminatedUnion('kind', [
  z.object({ ...pendingBase, kind: z.literal('report'), file: report }).strict(),
  z
    .object({
      ...pendingBase,
      kind: z.literal('log'),
      file: part,
      recording: id,
      batch: hash,
      lost: losses,
      order: count.positive(),
      at: time,
    })
    .strict(),
]);
export type Pending = z.infer<typeof pending>;
export const inventory = z
  .object({
    version: z.literal(1),
    owner: folderId,
    target: folderId,
    recordings: z.array(recording).max(MAX_PARTS),
    reports: z.array(report).max(MAX_REPORTS),
    pending: pending.nullable(),
    removing: z
      .object({ kind: z.enum(['log', 'report']), item: id })
      .strict()
      .nullable(),
  })
  .strict();
export type Inventory = z.infer<typeof inventory>;
export type Removal = NonNullable<Inventory['removing']>;
export const issue = z.enum([
  'busy',
  'unsupported',
  'unavailable',
  'unsafe',
  'expired',
  'withdrawn',
  'changed',
  'quota',
  'authority',
  'corrupt',
  'uncertain',
  'timeout',
  'disabled',
  'incomplete',
  'closed',
  'invalid',
]);
export type Issue = z.infer<typeof issue>;
export class DiagnosticIssue extends Error {
  constructor(readonly reason: Issue) {
    super(reason);
  }
}
export function check(value: unknown, reason: Issue = 'corrupt'): asserts value {
  if (!value) throw new DiagnosticIssue(reason);
}
export function failure(error: unknown): Issue {
  if (error instanceof DiagnosticIssue) return error.reason;
  if (
    error instanceof Error &&
    Object.getOwnPropertyDescriptor(error, 'message')?.value === 'diagnostic storage busy'
  )
    return 'busy';
  return 'unavailable';
}
