import { it, describe, expect, vi, beforeEach, afterEach } from 'vitest';
import { readDiagnosticLine } from '@relavium/shared';
import { DiagnosticController } from './controller.js';
import { duringCommand, observeTurn, incident, streamSink } from './source.js';
import type { Request, Binding, Answer } from './protocol.js';

function fixture() {
  const sent: Request[] = [];
  const active: Binding = {
    interval: 10,
    generation: 'a'.repeat(32),
    revision: 'b'.repeat(32),
    until: null,
  };
  const controls: {
    contention?: number;
    loseReservation?: boolean;
    fail?: 'changed' | 'quota' | 'uncertain' | 'unavailable';
    withdrawn?: boolean;
    offline?: boolean;
    external?: Binding | null;
    hold?: Promise<void>;
    holdPoll?: Promise<void>;
  } = {};
  let clients = 0;
  let disconnect = () => {};
  const controller = new DiagnosticController((lifetime) => {
    disconnect = lifetime.lost;
    clients++;
    return {
      close: () => Promise.resolve(),
      send: async (input: Request): Promise<Answer> => {
        sent.push(input);
        if (input.kind === 'reserve' && controls.contention) {
          controls.contention--;
          return { kind: 'failed', reason: 'busy' };
        }
        switch (input.kind) {
          case 'state':
          case 'confirm':
            return {
              kind: 'view',
              state: {
                active: controls.external === undefined ? active : controls.external,
                settings: { folder: '/private', interval: 10, minutes: null, days: 7 },
                revision: 'a'.repeat(64),
                places: [],
              },
            };
          case 'prepare':
            return {
              kind: 'review',
              settings: input.settings,
              change: input.change,
              ticket: 'c'.repeat(32),
              until: null,
            };
          case 'join':
            return { kind: 'active', active: { ...active } };
          case 'poll':
            if (controls.holdPoll) await controls.holdPoll;
            if (controls.offline) return { kind: 'failed', reason: 'unavailable' };
            return controls.withdrawn
              ? { kind: 'failed', reason: 'withdrawn' }
              : { kind: 'active', active: { ...active } };
          case 'reserve':
            if (controls.loseReservation) {
              controls.loseReservation = false;
              disconnect();
              return { kind: 'failed', reason: 'uncertain' };
            }
            return { kind: 'reserved' };
          case 'retire':
            return { kind: 'stopped' };
          case 'save':
            await controls.hold;
            if (controls.fail) return { kind: 'failed', reason: controls.fail };
            return { kind: 'saved', active: { ...active }, count: input.rows.length };
          case 'finish':
            return { kind: 'finished' };
          case 'stop':
            return { kind: 'stopped' };
          default:
            return { kind: 'failed', reason: 'unavailable' };
        }
      },
    };
  });
  const batches = () => sent.filter((c) => c.kind === 'save');
  const rows = () => batches().flatMap((b) => b.rows.map(readDiagnosticLine));
  return {
    active,
    controls,
    controller,
    batches,
    rows,
    sent,
    clients: () => clients,
    disconnect: () => disconnect(),
    join: () => controller.join('1.2.3'),
  };
}

