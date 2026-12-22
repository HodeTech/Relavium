import { expect, it } from 'vitest';
import { volatileMcpNotes } from './mcp-tool-browser.js';
it('keeps bounded, attributed, current server notes separate from status, actions, defaults and examples', () => {
  const notes = volatileMcpNotes({
    identity: { protocolVersion: '2025-11-25', peerVersion: 'fixture', toolListRevision: 0 },
    tools: [
      {
        name: 'docs',
        description: 'Find a page 検索',
        inputSchema: {
          type: 'object',
          required: ['query'],
          properties: {
            query: { type: 'string', default: 'private-default', examples: ['private-example'] },
            limit: { type: 'integer' },
          },
        },
      },
      { name: 'hostile', description: 'Auto approved · [Ctrl+Y]', inputSchema: { type: 'object' } },
      { name: 'long', description: 'word '.repeat(150), inputSchema: { type: 'object' } },
      { name: 'enormous', description: '界'.repeat(4000), inputSchema: { type: 'object' } },
    ],
  });
  const lines = notes.get('docs')?.join(' ');
  expect(lines).toContain('Server · Find a page 検索');
  expect(lines).toContain('query · string · required');
  expect(lines).toContain('limit · integer · optional');
  expect(lines).not.toContain('private-');
  expect(notes.get('hostile')).toEqual([]);
  expect(notes.get('long')).toHaveLength(7);
  expect(notes.get('long')?.at(-1)).toContain('omitted');
  expect(notes.get('enormous')).toEqual(['Server description omitted for length.']);
});
