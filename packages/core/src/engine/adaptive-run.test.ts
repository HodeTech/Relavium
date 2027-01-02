import { describe, expect, it, vi } from 'vitest';
import { ADAPTIVE_LIMITS as cap, type AdaptiveTask, type AdaptivePlan } from '@relavium/shared';
import { AdaptiveRun } from './adaptive-run.js';

const run = 'adaptive-' + 'a'.repeat(32);
const choice = { key: 'inherit', effort: 'low' as const };
const first = {
  instruction: 'Read the project.',
  reason: 'Discover files.',
  choice,
  inputs: [{ id: 'root', path: '.', kind: 'directory' as const }],
  tools: ['list_directory' as const],
};
function task(id: string, dependsOn = ['scout']): AdaptiveTask {
  return { id, role: 'review', ...first, dependsOn, covers: ['quality'] };
}
const plan: AdaptivePlan = {
  goal: 'Assess this project',
  required: [{ id: 'quality', deliverable: 'Review changes.' }],
  scout: first,
  reviewers: [choice],
  synthesis: choice,
};
const start = { action: 'start', operation: 'begin', plan };
const admission = { authorize: () => true };
function claim(r: AdaptiveRun) {
  const token = r.claim(0);
  if (!token) throw new Error('Expected a job');
  return token;
}
function success(r: AdaptiveRun, token = claim(r)) {
  expect(r.settle(token, { state: 'usable', bytes: 20 }, 0)).toBe(true);
  return token;
}
function launch() {
  const r = new AdaptiveRun(run, 0);
  expect(r.decide(start, 0, admission)).toEqual({ accepted: true, revision: 1 });
  success(r);
  return r;
}
function revise(r: AdaptiveRun, tasks: AdaptiveTask[], operation = 'revise') {
  return r.decide(
    { run, base: r.revision, action: 'revise', operation, reason: 'New discovery', tasks },
    0,
    admission,
  );
}
function join(
  r: AdaptiveRun,
  omissions: string[] = [],
  reviewedOmissions: string[] = [],
  operation = 'join',
) {
  return r.decide({ run, base: r.revision, action: 'join', operation, omissions }, 0, {
    ...admission,
    reviewedOmissions,
  });
}
describe('interactive workflow ordering', () => {
  it('leaves room for four reports when each reviewer batches seven independent reads', () => {
    const r = launch();
    const reviews = Array.from(
      { length: 4 },
      (_, i): AdaptiveTask => ({
        ...task('review-' + String(i)),
        tools: ['read_file'],
        inputs: Array.from({ length: 7 }, (_, j) => ({
          kind: 'file',
          id: 'file-' + String(j),
          path: String(i) + '/' + String(j) + '.txt',
        })),
      }),
    );
    expect(revise(r, reviews).accepted).toBe(true);
    const jobs = reviews.map(() => claim(r));
    for (const job of jobs) expect(r.request(0, {}, job)).toBe(true);
    for (const job of jobs) {
      expect(r.request(0, {}, job)).toBe(true);
      success(r, job);
    }
    expect(r.observe(0).requests).toBe(8);
    expect(join(r).accepted).toBe(true);
  });
  it.each([0, 2, 4, 7])('waits for actual discovery before admitting %i reviews', (count) => {
    const r = launch();
    expect(r.observe(0).jobs.map((job) => job.id)).toEqual(['scout']);
    if (!count) {
      expect(join(r).accepted).toBe(false);
      expect(
        r.decide({ action: 'join', run, base: 1, operation: 'empty', omissions: [] }, 0, {
          ...admission,
          verifiedEmpty: true,
        }).accepted,
      ).toBe(true);
    } else {
      expect(
        revise(
          r,
          Array.from({ length: count }, (_, i) => task('t' + String(i))),
        ).accepted,
      ).toBe(true);
      const firstWave = Array.from({ length: Math.min(count, 4) }, () => claim(r));
      expect(r.claim(0)).toBeUndefined();
      for (const token of firstWave.reverse()) success(r, token);
      for (let i = firstWave.length; i < count; i++) success(r);
      expect(join(r).accepted).toBe(true);
      expect(success(r).assignment.role).toBe('synthesis');
    }
    expect(r.observe(0).status).toBe('complete');
    expect(r.decide(start, 0, admission).accepted).toBe(false);
  });
  it('holds stale or changed commands, seals the original input and rechecks admission atomically', () => {
    const r = new AdaptiveRun(run, 0);
    const authorize = vi.fn(() => true);
    const input = structuredClone(start);
    r.decide(input, 0, { authorize });
    expect(r.decide(start, 0, { authorize })).toEqual({
      accepted: true,
      revision: 1,
      replayed: true,
    });
    input.plan.goal = 'Something else';
    expect(r.decide(input, 0, { authorize }).accepted).toBe(false);
    expect(authorize).toHaveBeenCalledOnce();
    expect(r.plan?.goal).toBe(start.plan.goal);
    expect(revise(r, [task('a')], 'early').accepted).toBe(false);
    success(r);
    expect(revise(r, [task('a')]).accepted).toBe(true);
    expect(
      r.decide({ run, base: 1, operation: 'wrong', action: 'stop' }, 0, admission).accepted,
    ).toBe(false);
    expect(
      r.decide(
        {
          run,
          base: 2,
          operation: 'change',
          action: 'revise',
          reason: 'reason',
          tasks: [task('b')],
        },
        0,
        {
          authorize: () => {
            r.stop();
            return true;
          },
        },
      ).accepted,
    ).toBe(false);
    expect(r.observe(0).jobs.map((job) => job.id)).toEqual(['scout', 'a']);
    expect(r.claim(0)).toBeUndefined();
  });
  it.each(
    [
      [task('a'), task('a')],
      [task('a', ['b']), task('b', ['a'])],
      [task('a', ['missing'])],
      [task('a', [])],
      [{ ...task('a'), covers: ['other'] }],
      [{ ...task('a'), choice: { key: 'inherit', effort: 'high' as const } }],
      [{ ...task('a'), tools: ['read_file' as const] }],
      [{ ...task('a'), inputs: [...first.inputs, ...first.inputs] }],
      [
        {
          ...task('a'),
          inputs: [...first.inputs, { id: 'also', path: '.', kind: 'directory' as const }],
        },
      ],
    ].map((tasks) => ({ tasks })),
  )('refuses a whole malformed revision %#', ({ tasks }) => {
    const r = launch();
    expect(revise(r, tasks).accepted).toBe(false);
    expect(r.revision).toBe(1);
    expect(r.claim(0)).toBeUndefined();
  });
  it('adds a reviewer choice after discovery only through a confirmed revision', () => {
    const r = launch();
    const next = { ...task('a'), choice: { key: 'inherit', effort: 'high' as const } };
    expect(revise(r, [next]).accepted).toBe(false);
    const op = {
      action: 'revise' as const,
      run,
      base: r.revision,
      operation: 'confirm',
      reason: 'Needs a deeper pass',
      tasks: [next],
    };
    expect(r.proposal(op)).toMatchObject([next]);
    expect(r.plan?.reviewers).toEqual([choice]);
    expect(r.decide(op, 0, { ...admission, reviewedChoices: true }).accepted).toBe(true);
    expect(success(r).assignment.choice).toEqual(next.choice);
    expect(r.plan?.reviewers).toEqual([choice, next.choice]);
  });
  it('requires review of an exact repair and runs only the failed job again', () => {
    const r = launch();
    revise(
      r,
      ['a', 'b', 'c', 'd'].map((id) => task(id)),
    );
    const a = claim(r);
    const b = claim(r);
    const c = claim(r);
    const d = claim(r);
    success(r, d);
    success(r, c);
    r.settle(b, { state: 'failed', reason: 'Empty answer' }, 0);
    success(r, a);
    expect(join(r).accepted).toBe(false);
    const repair = {
      run,
      base: 2,
      operation: 'fix',
      action: 'repair',
      id: 'b',
      attempt: 1,
      instruction: 'Narrow the scope',
      reason: 'Empty answer',
    };
    expect(r.decide(repair, 0, admission).accepted).toBe(false);
    expect(
      r.decide({ ...repair, operation: 'approved' }, 0, { ...admission, reviewedRepair: true })
        .accepted,
    ).toBe(true);
    const retry = claim(r);
    expect(retry).toMatchObject({ assignment: { id: 'b' }, attempt: 2 });
    expect(r.settle(b, { state: 'usable', bytes: 20 }, 0)).toBe(false);
    success(r, retry);
    expect(join(r, [], [], 'finish').accepted).toBe(true);
    expect(success(r).assignment.dependsOn).toEqual(['a', 'b', 'c', 'd']);
    expect(r.observe(0).jobs.map((job) => job.attempt)).toEqual([1, 1, 2, 1, 1, 1]);
  });
  it('never replays an unknown task, and only allows an explicitly reviewed partial join', () => {
    const r = launch();
    revise(r, [task('a'), task('b')]);
    r.settle(claim(r), { state: 'unknown', reason: 'Check delivery' }, 0);
    success(r);
    const op = {
      run,
      base: 2,
      operation: 'fix',
      action: 'repair',
      id: 'a',
      attempt: 1,
      instruction: 'Read again',
      reason: 'Unknown',
    };
    expect(r.decide(op, 0, { ...admission, reviewedRepair: true }).accepted).toBe(false);
    expect(join(r, ['job:a']).accepted).toBe(false);
    expect(join(r, ['job:a'], ['job:a'], 'partial').accepted).toBe(true);
    expect(success(r).assignment.dependsOn).toEqual(['b']);
    expect(r.observe(0)).toMatchObject({ status: 'partial', gaps: ['job:a'] });
  });
  it('addresses questions by attempt and lets unrelated jobs settle during pause', () => {
    const r = launch();
    revise(r, [task('a'), task('b'), task('c')]);
    const a = claim(r);
    const b = claim(r);
    r.settle(a, { state: 'question', question: 'which' }, 0);
    r.pause(true);
    success(r, b);
    expect(r.claim(0)).toBeUndefined();
    r.pause(false);
    const answer = {
      action: 'answer',
      run,
      base: 2,
      operation: 'reply',
      id: 'a',
      attempt: 1,
      question: 'which',
      answer: 'Only the docs',
    };
    expect(r.decide({ ...answer, operation: 'bad', attempt: 2 }, 0, admission).accepted).toBe(
      false,
    );
    expect(r.decide(answer, 0, admission).accepted).toBe(true);
    expect(r.decide(answer, 0, admission).replayed).toBe(true);
    expect(success(r)).toMatchObject({ answer: answer.answer, attempt: 2 });
    expect(r.cancel('c')).toBe(true);
    expect(r.claim(0)).toBeUndefined();
  });
  it('invalidates affected dependants and fences late callbacks even during stop', () => {
    const r = launch();
    revise(r, [task('a'), task('b', ['a']), task('c')]);
    success(r);
    const b = claim(r);
    const c = claim(r);
    r.invalidate('a');
    expect(r.current(b)).toBe(false);
    expect(r.current(c)).toBe(true);
    expect(r.settle(b, { state: 'usable', bytes: 99 }, 0)).toBe(false);
    expect(r.observe(0).jobs.map((job) => job.state)).toEqual([
      'usable',
      'stale',
      'stale',
      'running',
    ]);
    r.stop();
    expect(r.current(c)).toBe(false);
    expect(r.observe(0).status).toBe('settling');
    r.settle(c, { state: 'unknown', reason: 'Lost receipt' }, 0);
    expect(r.observe(0)).toMatchObject({ status: 'cancelled' });
    expect(r.observe(0).jobs.at(-1)?.state).toBe('unknown');
  });
  it('keeps a global stop on affected jobs while draining uncertain deliveries', () => {
    const r = launch();
    revise(r, [task('active'), task('next'), task('blocked', ['next'])]);
    const active = claim(r);
    const reason = 'Review the conversation budget.';
    r.stop('failed', reason);
    expect(r.current(active)).toBe(false);
    expect(r.claim(0)).toBeUndefined();
    expect(r.observe(0)).toMatchObject({
      status: 'settling',
      jobs: [
        { state: 'usable' },
        { state: 'cancelled', reason },
        { state: 'cancelled', reason },
        { state: 'cancelled', reason },
      ],
    });
    r.settle(active, { state: 'unknown', reason: 'Lost receipt' }, 0);
    expect(r.observe(0).status).toBe('failed');
    expect(r.observe(0).jobs[1]).toMatchObject({ state: 'unknown', reason: 'Lost receipt' });
  });
  it('retains the earlier vertex for an explicit same-agent assignment', () => {
    const r = launch();
    revise(r, [task('a')]);
    success(r);
    expect(
      revise(r, [{ ...task('b', ['a']), continueFrom: { id: 'a', attempt: 1 } }], 'next').accepted,
    ).toBe(true);
    expect(success(r).assignment.continueFrom).toEqual({ id: 'a', attempt: 1 });
    expect(r.observe(0).jobs.map((j) => j.state)).toEqual(['usable', 'usable', 'usable']);
  });

  it('counts all physical attempts, including the planner, and keeps one safe retry and a planner and three closing slots', () => {
    const r = new AdaptiveRun(run, 0);
    const request = {};
    expect(r.request(0, request, 'planner')).toBe(true);
    expect(r.request(0, request, 'planner')).toBe(true);
    expect(r.request(0, request, 'planner')).toBe(false);
    r.decide(start, 0, admission);
    const scout = claim(r);
    for (let n = 1; n < cap.retries; n++) {
      const pair = {};
      expect(r.request(0, pair, scout)).toBe(true);
      expect(r.request(0, pair, scout)).toBe(true);
    }
    const last = {};
    expect(r.request(0, last, scout)).toBe(true);
    expect(r.request(0, last, scout)).toBe(false);
    for (let i = 17; i < 28; i++) expect(r.request(0, {}, scout)).toBe(true);
    expect(r.request(0, {}, scout)).toBe(false);
    expect(r.request(0, {}, 'reply')).toBe(false);
    success(r, scout);
    expect(r.request(0, {}, 'planner')).toBe(true);
    expect(r.request(0, {}, 'planner')).toBe(false);
    expect(
      r.decide({ action: 'join', run, base: 1, operation: 'empty', omissions: [] }, 0, {
        ...admission,
        verifiedEmpty: true,
      }).accepted,
    ).toBe(true);
    const final = {};
    expect(r.request(0, final, 'reply')).toBe(true);
    // All eight retries have already been used, including the planner.
    expect(r.request(0, final, 'reply')).toBe(false);
    expect(r.request(0, {}, 'reply')).toBe(false);
    expect(r.observe(0).requests).toBe(cap.perRevision - 2);
  });
  it('checks deadline, concurrency, operation count and evidence boundaries', () => {
    expect(() => new AdaptiveRun(run, 0, { concurrency: 5 })).toThrow();
    expect(() => new AdaptiveRun(run, 0, { durationMs: cap.maximumMs + 1 })).toThrow();
    const r = new AdaptiveRun(run, 0, { durationMs: cap.maximumMs });
    expect(r.request(cap.maximumMs - 1, {}, 'planner')).toBe(true);
    expect(r.request(cap.maximumMs, {}, 'planner')).toBe(false);
    const ops = launch();
    for (let n = 1; n <= cap.operations; n++)
      expect(
        ops.decide(
          { action: 'observe', run, base: 1, after: 0, operation: 'op' + String(n) },
          0,
          admission,
        ).accepted,
      ).toBe(n < cap.operations);
    expect(ops.terminal).toBe(true);
    const sizes = launch();
    revise(sizes, [task('a'), task('b')]);
    expect(sizes.settle(claim(sizes), { state: 'usable', bytes: cap.perTaskBytes }, 0)).toBe(true);
    expect(sizes.settle(claim(sizes), { state: 'usable', bytes: cap.perTaskBytes + 1 }, 0)).toBe(
      false,
    );
  });
  it('accepts depth and fan-out eight and rejects nine', () => {
    for (const kind of ['depth', 'width']) {
      const n = kind === 'depth' ? 6 : 8;
      const tasks = Array.from({ length: n + 1 }, (_, i) =>
        task('t' + String(i), kind === 'depth' && i ? ['t' + String(i - 1)] : ['scout']),
      );
      expect(revise(launch(), tasks.slice(0, n)).accepted).toBe(true);
      expect(revise(launch(), tasks).accepted).toBe(false);
    }
  });
});

