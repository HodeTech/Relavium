import { z } from 'zod/v4';

import {
  CatalogWireError,
  integerMembers,
  parseWireJson,
} from '../engine/signed-catalog/wire-json.js';

// R5-02. Private interoperability vectors only. No setup, endpoint or credential fields.
const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/u);
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 .-]{0,63}$/u);
const tokens = z.int().positive().max(10000000);
const model = z
  .strictObject({
    id,
    family: id,
    developer: id,
    name: label,
    variant: id,
    context: tokens,
    output: tokens,
    tools: z.boolean(),
    reasoning: z.boolean(),
    cache: z.boolean(),
    media: z.boolean(),
    stream: z.boolean(),
    withdrawn: z.boolean(),
    evidence: id,
  })
  .refine((m) => m.output <= m.context);
const vector = z
  .strictObject({
    schema: z.literal('relavium-offline-1'),
    provider: z.literal('relavium'),
    revision: z.int().positive(),
    models: z.array(model).max(128),
  })
  .refine(({ models }) => new Set(models.map((m) => m.id)).size === models.length);

export function readOfficialFixture(
  bytes: Uint8Array,
  trustedBytes: Uint8Array,
  minimumRevision: number,
) {
  if (
    !Number.isSafeInteger(minimumRevision) ||
    minimumRevision < 1 ||
    bytes.byteLength > 65536 ||
    !Buffer.from(bytes).equals(trustedBytes)
  )
    return undefined;
  try {
    const data = vector.safeParse(
      parseWireJson(bytes, 65536, {
        kind: '{',
        members: {
          ...integerMembers('revision'),
          models: {
            kind: '[',
            maxItems: 128,
            items: { kind: '{', members: integerMembers('context', 'output') },
          },
        },
      }),
    );
    if (
      !data.success ||
      data.data.revision < minimumRevision ||
      JSON.stringify(data.data) !== Buffer.from(bytes).toString('utf8')
    )
      return undefined;
    const { revision, models } = data.data;
    return {
      revision,
      models: models.filter((m) => !m.withdrawn),
      withdrawn: models.filter((m) => m.withdrawn).map((m) => m.id),
    };
  } catch (error) {
    if (error instanceof CatalogWireError) return undefined;
    throw error;
  }
}
