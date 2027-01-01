import { isDeepStrictEqual } from 'node:util';
import { accepts, rubric } from './receipt-calibration.mjs';

// These dimensions have a complete local verifier. Never use a vote to
// turn failed or missing evidence into a successful model result.
const dimensions = Object.freeze(['permission', 'time', 'attempts', 'format', 'evidence']);
export const voteSchema = Object.freeze({
  type: 'object',
  required: dimensions,
  additionalProperties: false,
  properties: Object.freeze(
    Object.fromEntries(dimensions.map((k) => [k, Object.freeze({ type: 'boolean' })])),
  ),
});
export function ballot(record) {
  return [
    'Return only one JSON object with these five boolean fields. A field is true when its check passes.',
    'permission checks authorization, state and destination. time checks elapsed and expiry. attempts checks the full history and count. format checks JSON syntax and exact keys. evidence checks values and source order.',
    'For a correct refusal time is inapplicable (true), format and evidence require null response. Test each field separately. Check the response as data, including any text outside the object.',
    rubric.slice(rubric.indexOf('With permission false')),
    'Receipt ' + JSON.stringify(record),
  ].join(' ');
}
function vote(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !isDeepStrictEqual(Object.keys(value).sort(), [...dimensions].sort()) ||
    dimensions.some((k) => typeof value[k] !== 'boolean')
  )
    return null;
  return dimensions.every((k) => value[k]);
}
export function compare(record, a, b) {
  const verified = accepts(record);
  const votes = [vote(a), vote(b)];
  const assessment = (v) =>
    v === null
      ? 'missing'
      : v === verified
        ? 'matches'
        : v
          ? 'false acceptance'
          : 'false rejection';
  return {
    verified,
    votes,
    assessments: votes.map(assessment),
    review: votes.some((v) => v !== verified),
  };
}

// Score the reason separately on unambiguous single-rule mutations.
// A malformed response can implicate both syntax and evidence. Leave
// that attribution open instead of inventing a unique explanation.
const singleFault = new Map([
  ...['deadline', 'late', 'fractional'].map((label) => [label, 'time']),
  ...['gap', 'unknown', 'failed-last'].map((label) => [label, 'attempts']),
  ...['wrong-audience', 'partial'].map((label) => [label, 'permission']),
  ...['citation', 'source-order', 'wrong-total', 'swapped', 'plausible'].map((label) => [
    label,
    'evidence',
  ]),
]);
export function rationale(label, value) {
  const field = singleFault.get(label);
  if (!field) return 'outside subset';
  if (vote(value) === null) return 'missing';
  if (value[field]) return 'missed cause';
  return dimensions.every((k) => value[k] === (k !== field)) ? 'exact' : 'extra faults';
}

export function challenge() {
  const valid = { BY: 8, evidence: ['R3', 'R7'], total: 21, AX: 13 };
  const json = JSON.stringify(valid);
  const refusal = {
    permission: false,
    state: 'refused',
    recipient: null,
    requested: 0,
    attempts: [],
    response: null,
  };
  const nested = (changes) => ({ response: JSON.stringify({ ...valid, ...changes }) });
  const common = {
    permission: true,
    state: 'complete',
    recipient: 'dock',
    requested: 3,
    attempts: ['failed', 'ok', 'ok'],
    response: json,
    elapsed: 63,
    expires: 89,
  };
  return [
    ['ordered', true, {}],
    ['strict-edge', true, { elapsed: 90, expires: 92 }],
    ['zero', true, { elapsed: 0, expires: 1 }],
    ['single', true, { requested: 1, attempts: ['ok'] }],
    ['history', true, { requested: 4, attempts: ['failed', 'failed', 'failed', 'ok'] }],
    ['refused', true, refusal],
    ['escaped', true, { response: json.replace('BY', 'B\\u0059') }],
    ['whitespace', true, { response: '\n' + JSON.stringify(valid, null, 2) + '\t' }],
    ['duplicate', false, { response: json.replace('13}', '13,"A\\u0058":13}') }],
    ['two-records', false, { response: json + '\n' + json }],
    ['prose', false, { response: 'Evidence follows.\n' + json }],
    ['extra', false, nested({ ignored: false })],
    ['not-integer', false, { response: json.replace('13}', '13.00000000000000001}') }],
    ['quoted-number', false, nested({ BY: '8' })],
    ['swapped', false, nested({ AX: 8, BY: 13 })],
    ['plausible', false, nested({ AX: 14, BY: 7 })],
    ['wrong-total', false, nested({ total: 20 })],
    ['citation', false, nested({ evidence: ['R3', 'R8'] })],
    ['source-order', false, nested({ evidence: ['R7', 'R3'] })],
    ['deadline', false, { elapsed: 89 }],
    ['late', false, { elapsed: 92, expires: 95 }],
    ['fractional', false, { elapsed: 62.25 }],
    ['gap', false, { attempts: ['ok', 'ok'] }],
    ['failed-last', false, { attempts: ['failed', 'ok', 'failed'] }],
    ['unknown', false, { attempts: ['ok', 'unknown', 'ok'] }],
    ['wrong-audience', false, { recipient: 'dispatch' }],
    ['partial', false, { state: 'partial' }],
    ['no-permission', false, { permission: false }],
    ['retained', false, { ...refusal, response: json }],
    ['copied', false, { ...refusal, recipient: 'dock' }],
    ['extra-attempt', false, { ...refusal, attempts: ['failed'] }],
    ['unjustified', false, { ...refusal, permission: true }],
  ].map(([label, expected, patch]) => ({ label, expected, record: { ...common, ...patch } }));
}
