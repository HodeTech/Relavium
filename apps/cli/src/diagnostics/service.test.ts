import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { tmpdir } from 'node:os';
import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  realpathSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { diagnosticLine } from '@relavium/shared';
import { defaults } from './authority.js';
import { DiagnosticController } from './controller.js';
import { DiagnosticService } from './service.js';
import { diagnosticNative } from './native.js';
import { evidence, reportText } from './report.js';
import { nonce, batchStamp } from './disk.js';
import { noLoss } from './schema.js';
import { frame, incoming, outgoing, readFrame, type Answer, type Request } from './protocol.js';

function matches<K extends Answer['kind']>(
  reply: Answer,
  expected: K,
): reply is Extract<Answer, { kind: K }> {
  return reply.kind === expected;
}
function line(order: number, op?: number, recovered = false) {
  const row = diagnosticLine({
    version: 1,
    product: '0.1.1',
    utc: '2026-12-19T01:00:' + String(order).padStart(2, '0') + 'Z',
    platform: 'darwin',
    node: 22,
    order,
    delivery: 'unknown',
    ...(op
      ? {
          operation: op,
          occurrence: recovered ? 2 : 1,
          attempt: recovered ? 2 : 1,
          site: recovered ? 'provider_recovered' : 'provider_limited',
        }
      : { site: 'tool_failed' }),
    ...(recovered ? { recovery: 'continued' } : {}),
  });
  if (!row) throw new Error('bad fixture');
  return row;
}
it('uses readable delivery states and avoids claiming elapsed time across a backward clock step', () => {
  const text = reportText({
    lines: [line(1).replace('unknown', 'not_sent'), line(2).replace('01:00:02', '01:00:00')],
    environment: false,
    gaps: false,
    unconfirmed: false,
    omitted: 0,
  });
  expect(text).toContain('Delivery not sent');
  expect(text).toContain('Time unknown');
});
describe.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'one-recording support',
  () => {
    let home: string;
    let service: DiagnosticService;
    const channel = nonce();
    let seq = 0;
    function send<K extends Answer['kind']>(input: Request, expected: K) {
      seq++;
      const encoded = frame(incoming, channel, seq, input);
      const next = readFrame(incoming, channel, seq, encoded);
      if (!next || next.kind === 'open') throw new Error('invalid request');
      const response = service.run(next);
      const reply = readFrame(outgoing, channel, seq, frame(outgoing, channel, seq, response));
      if (!reply || reply.kind === 'ready' || !matches(reply, expected))
        throw new Error(reply?.kind === 'failed' ? reply.reason : 'unexpected reply');
      return reply;
    }
    beforeEach(async () => {
      home = mkdtempSync(join(realpathSync(tmpdir()), 'support-'));
      service = new DiagnosticService(await diagnosticNative(), home);
    });
    afterEach(() => {
      service.close();
      rmSync(home, { recursive: true, force: true });
    });
    function session(settings = defaults(home)) {
      const initial = send({ kind: 'state' }, 'view').state;
      const proposal = send(
        { kind: 'prepare', change: 'start', settings, revision: initial.revision },
        'review',
      );
      const confirmed = send({ kind: 'confirm', ticket: proposal.ticket }, 'view').state;
      const active = confirmed.active;
      if (!active) throw new Error('inactive');
      const recording = nonce();
      const { generation } = active;
      const rows = [line(1, 230), line(2), line(3, 230, true), line(4, 91)];
      const save = {
        kind: 'save',
        generation,
        recording,
        previous: null,
        lost: noLoss(),
        rows,
      } as const;
      send({ kind: 'reserve', generation, recording }, 'reserved');
      send(save, 'saved');
      const target = { place: 0, revision: confirmed.revision };
      const items = send({ kind: 'incidents', ...target, recording, offset: 0 }, 'incidents');
      expect(items.latest === rows[3]).toBe(true);
      const selected = {
        recording,
        order: 1,
        operation: 230,
        scope: 'operation',
        environment: false,
      } as const;
      const pick = { kind: 'preview', ...target, stamp: items.stamp, selected } as const;
      return { save, pick, active, target };
    }
    function replaceWriter() {
      service.close();
      service = new DiagnosticService(service.native, home);
    }
    it('checks the destination owner before reviewing a change or sealing the current log', async () => {
      const current = controller();
      const other = join(home, 'other');
      mkdirSync(other, { mode: 0o700 });
      const folder = join(other, '.relavium-diagnostics');
      const peer = new DiagnosticService(service.native, other);
      try {
        const state = await start(current);
        const before = peer.run({ kind: 'state' });
        if (before.kind !== 'view') throw Error('missing state');
        const proposed = peer.run({
          kind: 'prepare',
          change: 'start',
          revision: before.state.revision,
          settings: { ...before.state.settings, folder },
        });
        if (proposed.kind !== 'review') throw Error('no review');
        expect(peer.run({ kind: 'confirm', ticket: proposed.ticket }).kind).toBe('view');
        const result = await current.request({
          kind: 'prepare',
          change: 'change',
          revision: state.revision,
          settings: { ...state.settings, folder },
        });
        expect(result).toEqual({ kind: 'failed', reason: 'unsafe' });
        current.observe({ site: 'storage_failed' });
        expect(await current.save()).toBe(true);
        expect(current.health()).toMatchObject({ active: true, saved: 1 });
      } finally {
        peer.close();
        await current.drain();
      }
    });
    it('refuses a second spelling of a remembered folder on a case-insensitive volume', ({
      skip,
    }) => {
      const parent = join(home, 'CustomFolder');
      mkdirSync(parent, { mode: 0o700 });
      const alias = join(home, 'customfolder');
      if (!existsSync(alias)) return skip();
      const first = send({ kind: 'state' }, 'view').state;
      const original = send(
        {
          kind: 'prepare',
          change: 'start',
          revision: first.revision,
          settings: { ...first.settings, folder: join(parent, '.relavium-diagnostics') },
        },
        'review',
      );
      const active = send({ kind: 'confirm', ticket: original.ticket }, 'view').state;
      const candidate = {
        ...active.settings,
        folder: join(alias, '.relavium-diagnostics'),
        days: 1,
      } as const;
      expect(
        send(
          { kind: 'prepare', change: 'change', revision: active.revision, settings: candidate },
          'failed',
        ).reason,
      ).toBe('changed');
      const change = send(
        { kind: 'prepare', change: 'change', revision: active.revision, settings: defaults(home) },
        'review',
      );
      const next = send({ kind: 'confirm', ticket: change.ticket }, 'view').state;
      expect(
        send(
          { kind: 'prepare', change: 'change', revision: next.revision, settings: candidate },
          'failed',
        ).reason,
      ).toBe('changed');
      expect(send({ kind: 'state' }, 'view').state.places).toHaveLength(2);
    });
    it('keeps an acknowledged empty reservation through a replacement poll and retry', () => {
      const { save, target } = session();
      replaceWriter();
      const generation = save.generation;
      const recording = nonce();
      send({ kind: 'reserve', generation, recording }, 'reserved');
      replaceWriter();
      send({ kind: 'poll', generation }, 'active');
      const batch = { ...save, recording, rows: [line(1)] };
      send(batch, 'saved');
      replaceWriter();
      send(batch, 'saved');
      expect(send({ kind: 'incidents', ...target, recording, offset: 0 }, 'incidents').count).toBe(
        1,
      );
    });
    it.each([false, true])(
      'keeps a coverage gap through reconnection, with later events %s',
      async (later) => {
        let disconnect = () => {};
        const current = new DiagnosticController((lifetime) => {
          disconnect = lifetime.lost;
          replaceWriter();
          return {
            send: (request) => Promise.resolve(service.run(request)),
            close: () => Promise.resolve(service.close()),
          };
        });
        try {
          const { revision } = await start(current);
          current.observe({ site: 'turn_failed' });
          expect(await current.save()).toBe(true);
          disconnect();
          current.observe({ site: 'runtime_warning' });
          expect(await current.save()).toBe(true);
          if (later) current.observe({ site: 'node_failed' });
          await current.drain();
          replaceWriter();
          const target = { place: 0, revision };
          const [log] = send({ kind: 'collection', ...target }, 'collection').logs;
          if (!log) throw Error('missing recording');
          expect(log.closed).toBe(true);
          const recording = log.id;
          const page = send({ kind: 'incidents', ...target, recording, offset: 0 }, 'incidents');
          expect(page.count).toBe(later ? 2 : 1);
          const selected = { order: 1, scope: 'window', recording, environment: false } as const;
          const copy = send({ kind: 'preview', ...target, selected, stamp: page.stamp }, 'preview');
          expect(reportText(copy.output)).toContain('Gaps detected');
          expect(page.gaps).toBe(true);
          expect(log.lost).toEqual({ ...noLoss(), interrupted: true });
        } finally {
          await current.drain();
        }
      },
    );
    function controller() {
      return new DiagnosticController(() => ({
        send: (input) => Promise.resolve(service.run(input)),
        close: () => Promise.resolve(service.close()),
      }));
    }
    async function start(current: DiagnosticController) {
      const initial = await current.request({ kind: 'state' });
      if (initial.kind !== 'view') throw Error('missing state');
      const review = await current.request({
        kind: 'prepare',
        change: 'start',
        revision: initial.state.revision,
        settings: { ...initial.state.settings, minutes: null },
      });
      if (review.kind !== 'review') throw Error('missing review');
      const activated = await current.request({ kind: 'confirm', ticket: review.ticket });
      if (activated.kind !== 'view' || !activated.state.active) throw Error('inactive');
      return activated.state;
    }

    it.each([
      { expired: false, fatalities: 1 },
      { expired: true, fatalities: 1 },
      { expired: false, fatalities: 2 },
    ])(
      'marks late fatal gaps within the original close budget (expired $expired, fatalities $fatalities)',
      async ({ expired, fatalities }) => {
        let finishes = 0;
        const current = new DiagnosticController(() => ({
          send: (request) => {
            const answer = service.run(request);
            if (request.kind === 'finish' && ++finishes <= fatalities)
              current.observe({ site: 'process_fatal' });
            return Promise.resolve(answer);
          },
          close: () => Promise.resolve(service.close()),
        }));
        const { revision } = await start(current);
        current.observe({ site: 'tool_failed' });
        expect(await current.save()).toBe(true);
        await current.drain({
          deadline: () => 100,
          remainingMs: () => (expired && finishes ? 0 : 100),
        });
        expect(current.health().lost.fatal).toBe(fatalities);
        expect(finishes).toBe(expired ? 1 : 2);
        expect(!!current.health().endUnconfirmed).toBe(expired || fatalities > 1);
        if (expired) return;
        const [log] = send({ kind: 'collection', place: 0, revision }, 'collection').logs;
        if (!log) throw Error('missing recording');
        expect(log).toMatchObject({ closed: true, lost: { fatal: 1 } });
        expect(
          send(
            { kind: 'incidents', place: 0, revision, recording: log.id, offset: 0 },
            'incidents',
          ),
        ).toMatchObject({ count: 1, gaps: true, unconfirmed: false });
      },
    );

    it('marks interrupted intake after a failed switch when the operator keeps the old destination', async () => {
      let refuse = true;
      let release = () => {};
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered = () => {};
      const saving = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const current = new DiagnosticController(() => ({
        send: async (input) => {
          if (input.kind === 'save' && refuse) {
            refuse = false;
            entered();
            await waiting;
            return { kind: 'failed', reason: 'quota' };
          }
          return service.run(input);
        },
        close: () => Promise.resolve(service.close()),
      }));
      try {
        const { active, revision, settings } = await start(current);
        if (!active) throw Error('inactive');
        current.observe({ site: 'tool_failed' });
        const review = await current.request({
          kind: 'prepare',
          change: 'change',
          revision,
          settings: { ...settings, minutes: 15 },
        });
        if (review.kind !== 'review') throw Error('missing review');
        const changing = current.request({ kind: 'confirm', ticket: review.ticket });
        await saving;
        current.observe({ site: 'runtime_warning' });
        release();
        expect(await changing).toEqual({ kind: 'failed', reason: 'incomplete' });
        expect(current.health().lost.interrupted).toBe(true);
        current.observe({ site: 'tool_failed' });
        expect(await current.save()).toBe(true);
        expect(
          (
            await current.request({
              kind: 'stop',
              generation: active.generation,
              revision: active.revision,
            })
          ).kind,
        ).toBe('stopped');
        replaceWriter();
        const target = { place: 0, revision: send({ kind: 'state' }, 'view').state.revision };
        const [log] = send({ kind: 'collection', ...target }, 'collection').logs;
        if (!log) throw Error('missing log');
        expect(log.closed).toBe(true);
        expect(log.lost.interrupted).toBe(true);
        const recording = log.id;
        const page = send({ kind: 'incidents', ...target, recording, offset: 0 }, 'incidents');
        expect(page.count).toBe(2);
        expect(page.gaps).toBe(true);
        const selected = { order: 1, scope: 'window', recording, environment: false } as const;
        expect(
          reportText(
            send({ kind: 'preview', ...target, selected, stamp: page.stamp }, 'preview').output,
          ),
        ).toContain('Gaps detected');
      } finally {
        release();
        await current.drain();
      }
    });
    it.each([true, false])(
      'resolves an unconfirmed end before retrying after a cancelled switch, committed %s',
      async (committed) => {
        const base = service.native;
        let interrupt = false;
        service = new DiagnosticService(
          {
            ...base,
            diagnoseCommit: (lock, op) => {
              if (!interrupt || op.name !== 'inventory.json') return base.diagnoseCommit(lock, op);
              if (committed) base.diagnoseCommit(lock, op);
              throw Error('lost reply');
            },
            diagnoseConfirm: (...args) => {
              if (interrupt) throw Error('storage unavailable');
              base.diagnoseConfirm(...args);
            },
          },
          home,
        );
        const current = controller();
        try {
          const { revision, settings } = await start(current);
          current.observe({ site: 'tool_failed' });
          expect(await current.save()).toBe(true);
          const review = await current.request({
            kind: 'prepare',
            change: 'change',
            revision,
            settings: { ...settings, minutes: 15 },
          });
          if (review.kind !== 'review') throw Error('no switch');
          interrupt = true;
          expect(await current.request({ kind: 'confirm', ticket: review.ticket })).toEqual({
            kind: 'failed',
            reason: 'incomplete',
          });
          expect(current.health().endUnconfirmed).toBe(true);
          expect((await current.request({ kind: 'state' })).kind).toBe('view');
          expect(await current.save()).toBe(false);
          interrupt = false;
          if (!committed) current.observe({ site: 'node_failed' });
          expect(await current.save()).toBe(true);
          expect(current.health().endUnconfirmed).toBeUndefined();
          current.observe({ site: 'worker_failed' });
          expect(await current.save()).toBe(true);
          await current.drain();
          const logs = send({ kind: 'collection', place: 0, revision }, 'collection').logs;
          expect(logs).toHaveLength(2);
          expect(logs.every((r) => r.closed && !r.unconfirmed)).toBe(true);
          const pages = logs.map((log) =>
            send(
              { kind: 'incidents', recording: log.id, place: 0, revision, offset: 0 },
              'incidents',
            ),
          );
          expect(pages.every((p) => !p.gaps)).toBe(true);
          expect(pages.reduce((n, p) => n + p.count, 0)).toBe(committed ? 2 : 3);
        } finally {
          await current.drain();
        }
      },
    );
    it('releases the old claim on peer withdrawal with the overview still open', async () => {
      const current = controller();
      const peer = new DiagnosticService(service.native, home);
      try {
        const { active, revision } = await start(current);
        if (!active) throw Error('missing grant');
        current.observe({ site: 'tool_failed' });
        expect(await current.save()).toBe(true);
        const live = peer.run({ kind: 'collection', place: 0, revision });
        if (live.kind !== 'collection' || !live.logs[0]) throw Error('missing log');
        const selected = { kind: 'log', item: live.logs[0].id } as const;
        expect(peer.run({ kind: 'remove', place: 0, revision, selected })).toEqual({
          kind: 'failed',
          reason: 'closed',
        });
        expect(
          peer.run({ kind: 'stop', generation: active.generation, revision: active.revision }).kind,
        ).toBe('stopped');
        const view = await current.request({ kind: 'state' });
        if (view.kind !== 'view') throw Error('missing view');
        expect(current.health()).toMatchObject({ active: false, endUnconfirmed: true });
        const scope = { place: 0, revision: view.state.revision };
        const released = peer.run({ kind: 'collection', ...scope });
        expect(released).toMatchObject({
          logs: [{ id: selected.item, closed: true, unconfirmed: true }],
        });
        expect(peer.run({ kind: 'remove', ...scope, selected }).kind).toBe('removal');
      } finally {
        peer.close();
        await current.drain();
      }
    });
    it('fences intake after unverifiable consent even when the next read succeeds', async () => {
      const current = controller();
      try {
        await start(current);
        const base = service.native;
        service = new DiagnosticService(
          {
            ...base,
            diagnoseRead: (guard, target, name, body) => {
              const entry = base.diagnoseRead(guard, target, name, body);
              return entry && name === 'consent.json'
                ? { ...entry, body: Buffer.from('bad') }
                : entry;
            },
          },
          home,
        );
        expect(await current.request({ kind: 'state' })).toEqual({
          kind: 'failed',
          reason: 'authority',
        });
        service = new DiagnosticService(base, home);
        current.observe({ site: 'tool_failed' });
        expect((await current.request({ kind: 'state' })).kind).toBe('view');
        expect(current.health()).toMatchObject({ active: false, pending: 0, paused: 'authority' });
        expect(await current.save()).toBe(false);
      } finally {
        await current.drain();
      }
    });
    it('resumes a sealed participant only after reading its unchanged generation again', async () => {
      const current = controller();
      const peer = new DiagnosticService(service.native, home);
      try {
        const { revision, settings } = await start(current);
        current.observe({ site: 'tool_failed' });
        const review = await current.request({
          kind: 'prepare',
          change: 'change',
          revision,
          settings: { ...settings, minutes: 60 },
        });
        if (review.kind !== 'review') throw Error('missing review');
        const other = peer.run({
          kind: 'prepare',
          change: 'change',
          revision,
          settings: { ...settings, interval: 20 },
        });
        if (other.kind !== 'review') throw Error('missing edit');
        expect(peer.run({ kind: 'confirm', ticket: other.ticket }).kind).toBe('view');
        expect(await current.request({ kind: 'confirm', ticket: review.ticket })).toEqual({
          kind: 'failed',
          reason: 'changed',
        });
        expect(current.health().active).toBe(false);
        expect((await current.request({ kind: 'state' })).kind).toBe('view');
        current.observe({ site: 'tool_failed' });
        expect(await current.save()).toBe(true);
        expect(current.health().saved).toBe(1);
        expect(current.previousHealth().saved).toBe(1);
      } finally {
        peer.close();
        await current.drain();
      }
    });
    it('claims a replaced writer only with the matching committed prefix, including a lost acknowledgement', () => {
      const { save, target } = session();
      replaceWriter();
      expect(send({ ...save, previous: 'a'.repeat(64), rows: [line(5)] }, 'failed').reason).toBe(
        'uncertain',
      );
      send(save, 'saved');
      replaceWriter();
      const second = { ...save, previous: batchStamp(save.rows), rows: [line(5)] };
      send(second, 'saved');
      replaceWriter();
      send(second, 'saved');
      const close = {
        kind: 'finish',
        generation: save.generation,
        recording: save.recording,
        previous: batchStamp(second.rows),
        lost: noLoss(),
      } as const;
      replaceWriter();
      expect(send({ ...close, recording: nonce() }, 'failed').reason).toBe('uncertain');
      send(close, 'finished');
      const late = { ...close, lateFatalFrom: 0, lost: { ...close.lost, fatal: 1 } };
      send(late, 'finished');
      send(late, 'finished');
      expect(send(close, 'failed').reason).toBe('uncertain');
      expect(send({ ...late, lateFatalFrom: 1, lost: noLoss() }, 'failed').reason).toBe(
        'uncertain',
      );
      expect(
        send({ ...late, lateFatalFrom: 1, lost: { ...late.lost, warn: 1, fatal: 2 } }, 'failed')
          .reason,
      ).toBe('uncertain');
      expect(send({ ...second, previous: close.previous, rows: [line(6)] }, 'failed').reason).toBe(
        'closed',
      );
      const items = send(
        { kind: 'incidents', ...target, recording: save.recording, offset: 0 },
        'incidents',
      );
      expect(items.count).toBe(5);
      expect(items.unconfirmed).toBe(false);
    });
    it.each([false, true])('pages by actual rank with missing ordinal %s', (gap) => {
      const { save, target } = session();
      const rows = Array.from({ length: 43 }, (_, i) => line(i + (gap ? 6 : 5)));
      send({ ...save, rows, previous: batchStamp(save.rows) }, 'saved');
      const page = send(
        { kind: 'incidents', ...target, recording: save.recording, offset: 32 },
        'incidents',
      );
      expect(page.gaps).toBe(gap);
      expect(page.lines).toEqual([...save.rows, ...rows].toReversed().slice(32));
    });
    it('cannot recreate a removed recording when the first acknowledgement was lost', () => {
      const { save, target } = session();
      replaceWriter();
      const removal = send(
        { kind: 'remove', ...target, selected: { kind: 'log', item: save.recording } },
        'removal',
      );
      send({ kind: 'confirm', ticket: removal.ticket }, 'removed');
      replaceWriter();
      expect(send(save, 'failed').reason).toBe('uncertain');
      expect(send({ kind: 'collection', ...target }, 'collection').logs).toHaveLength(0);
    });
    it.each([false, true])(
      'checks the same retention set before cleanup, returning to a known location %s',
      (returning) => {
        const { save, target } = session();
        replaceWriter();
        if (returning) {
          const proposal = send(
            {
              kind: 'prepare',
              change: 'change',
              revision: target.revision,
              settings: { ...defaults(home), folder: join(home, '.relavium-diagnostics'), days: 1 },
            },
            'review',
          );
          send({ kind: 'confirm', ticket: proposal.ticket }, 'view');
          target.place = 1;
        }
        const base = service.native;
        const clock = base.diagnoseClock();
        const at = {
          ...base,
          diagnoseClock: () => ({ ...clock, wall: clock.wall + 2 * 86_400_000 }),
        };
        service = new DiagnosticService(at, home);
        const view = send({ kind: 'state' }, 'view').state;
        expect(view.active).toBeNull();
        const proposal = send(
          {
            kind: 'prepare',
            revision: view.revision,
            settings: { ...view.settings, folder: defaults(home).folder, days: 1 },
            change: 'preferences',
          },
          'review',
        );
        expect(proposal.affected).toBe(1);
        const original = service;
        service = new DiagnosticService(base, home);
        const removal = send(
          {
            kind: 'remove',
            ...target,
            revision: view.revision,
            selected: { kind: 'log', item: save.recording },
          },
          'removal',
        );
        send({ kind: 'confirm', ticket: removal.ticket }, 'removed');
        service.close();
        service = original;
        expect(send({ kind: 'confirm', ticket: proposal.ticket }, 'failed').reason).toBe('changed');
      },
    );
    it.each(['settings', 'consent', 'both'] as const)(
      'repairs %s only after review and permits support operations while Off',
      (damaged) => {
        const settings = defaults(home);
        if (damaged === 'both') {
          const parent = join(home, 'custom');
          mkdirSync(parent, { mode: 0o700 });
          settings.folder = join(parent, '.relavium-diagnostics');
        }
        const { active, save, pick } = session(settings);
        send({ kind: 'stop', generation: active.generation, revision: active.revision }, 'stopped');
        const dir = join(home, '.relavium', 'diagnose-control');
        if (damaged !== 'consent') writeFileSync(join(dir, 'settings.json'), 'bad');
        if (damaged !== 'settings') writeFileSync(join(dir, 'consent.json'), 'bad');
        const before = send({ kind: 'state' }, 'view').state;
        expect(before).toMatchObject({ active: null, degraded: true, repair: damaged });
        send(
          { kind: 'prepare', change: 'start', settings: defaults(home), revision: before.revision },
          'failed',
        );
        const repair = send({ kind: 'repair', revision: before.revision }, 'repair');
        let after = send({ kind: 'confirm', ticket: repair.ticket }, 'view').state;
        expect(after.active).toBeNull();
        expect(after.degraded).toBeUndefined();
        expect(send({ kind: 'confirm', ticket: repair.ticket }, 'failed').reason).toBe('changed');
        expect(send({ kind: 'poll', generation: active.generation }, 'failed').reason).toBe(
          'withdrawn',
        );
        if (damaged !== 'consent') {
          expect(after.places).toEqual([]);
          const reconnect = send(
            {
              kind: 'prepare',
              change: 'preferences',
              settings,
              revision: after.revision,
            },
            'review',
          );
          after = send({ kind: 'confirm', ticket: reconnect.ticket }, 'view').state;
          expect(after.active).toBeNull();
        }
        expect(after.places).toEqual([settings.folder]);
        const scope = { place: 0, revision: after.revision };
        expect(send({ kind: 'collection', ...scope }, 'collection').logs).toHaveLength(1);
        const { stamp } = send(
          { kind: 'incidents', ...scope, recording: save.recording, offset: 0 },
          'incidents',
        );
        send({ ...pick, ...scope, stamp }, 'preview');
        const removal = send(
          { kind: 'remove', ...scope, selected: { kind: 'log', item: save.recording } },
          'removal',
        );
        send({ kind: 'confirm', ticket: removal.ticket }, 'removed');
        expect(send({ kind: 'collection', ...scope }, 'collection').logs).toEqual([]);
      },
    );
    it('fences previously active writers and refuses changed bytes or foreign control files during repair', () => {
      const { active } = session();
      const path = join(home, '.relavium', 'diagnose-control', 'consent.json');
      writeFileSync(path, 'bad');
      const view = send({ kind: 'state' }, 'view').state;
      expect(view).toMatchObject({ active: null, repair: 'consent' });
      expect(send({ kind: 'poll', generation: active.generation }, 'failed').reason).toBe(
        'authority',
      );
      const repair = send({ kind: 'repair', revision: view.revision }, 'repair');
      writeFileSync(path, 'new');
      expect(send({ kind: 'confirm', ticket: repair.ticket }, 'failed').reason).toBe('changed');
      expect(readFileSync(path, 'utf8')).toBe('new');
      for (const body of ['{"version":2}', '{"owner":"other"}']) {
        writeFileSync(path, body);
        send({ kind: 'state' }, 'failed');
        send({ kind: 'repair', revision: view.revision }, 'failed');
        expect(readFileSync(path, 'utf8')).toBe(body);
      }
    });
    it('rejects an old repair ticket after a peer repairs and starts a fresh generation', () => {
      session();
      writeFileSync(join(home, '.relavium', 'diagnose-control', 'consent.json'), 'broken');
      const { revision } = send({ kind: 'state' }, 'view').state;
      const old = send({ kind: 'repair', revision }, 'repair');
      const first = service;
      service = new DiagnosticService(first.native, home);
      try {
        const peer = send({ kind: 'repair', revision }, 'repair');
        send({ kind: 'confirm', ticket: peer.ticket }, 'view');
        const { active } = session();
        expect(first.run({ kind: 'confirm', ticket: old.ticket })).toEqual({
          kind: 'failed',
          reason: 'changed',
        });
        expect(send({ kind: 'state' }, 'view').state.active).toEqual(active);
      } finally {
        first.close();
      }
    });
    it('keeps withdrawal available to another CLI when preferences are damaged', () => {
      const { active } = session();
      replaceWriter();
      writeFileSync(join(home, '.relavium', 'diagnose-control', 'settings.json'), 'broken');
      const { state } = send({ kind: 'state' }, 'view');
      expect(state.degraded).toBe(true);
      expect(state.active).toEqual(active);
      expect(state.repair).toBeUndefined();
      expect(send({ kind: 'repair', revision: state.revision }, 'failed').reason).toBe('changed');
      send({ kind: 'stop', generation: active.generation, revision: active.revision }, 'stopped');
      expect(send({ kind: 'poll', generation: active.generation }, 'failed').reason).toBe(
        'withdrawn',
      );
    });
    it('saves exactly the reviewed bytes, preserving order and excluding neighbors and identifiers', () => {
      const { save, pick, active } = session();
      const view = send(pick, 'preview');
      const text = reportText(view.output);
      expect(view.output.lines).toHaveLength(2);
      expect(text).toContain('Operation 1');
      expect(text).toContain('Delivery unknown');
      expect(text).toContain('+2 s');
      expect(
        [
          home,
          '2026-',
          '0.1.1',
          'darwin',
          '230',
          'tool_failed',
          save.recording,
          active.generation,
        ].some((s) => text.includes(s)),
      ).toBe(false);
      const result = send({ kind: 'confirm', ticket: view.ticket }, 'copied');
      expect(readFileSync(result.path).equals(Buffer.from(text))).toBe(true);
      expect(result.bytes).toBe(Buffer.byteLength(text));
      expect(send({ kind: 'confirm', ticket: view.ticket }, 'failed').reason).toBe('changed');
      send(
        {
          kind: 'finish',
          generation: save.generation,
          recording: save.recording,
          previous: batchStamp(save.rows),
          lost: noLoss(),
        },
        'finished',
      );
      send({ kind: 'stop', generation: save.generation, revision: active.revision }, 'stopped');
      const state = send({ kind: 'state' }, 'view').state;
      const target = { revision: state.revision, place: 0 };
      expect(state.active).toBeNull();
      const record = send({ kind: 'collection', ...target }, 'collection');
      expect(record.reports).toHaveLength(1);
      const viewLog = send(
        { kind: 'remove', ...target, selected: { kind: 'log', item: save.recording } },
        'removal',
      );
      send({ kind: 'confirm', ticket: viewLog.ticket }, 'removed');
      expect(readFileSync(result.path).equals(Buffer.from(text))).toBe(true);
      const name = record.reports[0]?.name;
      if (!name) throw new Error('missing report');
      const copy = send(
        { kind: 'remove', ...target, selected: { kind: 'report', item: name.slice(8, -4) } },
        'removal',
      );
      send({ kind: 'confirm', ticket: copy.ticket }, 'removed');
      expect(send({ kind: 'collection', ...target }, 'collection').reports).toEqual([]);
    });
    it('recovers a published support copy without turning recording back on', () => {
      const api = service.native;
      let published = false;
      service.close();
      service = new DiagnosticService(
        {
          ...api,
          diagnoseCommit: (guard, op) => {
            if (published && op.name === 'inventory.json') {
              published = false;
              throw new Error('lost inventory update');
            }
            api.diagnoseCommit(guard, op);
            if (op.name.endsWith('.txt')) published = true;
          },
        },
        home,
      );
      const { active, pick } = session();
      const review = send(pick, 'preview');
      expect(send({ kind: 'confirm', ticket: review.ticket }, 'failed').reason).toBe('uncertain');
      send({ kind: 'stop', generation: active.generation, revision: active.revision }, 'stopped');
      replaceWriter();
      const { state } = send({ kind: 'state' }, 'view');
      expect(state.active).toBeNull();
      const list = send({ kind: 'collection', revision: state.revision, place: 0 }, 'collection');
      expect(list.reports).toHaveLength(1);
      expect(readFileSync(review.path).equals(Buffer.from(reportText(review.output)))).toBe(true);
    });
    it('binds the selected bytes and folder and rejects stale and repeated confirmations', () => {
      const { save, pick } = session();
      const view = send(
        { ...pick, selected: { ...pick.selected, scope: 'window', environment: true } },
        'preview',
      );
      expect(view.output.lines).toHaveLength(4);
      expect(reportText(view.output)).toContain('Node 22');
      send({ ...save, previous: batchStamp(save.rows), rows: [line(5)] }, 'saved');
      expect(send({ kind: 'confirm', ticket: view.ticket }, 'failed').reason).toBe('changed');
      expect(send(pick, 'failed').reason).toBe('changed');
      expect(readdirSync(defaults(home).folder).some((s) => s.endsWith('.txt'))).toBe(false);
    });
    it('counts untrusted and truncated rows as gaps without returning any of their bytes', () => {
      const { save, target } = session();
      const folder = defaults(home).folder;
      const name = readdirSync(folder).find((s) => s.endsWith('.jsonl'));
      if (!name) throw new Error('missing log');
      writeFileSync(join(folder, name), [line(1), 'PRIVATE', line(3), line(4)].join('\n'));
      const results = send(
        { kind: 'incidents', ...target, recording: save.recording, offset: 0 },
        'incidents',
      );
      expect(results.gaps).toBe(true);
      expect(results.count).toBe(2);
      expect(JSON.stringify(results).includes('PRIVATE')).toBe(false);
      const selected = {
        order: 1,
        scope: 'incident',
        recording: save.recording,
        environment: true,
      } as const;
      const view = send({ kind: 'preview', ...target, selected, stamp: results.stamp }, 'preview');
      expect(reportText(view.output)).toContain('Gaps detected');
    });
    it('refuses changed channels, unknown fields, duplicate keys, oversized messages and private text', () => {
      const value = frame(incoming, channel, 1, { kind: 'state' });
      for (const raw of [
        null,
        {},
        'a'.repeat(540000),
        value + ' ',
        value.replace('{', '{"version":1,'),
        value.replace('"state"', '"state","user":"PRIVATE"'),
      ]) {
        expect(readFrame(incoming, channel, 1, raw)).toBeUndefined();
      }
      expect(readFrame(incoming, channel, 2, value)).toBeUndefined();
      expect(readFrame(incoming, nonce(), 1, value)).toBeUndefined();
      expect(
        evidence.safeParse({
          lines: ['PRIVATE'],
          environment: false,
          unconfirmed: false,
          gaps: false,
          omitted: 0,
        }).success,
      ).toBe(false);
    });
  },
);
