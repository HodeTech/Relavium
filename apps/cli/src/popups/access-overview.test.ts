import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ConfinementAvailability } from '../engine/tool-host/confinement/state.js';
import { loadChatConfig } from '../config/load.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { ApprovalCache } from '../chat/chat-mode.js';
import { createPermissionsPort } from '../permissions/chat-permissions.js';
import { offlineWebEgress } from '../web/offline-egress.test-support.js';
import { projectSearch } from '../web/project-search.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openSettings, type SettingsSurface } from './settings-port.js';
import { settingsRig, DOWN, ENTER, ESC } from './settings.test-support.js';
import { currentStep } from './popup-reducer.js';

function harness(project = 'Atlas', unreadable = false, confinement?: ConfinementAvailability) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'access-')));
  const cwd = join(home, project);
  mkdirSync(cwd);
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const egress = offlineWebEgress();
  const get = vi.fn(() => null);
  const current = () => true;
  const open = async (
    surface: SettingsSurface,
    placement: 'overlay' | 'replace',
    command: 'operator' | 'permissions',
    direct = false,
    closed?: () => void,
  ) => {
    const rig = settingsRig(placement);
    onTestFinished(() => rig.host.dispose());
    const session = new ApprovalCache();
    const runtime = createStartingModeRuntime(loadChatConfig({ home, cwd }), true);
    const refresh = vi.fn(runtime.refreshHttp.bind(runtime));
    const operator = createOperatorSettingsPort(
      { ...runtime, refreshHttp: refresh },
      cwd,
      { configPath: undefined },
      () => {},
      undefined,
      {
        network: {
          profiles: {
            current,
            enabled: current,
            publicWeb: true,
            guidedSchema: 'a'.repeat(64),
            pages: { current, egress },
            keyed: {
              current,
              egress,
              noninteractive: current,
              keychain: () => ({ get, set: vi.fn(), delete: vi.fn() }),
            },
          },
          recipients: () => ({ labels: ['Atlas model'], proof: 'c'.repeat(64), current }),
          tty: { isTTY: true },
        },
      },
    );
    const save = vi.spyOn(operator, 'prepare');
    const homeSurface = surface === 'home';
    const permissions = createPermissionsPort(
      {
        session: homeSurface ? undefined : session,
        decisions: {
          recent: () => {
            if (unreadable) throw new Error('private');
            return { rows: [], total: 0 };
          },
          dropped: 0,
        },
      },
      homeSurface ? 'project' : 'chat',
    );
    const announce = vi.fn();
    const owner = new AbortController();
    await openSettings({
      host: rig.host,
      command,
      ...(closed ? { closed } : {}),
      origin: homeSurface ? 'home' : 'chat',
      ...(direct ? { section: 'web' } : {}),
      port: {
        workOwner: { signal: owner.signal, enter: (op) => op(), failure: vi.fn() },
        surface,
        announce,
        operator,
        permissions: { port: permissions, ...(confinement ? { confinement } : {}) },
      },
    });
    const key = (input: string, event: Parameters<typeof rig.press>[1] = {}) => {
      rig.settle();
      rig.press(input, event);
    };
    const choose = (id: string) => {
      key('', { home: true });
      for (let left = rig.rows().all.length; left > 0 && rig.rows().highlighted !== id; left--)
        key('', DOWN);
      expect(rig.rows().highlighted).toBe(id);
      key('', ENTER);
    };
    const screen = () => {
      const frame = rig.host.getSnapshot().frame;
      return frame ? currentStep(frame) : undefined;
    };
    const until = async (name: string) =>
      vi.waitFor(() => {
        expect(screen()?.spec.name).toBe(name);
        expect(screen()?.state.content.kind).not.toBe('loading');
      });
    const confirm = () => {
      for (let i = 0; i < 18; i++) key('', DOWN);
      key('', ENTER);
      key('y', { ctrl: true });
    };
    return {
      ...rig,
      key,
      choose,
      screen,
      until,
      save,
      refresh,
      announce,
      session,
      permissions,
      owner,
      web: operator.web,
      confirm,
    };
  };
  return { open, home, cwd, get, egress };
}

