import {
  copyFileSync,
  renameSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpDiscovery } from '@relavium/mcp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNetworkSession } from '../mcp/network-session.js';
import { searchAccount } from '../web/keyed-account.js';
import { keyedSession } from '../web/keyed-session.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { McpRegistrationRestrictedError } from '../config/write.js';
import * as registration from '../mcp/registration-review.js';
import { loadChatConfig } from '../config/load.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import * as discoveryCache from '../mcp/discovery-cache.js';
import * as local from '../mcp/anchored-permission.js';
import * as servers from '../engine/mcp-servers.js';
import { autoSubject } from '../mcp/attachment-records.js';
import { mcpDigest } from '../mcp/authority-store.js';
import {
  mcpAttachmentProjectIdentity,
  prepareNetworkAttachmentTarget,
} from '../mcp/attachment-target.js';
import {
  approveMcpAttachment,
  mcpLiveToolProofs,
  inspectMcpAttachment,
} from '../mcp/attachment-authority.js';
import { readMcpManagementView } from '../mcp/management-view.js';
import { networkAutoPermission } from '../mcp/network-permission.js';
import { readMcpRegistrations } from '../mcp/registrations.js';
import { offlineWebEgress } from '../web/offline-egress.test-support.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import * as setup from '../web/guided-setup.js';
import { readGuidedSetup } from '../web/guided-setup.js';
import { projectSearch, prepareSearchChoice } from '../web/project-search.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { fakeModels } from './models.test-support.js';
import { currentStep } from './popup-reducer.js';
import type { SettingsSurface } from './settings-port.js';
import { DOWN, ENTER, ESC, fakeModeMember, settingsRig } from './settings.test-support.js';

