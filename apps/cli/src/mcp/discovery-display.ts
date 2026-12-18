import { namespacedId } from '@relavium/mcp';
import { canonicalJson } from '@relavium/shared';
import { z } from 'zod';

import { containsCredentialText } from '../providers/definition-text-safety.js';
import { scrubConsentText } from '../render/tui/run-card-model.js';
import { mcpDigest } from './authority-store.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const visible = z
  .object({ digest: hash, id: z.string().min(1).max(128), name: z.string().min(1).max(128) })
  .strict();
const opaque = z.object({ digest: hash, reason: z.literal('withheld') }).strict();
const rows = z.array(z.union([visible, opaque])).max(256);
export type DisplayTool = z.infer<typeof rows>[number];
const entry = z
  .object({ connection: hash, observation: hash, generation: hash, rows, checksum: hash })
  .strict();
export type DisplayEntry = z.infer<typeof entry>;
export const displaySchema = z
  .object({ v: z.literal(1), entries: z.array(entry).max(64) })
  .strict()
  .refine(
    (value) => new Set(value.entries.map((item) => item.connection)).size === value.entries.length,
  );

function safe(server: string, id: string, name: string) {
  return (
    /^[\p{L}\p{M}\p{N}_.-]+$/u.test(name) &&
    namespacedId(server, name) === id &&
    !containsCredentialText([name, id]) &&
    scrubConsentText(name) === name &&
    scrubConsentText(id) === id
  );
}

export function displayTool(server: string, digest: string, id: string, name: string): DisplayTool {
  return safe(server, id, name) ? { digest, id, name } : { digest, reason: 'withheld' };
}

type Observation = { connection: string; tools: readonly string[] };

export function displayEntry(
  record: Observation,
  generation: string,
  tools: DisplayTool[],
): DisplayEntry {
  const payload = {
    connection: record.connection,
    observation: mcpDigest([canonicalJson(record)]),
    generation,
    rows: tools,
  };
  return {
    ...payload,
    checksum: mcpDigest(['mcp-discovery-display-v1', 1, canonicalJson(payload)]),
  };
}

export function matchesObservation(record: Observation, generation: string, item: DisplayEntry) {
  const expected = displayEntry(record, generation, item.rows);
  return (
    expected.connection === item.connection &&
    expected.observation === item.observation &&
    expected.generation === item.generation &&
    expected.checksum === item.checksum &&
    item.rows.length === record.tools.length &&
    item.rows.every(({ digest }, i) => record.tools[i] === digest)
  );
}

export function checkedDisplay(server: string, item: DisplayEntry) {
  const ids = new Set<string>();
  for (const row of item.rows) {
    if ('reason' in row) continue;
    if (ids.has(row.id) || !safe(server, row.id, row.name)) return undefined;
    ids.add(row.id);
  }
  return item.rows;
}