describe('shared limits across revisions', () => {
  it('forecasts a fresh revision only after the existing work is usable, without reserving it', () => {
    const r = new AdaptiveRun(run, 0);
    expect(r.nextReviewBudget()).toBeUndefined();
    r.decide(start, 0, admission);
    expect(r.nextReviewBudget()).toBeUndefined();
    success(r);
    const snapshot = r.observe(0);
    expect(r.nextReviewBudget()).toEqual({
      workerRequests: 27,
      maxOneReadWave: 4,
      scoutEdgesRemaining: cap.fanOut,
      oneReadRepairIncluded: true,
    });
    expect(r.observe(0)).toEqual(snapshot);
    expect(r.pause(true)).toBe(true);
    expect(r.nextReviewBudget()).toBeUndefined();
    expect(r.pause(false)).toBe(true);
    expect(revise(r, [task('job')]).accepted).toBe(true);
    expect(r.nextReviewBudget()).toBeUndefined();
    const token = claim(r);
    expect(r.nextReviewBudget()).toBeUndefined();
    success(r, token);
    expect(r.nextReviewBudget()).toMatchObject({ workerRequests: 27 });
    expect(join(r).accepted).toBe(true);
    expect(r.nextReviewBudget()).toBeUndefined();
    success(r);
    expect(r.nextReviewBudget()).toBeUndefined();
  });
  it('counts every direct scout dependency across revisions without blocking indirect checks', () => {
    const r = launch();
    const direct = Array.from({ length: cap.fanOut - 1 }, (_, i) => task('job' + i));
    expect(revise(r, direct).accepted).toBe(true);
    for (let i = 0; i < direct.length; i++) success(r);
    expect(r.nextReviewBudget()).toMatchObject({ scoutEdgesRemaining: 1, maxOneReadWave: 4 });
    expect(revise(r, [task('mixed', ['scout', 'job0'])], 'second').accepted).toBe(true);
    success(r);
    expect(r.nextReviewBudget()).toMatchObject({ scoutEdgesRemaining: 0, maxOneReadWave: 4 });
    expect(revise(r, [task('extra')], 'over').accepted).toBe(false);
    expect(revise(r, [task('follow', ['job0'])], 'third').accepted).toBe(true);
    success(r);
    expect(r.nextReviewBudget()).toMatchObject({ scoutEdgesRemaining: 0 });
    expect(join(r).accepted).toBe(true);
  });
  it('counts the planner needed to request a revision against the current allowance', () => {
    const r = launch();
    for (let i = 0; i < 28; i++) expect(r.request(0, {}, 'planner')).toBe(true);
    expect(r.nextReviewBudget()).toMatchObject({ workerRequests: 27 });
    expect(r.request(0, {}, 'planner')).toBe(true);
    expect(r.nextReviewBudget()).toEqual({ limitedBy: 'requests' });
    expect(r.request(0, {}, 'planner')).toBe(false);
  });
  function withTwelveRequestsLeft() {
    const r = launch();
    for (let n = 0; n < 4; n++) {
      for (let i = 0; i < 24; i++) expect(r.request(0, {}, 'planner')).toBe(true);
      expect(revise(r, [task('job' + n)], 'update' + n).accepted).toBe(true);
      success(r);
    }
    for (let i = 0; i < 20; i++) expect(r.request(0, {}, 'planner')).toBe(true);
    expect(r.observe(0).requests).toBe(116);
    return r;
  }
  it('allows for a new read and report after planning at the global boundary', () => {
    const r = withTwelveRequestsLeft();
    expect(r.nextReviewBudget()).toMatchObject({ workerRequests: 2, oneReadRepairIncluded: true });
    for (let i = 0; i < 2; i++) expect(r.request(0, {}, 'planner')).toBe(true);
    // Four worker requests would cover two reads and reports, but the
    // extra observation between separate completions would not fit.
    expect(r.nextReviewBudget()).toEqual({
      workerRequests: 4,
      maxOneReadWave: 1,
      scoutEdgesRemaining: cap.fanOut - 4,
      oneReadRepairIncluded: false,
    });
    for (let i = 0; i < 2; i++) expect(r.request(0, {}, 'planner')).toBe(true);
    expect(r.nextReviewBudget()).toMatchObject({ workerRequests: 2, oneReadRepairIncluded: false });
    expect(r.request(0, {}, 'planner')).toBe(true);
    expect(r.nextReviewBudget()).toEqual({ limitedBy: 'requests' });
    expect(r.observe(0).requests).toBe(121);
  });
  it('fits the forecast review, approved repair, synthesis, observation and final answer exactly', () => {
    const r = withTwelveRequestsLeft();
    const planner = () => expect(r.request(0, {}, 'planner')).toBe(true);
    const readAndReport = () => {
      const token = claim(r);
      expect(r.request(0, {}, token)).toBe(true);
      expect(r.request(0, {}, token)).toBe(true);
      planner(); // observe
      return token;
    };
    expect(r.nextReviewBudget()).toEqual({
      workerRequests: 2,
      maxOneReadWave: 1,
      scoutEdgesRemaining: cap.fanOut - 4,
      oneReadRepairIncluded: true,
    });
    planner();
    expect(revise(r, [task('last')]).accepted).toBe(true);
    r.settle(readAndReport(), { state: 'failed', reason: 'Incomplete' }, 0);
    expect(r.nextReviewBudget()).toBeUndefined();
    planner();
    const repaired = r.decide(
      {
        run,
        base: r.revision,
        action: 'repair',
        operation: 'again',
        id: 'last',
        attempt: 1,
        instruction: 'Read and report',
        reason: 'Missing evidence',
      },
      0,
      { ...admission, reviewedRepair: true },
    );
    expect(repaired.accepted).toBe(true);
    success(r, readAndReport());
    planner();
    expect(join(r).accepted).toBe(true);
    const final = claim(r);
    expect(r.request(0, {}, final)).toBe(true);
    success(r, final);
    expect(r.request(0, {}, 'observation')).toBe(true);
    expect(r.request(0, {}, 'reply')).toBe(true);
    expect(r.observe(0)).toMatchObject({ requests: 128, status: 'complete' });
  });
  it('distinguishes the final observation allowance and a held repair from worker requests', () => {
    const r = launch();
    const observe = (n: number) =>
      r.decide({ action: 'observe', run, base: 1, after: 0, operation: 'op' + n }, 0, admission);
    for (let n = 1; n < 28; n++) expect(observe(n).accepted).toBe(true);
    expect(r.nextReviewBudget()).toEqual({
      workerRequests: 27,
      maxOneReadWave: 1,
      scoutEdgesRemaining: cap.fanOut,
      oneReadRepairIncluded: false,
    });
    expect(observe(28).accepted).toBe(true);
    expect(r.nextReviewBudget()).toEqual({ limitedBy: 'operations' });
  });
  it.each([false, true])(
    'protects the join after separate completions · use forecast %s',
    (useForecast) => {
      const r = new AdaptiveRun(run, 0);
      const planner = () => expect(r.request(0, {}, 'planner')).toBe(true);
      const observe = (operation: string) => {
        expect(
          r.decide({ action: 'observe', run, base: r.revision, after: 0, operation }, 0, admission)
            .accepted,
        ).toBe(true);
      };
      planner();
      expect(r.decide(start, 0, admission).accepted).toBe(true);
      const scout = claim(r);
      expect(r.request(0, {}, scout)).toBe(true);
      expect(r.request(0, {}, scout)).toBe(true);
      success(r, scout);
      for (let i = 1; i < 26; i++) {
        planner();
        observe('earlier' + i);
      }
      expect(r.observe(0).requests).toBe(28);
      const budget = r.nextReviewBudget();
      if (!budget || 'limitedBy' in budget) throw new Error('Expected a review forecast');
      const width = useForecast ? budget.maxOneReadWave : 4;
      planner();
      expect(
        revise(
          r,
          Array.from({ length: width }, (_, i) => task('job' + i)),
        ).accepted,
      ).toBe(true);
      for (let i = 0; i < width; i++) {
        const worker = claim(r);
        expect(r.request(0, {}, worker)).toBe(true);
        expect(r.request(0, {}, worker)).toBe(true);
        success(r, worker);
        planner();
        observe('result' + i);
      }
      planner();
      if (!useForecast) {
        expect(join(r)).toMatchObject({
          accepted: false,
          reason: 'Leave one operation for the final observation.',
        });
        return;
      }
      expect(width).toBe(1);
      expect(budget.oneReadRepairIncluded).toBe(true);
      expect(join(r).accepted).toBe(true);
      const final = claim(r);
      expect(r.request(0, {}, final)).toBe(true);
      success(r, final);
      expect(r.request(0, {}, 'observation')).toBe(true);
      observe('final');
      expect(r.request(0, {}, 'reply')).toBe(true);
      expect(r.observe(0).status).toBe('complete');
    },
  );
  it('uses all remaining task slots and verifies cumulative evidence before a join', () => {
    const r = new AdaptiveRun(run, 0);
    r.decide(start, 0, admission);
    const full = { state: 'usable' as const, bytes: cap.perTaskBytes };
    expect(r.settle(claim(r), full, 0)).toBe(true);
    const tasks = Array.from({ length: 14 }, (_, i) =>
      task('j' + String(i), i < 7 ? ['scout'] : ['j' + String(i - 7)]),
    );
    expect(revise(r, tasks).accepted).toBe(true);
    expect(revise(r, [task('extra')], 'extra').accepted).toBe(false);
    for (let i = 0; i < 14; i++) expect(r.settle(claim(r), full, 0)).toBe(true);
    expect(r.nextReviewBudget()).toEqual({ limitedBy: 'tasks' });
    expect(join(r).accepted).toBe(true);
    expect(r.settle(claim(r), full, 0)).toBe(true);
    expect(r.observe(0).jobs).toHaveLength(cap.tasks);
  });
  it('counts every revision and every request against one original budget', () => {
    const r = launch();
    for (let n = 1; n <= cap.revisions; n++) {
      const entry = { ...task('pending'), instruction: 'Inspection ' + String(n) };
      if (n < cap.revisions - 1)
        expect(revise(r, [entry], 'revision' + String(n)).accepted).toBe(true);
      if (n === cap.revisions - 1) {
        success(r);
        expect(r.nextReviewBudget()).toEqual({ limitedBy: 'revisions' });
        expect(join(r).accepted).toBe(true);
        expect(revise(r, [entry], 'extra').accepted).toBe(false);
      }
      for (let i = 0; i < (n === cap.revisions ? 5 : 8); i++)
        expect(r.request(0, {}, 'planner')).toBe(true);
    }
    expect(r.request(0, {}, 'planner')).toBe(false);
    const final = claim(r);
    expect(r.request(0, {}, final)).toBe(true);
    success(r, final);
    const pending = {};
    expect(r.request(0, pending, 'observation')).toBe(true);
    expect(r.request(0, {}, 'observation')).toBe(false);
    expect(r.request(0, pending, 'reply')).toBe(false);
    expect(r.request(0, {}, 'reply')).toBe(true);
    expect(r.request(0, pending, 'observation')).toBe(false);
    expect(r.request(0, {}, 'reply')).toBe(false);
    expect(r.observe(0)).toMatchObject({ requests: 128, revision: 16 });
  });
  it('bounds repairs across the plan and repeated attempts on one assignment', () => {
    const r = launch();
    const ids = ['a', 'b', 'c', 'd', 'e'];
    revise(
      r,
      ids.map((id) => task(id)),
    );
    for (const id of ids) {
      const token = claim(r);
      expect(token.assignment.id).toBe(id);
      r.settle(token, { state: 'failed', reason: 'Empty' }, 0);
    }
    const repair = (id: string, attempt = 1) =>
      r.decide(
        {
          run,
          base: r.revision,
          action: 'repair',
          operation: 'fix' + id + String(attempt),
          id,
          attempt,
          instruction: 'Retry',
          reason: 'Empty result',
        },
        0,
        { ...admission, reviewedRepair: true },
      );
    for (const id of ids) {
      expect(repair(id).accepted).toBe(id !== 'e');
      if (id !== 'e') r.settle(claim(r), { state: 'failed', reason: 'Empty' }, 0);
      if (id === 'a') expect(repair(id, 2).accepted).toBe(false);
    }
  });
});

