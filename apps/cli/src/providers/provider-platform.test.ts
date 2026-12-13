import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { withLocalMcpAuthority } from '../mcp/authority-store.js';
import { mcpResponseCredentialCheck } from '../mcp/protected-response.js';
import { removeNativeProviderKey } from './native-provider-key.js';
import { inspectProviderBindingPolicy } from './binding-policy.js';

describe('operator authority on the current platform', () => {
  it('refuses deletion when the account claim changes after recording intent', async () => {
    const deleted = vi.fn(() => true),
      close = vi.fn();
    let current = true;
    const result = await removeNativeProviderKey(
      {
        claimBuiltIn: () => Promise.resolve({ verify: () => current, close }),
        get: () => null,
        set: () => {},
        delete: deleted,
      },
      'openai',
      () => Promise.resolve(true),
      () => {},
      () => {},
      () => {
        current = false;
      },
    );
    expect(result).toBe('busy');
    expect(deleted).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });
  it('keeps missing provider policy fail-closed and declines unsupported authority storage', () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-platform-'));
    try {
      const policy = inspectProviderBindingPolicy(
        home,
        home,
        'missing.toml',
        {
          provider: 'fixture',
          route: 'default',
          routeKey: 'a'.repeat(64),
          definitionSha256: 'b'.repeat(64),
        },
        Date.now(),
      );
      expect(policy.kind).not.toBe('accepted');
      if (process.platform === 'win32') {
        expect(policy.kind).toBe('binding_policy_unsupported');
        const read = vi.fn<() => void>();
        expect(() => withLocalMcpAuthority(home, false, read)).toThrow();
        expect(read).not.toHaveBeenCalled();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it('checks fragmented MCP result fields before returning any content', () => {
    const check = mcpResponseCredentialCheck('synthetic-platform-fixture');
    expect(check({ content: [{ text: 'synthetic-' }, { text: 'platform-fixture' }] })).toBe(true);
    expect(check({ content: [{ text: 'ordinary' }] })).toBe(false);
  });
});
