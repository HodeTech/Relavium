import { createHmac } from 'node:crypto';

import { grantRecordMac, rootDigest } from './command-grants.js';

/** The time a seeded record carries unless a test says otherwise. */
export const SEEDED_AT = '2026-11-19T00:00:00.000Z';

/**
 * The record's `grant` field as the version that stored it computed it: a keyed digest of the root digest and the length-prefixed
 * argv. Nothing in the product computes it any more (Remember is retired), so it lives here, with the one job of making a file an
 * older version could have left behind.
 */
function grantDigestOf(key: Buffer, root: string, argv: readonly string[]): string {
  const hmac = createHmac('sha256', key)
    .update('relavium/command-grants/grant/v1\0')
    .update(root, 'utf8')
    .update('\0');
  const count = Buffer.alloc(4);
  count.writeUInt32BE(argv.length);
  hmac.update(count);
  for (const element of argv) {
    const bytes = Buffer.from(element, 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    hmac.update(length).update(bytes);
  }
  return hmac.digest('hex');
}

/**
 * One grant line (no framing newline) for the project `root` (a CANONICAL path string), as an older version under `key` would have
 * written it. `program` names the program as that version's PATH lookup did; leaving it out is a grant whose program was not named.
 */
export function grantLine(
  key: Buffer,
  root: string,
  argv: readonly string[],
  id: string,
  options: { readonly program?: string; readonly at?: string } = {},
): string {
  const digest = rootDigest(key, root);
  const fields = {
    v: 1 as const,
    id,
    root: digest,
    grant: grantDigestOf(key, digest, argv),
    ...(options.program === undefined ? {} : { program: options.program }),
    args: Math.max(0, argv.length - 1),
    at: options.at ?? SEEDED_AT,
  };
  return JSON.stringify({ ...fields, mac: grantRecordMac(key, fields) });
}