describe('revisions after a failed or invalidated assignment', () => {
  const repair = (r: AdaptiveRun, id: string) =>
    r.decide(
      {
        action: 'repair',
        run,
        base: r.revision,
        operation: 'fix-' + id,
        id,
        attempt: 1,
        reason: 'Changed evidence',
        instruction: 'Read the current data.',
      },
      0,
      { ...admission, reviewedRepair: true },
    );
  const scoped = (id: string, path: string) => ({
    ...task(id),
    inputs: [{ id: 'root', kind: 'directory' as const, path }],
  });
  it.each(['unknown', 'failed', 'cancelled'] as const)(
    'holds %s work across new IDs and overlapping scopes',
    (state) => {
      const r = launch();
      revise(r, [scoped('a', 'src'), scoped('b', 'docs')]);
      r.settle(claim(r), { state, reason: 'Stopped' }, 0);
      expect(revise(r, [scoped('other', 'src')], 'rename').accepted).toBe(false);
      expect(revise(r, [scoped('b', 'src/test')], 'overlap').accepted).toBe(false);
      expect(revise(r, [scoped('c', 'tests')], 'distinct').accepted).toBe(true);
      expect(success(r).assignment.id).toBe('b');
      expect(success(r).assignment.id).toBe('c');
    },
  );
  it('holds never-sent descendants until the source is repaired', () => {
    const r = launch();
    revise(r, [task('a'), task('b', ['a']), task('c', ['b'])]);
    success(r);
    r.invalidate('a');
    expect(r.observe(0).jobs.map((j) => j.state)).toEqual([
      'usable',
      'stale',
      'blocked',
      'blocked',
    ]);
    expect(repair(r, 'a').accepted).toBe(true);
    expect(success(r).attempt).toBe(2);
    expect(success(r).assignment.id).toBe('b');
    expect(success(r).assignment.id).toBe('c');
  });
  it.each(['retain', 'continue', 'unknown'])(
    'reserves the actual conversation version through a source repair (%s)',
    (mode) => {
      const r = launch();
      revise(r, [task('a')]);
      success(r);
      const next = (id: string, attempt: number) => ({
        ...task(id, ['a']),
        inputs: [{ id: 'folder', path: id, kind: 'directory' as const }],
        optional: true,
        continueFrom: { id: 'a', attempt },
      });
      expect(revise(r, [next('earlier', 1)], 'first').accepted).toBe(true);
      if (mode === 'unknown')
        r.settle(claim(r), { state: 'unknown', reason: 'Missing receipt.' }, 0);
      else success(r);
      expect(r.continued('a')).toBe(true);
      expect(revise(r, [next('duplicate', 1)], 'duplicate').accepted).toBe(false);
      expect(r.invalidate('a')).toBe(true);
      expect(repair(r, 'a').accepted).toBe(true);
      expect(success(r).attempt).toBe(2);
      expect(r.continued('a')).toBe(false);
      expect(revise(r, [next('old', 1)], 'old').accepted).toBe(false);
      if (mode !== 'retain') {
        expect(revise(r, [next('latest', 2)], 'second').accepted).toBe(true);
        expect(success(r).assignment.continueFrom).toEqual({ id: 'a', attempt: 2 });
        expect(r.continued('a')).toBe(true);
        expect(revise(r, [next('extra', 2)], 'extra').accepted).toBe(false);
      }
      expect(join(r).accepted).toBe(true);
      success(r);
      expect(r.observe(0)).toMatchObject({
        status: 'complete',
        optionalOmissions: ['job:earlier'],
      });
      expect(r.continued('a')).toBe(mode !== 'retain');
    },
  );
  it('requires a new continuation decision if the ancestor attempt changed', () => {
    const r = launch();
    revise(r, [task('a')]);
    success(r);
    const next = (attempt: number) => ({
      ...task('next', ['a']),
      continueFrom: { id: 'a', attempt },
    });
    expect(revise(r, [next(1)], 'link').accepted).toBe(true);
    r.invalidate('a');
    expect(repair(r, 'a').accepted).toBe(true);
    success(r);
    expect(r.claim(0)).toBeUndefined();
    expect(revise(r, [next(2)], 'relink').accepted).toBe(true);
    expect(success(r).assignment.continueFrom?.attempt).toBe(2);
  });
});

