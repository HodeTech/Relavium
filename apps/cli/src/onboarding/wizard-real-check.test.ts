import { Readable } from 'node:stream';

import {
  createClient,
  createModelDiagnosticStore,
  createProviderStore,
  runMigrations,
} from '@relavium/db';

import type { Key } from 'ink';
import { describe, expect, it, vi } from 'vitest';

import { SessionWorkOwner } from '../chat/session-work-owner.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import type { CliIo } from '../process/io.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { runNativeSetup } from './wizard.js';

const io: CliIo = {
  env: {},
  stdoutIsTty: true,
  stdinIsTty: true,
  stdin: Readable.from([]),
  writeOut: () => {},
  writeErr: () => {},
  writeOutAcknowledged: async () => {},
  writeErrAcknowledged: async () => {},
};
const KEY: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};
describe('production setup with a work owner', () => {
  it('confirms storage and the starter before saving, with no request on a draft or saved key', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const fixture = invocationFixture();
    const owner = new SessionWorkOwner(fixture.invocation, 'home', {
      cancel: () => {},
      cleanup: async () => {},
    });
    try {
      const channel = createNativePromptChannel();
      const signal = channel.flow.begin();
      const resolveProvider = vi.fn(() => undefined);
      const set = vi.fn();
      const running = runNativeSetup(
        {
          initialProvider: 'openai',
          workOwner: owner,
          io,
          store: createProviderStore(client.db, { uuid: () => 'id', now: () => 1 }),
          keychain: {
            claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
            get: () => null,
            set,
            delete: () => false,
          },
          resolver: { resolveProvider, keyFor: () => '' },
          writeDefaultModel: vi.fn(),
        },
        {
          flow: channel.flow,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
          endpointContext: () => 'official',

          stages: {
            provider: channel.flow,
            key: channel.flow,
            done: () => Promise.resolve(),
          },
        },
      );
      expect(channel.ui.getSnapshot().note).toContain('No test request or charge.');
      expect(channel.ui.getSnapshot().note).toContain('as the starter.');
      channel.ui.paste('synthetic-key-w13');
      channel.ui.input('\r', { ...KEY, return: true });
      expect(await running).toMatchObject({ kind: 'finished', stored: true });
      expect(set).toHaveBeenCalledOnce();
      expect(resolveProvider).not.toHaveBeenCalled();
      expect(createModelDiagnosticStore(client.db).recent()).toEqual([]);
      await channel.flow.end();
      await owner.close();
    } finally {
      client.sqlite.close();
    }
  });
});
