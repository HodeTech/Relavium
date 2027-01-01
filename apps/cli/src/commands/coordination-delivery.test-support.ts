import type { LlmRequest, StreamChunk } from '@relavium/llm';
import type { SessionTurnCompletedEvent } from '@relavium/shared';
import { expect, it, vi } from 'vitest';

import type { SessionPersister } from '../chat/persister.js';
import type { BuiltChatSession } from '../chat/session-host.js';
import { finishedOnce } from '../chat/coordination-pairs.test-support.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { highlightedRow } from '../popups/popup-reducer.js';
import { reportRig, settleWork } from '../popups/report.test-support.js';
import { EvidenceGrants } from '../chat/evidence-grants.js';
import { WorkerInbox } from '../delegation/delivery-batch.js';
import * as activity from '../chat/session-activity.js';
import type { ChatLineHandler } from './chat.js';

type Resolver = ReturnType<typeof scriptedResolver>;
type Open = (
  parent: Resolver,
  children: Resolver,
  inline: boolean,
  maxActive: number,
) => Promise<{
  handler: ChatLineHandler;
  built: BuiltChatSession;
  persister: SessionPersister;
  close: () => Promise<void>;
  savedWorkerIds: () => string[];
  savedAnswers: () => string[];
}>;

const range = (size: number) => Array.from({ length: size }, (_, index) => index);
const sorted = (ids: number[]) => ids.toSorted((a, b) => a - b);

// The direct-worker path only. A future group must preserve the full promised
// set. These are measurements of the legacy path, never thresholds for a group.
const controls = [
  { size: 79, width: 8, last: 79, next: 79 },
  { size: 80, width: 8, last: 80, next: 80 },
  { size: 81, width: 1, last: 81, next: 80 },
  { size: 81, width: 2, last: 81, next: 79 },
  { size: 81, width: 4, last: 81, next: 77 },
  { size: 82, width: 8, last: 82, next: 74 },
  { size: 199, width: 8, last: 87, next: 79 },
  { size: 81, width: 8, last: 81, next: 73 },
  { size: 100, width: 8, last: 84, next: 76 },
  { size: 100, width: 8, last: 84, next: 76, reverse: true },
  { size: 100, width: 4, last: 84, next: 80 },
  { size: 100, width: 4, last: 84, next: 80, reverse: true },
  { size: 100, width: 10, last: 82, next: 80 },
  { size: 100, width: 10, last: 82, next: 80, reverse: true },
  { size: 100, width: 100, last: 32, next: 32 },
  { size: 100, width: 100, last: 32, next: 32, reverse: true },
  { size: 200, width: 8, last: 88, next: 80 },
  { size: 200, width: 8, last: 88, next: 80, reverse: true },
];

function report(index: number, markers: boolean) {
  const label = String(index).padStart(2, '0');
  const facts = markers
    ? range(5)
        .map((k) => '[file-' + index + '-' + k + ']')
        .join('')
    : '';
  return 'report-' + label + '-begin' + 'x'.repeat(900) + facts + '-end-' + label;
}

// Compare each boundary with an independent baseline. A complete superset
// is fine. Replacing one member with another is a regression.
function firstLoss(stages: { stage: string; required: number[]; observed: number[] }[]) {
  for (const { stage, required, observed } of stages) {
    const present = new Set(observed);
    const missing = required.filter((id) => !present.has(id));
    if (missing.length) return { stage, missing };
  }
  return undefined;
}

function matchesLaunch(
  expected: ReadonlyMap<string, number>,
  captured: ReadonlyMap<string, number>,
) {
  return (
    expected.size === captured.size &&
    [...expected].every(([id, position]) => captured.get(id) === position)
  );
}