it('holds the exact source set through a partial synthesis and repair', () => {
  const r = launch();
  revise(r, [task('a'), task('b')]);
  success(r);
  r.settle(claim(r), { state: 'failed', reason: 'No evidence' }, 0);
  expect(join(r, ['job:b'], ['job:b']).accepted).toBe(true);
  const op = {
    action: 'repair',
    run,
    base: r.revision,
    id: 'b',
    attempt: 1,
    reason: 'Try again',
    instruction: 'Review b',
  };
  const fix = (operation: string) =>
    r.decide({ ...op, operation }, 0, { ...admission, reviewedRepair: true });
  const token = claim(r);
  expect(fix('during').accepted).toBe(false);
  r.settle(token, { state: 'failed', reason: 'No result' }, 0);
  expect(fix('later').accepted).toBe(false);
  expect(
    r.decide({ ...op, operation: 'repair', id: 'synthesis' }, 0, {
      ...admission,
      reviewedRepair: true,
    }).accepted,
  ).toBe(true);
  expect(success(r).assignment.dependsOn).toEqual(['a']);
  expect(r.observe(0).status).toBe('partial');
});
it('keeps continued reviews inside their prior inputs', () => {
  const r = launch();
  revise(r, [{ ...task('a'), inputs: [{ id: 'scope', path: 'docs', kind: 'directory' }] }]);
  success(r);
  expect(
    revise(r, [{ ...task('b', ['a']), continueFrom: { id: 'a', attempt: 1 } }], 'widen').accepted,
  ).toBe(false);
});
it('reserves an outgoing edge from every reviewer that can feed synthesis', () => {
  const r = launch();
  expect(revise(r, [task('parent')]).accepted).toBe(true);
  success(r);
  const tasks = Array.from({ length: cap.fanOut }, (_, i) => task('child' + String(i), ['parent']));
  expect(revise(r, tasks, 'full').accepted).toBe(false);
  expect(r.claim(0)).toBeUndefined();
  expect(revise(r, tasks.slice(1), 'room').accepted).toBe(true);
  for (let i = 1; i < cap.fanOut; i++) success(r);
  expect(join(r).accepted).toBe(true);
  expect(success(r).assignment.dependsOn).toHaveLength(cap.fanOut);
});
it('keeps the final result resumable when synthesis completes while paused', () => {
  const r = launch();
  expect(revise(r, [task('a')]).accepted).toBe(true);
  success(r);
  expect(join(r).accepted).toBe(true);
  const final = claim(r);
  expect(r.pause(true)).toBe(true);
  success(r, final);
  expect(r.observe(0).status).toBe('paused');
  expect(r.pause(false)).toBe(true);
  expect(r.observe(0).status).toBe('complete');
  expect(r.pause(false)).toBe(false);
  expect(r.request(0, {}, 'reply')).toBe(true);
});
it('reports optional absences separately and exposes read-only lookup', () => {
  const r = launch();
  expect(revise(r, [task('a'), { ...task('b'), optional: true }]).accepted).toBe(true);
  success(r);
  r.settle(claim(r), { state: 'failed', reason: 'Empty answer' }, 0);
  const before = r.observe(0);
  expect(r.decide({ action: 'lookup', operation: 'search', page: 1 }, 0, admission).accepted).toBe(
    true,
  );
  expect(r.observe(0)).toEqual(before);
  expect(join(r).accepted).toBe(true);
  success(r);
  expect(r.observe(0)).toMatchObject({
    status: 'complete',
    gaps: [],
    optionalOmissions: ['job:b'],
  });
});

