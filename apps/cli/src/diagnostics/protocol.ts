import { z } from 'zod';
import {
  count,
  hash,
  id,
  identity,
  issue,
  location,
  losses,
  MAX_BATCH,
  MAX_EVENTS,
  MAX_PARTS,
  MAX_PREVIEW,
  MAX_REPORTS,
  options,
  reportName,
  time,
} from './schema.js';
import { evidence, line, pageSize, selection } from './report.js';

const change = z.enum(['start', 'change', 'preferences']);
const target = { revision: hash, place: count.max(47) };
const remove = z.object({ kind: z.enum(['log', 'report']), item: id }).strict();
export const request = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('join'), candidate: identity }).strict(),
  z.object({ kind: z.literal('state') }).strict(),
  z.object({ kind: z.literal('repair'), revision: hash }).strict(),
  z.object({ kind: z.literal('prepare'), revision: hash, change, settings: options }).strict(),
  z.object({ kind: z.literal('confirm'), ticket: id }).strict(),
  z.object({ kind: z.literal('poll'), generation: id }).strict(),
  z.object({ kind: z.literal('retire'), generation: id }).strict(),
  z.object({ kind: z.literal('reserve'), generation: id, recording: id }).strict(),
  z
    .object({
      kind: z.literal('save'),
      generation: id,
      recording: id,
      previous: hash.nullable(),
      rows: z.array(line).min(1).max(MAX_EVENTS),
      lost: losses,
    })
    .strict(),
  z
    .object({
      kind: z.literal('finish'),
      generation: id,
      recording: id,
      previous: hash,
      lost: losses,
      lateFatalFrom: count.optional(),
    })
    .strict(),
  z.object({ kind: z.literal('stop'), generation: id, revision: id }).strict(),
  z.object({ kind: z.literal('collection'), ...target }).strict(),
  z.object({ kind: z.literal('incidents'), ...target, recording: id, offset: count }).strict(),
  z.object({ kind: z.literal('preview'), ...target, selected: selection, stamp: hash }).strict(),
  z.object({ kind: z.literal('remove'), ...target, selected: remove }).strict(),
]);
export type Request = z.infer<typeof request>;
const binding = z
  .object({ generation: id, revision: id, until: time.nullable(), interval: count.min(1).max(300) })
  .strict();
export type Binding = z.infer<typeof binding>;
const snapshot = z
  .object({
    settings: options,
    active: binding.nullable(),
    degraded: z.literal(true).optional(),
    repair: z.enum(['settings', 'consent', 'both']).optional(),
    revision: hash,
    places: z.array(location).max(48),
  })
  .strict();
export type Snapshot = z.infer<typeof snapshot>;
const review = {
  affected: count.max(MAX_PARTS).optional(),
  ticket: id,
  until: time.nullable(),
  settings: options,
  change,
};
const log = z
  .object({
    id,
    at: time,
    bytes: count,
    closed: z.boolean(),
    unconfirmed: z.boolean(),
    lost: losses,
  })
  .strict();
const report = z.object({ name: reportName, at: time, bytes: count }).strict();
export const answer = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('failed'), reason: issue }).strict(),
  z.object({ kind: z.literal('view'), state: snapshot }).strict(),
  z.object({ kind: z.literal('review'), ...review }).strict(),
  z.object({ kind: z.literal('repair'), ticket: id }).strict(),
  z.object({ kind: z.literal('active'), active: binding }).strict(),
  z
    .object({ kind: z.literal('saved'), active: binding, count: count.min(1).max(MAX_EVENTS) })
    .strict(),
  z.object({ kind: z.literal('reserved') }).strict(),
  z.object({ kind: z.literal('finished') }).strict(),
  z.object({ kind: z.literal('stopped') }).strict(),
  z
    .object({
      kind: z.literal('collection'),
      logs: z.array(log).max(MAX_PARTS),
      reports: z.array(report).max(MAX_REPORTS),
      uncertain: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('incidents'),
      latest: line.nullable(),
      lines: z.array(line).max(pageSize),
      gaps: z.boolean(),
      unconfirmed: z.boolean(),
      count,
      stamp: hash,
    })
    .strict(),
  z
    .object({
      kind: z.literal('preview'),
      ticket: id,
      path: location,
      bytes: count.positive().max(MAX_PREVIEW),
      output: evidence,
    })
    .strict(),
  z
    .object({
      kind: z.literal('removal'),
      ticket: id,
      path: location,
      at: time,
      bytes: count,
      selected: remove,
    })
    .strict(),
  z
    .object({ kind: z.literal('copied'), path: location, bytes: count.positive().max(MAX_PREVIEW) })
    .strict(),
  z.object({ kind: z.literal('removed') }).strict(),
]);
export type Answer = z.infer<typeof answer>;
export type Reply<K extends Answer['kind']> = Extract<Answer, { kind: K }>;
export const hello = z.object({ kind: z.literal('open'), home: location }).strict();
export const incoming = z.union([hello, request]);
export const outgoing = z.union([z.object({ kind: z.literal('ready') }).strict(), answer]);
export type Incoming = z.infer<typeof incoming>;
export type Outgoing = z.infer<typeof outgoing>;
const MAX_FRAME = MAX_BATCH * 2 + 8192;
function envelope<T>(payload: z.ZodType<T>) {
  return z
    .object({ version: z.literal(1), channel: id, sequence: count.positive(), payload })
    .strict();
}
export function frame<T>(shape: z.ZodType<T>, channel: string, sequence: number, payload: T) {
  const value = envelope(shape).parse({ version: 1, channel, sequence, payload });
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_FRAME) throw new Error('Oversized diagnostic message');
  return text;
}
export function readFrame<T>(
  shape: z.ZodType<T>,
  channel: string,
  sequence: number,
  input: unknown,
): T | undefined {
  if (typeof input !== 'string' || input.length > MAX_FRAME || Buffer.byteLength(input) > MAX_FRAME)
    return;
  try {
    const value = envelope(shape).parse(JSON.parse(input));
    if (value.channel !== channel || value.sequence !== sequence || JSON.stringify(value) !== input)
      return;
    return value.payload;
  } catch {
    return;
  }
}
