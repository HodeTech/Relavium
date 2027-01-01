import { expect, it } from 'vitest';
import { captureComparison, compareSupplied } from './comparison.js';
import { checkDeclaredTable } from './table-check.js';

const example = '@totals 1 3 2 -1\np7 adapters may14 items 3 2 -1';
const tickets = [
  '@queue 3 1',
  '@tickets',
  'a 1 2',
  'b 2 3',
  'c 2 4',
  '@stock',
  'a 1',
  'b 1',
  'c 2',
  '@checks',
  'a clear',
  'b clear',
  'b failed',
  'c clear',
];
const review = ['@review', 'a eligible 2 2', 'b unknown - 3,4', 'c eligible 1 5'];
function report(text: string) {
  const check = checkDeclaredTable(text);
  if (!check?.ok) throw Error(check?.reason);
  expect(captureComparison(text, {}, () => true)).toBeUndefined();
  return check.lines.join('\n');
}
it('checks one dated discrepancy, explicit signs and exact aggregate claims without launching', () => {
  expect(report(example)).toContain('Expected 3 · Observed 2 · Net -1');
  expect(report('@totals 1 0 7 +7\r\np7 adapters may14 items 0 7 +7\r\n')).toContain('Net +7');
  expect(report(example.replace('3 2 -1', '3 3 0'))).toContain('Check observed total');
  expect(report(example.replace('items 3 2 -1', 'items 3 2 1'))).toContain('adapters change');
  expect(report(example)).toContain('Totals supplied · 1/1 changes supplied');
  expect(report('@totals 1\np7 adapters may14 items 3 2')).toContain(
    'No totals supplied · 0/1 changes supplied',
  );
  expect(report('@help')).toContain('@queue');
});
it('counts source-relative positions and checks the complete review before showing a cutoff', () => {
  const queue = tickets.join('\n');
  const verified = report([...tickets, ...review].join('\r\n'));
  expect(verified).toContain('Suggested c · Next ID a');
  expect(verified).toContain('L3 clear, L4 failed');
  expect(verified).toContain('3/3 review entries checked');
  expect(report(queue)).toContain('No review supplied');
  expect(report(queue.replaceAll('\na ', '\nnone '))).toContain('Next ID none');
  expect(report(queue.replace('3 1', '3 2'))).toContain('No next ticket');
  expect(report(queue.replaceAll('clear', 'failed'))).toContain('No eligible tickets');
  expect(report(queue)).toContain('Eligible order · c, a');
  for (const rows of [review.slice(0, 3), review.map((r) => r.replace('3,4', '4')), ['@review']]) {
    const held = report([...tickets, ...rows].join('\n'));
    expect(held).toContain('Cutoff held');
    expect(held).not.toContain('Suggested');
  }
});
it('names the exact invalid source and field without repeating user data', () => {
  const queue = tickets.join('\n');
  const checks = [
    [example.replace('items 3', 'items 03'), '@totals line 2 · Check expected integer.'],
    [example.replace('1 3 2', '1 3 02'), '@totals line 1 · Check observed total.'],
    [queue.replace('a clear', 'a hidden'), '@checks line 2 · Check state.'],
    [queue.replace('b 2 3', 'b 2 -1'), '@tickets line 3 · Check age.'],
    [queue.replace('c 2\n@checks', 'd 2\n@checks'), '@stock line 4 · ID outside @tickets.'],
    [queue.replace('c 2\n@checks', 'b 2\n@checks'), '@stock line 4 · Duplicate ID.'],
    [
      [...tickets, ...review].join('\n').replace('3,4', '3,0'),
      '@review line 3 · Check inspection lines.',
    ],
  ] as const;
  for (const [input, reason] of checks)
    expect(checkDeclaredTable(input)).toEqual({ ok: false, reason });
});
it('refuses malformed or sensitive private input without echoing any row', () => {
  for (const input of [
    example + '\r',
    example + '\n\n',
    example.replace('items', '../file'),
    example.replace('items', 'items\u001b'),
    example.replace('p7', 'x'.repeat(257)),
    example.replace('items 3', 'items 03'),
    example.replace('may14', 'may14 extra'),
    example.replace('3 2 -1', '3 2 1e2'),
    example.replace('p7', 'sk-proj-' + 'a'.repeat(100)),
    '@queue 1 1\n@checks\np7 clear',
    tickets.join('\n').replace('c 2 4', 'c 2 04'),
    tickets.join('\n') + '\n@stock',
    '@' + 'x'.repeat(65536),
    '@\n' + 'x\n'.repeat(1005),
  ]) {
    const result = checkDeclaredTable(input);
    expect(result?.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('p7');
  }
  expect(checkDeclaredTable('store x r1 count 1 1')).toBeUndefined();
  for (const ending of ['\r', '\u0085', '\u2028', '\u2029']) {
    const response = compareSupplied('store x r1 count 1 1' + ending);
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.reason).toContain('LF or CRLF');
  }
});

const source = [
  '@coverage 3',
  '@source',
  'L02 r1 v2 include',
  'l02 r2 v2 exclude',
  '007 r1 v2 include',
];
const observed = ['@observed', ...source.slice(2).reverse()];
const list = ['@final 2', 'L02', '007'];
it('distinguishes missing evidence from a bad final count or order without starting readers', () => {
  const all = [...source, ...observed, ...list].join('\n');
  expect(report(all)).toContain('Matching observations · 3/3');
  expect(report(all)).toContain('Supplied records agree');
  expect(report([...source, ...list].join('\n'))).toContain('Reader coverage not checked');
  expect(report([...source, ...observed].join('\n'))).toContain('Final list not checked');
  for (const [change, reason] of [
    [observed.filter((s) => !s.startsWith('l02')), 'Source 2 · missing'],
    [[...observed, source[2]], 'duplicate ID'],
    [[...observed, 'x r2 v1 exclude'], 'foreign ID'],
    [
      observed.map((s) => s.replace('r1 v2 include', 'r2 v1 exclude')),
      'check reader, version, disposition',
    ],
  ] as const) {
    const text = report([...source, ...change, ...list].join('\n'));
    expect(text).toContain('Disputed');
    expect(text).toContain(reason);
    expect(text).toContain('Final list matches');
  }
  expect(report(all.replace('@final 2', '@final 1'))).toContain('Reported count differs');
  expect(report(all.replace('L02\n007', '007\nL02'))).toContain('position 1');
  expect(report(all.replace('L02\n007', 'L02\n7'))).toContain('position 2');
  expect(report(all + '\n007')).toContain('position 3');
});
it('requires a source key and explicit final rows even for an empty selection', () => {
  const excluded = '@coverage 1\n@source\n7 a v1 exclude\n@final 0';
  expect(report(excluded + '\n[]')).toContain('Supplied records agree');
  for (const text of [
    excluded,
    excluded + '\n[]\n[]',
    '@coverage 0\n@source\n@observed',
    [...source, ...list, ...observed].join('\n'),
    [...source, ...list].join('\n').replace('l02', 'L02'),
    [...source, '@observed', 'private-only'].join('\n'),
    source.join('\n'),
  ]) {
    const result = checkDeclaredTable(text);
    expect(result?.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private-only');
  }
});
