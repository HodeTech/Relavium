import { verifyAssignedRecords, verifyDeclaredTotals, verifyRankedQueue } from '@relavium/core';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';
import { comparisonInputProblem, comparisonInteger } from './comparison.js';

const help = [
  'Local only · No readers, allocation or changes.',
  'Use LF or CRLF. Paste headers and rows together.',
  '@totals count [expected observed net]',
  'section member version unit expected observed [change]',
  'Use one additive unit, section and version. Example',
  '@totals 1 40 43 +3',
  'store d01 v1 items 40 43 +3',
  '@queue count places',
  '@tickets then rows of id score age',
  '@stock then rows of id parts',
  '@checks then rows of id clear|failed|pending',
  'Optional @review then id eligible|excluded|unknown rank lines',
  'Use - for no rank or no lines. List all inspection line',
  'numbers separated by commas, counting @checks as line 1.',
  'One or more parts and clear inspections qualify.',
  'Rank by score then age, highest first, then ID ascending.',
  '@coverage count then @source and @observed',
  'Each block uses id reader version include|exclude.',
  'Add @final count then one ID per line in source order.',
  'Use [] for an empty list. IDs are case sensitive.',
  'Include @observed, @final or both. Missing checks stay open.',
  'Esc returns to input.',
];
const invalid = (reason: string) => ({ ok: false, reason }) as const;
const result = (lines: string[]) => ({ ok: true, lines }) as const;
const decimal = (raw: string) => raw.replace(/^\+(?=[1-9])/u, '');
const signed = (value: string) => (/^[1-9]/u.test(value) ? '+' + value : value);
const number = (raw?: string) => (raw === undefined ? undefined : comparisonInteger(raw));

function totals(header: string[], rows: string[][]) {
  const count = number(header[1]);
  if (count === undefined || (header.length !== 2 && header.length !== 5))
    return invalid('Use @totals count [expected observed net].');
  const data = [];
  for (const [i, fields] of rows.entries()) {
    if (fields.length !== 6 && fields.length !== 7)
      return invalid('Check line ' + String(i + 2) + '. Use six fields and an optional change.');
    const [section, member, version, unit, a, b, change] = fields;
    data.push({
      section,
      member,
      version,
      unit,
      baseline: number(a),
      value: number(b),
      claimedChange: change === undefined ? undefined : decimal(change),
    });
  }
  const [, , a, b, net] = header;
  const claim =
    a && b && net ? { expected: decimal(a), observed: decimal(b), net: decimal(net) } : undefined;
  const check = verifyDeclaredTotals(count, data, claim);
  if (check.state === 'invalid') return invalid(check.reason);
  const { expected, observed } = check.totals;
  return result([
    (check.state === 'disputed' ? 'Disputed' : 'Computed') +
      ' · ' +
      String(rows.length) +
      '/' +
      String(count) +
      ' supplied · ' +
      String(check.differences.length) +
      ' different',
    'Local sums of supplied rows only. Nothing sent.',
    'Expected ' + expected + ' · Observed ' + observed + ' · Net ' + signed(check.totals.net),
    (claim ? 'Totals supplied' : 'No totals supplied') +
      ' · ' +
      String(check.rows.filter((row) => row.claimedChange !== undefined).length) +
      '/' +
      String(rows.length) +
      ' changes supplied',
    ...check.issues.map((issue) => 'Check ' + issue),
    ...(check.differences.length ? ['Different · ' + check.differences.join(', ')] : []),
    ...check.rows.map(
      (row) =>
        row.section +
        ' / ' +
        row.member +
        ' · ' +
        row.version +
        ' · ' +
        row.unit +
        ' · ' +
        String(row.baseline) +
        ' → ' +
        String(row.value) +
        ' · ' +
        signed(row.change),
    ),
  ]);
}

