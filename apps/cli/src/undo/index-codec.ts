import { isAbsolute, normalize } from 'node:path';

import { z } from 'zod';

import { UNDO_DIRECTORY_LIMIT, UNDO_FILE_LIMIT } from './files.js';
export const UNDO_INDEX_LIMIT = 8 * 1024 * 1024;
export const UNDO_LINE_LIMIT = 16 * 1024;

const integer = z.number().int().safe().nonnegative();
const ordinal = integer.min(1);
const path = z
  .string()
  .refine(
    (value) =>
      value.length > 0 &&
      !value.includes('\0') &&
      isAbsolute(value) &&
      normalize(value) === value &&
      Buffer.byteLength(value) <= 4096 &&
      Buffer.from(value, 'utf8').toString('utf8') === value,
    'invalid undo path',
  );
const identity = z
  .object({
    dev: z.string().regex(/^(?:0|[1-9]\d{0,19})$/u),
    ino: z.string().regex(/^[1-9]\d{0,19}$/u),
    birthNs: z.string().regex(/^[1-9]\d{0,24}$/u),
  })
  .strict();
const content = z
  .object({
    bytes: integer.max(UNDO_FILE_LIMIT),
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  })
  .strict();
const file = content.extend({ identity });
const creationProfile = z
  .object({ uid: integer.max(0xffffffff), gid: integer.max(0xffffffff), mode: integer.max(0o777) })
  .strict();
const directory = z.object({ path, identity }).strict();

const KeptReason = z.enum([
  'changed since',
  'gone now',
  'exists now',
  'not empty',
  'later change kept',
  'copy missing',
  'copy damaged',
  'outside scope now',
  'in use',
  'unreadable now',
  'failed',
  'needs inspection',
]);

const v = z.literal(1);
const entryPosition = { v, n: ordinal };
const revertPosition = { v, id: ordinal };

const UndoEntrySchema = z
  .object({
    ...entryPosition,
    t: z.literal('entry'),
    u: ordinal,
    at: integer,
    op: z.enum(['write', 'create', 'delete', 'move', 'mkdir']),
    path,
    from: path.optional(),
    sourceIdentity: identity.optional(),
    creationProfile: creationProfile.optional(),
    pre: file.optional(),
    post: content.optional(),
    plannedDirs: z.array(path).max(UNDO_DIRECTORY_LIMIT).optional(),
  })
  .strict();

const UndoRecordSchema = z.discriminatedUnion('t', [
  UndoEntrySchema,
  z.object({ ...entryPosition, t: z.literal('void') }).strict(),
  z
    .object({
      ...entryPosition,
      t: z.literal('settlement'),
      identity: identity.optional(),
      dirs: z.array(directory).max(UNDO_DIRECTORY_LIMIT),
    })
    .strict(),
  z.object({ v, t: z.literal('release'), through: ordinal }).strict(),
  z.object({ ...revertPosition, t: z.literal('revert'), from: ordinal, at: integer }).strict(),
  z
    .object({
      ...revertPosition,
      t: z.literal('reverse_intent'),
      n: ordinal,
      step: integer.max(UNDO_DIRECTORY_LIMIT),
      path,
    })
    .strict(),
  z
    .object({
      ...revertPosition,
      t: z.literal('undone'),
      n: ordinal,
      step: integer.max(UNDO_DIRECTORY_LIMIT),
      result: z.enum([
        'restored',
        'deleted',
        'moved_back',
        'removed_dir',
        'already_restored',
        'kept',
      ]),
      identity: identity.optional(),
      why: KeptReason.optional(),
    })
    .strict(),
  z
    .object({
      ...revertPosition,
      t: z.literal('finished'),
      files: ordinal,
      restored: integer,
      deleted: integer,
      skipped: integer,
    })
    .strict(),
  z.object({ ...revertPosition, t: z.literal('retired'), n: ordinal }).strict(),
  z.object({ ...revertPosition, t: z.literal('told') }).strict(),
  z.object({ v, t: z.literal('notice') }).strict(),
]);

export type UndoRecord = z.infer<typeof UndoRecordSchema>;
export type UndoEntry = z.infer<typeof UndoEntrySchema>;
export type UndoIdentity = z.infer<typeof identity>;
export type UndoContent = z.infer<typeof content>;
export type UndoFileState = z.infer<typeof file>;
export type UndoDirectory = z.infer<typeof directory>;
export type UndoKeptReason = z.infer<typeof KeptReason>;
export type UndoSettlement = Extract<UndoRecord, { t: 'settlement' }>;
export type UndoReverseOutcome = Extract<UndoRecord, { t: 'undone' }>;

type StoredEntry = {
  readonly intent: UndoEntry;
  settled?: UndoSettlement | 'void';
};
type StoredRevert = {
  readonly start: Extract<UndoRecord, { t: 'revert' }>;
  readonly steps: Map<string, Extract<UndoRecord, { t: 'reverse_intent' }>>;
  readonly results: Map<string, UndoReverseOutcome>;
  finished?: Extract<UndoRecord, { t: 'finished' }>;
  told: boolean;
};

function invalid(): Error {
  return new Error('The undo record for this session cannot be read.');
}

