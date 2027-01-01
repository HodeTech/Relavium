import { withRecordingCheck } from '../diagnostics/recording.test-support.js';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createHistoryArchiveStore,
  createSessionStore,
  runMigrations,
} from '@relavium/db';
import { AUTO_RISKS_VERSION, GlobalConfigSchema } from '@relavium/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { driverSources } from '../delegation/driver-limits.js';
import { createSurfaceDisplay } from '../render/surface-display.js';
import { captureIo } from '../test-support.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { commandsOf } from '../commands/repl-commands.js';
import { ConfigError } from '../config/errors.js';
import { loadConfigFile, loadResolvedConfig } from '../config/load.js';
import {
  OPERATOR_SETTINGS,
  OTHER_OPERATOR_SETTINGS,
  settingId,
} from '../config/operator-settings.js';
import { ConfigSymlinkError, ConfigWriteRefusedError, globalConfigPath } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import type { CurrentProjectConfinementStatus } from '../engine/tool-host/confinement/macos-current-project.js';
import { withGlyphForm } from '../render/tui/glyphs.js';
import { fittedLegendItems, popupBody } from './frame-model.js';
import { popupGeometry, popupInnerWidth } from './geometry.js';
import {
  createOperatorSettingsPort,
  type HistoryMaintenancePort,
  type OperatorSettingsPort,
  type SettingsSection,
} from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { routePopupLine } from './popup-route.js';
import { currentStep, popupLegend, visibleRows } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';
import type { SettingsPort } from './settings-port.js';

vi.mock('../updates/service.js', async (original) => ({
  ...(await original<typeof import('../updates/service.js')>()),
  subscribeBackgroundUpdates: vi.fn(),
  readUpdateStatus: () => ({ current: '0.2.0', mode: 'manual', managed: true }),
}));

