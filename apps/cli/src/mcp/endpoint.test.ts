import { describe, expect, it } from 'vitest';

import {
  assertSafeNetworkEndpoint,
  McpNetworkEndpointError,
  RemoteMcpWebSocketError,
  reviewableMcpBearerEndpoint,
} from './endpoint.js';

describe('MCP registration and account review', () => {
  it.each([
    ['malformed', 'not a URL'],
    ['credentials', 'https://example.org/mcp?token=ONLY_A_FIXTURE'],
    ['credentials', 'https://user:ONLY_A_FIXTURE@example.org/mcp'],
    ['metadata', 'http://169.254.169.254/mcp'],
    ['private', 'https://localhost:9443/mcp'],
    ['insecure', 'http://example.org/mcp'],
  ])('returns the typed %s repair without echoing the destination (case %#)', (reason, url) => {
    expect.assertions(3);
    try {
      assertSafeNetworkEndpoint('docs', url, 'http', reason === 'metadata');
    } catch (error) {
      expect(error).toBeInstanceOf(McpNetworkEndpointError);
      expect(error).toMatchObject({ reason, code: 'invalid_invocation' });
      expect(String(error)).not.toContain('ONLY_A_FIXTURE');
    }
  });

  it('limits a local declaration to its exact port and keeps remote WebSocket unavailable', () => {
    expect(assertSafeNetworkEndpoint('docs', 'ws://localhost:4400/mcp', 'websocket', true)).toEqual(
      { host: 'localhost', port: 4400 },
    );
    expect(() =>
      assertSafeNetworkEndpoint('docs', 'wss://example.org/mcp', 'websocket', true),
    ).toThrow(RemoteMcpWebSocketError);
    expect(
      assertSafeNetworkEndpoint('docs', 'https://example.org/mcp', 'http', false),
    ).toBeUndefined();
  });

  it('offers the exact HTTPS destination only for an eligible bearer binding', () => {
    const target = 'https://example.org/mcp';
    expect(reviewableMcpBearerEndpoint('http', target, false)).toBe(target);
    for (const url of [
      undefined,
      'invalid',
      target + '?q=test',
      target + '#here',
      'http://example.org/',
    ]) {
      expect(reviewableMcpBearerEndpoint('http', url, false)).toBeUndefined();
    }
    expect(reviewableMcpBearerEndpoint('http', target, true)).toBeUndefined();
  });
});
