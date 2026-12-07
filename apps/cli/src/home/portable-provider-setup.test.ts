import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { expect, it } from 'vitest';

import { loadResolvedConfig } from '../config/load.js';
import { prepareGlobalPreferences } from '../config/write.js';
import { createProviderResolver } from '../engine/providers.js';
import { openSessionStore } from '../history/session-open.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { ADD_LOCAL_PROVIDER, createPortableProviderSetup } from './portable-provider-setup.js';

it.skipIf(process.platform === 'win32')(
  'reviews a local connection before saving its exact deployment for new chats',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-portable-setup-'));
    const opened = openSessionStore(home);
    try {
      const providers = createProviderResolver({}, undefined, {
        reviewedRoutes: { home, cwd: home },
      });
      const choices = [
        'manual',
        'manual',
        'default',
        'review',
        'continue',
        'default',
        'Local/Model',
        'use',
      ];
      const notes: string[] = [];
      const answers = ['local-lab', 'http://127.0.0.1:11434/v1', 'Local/Model', '32768', '2048'];
      const signal = new AbortController().signal;
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: (message) => {
          notes.push(message);
        },
        busy: () => undefined,
        pick: () => Promise.reject(new Error('Unexpected picker')),
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        password: () => Promise.reject(new Error('A local route needs no key')),
        text: ({ validate }) => {
          const text = answers.shift();
          if (text === undefined) throw new Error('Missing fixture answer');
          expect(validate?.(text)).toBeUndefined();
          return Promise.resolve(text);
        },
        select: ({ message, options, details }) => {
          const selected = choices.shift();
          if (selected === undefined) throw new Error('Missing fixture choice');
          expect(
            options.some(({ value }) => value === selected),
            `${message} / ${selected} / ${notes.join(' · ')}`,
          ).toBe(true);
          if (message === 'Approve this destination?') {
            expect(options.find(({ value }) => value === selected)?.guarded).toBe(true);
            expect(details?.join(' ')).toContain('http://127.0.0.1:11434/v1');
            expect(
              createProviderDraftStore(opened.db).inspect('local-lab', 'default')?.approval,
            ).toBeUndefined();
          }
          return Promise.resolve(selected);
        },
      };
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        localPresence: () => Promise.resolve([]),
        env: {},
        providers,
        size: () => ({ cols: 100, rows: 40 }),
        writeDefault: (model, provider, admit, deployment) => {
          const saved = prepareGlobalPreferences(
            {
              defaultModel: model,
              defaultProvider: provider,
              defaultDeployment: deployment,
            },
            home,
          ).publish(admit);
          return Promise.resolve({ kind: 'saved', durability: saved.durability });
        },
      });
      await expect(
        setup.open(ADD_LOCAL_PROVIDER, {
          flow,
          prompt: flow,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        }),
      ).resolves.toMatchObject({ kind: 'saved' });
      expect(choices).toEqual([]);
      const config = loadResolvedConfig({ cwd: home, home }).config.chat;
      expect(config.defaultDeployment).toMatchObject({
        provider: 'local-lab',
        model: 'Local/Model',
        route: 'default',
        routeKey: createProviderDraftStore(opened.db).inspect('local-lab', 'default')?.approval
          ?.routeKey,
      });
    } finally {
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);