function validateEntry(entry: UndoEntry): void {
  const hasPre = entry.op === 'write' || entry.op === 'delete';
  const hasPost = entry.op === 'write' || entry.op === 'create' || entry.op === 'move';
  if (
    (entry.pre !== undefined) !== hasPre ||
    (entry.post !== undefined) !== hasPost ||
    (entry.from !== undefined) !== (entry.op === 'move') ||
    (entry.sourceIdentity !== undefined) !== (entry.op === 'move') ||
    (entry.creationProfile !== undefined) !== (entry.op === 'delete') ||
    entry.from === entry.path
  )
    throw invalid();
  const dirs = entry.plannedDirs ?? [];
  if (
    dirs.length !== new Set(dirs).size ||
    (dirs.length > 0 && entry.op !== 'create' && entry.op !== 'mkdir')
  )
    throw invalid();
}

/** Replay guards the order and correlations independently of the wire-value codec. */
export function replayUndoIndex(records: readonly UndoRecord[]) {
  const entries = new Map<number, StoredEntry>();
  const reverts = new Map<number, StoredRevert>();
  const retired = new Set<number>();
  let turn = 0;
  let releasedThrough = 0;
  let notice = false;
  for (const record of records) {
    switch (record.t) {
      case 'entry':
        validateEntry(record);
        if (record.n !== entries.size + 1 || record.u < turn || record.u > turn + 1)
          throw invalid();
        entries.set(record.n, { intent: record });
        turn = record.u;
        break;
      case 'void':
      case 'settlement': {
        const entry = entries.get(record.n);
        if (entry === undefined || entry.settled !== undefined) throw invalid();
        if (record.t === 'settlement') {
          const planned = new Set(entry.intent.plannedDirs);
          const actual = record.dirs.map((dir) => dir.path);
          if (
            actual.length !== new Set(actual).size ||
            actual.some((name) => !planned.has(name)) ||
            (record.identity !== undefined) !== (entry.intent.post !== undefined)
          )
            throw invalid();
        }
        entry.settled = record.t === 'void' ? 'void' : record;
        break;
      }
      case 'release':
        if (record.through <= releasedThrough || record.through >= turn) throw invalid();
        releasedThrough = record.through;
        break;
      case 'revert':
        if (record.id !== reverts.size + 1 || record.from <= releasedThrough || record.from > turn)
          throw invalid();
        reverts.set(record.id, {
          start: record,
          steps: new Map(),
          results: new Map(),
          told: false,
        });
        break;
      case 'reverse_intent':
      case 'undone': {
        const revert = reverts.get(record.id);
        const entry = entries.get(record.n);
        if (
          revert === undefined ||
          revert.finished !== undefined ||
          entry === undefined ||
          entry.intent.u < revert.start.from ||
          entry.intent.u <= releasedThrough ||
          entry.settled === 'void'
        )
          throw invalid();
        const key = `${record.n}:${record.step}`;
        if (record.t === 'reverse_intent') {
          const paths = [entry.intent.path, entry.intent.from, ...(entry.intent.plannedDirs ?? [])];
          if (revert.steps.has(key) || revert.results.has(key) || !paths.includes(record.path))
            throw invalid();
          revert.steps.set(key, record);
        } else {
          if (
            revert.results.has(key) ||
            (record.result === 'kept') !== (record.why !== undefined) ||
            (record.result !== 'kept' &&
              record.result !== 'already_restored' &&
              !revert.steps.has(key))
          )
            throw invalid();
          revert.results.set(key, record);
        }
        break;
      }
      case 'finished': {
        const revert = reverts.get(record.id);
        if (
          revert === undefined ||
          revert.finished !== undefined ||
          record.restored + record.skipped > record.files ||
          [...revert.steps.keys()].some((key) => !revert.results.has(key))
        )
          throw invalid();
        revert.finished = record;
        break;
      }
      case 'retired': {
        const revert = reverts.get(record.id);
        const entry = entries.get(record.n);
        if (
          revert === undefined ||
          revert.finished !== undefined ||
          entry === undefined ||
          entry.settled === undefined ||
          entry.settled === 'void' ||
          entry.intent.u < revert.start.from ||
          retired.has(record.n) ||
          ![...revert.results.values()].some(
            (result) => result.n === record.n && result.result !== 'kept',
          )
        )
          throw invalid();
        retired.add(record.n);
        break;
      }
      case 'told': {
        const revert = reverts.get(record.id);
        if (revert?.finished === undefined || revert.told) throw invalid();
        revert.told = true;
        break;
      }
      case 'notice':
        if (notice) throw invalid();
        notice = true;
        break;
    }
  }
  return { entries, reverts, retired, turn, releasedThrough, notice };
}

export function encodeUndoRecord(record: UndoRecord): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(UndoRecordSchema.parse(record))}\n`, 'utf8');
  if (bytes.length > UNDO_LINE_LIMIT) throw invalid();
  return bytes;
}

export function decodeUndoIndex(bytes: Buffer): UndoRecord[] {
  if (bytes.length > UNDO_INDEX_LIMIT) throw invalid();
  // A torn record is retained on disk; it cannot authorize a revert.
  if (bytes.length > 0 && bytes.at(-1) !== 10) throw invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const records: UndoRecord[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const end = bytes.indexOf(10, offset);
    if (end < 0 || end - offset + 1 > UNDO_LINE_LIMIT) throw invalid();
    try {
      records.push(UndoRecordSchema.parse(JSON.parse(decoder.decode(bytes.subarray(offset, end)))));
    } catch {
      throw invalid();
    }
    offset = end + 1;
  }
  replayUndoIndex(records);
  return records;
}
