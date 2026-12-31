/** ADR-0299. Inputs are supplied data. No file lookup, evaluation or model calls. */
import { z } from 'zod';

const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/u);
const integer = z.number().int().safe();
const natural = integer.nonnegative();
const size = natural.min(1).max(200);
const decimal = z
  .string()
  .max(20)
  .regex(/^(?:0|-?[1-9][0-9]*)$/u);
const countRow = z
  .object({
    section: key,
    member: key,
    version: key,
    unit: key,
    baseline: integer,
    value: integer,
    claimedChange: decimal.optional(),
  })
  .strict();
const claimedTotals = z.object({ expected: decimal, observed: decimal, net: decimal }).strict();
const invalid = (reason: string) => ({ state: 'invalid', reason }) as const;

/** Exact decimal output even when a sum or a single subtraction exceeds safe integer range. */
export function verifyDeclaredTotals(count: number, input: readonly unknown[], claim?: unknown) {
  if (!size.safeParse(count).success || input.length < 1 || input.length > 200)
    return invalid('Supply 1 to 200 rows.');
  const parsed = z.array(countRow).safeParse(input);
  const expected = claimedTotals.optional().safeParse(claim);
  if (!parsed.success || !expected.success)
    return invalid('Invalid row or claimed integer totals.');
  const first = parsed.data[0];
  if (
    !first ||
    parsed.data.some(
      (row) =>
        row.section !== first.section || row.version !== first.version || row.unit !== first.unit,
    )
  )
    return invalid('Use a single section, version and additive unit.');
  if (new Set(parsed.data.map((row) => row.member)).size !== parsed.data.length)
    return invalid('Duplicate member. Keep one source row per member.');
  let left = 0n,
    right = 0n;
  const issues: string[] = [];
  if (count !== input.length) issues.push('Row count');
  const rows = parsed.data.map((row) => {
    const a = BigInt(row.baseline),
      b = BigInt(row.value);
    const change = String(b - a);
    left += a;
    right += b;
    if (row.claimedChange !== undefined && row.claimedChange !== change)
      issues.push(row.member + ' change');
    return { ...row, change };
  });
  const totals = { expected: String(left), observed: String(right), net: String(right - left) };
  if (expected.data)
    for (const column of ['expected', 'observed', 'net'] as const)
      if (expected.data[column] !== totals[column]) issues.push(column + ' total');
  return {
    state: issues.length ? 'disputed' : 'computed',
    totals,
    rows,
    issues,
    differences: rows.filter((row) => row.change !== '0').map((row) => row.member),
  } as const;
}

const ticket = z.object({ id: key, score: integer, age: natural }).strict();
const stock = z.object({ id: key, parts: natural }).strict();
const check = z.object({ id: key, state: z.enum(['clear', 'failed', 'pending']) }).strict();
const result = z
  .object({
    id: key,
    state: z.enum(['eligible', 'excluded', 'unknown']),
    rank: size.nullable(),
    lines: z.array(natural.min(2).max(401)).max(400),
  })
  .strict();
type Check = z.infer<typeof check> & { line: number };

function decide(parts: number | undefined, checks: readonly Check[]) {
  if (parts === 0) return { state: 'excluded', reason: 'no stock' } as const;
  if (parts === undefined) return { state: 'unknown', reason: 'missing stock' } as const;
  if (!checks.length) return { state: 'unknown', reason: 'missing inspection' } as const;
  if (new Set(checks.map((c) => c.state)).size > 1)
    return { state: 'unknown', reason: 'conflicting inspections' } as const;
  if (checks[0]?.state === 'failed')
    return { state: 'excluded', reason: 'inspection failed' } as const;
  if (checks[0]?.state === 'clear') return { state: 'eligible', reason: 'clear' } as const;
  return { state: 'unknown', reason: 'pending inspection' } as const;
}

export interface QueueSources {
  readonly count: number;
  readonly places: number;
  readonly tickets: readonly unknown[];
  readonly stock: readonly unknown[];
  readonly inspections: readonly unknown[];
  readonly review?: readonly unknown[];
}

/** Each source has one header. Capture physical line numbers before joining.
 * The ordered ticket table defines membership. A claimed ranking must cover
 * every member and cite every inspection for that ID, including conflicts. */
export function verifyRankedQueue(input: QueueSources) {
  if (
    !size.safeParse(input.count).success ||
    !size.safeParse(input.places).success ||
    input.places > input.count ||
    input.tickets.length > 200 ||
    input.stock.length > 200 ||
    input.inspections.length > 400 ||
    (input.review?.length ?? 0) > 200
  )
    return invalid('Check ticket count, available places and table limits.');
  const tickets = z.array(ticket).safeParse(input.tickets);
  const parts = z.array(stock).safeParse(input.stock);
  const inspections = z.array(check).safeParse(input.inspections);
  const review = z.array(result).optional().safeParse(input.review);
  if (!tickets.success || !parts.success || !inspections.success || !review.success)
    return invalid('Check IDs, whole numbers, status words and source line references.');
  const ids = new Set(tickets.data.map((t) => t.id));
  const inventory = new Map(
    parts.data.map((row, i) => [row.id, { parts: row.parts, line: i + 2 }]),
  );
  const claims = new Map(review.data?.map((row) => [row.id, row]));
  const byId = new Map<string, Check[]>();
  for (const [i, row] of inspections.data.entries()) {
    const list = byId.get(row.id) ?? [];
    list.push({ ...row, line: i + 2 });
    byId.set(row.id, list);
  }
  if (
    ids.size !== tickets.data.length ||
    inventory.size !== parts.data.length ||
    claims.size !== (review.data?.length ?? 0)
  )
    return invalid('Duplicate ticket, stock or review ID.');
  if ([...inventory.keys(), ...byId.keys(), ...claims.keys()].some((id) => !ids.has(id)))
    return invalid('A source or review ID is outside the supplied tickets.');
  const issues: string[] = [];
  if (ids.size !== input.count) issues.push('Ticket count');
  const rows = tickets.data.map((row, index) => {
    const checks = byId.get(row.id) ?? [];
    const item = inventory.get(row.id);
    if (!item) issues.push(row.id + ' missing stock');
    return { ...row, line: index + 2, stock: item, checks, ...decide(item?.parts, checks) };
  });
  const order = rows
    .filter((row) => row.state === 'eligible')
    .sort((a, b) => b.score - a.score || b.age - a.age || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((row) => row.id);
  const rank = new Map(order.map((id, i) => [id, i + 1]));
  if (review.data)
    for (const row of rows) {
      const claim = claims.get(row.id);
      if (!claim) {
        issues.push(row.id + ' omitted from review');
        continue;
      }
      if (claim.state !== row.state) issues.push(row.id + ' eligibility');
      if (claim.rank !== (rank.get(row.id) ?? null)) issues.push(row.id + ' rank');
      const cited = new Set(claim.lines);
      if (
        cited.size !== claim.lines.length ||
        cited.size !== row.checks.length ||
        row.checks.some((c) => !cited.has(c.line))
      )
        issues.push(row.id + ' inspection lines');
    }
  if (order.length < input.places) issues.push('Too few eligible tickets for the cutoff');
  return {
    state: issues.length ? 'held' : 'computed',
    issues,
    rows,
    order,
    selected: issues.length ? [] : order.slice(0, input.places),
    next: issues.length ? undefined : order[input.places],
  } as const;
}
