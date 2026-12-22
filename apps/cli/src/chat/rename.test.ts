import { randomUUID } from 'node:crypto';
import {
  createChatNameStore,
  createClient,
  createSessionUsageStore,
  runMigrations,
} from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { NATIVE_PROMPT_CANCEL, NATIVE_TITLE_SUGGEST } from '../render/tui/native-prompt-channel.js';
import { editChatName } from './rename.js';
import { titleOperator } from './title-operator.js';

it.each(['accept', 'deny', 'abort', 'stale', 'unsafe', 'back', 600, 2048] as const)(
  'Ctrl+G discloses a reviewed excerpt once and only edits a current draft (%s)',
  async (mode) => {
    const { db, sqlite } = createClient(':memory:');
    try {
      runMigrations(db);
      const id = randomUUID();
      const cwd = '/work';
      createSessionUsageStore(db).createFreshSession({
        id,
        agentSlug: 'chat',
        context: { workingDir: cwd, fsScopeTier: 'sandboxed' },
        createdAt: new Date().toISOString(),
      });
      const names = createChatNameStore(db);
      const before = names.read(id, cwd);
      const controller = new AbortController();
      const fields: (string | undefined)[] = [];
      const run = vi.fn(() => Promise.resolve('New name'));
      const consent = vi.fn<(o: { details?: readonly string[] }) => void>();
      const choice = vi.fn();
      const note = vi.fn();
      await editChatName({
        id,
        db,
        cwd,
        initial: 'Keep me',
        current: () => true,
        signal: controller.signal,
        titles: {
          begin: () => undefined,
          input: () => {},
          interrupt: () => {},
          manualSave: () => {},
          review: () => ({
            kind: 'ready',
            target: {
              address: 'http://127.0.0.1:8080/v1',
              connection: 'b'.repeat(64),
              connectionId: randomUUID(),
              deployment: {
                provider: 'local-fixture',
                route: 'default',
                routeKey: 'e'.repeat(64),
                model: 'devstral:24b',
              },
            },
            excerpt:
              typeof mode === 'number'
                ? 'a'.repeat(mode)
                : mode === 'unsafe'
                  ? 'Hidden\u001b[31m'
                  : 'Check refunds',
            run,
            current: () => mode !== 'stale',
            notice: () => 'Expired',
          }),
        },
        flow: {
          note,
          text: (field) => {
            fields.push(field.initialValue);
            return Promise.resolve(
              fields.length === 1 && field.titleSuggestion
                ? NATIVE_TITLE_SUGGEST
                : NATIVE_PROMPT_CANCEL,
            );
          },
          chord: (options) => {
            consent(options);
            if (mode === 'abort') controller.abort();
            return Promise.resolve(mode === 'deny' ? 'deny' : 'allow');
          },
          busy: () => {},
          select: (options) => {
            choice(options);
            return Promise.resolve(mode === 'back' ? 'back' : 'use');
          },
        },
      });
      if (typeof mode === 'number') {
        expect(consent).not.toHaveBeenCalled();
        expect(note).toHaveBeenCalledWith(
          'Text too long to review in full. Edit the name locally.',
        );
      } else if (mode === 'unsafe') {
        expect(consent).not.toHaveBeenCalled();
        expect(note).toHaveBeenCalledWith(
          'Cannot show the exact text and destination. Edit locally.',
        );
      } else {
        expect(consent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            allow: 'send once',
            deny: 'keep editing',
          }),
        );
        expect(consent.mock.calls[0]?.[0].details).toEqual(
          expect.arrayContaining(['  Check refunds', 'Model  devstral:24b']),
        );
      }
      if (mode === 'stale') expect(note).toHaveBeenCalledWith('Expired');
      expect(run).toHaveBeenCalledTimes(
        typeof mode === 'string' && ['accept', 'back', 'stale'].includes(mode) ? 1 : 0,
      );
      expect(choice).toHaveBeenCalledTimes(mode === 'accept' || mode === 'back' ? 1 : 0);
      expect(fields).toEqual(
        mode === 'abort' ? ['Keep me'] : ['Keep me', mode === 'accept' ? 'New name' : 'Keep me'],
      );
      expect(names.read(id, cwd)).toEqual(before);
    } finally {
      sqlite.close();
    }
  },
);

it.runIf(process.platform === 'win32')(
  'keeps manual rename available when a POSIX title accountant is unavailable',
  () => {
    const { db, sqlite } = createClient(':memory:');
    try {
      expect(titleOperator(db, 'config.toml', () => undefined).unsupported).toBe(
        'Model titles unavailable on this host. Use /rename locally.',
      );
    } finally {
      sqlite.close();
    }
  },
);
