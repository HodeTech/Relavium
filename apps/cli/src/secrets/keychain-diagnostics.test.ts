import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mcpSecretCommand } from '../commands/mcp-secret.js';
import { captureIo, OwnedTtyInput, parseNdjson } from '../test-support.js';
import { describe, it, expect, vi } from 'vitest';
import { recordingSupported, verifyRecording } from '../diagnostics/recording.test-support.js';
import { createOsKeychainStore } from './os-keychain.js';
const attempted = vi.fn();
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    constructor(
      readonly service: string,
      readonly account: string,
    ) {}
    getPassword() {
      if (this.account === 'PRIVATE_ABSENT') return null;
      throw new Error('PRIVATE_KEY');
    }
    setPassword() {
      attempted();
      throw new Error('PRIVATE_KEY');
    }
    deletePassword() {
      throw new Error('PRIVATE_KEY');
    }
  },
}));
describe.runIf(recordingSupported)('credential diagnostics', () => {
  it('counts credential access failures once and ignores an absent entry', async () => {
    await verifyRecording(['credential_failed', 'credential_failed', 'credential_failed'], () => {
      const store = createOsKeychainStore();
      expect(store.get('PRIVATE_ABSENT')).toBeNull();
      expect(() => store.get('PRIVATE_ACCOUNT')).toThrow();
      expect(() => store.set('PRIVATE_ACCOUNT', 'PRIVATE_KEY')).toThrow();
      expect(() => store.delete('PRIVATE_ACCOUNT')).toThrow();
    });
  });

  it('records one failure when MCP reports a failed native credential write', async () => {
    const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'mcp-custody-'));
    vi.stubEnv('HOME', cwd);
    try {
      attempted.mockClear();
      await verifyRecording(['credential_failed'], async () => {
        const capture = captureIo();
        const nativeStdin = new OwnedTtyInput();
        nativeStdin.isTTY = false;
        nativeStdin.push(Buffer.from('PRIVATE_SYNTHETIC'));
        nativeStdin.push(null);
        const exit = await mcpSecretCommand(
          'set-secret',
          { options: {}, positionals: ['sample'] },
          {
            global: { cwd, json: true, color: false, configPath: undefined, verbosity: 'normal' },
            io: { ...capture.io, nativeStdin },
          },
        );
        expect(exit).toBe(1);
        expect(parseNdjson(capture.out())).toMatchObject([{ reason: 'custody_unavailable' }]);
        expect(attempted).toHaveBeenCalledTimes(1);
      });
    } finally {
      vi.unstubAllEnvs();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
