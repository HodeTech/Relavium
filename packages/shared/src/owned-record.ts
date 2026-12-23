import { z } from 'zod';
import { preservingUnknownRecord as zodRecord } from './common.js';

/**
 * Preserve every own enumerable name, including `__proto__`, which Zod 3's
 * `z.record` drops when rebuilding. Run admission and resume must agree on
 * the input names (ADR-0083 §7). Own a shallow copy of the map as `z.record`
 * would. Nested values remain opaque. Only plain maps with string data keys qualify.
 */
function plainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && 'value' in descriptor;
  });
}

export const preservingUnknownRecord = z
  .custom<Record<string, unknown>>(plainRecord, { message: 'expected a plain object' })
  .pipe(zodRecord)
  .transform((value) => {
    const copy = { ...value };
    if (Object.getPrototypeOf(value) === null) Object.setPrototypeOf(copy, null);
    return copy;
  });

export const preservingStringRecord = preservingUnknownRecord.refine(
  (value): value is Record<string, string> =>
    Object.values(value).every((entry) => typeof entry === 'string'),
  { message: 'expected string values' },
);
