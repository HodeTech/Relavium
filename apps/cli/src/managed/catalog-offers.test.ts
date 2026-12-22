import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { z } from 'zod/v4';

// Offline R5-07 examples. No account credentials or runtime registration.
const id = z.string().min(1);
const positive = z.int().positive();
const flag = z.boolean();
const card = z.strictObject({
  id,
  family: id,
  developer: id,
  name: id,
  variant: id,
  context: positive,
  output: positive,
  tools: flag,
  reasoning: flag,
  cache: flag,
  media: flag,
  stream: flag,
  access: z.enum(['included', 'extra']),
  pick: z.enum(['speed', 'everyday', 'complex']).nullable(),
});
const inventory = z.strictObject({
  validUntil: positive,
  release: positive,
  version: positive,
  plan: z.literal('free'),
  offers: z.array(card),
  checked: positive,
  fresh: z.literal(true),
});
const fixture = readFileSync(new URL('./account-offers.ndjson', import.meta.url), 'utf8');
const rows = fixture
  .trimEnd()
  .split('\n')
  .map((line) => inventory.parse(JSON.parse(line)));
function choices(input: unknown, floor: number, at: number) {
  const parsed = inventory.safeParse(input);
  if (!parsed.success) return undefined;
  const data = parsed.data;
  if (
    at >= data.validUntil ||
    data.version < floor ||
    at < data.checked ||
    at - data.checked >= 300000
  )
    return undefined;
  const picks = data.offers.filter((m) => m.pick !== null);
  if (
    picks.some((m) => m.access !== 'included') ||
    new Set(picks.map((m) => m.pick)).size !== picks.length ||
    new Set(picks.map((m) => m.variant)).size !== picks.length ||
    new Set(data.offers.map((m) => m.id)).size !== data.offers.length
  )
    return undefined;
  return data.offers;
}
it('compares account access, safety revisions and choices through a correction and rollback', () => {
  expect(createHash('sha256').update(fixture).digest('hex')).toBe(
    '1881fbfe3ca375a679d33c95b93a83bd65461f1650752221904413f8cacc8418',
  );
  expect(rows.map((r) => r.release)).toEqual([1, 1, 2, 3, 3, 3, 4, 5]);
  let floor = 0;
  for (const [i, row] of rows.entries()) {
    expect(
      choices({ ...row, validUntil: row.checked + 5 }, floor, row.checked + 5),
    ).toBeUndefined();
    const view = choices(row, floor, row.checked);
    expect(view?.filter((m) => m.pick).map((m) => m.id)).toEqual(['haiku', 'luna', 'terra']);
    expect(view?.find((m) => m.id === 'luna')?.context).toBe(
      [128000, 128000, 256000, 256000, 64000, 64000, 64000, 64000][i],
    );
    expect(view?.some((m) => m.id === 'flash')).toBe(i >= 2 && i < 5);
    expect(view?.find((m) => m.id === 'opus')?.access).toBe('extra');
    expect(choices(row, floor, row.checked + 300000)).toBeUndefined();
    expect(
      choices(
        { ...row, offers: row.offers.map((m) => ({ ...m, access: 'extra' })) },
        floor,
        row.checked,
      ),
    ).toBeUndefined();
    if (i >= 5) expect(choices(rows[3], row.version, row.checked)).toBeUndefined();
    floor = row.version;
  }
});
