import { mkdtempSync, realpathSync, rmSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagnosticController } from '../diagnostics/controller.js';
import { DiagnosticService } from '../diagnostics/service.js';
import { diagnosticNative } from '../diagnostics/native.js';
import { reportText } from '../diagnostics/report.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { settingsRig, ENTER, DOWN, ESC } from './settings.test-support.js';
import { currentStep } from './popup-reducer.js';
import { routePopupLine } from './popup-route.js';
import { warning, folder } from './diagnostics-view.js';
import type { SettingsPort } from './settings-port.js';

describe.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'Settings / Diagnostics',
  () => {
    let home: string;
    let service: DiagnosticService;
    let controller: DiagnosticController;
    let copies: string[] = [];
    beforeEach(async () => {
      copies = [];
      home = mkdtempSync(join(realpathSync(tmpdir()), 'local-settings-'));
      service = new DiagnosticService(await diagnosticNative(), home);
      controller = new DiagnosticController(() => ({
        close: () => Promise.resolve(service.close()),
        send: (input) => {
          const reply = service.run(input);
          if (reply.kind === 'preview') copies.push(reportText(reply.output));
          return Promise.resolve(reply);
        },
      }));
    });
    afterEach(async () => {
      await controller.drain();
      service.close();
      rmSync(home, { recursive: true, force: true });
    });
    function open(surface: SettingsPort['surface'] = 'home', direct = true) {
      const ui = settingsRig();
      const start = createStartingModeRuntime(loadResolvedConfig({ cwd: home, home }), true);
      const operator = createOperatorSettingsPort(start, home, { configPath: undefined }, () => {});
      const load = vi.fn(operator.load);
      const port = {
        ...operator,
        load,
        diagnostics: () => Promise.resolve({ controller, home, format: reportText }),
      };
      const settings: SettingsPort = { operator: port, surface, announce: vi.fn() };
      const request = {
        port: settings,
        host: ui.host,
        origin: surface === 'home' ? ('home' as const) : ('chat' as const),
        command: 'operator' as const,
        section: direct ? ('diagnostics' as const) : undefined,
      };
      expect(openOperatorSettings(request, port).opened).toBe(true);
      const step = () => {
        const frame = ui.host.getSnapshot().frame;
        if (!frame) throw new Error('no frame');
        return currentStep(frame);
      };
      const key = (input: string, event: Parameters<typeof ui.press>[1] = {}) => {
        ui.settle();
        ui.press(input, event);
      };
      const enter = () => key('', ENTER);
      const esc = () => key('', ESC);
      const settle = async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        ui.settle();
      };
      const select = (id: string) => {
        for (let n = 0; n < 64 && ui.rows().highlighted !== id; n++) key('', DOWN);
        expect(ui.rows().highlighted).toBe(id);
        enter();
      };
      async function consent() {
        await settle();
        const current = step().state.content;
        if (current.kind !== 'report') throw new Error('missing disclosure');
        expect(current.safetyNotice).toBe(warning);
        for (let i = 0; i < current.lines.length; i += 10) key('', { pageDown: true });
        enter();
        expect(step().state.chordArmed).toBe(true);
        key('y', { ctrl: true });
        await settle();
      }
      return { ...ui, step, load, settings, key, esc, enter, settle, select, consent };
    }

    it.each(['home', 'home-chat', 'standalone-chat'] as const)(
      'guards start, save, stop and private support copy on %s',
      async (surface) => {
        const t = open(surface);
        await t.settle();
        expect(t.load).not.toHaveBeenCalled();
        expect(
          routePopupLine('/settings diagnostics', { settings: t.settings, doctor: false }),
        ).toEqual({ kind: 'operator-settings', section: 'diagnostics' });
        expect(
          routePopupLine('/settings diagnostics on', { settings: t.settings, doctor: false }),
        ).toBeUndefined();
        expect(t.rows().all[0]).toBe('Diagnose mode Off');
        expect(controller.health().active).toBe(false);
        t.select('mode');
        await t.consent();
        expect(controller.health().active).toBe(true);
        controller.observe({ site: 'tool_failed', delivery: 'unknown' });
        await t.settle();
        t.select('save');
        await t.settle();
        expect(controller.health()).toMatchObject({ active: true, saved: 1, pending: 0 });
        t.key('', { upArrow: true });
        t.select('mode');
        await t.settle();
        expect(controller.health().active).toBe(false);
        expect(t.step().state.content.safetyNotice).toBe(warning);
        t.esc();
        await t.settle();
        t.select('logs');
        await t.settle();
        t.select('l0');
        await t.settle();
        t.select('latest');
        t.select('incident');
        await t.settle();
        expect(copies.length).toBe(1);
        t.enter();
        expect(t.step().state.chordArmed).not.toBe(true);
        await t.consent();
        const directory = join(home, '.relavium', 'diagnostics');
        const names = readdirSync(directory);
        const file = names.find((name) => name.endsWith('.txt'));
        if (!file) throw new Error('missing report');
        expect(readFileSync(join(directory, file), 'utf8') === copies[0]).toBe(true);
        expect(t.step().state.content.safetyNotice).toBe(warning);
        t.esc();
        t.select('logs');
        await t.settle();
        t.select('l0');
        await t.settle();
        t.select('remove');
        await t.consent();
        expect(readdirSync(directory).some((name) => name.endsWith('.jsonl'))).toBe(false);
        expect(readFileSync(join(directory, file), 'utf8') === copies[0]).toBe(true);
        t.esc();
        t.select('logs');
        await t.settle();
        t.select('r0');
        await t.consent();
        expect(readdirSync(directory).some((name) => name.endsWith('.txt'))).toBe(false);
        expect(t.load).not.toHaveBeenCalled();
      },
    );
    it('rejects an incomplete review, pasted answers and stale settings', async () => {
      const t = open();
      await t.settle();
      t.host.bindPageRows(() => 5);
      t.select('mode');
      await t.settle();
      t.enter();
      t.key('y', { ctrl: true });
      expect(controller.health().active).toBe(false);
      t.esc();
      await t.settle();
      t.host.bindPageRows(() => 17);
      t.select('mode');
      await t.settle();
      t.enter();
      expect(t.step().state.chordArmed).toBe(true);
      t.host.paste('\u0019');
      expect(controller.health().active).toBe(false);
      await t.settle();
      if (t.step().spec.name !== 'Diagnostics') t.esc();
      t.select('mode');
      await t.settle();
      const peer = new DiagnosticService(service.native, home);
      try {
        const current = peer.run({ kind: 'state' });
        if (current.kind !== 'view') throw new Error('no state');
        const changed = peer.run({
          kind: 'prepare',
          change: 'preferences',
          revision: current.state.revision,
          settings: { ...current.state.settings, interval: 30 },
        });
        if (changed.kind !== 'review') throw new Error('no change');
        expect(peer.run({ kind: 'confirm', ticket: changed.ticket }).kind).toBe('view');
      } finally {
        peer.close();
      }
      await t.consent();
      expect(controller.health().active).toBe(false);
      t.esc();
      await t.settle();
      expect(t.rows().all).toContain('Write every 30 seconds');
    });
    it('keeps an invalid folder editable and verifies the private location without turning on', async () => {
      const t = open();
      const parent = join(home, 'long folder');
      mkdirSync(parent);
      await t.settle();
      t.select('folder');
      t.select('edit');
      t.host.paste('relative');
      t.enter();
      await t.settle();
      expect(t.step().state.filter).toBe('relative');
      t.esc();
      t.select('edit');
      t.host.paste(parent);
      t.enter();
      await t.consent();
      expect(controller.health().active).toBe(false);
      const view = service.run({ kind: 'state' });
      expect(
        view.kind === 'view' &&
          view.state.settings.folder === join(parent, '.relavium-diagnostics'),
      ).toBe(true);
      expect(readdirSync(parent)).toHaveLength(0);
    });
    it.each(['diagnose', 'support', 'warnings', 'errors', 'crashes', 'logs'])(
      'returns to the filtered %s row',
      async (query) => {
        const t = open('home', false);
        t.key('/');
        t.host.paste(query);
        expect(t.rows().highlighted).toBe('diagnostics');
        t.enter();
        await t.settle();
        t.esc();
        expect(t.rows().highlighted).toBe('diagnostics');
        expect(t.step().state.filter).toBe(query);
      },
    );
  },
);
it('expands only the local home shorthand and refuses transformed input', () => {
  expect(folder('/home', '~/logs')).toBe('/home/logs/.relavium-diagnostics');
  for (const path of ['relative', '~user/logs', '/a/../b', '/a\nb', '/a\u202eb'])
    expect(folder('/home', path)).toBeUndefined();
});