function frameMembers(
  messages: LlmRequest['messages'],
  captured: ReadonlyMap<string, number>,
  reports: string[],
  history = false,
) {
  const positions: number[] = [];
  let bodies = 0;
  for (const message of messages) {
    for (const part of message.content) {
      if (part.type !== 'text') continue;
      bodies += part.text.match(/report-\d+-begin/gu)?.length ?? 0;
      for (const line of part.text.split('\n')) {
        if (!line.startsWith('"Worker: ')) continue;
        const frame: unknown = JSON.parse(line);
        const match =
          typeof frame === 'string' &&
          /^Worker: Same \(([^)]+)\)\nStatus: completed\nTask: Read this\nResult:\n(.+)$/u.exec(
            frame,
          );
        if (!match || !match[1]) throw new Error('Malformed report');
        // Only earlier excerpts can retire the handle. A fresh delivery
        // needs a live ID paired with the exact body in the captured result.
        const position =
          history && match[1] === '[worker]' && match[2] !== undefined
            ? reports.indexOf(match[2])
            : captured.get(match[1]);
        if (position === undefined || position < 0 || match[2] !== reports[position])
          throw new Error('Report does not match the worker');
        positions.push(position);
      }
    }
  }
  if (bodies !== positions.length || new Set(positions).size !== positions.length)
    throw new Error('Duplicate or unbound report');
  return sorted(positions);
}

// SQLite orders worker rows by start time and a generated row ID.
// The latter breaks ties independently of stream or admission order.
function retainsNewest(starts: ReadonlyMap<string, number>, saved: string[], minimum: number) {
  const actual = new Set(saved);
  if (actual.size !== saved.length || actual.size < minimum || saved.some((id) => !starts.has(id)))
    return false;
  const cutoff = [...starts.values()].sort((a, b) => b - a)[actual.size - 1];
  if (cutoff === undefined) return false;
  for (const [id, start] of starts) {
    if (start > cutoff && !actual.has(id)) return false;
    if (start < cutoff && actual.has(id)) return false;
  }
  return true;
}

function ordinaryLatency(times: number[]) {
  if (times.length !== 30) throw new Error('Missing trial');
  const ordered = [...times].sort((a, b) => a - b);
  return {
    samples: times.length,
    p50: ordered[14],
    p95: ordered[28],
    completed: times.filter(Number.isFinite).length,
  };
}

