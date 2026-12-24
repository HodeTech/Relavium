import assert from 'node:assert/strict';
import { test } from 'node:test';
import installCompat from './install-compat.cjs';

test('only early Node 22 selects the compatible server for the reviewed MCP SDK versions', () => {
  const parent = '@modelcontextprotocol/sdk@1.32.2 || 1.32.3';
  for (const version of ['22.0.0', '22.11.1']) {
    assert.deepEqual(installCompat(version), {
      npm: { [parent]: { '@hono/node-server': '~2.1.13' } },
      pnpm: { [parent + '>@hono/node-server']: '~2.1.13' },
    });
  }
  for (const version of ['20.19.1', '22.12.0', '22.23.1', '23.0.0', '24.0.0'])
    assert.deepEqual(installCompat(version), {});
});