describe('operator Settings', () => {
  let home: string;
  let cwd: string;
  beforeAll(preparePermissionState);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-operator-settings-'));
    cwd = join(home, 'project');
    mkdirSync(cwd);
  });
  afterEach(() => rmSync(home, { force: true, recursive: true }));

  const rig = (
    section?: SettingsSection,
    options: {
      configPath?: string;
      beforeOpen?: () => void;
      display?: OperatorSettingsPort['display'];
      surface?: SettingsPort['surface'];
      openDoctor?: () => Promise<void>;
      history?: HistoryMaintenancePort;
      titles?: OperatorSettingsPort['titles'];
      activeLimits?: OperatorSettingsPort['activeLimits'];
      activeSources?: OperatorSettingsPort['activeSources'];
      activeMaxWorkers?: number;
      workerAvailable?: boolean;
      catalog?: NonNullable<OperatorSettingsPort['catalog']>;
      permissions?: SettingsPort['permissions'];
    } = {},
  ) => {
    const state = settingsRig();
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd, home, configPath: options.configPath }),
      true,
    );
    const port = {
      ...createOperatorSettingsPort(runtime, cwd, { configPath: options.configPath }, () => {}),
      titles: options.titles,
      onChatTokenCap: vi.fn(),
      ...(options.display ? { display: options.display } : {}),
      ...(options.history === undefined ? {} : { history: options.history }),
      activeMaxWorkers: options.activeMaxWorkers,
      ...(options.workerAvailable === undefined
        ? {}
        : { workerAvailable: options.workerAvailable }),
      ...(options.activeSources ? { activeSources: options.activeSources } : {}),
      ...(options.activeLimits ? { activeLimits: options.activeLimits } : {}),
      ...(options.catalog === undefined ? {} : { catalog: options.catalog }),
    };
    options.beforeOpen?.();
    const opened = openOperatorSettings(
      {
        host: state.host,
        port: {
          surface: options.surface ?? 'home',
          operator: port,
          announce: () => {},
          ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
        },
        command: 'operator',
        section,
        origin: options.surface === undefined ? 'home' : 'chat',
        openDoctor: options.openDoctor,
      },
      port,
    );
    expect(opened.opened).toBe(true);
    const step = () => {
      const frame = state.host.getSnapshot().frame;
      if (frame === undefined) throw new Error('No Settings frame.');
      return currentStep(frame);
    };
    const lines = (): readonly string[] => {
      const { content } = step().state;
      return content.kind === 'report' ? content.lines : [];
    };
    const key = (input: string, event: Parameters<typeof state.press>[1] = {}) => {
      state.settle();
      state.press(input, event);
    };
    return {
      ...state,
      key,
      step,
      lines,
      port,
      answer: () => key('y', { ctrl: true }),
      stored: () => loadConfigFile(port.target, GlobalConfigSchema),
      bytes: () => readFileSync(port.target, 'utf8'),
    };
  };

  it('explains an unsupported host without asking to retry or change permission', () => {
    const read = vi.fn(() => {
      throw new Error('No title host');
    });
    const test = rig('requests', {
      titles: {
        unsupported: 'Model titles unavailable on this host. Use /rename locally.',
        read,
        change: () => {
          throw new Error('Cannot change');
        },
        matches: () => false,
      },
    });
    const row = test.rows().all.find((line) => line.includes('Automatic chat titles'));
    expect(row).toContain('Unavailable');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('Model titles unavailable on this host.');
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps a failed Stop unconfirmed until a new read succeeds and allows a deliberate retry', async () => {
    await withRecordingCheck(['persistence_failed'], () => {
      let readable = true;
      let enabled = true;
      const change = vi.fn(() => {
        if (change.mock.calls.length === 1) {
          readable = false;
          throw new Error('Operator store unavailable');
        }
        enabled = false;
        return { version: 1 as const, operator: 'a'.repeat(64), generation: 'next', grant: null };
      });
      const test = rig('requests', {
        titles: {
          read: () => {
            if (!readable) throw new Error('Permission status unavailable');
            return {
              operator: 'a'.repeat(64),
              process: '00000000-0000-4000-8000-000000000000',
              generation: 'current',
              active: enabled,
              enabled,
              target: {
                address: 'http://127.0.0.1:11434/v1',
                connection: 'b'.repeat(64),
                connectionId: 'test',
                deployment: {
                  provider: 'local-chat',
                  route: 'default',
                  model: 'devstral:24b',
                  routeKey: 'c'.repeat(64),
                },
              },
            };
          },
          change,
          matches: () => true,
        },
      });
      const row = () => test.rows().all.find((line) => line.includes('Automatic chat titles'));
      expect(row()).toContain('On');
      test.key('', ENTER);
      expect(row()).toContain('Unconfirmed');
      expect(row()).not.toContain('Off');
      test.key('', ENTER);
      expect(row()).toContain('Unconfirmed');
      readable = true;
      test.key('', ENTER);
      expect(change).toHaveBeenCalledTimes(1);
      expect(row()).toContain('On');
      test.key('', ENTER);
      expect(change).toHaveBeenCalledTimes(2);
      expect(row()).toContain('Off');
    });
  });

  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'requires a fully displayed title grant and fresh chord on %s',
    (surface) => {
      const grant = {
        operator: 'a'.repeat(64),
        generation: null,
        enabled: false,
        active: false,
        process: '00000000-0000-4000-8000-000000000000' as const,
        target: {
          address: 'http://127.0.0.1:11434/v1',
          connection: 'b'.repeat(64),
          connectionId: 'test',
          deployment: {
            provider: 'local-chat',
            route: 'default',
            model: 'devstral:24b',
            routeKey: 'c'.repeat(64),
          },
        },
      };
      const change = vi.fn(() => ({
        version: 1 as const,
        operator: grant.operator,
        generation: 'active',
        grant: null,
      }));
      const test = rig('requests', {
        surface,
        configPath: join(home, 'Operator  file.toml'),
        titles: {
          read: () => ({ ...grant, enabled: change.mock.calls.length > 0 }),
          change,
          matches: () => true,
        },
      });
      test.host.bindPageRows(() => 4);
      test.key('', ENTER);
      expect(test.lines().join(' ')).toContain('devstral:24b');
      expect(test.lines().join('')).toContain(grant.target.address);
      expect(test.lines().join('')).toContain('Operator<U+0020><U+0020>file.toml');
      test.answer();
      test.key('', ENTER);
      expect(change).not.toHaveBeenCalled();
      expect(test.step().state.chordArmed).not.toBe(true);
      const n = test.lines().length;
      for (let i = 0; i < n; i++) test.key('', { pageDown: true });
      test.key('', ENTER);
      expect(test.step().state.chordArmed).toBe(true);
      expect(change).not.toHaveBeenCalled();
      test.answer();
      expect(change).toHaveBeenCalledExactlyOnceWith(grant, true);
      test.key('/');
      expect(test.rows().all.find((row) => row.includes('Automatic chat titles'))).toContain('On');
      expect(existsSync(test.port.target)).toBe(false);
    },
  );

  it.each(['pastel-dark', 'terminal', 'off'] as const)(
    'previews only the sample and explicitly saves (%s)',
    (profile) => {
      const display = createSurfaceDisplay(
        captureIo({ TERM: 'xterm-256color', COLORTERM: profile === 'terminal' ? '' : 'truecolor' })
          .io,
        { color: profile !== 'off' },
      );
      const before = display.start({ altScreen: true, mouse: true, copyOnSelect: false });
      const settings = rig('terminal', { display });
      expect(settings.rows().highlighted).toBe('preferences.terminal_palette_v1');
      settings.key('', ENTER);
      settings.key('', DOWN);
      const state = settings.step().state;
      expect(state.content.kind).toBe('form');
      for (const placement of ['overlay', 'replace'] as const) {
        const geometry = popupGeometry({
          columns: 80,
          rows: 24,
          kind: 'standard',
          placement,
          rail: true,
          otherRows: 8,
        });
        if (!geometry.fits) throw new Error('Expected room for the preview');
        const { lines } = popupBody(state.content, state, geometry);
        const sample = lines.filter((line) => line.preview !== undefined);
        expect(sample.map((line) => line.preview)).toEqual([profile, profile]);
        expect(sample.map((line) => line.text).join(' ')).toContain(
          'Running   Waiting   Completed   Failed',
        );
        expect(
          lines.some((line) => !line.preview && line.text.includes('Use Terminal colours')),
        ).toBe(true);
      }
      expect(display.snapshot()).toBe(before);
      settings.key('', ESC);
      expect(existsSync(settings.port.target)).toBe(false);
      expect(display.snapshot()).toBe(before);
      settings.key('', ENTER);
      settings.key('', DOWN);
      settings.key('', ENTER);
      expect(settings.lines().join(' ')).toContain('dark background');
      expect(display.snapshot()).toBe(before);
      settings.answer();
      expect(settings.stored()?.preferences?.terminal_palette_v1).toBe('pastel-dark');
      expect(display.snapshot().palette).toBe(profile);
      const saved = settings.step().state;
      const choice = visibleRows(saved)[saved.selected];
      expect(choice?.detail).toContain('Pastel dark · saved');
      expect(choice?.effectDetails?.join(' ')).toContain(
        profile === 'off'
          ? 'Colour is off here.'
          : profile === 'terminal'
            ? 'Used now: Terminal. Pastels need truecolour.'
            : 'Used now: Pastel dark',
      );
      settings.key('', DOWN);
      expect(settings.rows().highlighted).toBe('preferences.reduce_motion');
      settings.key('', ENTER);
      settings.key('', DOWN);
      expect(display.snapshot().reduceMotion).toBe(false);
      settings.key('', ENTER);
      expect(settings.lines().join(' ')).toContain('progress markers stay still');
      expect(display.snapshot().reduceMotion).toBe(false);
      settings.answer();
      expect(settings.stored()?.preferences?.reduce_motion).toBe(true);
      expect(display.snapshot()).toMatchObject({ palette: profile, reduceMotion: true });
    },
  );
  it('covers every supported operator config field with an editor or an explicit disposition', () => {
    const { shape } = GlobalConfigSchema;
    const tables = [
      'chat_http',
      'preferences',
      'instructions',
      'notes',
      'skills',
      'undo',
      'catalog',
      'reviewer',
    ] as const;
    const tableNames: ReadonlySet<string> = new Set(tables);
    const paths = [
      ...Object.keys(shape).filter((key) => !tableNames.has(key)),
      ...tables.flatMap((table) => {
        const schema = shape[table].unwrap();
        const object = schema instanceof z.ZodEffects ? schema.innerType() : schema;
        return Object.keys(object.shape).map((key) => `${table}.${key}`);
      }),
    ];
    expect(
      [...OPERATOR_SETTINGS.map(settingId), ...Object.keys(OTHER_OPERATOR_SETTINGS)].sort(),
    ).toEqual(paths.sort());
  });

  it.each(['home', 'standalone-chat', 'home-chat'] as const)(
    '%s opens /mcp on local records without testing a connection',
    async (surface) => {
      const target = globalConfigPath(home);
      mkdirSync(join(home, '.relavium'), { mode: 0o700 });
      writeFileSync(
        target,
        '[[mcp_servers]]\nname = "registered-tool"\ntransport = "stdio"\ncommand = "fixture"\n',
        { mode: 0o600 },
      );
      const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
      const mcpTest = vi.fn();
      const operator = {
        ...createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => {}),
        mcpTest,
      };
      const settings = { surface, operator, announce: () => {} };
      expect(routePopupLine('/mcp', { doctor: false, settings })).toEqual({
        kind: 'settings',
        command: 'mcp',
      });

      const linked = rig(undefined, { surface });
      expect(linked.rows().all).toContain('MCP servers Open /mcp');
      linked.key('/');
      linked.settle();
      linked.host.paste('MCP servers');
      linked.key('', ENTER);
      await vi.waitFor(() =>
        expect(linked.host.getSnapshot().frame?.spec.id).toBe('mcp-management'),
      );

      const popup = settingsRig();
      expect(popup.open({ operator }, 'mcp', surface).opened).toBe(true);
      await vi.waitFor(() => {
        expect(popup.rows().all).toContain('registered-tool operator · stdio');
      });
      expect(popup.host.getSnapshot().frame?.spec.id).toBe('mcp-management');
      expect(mcpTest).not.toHaveBeenCalled();
      expect(readdirSync(join(home, '.relavium'))).toEqual(['config.toml']);
    },
  );

  it('shows the shipped catalog in Settings without opening storage or a network connection', async () => {
    const settings = rig('catalog');
    expect(settings.step().state.content.kind).toBe('list');
    settings.key('', ENTER);
    await vi.waitFor(() => {
      const content = settings.step().state.content;
      expect(content.kind === 'list' ? content.lead : undefined).toContain(
        'Bundled models · manual signed updates',
      );
    });
    const content = settings.step().state.content;
    if (content.kind !== 'list') throw new Error('Expected catalog actions.');
    expect(content.rows.map(({ id }) => id)).toEqual(['status', 'update', 'import']);
    settings.key('', ENTER);
    await vi.waitFor(() => expect(settings.lines().join(' ')).toContain('Updates are manual'));
    expect(existsSync(join(home, '.relavium', 'history.db'))).toBe(false);
    settings.key('', ESC);
    settings.key('', ESC);
    expect(settings.step().spec.name).toBe('Model catalog · catalog');
  });

  it('runs a signed update only after the review and confirmation, then rereads current status', async () => {
    let generation = 4;
    const operations: string[] = [];
    const settings = rig('catalog', {
      catalog: (action) => {
        operations.push(action);
        if (action === 'update') generation += 1;
        return Promise.resolve({
          record: {},
          message: `Generation ${String(generation)}`,
          exit: 0,
        });
      },
    });
    settings.key('', ENTER);
    await vi.waitFor(() => expect(settings.rows().all).toContain('Check for updates'));
    expect(operations).toEqual(['status']);
    for (let index = 0; index < 3; index += 1) settings.key('', DOWN);
    settings.key('', ENTER);
    const disclosure = settings.lines().join(' ');
    expect(disclosure).toContain('configured public publisher');
    expect(disclosure).toContain('https://catalog.relavium.ai');
    expect(disclosure).toContain('IP address');
    expect(disclosure).toContain('relavium-catalog/1');
    expect(disclosure).toContain('Automatic updates are off');
    expect(operations).toEqual(['status']);
    settings.key('', ENTER);
    expect(operations).toEqual(['status']);
    settings.answer();
    await vi.waitFor(() => expect(settings.lines().join(' ')).toBe('Generation 5'));
    expect(operations).toEqual(['status', 'update', 'status']);
  });

  it('refuses an update if the destination differs from the reviewed base', async () => {
    const { port } = rig('catalog');
    expect(port.catalogBase?.()).toBe('https://catalog.relavium.ai');
    const result = await port.catalog?.(
      'update',
      undefined,
      new AbortController().signal,
      'https://reviewed.example.test',
    );
    expect(result?.record).toMatchObject({ status: 'refused', reason: 'origin_changed' });
    expect(existsSync(join(home, '.relavium', 'history.db'))).toBe(false);
  });

  it('checks a command under the saved isolation preference without a write or a launch', () => {
    const test = rig('safeguards');
    for (let index = 0; index < 10 && test.rows().highlighted !== 'check-command'; index += 1)
      test.key('', DOWN);
    test.key('', ENTER);
    test.settle();
    test.host.paste('pnpm test');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('normal command permissions');
    expect(test.lines().join(' ')).toContain('Nothing ran');
    test.key('', ESC);
    test.key('', ESC);
    expect(test.rows().highlighted).toBe('check-command');
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });
  it('switches safeguard tabs and restores their selected setting', () => {
    const settings = rig('safeguards');
    const content = () => {
      const { content: value } = settings.step().state;
      if (value.kind !== 'list') throw new Error('Expected safeguards list.');
      return value;
    };
    expect(content().tabs).toMatchObject({
      labels: ['All', 'Auto', 'Confinement', 'Reviewer'],
      selected: 0,
    });
    for (let index = 0; index < 3; index += 1) settings.key('', { rightArrow: true });
    expect(content().tabs?.selected).toBe(3);
    expect(content().rows.map(({ id }) => id)).toEqual([
      'reviewer.mode',
      'reviewer.model',
      'reviewer.timeout_ms',
      'reviewer.max_calls_per_session',
    ]);
    settings.key('', DOWN);
    const focused = visibleRows(settings.step().state)[settings.step().state.selected]?.id;
    settings.key('', { leftArrow: true });
    expect(content().tabs?.selected).toBe(2);
    expect(content().rows.some(({ id }) => id.includes('node_test_confinement'))).toBe(true);
    settings.key('', { rightArrow: true });
    expect(visibleRows(settings.step().state)[settings.step().state.selected]?.id).toBe(focused);
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('offers the Node confinement opt-in after the managed profile check settles', async () => {
    const unavailable = rig('safeguards');
    const content = unavailable.step().state.content;
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') throw new Error('Expected settings rows.');
    expect(content.rows.find(({ label }) => label === 'Confinement for Node tests')).toMatchObject({
      detail: 'Unavailable',
      enterVerb: 'view reason',
    });
    expect(existsSync(globalConfigPath(home))).toBe(false);

    const ready = { kind: 'unavailable', reason: 'node-test-opt-in', nodeTestMajor: '22' } as const;
    let live: typeof ready | undefined;
    const available = rig('safeguards', {
      surface: 'standalone-chat',
      permissions: {
        port: {
          surface: 'chat',
          load: () => ({ session: [] }),
          withdraw: () => ({ tone: 'note', text: 'No approval.' }),
        },
        confinement: {
          peek: () => live,
          async detect() {
            await Promise.resolve();
            live = ready;
            return ready;
          },
        },
      },
    });
    expect(available.rows().all.join(' ')).toContain('Confinement for Node tests');
    await vi.waitFor(() => {
      const content = available.step().state.content;
      if (content.kind !== 'list') throw new Error('Expected settings rows.');
      const row = content.rows.find(({ label }) => label === 'Confinement for Node tests');
      expect(row).toMatchObject({ id: 'preferences.node_test_confinement', enterVerb: 'toggle' });
      expect(row?.effectDetails).toContain(
        'In Auto use node --test --experimental-test-isolation=none.',
      );
      expect(content.rows.some(({ id }) => id === 'confinement')).toBe(false);
      expect(content.rows.some(({ id }) => id === 'link:permissions')).toBe(false);
    });
    for (let index = 0; index < 20; index += 1) {
      const selected = available.step().state;
      if (visibleRows(selected)[selected.selected]?.label === 'Confinement for Node tests') break;
      available.key('', DOWN);
    }
    available.key('', ENTER);
    expect(available.lines().join(' ')).toContain('Supported test files share one Node process.');
    expect(available.lines().join(' ')).toContain('node --test --experimental-test-isolation=none');
    expect(existsSync(globalConfigPath(home))).toBe(false);
    available.answer();
    expect(available.stored()?.preferences?.node_test_confinement).toBe(true);
    available.key('', ESC);
    available.key('', ENTER);
    const models = available.step().state.content;
    if (models.kind !== 'list') throw new Error('Expected model and permission links.');
    const permissions = models.rows.find(({ id }) => id === 'link:permissions');
    expect(permissions?.enabled).not.toBe(false);
    expect(permissions?.detail).toBe('Open /permissions');
    expect(permissions?.effectDetails?.[0]).toContain('Confinement is unavailable');
  });

  it('shows the project grant scope and requires a separate confirmation', async () => {
    const state = {
      kind: 'unavailable',
      reason: 'current-project-grant-required',
      nodeTestMajor: '22',
    } as const;
    const save = vi.fn(() => Promise.resolve());
    const available = rig('safeguards', {
      surface: 'standalone-chat',
      permissions: {
        port: {
          surface: 'chat',
          load: () => ({ session: [] }),
          withdraw: () => ({ tone: 'note', text: 'No approval.' }),
        },
        confinement: {
          peek: () => state,
          detect: () => Promise.resolve(state),
          currentProject: {
            root: cwd,
            status: () => ({ kind: 'off', identity: 'fixture' }),
            requiresConfinement: () => false,
            enterUnconfined: (run) => run(),
            resolveRuntime: (path) => path,
            save,
          },
        },
      },
    });
    const content = available.step().state.content;
    if (content.kind !== 'list') throw new Error('Expected safeguard rows.');
    expect(
      content.rows.filter(({ section }) => section === true).map(({ label }) => label),
    ).toEqual(['Confinement', 'Reviewer']);
    const wide = popupBody(content, available.step().state, {
      bodyRows: 18,
      listRows: 16,
      innerWidth: 74,
    }).lines;
    for (const label of ['Confinement', 'Reviewer']) {
      const divider = wide.find(({ text }) => text.trimStart().startsWith(`─ ${label} ─`));
      expect(divider?.kind).toBe('rule');
      expect(divider?.spans?.find(({ role }) => role === 'strong')).toMatchObject({
        from: 2,
        to: 2 + label.length,
      });
    }
    const plain = withGlyphForm(true, () =>
      popupBody(content, available.step().state, { bodyRows: 18, listRows: 16, innerWidth: 66 }),
    ).lines;
    for (const label of ['Confinement', 'Reviewer']) {
      const divider = plain.find(({ text }) => text.startsWith(`- ${label} -`));
      expect(divider?.text).toHaveLength(66);
    }
    expect(content.rows.find(({ id }) => id === 'project-confinement-grant')?.effect).toContain(
      'this project across chats',
    );
    const unavailable = content.rows.find(
      ({ id }) => id === 'unavailable:project-confinement-node',
    );
    expect(unavailable?.effectDetails).toContain(
      'Relavium’s Node is the executable that started this Relavium process.',
    );
    expect(unavailable?.enterVerb).toBe('view reason');
    for (let index = 0; index < 20; index += 1) {
      const selected = available.step().state;
      if (visibleRows(selected)[selected.selected]?.label === 'Current project confinement') break;
      available.key('', DOWN);
      const next = available.step().state;
      expect(visibleRows(next)[next.selected]?.section).not.toBe(true);
    }
    const selected = available.step().state;
    for (const placement of ['overlay', 'replace'] as const) {
      const geometry = popupGeometry({
        columns: 80,
        rows: 24,
        kind: 'standard',
        placement,
        rail: true,
        otherRows: 8,
      });
      if (!geometry.fits) throw new Error('Expected the settings popup to fit.');
      const drawn = popupBody(selected.content, selected, geometry)
        .lines.map(({ text }) => text)
        .join(' ');
      expect(drawn).toContain('Current project confinement');
      expect(drawn.replace(/\s+/gu, ' ')).toContain(
        'The grant applies to this project across chats.',
      );
    }
    available.key('', ENTER);
    expect(available.lines().join(' ')).toContain(
      'Captured test output can reach the model provider',
    );
    expect(available.lines().join(' ')).toContain(
      'Eligible commands stop if confinement cannot start.',
    );
    available.answer();
    expect(save).not.toHaveBeenCalled();
    available.key('', ENTER);
    available.answer();
    await vi.waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        { kind: 'off', identity: 'fixture' },
        true,
        undefined,
        expect.any(Function),
      ),
    );
    await vi.waitFor(() =>
      expect(available.step().spec.name).toBe('Auto & safeguards · safeguards'),
    );
    for (let index = 0; index < 20; index += 1) {
      const selected = available.step().state;
      if (visibleRows(selected)[selected.selected]?.label === 'Node for confined tests') break;
      available.key('', DOWN);
    }
    available.key('', ENTER);
    expect(available.step().spec.name).toBe('Why unavailable');
    expect(available.lines().join(' ')).toContain('Node setup is unavailable');
    available.key('', ESC);
    expect(available.rows().highlighted).toBe('unavailable:project-confinement-node');
  });

  function projectSettings(
    status: CurrentProjectConfinementStatus,
    eligible: boolean,
    projectRoot = cwd,
    offline?: import('../engine/tool-host/confinement/offline-profile.js').OfflineProfile,
  ) {
    const state = { kind: 'unavailable', reason: 'current-project-runtime-required' } as const;
    const save = vi.fn(() => Promise.resolve());
    const check = vi.fn(() => Promise.resolve({ kind: 'unknown' } as const));
    const refresh = vi.fn(() => Promise.resolve(state));
    const test = rig('safeguards', {
      surface: 'standalone-chat',
      permissions: {
        port: {
          surface: 'chat',
          load: () => ({ session: [] }),
          withdraw: () => ({ tone: 'note', text: 'No approval.' }),
        },
        confinement: {
          peek: () => state,
          detect: () => Promise.resolve(state),
          refresh,
          ...(offline ? { offline } : {}),
          nodeSetup: {
            profile: () => (eligible ? { home, versions: ['22.23.1'] } : undefined),
            check,
          },
          currentProject: {
            root: projectRoot,
            status: () => status,
            requiresConfinement: () => false,
            enterUnconfined: (run) => run(),
            resolveRuntime: () => {
              throw new Error('File missing');
            },
            save,
          },
        },
      },
    });
    const select = (id: string) => {
      test.key('', { home: true });
      for (let count = 0; count < 20 && test.rows().highlighted !== id; count++) test.key('', DOWN);
      expect(test.rows().highlighted).toBe(id);
      test.key('', ENTER);
    };
    return { ...test, save, check, refresh, select };
  }

  it('reviews offline enrollment without sending files or accepting a stale chord', async () => {
    const confirm = vi.fn(() => Promise.resolve('Access saved.'));
    const review = vi.fn(() =>
      Promise.resolve({
        lines: ['Allow offline tools?', 'Linux image and project files'],
        confirm,
      }),
    );
    const service: import('../engine/tool-host/confinement/offline-profile.js').OfflineProfile = {
      state: () => 'off',
      review,
      binding: () => '',
      pending: () => [],
      activity: () => [],
      packages: undefined,
      prepared: () => undefined,
      dropPackages: () => undefined,
      discard: () => {
        throw new Error('unknown');
      },
      close: () => undefined,
      change: () => {
        throw new Error('unexpected change');
      },
      run: () => Promise.reject(new Error('unexpected launch')),
    };
    const test = projectSettings({ kind: 'off', identity: 'fixture' }, false, cwd, service);
    const delayed = projectSettings({ kind: 'off', identity: 'fixture' }, false, cwd, {
      ...service,
      review: (_withdraw, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              reject(new Error('Cancelled'));
            },
            { once: true },
          );
        }),
    });
    delayed.select('offline-setup');
    expect(delayed.step().state.content.kind).toBe('loading');
    delayed.key('', ESC);
    expect(delayed.step().state.content.kind).toBe('list');
    test.select('offline-setup');
    await vi.waitFor(() => expect(test.step().state.content.kind).toBe('report'));
    test.settle();
    test.answer();
    expect(confirm).not.toHaveBeenCalled();
    test.key('', ESC);
    test.select('offline-setup');
    await vi.waitFor(() => expect(test.step().state.content.kind).toBe('report'));
    test.settle();
    test.key('', ENTER);
    expect(test.step().state.chordArmed).toBe(true);
    test.answer();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(JSON.stringify(test.step().state.content)).toContain('Access saved.');
    const transfer = vi.fn(() => Promise.resolve('Packages ready.'));
    const packages = vi.fn((command: string) =>
      Promise.resolve({
        transfer: true as const,
        lines: ['Review for ' + command + '?'],
        confirm: transfer,
      }),
    );
    const setup = projectSettings({ kind: 'off', identity: 'fixture' }, false, cwd, {
      ...service,
      state: () => 'selected',
      packages,
    });
    setup.select('offline-packages');
    for (const char of 'pnpm test') setup.key(char);
    setup.key('', ENTER);
    await vi.waitFor(() => expect(packages).toHaveBeenCalledOnce());
    expect(packages.mock.calls[0]?.[0]).toEqual('pnpm test');
    expect(transfer).not.toHaveBeenCalled();
    setup.settle();
    setup.key('', ENTER);
    expect(setup.step().state.chordArmed).toBe(true);
    setup.answer();
    await vi.waitFor(() => expect(transfer).toHaveBeenCalledOnce());
    expect(JSON.stringify(setup.step().state.content)).toContain('Packages ready.');
    const dropPackages = vi.fn();
    const discard = projectSettings({ kind: 'off', identity: 'fixture' }, false, cwd, {
      ...service,
      state: () => 'selected',
      packages,
      prepared: () => 'pnpm test',
      dropPackages,
    });
    discard.key('/');
    discard.settle();
    discard.host.paste('Discard prepared packages');
    expect(discard.rows().highlighted).toBe('offline-forget');
    discard.key('', ENTER);
    expect(dropPackages).not.toHaveBeenCalled();
    expect(discard.rows().highlighted).toBe('offline-forget');
    discard.key('', ENTER);
    expect(dropPackages).toHaveBeenCalledOnce();
  });

  it('keeps setup reachable without access and restores the same tab and row on cancellation', async () => {
    const test = projectSettings({ kind: 'off', identity: 'fixture' }, true);
    test.key('', { rightArrow: true });
    test.key('', { rightArrow: true });
    test.select('project-confinement-node');
    expect(test.host.getSnapshot().depth).toBe(2);
    expect(test.step().state.content).toMatchObject({ kind: 'loading', what: 'Checking this Mac' });
    test.key('', ESC);
    expect(test.host.getSnapshot().depth).toBe(1);
    await vi.waitFor(() => expect(test.refresh).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(test.step().state.content).toMatchObject({ tabs: { selected: 2 } });
    expect(test.rows().highlighted).toBe('project-confinement-node');
    expect(test.check).not.toHaveBeenCalled();
    expect(test.save).not.toHaveBeenCalled();
  });

  it('keeps independent reset and withdrawal available when Node is missing', async () => {
    const seen = { kind: 'granted', identity: 'fixture', runtime: '/missing/node' } as const;
    const test = projectSettings(seen, false);
    test.select('project-confinement-grant');
    expect(test.lines().join(' ')).toContain('may run commands without isolation');
    test.key('', ENTER);
    expect(test.step().state.chordArmed).toBe(true);
    test.key('', ESC);
    expect(test.lines().join(' ')).toContain('A new chat without a grant');
    test.key('', ESC);
    test.select('project-confinement-node-default');
    expect(test.lines().join(' ')).toContain('open and future chats');
    expect(test.save).not.toHaveBeenCalled();
    test.key('', ENTER);
    test.answer();
    await vi.waitFor(() => expect(test.refresh).toHaveBeenCalledOnce());
    expect(test.save).toHaveBeenCalledExactlyOnceWith(seen, true, undefined, expect.any(Function));
    expect(test.check).not.toHaveBeenCalled();
  });

  it('offers fresh project access first for a replaced checkout with an unsuitable default', () => {
    const test = projectSettings({ kind: 'off', identity: 'new', replaced: true }, false);
    test.select('project-confinement-grant');
    expect(test.lines().join(' ')).toContain('Neither previous access nor the previous Node');
    expect(test.lines().join(' ')).toContain('until you finish Node for confined tests');
    expect(test.save).not.toHaveBeenCalled();
    expect(test.check).not.toHaveBeenCalled();
  });

  it('cannot grant access if the exact project identity cannot be displayed', () => {
    const masked = projectSettings(
      { kind: 'off', identity: 'new', replaced: true },
      false,
      cwd + '/sk-' + 'a'.repeat(62),
    );
    masked.select('project-confinement-grant');
    expect(masked.rows().highlighted).toBe('project-confinement-grant');
    masked.answer();
    expect(masked.save).not.toHaveBeenCalled();
  });

  it('rechecks a repaired Home preference without needing a native project grant', async () => {
    const configPath = join(home, 'operator.toml');
    writeFileSync(configPath, '[preferences]\ncommand_isolation = "standard"\n');
    const failed = { kind: 'unavailable', reason: 'current-project-unverified' } as const;
    const recovered = { kind: 'off', commandIsolation: 'isolated' } as const;
    let current: typeof failed | typeof recovered = failed;
    const refresh = vi.fn(() => {
      current = recovered;
      return Promise.resolve(recovered);
    });
    const test = rig('safeguards', {
      configPath,
      permissions: {
        port: {
          surface: 'project',
          load: () => ({ session: [] }),
          withdraw: () => ({ tone: 'note', text: 'No approval.' }),
        },
        confinement: { peek: () => current, detect: () => Promise.resolve(current), refresh },
      },
    });
    const select = (id: string) => {
      test.key('', { home: true });
      for (let i = 0; i < 12 && test.rows().highlighted !== id; i++) test.key('', DOWN);
      expect(test.rows().highlighted).toBe(id);
      test.key('', ENTER);
    };
    writeFileSync(configPath, '[preferences]\ncommand_isolation = "isolated"\n');
    select('project-confinement-retry');
    await vi.waitFor(() =>
      expect(test.rows().all.join(' ')).toContain('Command isolation Isolated'),
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(test.rows().all.join(' ')).not.toContain('Check project access again');
    select('check-command');
    test.settle();
    test.host.paste('pnpm test');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('cannot start');
    expect(test.lines().join(' ')).not.toContain('Local access');
  });

  it.skipIf(process.platform === 'win32')(
    'refreshes Home after restoring an isolation preference',
    async () => {
      const configPath = join(home, 'operator.toml');
      writeFileSync(configPath, '[preferences]\ncommand_isolation = "isolated"\n');
      const isolated = { kind: 'off', commandIsolation: 'isolated' } as const;
      const refresh = vi.fn(() =>
        Promise.resolve({ kind: 'off', commandIsolation: 'standard' } as const),
      );
      const test = rig('maintenance', {
        configPath,
        permissions: {
          port: {
            surface: 'project',
            load: () => ({ session: [] }),
            withdraw: () => ({ tone: 'note', text: 'No approval.' }),
          },
          confinement: { peek: () => isolated, detect: () => Promise.resolve(isolated), refresh },
        },
      });
      test.host.bindPageRows(() => 5);
      test.key('', ENTER);
      const pages = test.lines().length;
      for (let i = 0; i < pages; i++) test.key('', { pageDown: true });
      test.key('', ENTER);
      test.answer();
      expect(test.stored()?.preferences?.command_isolation).toBeUndefined();
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      expect(test.lines()).toContain('Restored 1 editable preference.');
    },
  );

  it('only retries the local check for unreadable project settings', () => {
    const test = projectSettings({ kind: 'unavailable' }, false);
    test.select('project-confinement-retry');
    expect(test.refresh).toHaveBeenCalledOnce();
    expect(test.save).not.toHaveBeenCalled();
    expect(test.check).not.toHaveBeenCalled();
  });

  it('opens and discards a number without a write, then saves and removes the operator limit', () => {
    const test = rig('limits');
    expect(test.rows().all[0]).toBe('Chat turns Off');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('Off removes your operator cap.');
    expect(test.step().state.filter).toBe('50');
    test.key('4');
    test.key('2');
    test.key('', ESC);
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ENTER);
    test.settle();
    test.host.paste(' 40 ');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.max_turns).toBe(40);
    const saved = test.step().state.content;
    expect(saved.kind === 'list' ? saved.lead : undefined).toContain('Saved Chat turns');
    test.key('d');
    expect(test.stored()?.preferences?.max_turns).toBeUndefined();
  });

  it('distinguishes the bound agent limit from the next chat operator setting', () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(globalConfigPath(home), '[preferences]\nmax_turns = 80\n');
    const test = rig('limits', {
      surface: 'home-chat',
      activeSources: driverSources({ globalConfig: { preferences: { max_turns: 50 } } }),
      activeLimits: () => ({
        max_turns: 3,
        max_tool_turns: undefined,
        checkpoint_tool_turns: undefined,
        max_tool_corrections: 3,
      }),
    });
    const state = test.step().state;
    expect(visibleRows(state)[state.selected]?.effectDetails).toContain(
      'This chat: 3 (lower agent limit) · Next chat: 80 (Operator)',
    );
  });

  it.each([
    ['web_searches_per_turn', 'Web searches per turn', 3],
    ['web_page_reads_per_turn', 'Web page reads per turn', 5],
  ] as const)(
    'manages %s independently and confirms widening or removing the cap',
    (name, label, suggestion) => {
      const test = rig('limits', {
        surface: 'standalone-chat',
        activeLimits: () => ({
          max_tool_corrections: 3,
          max_tool_turns: undefined,
          checkpoint_tool_turns: undefined,
          max_turns: undefined,
          [name]: 8,
        }),
      });
      const id = 'preferences.' + name;
      for (let i = 0; i < 8 && test.rows().highlighted !== id; i++) test.key('', DOWN);
      expect(test.rows().highlighted).toBe(id);
      expect(test.rows().all).toContain(label + ' Off');
      const state = test.step().state;
      expect(visibleRows(state)[state.selected]?.effectDetails).toContain('This chat: 8');
      expect(visibleRows(state)[state.selected]?.effect).toContain('model switch or Refresh tools');
      test.key('', ENTER);
      expect(test.step().state.filter).toBe(String(suggestion));
      test.settle();
      test.host.paste('2');
      test.key('', ENTER);
      expect(test.stored()?.preferences?.[name]).toBe(2);
      test.key('', ENTER);
      test.settle();
      test.host.paste('4');
      test.key('', ENTER);
      expect(test.lines().join(' ')).toContain('Auto may');
      expect(test.stored()?.preferences?.[name]).toBe(2);
      test.answer();
      expect(test.stored()?.preferences?.[name]).toBe(4);
      test.key('d');
      expect(test.lines().join(' ')).toContain('as Off');
      expect(test.stored()?.preferences?.[name]).toBe(4);
      test.answer();
      expect(test.stored()?.preferences?.[name]).toBeUndefined();
    },
  );

  it.each(['home-chat', 'standalone-chat'] as const)(
    'shows pinned and reloaded live workers and checks reset drift in %s',
    (surface) => {
      const folder = join(cwd, '.relavium');
      mkdirSync(folder);
      const project = join(folder, 'project.toml');
      const projectLimit = (value: number) =>
        writeFileSync(project, '[chat]\ndelegation_max_active = ' + value + '\n');
      projectLimit(100);
      writeFileSync(join(folder, 'workspace.toml'), '[chat]\ndelegation_max_active = 4\n');
      const test = rig('delegation', {
        surface,
        activeSources: driverSources({
          globalConfig: { preferences: { delegation_max_active: 8 } },
        }),
        activeMaxWorkers: 8,
      });
      for (let n = 0; n < 4; n++) test.key('', DOWN);
      const details = () => {
        const state = test.step().state;
        return visibleRows(state)[state.selected]?.effectDetails;
      };
      expect(details()).toContain('This chat: 8 (Operator)');
      expect(details()).toContain('On reload: 20 (Project 100 · Default 20)');
      test.key('', ENTER);
      expect(test.lines().join(' ')).toContain('This chat: 8 (Operator)');
      test.settle();
      test.host.paste('0');
      test.key('', ENTER);
      expect(test.lines().join(' ')).toContain('On reload: 100 (Project 100 · Operator Unlimited)');
      expect(test.stored()?.preferences?.delegation_max_active).toBeUndefined();
      test.answer();
      expect(test.stored()?.preferences?.delegation_max_active).toBe(0);
      expect(details()).toContain('This chat: 8 (Operator)');
      expect(details()).toContain('Reset: 20 (Project 100 · Default 20)');
      test.key('d');
      expect(test.lines().join(' ')).toContain('On reload: 20 (Project 100 · Default 20)');
      // Same effective limit, but the reviewed project value changed.
      projectLimit(50);
      test.answer();
      expect(test.stored()?.preferences?.delegation_max_active).toBe(0);
      test.key('d');
      expect(test.lines().join(' ')).toContain('On reload: 20 (Project 50 · Default 20)');
      test.answer();
      expect(test.stored()?.preferences?.delegation_max_active).toBeUndefined();
    },
  );

  it('shows a lower workspace limit on bulk reset and does not invent an active driver', () => {
    const configPath = join(home, 'operator.toml');
    writeFileSync(configPath, '[preferences]\ndelegation_max_active = 0\n');
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(join(cwd, '.relavium', 'workspace.toml'), '[chat]\ndelegation_max_active = 4\n');
    const chat = rig('delegation', { configPath, surface: 'home-chat', workerAvailable: false });
    for (let n = 0; n < 4; n++) chat.key('', DOWN);
    const state = chat.step().state;
    const detail = visibleRows(state)[state.selected]?.effectDetails;
    expect(detail).toContain('This chat: Workers unavailable');
    expect(detail).toContain('On reload: 4 (Workspace 4 · Operator Unlimited)');
    const reset = rig('maintenance', { configPath });
    reset.key('', ENTER);
    expect(reset.lines().join(' ')).toContain(
      'Live workers: Unlimited → 4 (Workspace 4 · Default 20)',
    );
  });

  it.each(['workflow_examples', 'workflow_rehearsal', 'workflow_comparison'] as const)(
    'stores only the chosen local workflow control · %s',
    (field) => {
      const test = rig('delegation');
      for (let i = 0; i < 12 && test.rows().highlighted !== 'preferences.' + field; i++)
        test.key('', DOWN);
      expect(test.rows().highlighted).toBe('preferences.' + field);
      test.key('', ENTER);
      expect(test.stored()?.preferences?.[field]).toBeUndefined();
      test.answer();
      expect(test.stored()?.preferences).toEqual({ [field]: true });
    },
  );
  it('makes the unknown usage stop an operator choice for new chats', () => {
    const test = rig('delegation');
    for (let i = 0; i < 10 && test.rows().highlighted !== 'preferences.stop_on_unknown_usage'; i++)
      test.key('', DOWN);
    expect(test.rows().highlighted).toBe('preferences.stop_on_unknown_usage');
    expect(test.stored()?.preferences?.stop_on_unknown_usage).toBeUndefined();
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('older CLI');
    test.answer();
    expect(test.stored()?.preferences?.stop_on_unknown_usage).toBe(true);
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('older CLI');
    test.answer();
    expect(test.stored()?.preferences?.stop_on_unknown_usage).toBe(false);
  });

  it('edits token budgets before money and reviews one operator value at a time', () => {
    const test = rig('delegation');
    expect(test.rows().all).toEqual([
      'Chat token budget Off',
      'Worker token budget Off',
      'Chat cost budget Off',
      'Worker cost budget Off',
      'Live workers 20',
      'Delegation depth 3',
      'Stop on unknown usage Off',
      'Workflow examples Off',
      'Rehearse workflow examples Off',
      'Compare workflow runs Off',
    ]);
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('0 = Off');
    test.host.paste('1000000000000');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('1,000,000,000,000 (Operator)');
    expect(existsSync(test.port.target)).toBe(false);
    test.answer();
    expect(test.stored()?.preferences?.chat_max_total_tokens).toBe(1_000_000_000_000);
    test.key('', DOWN);
    test.key('', DOWN);
    test.key('', ENTER);
    test.host.paste('1.50000001');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.chat_max_cost_microcents).toBeUndefined();
    test.answer();
    expect(test.stored()?.preferences?.chat_max_cost_microcents).toBe(150_000_001);
    expect(test.stored()?.preferences?.chat_max_total_tokens).toBe(1_000_000_000_000);
  });

  it.each(['3.5', '-1', '1e3', '1000000000001', ''])('refuses invalid token input %s', (text) => {
    const test = rig('delegation');
    test.key('', ENTER);
    test.key('', { backspace: true });
    test.host.paste(text);
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('Enter a whole number');
    test.answer();
    expect(existsSync(test.port.target)).toBe(false);
  });

  it.each(['project', 'operator'])(
    'keeps an unavailable %s budget unverified on the settings page and in the footer',
    (source) => {
      const target = join(home, 'source');
      const offline = join(home, 'offline');
      const project = source === 'project';
      const link = project ? join(cwd, '.relavium') : join(home, 'operator');
      mkdirSync(target);
      writeFileSync(
        join(target, project ? 'project.toml' : 'config.toml'),
        project ? '[chat]\nmax_total_tokens = 15\n' : '[preferences]\nchat_max_total_tokens = 15\n',
      );
      symlinkSync(target, link, 'junction');
      const test = rig('delegation', {
        surface: 'standalone-chat',
        ...(project ? {} : { configPath: join(link, 'config.toml') }),
        beforeOpen: () => renameSync(target, offline),
      });
      expect(test.port.onChatTokenCap).toHaveBeenLastCalledWith('unverified');
      expect(test.step().state.content).toMatchObject({
        kind: 'error',
        what: 'Configuration could not be read.',
      });
      renameSync(offline, target);
      test.key('r');
      expect(test.port.onChatTokenCap).toHaveBeenLastCalledWith(15);
    },
  );

  it.each(['edit', 'restore'])(
    'stops a budget %s if the project link breaks before confirmation',
    (action) => {
      const target = join(cwd, 'source');
      const configPath = join(home, 'operator.toml');
      const original = '[preferences]\nchat_max_total_tokens = 15\n';
      mkdirSync(target);
      symlinkSync(target, join(cwd, '.relavium'), 'junction');
      writeFileSync(configPath, original);
      const test = rig('delegation', { configPath });
      const change =
        action === 'edit'
          ? test.port.prepare('preferences.chat_max_total_tokens', 30)
          : test.port.prepareRestore();
      renameSync(target, join(cwd, 'unavailable'));
      expect(() => change.publish()).toThrow();
      expect(test.bytes()).toBe(original);
    },
  );

  it('keeps the reviewed project cap after Off and refuses a changed repository on reset', () => {
    const project = join(cwd, '.relavium', 'project.toml');
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(project, '[chat]\nmax_total_tokens = 1200\n');
    const configPath = join(home, 'operator.toml');
    writeFileSync(configPath, '[preferences]\nchat_max_total_tokens = 750\n');
    const test = rig('delegation', { configPath });
    test.key('', ENTER);
    test.host.paste('0');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('Effective here: 1,200 (Project)');
    expect(test.stored()?.preferences?.chat_max_total_tokens).toBe(750);
    expect(test.port.onChatTokenCap).toHaveBeenLastCalledWith(750);
    test.answer();
    expect(test.stored()?.preferences?.chat_max_total_tokens).toBe(0);
    expect(test.port.onChatTokenCap).toHaveBeenLastCalledWith(1200);
    test.key('d');
    expect(test.lines().join(' ')).toContain('Effective here: 1,200 (Project)');
    writeFileSync(project, '[chat]\nmax_total_tokens = 1000\n');
    test.answer();
    expect(test.stored()?.preferences?.chat_max_total_tokens).toBe(0);
    test.key('d');
    expect(test.lines().join(' ')).toContain('Effective here: 1,000 (Project)');
    test.answer();
    expect(test.stored()?.preferences?.chat_max_total_tokens).toBeUndefined();
    expect(test.port.onChatTokenCap).toHaveBeenLastCalledWith(1000);
  });

  it.skipIf(process.platform === 'win32')(
    'previews the remaining workspace cap on bulk reset',
    () => {
      const configPath = join(home, 'operator.toml');
      writeFileSync(configPath, '[preferences]\ndelegation_child_max_cost_microcents = 1\n');
      mkdirSync(join(cwd, '.relavium'));
      writeFileSync(
        join(cwd, '.relavium', 'workspace.toml'),
        '[chat]\ndelegation_child_max_cost_microcents = 300000000\n',
      );
      const test = rig('maintenance', { configPath });
      test.key('', ENTER);
      expect(test.lines().join(' ')).toContain(
        'Worker cost budget: $0.00000001 → $3.0000 (Workspace)',
      );
      test.key('', ESC);
      expect(test.stored()?.preferences?.delegation_child_max_cost_microcents).toBe(1);
    },
  );

  it('reviews a warning threshold and refuses a changed spending policy', () => {
    const project = join(cwd, '.relavium', 'project.toml');
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(project, '[chat]\non_exceed = "warn"\n');
    const test = rig('delegation');
    test.key('', DOWN);
    test.key('', DOWN);
    test.key('', ENTER);
    test.host.paste('8.00');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('Effective here: $8.0000 (Operator) · warn only');
    writeFileSync(project, '[chat]\non_exceed = "fail"\n');
    test.answer();
    expect(test.lines().join(' ')).toContain('Repository budget changed');
    expect(existsSync(test.port.target)).toBe(false);
  });

  it('shows why a saved Skills preference is paused when instructions are off', () => {
    const configPath = join(home, 'config.toml');
    writeFileSync(configPath, '[instructions]\nenabled = false\n[skills]\nenabled = true\n');
    const test = rig('context', { configPath });
    const { content } = test.step().state;
    if (content.kind !== 'list') throw new Error('Expected context settings.');
    const skills = content.rows.find((row) => row.label === 'Skills');
    expect(skills?.detail).toBe('Paused · instructions off');
    expect(skills?.effectDetails).toContain(
      'Skills is set to On. Turn on Instructions and rules to use it.',
    );
    expect(test.stored()?.skills?.enabled).toBe(true);
  });

  it('shows the project compaction threshold and saves the operator fallback as a fraction', () => {
    const file = join(cwd, '.relavium', 'project.toml');
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(file, '[chat]\ncompact_threshold = 0.825\n');
    const test = rig('context');
    expect(test.rows().highlighted).toBe('preferences.auto_compact');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.auto_compact).toBe(false);
    test.key('', DOWN);
    expect(test.rows().highlighted).toBe('preferences.compact_threshold');
    const { state } = test.step();
    expect(visibleRows(state)[state.selected]?.effectDetails).toContain(
      'Next chat: 82.5% (Project).',
    );
    test.key('', ENTER);
    expect(test.step().state.filter).toBe('80');
    test.settle();
    test.host.paste('73');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.compact_threshold).toBe(0.73);
    const updated = test.step().state;
    expect(visibleRows(updated)[updated.selected]?.effectDetails).toContain(
      'Reset: 82.5% (Project)',
    );
    expect(loadResolvedConfig({ cwd, home }).config.chat.compactThreshold).toBe(0.825);
    test.key('d');
    expect(test.stored()?.preferences?.compact_threshold).toBeUndefined();
    expect(test.stored()?.preferences?.auto_compact).toBe(false);
  });

  it('preserves a fractional saved threshold until the operator edits the percentage', () => {
    mkdirSync(join(home, '.relavium'));
    writeFileSync(globalConfigPath(home), '[preferences]\ncompact_threshold = 0.825\n');
    const test = rig('context');
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.step().state.filter).toBe('83');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.compact_threshold).toBe(0.825);
    test.key('', ENTER);
    test.settle();
    test.host.paste('83');
    test.key('', ENTER);
    test.answer();
    expect(test.stored()?.preferences?.compact_threshold).toBe(0.83);
  });

  it('words the command time limit as what it is: no Off hint in auto, no repository warning, and reset restores the default', () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(
      globalConfigPath(home),
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
    );
    const test = rig('limits');
    const select = (label: string) => {
      for (let step = 0; step < 12; step++) {
        const { state } = test.step();
        if (visibleRows(state)[state.selected]?.label === label) return;
        test.key('', DOWN);
      }
      throw new Error(`The row ${label} is not on the screen.`);
    };
    const hintsOf = () => {
      const { state } = test.step();
      return visibleRows(state)[state.selected]?.effectDetails?.join(' ') ?? '';
    };
    // The control: a limit that can be turned off says so in auto, and warns that a repository's own value can differ.
    select('Chat turns');
    expect(hintsOf()).toContain('Off removes this operator limit');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toContain('Lower limits apply across repositories');
    test.key('', ESC);
    // The time limit has no Off, and no repository layer.
    select('No-progress corrections');
    expect(hintsOf()).not.toContain('Off removes');
    select('Command time limit');
    expect(hintsOf()).not.toContain('Off removes');
    test.key('', ENTER);
    expect(test.lines().join(' ')).toMatch(/Whole number from 10 to 600\./u);
    expect(test.lines().join(' ')).not.toContain('Lower limits apply');
    test.key('', ESC);
    // Saved, then reset: the control is named reset, and the value goes back to what no setting means.
    test.key('', ENTER);
    test.settle();
    test.host.paste('45');
    test.key('', ENTER);
    // The file already holds the operator's own lines: saving it asks first.
    test.answer();
    expect(test.stored()?.preferences?.command_timeout_seconds).toBe(45);
    expect(test.step().spec.controls?.map(({ verb }) => verb)).toContain('reset');
    test.key('d');
    expect(test.stored()?.preferences?.command_timeout_seconds).toBeUndefined();
  });

  it.each(['limits', 'context'] as const)(
    'requires a fresh Enter after a slow held-key sequence in %s',
    (section) => {
      const test = rig();
      for (let index = 0; index < 8 && test.rows().highlighted !== section; index++)
        test.key('', DOWN);
      expect(test.rows().highlighted).toBe(section);
      test.key('', ENTER);
      if (section === 'limits') test.key('', ENTER);
      for (let index = 0; index < 4; index++) {
        test.host.shown(test.host.getSnapshot());
        test.clock.advance(660);
        test.press('', ENTER);
      }
      expect(existsSync(globalConfigPath(home))).toBe(false);
      test.key('', ENTER);
      if (section === 'limits') expect(test.stored()?.preferences?.max_turns).toBe(50);
      else expect(test.stored()?.preferences?.auto_compact).toBe(false);
    },
  );

  it('rejects fractions and pasted control sequences without saving', () => {
    const test = rig('limits');
    test.key('', ENTER);
    test.settle();
    test.host.paste('3.5' + String.fromCharCode(10) + '12');
    test.key('', ENTER);
    const invalid = test.step().state.content;
    expect(invalid.kind === 'report' ? invalid.lines : undefined).toContain(
      'Enter a whole number in the displayed range.',
    );
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ESC);
    expect(test.rows().all[0]).toBe('Chat turns Off');
  });

  it('retains a numeric draft and offers retry when the config becomes unreadable', () => {
    const configPath = join(home, 'operator.toml');
    const original = '[preferences]\nmax_turns = 40\n';
    writeFileSync(configPath, original);
    const test = rig('limits', { configPath });
    test.key('', ENTER);
    test.key('5');
    test.key('5');
    writeFileSync(configPath, '[invalid');
    test.key('', ENTER);
    expect(test.step().state.content.kind).toBe('error');
    expect(test.step().spec.enter).toBeUndefined();
    expect(test.step().spec.controls?.map(({ key }) => key)).toEqual(['r']);
    writeFileSync(configPath, original);
    test.key('r');
    expect(test.step().state.filter).toBe('55');
    expect(test.step().spec.enter).toBe('save');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.max_turns).toBe(55);
  });

  it.each([9, 17])(
    'requires a complete readable path before arming save (%i body rows)',
    (rows) => {
      const dir = join(home, ...Array.from({ length: 5 }, () => 'a'.repeat(115)));
      mkdirSync(dir, { recursive: true });
      const configPath = join(dir, 'operator.toml');
      const original = '# keep\n[preferences]\nmax_turns = 40\n';
      writeFileSync(configPath, original);
      const test = rig('limits', { configPath });
      test.host.bindPageRows(() => rows);
      test.key('', ENTER);
      test.key('5');
      test.key('5');
      test.key('', ENTER);
      expect(test.step().spec.chord).toBeUndefined();
      if (rows === 9) {
        test.key('', ENTER);
        expect(test.step().spec.chord).toBeUndefined();
      }
      expect(test.bytes()).toBe(original);
      test.key('', { pageDown: true });
      test.key('', { pageDown: true });
      test.key('', ENTER);
      expect(test.step().spec.chord).toBeDefined();
      expect(test.bytes()).toBe(original);
      test.answer();
      expect(test.stored()?.preferences?.max_turns).toBe(55);
    },
  );

  it('preserves comments on a no-op and rejects a stale guarded write to the explicit operator path', () => {
    const file = join(cwd, 'operator.toml');
    const original = '# keep this comment\n[preferences]\nmax_turns = 40\n';
    writeFileSync(file, original);
    const test = rig('limits', { configPath: file });
    test.key('', ENTER);
    test.key('', ENTER);
    expect(test.bytes()).toBe(original);
    const unchanged = test.step().state.content;
    expect(unchanged.kind === 'list' ? unchanged.lead : undefined).toContain('Already set');
    test.key('', ENTER);
    test.key('5');
    test.key('5');
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    expect(test.bytes()).toBe(original);
    const concurrent = original + 'attention_bell = false\n';
    writeFileSync(file, concurrent);
    test.answer();
    expect(test.bytes()).toBe(concurrent);
    const stale = test.step().state.content;
    expect(stale.kind === 'report' ? stale.lines : undefined).toContain(
      'File changed. Review the current value and retry.',
    );
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('does not confirm catalog egress with Enter, a paste, or a sheet displacing the popup', () => {
    const test = rig('catalog');
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    test.settle();
    test.host.paste(String.fromCharCode(25));
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ENTER);
    test.host.sheetArrived();
    test.answer();
    expect(test.host.getSnapshot().open).toBe(false);
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('guards restoring prompt caching through reset', () => {
    const configPath = join(home, 'operator.toml');
    const original = '[preferences]\nprompt_cache = "off"\n';
    writeFileSync(configPath, original);
    const test = rig('requests', { configPath });
    test.key('d', { eventType: 'repeat' });
    test.key('d', { eventType: 'release' });
    expect(test.step().spec.chord).toBeUndefined();
    test.key('d');
    expect(test.step().spec.chord).toBeDefined();
    const disclosure = test.step().state.content;
    expect(disclosure.kind === 'report' ? disclosure.lines.join(' ') : '').toContain('provider');
    expect(test.bytes()).toBe(original);
    test.key('', ESC);
    expect(test.bytes()).toBe(original);
    test.key('d');
    test.answer();
    expect(test.stored()?.preferences?.prompt_cache).toBeUndefined();
  });

  it('keeps the result and durability warning visible if a published edit cannot reload', () => {
    const test = rig('limits');
    const prepare = test.port.prepare;
    vi.spyOn(test.port, 'prepare').mockImplementationOnce((id, value) => {
      const candidate = prepare(id, value);
      return {
        ...candidate,
        publish(admit) {
          candidate.publish(admit);
          return { durability: 'unconfirmed' };
        },
      };
    });
    vi.spyOn(test.port, 'load').mockImplementationOnce(() => {
      throw new Error('Fixture reload failed.');
    });
    test.key('', ENTER);
    test.key('', ENTER);
    const result = test.step().state.content;
    expect(result.kind === 'error' ? result.what : '').toContain('Saved Chat turns');
    expect(result.kind === 'error' ? result.what : '').toContain('Directory sync');
    expect(result.kind === 'error' ? result.next : '').toContain('could not be reloaded');
    expect(test.stored()?.preferences?.max_turns).toBe(50);
  });

  it('hands This install diagnostics to the Home after closing Settings', () => {
    const openDoctor = vi.fn(() => {
      expect(test.host.getSnapshot().open).toBe(false);
      return Promise.resolve();
    });
    const test = rig('install', { openDoctor });
    expect(test.lines()[0]).toBe('Relavium 0.0.0-dev · source run');
    expect(test.lines()).toContain('History database');
    expect(openDoctor).not.toHaveBeenCalled();
    expect(test.step().spec.enter).toBe('run local checks');
    test.key('', ENTER);
    expect(openDoctor).toHaveBeenCalledOnce();
  });

  it('keeps install facts available when the config cannot be reloaded', () => {
    const test = rig();
    vi.spyOn(test.port, 'load').mockImplementation(() => {
      throw new Error('Fixture read failed');
    });
    const configPath = test.port.target;
    mkdirSync(join(home, '.relavium'));
    writeFileSync(configPath, '[preferences]\nmouse = false\n');
    test.key('/');
    test.key('mouse reporting');
    test.key('', ENTER);
    test.key('', ENTER);
    test.key('', ESC);
    expect(test.rows().all.join()).toContain('Web access');
    expect(test.rows().all.slice(-2)).toEqual(['Diagnostics', 'This install']);
    test.key('', { end: true });
    test.key('', { upArrow: true });
    expect(test.rows().highlighted).toBe('diagnostics');
    test.key('', DOWN);
    expect(test.rows().highlighted).toBe('install');
    test.key('', ENTER);
    expect(test.lines()).toContain('Relavium 0.0.0-dev · source run');
    expect(test.lines()).toContain('Repository configuration: could not be read');
  });

  it.skipIf(process.platform === 'win32')(
    'requires a fully read preview and a guarded answer before restoring preferences',
    () => {
      const configPath = join(home, 'operator[a]✓.toml');
      const original =
        '# My defaults\n[preferences]\nmouse = false\nmax_turns = 50\n' +
        'web_searches_per_turn = 2\nweb_page_reads_per_turn = 8\n' +
        '[notes]\ncapture = "off"\n[undo]\nenabled = false\n';
      writeFileSync(configPath, original);
      const test = rig('maintenance', { configPath });
      test.host.bindPageRows(() => 4);
      test.key('', ENTER);
      expect(test.lines()).toContain('Chat turns: 50 → Off (Default)');
      expect(test.lines()).toContain('Web searches per turn: 2 → Off (Default)');
      expect(test.lines()).toContain('Web page reads per turn: 8 → Off (Default)');
      expect(test.lines().join(' ')).toContain(
        'A selected Exa key can spend credits outside your model budget.',
      );
      expect(test.stored()?.preferences?.web_searches_per_turn).toBe(2);
      expect(test.lines()).toContain('Operator config');
      expect(test.lines().join('')).toContain('operator<U+005B>a<U+005D><U+2713>.toml');
      expect(test.lines().join(' ')).toContain(
        'In Auto, removing a limit removes that automatic stop',
      );
      test.answer();
      test.key('', ENTER);
      test.answer();
      expect(test.bytes()).toBe(original);
      test.key('', ESC);
      expect(test.step().spec.name).toBe('Maintenance · maintenance');
      test.key('', ENTER);
      expect(test.lines().join(' ')).toContain('Automatic chat titles stay unchanged');
      const pages = test.lines().length;
      for (let i = 0; i < pages; i++) test.key('', { pageDown: true });
      test.key('', ENTER);
      expect(test.step().state.chordArmed).toBe(true);
      test.answer();
      const directory = join(home, '.relavium', 'settings-recovery');
      const copies = readdirSync(directory);
      expect(copies).toHaveLength(1);
      expect(readFileSync(join(directory, copies[0] ?? ''), 'utf8')).toBe(original);
      expect(test.stored()?.preferences?.max_turns).toBeUndefined();
      expect(test.stored()?.preferences?.web_searches_per_turn).toBeUndefined();
      expect(test.stored()?.preferences?.web_page_reads_per_turn).toBeUndefined();
      expect(test.lines()).toContain('Restored 6 editable preferences.');
      expect(test.lines()).toContain('Original file · recovery copy');
      test.key('', ESC);
      test.key('', ENTER);
      expect(test.step().spec.name).toBe('Result');
      expect(readdirSync(directory)).toEqual(copies);
    },
  );

  it('finds local checks through search on the Home', () => {
    const test = rig();
    test.key('/');
    test.key('local checks');
    expect(test.rows().highlighted).toBe('install');
    test.key('', ENTER);
    expect(test.step().spec.name).toBe('This install · install');
  });

  it.each([false, true])(
    'archives and restores through Maintenance (refresh fault %s)',
    async (fault) => {
      await withRecordingCheck(
        fault ? ['history_refresh_failed', 'history_refresh_failed'] : [],
        async () => {
          const client = createClient(join(home, 'fixture.db'));
          try {
            runMigrations(client.db);
            const sessions = createSessionStore(client.db);
            const time = '2026-12-03T08:00:00.000Z';
            sessions.createSession({
              id: 'settled-chat',
              agentSlug: 'fixture',
              status: 'ended',
              context: { workingDir: cwd, fsScopeTier: 'sandboxed' },
              createdAt: time,
              updatedAt: time,
              totalInputTokens: 0,
              totalOutputTokens: 0,
              totalCostMicrocents: 0,
              totalConservativeMicrocents: 0,
            });
            const changed = vi.fn(() => {
              if (fault) throw new Error('private read fault');
            });
            const history: HistoryMaintenancePort = {
              ...createHistoryArchiveStore(client.db, cwd, {
                uuid: () => 'fixture-archive',
                now: () => Date.parse(time),
                heldRuns: () => new Set(),
              }),
              projectRoot: cwd,
              database: client.path,
              changed,
            };
            const test = rig('maintenance', { history });
            // The Home keeps both actions discoverable even on a platform without bulk preference restore.
            for (let i = 0; i < 3 && test.rows().highlighted !== 'archive-history'; i++)
              test.key('', DOWN);
            test.key('', ENTER);
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(test.lines()).toContain('1 conversation · 0 runs');
            test.answer();
            expect(sessions.loadSession('settled-chat')).toBeDefined();
            for (let i = 0; i < 3; i++) test.key('', { pageDown: true });
            test.key('', ENTER);
            expect(test.step().state.chordArmed).toBe(true);
            test.answer();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(test.lines()).toContain('Archived 1 conversation · 0 runs.');
            expect(test.lines()).toContain('Archive created 2026-12-03 08:00 UTC');
            if (fault) expect(test.lines()).toContain('Reopen Home to refresh the list.');
            expect(sessions.loadSession('settled-chat')).toBeUndefined();
            test.key('', ESC);
            expect(test.step().spec.name).toBe('Maintenance · maintenance');
            for (let i = 0; i < 3 && test.rows().highlighted !== 'restore-history'; i++)
              test.key('', DOWN);
            test.key('', ENTER);
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(test.rows().highlighted).toBe('fixture-archive');
            test.key('', ENTER);
            for (let i = 0; i < 3; i++) test.key('', { pageDown: true });
            test.key('', ENTER);
            test.answer();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(test.lines()).toContain('Restored 1 conversation · 0 runs.');
            expect(test.lines()).toContain('Archive from 2026-12-03 08:00 UTC');
            if (fault) expect(test.lines()).toContain('Reopen Home to refresh the list.');
            expect(sessions.loadSession('settled-chat')).toBeDefined();
            expect(changed).toHaveBeenCalledTimes(2);
          } finally {
            client.sqlite.close();
          }
        },
      );
    },
  );

  it('escapes invisible and compatibility characters in a displayed config path', () => {
    const configPath = join(cwd, 'operator\u200b-\uff41.toml');
    const test = rig('limits', { configPath });
    test.key('f');
    const page = test.step().state.content;
    const shown = page.kind === 'report' ? page.lines.join('') : '';
    expect(shown).toContain('operator<U+200B>-<U+FF41>.toml');
  });

  it.each([
    [
      new ConfigSymlinkError(),
      'The selected config is a symbolic link. Choose a regular config file.',
    ],
    [new ConfigWriteRefusedError(), 'Check the selected config and reload.'],
  ] as const)('explains the selected config refusal (%#)', (cause, expected) => {
    const test = rig('limits');
    expect(existsSync(test.port.target)).toBe(false);
    vi.spyOn(test.port, 'prepare').mockImplementationOnce(() => {
      throw cause;
    });
    test.key('', ENTER);
    test.key('', ENTER);
    const page = test.step().state.content;
    expect(page.kind === 'report' && page.lines.join(' ')).toContain(expected);
    expect(existsSync(test.port.target)).toBe(false);
  });

  it('does not surface authored schema diagnostics from a failed save', () => {
    const test = rig('limits');
    vi.spyOn(test.port, 'prepare').mockImplementationOnce(() => {
      throw new ConfigError(test.port.target, 'invalid authored name fixture-private-key');
    });
    test.key('', ENTER);
    test.key('', ENTER);
    const page = test.step().state.content;
    const shown = page.kind === 'report' ? page.lines.join(' ') : '';
    expect(shown).toContain('Could not save.');
    expect(shown).not.toContain('fixture-private-key');
  });

  it('guards shortening Undo retention and retains the unrelated operator values', () => {
    const test = rig('context');
    for (let i = 0; i < 10 && test.rows().highlighted !== 'undo.retention_days'; i++)
      test.key('', DOWN);
    expect(test.rows().highlighted).toBe('undo.retention_days');
    test.key('', ENTER);
    test.key('2');
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.answer();
    expect(test.stored()?.undo?.retention_days).toBe(2);
  });

  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'opens each visible section by ID and from the bare Settings list on %s',
    (surface) => {
      const sections = [
        ['models', 'Models & mode'],
        ['web', 'Web access Open /settings web'],
        ['safeguards', 'Auto & safeguards'],
        ['limits', 'Turn limits'],
        ['delegation', 'Agents & budgets'],
        ['context', 'Context & memory'],
        ['terminal', 'Terminal & display'],
        ['requests', 'Requests & data'],
        ['catalog', 'Model catalog'],
        ['updates', 'CLI updates'],
        ['diagnostics', 'Diagnostics'],
        ['install', 'This install'],
        ['maintenance', 'Maintenance'],
      ] as const;
      const allowed = sections.filter(
        ([id]) => surface === 'home' || (id !== 'install' && id !== 'maintenance'),
      );
      const command = commandsOf(surface).find(({ name }) => name === 'settings');
      expect(command?.positional?.values).toEqual(allowed.map(([id]) => id));
      if (surface !== 'home') expect(command?.description).toContain('Home only');
      const { port } = rig(undefined, { surface });
      const settings: SettingsPort = { surface, operator: port, announce: () => {} };
      const route = (line: string) => routePopupLine(line, { doctor: false, settings });
      expect(route('/settings')).toEqual({ kind: 'operator-settings' });
      expect(route('/update')).toEqual({ kind: 'operator-settings', section: 'updates' });
      expect(route('/update install')).toBeUndefined();
      for (const [id, label] of sections) {
        const listed = rig(undefined, { surface });
        const direct = route('/settings ' + id);
        if (!allowed.some(([section]) => section === id)) {
          expect(direct).toBeUndefined();
          expect(listed.rows().all).not.toContain(label);
          continue;
        }
        expect(direct).toEqual({ kind: 'operator-settings', section: id });
        const titles: Partial<Record<SettingsSection, string>> = {
          diagnostics: 'Diagnostics',
          web: 'Tasks',
          updates: 'Updates',
        };
        const title = titles[id] ?? label + ' · ' + id;
        expect(rig(id, { surface }).step().spec.name).toBe(title);
        expect(listed.rows().all).toContain(
          id === 'maintenance' ? label + ' Chats, workflow runs, agents & archives' : label,
        );
        expect(listed.rows().all.slice(-1)).toEqual([
          surface === 'home' ? 'This install' : 'Diagnostics',
        ]);
        for (let left = listed.rows().all.length; left > 0; left--) {
          if (listed.rows().highlighted === id) break;
          listed.key('', DOWN);
        }
        expect(listed.rows().highlighted).toBe(id);
        listed.key('', ENTER);
        expect(listed.step().spec.name).toBe(title);
      }
      for (const invalid of ['limits 4', 'unknown', 'mcp', 'permissions'])
        expect(route('/settings ' + invalid)).toBeUndefined();
      expect(existsSync(globalConfigPath(home))).toBe(false);
    },
  );

  it.each([
    ['/update', 'updates'],
    ['upgrade', 'updates'],
  ])('opens %s from Settings search and returns to the same result', (query, target) => {
    const test = rig();
    test.key('/');
    test.settle();
    test.host.paste(query);
    expect(test.rows().highlighted).toBe(target);
    test.key('', ENTER);
    expect(test.host.getSnapshot().frame?.spec.id).toBe(target);
    test.key('', ESC);
    expect(test.rows().highlighted).toBe(target);
    expect(test.step().state.filter).toBe(query);
  });

  it.each([
    ['Model catalog', 'signed-catalog'],
    ['refresh catalog', 'catalog.auto_refresh'],
    ['prompt caching', 'preferences.prompt_cache'],
    ['theme', 'preferences.terminal_palette_v1'],
    ['animation', 'preferences.reduce_motion'],
    ['command timeout', 'preferences.command_timeout_seconds'],
    ['reset settings', 'restore'],
    ['delegation', 'preferences.chat_max_total_tokens'],
    ['stop on unknown usage', 'preferences.stop_on_unknown_usage'],
    ['compare workflow runs', 'preferences.workflow_comparison'],
    ['workflow history comparison', 'preferences.workflow_comparison'],
    ['rehearse workflow', 'preferences.workflow_rehearsal'],
    ['workflow examples', 'preferences.workflow_examples'],
  ] as const)('finds a task by “%s” without making a change', (query, target) => {
    const test = rig();
    test.key('/');
    test.settle();
    test.host.paste(query);
    expect(test.rows().highlighted).toBe(target);
    test.key('', ENTER);
    expect(test.rows().highlighted).toBe(target);
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it.each([undefined, 'models'] as const)(
    'opens Permissions from %s through its own port',
    async (section) => {
      const load = vi.fn(() => ({ session: [] }));
      const test = rig(section, {
        surface: 'standalone-chat',
        permissions: {
          port: { surface: 'chat', load, withdraw: () => ({ tone: 'note', text: 'No approval.' }) },
        },
      });
      expect(test.rows().all).toContain('Permissions Open /permissions');
      expect(load).not.toHaveBeenCalled();
      if (section === undefined) {
        for (
          let left = test.rows().all.length;
          left > 0 && test.rows().highlighted !== 'link:permissions';
          left--
        )
          test.key('', DOWN);
      }
      expect(test.rows().highlighted).toBe('link:permissions');
      test.key('', ENTER);
      await vi.waitFor(() => expect(test.host.getSnapshot().frame?.spec.id).toBe('permissions'));
      expect(load).toHaveBeenCalled();
      expect(existsSync(globalConfigPath(home))).toBe(false);
    },
  );

  it('warns when resetting the operator default would invalidate a project correction count', () => {
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[chat]\nmax_tool_corrections = 4\n');
    const configPath = join(home, 'operator.toml');
    writeFileSync(configPath, '[preferences]\nmax_tool_corrections = 5\n');
    const test = rig('limits', { configPath });
    for (let row = 0; row < 3; row++) test.key('', DOWN);
    const { state } = test.step();
    const selected = visibleRows(state)[state.selected];
    expect(selected?.effectDetails).toContain('Reset conflicts with a repository limit.');
    test.key('d');
    expect(test.stored()?.preferences?.max_tool_corrections).toBe(5);
  });

  it('shows what is in use when a saved terminal setting must wait for restart', () => {
    const display = createSurfaceDisplay(captureIo({ TERM: 'xterm' }).io, { color: true });
    display.start({ altScreen: true, mouse: true, copyOnSelect: false });
    const test = rig('terminal', { display });
    test.key('', DOWN);
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.stored()?.preferences?.alt_screen).toBe(false);
    const { state } = test.step();
    const selected = visibleRows(state)[state.selected];
    expect(selected?.effectDetails).toContain('Used now: On');
    expect(selected?.effectDetails).toContain('Reset: On (Default)');
    expect(selected?.detail).toContain('Off · saved');
    expect(display.snapshot().mode).toBe('alt');
  });

  it('finds and explains the Reviewer setting once and opens its section without editing', () => {
    const test = rig('models');
    test.key('/');
    test.settle();
    test.host.paste('reviewer model');
    expect(test.rows().all).toEqual(['Auto & safeguards / Reviewer model Session model']);
    const result = test.step().state.content;
    if (result.kind !== 'list') throw new Error('Expected settings search results.');
    expect(result.rows.find(({ id }) => id === 'reviewer.model')?.effect).toContain(
      'extra review request',
    );
    test.key('', ENTER);
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');
    expect(test.rows().highlighted).toBe('reviewer.model');
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('explains unavailable settings from their section and search without editing', () => {
    const test = rig('safeguards');
    const unavailable = 'unavailable:preferences.node_test_confinement';
    for (let index = 0; index < 20 && test.rows().highlighted !== unavailable; index += 1)
      test.key('', DOWN);
    expect(test.rows().highlighted).toBe(unavailable);
    test.key('', ENTER);
    expect(test.step().spec.name).toBe('Why unavailable');
    expect(test.lines().join(' ')).toContain('Requires a qualified macOS profile. See /doctor.');
    expect(test.lines().join(' ')).toContain('Applies to new or reopened chats.');
    test.answer();
    test.key('', ESC);
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');

    test.key('/');
    expect(test.step().spec.name).toBe('Search');
    test.settle();
    test.host.paste('confinement for node tests');
    expect(test.rows().highlighted).toBe(unavailable);
    test.key('', ENTER);
    expect(test.step().spec.name).toBe('Why unavailable');
    expect(test.lines().join(' ')).toContain('Requires a qualified macOS profile. See /doctor.');
    test.key('', ESC);
    expect(test.step().spec.name).toBe('Search');
    expect(test.rows().highlighted).toBe(unavailable);
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it.each([false, true])(
    'shows the platform limit and permits turning off a saved switch (enabled=%s)',
    (enabled) => {
      if (enabled) {
        mkdirSync(join(home, '.relavium'), { recursive: true });
        writeFileSync(globalConfigPath(home), '[preferences]\nnode_test_confinement = true\n');
      }
      const state = { kind: 'unavailable', reason: 'windows-platform' } as const;
      const test = rig('safeguards', {
        surface: 'standalone-chat',
        permissions: {
          port: {
            surface: 'chat',
            load: () => ({ session: [] }),
            withdraw: () => ({ tone: 'note', text: 'No approval.' }),
          },
          confinement: { peek: () => state, detect: () => Promise.resolve(state) },
        },
      });
      const content = test.step().state.content;
      if (content.kind !== 'list') throw new Error('Expected safeguard rows.');
      const row = content.rows.find((item) => item.label === 'Confinement for Node tests');
      if (enabled) {
        expect(row?.detail).toContain('unavailable here');
        expect(row?.effect).toContain('Windows');
        expect(row?.enterVerb).toBe('toggle');
      } else {
        expect(row?.enterVerb).toBe('view reason');
        for (let index = 0; index < 20 && test.rows().highlighted !== row?.id; index++)
          test.key('', DOWN);
        test.key('', ENTER);
        expect(test.lines().join(' ')).toContain('Windows');
      }
    },
  );

  it('explains when the operator configuration turns confinement off', () => {
    const off = { kind: 'off' } as const;
    const test = rig('safeguards', {
      surface: 'standalone-chat',
      permissions: {
        port: {
          surface: 'chat',
          load: () => ({ session: [] }),
          withdraw: () => ({ tone: 'note', text: 'No approval.' }),
        },
        confinement: {
          peek: () => off,
          detect: () => Promise.resolve(off),
          currentProject: {
            root: cwd,
            status: () => ({ kind: 'off', identity: 'fixture' }),
            requiresConfinement: () => false,
            enterUnconfined: (run) => run(),
            resolveRuntime: (path) => path,
            save: () => Promise.resolve(),
          },
        },
      },
    });
    const content = test.step().state.content;
    if (content.kind !== 'list') throw new Error('Expected safeguard rows.');
    for (const id of ['preferences.node_test_confinement', 'project-confinement-grant']) {
      const row = content.rows.find(({ id: rowId }) => rowId === `unavailable:${id}`);
      expect(row?.enterVerb).toBe('view reason');
      expect(row?.reason).toContain('[preferences].confinement in the operator config');
    }
  });

  it('keeps the filtered search action visible at the terminal floor and opens the matched row', () => {
    const test = rig('limits');
    test.key('/');
    test.settle();
    test.host.paste('undo');
    const frame = test.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('No Settings search frame.');
    const width = popupInnerWidth(80, 'standard');
    expect(fittedLegendItems(popupLegend(frame, 10, width), width)).toContainEqual({
      keys: 'Enter',
      verb: 'go to setting',
    });
    test.key('', ESC);
    test.host.paste('undo retention');
    expect(test.rows().all).toEqual(['Context & memory / Undo retention 14']);
    test.key('', ENTER);
    expect(test.step().spec.name).toBe('Context & memory · context');
    expect(test.rows().highlighted).toBe('undo.retention_days');
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });
});