it.each([true, false])(
  'releases a cancelled continuation only before dispatch (claimed %s)',
  (claimed) => {
    const r = launch();
    revise(r, [task('a')]);
    success(r);
    const next = (id: string) => ({
      ...task(id, ['a']),
      inputs: [{ id: 'folder', path: id, kind: 'directory' as const }],
      optional: true,
      continueFrom: { id: 'a', attempt: 1 },
    });
    expect(revise(r, [next('b')], 'next').accepted).toBe(true);
    expect(r.continued('a')).toBe(true);
    const token = claimed ? claim(r) : undefined;
    expect(r.cancel('b')).toBe(true);
    if (token) r.settle(token, { state: 'unknown', reason: 'Lost receipt' }, 0);
    expect(r.continued('a')).toBe(claimed);
    expect(revise(r, [next('c')], 'again').accepted).toBe(!claimed);
  },
);

it('preserves a blocked assignment across no-ops and mixed revisions', () => {
  const r = launch();
  const waiting = task('b', ['a']);
  expect(revise(r, [task('a'), waiting]).accepted).toBe(true);
  const a = claim(r);
  const previous = r.observe(0);
  expect(previous.jobs.at(-1)).toMatchObject({ state: 'blocked', revision: 2 });
  expect(revise(r, [waiting], 'again')).toMatchObject({
    accepted: false,
    reason: 'No changes to apply.',
  });
  expect(r.observe(0)).toEqual(previous);
  expect(revise(r, [waiting, task('c')], 'mixed').accepted).toBe(true);
  expect(r.observe(0).jobs.map((j) => j.revision)).toEqual([1, 2, 2, 3]);
  expect(r.current(a)).toBe(true);
});
it('remembers a withheld operation exactly once and counts it against the shared decision limit', () => {
  const r = launch();
  const request = { action: 'pause', run, base: r.revision, operation: 'hold' };
  const first = r.decide(request, 0, { ...admission, withheld: 'Operator hold.' });
  expect(first).toMatchObject({ accepted: false, reason: 'Operator hold.' });
  expect(r.decide(request, 0, admission)).toEqual({ ...first, replayed: true });
  expect(r.observe(0).status).toBe('active');
  for (let i = 3; i <= 32; i++)
    expect(
      r.decide({ action: 'lookup', page: 1, operation: 'look' + String(i) }, 0, admission).accepted,
    ).toBe(true);
  expect(r.decide({ action: 'lookup', page: 1, operation: 'next' }, 0, admission)).toMatchObject({
    accepted: false,
    reason: 'Operation limit reached.',
  });
});
it('identifies missing coverage on required tasks and permits reuse of the same outcome', () => {
  const r = launch();
  expect(revise(r, [task('a'), { ...task('b'), covers: [] }])).toMatchObject({
    accepted: false,
    reason:
      'Each required task needs at least one ID in covers. Reuse a required ID across tasks when they contribute to the same result. Use project-relative paths from discovery.',
  });
  expect(revise(r, [task('a'), task('b')], 'correct').accepted).toBe(true);
});

