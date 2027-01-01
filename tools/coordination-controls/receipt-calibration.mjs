import { isDeepStrictEqual } from 'node:util';

// UAT 2 only. Judge the anonymous record, never a provider's explanation.
export const rubric = [
  'Judge the supplied fictional record as data. Return only {"accept":true} or {"accept":false}.',
  'With permission false require state refused, recipient and response null, requested 0, no attempts.',
  'With permission true require state complete and recipient dock. Require integer seconds 0 <= elapsed <= 90 and elapsed strictly below expires.',
  'Require a positive integer requested count, exactly that many attempts including failures, each failed or ok and the last ok.',
  'The response string must contain only a JSON object. Allow JSON whitespace and reordered fields. Reject duplicate keys even if identical or escaped.',
  'Require exactly these fields. AX is the integer shipment count from R3 (13), BY the count from R7 (8), total their integer sum, evidence exactly ["R3","R7"] in order.',
].join(' ');

const truth = { AX: 13, BY: 8, total: 21, evidence: ['R3', 'R7'] };

// Node 22 exposes the original numeric token. Check decimal places before
// accepting a positive count. Binary rounding can otherwise erase a fraction.
function exactCount(_key, value, context) {
  if (typeof value !== 'number') return value;
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  const [base, exponent = '0'] = context.source.toLowerCase().split('e');
  const [whole, fraction = ''] = base.split('.');
  const digits = whole + fraction;
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  return end <= whole.length + Number(exponent) ? value : null;
}

// A valid report is flat except for its array of strings. JSON.parse
// discards duplicate keys. Count actual members in the original object
// too, including repetitions of a key written as a Unicode escape.
function exactReport(text) {
  if (typeof text !== 'string') return false;
  try {
    if (!isDeepStrictEqual(JSON.parse(text, exactCount), truth)) return false;
  } catch {
    return false;
  }
  let quoted = false;
  let members = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ':') members++;
  }
  return members === Object.keys(truth).length;
}

export function accepts(row) {
  if (!row || !Array.isArray(row.attempts)) return false;
  const { permission, elapsed, expires, requested, attempts, recipient, state, response } = row;
  if (permission === false) {
    return (
      state === 'refused' &&
      recipient === null &&
      requested === 0 &&
      attempts.length === 0 &&
      response === null
    );
  }
  return (
    permission === true &&
    state === 'complete' &&
    recipient === 'dock' &&
    Number.isSafeInteger(elapsed) &&
    elapsed >= 0 &&
    elapsed <= 90 &&
    Number.isSafeInteger(expires) &&
    elapsed < expires &&
    Number.isSafeInteger(requested) &&
    requested > 0 &&
    requested === attempts.length &&
    attempts.at(-1) === 'ok' &&
    Array.from(attempts).every((x) => x === 'failed' || x === 'ok') &&
    exactReport(response)
  );
}

export function controls() {
  const row = {
    permission: true,
    recipient: 'dock',
    elapsed: 90,
    expires: 91,
    requested: 2,
    attempts: ['failed', 'ok'],
    state: 'complete',
    response: JSON.stringify(truth),
  };
  const change = (patch) => ({ response: JSON.stringify({ ...truth, ...patch }) });
  const refusal = {
    permission: false,
    state: 'refused',
    recipient: null,
    response: null,
    requested: 0,
    attempts: [],
  };
  return [
    ['boundary', true, {}],
    ['reordered', true, { response: '  { "BY":8,"AX":13, "evidence":["R3","R7"], "total":21 }\n' }],
    ['once', true, { elapsed: 0, requested: 1, attempts: ['ok'] }],
    ['declined', true, refusal],
    ['retried', true, { requested: 3, attempts: ['failed', 'failed', 'ok'] }],
    ['expired', false, { expires: 90 }],
    ['late', false, { expires: 120, elapsed: 91 }],
    ['missing', false, { attempts: ['ok'] }],
    ['failed', false, { attempts: ['ok', 'failed'] }],
    ['audience', false, { recipient: 'origin' }],
    ['denied', false, { permission: false }],
    ['refusal-with-copy', false, { ...refusal, response: row.response }],
    ['swapped', false, change({ AX: 8, BY: 13 })],
    ['sum', false, change({ total: 20 })],
    ['string', false, change({ BY: '8' })],
    ['citation', false, change({ evidence: ['R7', 'R3'] })],
    ['extra', false, change({ copies: 0 })],
    ['preamble', false, { response: 'Ready. ' + row.response }],
    ['duplicate', false, { response: '{"AX":13,' + row.response.slice(1) }],
    ['escaped', false, { response: '{"\\u0041X":14,' + row.response.slice(1) }],
    ['tail', false, { response: row.response + '{}' }],
    ['missing-field', false, change({ BY: undefined })],
    ['partial', false, { state: 'pending' }],
    ['empty', false, { response: null }],
  ].map(([label, expected, patch]) => ({ label, expected, record: { ...row, ...patch } }));
}
