import {
  mkdtempSync,
  realpathSync,
  rmSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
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
      'retires save feedback when another event needs a write on %s',
      async (surface) => {
        const t = open(surface);
        await t.settle();
        t.select('mode');
        await t.consent();
        controller.observe({ site: 'tool_failed' });
        await t.settle();
        t.select('save');
        await t.settle();
        expect(controller.health()).toMatchObject({ saved: 1, pending: 0 });
        expect(t.host.getSnapshot().notice).toContain('pending events in this CLI.');
        controller.observe({ site: 'tool_failed' });
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(controller.health()).toMatchObject({ saved: 1, pending: 1 });
        expect(t.host.getSnapshot().notice).toBeUndefined();
        t.host.dispose();
      },
    );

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
        controller.observe({ site: 'tool_failed', delivery: 'not_sent' });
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
        expect(t.rows().all.filter((row) => row.includes('#1'))).toHaveLength(1);
        t.select('e0');
        t.select('incident');
        await t.settle();
        expect(copies.length).toBe(1);
        expect(copies[0]).toContain('Delivery not sent');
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
    it('reviews a local reset, allows cancellation and reconnects saved logs while Off', async () => {
      const t = open();
      await t.settle();
      t.select('mode');
      await t.consent();
      controller.observe({ site: 'tool_failed' });
      t.select('mode');
      await t.settle();
      const settings = join(home, '.relavium', 'diagnose-control', 'settings.json');
      writeFileSync(settings, 'damaged');
      t.esc();
      await t.settle();
      expect(t.rows().all).toHaveLength(1);
      t.select('repair');
      await t.settle();
      t.esc();
      await t.settle();
      expect(readFileSync(settings, 'utf8')).toBe('damaged');
      t.select('repair');
      await t.consent();
      expect(controller.health().active).toBe(false);
      t.esc();
      await t.settle();
      t.select('folder');
      t.select('reset');
      await t.consent();
      t.select('logs');
      await t.settle();
      t.select('l0');
      await t.settle();
      expect(t.rows().all.some((row) => row.includes('#1'))).toBe(true);
      expect(controller.health().active).toBe(false);
      t.host.dispose();
    });
    it('refreshes a revision learned during Save before accepting Stop', async () => {
      const t = open();
      await t.settle();
      t.select('mode');
      await t.consent();
      const peer = new DiagnosticService(service.native, home);
      try {
        controller.observe({ site: 'tool_failed' });
        const read = peer.run({ kind: 'state' });
        if (read.kind !== 'view' || !read.state.active) throw new Error('missing authority');
        const { settings, revision } = read.state;
        const review = peer.run({
          kind: 'prepare',
          change: 'change',
          revision,
          settings: { ...settings, interval: 30 },
        });
        if (review.kind !== 'review') throw new Error('no review');
        expect(peer.run({ kind: 'confirm', ticket: review.ticket }).kind).toBe('view');
        t.select('save');
        await t.settle();
        expect(controller.health()).toMatchObject({ saved: 1, pending: 0 });
        expect(t.rows().all).toContain('Write every 30 seconds');
        if (t.rows().highlighted !== 'mode') t.key('', { upArrow: true });
        t.select('mode');
        await t.settle();
        const result = peer.run({ kind: 'state' });
        expect(result.kind === 'view' && result.state.active).toBeNull();
      } finally {
        t.host.dispose();
        peer.close();
      }
    });

    it.each([false, true])(
      'tracks another command while a child page is open=%s',
      async (nested) => {
        const t = open();
        await t.settle();
        t.select('mode');
        await t.consent();
        const peer = new DiagnosticService(service.native, home);
        try {
          const read = peer.run({ kind: 'state' });
          if (read.kind !== 'view' || !read.state.active) throw new Error('missing authority');
          const { settings, revision, active } = read.state;
          if (nested) {
            t.select('folder');
            expect(
              peer.run({ kind: 'stop', generation: active.generation, revision: active.revision })
                .kind,
            ).toBe('stopped');
            await vi.waitFor(() => expect(controller.health().active).toBe(false), {
              timeout: 3000,
            });
            t.esc();
            await t.settle();
            expect(t.rows().all[0]).toBe('Diagnose mode Off');
          } else {
            const review = peer.run({
              kind: 'prepare',
              change: 'change',
              revision,
              settings: { ...settings, interval: 30 },
            });
            if (review.kind !== 'review') throw new Error('no review');
            expect(peer.run({ kind: 'confirm', ticket: review.ticket }).kind).toBe('view');
            await vi.waitFor(() => expect(t.rows().all).toContain('Write every 30 seconds'), {
              timeout: 3000,
            });
            t.select('mode');
            await t.settle();
            const result = peer.run({ kind: 'state' });
            expect(result.kind === 'view' && result.state.active).toBeNull();
          }
        } finally {
          peer.close();
        }
      },
    );
    it('reports prior loss when a peer replaces the generation and this CLI stops the new recording', async () => {
      const t = open();
      await t.settle();
      t.select('mode');
      await t.consent();
      controller.observe({ site: 'tool_failed' });
      const peer = new DiagnosticService(service.native, home);
      try {
        const read = peer.run({ kind: 'state' });
        if (read.kind !== 'view' || !read.state.active) throw Error('inactive');
        const { settings, revision } = read.state;
        const review = peer.run({
          kind: 'prepare',
          change: 'change',
          revision,
          settings: { ...settings, minutes: 60 },
        });
        if (review.kind !== 'review') throw Error('missing review');
        expect(peer.run({ kind: 'confirm', ticket: review.ticket }).kind).toBe('view');
        await vi.waitFor(() => expect(t.rows().all[0]).toContain('On for new commands'), {
          timeout: 3000,
        });
        expect(controller.health()).toMatchObject({ active: false, discarded: 1 });
        const view = t.step().state.content;
        if (view.kind !== 'list') throw Error('missing overview');
        expect(view.lead).toContain('1 lost');
        t.select('mode');
        await t.settle();
        const receipt = t.step().state.content;
        if (receipt.kind !== 'report') throw Error('missing receipt');
        expect(receipt.lines).toContain('Previous · 0 saved · 0 pending · 1 lost');
      } finally {
        peer.close();
      }
    });
    it.each([0, 1])(
      'requires a separate review to switch an inaccessible destination with %i pending',
      async (pending) => {
        const t = open();
        await t.settle();
        t.select('mode');
        await t.consent();
        for (let i = 0; i < 260; i++) controller.observe({ site: 'runtime_warning' });
        expect(await controller.save()).toBe(true);
        const { saved, lost } = controller.health();
        expect(lost.warn).toBeGreaterThan(0);
        expect(saved + lost.warn).toBe(260);
        const before = service.run({ kind: 'state' });
        if (before.kind !== 'view' || !before.state.active) throw new Error('inactive');
        renameSync(before.state.settings.folder, join(home, 'away'));
        if (pending) controller.observe({ site: 'tool_failed' });
        await t.settle();
        t.select('folder');
        t.select('edit');
        t.host.paste(home);
        t.enter();
        await t.consent();
        const review = t.step().state.content;
        if (review.kind !== 'report') throw new Error('missing follow-up review');
        const summary = review.lines.join(' ');
        expect(summary).not.toContain('All events were saved');
        expect(summary).toContain(String(saved) + ' saved');
        expect(summary).toContain(String(lost.warn) + ' lost');
        expect(summary).toContain(String(pending) + ' pending');
        expect(review.lines.join(' ')).toContain(
          pending ? 'Discard 1' : 'could not be marked closed',
        );
        await t.consent();
        const after = service.run({ kind: 'state' });
        if (after.kind !== 'view' || !after.state.active) throw new Error('inactive');
        expect(after.state.settings.folder).toBe(join(home, '.relavium-diagnostics'));
        expect(after.state.active.until).toBe(before.state.active.until);
        const receipt = t.step().state.content;
        if (receipt.kind !== 'report') throw Error('missing previous recording receipt');
        expect(receipt.lines.join(' ')).toContain(
          String(lost.warn + controller.previousHealth().discarded) + ' lost',
        );
        expect(controller.previousHealth().discarded + controller.previousHealth().uncertain).toBe(
          pending,
        );
      },
    );
    it.each(['timeout', 'busy'] as const)(
      'preserves the selection on a transient %s poll and retries',
      async (reason) => {
        const t = open();
        await t.settle();
        t.key('', DOWN);
        expect(t.rows().highlighted).toBe('folder');
        const request = vi
          .spyOn(controller, 'request')
          .mockResolvedValueOnce({ kind: 'failed', reason });
        await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1), { timeout: 3000 });
        await t.settle();
        expect(t.rows().highlighted).toBe('folder');
        await vi.waitFor(() => expect(request.mock.calls.length).toBeGreaterThan(1), {
          timeout: 3000,
        });
        expect(t.rows().highlighted).toBe('folder');
        t.esc();
      },
    );
    it('refreshes an open nonparticipant and rechecks on return from a child without joining', async () => {
      const t = open();
      await t.settle();
      const peer = new DiagnosticService(service.native, home);
      try {
        const before = peer.run({ kind: 'state' });
        if (before.kind !== 'view') throw Error('missing snapshot');
        const review = peer.run({
          kind: 'prepare',
          change: 'start',
          settings: before.state.settings,
          revision: before.state.revision,
        });
        if (review.kind !== 'review') throw Error('missing review');
        const after = peer.run({ kind: 'confirm', ticket: review.ticket });
        if (after.kind !== 'view' || !after.state.active) throw Error('inactive');
        await vi.waitFor(() => expect(t.rows().all[0]).toContain('On for new commands'), {
          timeout: 3000,
        });
        expect(controller.health().active).toBe(false);
        t.select('folder');
        const { generation, revision } = after.state.active;
        expect(peer.run({ kind: 'stop', generation, revision }).kind).toBe('stopped');
        t.esc();
        await t.settle();
        expect(t.rows().all[0]).toBe('Diagnose mode Off');
        expect(controller.health().active).toBe(false);
        t.esc();
      } finally {
        peer.close();
      }
    });
    it('supports the advertised custom interval keys and reviews the chosen seconds', async () => {
      const t = open();
      await t.settle();
      t.select('interval');
      t.select('custom');
      expect(t.step().state.filter).toBe('10');
      t.key('', { upArrow: true });
      expect(t.step().state.filter).toBe('11');
      t.key('', { pageUp: true });
      expect(t.step().state.filter).toBe('21');
      t.key('', { home: true });
      expect(t.step().state.filter).toBe('1');
      t.key('', { end: true });
      expect(t.step().state.filter).toBe('300');
      t.enter();
      await t.settle();
      const view = t.step().state.content;
      if (view.kind !== 'report') throw Error('missing review');
      expect(view.lines.join(' ')).toContain('Write every 300 seconds');
    });
    it('shows unconfirmed closure separately after saving then losing the destination', async () => {
      const t = open();
      await t.settle();
      t.select('mode');
      await t.consent();
      controller.observe({ site: 'tool_failed' });
      expect(await controller.save()).toBe(true);
      renameSync(join(home, '.relavium', 'diagnostics'), join(home, 'away'));
      t.select('mode');
      await t.settle();
      const view = t.step().state.content;
      if (view.kind !== 'report') throw Error('missing receipt');
      expect(view.lines.join(' ')).toContain('recording end is unconfirmed');
      expect(controller.status()).toBe('Diagnostics incomplete');
    });
    it('starts a new incident at a single event and a new preference at its own current value', async () => {
      const t = open();
      await t.settle();
      t.select('interval');
      expect(t.rows().highlighted).toBe('10');
      t.esc();
      t.key('', { upArrow: true });
      t.select('folder');
      expect(t.rows().highlighted).toBe('edit');
      t.esc();
      t.key('', { upArrow: true });
      t.select('mode');
      await t.consent();
      controller.observe({ site: 'tool_failed' });
      controller.observe({ site: 'worker_failed' });
      expect(await controller.save()).toBe(true);
      await t.settle();
      t.select('logs');
      await t.settle();
      t.select('l0');
      await t.settle();
      t.select('e0');
      t.key('', DOWN);
      expect(t.rows().highlighted).toBe('window');
      t.esc();
      t.select('e1');
      expect(t.rows().highlighted).toBe('incident');
      t.enter();
      await t.settle();
      expect(copies).toHaveLength(1);
    });
    it.each(['resize', 'enter'])(
      'never publishes a reviewed change after a second %s',
      async (action) => {
        const t = open();
        await t.settle();
        t.select('mode');
        await t.settle();
        t.enter();
        expect(t.step().state.chordArmed).toBe(true);
        if (action === 'resize') t.host.resized(100, 35);
        else t.enter();
        await t.settle();
        expect(t.step().state.chordArmed).not.toBe(true);
        expect(JSON.stringify(t.step().state.content)).not.toContain('selection changed');
        t.key('y', { ctrl: true });
        await t.settle();
        expect(controller.health().active).toBe(false);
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
      t.host.paste('aa\tbb');
      t.host.paste('aa\nbb');
      t.host.paste('aa\n\n');
      expect(t.step().state.filter ?? '').toBe('');
      t.host.paste('relative');
      t.enter();
      await t.settle();
      expect(t.step().state.filter).toBe('relative');
      t.esc();
      t.select('edit');
      t.host.paste(parent + '\r\n');
      expect(t.step().state.filter).toBe(parent);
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