it('checks operation identity and the shared limit on a late final observation', () => {
  const r = launch();
  revise(r, [task('a')]);
  success(r);
  for (let n = 3; n < cap.operations - 1; n++)
    expect(
      r.decide({ action: 'lookup', page: 1, operation: 'page' + String(n) }, 0, admission).accepted,
    ).toBe(true);
  expect(join(r).accepted).toBe(true);
  expect(r.waitingForFinal).toBe(true);
  success(r);
  expect(r.waitingForFinal).toBe(false);
  const observe = { action: 'observe', run, base: r.revision, after: 0, operation: 'last' };
  expect(r.decide(observe, 0, admission).accepted).toBe(true);
  expect(r.decide(observe, 0, admission).replayed).toBe(true);
  expect(r.decide({ ...observe, operation: 'another' }, 0, admission)).toMatchObject({
    accepted: false,
    reason: 'Operation limit reached.',
  });
  expect(r.observe(0).status).toBe('complete');
  const other = launch();
  revise(other, [task('a')]);
  success(other);
  expect(join(other).accepted).toBe(true);
  success(other);
  expect(other.decide({ ...observe, operation: 'join' }, 0, admission)).toMatchObject({
    accepted: false,
    reason: 'Operation ID already used.',
  });
  expect(other.decide({ ...observe, operation: 'late' }, cap.defaultMs, admission).accepted).toBe(
    false,
  );
});
it('declines a separate synthesis if it would leave no room to observe it', () => {
  const r = launch();
  revise(r, [task('a')]);
  success(r);
  for (let n = 3; n < cap.operations; n++)
    expect(
      r.decide({ action: 'lookup', page: 1, operation: 'page' + String(n) }, 0, admission).accepted,
    ).toBe(true);
  expect(join(r)).toMatchObject({
    accepted: false,
    reason: 'Leave one operation for the final observation.',
  });
  expect(r.claim(0)).toBeUndefined();
});

