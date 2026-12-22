import {
  providerRouteCoordinates,
  ProviderDefinitionV1Schema,
} from '@relavium/shared/provider-definition';
import { expect, it } from 'vitest';

import {
  bundledFeatures,
  bundledProviderSetup,
  isBundledSetup,
  matchBundledSetup,
} from '../engine/signed-catalog/setup-proposals.js';
import { catalogRequiresModelReview } from './catalog-model-qualification.js';
import { fitsSharedWindow, sharedOutputWindow } from './shared-output-window.js';

const model = 'subq-savant-1.4';
const context = 4_000_000;
function fixture() {
  const definition = bundledProviderSetup('subq');
  const facts = bundledFeatures('subq', 'default', model);
  const route = definition && providerRouteCoordinates(definition, 'default');
  if (!definition || !facts || !route) throw new Error('Expected packaged SubQ deployment');
  const connection = {
    route,
    definition,
    credentialSource: 'keychain' as const,
    keyBindingRevision: 1,
    catalogManaged: true,
  };
  return { connection, facts };
}

it('restricts the preference to an approved packaged personal deployment', () => {
  const { connection, facts } = fixture();
  const { route } = connection;
  const plan = (approved: Parameters<typeof sharedOutputWindow>[0]) =>
    sharedOutputWindow(approved, model, facts, context, undefined, Date.now);
  expect(plan(connection)?.preferred).toBe(16_384);
  expect(plan({ ...connection, route: { ...route, host: 'example.test' } })).toBeUndefined();
  expect(plan({ ...connection, route: { ...route, route: 'other' } })).toBeUndefined();
  expect(plan({ ...connection, catalogManaged: false })).toEqual({ context });
  expect(plan({ ...connection, keyBindingRevision: undefined })).toEqual({ context });
  expect(sharedOutputWindow(connection, model, undefined, context, undefined, Date.now)).toEqual({
    context,
  });
  expect(sharedOutputWindow(connection, model, { ...facts }, context, undefined, Date.now)).toEqual(
    { context },
  );
  expect(sharedOutputWindow(connection, model, facts, context, 512, Date.now)?.preferred).toBe(512);
});

it('requires review for a newly declared maximum and rejects conflicting recommendation fields', () => {
  const {
    connection: { definition },
  } = fixture();
  const entry = definition.models?.find((item) => item.id === model);
  if (!entry) throw new Error('Expected packaged model');
  const updated = { ...entry, limits: { context_tokens: context, max_output_tokens: context } };
  const refreshed = ProviderDefinitionV1Schema.parse({ ...definition, models: [updated] });
  expect(catalogRequiresModelReview(updated, entry)).toBe(true);
  expect(isBundledSetup(matchBundledSetup(refreshed))).toBe(false);
  expect(isBundledSetup(matchBundledSetup(structuredClone(definition)))).toBe(true);
  const limits = { ...updated.limits, recommended_output_tokens: context + 1 };
  expect(
    ProviderDefinitionV1Schema.safeParse({ ...definition, models: [{ ...entry, limits }] }).success,
  ).toBe(false);
});

it('counts UTF-8 framing and schemas and refuses missing or ambiguous wire bounds', () => {
  const body = JSON.stringify({ messages: ['🧭'], tools: [{ name: 'probe' }], max_tokens: 512 });
  expect(fitsSharedWindow({ context: 512 + Buffer.byteLength(body) }, body)).toBe(true);
  expect(fitsSharedWindow({ context: 512 + body.length }, body)).toBe(false);
  const completion = JSON.stringify({ max_completion_tokens: 512 });
  expect(fitsSharedWindow({ context: 512 + Buffer.byteLength(completion) }, completion)).toBe(true);
  expect(fitsSharedWindow({ context: 511 + Buffer.byteLength(completion) }, completion)).toBe(
    false,
  );
  for (const invalid of [
    undefined,
    '{',
    '{}',
    '{"max_tokens":0}',
    '{"max_tokens":1,"max_completion_tokens":2}',
  ])
    expect(fitsSharedWindow({ context }, invalid)).toBe(false);
});
