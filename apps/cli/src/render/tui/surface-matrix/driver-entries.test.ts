import '../force-color.js';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import { NOTE_DEFAULTS } from '@relavium/shared';
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn } from '../../../chat/test-support.js';
import { createProviderResolver } from '../../../engine/providers.js';
import { driveHome } from '../../../home/drive-home.js';
import { readMcpManagementView } from '../../../mcp/management-view.js';
import { ChatNotes } from '../../../notes/port.js';
import { invocationFixture } from '../../../process/invocation.test-support.js';
import { captureIo } from '../../../test-support.js';
import { RootApp, type RootAppProps } from '../home-app.js';
import { mountStandaloneChat } from './chat-host.js';
import { mountInk, type InkMount } from './mount.js';
import { DRIVER_ENTRIES } from './product-surfaces.js';
import { checkProperties } from './properties.js';
import { operatorSettingsPortFor, settingsPortFor } from './settings-fixture.js';
import { DEFAULT_BELOW_FLOOR } from './registry.js';
import { BELOW_FLOOR_VARIANT, FLOOR_VARIANTS, variantName, type Variant } from './variants.js';

vi.mock('../../../secrets/os-keychain.js', () => ({
  createOsKeychainStore: () => ({ get: () => null, set: () => undefined, delete: () => false }),
}));

/** Use the renderer-ready callback and the command ports installed by driveHome.
 * No command is sent on the first run. A hosted /resume starts inside a real
 * chat, while /author starts at the Home and opens its chooser in chat. */
async function withHome(
  cwd: string,
  homeDir: string,
  variant: Variant,
  keyless: boolean,
  use: (props: RootAppProps, mount: InkMount) => Promise<void>,
) {
  const f = invocationFixture();
  const client = createClient(':memory:');
  runMigrations(client.db);
  const configPath = join(homeDir, '.relavium', 'config.toml');
  writeFileSync(configPath, '[preferences]\ndefault_mode="ask"\ndefault_mode_hint_shown=true\n');
  let size = variant.size;
  const listeners = new Set<() => void>();
  let mounted: InkMount | undefined;
  let props: RootAppProps | undefined;
  let id = 0;
  let finishRender = (): void => {};
  const exited = new Promise<void>((resolve) => {
    finishRender = resolve;
  });
  let escaped: unknown;
  const running = driveHome({
    homeDir,
    outputStoreFactory: () => Promise.resolve(undefined),
    invocation: f.invocation,
    io: { ...captureIo().io, stdoutIsTty: true, stdinIsTty: true, env: { TERM: 'xterm-256color' } },
    global: {
      cwd,
      configPath,
      json: false,
      color: variant.color,
      noAltScreen: variant.renderer === 'inline',
      verbosity: 'normal',
    },
    providers: keyless ? createProviderResolver({}) : scriptedResolver([textTurn('first')]),
    now: () => Date.parse('2026-12-18T00:00:00.000Z'),
    uuid: () => 'matrix-entry-' + String(++id),
    firstRunSetup: keyless ? 'automatic' : 'off',
    openSessionStore: () => ({
      store: createSessionStore(client.db),
      db: client.db,
      close: () => client.sqlite.close(),
    }),
    render: (value) => {
      props = value;
      const screen = mountInk(createElement(RootApp, value), variant);
      mounted = {
        ...screen,
        resize: (cols, rows) => {
          size = { cols, rows };
          screen.resize(cols, rows);
          for (const listener of [...listeners]) listener();
        },
      };
      const mount = mounted;
      return {
        unmount: () => {
          mount.unmount();
          finishRender();
        },
        waitUntilExit: () => exited,
        waitUntilRenderFlush: () => mount.settle(),
      };
    },
    getSize: () => size,
    subscribeResize: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeSignals: () => () => {},
    subscribeProcessExit: () => () => {},
    jobControlLifecycle: {
      supported: false,
      onSuspend: () => () => {},
      onContinue: () => () => {},
      suspendSelf: () => {},
    },
  }).catch((cause: unknown) => {
    escaped = cause;
  });
  try {
    await vi.waitFor(() => expect(props).toBeDefined(), { timeout: 5000 });
    if (!mounted || !props) throw new Error('Home did not mount');
    expect(props.alternateScreen).toBe(variant.renderer === 'alt');
    await mounted.settle();
    await use(props, mounted);
  } finally {
    mounted?.unmount();
    finishRender();
    if (f.registry.activeOwners > 0) f.invocation.finiteExit.signal(15);
    await running;
    if (client.sqlite.open) client.sqlite.close();
  }
  expect(escaped).toBeUndefined();
}