export function deliveryBaseline(
  open: Open,
  launch: (...calls: [string, string, unknown][]) => StreamChunk[],
  latch: () => { promise: Promise<void>; resolve(): void },
) {
  retainedInputs(open, latch);
  it('2.7.A locates a same-count substitution at the first affected boundary', () => {
    const required = range(32);
    const observed = required.map((id) => (id === 7 ? 32 : id));
    expect(
      firstLoss([
        { stage: 'capture', required, observed: range(100) },
        { stage: 'enqueue', required, observed },
        { stage: 'summary', required, observed },
      ]),
    ).toEqual({ stage: 'enqueue', missing: [7] });
    const reports = [report(0, false), report(1, false)];
    const captured = new Map([
      ['w0', 0],
      ['w1', 1],
    ]);
    expect(
      matchesLaunch(
        captured,
        new Map([
          ['w0', 1],
          ['w1', 0],
        ]),
      ),
    ).toBe(false);
    const frame = (i: number, body: number) =>
      JSON.stringify(
        'Worker: Same (w' + i + ')\nStatus: completed\nTask: Read this\nResult:\n' + reports[body],
      );
    const read = (...frames: string[]) =>
      frameMembers(
        [{ role: 'user', content: [{ type: 'text', text: frames.join('\n') }] }],
        captured,
        reports,
      );
    expect(read(frame(0, 0), frame(1, 1))).toEqual([0, 1]);
    expect(() => read(frame(0, 1), frame(1, 0))).toThrow('does not match');
    expect(() => read(frame(0, 0), frame(0, 0))).toThrow('Duplicate');
  });

  it('2.7.A permits either tied start only at the saved activity cutoff', () => {
    const starts = new Map([
      ['a', 1],
      ['b', 2],
      ['c', 2],
      ['d', 3],
    ]);
    expect(retainsNewest(starts, ['b', 'd'], 2)).toBe(true);
    expect(retainsNewest(starts, ['d', 'c'], 2)).toBe(true);
    for (const ids of [['b', 'c'], ['d', 'a'], ['d', 'd'], ['d', 'x'], ['d']])
      expect(retainsNewest(starts, ids, 2)).toBe(false);
  });

  it('2.7.A includes missing answers in ordinary latency', () => {
    const one = [...range(29), Infinity];
    expect(ordinaryLatency(one)).toMatchObject({ completed: 29, p95: 28 });
    expect(ordinaryLatency([...range(28), Infinity, Infinity])).toMatchObject({
      completed: 28,
      p95: Infinity,
    });
    expect(() => ordinaryLatency(range(29))).toThrow('Missing trial');
  });

  it.each([true, false])(
    '2.7.A ordinary chat, inline %s',
    async (inline) => {
      const requests: LlmRequest[] = [];
      const providers = scriptedResolver(
        range(35).map((i) => textTurn('Answer ' + i)),
        'openai',
        (q) => requests.push(q),
      );
      const { handler, persister, built, close, savedAnswers } = await open(
        providers,
        scriptedResolver([]),
        inline,
        20,
      );
      const times: number[] = [];
      const answers: string[] = [];
      const terminals: SessionTurnCompletedEvent[] = [];
      const usage: { input: number; output: number; microcents: number; priced: boolean }[] = [];
      const detach = built.handle.subscribe((event) => {
        if (event.type === 'agent:token') answers.push(event.token);
        if (event.type === 'session:turn_completed') terminals.push(event);
        if (event.type === 'cost:updated')
          usage.push({
            input: event.inputTokens,
            output: event.outputTokens,
            microcents: event.costMicrocents,
            priced: event.priced !== false,
          });
      });
      try {
        persister.start();
        built.session.start();
        for (const i of range(35)) {
          const start = performance.now();
          await handler.processLine('Explain item ' + i);
          const elapsed = performance.now() - start;
          const answered =
            finishedOnce(terminals.splice(0)) && answers.splice(0).join('') === 'Answer ' + i;
          if (i >= 5) times.push(answered ? elapsed : Infinity);
          else expect(answered).toBe(true);
          expect(built.session.completedTurnCount).toBe(i + 1);
          expect(requests).toHaveLength(i + 1);
        }
        expect(persister.durabilityFailure).toBeUndefined();
        expect(handler.delegationHost?.list()).toEqual([]);
        const latency = ordinaryLatency(times);
        const measured = usage.slice(5);
        const charge = measured.reduce((sum, u) => sum + u.microcents, 0);
        if (process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1')
          console.info('Ordinary turn (ms)', {
            inline,
            ...latency,
            charge,
            priced: measured.filter((u) => u.priced).length,
          });
        expect(measured).toHaveLength(30);
        for (const sample of measured)
          expect(sample).toMatchObject({
            input: 10,
            output: 5,
            priced: true,
            microcents: 3_500,
          });
        expect(charge).toBeGreaterThan(0);
        expect(latency.completed).toBe(30);
        expect(savedAnswers()).toEqual(range(35).map((i) => 'Answer ' + i));
      } finally {
        detach();
        await close();
      }
    },
    30_000,
  );

  it.each(
    [true, false].flatMap((inline) => controls.map((row) => ({ inline, reverse: false, ...row }))),
  )(
    '2.7.A direct reports $size width $width reversed $reverse inline $inline',
    async ({ inline, size, width, reverse, last, next }) => {
      const ids = range(size);
      const reports = ids.map((i) => report(i, size === 200));
      const scripts: StreamChunk[][] = [];
      const children = scriptedResolver(scripts, 'openai');
      const worker = children.resolveProvider('openai');
      if (!worker) throw new Error('Scripted provider unavailable');
      const burst = width === size;
      const gates = range(burst ? size : Math.ceil(size / width)).map(latch);
      const send = worker.stream.bind(worker);
      let started = 0;
      const sent = vi.spyOn(worker, 'stream').mockImplementation((...args) => {
        const i = Number(/CASE_(\d+)_END/u.exec(JSON.stringify(args[0].messages))?.[1]);
        const body = reports[i];
        if (!body) throw new Error('Unbound assignment');
        scripts.push(textTurn(body));
        const chunks = send(...args);
        started++;
        const ordinal = reverse ? size - 1 - i : i;
        const gate = gates[burst ? ordinal : Math.floor(ordinal / width)];
        if (!gate) throw new Error('Unexpected worker');
        return (async function* () {
          await gate.promise;
          yield* chunks;
        })();
      });
      const requests: LlmRequest[] = [];
      const launches = range(Math.ceil(size / 10)).map((n) =>
        launch(
          ...ids
            .slice(n * 10, n * 10 + 10)
            .map((i): [string, string, unknown] => [
              'launch-' + i,
              'delegate_task',
              { name: 'Same', task: 'Read this', context: 'CASE_' + i + '_END', tools: [] },
            ]),
        ),
      );
      const parent = scriptedResolver(
        [...launches, textTurn('All started.'), ...ids.map(() => textTurn('Received'))],
        'openai',
        (q) => requests.push(q),
      );
      const captured = new Map<string, number>();
      let captureCount = 0;
      const receipts: activity.WorkerDeliveryUpdate[] = [];
      const createJournal = activity.createActivityJournal;
      const observer = vi.spyOn(activity, 'createActivityJournal').mockImplementation((...args) => {
        const journal = createJournal(...args);
        return {
          ...journal,
          worker: (settlement) => {
            captureCount++;
            captured.set(settlement.worker.id, reports.indexOf(settlement.result ?? ''));
            journal.worker(settlement);
          },
          delivery: (update) => {
            receipts.push(update);
            journal.delivery(update);
          },
        };
      });
      const { handler, built, persister, close, savedWorkerIds } = await open(
        parent,
        children,
        inline,
        size,
      )
        .catch((error: unknown) => {
          sent.mockRestore();
          throw error;
        })
        .finally(() => observer.mockRestore());
      const queue = vi.spyOn(WorkerInbox.prototype, 'enqueue');
      try {
        persister.start();
        built.session.start();
        const host = handler.delegationHost;
        if (!host) throw new Error('No worker host');
        const assigned = new Map<string, number>();
        const delegate = host.delegateTask.bind(host);
        const launchesObserved = vi
          .spyOn(host, 'delegateTask')
          .mockImplementation(async (...args) => {
            const response = await delegate(...args);
            if (response.status === 'accepted') {
              const index = Number(/^CASE_(\d+)_END$/u.exec(args[0].context ?? '')?.[1]);
              assigned.set(response.worker.id, index);
            }
            return response;
          });
        try {
          await handler.processLine('review');
        } finally {
          launchesObserved.mockRestore();
        }
        expect(sorted([...assigned.values()])).toEqual(ids);
        await vi.waitFor(() => expect(started).toBe(size), { timeout: 30_000 });
        const starts = new Map(host.list().map((w) => [w.id, w.startedAt]));
        const admitted = new Set(starts.keys());
        expect(admitted.size).toBe(size);
        expect(requests).toHaveLength(launches.length + 1);

        // Wait for every terminal worker receipt, including a failed hold
        // before enqueue. No amount of quiet time proves the inbox has drained.
        const terminal = () =>
          receipts.filter((entry) => entry.state === 'sent' || entry.state === 'dropped');
        for (const [n, gate] of gates.entries()) {
          gate.resolve();
          if (burst && n < size - 1) continue;
          const released = Math.min(size, (n + 1) * width);
          const expectedIds = reverse ? ids.slice(-released) : ids.slice(0, released);
          try {
            await vi.waitFor(() => expect(terminal()).toHaveLength(released), {
              timeout: 20_000,
              interval: 15,
            });
          } catch (cause) {
            // Keep the original deadline and failure. Diagnose only from
            // existing observations, before cleanup opens the later gates.
            const done = new Set(terminal().map(({ id }) => id));
            const queued = new Set(queue.mock.calls.map(([item]) => item.worker.id));
            const outstanding = [...assigned].flatMap(([id, position]) =>
              expectedIds.includes(position) && !done.has(id)
                ? [
                    {
                      position,
                      captured: captured.has(id),
                      enqueueCalled: queued.has(id),
                      state: receipts.findLast((entry) => entry.id === id)?.state ?? 'unobserved',
                    },
                  ]
                : [],
            );
            throw new Error(
              'Worker delivery incomplete ' +
                JSON.stringify({
                  released,
                  terminal: terminal().length,
                  pending: outstanding.length,
                  sample: outstanding.slice(0, 8),
                }),
              { cause },
            );
          }
          expect(sorted(terminal().map((entry) => captured.get(entry.id) ?? -1))).toEqual(
            expectedIds,
          );
        }
        expect(new Set(terminal().map((entry) => entry.id))).toEqual(admitted);
        expect(captureCount).toBe(size);
        expect(new Set(captured.keys())).toEqual(admitted);
        expect(matchesLaunch(assigned, captured)).toBe(true);
        expect(sorted([...captured.values()])).toEqual(ids);
        const sentIds = terminal()
          .filter((entry) => entry.state === 'sent')
          .map((entry) => entry.id);
        const dropped = terminal()
          .filter((entry) => entry.state === 'dropped')
          .map((entry) => entry.id);
        for (const receipt of terminal()) {
          if (receipt.state !== 'sent') continue;
          expect(receipt).toMatchObject({ response: 'finished', frame: 'saved' });
          expect(receipt.clipped).not.toBe(true);
        }
        expect(dropped.length).toBeLessThanOrEqual(width === size ? 68 : 0);
        expect(new Set(queue.mock.calls.map(([item]) => item.worker.id))).toEqual(new Set(sentIds));
        const enqueued = queue.mock.calls.map(([item]) => {
          if (!('result' in item)) throw new Error('Unexpected question');
          const position = reports.indexOf(item.result ?? '');
          expect(position).toBe(captured.get(item.worker.id));
          return position;
        });
        const members = (messages: LlmRequest['messages'], history = false) =>
          frameMembers(messages, captured, reports, history);
        const deliveries = requests.slice(launches.length + 1);
        const batches = deliveries.map((q) => members(q.messages.slice(-1)));
        const union = sorted(batches.flat());
        expect(union).toEqual(sorted(enqueued));
        expect(union).toHaveLength(size - dropped.length);
        expect(new Set(union).size).toBe(union.length);
        expect(batches.every((batch) => batch.length > 0 && batch.length <= 8)).toBe(true);
        const required = burst ? (reverse ? ids.slice(-32) : range(32)) : ids;
        const expected = (count: number) =>
          reverse ? required.slice(0, count) : required.slice(-count);
        const finalRequest = members(deliveries.at(-1)?.messages ?? [], true);
        // Local inspection is distinct from model eligibility. Reading
        // the same retained bodies twice must never enqueue another turn.
        const before = requests.length;
        const inspect = (backwards = false) => {
          const visible = [...host.list()];
          if (backwards) visible.reverse();
          return visible.map(({ id }) => {
            const read = host.result(id);
            if (read.status !== 'ok') throw new Error('Worker unavailable');
            const position = reports.indexOf(read.result ?? '');
            expect(position).toBe(captured.get(id));
            return position;
          });
        };
        const retained = inspect();
        // Pending deliveries can pin earlier rows. Settlement order alone
        // cannot predict eviction in a burst.
        expect(retained.length).toBeGreaterThanOrEqual(Math.min(80, size));
        expect(ids).toEqual(expect.arrayContaining(retained));
        expect(new Set(retained).size).toBe(retained.length);
        expect(inspect(true).reverse()).toEqual(retained);
        expect(requests).toHaveLength(before);
        await handler.processLine('Summarize the reviews.');
        expect(requests).toHaveLength(before + 1);
        const summary = requests.at(-1)?.messages;
        const savedIds = savedWorkerIds();
        expect(retainsNewest(starts, savedIds, 32)).toBe(true);
        const saved = savedIds.map((id) => captured.get(id) ?? -1);
        expect(ids).toEqual(expect.arrayContaining(saved));
        const summaryIds = members(summary ?? [], true);
        expect(retained).toEqual(expect.arrayContaining(summaryIds));
        // A burst pins its first 32. A reversed 8-wide replay starts with
        // twelve 8-wide groups and ends with a 4-wide group.
        const inspectionOrder = () => {
          if (burst) {
            if (reverse) return [...range(48), ...required];
            return [...required, ...ids.slice(52)];
          }
          if (reverse && size === 100 && width === 8) return [...range(76), ...ids.slice(80, 84)];
          return expected(80);
        };
        const inspection = inspectionOrder();
        // A reverse release in tens splits each ascending group into 8 + 2.
        // The retained pair from 80–89 is the second frame, 88–89.
        const final = reverse && width === 10 ? [...range(80), 88, 89] : expected(last);
        const stages = [
          { stage: 'enqueue', required, observed: enqueued },
          { stage: 'delivery', required, observed: union },
          { stage: 'final request', required: final, observed: finalRequest },
          { stage: 'local inspection', required: inspection, observed: retained },
          { stage: 'summary', required: expected(next), observed: summaryIds },
        ];
        expect(firstLoss(stages)).toBeUndefined();
        for (const stage of stages)
          expect(sorted([...stage.observed]), stage.stage).toEqual(stage.required);
        if (process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1') {
          console.info('Direct report IDs', {
            inline,
            size,
            width,
            reverse,
            trace: JSON.stringify({
              batches,
              saved,
              bytes: deliveries.reduce(
                (sum, q) => sum + Buffer.byteLength(JSON.stringify(q.messages)),
                0,
              ),
              dropped: dropped.map((id) => captured.get(id)),
              finalRequest,
              retained,
              summaryIds,
            }),
          });
        }
        if (size === 200) {
          const markers = (data: unknown) =>
            new Set(JSON.stringify(data).match(/\[file-\d+-\d+\]/gu) ?? []);
          expect(markers(deliveries.map((q) => q.messages.at(-1))).size).toBe(1000);
          expect(markers(summary).size).toBe(summaryIds.length * 5);
        }
        expect(persister.durabilityFailure).toBeUndefined();
      } finally {
        gates.forEach((gate) => gate.resolve());
        try {
          await close();
        } finally {
          sent.mockRestore();
          queue.mockRestore();
        }
      }
    },
    90_000,
  );
}

async function closeResult(handler: ChatLineHandler, inline: boolean) {
  const rig = reportRig({ turn: true });
  const paint = async () => {
    await settleWork();
    rig.show();
    rig.clock.advance(2200);
    rig.show();
  };
  const openRow = async (wanted: string) => {
    for (let n = 0; n < 16; n++) {
      const frame = rig.host.getSnapshot().frame;
      if (frame && highlightedRow(frame)?.id.startsWith(wanted)) {
        rig.press('', { return: true });
        await paint();
        return;
      }
      rig.press('', { downArrow: true });
      await paint();
    }
    throw new Error('Missing ' + wanted + ' in ' + rig.words());
  };
  rig.open(
    { surface: inline ? 'standalone-chat' : 'home-chat', activity: handler.reports?.activity },
    { kind: 'activity' },
  );
  await paint();
  await openRow('delegate:');
  await openRow('read');
  expect(rig.words()).toContain('Final result');
  expect(rig.words()).toContain('report-');
  for (let i = 0; i < 5 && rig.host.getSnapshot().frame; i++) {
    rig.press('', { escape: true });
    await paint();
  }
  expect(rig.host.getSnapshot().frame).toBeUndefined();
}

function retainedInputs(open: Open, latch: () => { promise: Promise<void>; resolve(): void }) {
  it.each(
    [true, false].flatMap((inline) =>
      [false, true].flatMap((compact) => [0, 1, 2].map((batch) => ({ inline, compact, batch }))),
    ),
  )(
    'withdraws one source in batch $batch after compaction $compact inline $inline',
    async ({ inline, compact, batch }) => {
      const groups = 3,
        width = 8;
      const ids = range(groups * width);
      const reports = ids.map((i) => report(i, true));
      const requests: LlmRequest[] = [];
      const parent = scriptedResolver(
        range(20).map((i) => textTurn('REPLY_' + i + '_END')),
        'openai',
        (q) => requests.push(q),
      );
      const provider = parent.resolveProvider('openai');
      if (!provider) throw new Error('Missing parent');
      const gates = range(groups).map(latch);
      let held = 0;
      const stream = provider.stream.bind(provider);
      vi.spyOn(provider, 'stream').mockImplementation(async function* (...args) {
        const chunks = stream(...args);
        if (requests.length % 2 === 1) await gates[held++]?.promise;
        yield* chunks;
      });
      const children = scriptedResolver(reports.map(textTurn), 'openai');
      let denied: string | undefined;
      // Retain the real host check, then narrow its decision for one worker only.
      const binding = vi.spyOn(EvidenceGrants.prototype, 'bind');
      const { handler, built, persister, close } = await open(parent, children, inline, 24).catch(
        (error: unknown) => {
          binding.mockRestore();
          throw error;
        },
      );
      const grants = built.liveEvidence?.grants;
      const index = binding.mock.contexts.indexOf(grants);
      const policy = binding.mock.calls[index]?.[0];
      binding.mockRestore();
      const host = handler.delegationHost;
      if (!host || !grants || !policy) {
        await close();
        throw new Error('Missing parent host or evidence policy');
      }
      grants.bind((entry, ...rest) => entry.id !== denied && policy(entry, ...rest));
      const started: string[] = [];
      const pending: Promise<unknown>[] = [];
      const terminals = () => started.map((id) => host.delivery(id, 1));
      const members = (q: LlmRequest | undefined) => {
        if (!q) throw new Error('Missing request');
        const wire = JSON.stringify(q);
        const observed = frameMembers(q.messages, captured, reports, true);
        const matches = (pattern: RegExp) =>
          sorted([...wire.matchAll(pattern)].map((m) => Number(m[1])));
        expect(matches(/report-(\d+)-begin/gu)).toEqual(observed);
        expect(matches(/-end-(\d+)/gu)).toEqual(observed);
        expect(matches(/\[file-(\d+)-(\d+)\]/gu)).toEqual(
          observed.flatMap((i) => range(5).map(() => i)),
        );
        return observed;
      };
      const replies = () =>
        sorted(
          [...JSON.stringify(requests.at(-1)).matchAll(/REPLY_(\d+)_END/gu)].map((m) =>
            Number(m[1]),
          ),
        );
      const captured = new Map<string, number>();
      try {
        persister.start();
        built.session.start();
        for (let n = 0; n < groups; n++) {
          const waiting = handler.processLine(n ? 'Wait for next group' : 'Hold parent');
          pending.push(waiting);
          await vi.waitFor(() => expect(requests).toHaveLength(2 * n + 1));
          for (let j = 0; j < width; j++) {
            const result = await host.delegateTask({ name: 'Same', task: 'Read this', tools: [] });
            if (result.status !== 'accepted') throw new Error('No launch');
            started.push(result.worker.id);
          }
          await vi.waitFor(() =>
            expect(
              terminals()
                .slice(-width)
                .map((v) => v?.state),
            ).toEqual(range(width).map(() => 'ready')),
          );
          for (const id of started.slice(-width)) {
            const local = host.result(id);
            if (local.status !== 'ok') throw new Error('Missing captured result');
            captured.set(id, reports.indexOf(local.result ?? ''));
          }
          if (!n) {
            const before = terminals();
            await closeResult(handler, inline);
            expect(terminals()).toEqual(before);
            expect(requests).toHaveLength(1);
          }
          gates[n]?.resolve();
          await waiting;
          await vi.waitFor(() => expect(terminals().every((v) => v?.state === 'sent')).toBe(true));
          expect(requests).toHaveLength(2 * n + 2);
          expect(members(requests.at(-1))).toEqual(ids.slice(0, (n + 1) * width));
        }
        if (compact) {
          expect((await built.session.compact()).kind).toBe('compacted');
          // Compaction leaves the most recent turn intact.
          expect(members(requests.at(-1))).toEqual(ids.slice(0, 2 * width));
        }
        await handler.processLine('Show current evidence');
        expect(requests).toHaveLength(compact ? 8 : 7);
        expect(replies()).toEqual(compact ? [5, 6] : range(6));
        expect(members(requests.at(-1))).toEqual(compact ? ids.slice(2 * width) : ids);
        denied = started[batch * width + 1];
        if (!denied) throw new Error('Missing source');
        const local = host.result(denied);
        if (local.status !== 'ok') throw new Error('No local report');
        expect(reports.slice(batch * width, (batch + 1) * width)).toContain(local.result);
        await handler.processLine('Show remaining evidence');
        expect(requests).toHaveLength(compact ? 9 : 8);
        const current = requests.at(-1);
        expect(members(current)).toEqual(
          compact
            ? batch === 2
              ? []
              : ids.slice(2 * width)
            : ids.filter((i) => Math.floor(i / width) !== batch),
        );
        expect(replies()).toEqual(compact ? (batch === 2 ? [6] : []) : range(2 * batch + 1));
        expect(terminals().every((v) => v?.state === 'sent')).toBe(true);
      } finally {
        for (const gate of gates) gate.resolve();
        await Promise.allSettled(pending);
        await close();
      }
    },
    15000,
  );
}