function queue(header: string[], rows: string[][]) {
  const count = number(header[1]),
    places = number(header[2]);
  if (count === undefined || places === undefined || header.length !== 3)
    return invalid('Use @queue count places.');
  const markers = ['@tickets', '@stock', '@checks', '@review'];
  let section = -1;
  const tickets = [],
    stock = [],
    inspections = [],
    review = [];
  for (const [i, fields] of rows.entries()) {
    const [id, a, b, c] = fields;
    if (id?.startsWith('@')) {
      if (fields.length !== 1 || id !== markers[section + 1])
        return invalid('Use @tickets, @stock, @checks and optional @review in order.');
      section++;
    } else if (section === 0 && fields.length === 3)
      tickets.push({ id, score: number(a), age: number(b) });
    else if (section === 1 && fields.length === 2) stock.push({ id, parts: number(a) });
    else if (section === 2 && fields.length === 2) inspections.push({ id, state: a });
    else if (section === 3 && fields.length === 4)
      review.push({
        id,
        state: a,
        rank: b === '-' ? null : number(b),
        lines: c === '-' ? [] : c?.split(',').map(number),
      });
    else
      return invalid(
        'Check fields or section on line ' + String(i + 2) + '. Use @help for syntax.',
      );
  }
  if (section < 2) return invalid('Include @tickets, @stock and @checks in order.');
  const check = verifyRankedQueue({
    count,
    places,
    tickets,
    stock,
    inspections,
    ...(section === 3 ? { review } : {}),
  });
  if (check.state === 'invalid') return invalid(check.reason);
  const rank = new Map(check.order.map((id, i) => [id, i + 1]));
  return result([
    (check.state === 'held' ? 'Cutoff held' : 'Computed') +
      ' · ' +
      String(check.rows.length) +
      '/' +
      String(count) +
      ' supplied · ' +
      String(rank.size) +
      ' eligible',
    'Local check only. Nothing allocated or sent.',
    section === 3
      ? String(review.length) + '/' + String(count) + ' review entries checked'
      : 'No review supplied',
    String(check.rows.filter((row) => row.state === 'excluded').length) +
      ' excluded · ' +
      String(check.rows.filter((row) => row.state === 'unknown').length) +
      ' unknown · ' +
      String(places) +
      ' places',
    ...(check.state === 'held'
      ? check.issues.map((issue) => 'Check ' + issue)
      : [
          'Suggested ' +
            check.selected.join(', ') +
            (check.next ? ' · Next ID ' + check.next : ' · No next ticket'),
        ]),
    'Require parts and clear checks. Highest score, oldest, then ID.',
    check.order.length ? 'Eligible order · ' + check.order.join(', ') : 'No eligible tickets',
    'Each table header is line 1.',
    ...check.rows.flatMap((row) => [
      row.id +
        ' · ' +
        (row.state === 'eligible'
          ? 'rank ' + String(rank.get(row.id))
          : row.state + ' · ' + row.reason),
      'Tickets L' +
        String(row.line) +
        ' · Score ' +
        String(row.score) +
        ' · Age ' +
        String(row.age),
      (row.stock
        ? 'Stock L' + String(row.stock.line) + ' · ' + String(row.stock.parts) + ' parts'
        : 'Stock missing') +
        ' · Checks ' +
        (row.checks.map((c) => 'L' + String(c.line) + ' ' + c.state).join(', ') || 'missing'),
    ]),
  ]);
}

function coverage(header: string[], rows: string[][]) {
  const count = number(header[1]);
  const marker = (name: string) => rows.findIndex((row) => row.length === 1 && row[0] === name);
  const split = marker('@observed');
  const end = rows.findIndex((row) => row[0] === '@final');
  const last = end < 0 ? rows.length : end;
  if (
    header.length !== 2 ||
    count === undefined ||
    marker('@source') !== 0 ||
    (split < 0 && end < 0) ||
    split >= last
  )
    return invalid('Use @coverage count, @source then @observed or @final count. See @help.');
  function row(fields: string[]) {
    const [id, reader, version, disposition] = fields;
    return fields.length === 4 ? { id, reader, version, disposition } : undefined;
  }
  const claimed = number(rows[end]?.[1]);
  const ids = rows.slice(last + 1).map((fields) => (fields.length === 1 ? fields[0] : undefined));
  if (end >= 0 && (rows[end]?.length !== 2 || claimed === undefined || !ids.length))
    return invalid('Use @final count and one ID per line or [] for an empty list.');
  const check = verifyAssignedRecords({
    count,
    source: rows.slice(1, split < 0 ? last : split).map(row),
    ...(split < 0 ? {} : { observed: rows.slice(split + 1, last).map(row) }),
    ...(claimed === undefined
      ? {}
      : { final: { count: claimed, ids: ids.length === 1 && ids[0] === '[]' ? [] : ids } }),
  });
  if (check.state === 'invalid') return invalid(check.reason);
  const selectionLabel = () => {
    if (check.selection === 'unchecked') return 'Final list not checked';
    if (check.mismatch) return 'Final list differs at position ' + String(check.mismatch);
    return 'Final list matches the source key';
  };
  return result([
    check.state === 'agrees'
      ? 'Supplied records agree'
      : 'Disputed · check the source and observations',
    check.matched === undefined
      ? 'Reader coverage not checked'
      : 'Matching observations · ' + String(check.matched) + '/' + String(count),
    selectionLabel(),
    ...(check.countMismatch ? ['Reported count differs from the source key'] : []),
    ...check.issues,
    'Expected in source order · ' + String(check.ordered.length),
    ...check.ordered,
    'Supplied data only. Actual reads and permission to act are unverified.',
  ]);
}

/** These local-only tables have no route to a reader, even on a failed parse. */
export function checkDeclaredTable(text: string) {
  if (!text.startsWith('@')) return undefined;
  const problem = comparisonInputProblem(text);
  if (problem) return invalid(problem);
  const lines = text.replace(/\r?\n$/u, '').split(/\r?\n/u, 1006);
  if (lines.length > 1005) return invalid('Too many source rows. Use @help for syntax.');
  if (lines.length === 1 && lines[0] === '@help') return result(help);
  const fields = [];
  for (const [i, line] of lines.entries()) {
    if (!line.trim() || line.length > 256 || /[^\t -~]/u.test(line))
      return invalid('Use 1 to 256 ASCII characters on line ' + String(i + 1) + '.');
    if (untrustedSecretMaskRanges(line).length)
      return invalid('Remove sensitive data on line ' + String(i + 1) + '.');
    fields.push(line.trim().split(/[ \t]+/u));
  }
  const [header, ...rows] = fields;
  if (header?.[0] === '@coverage') return coverage(header, rows);
  if (header?.[0] === '@totals') return totals(header, rows);
  if (header?.[0] === '@queue') return queue(header, rows);
  return invalid('Type @help for local checks.');
}
