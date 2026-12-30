import type { Surface } from '../render/surface.js';
import { expect, vi } from 'vitest';
import type { LlmProvider, LlmRequest } from '@relavium/llm';
import type { HostedActivityPort } from '../home/hosted-activity.js';
import { reportRig } from '../popups/report.test-support.js';
import { highlightedRow } from '../popups/popup-reducer.js';
import { textTurn } from './test-support.js';

export const comparisonConfig = 'chat_max_cost_microcents = 100000000\n';
export function scriptedReadings(): {
  readonly calls: LlmRequest[];
  readonly stream: LlmProvider['stream'];
  readonly release: () => void;
} {
  const calls: LlmRequest[] = [];
  let missing = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stream: LlmProvider['stream'] = async function* (request) {
    await Promise.resolve();
    calls.push(request);
    const item = /member([0-9]+)/u.exec(JSON.stringify(request.messages))?.[1];
    if (item === undefined) {
      yield* textTurn('Ordinary answer');
      return;
    }
    const gap = item === '3' && missing;
    if (gap) {
      missing = false;
      await held;
    }
    yield* textTurn(
      'member' +
        item +
        ' v2 ms ' +
        (gap ? 'missing' : String(Number(item) + 4) + (item === '3' ? ' equal' : ' different')),
    );
  };
  return { calls, stream, release };
}

export async function exerciseComparison(
  surface: Extract<Surface, 'standalone-chat' | 'home-chat'>,
  activity: HostedActivityPort | undefined,
  { calls, release }: ReturnType<typeof scriptedReadings>,
  rows: number,
  repair: boolean,
) {
  const owner = activity?.delegations?.operator?.comparison;
  if (!owner || !activity) throw new Error('Missing attended comparison');
  const table = Array.from(
    { length: rows },
    (_, i) => 's' + String(Math.floor(i / 2)) + ' member' + String(i) + ' v2 ms 7 ' + String(i + 4),
  ).join('\n');
  const r = reportRig();
  r.host.bindPageRows(() => 9);
  const show = () => {
    r.show();
    r.clock.advance(1600);
  };
  const enter = () => {
    show();
    r.press('', { return: true });
    show();
  };
  const select = (id: string) => {
    r.press('', { home: true });
    for (let n = 0; n < 40; n++) {
      const frame = r.host.getSnapshot().frame;
      if (frame && highlightedRow(frame)?.id === id) return enter();
      r.press('', { downArrow: true });
    }
    throw new Error('Missing action ' + id + ' in ' + r.words());
  };
  const approve = () => {
    const content = r.content();
    if (content.kind !== 'report') throw new Error(r.host.getSnapshot().notice ?? 'Missing review');
    for (let n = 0; n < content.lines.length; n++) {
      show();
      r.press('', { downArrow: true });
    }
    enter();
    r.press('y', { ctrl: true });
    show();
  };
  const before = calls.length;
  try {
    r.open({ surface, activity }, { kind: 'activity' });
    show();
    select('comparison');
    r.host.paste(table);
    enter();
    expect(r.words()).toContain(String(rows) + ' supplied');
    enter();
    select(repair ? 'replace/member3' : 'replace/member2');
    expect(calls).toHaveLength(before);
    approve();
    expect(calls).toHaveLength(before);
    approve();
    const run = owner.current;
    if (!run) throw new Error(r.host.getSnapshot().notice ?? 'Missing comparison run');
    let peak = 0;
    const unsubscribe = run.subscribe(() => {
      peak = Math.max(peak, run.inspect().active);
    });
    try {
      await vi.waitFor(
        () =>
          expect(run.inspect()).toMatchObject({
            supported: rows - 1,
            active: 1,
            finished: false,
            attempts: rows,
          }),
        { timeout: 12000 },
      );
      expect(run.inspectRow('member5')?.report).toBeDefined();
      for (let pass = 0; pass < 2; pass++) {
        select('row/member0');
        expect(r.words()).toContain('4 ms');
        r.press('', { escape: true });
        show();
      }
      select('starts');
      select('spending');
      expect(run.inspect()).toMatchObject({ paused: true, held: true });
      r.press('', { escape: true });
      show();
      expect(r.host.getSnapshot().depth).toBe(1);
      select('comparison');
      select('starts');
      expect(run.inspect()).toMatchObject({ paused: false, held: true });
      select('spending');
      expect(run.inspect()).toMatchObject({ paused: false, held: false });
      expect(calls).toHaveLength(before + rows);
      for (let i = 0; i < 10; i++) run.wake();
      release();
      await run.done;
      expect(peak).toBe(2);
    } finally {
      unsubscribe();
    }
    const count = rows + Number(repair);
    const status = run.inspect();
    expect(status).toMatchObject({
      finished: true,
      attempts: count,
      complete: repair,
      supported: repair ? rows : rows - 1,
      remaining: 0,
      uncertain: false,
      gaps: repair ? [] : ['member3'],
    });
    expect(status.spent).toBeGreaterThan(0);
    expect(calls).toHaveLength(before + count);
    for (const call of calls.slice(before)) {
      expect(call.tools ?? []).toHaveLength(0);
      expect(JSON.stringify(call.messages).match(/member[0-9]+/gu)).toHaveLength(1);
    }
    expect(r.words()).toContain(String(status.supported) + '/' + String(rows) + ' supported');
    select('row/member3');
    expect(r.words()).toContain(repair ? '7 ms' : 'No verified observation');
    r.press('', { escape: true });
    show();
    select('dismiss');
    approve();
    expect(owner.current).toBeUndefined();
  } finally {
    release();
    r.host.dispose();
  }
}
