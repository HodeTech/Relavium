/** ADR-0299. Inputs are supplied data. No file lookup, evaluation or model calls. */
import { z } from 'zod';

const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/u);
const integer = z.number().int().safe();
const natural = integer.nonnegative();
const size = natural.min(1).max(200);
const decimal = z
  .string()
  .max(20)
  .regex(/^(?:0|-?[1-9]\d*)$/u);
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

// Display only schema-owned labels and physical row numbers. A Zod issue
// can contain the private value, including keys on an unrecognized object.
const labels = new Map([
  ['section', 'section'],
  ['member', 'member'],
  ['version', 'version'],
  ['unit', 'unit'],
  ['baseline', 'expected integer'],
  ['value', 'observed integer'],
  ['claimedChange', 'signed change'],
  ['expected', 'expected total'],
  ['observed', 'observed total'],
  ['net', 'net total'],
  ['id', 'ID'],
  ['score', 'score'],
  ['age', 'age'],
  ['parts', 'parts'],
  ['state', 'state'],
  ['rank', 'rank'],
  ['lines', 'inspection lines'],
]);
function fieldError(table: string, error: z.ZodError) {
  const [row, field] = error.issues[0]?.path ?? [];
  const line = typeof row === 'number' ? row + 2 : 1;
  const name = typeof row === 'number' ? field : row;
  const label = typeof name === 'string' ? labels.get(name) : undefined;
  return invalid(table + ' line ' + String(line) + ' · Check ' + (label ?? 'fields') + '.');
}

/** Exact decimal output even when a sum or a single subtraction exceeds safe integer range. */
export function verifyDeclaredTotals(count: number, input: readonly unknown[], claim?: unknown) {
  if (
    !size.safeParse(count).success ||
    !Array.isArray(input) ||
    input.length < 1 ||
    input.length > 200
  )
    return invalid('Supply 1 to 200 rows.');
  const parsed = z.array(countRow).safeParse(input);
  const expected = claimedTotals.optional().safeParse(claim);
  if (!parsed.success) return fieldError('@totals', parsed.error);
  if (!expected.success) return fieldError('@totals', expected.error);
  const first = parsed.data[0];
  if (!first) return invalid('Supply at least one row.');
  const members = new Set<string>();
  for (const [i, row] of parsed.data.entries()) {
    for (const field of ['section', 'version', 'unit'] as const)
      if (row[field] !== first[field])
        return invalid('@totals line ' + String(i + 2) + ' · Use the same ' + field + '.');
    if (members.has(row.member))
      return invalid('@totals line ' + String(i + 2) + ' · Duplicate member.');
    members.add(row.member);
  }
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
    // A schema length check alone would still parse the entire array.
    lines: z.preprocess(
      (raw) => (Array.isArray(raw) && raw.length <= 400 ? raw : undefined),
      z.array(natural.min(2).max(401)).max(400),
    ),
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
    !input ||
    !Array.isArray(input.tickets) ||
    !Array.isArray(input.stock) ||
    !Array.isArray(input.inspections)
  )
    return invalid('Supply @tickets, @stock and @checks tables.');
  if (!size.safeParse(input.count).success) return invalid('Use a ticket count from 1 to 200.');
  if (!size.safeParse(input.places).success || input.places > input.count)
    return invalid('Places must be between one and the ticket count.');
  if (input.tickets.length > 200) return invalid('Use at most 200 @tickets rows.');
  if (input.stock.length > 200) return invalid('Use at most 200 @stock rows.');
  if (input.inspections.length > 400) return invalid('Use at most 400 @checks rows.');
  if ((input.review?.length ?? 0) > 200) return invalid('Use at most 200 @review rows.');
  const tickets = z.array(ticket).safeParse(input.tickets);
  const parts = z.array(stock).safeParse(input.stock);
  const inspections = z.array(check).safeParse(input.inspections);
  const review = z.array(result).optional().safeParse(input.review);
  if (!tickets.success) return fieldError('@tickets', tickets.error);
  if (!parts.success) return fieldError('@stock', parts.error);
  if (!inspections.success) return fieldError('@checks', inspections.error);
  if (!review.success) return fieldError('@review', review.error);
  const ids = new Set<string>();
  for (const [table, entries] of [
    ['@tickets', tickets.data],
    ['@stock', parts.data],
    ['@checks', inspections.data],
    ['@review', review.data ?? []],
  ] as const) {
    const seen = table === '@tickets' ? ids : new Set<string>();
    for (const [i, row] of entries.entries()) {
      if (table !== '@tickets' && !ids.has(row.id))
        return invalid(table + ' line ' + String(i + 2) + ' · ID outside @tickets.');
      if (table !== '@checks' && seen.has(row.id))
        return invalid(table + ' line ' + String(i + 2) + ' · Duplicate ID.');
      seen.add(row.id);
    }
  }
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

