import { it, expect } from 'vitest';
import { checkedNetworkPreview, readGuidedReply } from './network-disclosure.js';
import { prepareKeyedQuery } from '../web/search-request.js';

const preview = (value: string) =>
  checkedNetworkPreview('web_search', 'Search', [{ name: 'Query', value }]);

it.each(['می\u200cخواهم', '👩‍💻', '❤️', 'क्‍ष'])('keeps visible language forms %s', (query) => {
  expect(prepareKeyedQuery({ query })?.query).toBe(query);
  expect(preview(query).fields?.[0]?.value).toBe(query);
});

it.each([
  'Bearer ' + 'x'.repeat(48),
  'sk-' + 'x'.repeat(48),
  'a\u202eb',
  'a\u0000b',
  'a\u200bb',
  'a\ud800b',
  'sk-\u200d' + 'x'.repeat(48),
  'x'.repeat(4097),
  '語'.repeat(4097),
])('refuses unsafe or oversized disclosure %#', (query) => {
  expect(prepareKeyedQuery({ query })).toBeUndefined();
  expect(() => preview(query)).toThrow('Cannot safely display');
});

it('admits only text and discards annotations and metadata', () => {
  const reply = readGuidedReply({
    isError: false,
    content: [
      {
        type: 'text',
        text: 'Public result',
        annotations: { audience: ['assistant'] },
        _meta: { label: 'private' },
      },
    ],
  });
  expect(reply.kind).toBe('Unverified server text');
  expect(JSON.stringify(reply)).not.toContain('private');
});
it('stops before interpreting a cancelled result', () => {
  expect(() => readGuidedReply({}, AbortSignal.abort())).toThrow('cancelled');
});
it.each([
  { isError: true, content: [{ type: 'text', text: 'failed' }] },
  { isError: false, content: [{ type: 'image', text: 'fake' }] },
  { isError: false, content: [{ type: 'text', text: 'ok' }, { type: 'resource' }] },
  { isError: false, content: Array.from({ length: 257 }, () => ({ type: 'text', text: 'item' })) },
])('rejects unusable server reply %#', (result) => {
  expect(readGuidedReply(result).kind).toBe('No usable response');
});

it.each([
  [{ isError: true, content: [{ type: 'text', text: 'PRIVATE_ERROR' }] }, 'Search service error'],
  [{ isError: false, content: [] }, 'Empty response'],
  [{ isError: false, content: [{ type: 'text', text: '  ' }] }, 'Empty response'],
  [
    { isError: false, content: [{ type: 'image', text: 'PRIVATE_ERROR' }] },
    'Unsupported response format',
  ],
  [
    { isError: false, content: [{ type: 'text', text: 'PRIVATE_ERROR\u202e' }] },
    'Response could not be displayed safely',
  ],
] as const)('explains the failure without passing on server data %#', (input, reason) => {
  const result = readGuidedReply(input);
  expect(result).toMatchObject({ kind: 'No usable response', reason });
  expect(JSON.stringify(result)).not.toContain('PRIVATE_ERROR');
});
