import { z } from 'zod';

export const SESSION_CONTEXT_LIMITS = Object.freeze({
  entries: 64,
  name: 64,
  value: 4096,
  total: 16384,
});
const NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;

export type SessionDataAdmission =
  | { readonly ok: true; readonly data: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: string };

/** The same bounded name/value grammar applies to authored and invocation data. */
export function admitSessionData(
  entries: readonly (readonly [string, unknown])[],
  reserved?: Readonly<Record<string, string>>,
): SessionDataAdmission {
  if (entries.length > SESSION_CONTEXT_LIMITS.entries)
    return { ok: false, reason: 'at most 64 entries are allowed' };
  const owned = new Map<string, string>();
  let size = 0;
  for (const [key, value] of entries) {
    if (typeof key !== 'string' || key.length > SESSION_CONTEXT_LIMITS.name || !NAME.test(key))
      return { ok: false, reason: 'names must match [A-Za-z_][A-Za-z0-9_-]{0,63}' };
    if (owned.has(key)) return { ok: false, reason: 'duplicate names are not allowed' };
    if (reserved !== undefined && Object.hasOwn(reserved, key))
      return { ok: false, reason: 'a name collides with an authored session_context literal' };
    if (typeof value !== 'string' || value.length > SESSION_CONTEXT_LIMITS.value)
      return { ok: false, reason: 'values must be strings of at most 4,096 code units' };
    size += key.length + value.length;
    if (size > SESSION_CONTEXT_LIMITS.total)
      return {
        ok: false,
        reason: 'combined name and value length must not exceed 16,384 code units',
      };
    owned.set(key, value);
  }
  return { ok: true, data: Object.freeze(Object.fromEntries(owned)) };
}

function checkedRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some((key) => typeof key !== 'string')) return false;
  const entries = Object.entries(descriptors);
  if (entries.some(([, descriptor]) => !('value' in descriptor) || !descriptor.enumerable))
    return false;
  return admitSessionData(entries.map(([key, descriptor]) => [key, descriptor.value])).ok;
}

/** Keep arbitrary rejected key/value text out of Zod issue paths. Own the accepted data. */
export const SessionContextLiteralsSchema = z
  .custom<Record<string, string>>(checkedRecord, {
    message: 'expected a bounded mapping of named string literals',
  })
  .transform((value) => Object.fromEntries(Object.entries(value)));
