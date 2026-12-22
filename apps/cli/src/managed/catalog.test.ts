import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ProviderIdentitySchema } from '@relavium/shared/provider-definition';
import { expect, it } from 'vitest';
import { readOfficialFixture } from './catalog.js';

const fixture = readFileSync(new URL('./catalog.ndjson', import.meta.url), 'utf8');
const vectors = fixture
  .trim()
  .split('\n')
  .map((line) => Buffer.from(line));
const first = vectors.at(0);
if (!first) throw new Error('Missing catalog vectors');

it('keeps the official profile separate from the generic directory', () => {
  expect(ProviderIdentitySchema.safeParse('curated').success).toBe(true);
  for (const id of ['relavium', 'relavium-lookalike'])
    expect(ProviderIdentitySchema.safeParse(id).success).toBe(false);
  expect(readOfficialFixture(first, first, 12)).toBeUndefined();
  expect(readOfficialFixture(first, Buffer.alloc(0), 1)).toBeUndefined();
  const conflicting = Buffer.from(first.toString().replace('Haiku', 'Haiko'));
  expect(conflicting).toHaveLength(first.length);
  expect(readOfficialFixture(conflicting, first, 11)).toBeUndefined();
  for (const bytes of [
    Buffer.from('{'),
    ...['relavium-other', 'curated'].map((id) =>
      Buffer.from(first.toString().replace('"relavium"', JSON.stringify(id))),
    ),
    Buffer.from(first.toString().replace('offline-1', 'offline-2')),
    Buffer.from(first.toString().replace('"revision":11', '"revision":11,"revision":11')),
    Buffer.from(first.toString().replace('"tools":true', '"endpoint":"test","tools":true')),
  ]) {
    expect(readOfficialFixture(bytes, bytes, 1)).toBeUndefined();
  }
});
it('reads compatible revisions and keeps a retired identity out of the choices', () => {
  expect(createHash('sha256').update(fixture).digest('hex')).toBe(
    'f4991883e4999e6cb693682d9168a999e7850eb1a9118a65ad8f950079852bee',
  );
  expect(vectors).toHaveLength(6);
  for (const [i, bytes] of vectors.entries()) {
    const view = readOfficialFixture(bytes, bytes, 11 + i);
    expect(view?.revision).toBe(11 + i);
    expect(view?.models.map((m) => m.id)).toContain('haiku');
    expect(view?.models.find((m) => m.id === 'luna')?.context).toBe(
      [128000, 128000, 256000, 256000, 64000, 64000][i],
    );
    expect(view?.withdrawn).toEqual(i === 5 ? ['flash'] : []);
    expect(view?.models.some((m) => m.id === 'flash')).toBe(i > 0 && i < 5);
  }
});