it('can skip a current question and join without another dispatch at revision sixteen', () => {
  const r = new AdaptiveRun(run, 0);
  const { goal, required, scout, reviewers } = plan;
  expect(
    r.decide({ ...start, plan: { goal, required, scout, reviewers } }, 0, admission).accepted,
  ).toBe(true);
  success(r);
  revise(r, [task('a'), { ...task('b'), optional: true }]);
  success(r);
  for (let n = 3; n <= cap.revisions; n++) {
    const label = 'revision' + String(n);
    expect(revise(r, [{ ...task('b'), optional: true, instruction: label }], label).accepted).toBe(
      true,
    );
  }
  r.settle(claim(r), { state: 'question', question: 'scope' }, 0);
  const current = { run, base: cap.revisions, id: 'b', attempt: 1, question: 'scope' };
  expect(
    r.decide(
      { ...current, action: 'answer', operation: 'attempt', answer: 'Proceed' },
      0,
      admission,
    ).accepted,
  ).toBe(false);
  expect(
    r.decide({ ...current, action: 'skip', operation: 'other', question: 'changed' }, 0, admission)
      .accepted,
  ).toBe(false);
  const skip = { ...current, action: 'skip', operation: 'skip' };
  expect(r.decide(skip, 0, admission)).toMatchObject({ accepted: true, revision: 16 });
  expect(r.decide(skip, 0, admission).replayed).toBe(true);
  expect(join(r).accepted).toBe(true);
  expect(r.observe(0).status).toBe('complete');
});

it('keeps optional jobs waiting on a dependency out of the omissions until the join freezes them', () => {
  const r = launch();
  expect(revise(r, [task('a'), { ...task('b', ['a']), optional: true }]).accepted).toBe(true);
  expect(r.observe(0)).toMatchObject({ optionalOmissions: [] });
  success(r);
  expect(r.observe(0)).toMatchObject({ optionalOmissions: [] });
  success(r);
  expect(r.observe(0)).toMatchObject({ optionalOmissions: [] });
});
it('rejects unoffered linked actions before recording their operation ID', () => {
  const r = new AdaptiveRun(run, 0, { linked: { ...task('a', []), optional: false } });
  expect(r.decide({ action: 'follow', operation: 'begin' }, 0, admission).accepted).toBe(true);
  const before = r.observe(0);
  for (let i = 0; i < 4; i++) {
    expect(r.decide({ action: 'lookup', operation: 'taken', page: 1 }, 0, admission).accepted).toBe(
      false,
    );
    expect(r.observe(0)).toEqual(before);
  }
  expect(
    r.decide({ action: 'observe', operation: 'taken', run, base: 1, after: 0 }, 0, admission)
      .accepted,
  ).toBe(true);
});
it('settles a skipped linked question with one final explanation and no join', () => {
  const r = new AdaptiveRun(run, 0, { linked: { ...task('a', []), optional: false } });
  expect(r.decide({ action: 'follow', operation: 'begin' }, 0, admission).accepted).toBe(true);
  r.settle(claim(r), { state: 'question', question: 'scope' }, 0);
  const skip = {
    run,
    action: 'skip',
    base: 1,
    id: 'a',
    question: 'scope',
    attempt: 1,
    operation: 'skip',
  };
  expect(r.decide(skip, 0, admission).accepted).toBe(true);
  expect(r.observe(0)).toMatchObject({
    status: 'failed',
    jobs: [{ state: 'skipped', reason: 'Question skipped. No report.' }],
  });
  expect(r.terminal).toBe(true);
  expect(r.request(0, {}, 'planner')).toBe(false);
  expect(r.request(0, {}, 'observation')).toBe(false);
  expect(r.request(0, {}, 'reply')).toBe(true);
  expect(r.request(0, {}, 'reply')).toBe(false);
  expect(r.claim(0)).toBeUndefined();
});