async function check(m: InkMount, landmark: string) {
  await vi.waitFor(
    async () => {
      await m.settle();
      expect(m.frame().join('\n')).toContain(landmark);
    },
    { timeout: 5000, interval: 25 },
  );
  const lines = m.frame();
  expect(
    checkProperties(
      { variant: m.variant, lines, raw: m.raw(), staticRows: m.staticRows() },
      { exitKey: 'Esc' },
    ),
  ).toEqual([]);
  if (m.variant.renderer === 'alt' && !m.variant.color && m.variant.size.cols === 80) {
    const { cols, rows } = BELOW_FLOOR_VARIANT.size;
    m.resize(cols, rows);
    await m.settle();
    expect(m.frame().join('\n')).toMatch(DEFAULT_BELOW_FLOOR);
    expect(
      checkProperties(
        {
          variant: BELOW_FLOOR_VARIANT,
          lines: m.frame(),
          raw: m.raw(),
          staticRows: m.staticRows(),
        },
        {},
      ),
    ).toEqual([]);
  }
}

it.each(
  DRIVER_ENTRIES.flatMap((entry) =>
    FLOOR_VARIANTS.map((variant) => ({ ...entry, variant, name: variantName(variant) })),
  ),
)(
  '$id · $name',
  async ({ id, landmark, variant }) => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-matrix-entry-')));
    const cwd = join(root, 'workspace');
    const home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(join(home, '.relavium'), { recursive: true });
    try {
      const command = '/' + id.slice(id.indexOf('.') + 1);
      if (id.startsWith('standalone-chat.')) {
        const m = mountStandaloneChat(variant, {
          settings: {
            ...settingsPortFor('standalone-chat'),
            operator: {
              ...operatorSettingsPortFor(),
              cwd,
              home,
              mcp: (_signal, page) => readMcpManagementView({ cwd, home }, page),
            },
          },
          reports: {
            surface: 'standalone-chat',
            notes: {
              notes: new ChatNotes(home, cwd, NOTE_DEFAULTS, true, false),
              cwd,
              home,
              extraInstructions: () => [],
            },
          },
        });
        try {
          await m.settle();
          await m.typeLine(command);
          await check(m, landmark);
          expect(m.popupFrame()).toBeDefined();
        } finally {
          m.unmount();
        }
        return;
      }
      const keyless = id === 'home.first-run-setup';
      await withHome(
        cwd,
        home,
        variant,
        keyless,
        async ({ controller, popups, nativePrompt }, m) => {
          const submit = (text: string) => {
            controller.handlePaste(text);
            controller.handleKey('', { return: true });
          };
          if (id.startsWith('chat.')) {
            submit('hello');
            await vi.waitFor(
              () => {
                expect(controller.getSnapshot().submitBusy).toBe(false);
                expect(controller.getSnapshot().session?.store.getSnapshot().state.status).toBe(
                  'idle',
                );
              },
              { timeout: 10000, interval: 25 },
            );
            await m.settle();
          }
          if (!keyless) submit(command);
          await check(m, landmark);
          expect(Boolean(popups?.getSnapshot().open || nativePrompt?.getSnapshot().popup)).toBe(
            true,
          );
          expect(controller.getSnapshot().mode).toBe(
            id.startsWith('chat.') || id === 'home.author' ? 'chat' : 'home',
          );
        },
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  20000,
);
