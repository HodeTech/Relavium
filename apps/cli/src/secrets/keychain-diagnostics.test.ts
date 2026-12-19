import { expect, vi } from 'vitest';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { createOsKeychainStore } from './os-keychain.js';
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
      throw new Error('PRIVATE_KEY');
    }
    deletePassword() {
      throw new Error('PRIVATE_KEY');
    }
  },
}));
recordingCase('counts credential access failures once and ignores an absent entry', async () => {
  await verifyRecording(['credential_failed', 'credential_failed', 'credential_failed'], () => {
    const store = createOsKeychainStore();
    expect(store.get('PRIVATE_ABSENT')).toBeNull();
    expect(() => store.get('PRIVATE_ACCOUNT')).toThrow();
    expect(() => store.set('PRIVATE_ACCOUNT', 'PRIVATE_KEY')).toThrow();
    expect(() => store.delete('PRIVATE_ACCOUNT')).toThrow();
  });
});
