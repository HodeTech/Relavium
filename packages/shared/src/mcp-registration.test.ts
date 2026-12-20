import { expect, it } from 'vitest';
import { McpServerRefSchema } from './agent.js';
import { McpServerRegistrationSchema } from './config.js';

it.each(['http', 'sse'])(
  'accepts an explicit false local flag only on public HTTPS with %s Bearer',
  (transport) => {
    const auth = { mode: 'bearer', secret: 'docs' };
    for (const [url, local, expected] of [
      ['https://docs.example.org', false, true],
      ['https://docs.example.org', true, false],
      ['https://localhost', false, false],
      ['http://docs.example.org', false, false],
    ] as const) {
      const fields = { transport, url, allow_local_endpoint: local, auth };
      expect(McpServerRefSchema.safeParse({ id: 'docs', ...fields }).success).toBe(expected);
      expect(McpServerRegistrationSchema.safeParse({ name: 'docs', ...fields }).success).toBe(
        expected,
      );
    }
  },
);