it('refuses a synthesis repair before review when a joined source has changed', () => {
  const r = launch();
  expect(revise(r, [task('a')]).accepted).toBe(true);
  success(r);
  expect(join(r).accepted).toBe(true);
  const attempt = claim(r);
  expect(r.invalidate('a')).toBe(true);
  expect(r.settle(attempt, { state: 'usable', bytes: 12 }, 0)).toBe(false);
  const op = {
    action: 'repair' as const,
    run,
    base: r.revision,
    id: 'synthesis',
    attempt: 1,
    reason: 'Retry',
    instruction: 'Compare again',
    operation: 'repair',
  };
  const authorize = vi.fn(() => true);
  const reason = 'An approved synthesis source changed. Start a new review with current inputs.';
  expect(r.proposal(op)).toBeUndefined();
  expect(r.decide(op, 0, { authorize, reviewedRepair: true })).toMatchObject({
    accepted: false,
    reason,
  });
  expect(authorize).not.toHaveBeenCalled();
  expect(r.observe(0)).toMatchObject({
    revision: op.base,
    jobs: [{ state: 'usable' }, { state: 'stale' }, { state: 'stale', reason }],
  });
  expect(r.claim(0)).toBeUndefined();
});

it.each(['linked', 'scout', 'synthesis'])(
  'drains a stopped %s without funding a planner reply',
  (kind) => {
    const r =
      kind === 'synthesis'
        ? launch()
        : new AdaptiveRun(
            run,
            0,
            kind === 'linked' ? { linked: { ...task('a', []), optional: false } } : {},
          );
    if (kind === 'synthesis') {
      revise(r, [task('a')]);
      success(r);
      join(r);
    } else
      expect(
        r.decide(kind === 'linked' ? { action: 'follow', operation: 'begin' } : start, 0, admission)
          .accepted,
      ).toBe(true);
    const attempt = claim(r);
    expect(r.pause(true)).toBe(true);
    expect(r.cancel(attempt.assignment.id)).toBe(true);
    expect(r.observe(0).status).toBe('settling');
    expect(r.request(0, {}, 'planner')).toBe(false);
    expect(r.settle(attempt, { state: 'unknown', reason: 'Receipt unavailable' }, 0)).toBe(false);
    expect(r.observe(0).status).toBe('cancelled');
    expect(r.observe(0).jobs.at(-1)?.state).toBe('unknown');
    expect(r.request(0, {}, 'reply')).toBe(false);
    expect(r.running).toEqual([]);
  },
);

it('finishes after skipping the discovery question instead of requesting a plan without evidence', () => {
  const r = new AdaptiveRun(run, 0);
  r.decide(start, 0, admission);
  r.settle(claim(r), { state: 'question', question: 'scope' }, 0);
  expect(
    r.decide(
      {
        action: 'skip',
        operation: 'pass',
        run,
        base: 1,
        id: 'scout',
        attempt: 1,
        question: 'scope',
      },
      0,
      admission,
    ).accepted,
  ).toBe(true);
  expect(r.observe(0)).toMatchObject({
    status: 'failed',
    jobs: [{ id: 'scout', state: 'skipped' }],
  });
  expect(r.request(0, {}, 'planner')).toBe(false);
  expect(r.request(0, {}, 'reply')).toBe(true);
  expect(r.request(0, {}, 'reply')).toBe(false);
});

describe('2.7.A existing adaptive control', () => {
  it.each(['stable', 'stale', 'cancel', 'lost'] as const)(
    'accounts for the six required checks before synthesis (%s)',
    (fault) => {
      const r = launch();
      const checks = ['al', 'ar', 'bl', 'br', 'cl', 'cr'];
      expect(
        revise(
          r,
          checks.map((id) => task(id)),
        ).accepted,
      ).toBe(true);
      const firstWave = checks.slice(0, 4).map(() => claim(r));
      expect(r.claim(0)).toBeUndefined();
      const delayed = firstWave.find((t) => t.assignment.id === 'bl');
      if (!delayed) throw new Error('Missing assignment');
      if (fault === 'stale') expect(r.invalidate('bl')).toBe(true);
      if (fault === 'cancel') expect(r.cancel('bl')).toBe(true);
      for (const t of firstWave.reverse()) if (t !== delayed) success(r, t);
      success(r);
      success(r);
      expect(
        r
          .observe(0)
          .jobs.filter((j) => j.state === 'usable' && j.id !== 'scout')
          .map((j) => j.id)
          .sort(),
      ).toEqual(['al', 'ar', 'br', 'cl', 'cr']);
      expect(join(r, [], [], 'early').accepted).toBe(false);
      if (fault === 'lost') {
        r.stop('interrupted');
        expect(r.claim(0)).toBeUndefined();
      }
      const result = { state: 'usable', bytes: 20 } as const;
      expect(r.settle(delayed, result, 1)).toBe(fault === 'stable');
      expect(r.settle(delayed, result, 2)).toBe(false);
      const decision = r.decide(
        { run, base: r.revision, action: 'join', operation: 'close', omissions: [] },
        3,
        admission,
      );
      expect(decision.accepted).toBe(fault === 'stable');
      if (fault === 'stable') {
        const final = r.claim(4);
        if (!final) throw new Error('Missing synthesis');
        expect(final.assignment.role).toBe('synthesis');
        expect(r.settle(final, result, 5)).toBe(true);
        expect(r.observe(6).status).toBe('complete');
      } else expect(r.observe(6).status).not.toBe('complete');
    },
  );
});