// ADR-0302. Case and leading zeroes are significant. The caller supplies
// an independent source key, never inferred from a reader or the final list.
const recordId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/u);
const record = z
  .object({
    id: recordId,
    reader: recordId,
    version: recordId,
    disposition: z.enum(['include', 'exclude']),
  })
  .strict();

export function verifyAssignedRecords({
  count,
  source: expected,
  observed,
  final,
}: {
  count: number;
  source: readonly unknown[];
  observed?: readonly unknown[];
  final?: { count: number; ids: readonly unknown[] };
}) {
  if (
    !size.safeParse(count).success ||
    !Array.isArray(expected) ||
    expected.length !== count ||
    (observed === undefined && final === undefined) ||
    (observed !== undefined && (!Array.isArray(observed) || observed.length > 200)) ||
    (final !== undefined &&
      (!natural.max(200).safeParse(final?.count).success ||
        !Array.isArray(final.ids) ||
        final.ids.length > 200))
  )
    return invalid(
      'Supply 1 to 200 source rows matching the count and at most 200 rows per comparison.',
    );
  const keyRows = record.array().safeParse(expected);
  const rows = record.array().safeParse(observed ?? []);
  const selection = recordId.array().safeParse(final?.ids ?? []);
  if (!keyRows.success || !rows.success || !selection.success)
    return invalid(
      'Check the ID, reader, version and include or exclude on each row. Use one ID per final line.',
    );
  const byId = new Map(keyRows.data.map((item, index) => [item.id, { item, index }]));
  if (byId.size !== count) return invalid('Each record needs a unique source ID.');
  const seen = new Set<string>();
  const issues: string[] = [];
  const matched = new Set<string>();
  for (const [i, row] of rows.data.entries()) {
    const item = byId.get(row.id);
    const label = 'Observation ' + String(i + 1);
    if (!item) issues.push(label + ' · foreign ID');
    else if (seen.has(row.id)) {
      matched.delete(row.id);
      issues.push(label + ' · duplicate ID');
    } else {
      seen.add(row.id);
      const wrong = (['reader', 'version', 'disposition'] as const).filter(
        (field) => row[field] !== item.item[field],
      );
      if (wrong.length)
        issues.push(
          label + ' · check ' + wrong.join(', ') + ' against source ' + String(item.index + 1),
        );
      else matched.add(row.id);
    }
  }
  const ordered: string[] = [];
  for (const [i, row] of keyRows.data.entries()) {
    if (observed && !seen.has(row.id))
      issues.push('Source ' + String(i + 1) + ' · missing observation');
    if (row.disposition === 'include') ordered.push(row.id);
  }
  const first = ordered.findIndex((id, i) => id !== selection.data[i]);
  const mismatch = !final
    ? undefined
    : first >= 0
      ? first + 1
      : selection.data.length === ordered.length
        ? undefined
        : ordered.length + 1;
  const countMismatch = final !== undefined && final.count !== ordered.length;
  return {
    state:
      issues.length === 0 && !mismatch && !countMismatch
        ? ('agrees' as const)
        : ('disputed' as const),
    matched: observed ? matched.size : undefined,
    observations: !observed
      ? ('unchecked' as const)
      : issues.length
        ? ('disputed' as const)
        : ('agrees' as const),
    selection: !final
      ? ('unchecked' as const)
      : mismatch || countMismatch
        ? ('disputed' as const)
        : ('agrees' as const),
    issues,
    mismatch,
    countMismatch,
    ordered,
  };
}
