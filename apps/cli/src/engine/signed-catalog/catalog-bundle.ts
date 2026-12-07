import { createHash } from 'node:crypto';
import { integerMembers, parseWireJson, wireCheck, type WireValueRules } from './wire-json.js';

export const MAX_ENVELOPE_BYTES = 64 * 1024;
export const MAX_TRANSFER_BYTES = 8 * 1024 * 1024;
export const MAX_EXPANDED_BYTES = 24 * 1024 * 1024;
export const MAX_OFFLINE_BYTES = 16 * 1024 * 1024;
const MAX_PROVIDERS = 512;
const MAX_MODELS = 25_000;
const MAX_FACTS = 100_000;
const factsBudget = { maxItems: MAX_FACTS };
const modelsBudget = { maxItems: MAX_MODELS };
const record: WireValueRules = { kind: '{' };
const factList: WireValueRules = { kind: '[', itemBudget: factsBudget, items: record };
const BUNDLE_RULES: WireValueRules = {
  kind: '{',
  closed: true,
  members: {
    ...integerMembers('schemaVersion', 'epoch', 'sequence'),
    channel: { kind: '"' },
    providers: {
      kind: '[',
      maxItems: MAX_PROVIDERS,
      items: {
        kind: '{',
        members: { models: { kind: '[', itemBudget: modelsBudget, items: record } },
      },
    },
    prices: factList,
    evidence: factList,
    changes: { kind: '[', maxItems: MAX_FACTS, items: record },
  },
};

export type Channel = 'stable' | 'staging';
export type JsonRecord = Record<string, unknown>;

export interface GenerationIdentity {
  readonly channel: Channel;
  readonly epoch: number;
  readonly sequence: number;
}

export interface BundleDescriptor {
  readonly sha256: string;
  readonly bytes: number;
  readonly expandedBytes: number;
  readonly compression: 'none' | 'gzip';
  readonly payloadSchemaVersion: 1;
}

function isObject(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function object(value: unknown): JsonRecord {
  wireCheck(isObject(value), 'Expected JSON object');
  return value;
}

type ShapedRecord<Required extends string, Optional extends string> = JsonRecord &
  Record<Required, unknown> &
  Partial<Record<Optional, unknown>>;

function hasOnlyFields<Required extends string, Optional extends string>(
  record: JsonRecord,
  keys: readonly Required[],
  optional: readonly Optional[],
): record is ShapedRecord<Required, Optional> {
  const allowed = new Set<string>([...keys, ...optional]);
  return (
    keys.every((key) => Object.hasOwn(record, key)) &&
    Object.keys(record).every((key) => allowed.has(key))
  );
}

export function shape<Required extends string, Optional extends string = never>(
  value: unknown,
  keys: readonly Required[],
  optional: readonly Optional[] = [],
): ShapedRecord<Required, Optional> {
  const record = object(value);
  wireCheck(hasOnlyFields(record, keys, optional), 'Unexpected JSON object fields');
  return record;
}

export function positive(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
  wireCheck(
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum,
    'Invalid integer',
  );
  return value;
}

export function channel(value: unknown): Channel {
  wireCheck(value === 'stable' || value === 'staging', 'Invalid catalog channel');
  return value;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function digest(value: unknown): string {
  wireCheck(
    typeof value === 'string' && value.length === 64 && /^[a-f0-9]{64}$/u.test(value),
    'Invalid SHA-256 digest',
  );
  return value;
}

export function jsonRecords(value: unknown, maximum: number): readonly JsonRecord[] {
  wireCheck(Array.isArray(value) && value.length <= maximum, 'Invalid JSON record list length');
  return value.map((entry: unknown) => object(entry));
}

export function describeBundle(value: unknown): BundleDescriptor {
  const row = shape(value, [
    'sha256',
    'bytes',
    'expandedBytes',
    'compression',
    'payloadSchemaVersion',
  ]);
  wireCheck(row.compression === 'none' || row.compression === 'gzip', 'Invalid compression');
  wireCheck(row.payloadSchemaVersion === 1, 'Unsupported payload schema');
  return {
    sha256: digest(row.sha256),
    bytes: positive(row.bytes, MAX_TRANSFER_BYTES),
    expandedBytes: positive(row.expandedBytes, MAX_EXPANDED_BYTES),
    compression: row.compression,
    payloadSchemaVersion: 1,
  };
}

/** Read the shared wire structure. Record semantics are supplied by the versioned schema. */
export function readBundle(
  bytes: Uint8Array,
  maxBytes: number,
  signal?: AbortSignal,
): { value: JsonRecord; identity: GenerationIdentity } {
  const value = parseWireJson(bytes, maxBytes, BUNDLE_RULES, signal);
  const row = shape(value, [
    'schemaVersion',
    'channel',
    'epoch',
    'sequence',
    'providers',
    'prices',
    'evidence',
    'changes',
  ]);
  wireCheck(row.schemaVersion === 1, 'Unsupported payload schema');
  return {
    value: row,
    identity: {
      channel: channel(row.channel),
      epoch: positive(row.epoch),
      sequence: positive(row.sequence),
    },
  };
}