it.each(['overlay', 'replace'] as const)(
  'returns from masked key entry to a fresh account page in Permissions (%s)',
  async (placement) => {
    const ui = await harness().open('home-chat', placement, 'permissions');
    const web = ui.web;
    const source = web?.search;
    if (!web || !source) throw new Error('No Search source');
    const save = vi.fn((_origin: string, signal: AbortSignal) => {
      expect(signal).toBe(ui.owner.signal);
      // The native prompt requires the whole stack, including Permissions, to leave.
      expect(ui.host.getSnapshot().open).toBe(false);
      return Promise.resolve('Key saved.');
    });
    web.search = async (signal) => ({
      ...(await source(signal)),
      keyed: {
        status: save.mock.calls.length ? 'Saved for account' : 'No key yet',
        tag: 'Uses credits',
        lines: [],
        actions: [{ id: 'save', label: 'Save key', lines: ['Review key'], run: save }],
      },
    });
    ui.choose('web');
    await ui.until('Tasks');
    ui.choose('search');
    await ui.until('Project');
    ui.choose('key');
    await ui.until('With my search key');
    expect(ui.screen()?.state.content).toMatchObject({ lead: 'No key yet' });
    ui.choose('save');
    await ui.until('Review key change');
    ui.confirm();
    await ui.until('With my search key');
    expect(save).toHaveBeenCalledOnce();
    expect(ui.screen()?.state.content).toMatchObject({ lead: 'Saved for account' });
    expect(ui.announce).toHaveBeenCalledWith('Key saved.');
  },
);

it('reloads isolation from live state without trusting a previous answer', async () => {
  const detect = vi
    .fn<ConfinementAvailability['detect']>()
    .mockResolvedValueOnce({ kind: 'off' })
    .mockResolvedValue({ kind: 'unavailable', reason: 'current-project-grant-required' });
  const ui = await harness('Atlas', false, {
    peek: () => ({ kind: 'active', mechanism: 'seatbelt', version: 'fixture' }),
    detect,
  }).open('home', 'overlay', 'permissions');
  const tag = () => {
    const content = ui.screen()?.state.content;
    return content?.kind === 'list'
      ? content.rows.find((row) => row.id === 'auto')?.tag
      : undefined;
  };
  await vi.waitFor(() => expect(tag()).toBe('off'));
  ui.choose('reload');
  await vi.waitFor(() => expect(tag()).toBe('unavailable'));
  expect(detect).toHaveBeenCalledTimes(2);
});

it('shows a project name with spaces and Unicode separately from the exact review path', async () => {
  const ui = await harness('Atlas 東京').open('home', 'overlay', 'operator', true);
  await ui.until('Tasks');
  expect(ui.screen()?.state.content).toMatchObject({ lead: 'Project · Atlas 東京' });
});

it.each(['home', 'home-chat', 'standalone-chat'] as const)(
  'restores the filtered Settings anchor and direct caller without a preferences edit on %s',
  async (surface) => {
    const f = harness();
    for (const placement of ['overlay', 'replace'] as const) {
      const ui = await f.open(surface, placement, 'operator');
      for (const term of ['page', 'fetch', 'domain', 'internet', 'search', 'web']) {
        ui.key('/');
        ui.settle();
        ui.host.paste(term);
        expect(ui.rows().highlighted).toBe('web');
        ui.key('', ENTER);
        await ui.until('Tasks');
        expect(ui.rows().all.join()).toContain('Available on request');
        ui.choose('pages');
        await ui.until('Read pages');
        ui.key('', ESC);
        await ui.until('Tasks');
        expect(ui.rows().highlighted).toBe('pages');
        ui.key('', ESC);
        await ui.until('Search');
        expect(ui.screen()?.state.filter).toBe(term);
        expect(ui.rows().highlighted).toBe('web');
        ui.key('', ESC);
        ui.key('', ESC);
      }
      expect(ui.save).not.toHaveBeenCalled();
      const direct = await f.open(surface, placement, 'operator', true);
      await direct.until('Tasks');
      direct.key('', ESC);
      expect(direct.host.getSnapshot().open).toBe(false);
    }
    expect(f.get).not.toHaveBeenCalled();
    expect(f.egress.resolveHost).not.toHaveBeenCalled();
  },
);

it.skipIf(process.platform === 'win32')(
  'rejects a stale Search save across terminals while the command store is unavailable',
  async () => {
    const f = harness();
    const a = await f.open('standalone-chat', 'replace', 'operator', true);
    const b = await f.open('home', 'overlay', 'permissions');
    vi.spyOn(b.permissions, 'load').mockImplementation(() => {
      throw new Error('offline');
    });
    b.choose('reload');
    b.choose('web');
    for (const ui of [a, b]) {
      await ui.until('Tasks');
      ui.choose('search');
      await ui.until('Project');
      ui.choose('off');
      await ui.until('Turn off search');
    }
    b.confirm();
    await b.until('Project');
    const off = projectSearch(f);
    expect(off.value?.route).toBe('disabled');
    a.confirm();
    await a.until('Needs review');
    expect(projectSearch(f).version).toBe(off.version);
    b.key('', ESC);
    await b.until('Tasks');
    expect(b.rows().all.join()).toContain('Off');
    b.key('', ESC);
    await b.until('Permissions');
    await vi.waitFor(() => expect(b.rows().all.join()).toContain('Search · Off'));
    expect(b.rows().highlighted).toBe('web');
    expect(f.get).not.toHaveBeenCalled();
    expect(f.egress.openConnection).not.toHaveBeenCalled();
  },
);