const name = 'exa-search';
const live: McpDiscovery = {
  identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
  tools: [
    {
      name: 'web_search_exa',
      description: 'untrusted server copy',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          objective: { type: 'string' },
          numResults: { type: 'number' },
        },
        required: ['query', 'objective'],
      },
    },
    { name: 'other', inputSchema: { type: 'object' } },
  ],
};
const accept = () => {};
const policy = {
  profiles: {
    current: () => true,
    enabled: () => true,
    guidedSchema: mcpLiveToolProofs(name, live)[0]?.schema ?? '',
  },
  tty: { isTTY: true },
  recipients: () => ({ proof: 'd'.repeat(64), labels: ['Approved model'], current: () => true }),
};
function offline() {
  return vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
    capability: { call: () => Promise.reject(new Error('unexpected invocation')) },
    toolDefs: [],
    skipped: [],
    toolIdsByServer: new Map(),
    childPids: [],
    readDiscovery: () => live,
    close: () => Promise.resolve(),
  });
}
describe.skipIf(process.platform === 'win32')('project Search setup', () => {
  let context: { home: string; cwd: string };
  let connect: ReturnType<typeof offline>;
  const read = () => readGuidedSetup(context, { assertAdmitting: accept }, policy);
  const auto = () => networkAutoPermission(context, name, 'project');
  beforeEach(async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'search-setup-'));
    context = { home, cwd: join(home, 'work') };
    mkdirSync(context.cwd);
    connect = offline();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(context.home, { recursive: true, force: true });
  });
  const open = async (
    surface: SettingsSurface = 'home',
    qualified = true,
    auto?: { configured: boolean },
    textOnly = false,
    keyed?: {
      authored?: ReturnType<typeof fakeModeMember>;
      channel: ReturnType<typeof createNativePromptChannel>;
      profile: import('../web/keyed-account.js').KeyedProfile;
    },
    pages = false,
    publicWeb = false,
  ) => {
    const authored = keyed?.authored;
    const closed = vi.fn();
    const rig = settingsRig(surface === 'standalone-chat' ? 'replace' : 'overlay');
    const runtime = createStartingModeRuntime(loadChatConfig(context), true);
    const models = fakeModels({ scope: surface === 'home' ? 'home' : 'chat' });
    const operator = createOperatorSettingsPort(
      runtime,
      context.cwd,
      { configPath: undefined },
      accept,
      undefined,
      qualified
        ? {
            ...(keyed ? { mcpPrompts: keyed.channel.flow } : {}),
            network: keyed
              ? {
                  ...policy,
                  ...(authored
                    ? {
                        keyedOnly: true,
                        chat: () => ({
                          mode: authored.mode(),
                          inRegistry: true,
                          toolModel: true,
                          autoAccepted: false,
                        }),
                      }
                    : {}),
                  profiles: {
                    ...policy.profiles,
                    keyed: keyed.profile,
                    ...(publicWeb ? { publicWeb: true as const } : {}),
                  },
                }
              : textOnly
                ? {
                    ...policy,
                    ...(publicWeb ? { profiles: { ...policy.profiles, publicWeb: true } } : {}),
                    recipients: () => undefined,
                    chat: () => ({
                      mode: 'ask' as const,
                      toolModel: false,
                      inRegistry: false,
                      autoAccepted: false,
                    }),
                  }
                : pages
                  ? {
                      ...policy,
                      profiles: {
                        ...policy.profiles,
                        ...(publicWeb ? { publicWeb: true as const } : {}),
                        pages: { current: () => true, egress: offlineWebEgress() },
                      },
                    }
                  : publicWeb
                    ? { ...policy, profiles: { ...policy.profiles, publicWeb: true } }
                    : policy,
            configuredAuto: () => auto?.configured === true,
          }
        : undefined,
    );
    const search = operator.web?.search;
    const web =
      operator.web && search && auto
        ? {
            ...operator.web,
            search: async (signal: AbortSignal) => ({
              ...(await search(signal)),
              route: 'exa-mcp' as const,
              selected: true,
              readiness: 'auto-blocked' as const,
            }),
          }
        : operator.web;
    const key = (input = '', options: Parameters<typeof rig.press>[1] = {}) => {
      rig.settle();
      rig.press(input, options);
    };
    const enter = () => key('', ENTER);
    const escape = () => key('', ESC);
    const step = () => {
      const frame = rig.host.getSnapshot().frame;
      if (!frame) throw new Error('unexpected close');
      return currentStep(frame);
    };
    const screen = (renderer: 'alt' | 'inline') => {
      const { frame, notice } = rig.host.getSnapshot();
      return popupBoxOf(
        frame,
        { renderer, color: false, size: { cols: 80, rows: 24 } },
        notice,
      ).rows.join('\n');
    };
    const until = async (name: string) =>
      vi.waitFor(
        () => {
          expect(step().spec.name, screen('inline')).toBe(name);
          expect(step().state.content.kind).not.toBe('loading');
        },
        { interval: 8, timeout: 2500 },
      );
    const choose = (id: string) => {
      key('', { home: true });
      for (let i = 0; i < rig.rows().all.length && rig.rows().highlighted !== id; i++)
        key('', DOWN);
      expect(rig.rows().highlighted).toBe(id);
      enter();
    };
    const confirm = () => {
      expect(step().state.content.kind).toBe('report');
      for (let i = 0; i < 34; i++) key('', DOWN);
      enter();
      key('y', { ctrl: true });
    };
    expect(
      rig.open(
        {
          operator: {
            ...operator,
            ...(web ? { web } : {}),
            activeMode: () => authored?.mode() ?? (auto ? 'auto' : 'ask'),
          },
          ...(authored ? { mode: authored.member } : {}),
          models: models.member,
          permissions: {
            port: {
              surface: surface === 'home' ? 'project' : 'chat',
              load: () => ({ session: [] }),
              withdraw: () => {
                throw new Error('unexpected');
              },
            },
          },
        },
        'permissions',
        surface,
        surface === 'home' ? { closed } : {},
      ).opened,
    ).toBe(true);
    key('w');
    await until('Tasks');
    for (const renderer of ['alt', 'inline'] as const)
      expect(screen(renderer)).toContain('Search the web');
    key('s');
    await until('Project');
    return { ...rig, closed, models, key, enter, escape, choose, step, screen, until, confirm };
  };
  it('preserves the project choice and withdrawal in keyed-only chats', () => {
    const readProject = () =>
      readGuidedSetup(
        context,
        { assertAdmitting: accept },
        { ...policy, keyedOnly: true, profiles: { ...policy.profiles, publicWeb: true } },
      );
    for (const fresh of [true, false]) {
      if (!fresh)
        prepareSearchChoice(context, projectSearch(context).version, 'exa-public').publish(accept);
      const state = readProject();
      expect(state.previous).toContain('Built-in chat only');
      expect(state.publicSearch).toBeUndefined();
      state.offReview?.publish();
      expect(projectSearch(context).value?.route).toBe('disabled');
    }
    expect(connect).not.toHaveBeenCalled();
  });
  it('distinguishes the enabled preference from missing model support', async () => {
    const ui = await open('home-chat', true, undefined, true, undefined, false, true);
    try {
      expect(ui.screen('inline')).toContain('/models');
      expect(ui.screen('inline')).not.toContain('Available on request');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      ui.host.dispose();
    }
  });
  function changeStore() {
    prepareSearchChoice(context, projectSearch(context).version, 'disabled').publish(accept);
    const file = join(context.home, '.relavium', 'mcp-authority.db');
    renameSync(file, file + '.prior');
    copyFileSync(file + '.prior', file);
    return file;
  }

  it('requires a new account-free review after the permission store changes', async () => {
    const file = changeStore();
    const prior = readFileSync(file);
    const ui = await open('home', true, undefined, false, undefined, false, true);
    try {
      expect(ui.screen('inline')).toContain('Permission store changed');
      expect(projectSearch(context).state).toBe('review_required');
      ui.choose('guide');
      await ui.until('Use account-free Search');
      expect(ui.screen('inline')).toContain('Previous permissions stay blocked');
      ui.confirm();
      await ui.until('Project');
      expect(projectSearch(context).value?.route).toBe('exa-public');
      const other = join(context.home, 'another');
      mkdirSync(other);
      expect(projectSearch({ ...context, cwd: other }).state).toBe('review_required');
      ui.choose('off');
      await ui.until('Turn off search');
      ui.confirm();
      await ui.until('Project');
      expect(projectSearch(context).value?.route).toBe('disabled');
      expect(readFileSync(file)).toEqual(prior);
      expect(connect).not.toHaveBeenCalled();
    } finally {
      ui.host.dispose();
    }
  });

  it.each([true, false])(
    'can refuse or withdraw recovery while offline (previously enabled %s)',
    (enabled) => {
      changeStore();
      const runtime = createStartingModeRuntime(loadChatConfig(context), true);
      const profiles = { ...policy.profiles, publicWeb: true as const };
      const network = createNetworkSession(
        profiles,
        policy.recipients(),
        runtime.authority.explicit('ask'),
      );
      const tool = keyedSession(
        context,
        {
          current: () => true,
          noninteractive: () => false,
          egress: undefined,
        },
        network,
        true,
      );
      expect(tool.available()).toBe(false);
      if (enabled) {
        readGuidedSetup(
          context,
          { assertAdmitting: accept },
          { ...policy, profiles },
        ).publicSearch?.enable?.();
        expect(tool.available()).toBe(true);
      }
      const offline = readGuidedSetup(context, { assertAdmitting: accept });
      expect(offline.offReview).toBeDefined();
      offline.offReview?.publish();
      expect(projectSearch(context).value?.route).toBe('disabled');
      expect(tool.available()).toBe(false);
      expect(connect).not.toHaveBeenCalled();
    },
  );

  it('directs a keyed-only chat to the built-in agent while saved keys are unavailable', () => {
    changeStore();
    const view = readGuidedSetup(
      context,
      { assertAdmitting: accept },
      { ...policy, keyedOnly: true, profiles: { ...policy.profiles, publicWeb: true } },
    );
    expect(view.reason).toContain('Start a built-in chat');
    expect(view.reason).not.toContain('Use your search key');
    expect(view.keyed).toBeUndefined();
    expect(view.publicSearch).toBeUndefined();
    expect(view.offReview).toBeDefined();
  });

  it('keeps only local maintenance when the recovery project marker is unreadable', async () => {
    changeStore();
    const entries = new Map<string, string>();
    const profile = {
      current: () => true,
      noninteractive: () => true,
      egress: offlineWebEgress(),
      keychain: () => ({
        get: (id: string) => entries.get(id) ?? null,
        set: (id: string, value: string) => {
          entries.set(id, value);
        },
        delete: (id: string) => entries.delete(id),
      }),
    };
    searchAccount(context.home, profile).change('save', accept, 'temporary-recovery-key');
    const marker = join(
      context.home,
      '.relavium',
      'mcp-attachment-anchors-v1',
      mcpDigest([
        'chat-permission-v1',
        'destination',
        'project-search',
        mcpAttachmentProjectIdentity(context),
      ]),
    );
    const original = readFileSync(marker);
    const read = () =>
      readGuidedSetup(
        context,
        { assertAdmitting: accept },
        { ...policy, profiles: { ...policy.profiles, publicWeb: true, keyed: profile } },
        createNativePromptChannel().flow,
      );
    const signal = new AbortController().signal;
    const test = read().keyed?.actions.find((action) => action.id === 'test');
    if (!test) throw new Error('Missing test action');
    profile.egress.resolveHost.mockResolvedValueOnce(['93.184.216.34']);
    profile.egress.openConnection.mockRejectedValueOnce(new Error('No reply'));
    await test.run('home', signal);
    writeFileSync(marker, 'damaged');
    const state = read();
    expect(state.keyed?.actions.map((action) => action.id)).toEqual(['remove']);
    expect(state.keyed?.status).toContain('May have been charged');
    expect(state.keyed?.lines.join(' ')).toContain('Outcome unknown');
    expect(state.publicSearch).toBeUndefined();
    const stale = state.keyed?.actions[0];
    if (!stale) throw new Error('Missing withdrawal');
    writeFileSync(marker, original);
    await expect(stale.run('home', signal)).rejects.toThrow();
    writeFileSync(marker, 'damaged');
    await read().keyed?.actions[0]?.run('home', signal);
    expect(searchAccount(context.home, profile).state).toBe('empty');
    expect(readFileSync(marker, 'utf8')).toBe('damaged');
    expect(read().keyed?.lines.join(' ')).toContain('may have used credits');
    expect(profile.egress.openConnection).toHaveBeenCalledOnce();
  });

  it('refuses a stale recovery after the original store returns', () => {
    const file = changeStore();
    const setup = readGuidedSetup(
      context,
      { assertAdmitting: accept },
      {
        ...policy,
        profiles: { ...policy.profiles, publicWeb: true },
      },
    );
    expect(setup.publicSearch?.enable).toBeDefined();
    renameSync(file + '.prior', file);
    expect(() => setup.publicSearch?.enable?.()).toThrow();
    expect(projectSearch(context).value?.route).toBe('disabled');
  });

  it('can disable and restore on-demand search with no connection or registration', async () => {
    const ui = await open('home', true, undefined, false, undefined, false, true);
    try {
      expect(ui.screen('inline')).toContain('Available on request');
      ui.choose('off');
      await ui.until('Turn off search');
      ui.confirm();
      await ui.until('Project');
      expect(projectSearch(context).value?.route).toBe('disabled');
      ui.choose('guide');
      await ui.until('Use account-free Search');
      ui.confirm();
      await ui.until('Project');
      expect(projectSearch(context).value?.route).toBe('exa-public');
      expect(connect).not.toHaveBeenCalled();
      expect(readMcpRegistrations(context)).toHaveLength(0);
    } finally {
      ui.host.dispose();
    }
  });
  it.each(['home', 'home-chat', 'standalone-chat', 'recovery'] as const)(
    'saves a masked key separately from test and selection in %s',
    async (scenario) => {
      const recovery = scenario === 'recovery';
      if (recovery) changeStore();
      const surface = recovery ? 'home' : scenario;
      let now = 0;
      const channel = createNativePromptChannel({ now: () => now });
      const keys = new Map<string, string>();
      const profile = {
        current: () => true,
        noninteractive: () => true,
        egress: offlineWebEgress(),
        keychain: () => ({
          get: (id: string) => keys.get(id) ?? null,
          set: (id: string, value: string) => {
            keys.set(id, value);
          },
          delete: (id: string) => keys.delete(id),
        }),
      };
      const ui = await open(surface, true, undefined, false, { channel, profile }, false, recovery);
      const key = 'example-masked-value';
      const submit = {
        upArrow: false,
        downArrow: false,
        leftArrow: false,
        rightArrow: false,
        pageDown: false,
        pageUp: false,
        home: false,
        end: false,
        return: true,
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
      const input = channel.ui;
      try {
        ui.choose('key');
        await ui.until('With my search key');
        ui.choose('save');
        await ui.until('Review key change');
        if (recovery) expect(JSON.stringify(ui.step().state.content)).toContain('separate key');
        ui.confirm();
        await vi.waitFor(() => expect(input.getSnapshot().kind).toBe('password'));
        input.shown(input.getSnapshot());
        now += 2000;
        input.paste(key);
        input.input('', { ...submit, return: false, escape: true });
        await ui.until('With my search key');
        expect(ui.closed).not.toHaveBeenCalled();
        expect(keys.size).toBe(0);
        ui.escape();
        await ui.until('Project');
        ui.escape();
        await ui.until('Tasks');
        ui.escape();
        await ui.until('Permissions');
        await vi.waitFor(() =>
          expect(ui.rows().all.join()).toContain(
            recovery ? 'Search · Needs review' : 'Search · Unavailable',
          ),
        );
        expect(ui.rows().highlighted).toBe('web');
        ui.key('w');
        await ui.until('Tasks');
        ui.key('s');
        await ui.until('Project');
        ui.choose('key');
        await ui.until('With my search key');
        ui.choose('save');
        await ui.until('Review key change');
        ui.confirm();
        await vi.waitFor(() => expect(input.getSnapshot().kind).toBe('password'));
        input.shown(input.getSnapshot());
        now += 2000;
        expect(input.getSnapshot().display).toBe('');
        expect(input.paste('a'.repeat(1025))).toBe(true);
        expect(input.getSnapshot().display).toBe('');
        input.input('', { ...submit, return: false, backspace: true });
        input.paste(key);
        expect(JSON.stringify(input.getSnapshot())).not.toContain(key);
        now += 2000;
        input.input('\r', submit);
        await ui.until('With my search key');
        expect(ui.closed).not.toHaveBeenCalled();
        expect(keys.size).toBe(2);
        expect(projectSearch(context).state).toBe(recovery ? 'review_required' : 'off');
        ui.choose('test');
        await ui.until('Review test');
        const preview = JSON.stringify(ui.step().state.content);
        expect(preview).toContain('TypeScript documentation');
        expect(preview).toContain('may use search credits');
        expect(preview).not.toContain(key);
        ui.escape();
        await ui.until('With my search key');
        ui.choose('use');
        await ui.until('Use in this project');
        expect(JSON.stringify(ui.step().state.content)).toContain('Auto can spend');
        expect(JSON.stringify(ui.step().state.content)).toContain(
          'No per-turn search cap by default',
        );
        expect(JSON.stringify(ui.step().state.content)).toContain('/settings limits');
        ui.confirm();
        await ui.until('Project');
        expect(projectSearch(context).value?.route).toBe('exa-api');
        expect(ui.rows().highlighted).toBe('key');
        ui.choose('details');
        await ui.until('Details');
        const info = JSON.stringify(ui.step().state.content);
        expect(info).toContain('Exa API');
        expect(info).toContain('charged');
        expect(info).not.toContain('twice via MCP');
        ui.escape();
        await ui.until('Project');
        ui.choose('key');
        await ui.until('With my search key');
        ui.choose('remove');
        await ui.until('Review key change');
        expect(JSON.stringify(ui.step().state.content)).toContain('selections - 1');
        ui.confirm();
        await ui.until('With my search key');
        expect(keys.size).toBe(1);
        expect(connect).not.toHaveBeenCalled();
        ui.choose('save');
        await ui.until('Review key change');
        ui.confirm();
        await vi.waitFor(() => expect(input.getSnapshot().kind).toBe('password'));
        input.shown(input.getSnapshot());
        now += 2000;
        input.paste(key);
        input.input('c', { ...submit, return: false, ctrl: true });
        await vi.waitFor(() => expect(input.getSnapshot().active).toBe(false));
        await new Promise((resolve) => setImmediate(resolve));
        expect(ui.host.getSnapshot().frame).toBeUndefined();
        expect(ui.closed).toHaveBeenCalledTimes(surface === 'home' ? 1 : 0);
        expect(keys.size).toBe(1);
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'reviews each boundary independently from %s',
    async (surface) => {
      const ui = await open(surface);
      try {
        expect(ui.rows().highlighted).toBe('guide');
        for (const renderer of ['alt', 'inline'] as const)
          expect(ui.screen(renderer)).toContain('Without an account');
        ui.enter();
        await ui.until('Save connection');
        expect(readMcpRegistrations(context)).toHaveLength(0);
        ui.confirm();
        await ui.until('Check available tools');
        expect(connect).not.toHaveBeenCalled();
        expect(readMcpRegistrations(context)).toHaveLength(1);
        ui.confirm();
        await ui.until('Use in this project');
        for (const renderer of ['alt', 'inline'] as const) {
          const screen = ui.screen(renderer);
          expect(screen).toContain('Space');
          expect(screen).toContain('web_search_exa');
          expect(screen).toContain('3 input fields, 2 required');
          expect(screen).toContain('1 unavailable or outside scope');
          expect(screen).not.toContain('untrusted server copy');
        }
        expect(connect).toHaveBeenCalledTimes(1);
        expect(ui.rows().all[0]).toContain('[ ]');
        ui.choose('review');
        expect(ui.step().spec.name).toBe('Use in this project');
        ui.key('', { home: true });
        ui.key(' ');
        expect(ui.rows().all[0]).toContain('[x]');
        ui.choose('review');
        await ui.until('Review Search');
        const report = JSON.stringify(ui.step().state.content);
        expect(report).toContain('3 input fields, 2 required');
        expect(report).toContain('1 unavailable or outside scope');
        expect(report).not.toContain('untrusted server copy');
        expect(JSON.stringify(ui.step().state.content)).toContain('Approved\\\\u0020model');
        expect(projectSearch(context).state).toBe('off');
        ui.confirm();
        await ui.until('Use in Auto');
        expect(connect).toHaveBeenCalledTimes(2);
        expect(read().selected).toBe(true);
        expect(auto().state).toBe('off');
        expect(ui.rows().all[0]).toContain('[ ]');
        ui.enter();
        ui.choose('review');
        await ui.until('Allow in Auto');
        ui.confirm();
        await ui.until('Project');
        const { namespacedId } = await import('@relavium/mcp');
        // Only this unrelated general server is live during a switch.
        const alias = namespacedId('exa-search_web', 'search_exa');
        expect(alias).toBe('mcp_exa-search_web_search_exa');
        const revision = projectSearch(context).version;
        const status = (
          mode: 'plan' | 'auto' | 'ask',
          inRegistry: boolean,
          autoAccepted = true,
          connected: string | null = revision,
        ) =>
          readGuidedSetup(
            context,
            { assertAdmitting: accept },
            {
              ...policy,
              ...(connected === null ? {} : { guidedVersion: () => connected }),
              chat: (id) => ({
                mode,
                toolModel: true,
                inRegistry: inRegistry && id === alias,
                autoAccepted,
              }),
            },
          ).readiness;
        expect(status('plan', true)).toBe('plan');
        expect(status('ask', false)).toBe('refresh');
        expect(status('ask', true, true, null)).toBe('refresh');
        expect(status('ask', true, true, 'old')).toBe('refresh');
        expect(status('ask', true)).toBe('ready');
        expect(status('auto', true, false)).toBe('auto-blocked');
        expect(status('auto', true)).toBe('ready');
        expect(auto().value?.ids).toEqual(['mcp_exa-search_web_search_exa']);
        ui.choose('off');
        await ui.until('Turn off search');
        ui.confirm();
        await ui.until('Project');
        expect(projectSearch(context).state).toBe('off');
        expect(auto().state).toBe('approved');
        ui.choose('guide');
        await ui.until('Use in this project');
        ui.enter();
        ui.choose('review');
        expect(JSON.stringify(ui.step().state.content)).toContain('Resume the existing Auto');
        ui.confirm();
        await ui.until('Project');
        expect(read().selected).toBe(true);
        expect(connect).toHaveBeenCalledTimes(2);
        ui.choose('stop');
        await ui.until('Stop Auto');
        ui.confirm();
        await ui.until('Project');
        expect(auto().state).toBe('off');
        expect(read().selected).toBe(true);
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['removed', 'replaced', 'removed before /mcp'] as const)(
    'does not focus another registration when the Search connection was %s',
    async (change) => {
      read().save?.().publish();
      registration
        .prepareMcpRegistrationReview(context, {
          action: 'add',
          name: 'other',
          transport: 'http',
          target: 'https://other.example/mcp',
        })
        .publish();
      const ui = await open();
      try {
        if (change === 'removed before /mcp') {
          ui.choose('manage');
          await ui.until('MCP permissions');
        }
        const selection = { namespace: name, source: 'operator' };
        registration
          .prepareMcpRegistrationReview(context, { action: 'remove', selection })
          .publish();
        if (change === 'replaced') read().save?.().publish();
        ui.choose('manage');
        await ui.until(change === 'removed before /mcp' ? 'MCP servers' : 'MCP permissions');
        expect(ui.screen('alt')).toContain('Search connection changed');
        expect(ui.screen('alt')).toContain('Esc');
        expect(ui.screen('alt')).not.toContain('other');
        ui.escape();
        if (change === 'removed before /mcp') {
          await ui.until('MCP permissions');
          expect(ui.screen('alt')).not.toContain('other');
          ui.escape();
        }
        await ui.until('Project');
        expect(connect).not.toHaveBeenCalled();
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['standalone-chat', 'home-chat', 'home'] as const)(
    'restores the Search row after details and connection management from %s',
    async (surface) => {
      read().save?.().publish();
      const ui = await open(surface);
      try {
        ui.choose('manage');
        await ui.until('MCP permissions');
        ui.escape();
        await ui.until('Project');
        expect(ui.rows().highlighted).toBe('manage');
        ui.enter();
        await ui.until('MCP permissions');
        ui.choose('manage');
        await ui.until('MCP servers');
        ui.escape();
        await ui.until('MCP permissions');
        ui.escape();
        await ui.until('Project');
        expect(ui.rows().highlighted).toBe('manage');
        ui.choose('details');
        await ui.until('Details');
        ui.escape();
        await ui.until('Project');
        expect(ui.rows().highlighted).toBe('details');
        ui.choose('manage');
        await ui.until('MCP permissions');
        writeFileSync(join(context.home, '.relavium', 'config.toml'), '');
        ui.escape();
        await ui.until('Project');
        expect(ui.rows().highlighted).toBe('guide');
        expect(ui.screen('alt')).not.toContain('Manage connection');
        ui.escape();
        await ui.until('Tasks');
        expect(ui.rows().highlighted).toBe('search');
        expect(connect).not.toHaveBeenCalled();
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['home-chat', 'standalone-chat'] as const)(
    'refreshes only on demand in %s, keeping the model and mode',
    async (surface) => {
      const ui = await open(surface);
      try {
        expect(ui.models.switched).toHaveLength(0);
        ui.choose('refresh-tools');
        expect(ui.models.switched).toHaveLength(0);
        ui.enter();
        expect(ui.host.getSnapshot().frame).toBeUndefined();
        expect(ui.models.switched).toEqual([
          {
            modelId: ui.models.member.current(),
            provider: 'anthropic',
            refreshTools: 'ask',
            reasoningEffort: 'medium',
          },
        ]);
        expect(connect).not.toHaveBeenCalled();
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['home-chat', 'standalone-chat'] as const)(
    'refreshes other approved tools even when Search is off in Auto in %s',
    async (surface) => {
      const auto = { configured: true };
      const ui = await open(surface, true, auto);
      try {
        expect(JSON.stringify(ui.step().state.content)).toContain('Other approved servers');
        ui.escape();
        await ui.until('Tasks');
        ui.escape();
        await ui.until('Permissions');
        for (const renderer of ['alt', 'inline'] as const)
          expect(ui.screen(renderer)).toContain('Refresh tools');
        auto.configured = false;
        ui.key('t');
        ui.enter();
        expect(ui.models.switched).toMatchObject([{ refreshTools: 'auto' }]);
        expect(connect).not.toHaveBeenCalled();
      } finally {
        ui.host.dispose();
      }
    },
  );
  it('opens project page settings directly from the known URL shortcut', async () => {
    const ui = await open('home', true, undefined, false, undefined, true);
    try {
      ui.choose('link');
      await ui.until('Read pages');
      ui.escape();
      await ui.until('Tasks');
      expect(ui.rows().highlighted).toBe('pages');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      ui.host.dispose();
    }
  });
  it('keeps an unavailable profile closed, still offers domain management and returns to the right row', async () => {
    const ui = await open('home', false);
    try {
      ui.enter();
      await ui.until('Details');
      expect(JSON.stringify(ui.step().state.content)).toContain('default config');
      ui.escape();
      await ui.until('Project');
      ui.choose('link');
      await ui.until('Tasks');
      expect(ui.rows().highlighted).toBe('pages');
      expect(ui.screen('inline')).toContain('Use the default configuration');
      ui.choose('domains');
      await ui.until('Domains');
      expect(ui.rows().all.join(' ')).toContain('Use host from HTTPS link');
      ui.key('s');
      await ui.until('Project');
      ui.escape();
      await ui.until('Tasks');
      expect(ui.rows().highlighted).toBe('search');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      ui.host.dispose();
    }
  });
  it('keeps the completed save and stops before discovery', async () => {
    const ui = await open();
    try {
      ui.enter();
      await ui.until('Save connection');
      ui.confirm();
      await ui.until('Check available tools');
      ui.escape();
      await ui.until('Project');
      expect(ui.screen('alt')).toContain('Finish setup');
      expect(ui.screen('inline')).toContain('Manage connection');
      ui.enter();
      await ui.until('Check available tools');
      ui.confirm();
      ui.escape();
      await ui.until('Project');
      expect(connect).not.toHaveBeenCalled();
      expect(inspectMcpAttachment(context, name, 'project')).toBeUndefined();
    } finally {
      ui.host.dispose();
    }
  });
  it('requires a fresh check after failure and allows skipping Auto', async () => {
    read().save?.().publish();
    connect.mockRejectedValueOnce(new Error('private detail'));
    const ui = await open();
    try {
      ui.enter();
      await ui.until('Check available tools');
      ui.confirm();
      await ui.until('Needs review');
      expect(ui.screen('alt')).toContain('Connection saved');
      expect(ui.screen('inline')).not.toContain('private detail');
      ui.enter();
      await ui.until('Check available tools');
      expect(connect).toHaveBeenCalledTimes(1);
      vi.spyOn(discoveryCache, 'mcpDiscoveryInvalidation').mockReturnValue(() => false);
      ui.confirm();
      await ui.until('Use in this project');
      for (const renderer of ['alt', 'inline'] as const)
        expect(ui.screen(renderer)).toContain('Older MCP check may appear elsewhere. Test again.');
      ui.enter();
      ui.choose('review');
      ui.confirm();
      await ui.until('Use in Auto');
      ui.choose('skip');
      await ui.until('Project');
      expect(read().selected).toBe(true);
      expect(auto().state).toBe('off');
      expect(ui.screen('inline')).toContain('Off in Auto');
    } finally {
      ui.host.dispose();
    }
  });
  it('does not select an attachment after a failed second publication', async () => {
    read().save?.().publish();
    const signal = new AbortController().signal;
    const review = await read().checkTools?.();
    if (!review) throw new Error('no check');
    const use = await review.discover(signal);
    vi.spyOn(local, 'replacePermission').mockImplementationOnce(() => {
      throw new Error('interrupted');
    });
    await expect(use.publish(signal)).rejects.toThrow();
    expect(inspectMcpAttachment(context, name, 'project')?.state).toBe('approved');
    expect(read().selected).toBe(false);
    expect(auto().state).toBe('off');
    const resume = read().reuse?.();
    if (!resume) throw new Error('missing review');
    await resume.publish(signal);
    expect(read().selected).toBe(true);
    expect(connect).toHaveBeenCalledTimes(2);
  });
  it('refuses stale recipients and permission to use Auto after a switch', async () => {
    read().save?.().publish();
    const signal = new AbortController().signal;
    const review = await read().checkTools?.();
    if (!review) throw new Error('no check');
    const use = await review.discover(signal);
    const original = policy.recipients();
    vi.spyOn(policy, 'recipients').mockReturnValueOnce({ ...original, proof: 'a'.repeat(64) });
    await expect(use.publish(signal)).rejects.toThrow();
    expect(connect).toHaveBeenCalledTimes(1);
    await use.publish(signal);
    const current = read();
    const approval = current.auto?.();
    if (!approval || !current.offReview) throw new Error('missing decisions');
    current.offReview.publish();
    expect(() => approval.publish()).toThrow();
    expect(auto().state).toBe('off');
  });
  it.each([false, true])(
    'discloses completed restrictions after a late registration failure with Auto %s',
    async (auto) => {
      const prepare = registration.prepareMcpRegistrationReview;
      vi.spyOn(registration, 'prepareMcpRegistrationReview').mockImplementationOnce((...args) => ({
        ...prepare(...args),
        publish() {
          throw new McpRegistrationRestrictedError(
            context.home,
            'suspended',
            new Error('private'),
            auto,
          );
        },
      }));
      const ui = await open();
      try {
        ui.enter();
        await ui.until('Save connection');
        expect(JSON.stringify(ui.step().state.content)).toContain('scrollback');
        ui.confirm();
        await ui.until('Needs review');
        for (const renderer of ['alt', 'inline'] as const) {
          const screen = ui.screen(renderer);
          expect(screen).toContain('suspended');
          expect(screen).toContain('/mcp');
          if (auto) expect(screen).toContain('Auto off');
          expect(screen).not.toContain('private');
        }
        expect(connect).not.toHaveBeenCalled();
      } finally {
        ui.host.dispose();
      }
    },
  );
  it('reports the durable attachment on interrupt during cleanup before selection', async () => {
    read().save?.().publish();
    const ui = await open();
    let finish = () => {};
    const cleanup = new Promise<void>((resolve) => {
      finish = resolve;
    });
    try {
      ui.enter();
      await ui.until('Check available tools');
      ui.confirm();
      await ui.until('Use in this project');
      ui.enter();
      ui.choose('review');
      const close = vi.fn(() => cleanup);
      connect.mockResolvedValueOnce({
        capability: { call: () => Promise.reject(new Error('unexpected invocation')) },
        toolDefs: [],
        skipped: [],
        toolIdsByServer: new Map(),
        childPids: [],
        readDiscovery: () => live,
        close,
      });
      ui.confirm();
      await vi.waitFor(() => expect(close).toHaveBeenCalled());
      expect(inspectMcpAttachment(context, name, 'project')?.state).toBe('approved');
      ui.key('c', { ctrl: true });
      expect(ui.host.getSnapshot().frame).toBeUndefined();
      expect(ui.notifications.getSnapshot().current?.text).toContain('Attachment saved');
      finish();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(projectSearch(context).state).toBe('off');
    } finally {
      finish();
      ui.host.dispose();
    }
  });
  it('offers a local reload rather than discovery after attachment commits', async () => {
    read().save?.().publish();
    const ui = await open();
    try {
      ui.enter();
      await ui.until('Check available tools');
      ui.confirm();
      await ui.until('Use in this project');
      ui.enter();
      ui.choose('review');
      vi.spyOn(local, 'replacePermission').mockImplementationOnce(() => {
        throw new Error('interrupted');
      });
      ui.confirm();
      await ui.until('Needs review');
      expect(ui.rows().highlighted).toBe('retry');
      expect(ui.screen('inline')).toContain('Attachment saved');
      ui.enter();
      await ui.until('Project');
      expect(ui.screen('alt')).toContain('Saved · inactive');
      expect(connect).toHaveBeenCalledTimes(2);
    } finally {
      ui.host.dispose();
    }
  });
  it('keeps stop and management local when a recipient or profile is unavailable', async () => {
    read().save?.().publish();
    const signal = new AbortController().signal;
    const review = await read().checkTools?.();
    if (!review) throw new Error('no check');
    await (await review.discover(signal)).publish(signal);
    const original = policy.recipients();
    const stale = read().auto?.();
    if (!stale) throw new Error('no auto');
    const recipients = vi.spyOn(policy, 'recipients');
    recipients.mockReturnValueOnce({ ...original, labels: [] });
    expect(() => stale.publish()).toThrow();
    expect(auto().state).toBe('off');
    read().auto?.().publish();
    expect(auto().state).toBe('approved');
    const unavailable = (): never => {
      throw new Error('unavailable');
    };
    recipients.mockImplementationOnce(unavailable).mockReturnValueOnce({ ...original, labels: [] });
    for (let i = 0; i < 3; i++) {
      if (i === 2) vi.spyOn(policy.profiles, 'current').mockImplementationOnce(unavailable);
      const next = read();
      expect(next.selected).toBe(false);
      expect(next.allowed).toBeFalsy();
      expect(next.manage).toBeDefined();
      expect(next.stops).toHaveLength(1);
      if (i === 2) next.stops?.[0]?.publish();
    }
    expect(auto().state).toBe('off');
  });
  it('refuses the stale check when another editor removes the connection', async () => {
    read().save?.().publish();
    const ui = await open();
    try {
      ui.enter();
      await ui.until('Check available tools');
      registration
        .prepareMcpRegistrationReview(context, {
          action: 'remove',
          selection: { namespace: name, source: 'operator' },
        })
        .publish();
      ui.confirm();
      await ui.until('Needs review');
      expect(ui.screen('inline')).not.toContain('Connection saved');
      expect(ui.rows().highlighted).toBe('retry');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      ui.host.dispose();
    }
  });
  it('does not shadow the existing project choice with an operator attachment', async () => {
    read().save?.().publish();
    const signal = new AbortController().signal;
    const check = await read().checkTools?.();
    if (!check) throw new Error('no review');
    await (await check.discover(signal)).publish(signal);
    read().auto?.().publish();
    const [row] = readMcpRegistrations(context);
    if (!row) throw new Error('missing registration');
    const target = prepareNetworkAttachmentTarget(
      context,
      row,
      'operator',
      policy.profiles,
      'tools',
    );
    if (!target) throw new Error('no general target');
    approveMcpAttachment(target, live, ['mcp_exa-search_other'], undefined, accept);
    expect(read().selected).toBe(true);
    expect(read().allowed).toBe(true);
    read().stops?.[0]?.publish();
    expect(auto().state).toBe('off');
  });
  const aliases = [
    'https://mcp.exa.ai/mcp',
    'https://mcp.exa.ai:443/mcp',
    'https://MCP.exa.ai/mcp',
    'https://mcp.exa.ai/mcp?',
  ];
  it.each(aliases)('avoids a duplicate attachment at %s', (target) => {
    registration
      .prepareMcpRegistrationReview(context, {
        action: 'add',
        name: 'team',
        transport: 'http',
        target,
      })
      .publish();
    const [row] = readMcpRegistrations(context);
    if (!row) throw new Error('missing row');
    const general = prepareNetworkAttachmentTarget(
      context,
      row,
      'project',
      policy.profiles,
      'tools',
    );
    if (!general) throw new Error('no target');
    const previous = read().manage;
    if (target === 'https://mcp.exa.ai/mcp') expect(previous?.isSearchCurrent?.()).toBe(true);
    approveMcpAttachment(general, live, ['mcp_team_web_search_exa'], undefined, accept);
    if (target === 'https://mcp.exa.ai/mcp') expect(previous?.isSearchCurrent?.()).toBe(false);
    expect(read().reason).toContain('/mcp');
    const conflict = read();
    expect(conflict).not.toHaveProperty('save');
    expect(conflict).not.toHaveProperty('checkTools');
  });
  it('explains an early confirmation and leaves the connection unsaved', async () => {
    const ui = await open();
    try {
      ui.enter();
      await ui.until('Save connection');
      for (let i = 0; i < 28; i++) ui.key('', DOWN);
      ui.enter();
      ui.host.shown(ui.host.getSnapshot());
      ui.press('y', { ctrl: true });
      await ui.until('Project');
      expect(ui.notifications.getSnapshot().current?.text).toContain('Not confirmed');
      expect(readMcpRegistrations(context)).toEqual([]);
    } finally {
      ui.host.dispose();
    }
  });
  it.each(['first', 'final'])(
    'distinguishes an incompatible listing on the %s check',
    async (stage) => {
      read().save?.().publish();
      const ui = await open();
      try {
        ui.enter();
        await ui.until('Check available tools');
        if (stage === 'final') {
          ui.confirm();
          await ui.until('Use in this project');
          ui.enter();
          ui.choose('review');
        }
        const changed: McpDiscovery = {
          ...live,
          tools: [
            {
              name: 'web_search_exa',
              inputSchema: { type: 'object', properties: { changed: { type: 'string' } } },
            },
          ],
        };
        connect.mockResolvedValueOnce({
          capability: { call: () => Promise.reject(new Error('unexpected invocation')) },
          toolDefs: [],
          skipped: [],
          toolIdsByServer: new Map(),
          childPids: [],
          readDiscovery: () => changed,
          close: () => Promise.resolve(),
        });
        ui.confirm();
        await ui.until('Needs review');
        for (const renderer of ['alt', 'inline'] as const)
          expect(ui.screen(renderer)).toContain('No compatible search tool');
        expect(projectSearch(context).state).toBe('off');
        expect(read().saved).toBe(true);
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each([name, 'custom-exa'])(
    'recovers the project Auto stop for %s without a TOML entry',
    async (registered) => {
      registration
        .prepareMcpRegistrationReview(context, {
          action: 'add',
          name: registered,
          transport: 'http',
          target: 'https://mcp.exa.ai/mcp',
        })
        .publish();
      const signal = new AbortController().signal;
      const check = await read().checkTools?.();
      if (!check) throw new Error('no review');
      await (await check.discover(signal)).publish(signal);
      read().auto?.().publish();
      const stale = read().stops?.[0];
      expect(stale).toBeDefined();
      writeFileSync(join(context.home, '.relavium', 'config.toml'), '');
      const other = join(context.home, 'second');
      mkdirSync(other);
      expect(
        readGuidedSetup({ ...context, cwd: other }, { assertAdmitting: accept }, policy).stops,
      ).toEqual([]);
      const ui = await open();
      try {
        ui.choose('off');
        await ui.until('Turn off search');
        ui.confirm();
        await ui.until('Project');
        expect(() => stale?.publish()).toThrow();
        expect(networkAutoPermission(context, registered, 'project').state).toBe('approved');
        ui.choose('stop');
        await ui.until('Stop Auto');
        expect(JSON.stringify(ui.step().state.content)).toContain(registered);
        ui.confirm();
        await ui.until('Project');
        expect(networkAutoPermission(context, registered, 'project').state).toBe('off');
        expect(read().stops).toEqual([]);
        expect(readMcpRegistrations(context)).toHaveLength(0);
        expect(connect).toHaveBeenCalledTimes(2);
      } finally {
        ui.host.dispose();
      }
    },
  );
  const setupAuto = async (registrationName = name) => {
    read().save?.().publish();
    const signal = new AbortController().signal;
    const check = await read().checkTools?.();
    if (!check) throw new Error('no check');
    await (await check.discover(signal)).publish(signal);
    read().auto?.().publish();
    expect(networkAutoPermission(context, registrationName, 'project').state).toBe('approved');
  };
  const selectKeyed = async () => {
    const { keyedBinding, searchAccount } = await import('../web/keyed-account.js');
    const keys = new Map<string, string>();
    const profile = {
      current: () => true,
      noninteractive: () => true,
      egress: offlineWebEgress(),
      keychain: () => ({
        get: (id: string) => keys.get(id) ?? null,
        set: (id: string, value: string) => {
          keys.set(id, value);
        },
        delete: (id: string) => keys.delete(id),
      }),
    };
    searchAccount(context.home, profile).change('save', accept, 'masked-synthetic-value');
    const source = keyedBinding(context.home, profile);
    if (!source) throw new Error('No test binding.');
    prepareSearchChoice(context, projectSearch(context).version, {
      source,
      recipients: policy.recipients(),
    }).publish(accept);
    return profile;
  };
  it.each(['home-chat', 'standalone-chat'] as const)(
    'offers Ask independently of MCP refresh in authored Plan chats on %s',
    async (surface) => {
      const authored = fakeModeMember({ current: 'plan' });
      const profile = await selectKeyed();
      const ui = await open(surface, true, undefined, false, {
        channel: createNativePromptChannel(),
        profile,
        authored,
      });
      try {
        expect(JSON.stringify(ui.step().state.content)).toContain('Switch to Ask');
        ui.choose('ask');
        await ui.until('Project');
        expect(authored.applied).toEqual(['ask']);
        const ready = JSON.stringify(ui.step().state.content);
        expect(ready).toContain('Search ready');
        expect(ready).not.toContain('refresh-tools');
        expect(profile.egress.openConnection).not.toHaveBeenCalled();
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['public', 'keyed', 'off'] as const)(
    'can review the saved attachment again after switching to %s',
    async (route) => {
      await setupAuto();
      const keyed =
        route === 'keyed'
          ? { channel: createNativePromptChannel(), profile: await selectKeyed() }
          : undefined;
      const ui = await open('home-chat', true, undefined, false, keyed, false, true);
      try {
        if (route === 'public') {
          ui.choose('guide');
          await ui.until('Use account-free Search');
          expect(JSON.stringify(ui.step().state.content)).toContain('Auto decision stays saved');
          ui.confirm();
          await ui.until('Project');
          expect(projectSearch(context).value?.route).toBe('exa-public');
        } else if (route === 'off') {
          ui.choose('off');
          await ui.until('Turn off search');
          ui.confirm();
          await ui.until('Project');
        }
        expect(ui.rows().all.join(' ')).toContain('Manage connection');
        expect(ui.rows().all.join(' ')).toContain('Stop');
        expect(auto().state).toBe('approved');
        ui.choose('saved-guide');
        await ui.until('Use in this project');
        ui.enter();
        ui.choose('review');
        expect(JSON.stringify(ui.step().state.content)).toContain(
          'Resume the existing Auto approval',
        );
        ui.confirm();
        await ui.until('Project');
        expect(projectSearch(context).value?.route).toBe('exa-mcp');
        expect(connect).toHaveBeenCalledTimes(2);
      } finally {
        ui.host.dispose();
      }
    },
  );
  it('explains how to read a public URL from Search without turning off page access', async () => {
    const ui = await open('home', true, undefined, false, undefined, true, true);
    try {
      ui.choose('link');
      await ui.until('Read pages');
      expect(JSON.stringify(ui.step().state.content)).toContain('Paste an HTTPS URL in chat');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      ui.host.dispose();
    }
  });
  it('distinguishes stopping a saved MCP Auto grant from stopping active keyed Search', async () => {
    await setupAuto();
    const profile = await selectKeyed();
    const ui = await open('home-chat', true, undefined, false, {
      channel: createNativePromptChannel(),
      profile,
    });
    try {
      expect(JSON.stringify(ui.step().state.content)).toContain('Stop MCP Search in Auto');
      ui.choose('stop');
      await ui.until('Stop Auto');
      expect(JSON.stringify(ui.step().state.content)).toContain('Exa API stays selected');
      ui.confirm();
      await ui.until('Project');
      expect(projectSearch(context).value?.route).toBe('exa-api');
      expect(auto().state).toBe('off');
    } finally {
      ui.host.dispose();
    }
  });
  it.each(['home-chat', 'standalone-chat'] as const)(
    'directs a text-only model to /models and keeps the off switch in %s',
    async (surface) => {
      await setupAuto();
      const ui = await open(surface, true, undefined, true);
      try {
        for (const renderer of ['alt', 'inline'] as const)
          expect(ui.screen(renderer)).toContain('/models');
        expect(JSON.stringify(ui.step().state.content)).not.toContain('refresh-tools');
        ui.choose('off');
        await ui.until('Turn off search');
        ui.confirm();
        await ui.until('Project');
        expect(projectSearch(context).state).toBe('off');
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(['standalone-chat', 'home-chat', 'home'] as const)(
    'preserves both withdrawal actions after a failed refresh from %s',
    async (surface) => {
      await setupAuto();
      const ui = await open(surface);
      try {
        ui.escape();
        await ui.until('Tasks');
        mkdirSync(join(context.cwd, '.relavium'), { recursive: true });
        writeFileSync(join(context.cwd, '.relavium', 'project.toml'), 'invalid [');
        ui.key('r');
        await ui.until('Tasks');
        expect(ui.screen('alt')).toContain('Cannot verify');
        expect(ui.screen('inline')).toContain('Search the web');
        ui.key('s');
        await ui.until('Project');
        ui.choose('off');
        await ui.until('Turn off search');
        ui.confirm();
        await ui.until('Project');
        ui.choose('stop');
        await ui.until('Stop Auto');
        ui.confirm();
        await ui.until('Project');
        expect(projectSearch(context).state).toBe('off');
        expect(auto().state).toBe('off');
        expect(connect).toHaveBeenCalledTimes(2);
      } finally {
        ui.host.dispose();
      }
    },
  );
  it.each(aliases)(
    'keeps the conflicting tool withdrawable but inactive in MCP management at %s',
    async (target) => {
      await setupAuto();
      registration
        .prepareMcpRegistrationReview(context, {
          action: 'add',
          name: 'second',
          transport: 'http',
          target,
        })
        .publish();
      const view = await readMcpManagementView(context, {}, policy);
      const item = view.registrations.find((row) => row.namespace === name);
      expect(item?.attachments[0]).toMatchObject({
        state: 'review_required',
        activeToolIds: [],
        auto: { state: 'review_required' },
      });
      expect(read().selected).toBe(false);
      read().stops?.[0]?.publish();
      expect(auto().state).toBe('off');
    },
  );
  it('names global registration effects here and counts other projects without disclosing paths', async () => {
    await setupAuto();
    const away = join(context.home, 'private-other-project');
    mkdirSync(away);
    const other = () =>
      readGuidedSetup({ ...context, cwd: away }, { assertAdmitting: accept }, policy);
    const check = await other().checkTools?.();
    if (!check) throw new Error('no review');
    const signal = new AbortController().signal;
    await (await check.discover(signal)).publish(signal);
    other().auto?.().publish();
    writeFileSync(join(context.home, '.relavium', 'config.toml'), '');
    const save = read().save?.();
    if (!save) throw new Error('no proposal');
    const text = save.lines.join(' ');
    expect(text).toContain('This project attachment');
    expect(text).toContain('Other projects affected: 1');
    expect(text).toContain('Other project attachment');
    expect(text).toContain('Auto will stop');
    expect(text).not.toContain(away);
    other().stops?.[0]?.publish();
    expect(() => save.publish()).toThrow();
    expect(auto().state).toBe('approved');
    expect(readMcpRegistrations(context)).toEqual([]);
  });
  it('keeps withdrawal available without TOML when the independent Search marker cannot be read', async () => {
    await setupAuto();
    const marker = join(
      context.home,
      '.relavium',
      'mcp-attachment-anchors-v1',
      mcpDigest([
        'chat-permission-v1',
        'destination',
        'project-search',
        mcpAttachmentProjectIdentity(context),
      ]),
    );
    const original = readFileSync(marker);
    writeFileSync(join(context.home, '.relavium', 'config.toml'), '');
    writeFileSync(marker, 'damaged');
    const recovery = read();
    expect(recovery.selected).toBe(false);
    for (const action of ['save', 'auto', 'checkTools', 'reuse'])
      expect(recovery).not.toHaveProperty(action);
    expect(recovery.offReview).toBeUndefined();
    const stale = recovery.stops?.[0];
    if (!stale) throw new Error('no withdrawal');
    writeFileSync(marker, original);
    expect(() => stale.publish()).toThrow();
    expect(auto().state).toBe('approved');
    writeFileSync(marker, 'damaged');
    const ui = await open();
    try {
      ui.choose('stop');
      await ui.until('Stop Auto');
      ui.confirm();
      await ui.until('Project');
      expect(auto().state).toBe('off');
      expect(readFileSync(marker, 'utf8')).toBe('damaged');
      expect(connect).toHaveBeenCalledTimes(2);
    } finally {
      ui.host.dispose();
    }
  });
  it('distinguishes interrupted first Auto publication from a saved inactive decision', async () => {
    read().save?.().publish();
    const signal = new AbortController().signal;
    const check = await read().checkTools?.();
    if (!check) throw new Error('no review');
    await (await check.discover(signal)).publish(signal);
    const selected = projectSearch(context).value;
    if (selected?.route !== 'exa-mcp') throw new Error('missing choice');
    writeFileSync(
      join(
        context.home,
        '.relavium',
        'mcp-attachment-anchors-v1',
        autoSubject(selected.subject).subject,
      ),
      'e'.repeat(64),
      { mode: 0o600 },
    );
    expect(auto().state).toBe('review_required');
    const ui = await open();
    try {
      for (const renderer of ['inline', 'alt'] as const) {
        const screen = ui.screen(renderer);
        expect(screen).not.toMatch(/Saved · inactive|Off in Auto/u);
        expect(screen).toMatch(/Use in Auto.*Needs review/u);
        expect(screen).toMatch(/Stop Search in Auto.*Needs review/u);
      }
      ui.choose('off');
      await ui.until('Turn off search');
      expect(ui.screen('alt')).not.toContain('decision stays saved');
      expect(ui.screen('alt')).toContain('Auto needs review');
      ui.confirm();
      await ui.until('Project');
      ui.choose('stop');
      await ui.until('Stop Auto');
      ui.confirm();
      await ui.until('Project');
      expect(auto().state).toBe('off');
    } finally {
      ui.host.dispose();
    }
  });
  it('lets a project switch off with an unreadable Auto marker but rechecks a repaired marker', async () => {
    await setupAuto();
    const selected = projectSearch(context).value;
    if (selected?.route !== 'exa-mcp') throw new Error('missing choice');
    const marker = join(
      context.home,
      '.relavium',
      'mcp-attachment-anchors-v1',
      autoSubject(selected.subject).subject,
    );
    const initial = readFileSync(marker);
    writeFileSync(marker, 'damaged');
    chmodSync(marker, 0o644);
    const stale = read().offReview;
    if (!stale) throw new Error('no withdrawal');
    writeFileSync(marker, initial);
    chmodSync(marker, 0o600);
    expect(() => stale.publish()).toThrow();
    expect(read().selected).toBe(true);
    writeFileSync(marker, 'damaged');
    chmodSync(marker, 0o644);
    const ui = await open();
    try {
      expect(ui.screen('inline')).toContain('Cannot read Auto permissions');
      ui.choose('off');
      await ui.until('Turn off search');
      expect(ui.screen('alt')).toContain('Auto status unknown');
      ui.confirm();
      await ui.until('Project');
      expect(projectSearch(context).state).toBe('off');
      expect(readFileSync(marker, 'utf8')).toBe('damaged');
      writeFileSync(marker, initial);
      chmodSync(marker, 0o600);
      expect(auto().state).toBe('approved');
      expect(read().selected).toBe(false);
    } finally {
      ui.host.dispose();
    }
  });
  it('keeps other withdrawals visible when only one independent Auto marker is unreadable', async () => {
    await setupAuto();
    const selected = projectSearch(context).value;
    if (selected?.route !== 'exa-mcp') throw new Error('missing choice');
    writeFileSync(join(context.home, '.relavium', 'config.toml'), '');
    registration
      .prepareMcpRegistrationReview(context, {
        action: 'add',
        name: 'other',
        transport: 'http',
        target: 'https://mcp.exa.ai/mcp',
      })
      .publish();
    await setupAuto('other');
    expect(read().stops).toHaveLength(2);
    chmodSync(
      join(
        context.home,
        '.relavium',
        'mcp-attachment-anchors-v1',
        autoSubject(selected.subject).subject,
      ),
      0o644,
    );
    const next = read();
    expect(next.autoUnknown).toBe(true);
    expect(next.stops).toHaveLength(1);
    next.stops?.[0]?.publish();
    expect(networkAutoPermission(context, 'other', 'project').state).toBe('off');
  });
  it.each([
    ['save', 'Connection saved'],
    ['select', 'Search selection saved'],
    ['reuse', 'Search selection saved'],
    ['off', 'Search turned off'],
    ['stop', 'Search Auto stopped'],
    ['auto', 'Auto saved'],
  ] as const)('keeps the committed %s outcome when local reload fails', async (action, outcome) => {
    if (action === 'off' || action === 'stop' || action === 'auto') await setupAuto();
    if (action === 'reuse') {
      await setupAuto();
      read().offReview?.publish();
    }
    if (action === 'auto') read().stops?.[0]?.publish();
    if (action === 'select') read().save?.().publish();
    const ui = await open();
    try {
      if (action === 'off' || action === 'stop') {
        ui.choose(action);
        await ui.until(action === 'off' ? 'Turn off search' : 'Stop Auto');
      } else {
        ui.enter();
        if (action === 'save') await ui.until('Save connection');
        else {
          if (action === 'select') {
            await ui.until('Check available tools');
            ui.confirm();
          }
          await ui.until(action === 'auto' ? 'Use in Auto' : 'Use in this project');
          ui.enter();
          ui.choose('review');
        }
      }
      vi.spyOn(setup, 'readGuidedSetup').mockImplementationOnce(() => {
        throw new Error('private reload failure');
      });
      ui.confirm();
      await ui.until('Needs review');
      for (const renderer of ['alt', 'inline'] as const) {
        const screen = ui.screen(renderer);
        expect(screen).toContain(outcome);
        expect(screen).toContain('Refresh failed.');
        expect(screen).toContain('Reload Search settings');
        expect(screen).not.toMatch(/unconfirmed|private reload/iu);
      }
      ui.enter();
      await ui.until('Project');
      if (action === 'save') expect(read().saved).toBe(true);
      if (action === 'select' || action === 'reuse') expect(read().selected).toBe(true);
      if (action === 'off') expect(projectSearch(context).state).toBe('off');
      if (action === 'stop' || action === 'auto')
        expect(auto().state).toBe(action === 'stop' ? 'off' : 'approved');
    } finally {
      ui.host.dispose();
    }
  });
  it('rejects a changed project choice before the second listing', async () => {
    const first = read();
    first.save?.().publish();
    const signal = new AbortController().signal;
    const review = await read().checkTools?.();
    if (!review) throw new Error('no check');
    const use = await review.discover(signal);
    if (!first.version) throw new Error('missing choice version');
    prepareSearchChoice(context, first.version, {
      source: { route: 'exa-api', version: 'b'.repeat(64), current: () => true },
      recipients: policy.recipients(),
    }).publish(accept);
    await expect(use.publish(signal)).rejects.toThrow();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(projectSearch(context).value?.route).toBe('exa-api');
    expect(inspectMcpAttachment(context, name, 'project')).toBeUndefined();
  });
});