describe('per-invocation admission and drain', () => {
  let initial = 0;
  let f: ReturnType<typeof fixture>;
  beforeEach(() => {
    initial = process.listenerCount('warning');
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date', 'performance'],
    });
    f = fixture();
  });
  afterEach(async () => {
    await f.controller.drain();
    expect(process.listenerCount('warning')).toBe(initial);
    vi.useRealTimers();
  });
  it('has no timer, observer, queue or writer before enrollment, and no idle writes', async () => {
    f.controller.observe({ site: 'turn_failed' });
    expect(f.clients()).toBe(0);
    expect(f.controller.queue).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(process.listenerCount('warning')).toBe(initial);
    await f.join();
    await vi.advanceTimersByTimeAsync(30000);
    expect(f.batches()).toHaveLength(0);
    f.controller.observe({ site: 'tool_failed' });
    await vi.advanceTimersByTimeAsync(9999);
    expect(f.batches()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.rows().map((r) => r?.site)).toEqual(['tool_failed']);
  });
  it('settles the first authority check before command loading can block its reply', async () => {
    let release = () => {};
    f.controls.holdPoll = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = vi.fn();
    const command = f.join().then(started);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(f.sent.map((request) => request.kind)).toEqual(['join', 'poll']);
      expect(started).not.toHaveBeenCalled();
    } finally {
      release();
      await command;
    }
    expect(started).toHaveBeenCalledOnce();
    f.controller.observe({ site: 'invocation_refused' });
    await f.controller.drain();
    expect(f.rows().map((row) => row?.site)).toEqual(['invocation_refused']);
  });
  it('still polls immediately after the operator starts a recording in Settings', async () => {
    f.controls.external = null;
    const state = await f.controller.request({ kind: 'state' });
    if (state.kind !== 'view') throw new Error('no view');
    expect(state.state.active).toBeNull();
    const review = await f.controller.request({
      kind: 'prepare',
      change: 'start',
      revision: state.state.revision,
      settings: state.state.settings,
    });
    if (review.kind !== 'review') throw new Error('no review');
    expect(f.sent.map((request) => request.kind)).toEqual(['state', 'prepare']);
    f.controls.external = f.active;
    await f.controller.request({ kind: 'confirm', ticket: review.ticket });
    expect(f.controller.status()).toBe('Diagnostics on');
    expect(f.sent.at(-1)).toEqual({ kind: 'poll', generation: f.active.generation });
  });
  it('refuses new intake after connection loss until the same generation is verified', async () => {
    await f.join();
    await vi.advanceTimersByTimeAsync(1);
    f.controller.observe({ site: 'turn_failed' });
    f.controls.offline = true;
    f.disconnect();
    f.controller.observe({ site: 'runtime_warning' });
    await vi.advanceTimersByTimeAsync(2100);
    f.controller.observe({ site: 'node_failed' });
    expect(f.controller.health().pending).toBe(1);
    expect(f.controller.queue).toBeUndefined();
    f.controls.offline = false;
    await vi.advanceTimersByTimeAsync(1000);
    f.controller.observe({ site: 'worker_failed' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(f.rows().map((row) => row?.site)).toEqual(['turn_failed', 'worker_failed']);
    expect(f.controller.status()).toBe('Diagnostics partial');
    expect(f.batches()[0]?.lost).toEqual({
      warn: 0,
      error: 0,
      fatal: 0,
      rejected: 0,
      interrupted: true,
    });
  });
  it('waits for a contended reservation without repeating a published batch', async () => {
    await f.join();
    f.controller.observe({ site: 'node_failed' });
    f.controls.contention = 6;
    const result = f.controller.save();
    await vi.advanceTimersByTimeAsync(1200);
    expect(await result).toBe(true);
    expect(f.batches()).toHaveLength(1);
    expect(f.rows().map((row) => row?.site)).toEqual(['node_failed']);
  });
  it('does not start another wait when a final drain has too little time', async () => {
    await f.join();
    f.controller.observe({ site: 'node_failed' });
    f.controls.contention = 1;
    const drain = f.controller.drain({ deadline: () => 5, remainingMs: () => 5 });
    await vi.advanceTimersByTimeAsync(1000);
    await drain;
    expect(f.batches()).toHaveLength(0);
    expect(f.controller.health().discarded).toBe(1);
  });
  it('applies a shorter interval to the oldest pending event once, without sampling', async () => {
    await f.join();
    f.controller.observe({ site: 'node_failed' });
    await vi.advanceTimersByTimeAsync(5000);
    f.controller.observe({ site: 'node_failed' });
    f.active.interval = 1;
    await vi.advanceTimersByTimeAsync(1002);
    expect(f.rows().map((r) => r?.order)).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.batches()).toHaveLength(1);
  });
  it('drains at pressure and immediately on process fatal', async () => {
    await f.join();
    for (let i = 0; i < 192; i++) f.controller.observe({ site: 'runtime_warning' });
    await vi.advanceTimersByTimeAsync(1);
    expect(f.batches()[0]?.rows).toHaveLength(192);
    f.controller.observe({ site: 'process_fatal' });
    expect(f.batches()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.controller.health().saved).toBe(193);
  });
  it('sends a queued fatal immediately after an older in-flight save settles', async () => {
    await f.join();
    let ack = () => {};
    f.controls.hold = new Promise<void>((resolve) => {
      ack = resolve;
    });
    for (let i = 0; i < 192; i++) f.controller.observe({ site: 'runtime_warning' });
    await vi.advanceTimersByTimeAsync(50);
    expect(f.batches()).toHaveLength(1);
    f.controller.observe({ site: 'process_fatal' });
    await vi.advanceTimersByTimeAsync(50);
    ack();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.batches()).toHaveLength(2);
    expect(f.rows().at(-1)?.site).toBe('process_fatal');
    expect(f.sent.filter((r) => r.kind === 'reserve')).toHaveLength(1);
  });
  it('preserves pending rows after a storage identity change and retries without a new reservation', async () => {
    await f.join();
    f.controls.fail = 'changed';
    f.controller.observe({ site: 'worker_failed' });
    expect(await f.controller.save()).toBe(false);
    expect(f.controller.health()).toMatchObject({ active: true, pending: 1, paused: 'changed' });
    delete f.controls.fail;
    expect(await f.controller.save()).toBe(true);
    expect(f.sent.filter((r) => r.kind === 'reserve')).toHaveLength(1);
  });
  it('retains the failed prefix and retries storage alone', async () => {
    f.controls.fail = 'quota';
    await f.join();
    f.controller.observe({ site: 'node_failed' });
    expect(await f.controller.save()).toBe(false);
    f.controller.observe({ site: 'worker_failed' });
    expect(f.controller.health()).toMatchObject({ pending: 2, paused: 'quota' });
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.batches()).toHaveLength(1);
    delete f.controls.fail;
    expect(await f.controller.save()).toBe(true);
    expect(f.batches()[0]?.rows).toEqual(f.batches()[1]?.rows);
    expect(f.rows().at(-1)?.site).toBe('worker_failed');
    expect(f.controller.health()).toMatchObject({ pending: 0, saved: 2 });
  });
  it('reports uncertain saves separately from withdrawal and cannot resume an old generation', async () => {
    f.controls.fail = 'uncertain';
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    const answer = await f.controller.request({
      kind: 'stop',
      generation: f.active.generation,
      revision: f.active.revision,
    });
    expect(answer.kind).toBe('stopped');
    expect(f.controller.health()).toMatchObject({ active: false, uncertain: 1, discarded: 0 });
    f.controller.observe({ site: 'worker_failed' });
    await vi.advanceTimersByTimeAsync(30000);
    expect(f.batches()).toHaveLength(1);
  });
  it('clears the paused badge after verified withdrawal with no pending rows', async () => {
    f.controls.offline = true;
    await f.join();
    await vi.advanceTimersByTimeAsync(1);
    const changes: (string | undefined)[] = [];
    f.controller.subscribe(() => {
      changes.push(f.controller.status());
    });
    expect(f.controller.status()).toBe('Diagnostics paused');
    const { generation, revision } = f.active;
    expect((await f.controller.request({ kind: 'stop', generation, revision })).kind).toBe(
      'stopped',
    );
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.at(-1)).toBeUndefined();
    expect(f.controller.health().paused).toBeUndefined();
  });
  it('saves a fatal that arrives after normal drain has already begun', async () => {
    await f.join();
    let release = () => {};
    f.controls.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.controller.observe({ site: 'tool_failed' });
    const drained = f.controller.drain();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.batches()).toHaveLength(1);
    f.controller.observe({ site: 'process_fatal' });
    release();
    await drained;
    expect(f.rows().map((row) => row?.site)).toEqual(['tool_failed', 'process_fatal']);
    expect(f.sent.at(-1)?.kind).toBe('finish');
    expect(f.controller.health()).toMatchObject({ saved: 2, uncertain: 0, discarded: 0 });
  });
  it('rejects one accessor without reading it while scheduling', async () => {
    await f.join();
    let reads = 0;
    f.controller.observe({
      get site(): 'tool_failed' {
        reads++;
        throw Error('private');
      },
    });
    expect(reads).toBe(0);
    expect(f.controller.health().lost.rejected).toBe(1);
  });
  it('resumes scheduled writes after a transient poll failure', async () => {
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    f.controls.offline = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.controller.health().paused).toBe('unavailable');
    f.controls.offline = false;
    await vi.advanceTimersByTimeAsync(10001);
    expect(f.controller.health()).toMatchObject({ saved: 1, pending: 0 });
  });
  it('recovers after exhausted lock contention on a reservation before any publication', async () => {
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    f.controls.contention = 100;
    const saved = f.controller.save();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await saved).toBe(false);
    expect(f.batches()).toHaveLength(0);
    f.controls.contention = 0;
    await vi.advanceTimersByTimeAsync(15000);
    expect(f.batches()).toHaveLength(1);
  });
  it('retries a lost reservation after a verified poll before any rows were sent', async () => {
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    f.controls.loseReservation = true;
    expect(await f.controller.save()).toBe(false);
    expect(f.batches()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(14000);
    expect(f.controller.health()).toMatchObject({ pending: 0, saved: 1 });
    expect(f.batches()).toHaveLength(1);
    expect(f.sent.filter((r) => r.kind === 'reserve')).toHaveLength(2);
  });
  it('keeps a failed publication paused across healthy polls and disconnects', async () => {
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    f.controls.fail = 'uncertain';
    expect(await f.controller.save()).toBe(false);
    f.disconnect();
    delete f.controls.fail;
    await vi.advanceTimersByTimeAsync(12000);
    expect(f.controller.health().paused).toBe('uncertain');
    expect(f.batches()).toHaveLength(1);
  });
  it('validates idle storage again before reporting a successful retry', async () => {
    f.controls.offline = true;
    await f.join();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.controller.health().paused).toBe('unavailable');
    expect(await f.controller.save()).toBe(false);
    f.controls.offline = false;
    expect(await f.controller.save()).toBe(true);
    expect(f.controller.health().paused).toBeUndefined();
    f.controller.observe({ site: 'worker_failed' });
    await vi.advanceTimersByTimeAsync(10001);
    expect(f.batches()).toHaveLength(1);
  });
  it('counts an untouched suffix as discarded even when the first acknowledgement was uncertain', async () => {
    await f.join();
    f.controls.fail = 'uncertain';
    f.controller.observe({ site: 'worker_failed' });
    expect(await f.controller.save()).toBe(false);
    f.controller.observe({ site: 'worker_failed' });
    f.controls.withdrawn = true;
    await vi.advanceTimersByTimeAsync(1001);
    expect(f.controller.health()).toMatchObject({ active: false, uncertain: 1, discarded: 1 });
  });
  it('does not enroll an old participant into a peer generation during a preference edit', async () => {
    await f.join();
    f.controls.external = { ...f.active, generation: 'd'.repeat(32) };
    const initial = await f.controller.request({ kind: 'state' });
    if (initial.kind !== 'view') throw new Error('no view');
    const review = await f.controller.request({
      kind: 'prepare',
      change: 'change',
      revision: initial.state.revision,
      settings: initial.state.settings,
    });
    if (review.kind !== 'review') throw new Error('no review');
    await f.controller.request({ kind: 'confirm', ticket: review.ticket });
    f.controller.observe({ site: 'worker_failed' });
    expect(f.controller.health().active).toBe(false);
    expect(f.controller.queue).toBeUndefined();
  });
  it('discards stale unpublished rows promptly after another process stops', async () => {
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    f.controls.withdrawn = true;
    await vi.advanceTimersByTimeAsync(1001);
    expect(f.controller.health()).toMatchObject({ active: false, discarded: 1 });
    expect(f.batches()).toHaveLength(0);
  });
  it('attempts one final save before expiry and cannot extend it on a clock change', async () => {
    f.active.until = Date.now() + 3000;
    await f.join();
    f.controller.observe({ site: 'worker_failed' });
    await vi.advanceTimersByTimeAsync(2500);
    expect(f.batches()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(f.controller.health().active).toBe(false);
    expect(f.sent).toContainEqual({ kind: 'retire', generation: f.active.generation });
    vi.setSystemTime(Date.now() - 3000);
    f.controller.observe({ site: 'worker_failed' });
    expect(f.controller.queue).toBeUndefined();
  });
  it('never joins a recovery from before consent or another invocation', async () => {
    const slot = { current: f.controller };
    const onTurnFailure = duringCommand(slot, () => observeTurn().onTurnFailure);
    if (!onTurnFailure) throw new Error('observer missing');
    const event = {
      kind: 'provider',
      operation: Symbol(),
      occurrence: 1,
      attempt: 1,
      reason: 'rate_limit',
      delivery: 'refused',
    } as const;
    onTurnFailure(event);
    await f.join();
    onTurnFailure({ ...event, reason: 'recovered' });
    const key = Symbol();
    onTurnFailure({ ...event, operation: key });
    onTurnFailure({
      ...event,
      operation: key,
      occurrence: 2,
      reason: 'recovered',
      delivery: 'received',
    });
    onTurnFailure({ kind: 'tool', reason: 'effect_unrecorded', delivery: 'unknown' });
    incident('runtime_warning');
    duringCommand(slot, () => {
      incident('runtime_warning');
      streamSink({})?.(0, 'run:failed', 'run_failed');
    });
    await f.controller.drain();
    expect(f.rows().map((r) => r?.site)).toEqual([
      'provider_limited',
      'provider_recovered',
      'effect_unrecorded',
      'runtime_warning',
      'run_failed',
    ]);
    expect(f.rows().map((r) => r?.operation)).toEqual([1, 1, undefined, undefined, undefined]);
  });
});