it('inspects the whole approval and rechecks the exact generation on guarded Enter', async () => {
  const f = harness();
  const ui = await f.open('home-chat', 'overlay', 'permissions');
  const argv = ['echo', 'word '.repeat(90) + 'last'];
  ui.session.rememberAlwaysCommand(argv);
  ui.choose('commands');
  await ui.until('Permissions');
  ui.key('', ENTER);
  expect(ui.screen()?.spec.name).toBe('Approval');
  expect(JSON.stringify(ui.screen()?.state.content)).toContain('last');
  for (let i = 0; i < 20; i++) ui.key('', DOWN);
  ui.key('d');
  expect(ui.screen()?.spec.name).toBe('Withdraw');
  ui.session.forgetCommandApproval(argv);
  ui.session.rememberAlwaysCommand(argv);
  ui.key('', ENTER);
  expect(ui.session.isAlwaysCommand(argv)).toBe(true);
  expect(ui.announce.mock.calls[0]?.[0]).toContain('Not withdrawn');
});

it('uses the same Web tasks without mutating HTTP generations and returns from device settings', async () => {
  const f = harness();
  const ui = await f.open('home-chat', 'overlay', 'permissions');
  ui.key('w');
  await ui.until('Tasks');
  ui.choose('manage');
  await ui.until('Tasks');
  expect(ui.rows().all.join()).not.toContain('Manage Web');
  ui.key('', ESC);
  await ui.until('Tasks');
  expect(ui.rows().highlighted).toBe('manage');
  ui.key('', ESC);
  await ui.until('Permissions');
  for (const [id, title] of [
    ['auto', 'Auto & safeguards · safeguards'],
    ['context', 'Context & memory · context'],
  ] as const) {
    ui.choose(id);
    await ui.until(title);
    ui.key('', ESC);
    await ui.until('Permissions');
    expect(ui.rows().highlighted).toBe(id);
  }
  expect(ui.refresh).not.toHaveBeenCalled();
  expect(ui.save).not.toHaveBeenCalled();
  expect(f.get).not.toHaveBeenCalled();
  expect(f.egress.openConnection).not.toHaveBeenCalled();
});

it.each(['overlay', 'replace'] as const)(
  'keeps a bare command alive across Settings replacements in %s',
  async (placement) => {
    const f = harness();
    const closed = vi.fn();
    const ui = await f.open('home', placement, 'permissions', false, closed);
    for (const [id, title] of [
      ['context', 'Context & memory · context'],
      ['auto', 'Auto & safeguards · safeguards'],
    ] as const) {
      ui.choose(id);
      await ui.until(title);
      expect(closed).not.toHaveBeenCalled();
      ui.key('', ESC);
      await ui.until('Permissions');
      expect(ui.rows().highlighted).toBe(id);
      expect(closed).not.toHaveBeenCalled();
    }
    ui.key('', ESC);
    expect(closed).toHaveBeenCalledTimes(1);
  },
);

it('separates unavailable decision history from an empty history', async () => {
  const ui = await harness('Atlas', true).open('home-chat', 'overlay', 'permissions');
  const rows = JSON.stringify(ui.screen()?.state.content);
  expect(rows).toContain('Cannot verify');
  expect(rows).not.toContain('0 recorded');
  ui.choose('decisions');
  expect(JSON.stringify(ui.screen()?.state.content)).toContain('Cannot read recent decisions');
});

it('keeps a 64 KiB exact command withdrawable with bounded, explicit omissions', async () => {
  const ui = await harness().open('home-chat', 'overlay', 'permissions');
  const argv = ['echo', 'head-' + 'x'.repeat(65536) + '-tail'];
  ui.session.rememberAlwaysCommand(argv);
  ui.choose('commands');
  await ui.until('Permissions');
  ui.key('', ENTER);
  const report = ui.screen()?.state.content;
  if (report?.kind !== 'report') throw new Error('Missing approval');
  expect(report.lines.length).toBeLessThanOrEqual(16);
  expect(report.lines.join(' ')).toMatch(/head-.*characters omitted.*-tail/u);
  for (let i = 0; i < report.lines.length; i++) ui.key('', DOWN);
  ui.key('d');
  expect(ui.screen()?.spec.name).toBe('Withdraw');
  ui.key('', ENTER);
  expect(ui.session.isAlwaysCommand(argv)).toBe(false);
});
